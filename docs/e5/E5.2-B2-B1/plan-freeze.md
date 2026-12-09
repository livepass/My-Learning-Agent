# E5.2-B2-B1 专项诊断计划冻结

## 1. 为什么冻结在出题时

计划描述的是「这道题能观察哪些认知证据」。它必须与题目**同一时刻**确定，否则：

- 学习者作答后再生成计划，模型可能按已看到的答案「倒推」指标；
- 同一道题重试评分时若重新生成计划，两次评分会使用不同标准；
- 计划一旦被替换，历史诊断就失去可复核的依据。

因此本轮把计划冻结进 `LearningQuestion.diagnostic_plan`，与题目在**同一次记录写入**
中提交（`learning/record-store.ts` 的 `commitQuestion`）。评分阶段只读取已保存的
题目与作答，从不重新推导计划（`learning/answer-service.ts` 第 326 行
`buildScoringPrompt({ question, answer: attempt.answer })`，`question` 取自
`attempt.question`）。

## 2. 生成链路

```
POST /api/sessions/:id/learning/questions/generate   (intent = misconception_verification)
  └─ server/routes/sessions.ts
       ├─ 从记录读取 pending_repair_target，复核 teaching_offer 仍是当前邀请
       ├─ revalidateRepairTargetOn(...) 重新解析目标（B1 既有）
       └─ generateAndCommitQuestion(...)
            └─ learning/question-service.ts
                 ├─ generateQuestion(..., misconception: { target_description, verification_goal, target_id })
                 │    └─ learning/question-generator.ts
                 │         ├─ buildQuestionPrompt: 追加「## 专项诊断计划提案」段（仅验证题）
                 │         ├─ questionObject(record, allowPlan = true): 允许 diagnostic_plan_proposal
                 │         ├─ parsePlanProposal: 键白名单三数组 → assembleDiagnosticPlan（服务端身份）
                 │         │                  → validateDiagnosticPlan（结构校验）
                 │         └─ 失败 → { ok: false, code: "invalid_output" }
                 ├─ 步骤 6b：交叉校验 plan.misconception_id / question_id / question_version / question_kind
                 │    与本次签发身份一致，否则 422 diagnostic_plan_missing / diagnostic_plan_mismatch
                 └─ 步骤 8：commitQuestion（同一记录锁）写入题目 + 冻结计划
```

## 3. 普通题不生成计划

- `question-service.ts` 只在 `repairTarget` 存在时传入 `misconception`；普通请求
  不传，`buildQuestionPrompt` 不追加提案段，`questionObject` 的 `allowPlan=false`。
- 如果普通请求的模型回复意外带了 `diagnostic_plan_proposal`，会被未知字段拒绝
  （`diagnostic-assessment.test.ts`「leaves an ordinary question without any plan」
  与 `E02`/`H01-H02` 实验）。
- 普通题的 Prompt 与持久化格式逐字节不变：脚本 A 与 D 的 Provider 输入中，
  普通生成 Prompt 不含 `本次针对性验证`，评分 Prompt 不含 `<<<DIAGNOSTIC_PLAN`
  （`assets/contract-tests/D-two-identities.json` 的 `generation_prompts` /
  `scoring_prompts`；`assets/provider-input/*-call01-generation.prompt.txt`）。

## 4. 生成失败的受控路径（§7.5）

| 情况 | 结果 | 证据 |
|---|---|---|
| 验证题回复缺少提案 | `generateQuestion` → `invalid_output`，题目服务 422，**不写任何记录** | `diagnostic-assessment.test.ts`「refuses a verification question whose model reply has no proposal」；实验 `A11` 同源结构校验 |
| 提案结构非法（缺 signature 组等） | `validateDiagnosticPlan` 失败 → `invalid_output` | 同文件「refuses a structurally invalid proposal」；脚本 A02–A15 |
| 提案通过但身份与本次题目不一致 | 步骤 6b → 422 `diagnostic_plan_mismatch` | `question-service.ts` 6b；`record-store.ts` 读取校验 |
| 模型回复完全无法解析 | 既有 `invalid_output` 路径 | 未改动 |

**没有任何一条路径会把「声称验证某误区」的题在不带计划的情况下保存下来**：这正是
§7.5 要求的边界。

## 5. B1 保护仍然有效

| B1 保护 | 本轮是否改动 | 证据 |
|---|---|---|
| 教学邀请（`teaching_offer`）权威 | 未改 | B1 四套件全绿（`assets/targeted-tests/targeted.txt`） |
| `pending_repair_target` 与 offer 一致 | 未改 | 同上 |
| 历史来源不能获得正式资格 | 未改 | 同上 |
| 课程一致性 | 未改 | 同上 |
| 会话存在与可写性（G11 归档锁） | 未改 | `server.g11-commit-boundary.test.ts` 4/4 |
| 幂等重放 | 未改；计划随题目一起重放 | `diagnostic-assessment.test.ts` 与 `question-service.test.ts` |

B1 测试文件的改动只有一处：**fixture 模型对验证题补上提案**（因为新契约要求）。
断言、跳过、超时均未放宽；`git diff` 可核对（`assets/git/refs.txt`）。

## 6. 冻结后的不变式

- `plan.question_id === question.question_id`、`plan.question_version === question.question_version`
  （写入前步骤 6b 与读取时 `validateRecord` 双重检查）。
- `plan.misconception_id === question.repair_target.misconception_id`（读取时校验）。
- `plan.target_description_snapshot` 来自 B1 目标，不是模型文本。
- 计划不进入公共题目投影（`publicQuestion` 白名单），验证题仍显示 B1 的目标描述。

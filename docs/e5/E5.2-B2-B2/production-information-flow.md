# 生产信息流（源码追踪）

本轮追踪的实际文件与行号以 `f822884` + 本轮修改后的工作区为准。图中每个箭头
都对应一次真实的函数调用，不是概念架构。

## 1. 模块职责与输入来源

| 模块 | 输入 | 输入由谁创建 | 服务端权威字段 | 允许模型提出 | 校验 | 输出去向 |
|---|---|---|---|---|---|---|
| `repair-target.ts` `resolveRepairTarget` | 画像 + 事件账本 | L1 `profile-store` | `misconception_id`、`description`、`concept_id`、`course_id`、`profile_version`、`source` | — | 信任分级、概念/课程一致性 | `teaching_offer` 或拒绝码 |
| `record-store.ts` `beginTeachingTarget` / `completeTeachingTarget` | 教学执行 id | 聊天路由 | `teaching_execution_id`、`teaching_session_id`、`teaching_completed_at`、`offer_id` | — | 完成时间必须存在 | `teaching_offer` |
| `routes/sessions.ts` `POST .../repair-target` | `teaching_offer_id` | 学习者 | 同上，转存为 `pending_repair_target` | — | offer 必须仍是当前邀请 | `pending_repair_target` |
| `question-service.ts` 步骤 1–5 | 记录 + `pending_repair_target` | 记录 | `repair_target`（从 pending 复制） | — | 目标重新解析、课程一致 | 传给生成器 |
| `question-generator.ts` | Prompt + 权威目标 | 服务 | `question_id`、`question_version`、`misconception_id`、`target_description_snapshot` | `prompt/kind/reference_answer/rubric/hints` + `diagnostic_plan_proposal` 三个数组 | 闭集 schema、`validateDiagnosticPlan` | `GeneratedQuestion` |
| `question-service.ts` 步骤 6b | 生成结果 | — | 交叉校验题目身份/题型/目标 | — | `validateQuestionDiagnosticBinding` | `commitQuestion` |
| `record-store.ts` `commitQuestion` | 题目 + 计划 | — | 写入 `questions[]` 与 checkpoint | — | 状态机、幂等、归档 | 持久化 |
| `answer-service.ts` `saveAnswer` | 作答 | 学习者 | `attempt_id`、`accepted_at`、`accepted_revision`、`question`（深拷贝） | `answer` | `prepareLearningAttempt`、检查点一致 | `commitAttempt` |
| `answer-service.ts` `evaluateAttempt` | attempt + 记录 | — | `evaluation_run_id`、`answer_sha256`、`verdict`、`basis`、`learner_summary` | 普通 criteria + `diagnostic_observations.judgments` | 快照一致性、闭集 schema、证据资格 | `completeEvaluation` |
| `record-store.ts` `validateRecord` | 磁盘记录 | — | — | — | 计划绑定、诊断绑定 | `get()` |
| `routes/sessions.ts` evaluate | 结果 | — | — | — | 白名单投影 | HTTP |
| `evidence-adapter.ts` `buildEvidenceFromAssessment` | 已评估 attempt | — | `LearningEvidence` | — | 无 `misconception_id` | `recordEvidence` |
| `PracticeDiagnosis.tsx` | `{verdict, learner_summary}` | 服务端 | — | — | 只渲染服务端措辞 | DOM |

## 2. 调用链

### 2.1 权威误区目标 → 题目签发

```
learner profile + event ledger
  └─ resolveRepairTarget()            → trust + concept/course checks
       └─ recordStore.beginTeachingTarget()   → pending_teaching_target
            └─ (teaching turn completes)
                 └─ recordStore.completeTeachingTarget() → teaching_offer
                      └─ POST /learning/repair-target
                           └─ recordStore.setPendingRepairTarget() → pending_repair_target
                                └─ POST /learning/questions/generate
                                     └─ generateAndCommitQuestion()
```

### 2.2 题目与计划共同冻结

```
generateAndCommitQuestion()
  ├─ revalidateRepairTarget()          (target may have changed)
  ├─ generateQuestion(misconception: {target_description, verification_goal, target_id})
  │    ├─ buildQuestionPrompt()        → "## 专项诊断计划提案" (verification only)
  │    ├─ parseGeneratedQuestion()     → closed schema, plan proposal
  │    ├─ assembleDiagnosticPlan()     → server identity fields
  │    └─ validateDiagnosticPlan()     → structure
  ├─ step 6b: validateQuestionDiagnosticBinding()   ← E5.2-B2-B2 shared rule
  └─ commitQuestion()                  → questions[] + checkpoint in one write
```

### 2.3 题目快照 → 评分 Provider

```
evaluateAttempt()
  ├─ questionFor(record, attempt.question_id, attempt.question_version)
  ├─ validateQuestionDiagnosticBinding(attempt.question)
  ├─ sameQuestionSnapshot(question, attempt.question)   ← E5.2-B2-B2 (S01)
  │     mismatch → 409 learning_state_invalid, no provider call
  ├─ scoringQuestion = attempt.question                 ← single authoritative copy
  ├─ beginEvaluation()                (durable "started" marker)
  ├─ buildScoringPrompt({ question: scoringQuestion, answer })
  ├─ complete()                       (exactly one model call)
  ├─ parseAssessmentCandidate(text, scoringQuestion)
  ├─ validateAssessmentCandidate(..., attempt, ...)
  └─ if (scoringQuestion.diagnostic_plan) validateDiagnosis(attempt, sha, observations)
```

### 2.4 双轨推导

```
one model reply
  ├─ ordinary: criteria → validateAssessmentCandidate → result/score (rubric)
  └─ diagnosis: diagnostic_observations
       └─ qualifyDiagnosticJudgments()   (quote presence/type, substring, length)
            └─ deriveDiagnosis()         (S, R, P, C, U)
                 └─ verdictFromBasis()   (R2 → R3 → R4 → R5)
```

两条轨道共享同一次调用，但彼此不读写对方的字段。

### 2.5 持久化、恢复、投影、B3

```
completeEvaluation() → attempt.progress.assessment (with diagnosis)
  ├─ validateRecord() on every read  → plan/diagnosis binding checks
  ├─ publicAttemptView()             → {verdict, learner_summary} only
  └─ finalizeAttempt()
       ├─ buildEvidenceFromAssessment()  → evidence (no misconception_id)
       ├─ recordEvidence()
       ├─ recordProfileProjected()       → L1 projection
       └─ completeAttempt()              → checkpoint advance
```

## 3. 字段对照

任务书字段名与实际源码字段：

| 任务书 | 实际字段 |
|---|---|
| `diagnostic_observations` | `candidate.diagnostic_observations`（评分回复里的 `diagnostic_observations.judgments`） |
| `qualified_judgments` | `MisconceptionDiagnosis.judgments` |
| `diagnosis_basis` | `MisconceptionDiagnosis.basis` |
| `diagnosis.verdict` | `MisconceptionDiagnosis.verdict` |
| `LearningEvidence` | `LearningEvent.evidence` |

## 4. 重复计算与副本风险

| 位置 | 是否重复 | 处理 |
|---|---|---|
| 题目 | **两份**：`questions[]` 与 `attempt.question` | 本轮 S01 修正：比较不可变字段，统一读 `attempt.question` |
| 诊断计划 | 随题目复制，评分时不重新生成 | `parseAssessmentCandidate` 只读冻结计划 |
| 答案 | 只存一份 `attempt.answer`；哈希由服务端计算 | 无第二副本 |
| 评分 | 服务端从 criteria 重算 result/score | 模型不能声明 |
| 误区目标 | `pending_repair_target` → 题目 `repair_target` → 计划快照 | 逐层绑定校验 |

## 5. 失败后是否保存部分状态

| 失败点 | 记录状态 |
|---|---|
| 出题模型失败 / 无提案 / 计划非法 | 不写题目、不推进 revision |
| 计划与目标不一致（6b） | 422，不写题目 |
| 作答校验失败 | 不追加 attempt |
| 快照不一致（S01） | `answer_saved`，不调用模型，不消耗重试 |
| 评分 Provider 失败/超时 | `evaluation_failed`，保留作答 |
| 评分输出非法（含 S02） | `evaluation_failed`，无部分诊断 |
| 持久化失败 | attempt 停在 `evaluating`，由恢复逻辑处理 |

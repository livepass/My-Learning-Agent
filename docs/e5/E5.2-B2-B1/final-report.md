# E5.2-B2-B1 最终报告

> 状态块见文末。本报告回答任务书 §21 的 20 个问题。所有数字均可在 `assets/`
> 原始日志中复核；凡未验证项均标注 NOT_VERIFIED，不以研究文档代替生产运行证据。

## 1. 诊断计划是否真正冻结在题目里？

是。计划由 `generateQuestion` 在签发题目身份的同一处装配，经
`question-service.ts` 步骤 6b 交叉校验后，随题目在 `commitQuestion` 的同一次记录
写入中落盘（`learning/record-store.ts`）。评分只读 `attempt.question.diagnostic_plan`，
从不重新推导。证据：`plan-freeze.md`、`assets/question-snapshots/*.frozen.json`、
`diagnostic-assessment.test.ts` 第 1 例。

## 2. 普通题的出题与评分是否完全未变？

是。普通题不传 `misconception`，提案段不出现；`questionObject` 与
`parseAssessmentCandidate` 的闭集对普通题保持不变。Provider 输入对比显示普通生成
Prompt 不含 `本次针对性验证`、评分 Prompt 不含 `<<<DIAGNOSTIC_PLAN`
（`assets/contract-tests/D-two-identities.json`、`assets/provider-input/`）。
H01/H02 证明普通题评估 200 且 `diagnosis: null`。

## 3. 是否仍然只有一次生成调用与一次评分调用？

是。生成一次（`question-service.ts`），评分一次（`answer-service.ts` 第 327 行）。
重放不调用模型（R-DUPLICATE `model_calls_second: 0`）。没有多智能体、投票或独立复核。

## 4. 计划的结构校验覆盖了哪些情况？

`validateDiagnosticPlan(unknown)` 覆盖顶层类型/版本/未知键、指标 id 规则与重复、
侧别一致、组引用完整性、跨侧、跨组、必要组与 signature 组存在性、正确指标归属、
数量与长度上限。16 个单测 + A01–A15 15 例，全部通过（`diagnostic-contract.md` 第 3 节）。

## 5. 模型能否替换目标或题目身份？

不能。模型只能提出三个数组；`assembleDiagnosticPlan` 写入
`misconception_id` / `question_id` / `question_version` / `question_kind` /
`target_description_snapshot`。提案自带身份会被键白名单拒绝；步骤 6b 再交叉校验。
证据：A 的 identity 断言、`diagnostic-assessment.test.ts` 第 1 例。

## 6. 生成失败是否受控、绝不静默保存无计划的验证题？

是。缺提案或结构非法 → `invalid_output`，422，记录不变
（`diagnostic-assessment.test.ts` 第 3、4 例；`plan-freeze.md` 第 4 节）。

## 7. 证据资格规则是什么？

引文必须 `answer.includes(quote)` 且 ≤200 字，否则降级 `not_observed`；
paraphrase/inference 一律 weak；模型不得声明 provenance 或 verdict；每个指标必须
恰好一条观察。B01–B10 10/10（`evidence-qualification.md`）。

## 8. §6.3 正面证据规则是否保持？

是。`positive_progress` 只来自正确侧、必要/辅助组、qualified、supported；
`basis.positive_sources` 审计。C10/C11 与 derive 单测。

## 9. §6.4 实质矛盾保护是否实现？

是。同一 `any` 必要组内合格支持 + 合格否定 → `material_conflict`，不判
`correct_understanding`，落到 `partial_understanding`。无新增生命周期状态；
布尔空间重新穷举；R01–R08 无回归。C07/C08/C09、`decision-tables.md`。

## 10. 判定是否互斥、每个输入是否唯一结论？

是。16 个布尔组合每个恰好一个结论（`assets/decision-tables/boolean-space.json`），
互斥性由阶梯结构保证（`decision-tables.md` 第 4 节）。

## 11. 普通评分与诊断是否相互独立？

是。诊断不回写 `result`/`score`；普通评分不受诊断影响。E 实验展示了两者可以不同
（如 E_PARTIAL：普通 `partial`、诊断 `correct_understanding`），这是设计意图。

## 12. 诊断如何持久化？重试是否重复？

随 `completeEvaluation` 单一写入；字段见 `persistence-and-projection.md`。
重试用原冻结题目与计划，`attempt_count` 保持 1；重复评估是幂等重放，0 次模型调用。

## 13. 诊断失败如何处理？

进入既有 `evaluation_failed`，不写部分诊断，可显式重试。6 类异常全部验证
（`experiment-results.md` 第 4 节）。

## 14. 公共 API 暴露了什么？

只有 `{verdict, learner_summary}`，作为 evaluate 响应的兄弟字段。指标、证据组、
哈希、`positive_sources` 均不暴露（G22、W02/W05）。

## 15. 前端如何展示？

普通反馈块与诊断块是两个独立 section；判定徽标按表格映射；措辞全部来自服务端；
不出现禁止措辞；浅色/深色/390px 均验证（`ui-projection.md`、W01–W14）。

## 16. 历史记录兼容吗？

兼容。无计划的历史题按普通路径；损坏或不支持版本的计划读取即 `RECORD_CORRUPT`，
不会读成「没有计划」（H01–H07）。

## 17. 诊断会不会推进误区状态？

不会。T12 四种结论都走完 finalize，证据无 `misconception_id`，画像状态不变。
`correct_understanding ≠ resolved`（`b3-isolation.md`）。

## 18. B1 保护是否退化？

未退化。四套 B1 套件 28 例全绿；唯一改动是 fixture 对验证题补提案，断言未放宽。

## 19. 测试、类型检查、构建结果？

- 定向：12 文件 / 233 用例 / 0 失败 / exit 0（后端子域 225 例 + 前端组件测试 8 例，
  同一次运行）。
- 新增测试：后端 53 例 + 前端 8 例 = **61 例**。
- TypeScript：后端与前端 `tsc --noEmit` 均 exit 0，stdout/stderr 为空。
- 构建：`npm run build` exit 0。
- 全量（最终记录）：`npx vitest run --maxWorkers=2` → 251 文件 / 3099 passed /
  3 skipped / 0 failed，exit 0（`assets/full-suite/full-suite-maxworkers2.txt`）。
  默认并发两次出现时序抖动（`answer-service.test.ts` 5 例、`evidence-recovery.test.ts`
  2 例超时/断言，均在不涉及诊断的既有用例上），单独重跑 46/46 通过；
  详细对照见 `acceptance.md` 第 2 节。
- `git diff --check` exit 0。

## 20. 真实模型效果如何？

**未验证。** E0/E1/E2 未执行；fixture 实验只证明工程接线与判定规则，不证明真实模型
的判定质量或教学效果。不得声称 E2 优于 E0/E1，也不得把 fixture 结果当作跨领域
模型能力证据。

---

## 交付信息（§22）

| 项 | 值 |
|---|---|
| Branch | `feat/e52-b2-diagnostic-assessment` |
| Candidate Commit SHA | 交付 HEAD（`git rev-parse HEAD`）；SHA 与 tree 在交付消息中给出 |
| Candidate Git Tree SHA | 同上 |
| Main Commit SHA | `19e16e41ddc067efccd96885e3355b4be66ecd4f`（未修改；为本分支的 merge-base） |
| Research Contract Commit SHA | `deab34e47c9562058413dd8be03d76f2324b4507` |
| Production files changed | 17（后端 10 + 前端 7；不含测试；另有 1 个测试 fixture `diagnostic-fixture.ts`） |
| Test files changed | 8（4 修改 + 3 新增后端 + 1 新增前端） |
| Targeted test result | 12 文件 / 233 用例 / 233 通过 / 0 失败，exit 0 |
| Full-suite result | 251 文件 / 3099 passed / 3 skipped / 0 failed，exit 0（`--maxWorkers=2`） |
| Browser result | 14 场景 / 14 通过，6 张截图 |
| Provider call count | 61（含失败、超时、重试与并发场景；正常路径仍是每次生成 1 + 每次评分 1） |
| Acceptance status | G01–G30 全部 PASS，4 项 NOT_VERIFIED（真实模型/教学效果） |

提交拆分（5 个，按研发阶段）：

```
1a47c69 feat(learning): implement misconception diagnostic contracts
b288d31 feat(learning): freeze diagnostic plans with verification questions
d1dcb1c feat(learning): derive dual-track assessment from frozen evidence
d39f0a2 feat(learning): expose attempt-level misconception diagnostic feedback
docs(learning): record E52-B2-B1 implementation evidence and acceptance  ← 本文件所在提交（HEAD）
```

原始证据：`assets/git/final-commits.txt`。禁止文件（`repair-target.ts`、
`misconception-identity.ts`、`evidence-adapter.ts`、`state-engine.ts`）在本轮 diff 中为空。
未创建 PR、未修改 `main`、未合并、未开始 B3。

---

## 交付物

`docs/e5/E5.2-B2-B1/`：

| 文档 | 内容 |
|---|---|
| `baseline-audit.md` | 分支、提交、基线差异、允许/禁止 |
| `implementation-plan.md` | 模块职责、拆分理由、与 R1 原型对应 |
| `diagnostic-contract.md` | 类型、校验、持久化、版本 |
| `plan-freeze.md` | 冻结链路、普通题不变、受控失败、B1 保护 |
| `dual-track-scoring.md` | Prompt、解析、顺序、阶梯、§6.3–6.6 |
| `evidence-qualification.md` | 资格规则与拒绝码、能力边界 |
| `decision-tables.md` | 布尔空间与互斥性证明 |
| `persistence-and-projection.md` | 写入路径、字段、重试、投影 |
| `history-and-compatibility.md` | H01–H07、恢复、B1 回归 |
| `b3-isolation.md` | 隔离断言与限制 |
| `ui-projection.md` | 组件、展示表、浏览器验证 |
| `experiment-results.md` | A/B/C/D/E/恢复/历史/T12/并发 |
| `real-model-observability.md` | 可观测项、未执行实验 |
| `risk-register.md` | R01–R11 |
| `acceptance-matrix.md` | G01–G30 |
| `acceptance.md` | 命令、退出码、日志 |
| `final-report.md` | 本文件 |
| `assets/` | 原始证据（git、contract-tests、decision-tables、provider-input、provider-output、question-snapshots、assessment-snapshots、attempt-snapshots、evidence-events、profile-snapshots、http-tests、concurrency、browser、targeted-tests、full-suite、typecheck、build） |

## 最终状态

```
E52_B2B1_IMPLEMENTATION_PASS
DIAGNOSTIC_PLAN_FREEZE_IMPLEMENTED
DUAL_TRACK_ASSESSMENT_IMPLEMENTED
READY_FOR_E52_B2B1_INDEPENDENT_REVIEW
REAL_MODEL_EFFECTIVENESS_NOT_VERIFIED
```

本轮不自行宣称 B2 已完全封存；B3 未实现。

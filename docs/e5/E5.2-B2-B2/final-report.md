# E5.2-B2-B2 最终报告

> 状态块见文末。本报告回答任务书第十四节的 20 个问题。所有数字均可在 `assets/`
> 原始日志中复核；凡未验证项均标注 NOT_VERIFIED，不以研究文档代替生产运行证据。

## 1. 当前专项诊断系统真实生产链路是什么？

```
L1 画像 + 事件账本
  └─ resolveRepairTarget()                权威误区目标（信任分级、概念/课程一致）
       └─ 教学轮次完成 → teaching_offer
            └─ POST /learning/repair-target  → pending_repair_target
                 └─ POST /learning/questions/generate
                      ├─ 生成模型提案（三个数组）
                      ├─ 服务端装配计划身份
                      ├─ validateDiagnosticPlan + validateQuestionDiagnosticBinding
                      └─ commitQuestion()     题目 + 计划一次写入
                           └─ POST /learning/attempts          冻结题目深拷贝进 attempt
                                └─ POST .../evaluate
                                     ├─ sameQuestionSnapshot()   两份副本一致性（S01）
                                     ├─ 一次评分调用（Prompt + 解析 + rubric + 诊断同一份快照）
                                     ├─ 普通轨道：criteria → result/score
                                     └─ 诊断轨道：观察资格 → S/R/P/C/U → verdict
                                          └─ completeEvaluation() 唯一诊断写入点
                                               └─ POST .../finalize
                                                    └─ 证据（无 misconception_id）→ recordEvidence
```

调用链与行号见 `production-information-flow.md`，符号位置见
`assets/source-trace/symbols.txt`。

## 2. 每个模块的输入输出及权威信息来源是什么？

见 `production-information-flow.md` 第 1 节的模块表。要点：

- 身份字段（`misconception_id`、`question_id`、`question_version`、`question_kind`、
  `target_description_snapshot`、`attempt_id`、`answer_sha256`、`verdict`、`basis`）
  全部由服务端赋值；
- 模型只能提出题目文本、rubric、hints 与三个指标数组；
- 每份持久化状态只有一个写入者（`commitQuestion` / `completeEvaluation` /
  `recordEvidence`）。

## 3. S01 是否在修正前实际复现？

是。在 `f822884` 上用确定性输入复现：S01-02（指标描述不同）、S01-03（组 matching
不同）、S01-04（组成员不同）、S01-06（两份各自合法但绑定不同误区）、S01-09（rubric
权重不同）、S01-10（参考答案不同）均返回 200、调用 Provider 一次、Provider 看到计划
A、按计划 B 推导并持久化 `evaluated`。原始输出：
`assets/reproduction-before/S01-summary-before.json`。

## 4. 评分是否已经统一使用单一冻结快照？

是。`evaluateAttempt` 在 Provider 调用前执行 `sameQuestionSnapshot(question,
attempt.question)`，之后 `const scoringQuestion = attempt.question`，Prompt、
`parseAssessmentCandidate`、rubric 校验与诊断全部读这一份。见
`answer-service.ts` 的 diff 与 `diagnostic-snapshot.test.ts` 11 例。

## 5. 异常快照是否会被受控拒绝？

是。S01-02…S01-11 修正后全部 `409 learning_state_invalid`，错误信息列出不一致字段。
使用既有错误码，未新增生命周期状态。

## 6. 异常快照是否消耗 Provider 调用或评价次数？

否。`assets/reproduction-after/S01-summary-after.json` 显示 `provider_calls = 0`、
attempt 仍 `answer_saved`；`diagnostic-recovery.test.ts` R11 断言
`evaluation_attempts === 0`，作答保留，无部分诊断、无证据。

## 7. S02 空引文字段问题是否已经修复？

是。`quote` 是否「携带」改为字段存在性检查
（`Object.prototype.hasOwnProperty.call(item, "quote")`）。修正前 S02-02/03/04/05/06
（`not_observed` / `semantic_paraphrase` / `model_inference` 带 `""` 或 `"   "`）被
接受；修正后分别 `NOT_OBSERVED_WITH_QUOTE` / `INVALID_FORM`。HTTP 层 422
`invalid_assessment`、`evaluation_failed`、作答保留、无诊断
（`assets/reproduction-after/S02-http-after.json`）。

## 8. 普通评分规则是否保持？

是。`scoring.ts` 本轮 diff 为空；`scoring.test.ts` 10/10、`answer-service.test.ts`
34/34。普通题不带 `<<<DIAGNOSTIC_PLAN`，返回 `diagnosis === undefined`
（e2e 第二会话）。

## 9. R1 专项诊断规则是否保持？

是。`verdictFromBasis` diff 为空；决策阶梯 S/R/P/C/U 未改；R1 的 F01/F02 用例全部
保留。`diagnostic-derive.test.ts` 从 45 例增至 51 例，只新增 S02 的 7 例。

## 10. 是否存在未经校验的模型输出旁路？

不存在。模型输出只经 `parseAssessmentCandidate` / `parseGeneratedQuestion` 闭集解析，
再经 `validateAssessmentCandidate` / `validateDiagnosis` / `validateDiagnosticPlan`
校验；诊断只由 `evaluateDiagnosis` 从合法观察推导。S02 修正消除了「空引文绕过格式
规则」这一条路径。

## 11. 同知识点不同误区是否保持隔离？

是。`assets/end-to-end/isolation.json`：同一 `concept_id` 上两个误区目标分别生成题目，
`repair_target`、`diagnostic_plan.misconception_id` 与描述快照各自一致，没有串用。
B1 四套件覆盖生成期目标切换保护。

## 12. 专项诊断是否能通过实际教学业务链路产生？

是。`server.e52-b2b2-e2e.test.ts` 用真实子进程 + 真实 HTTP 走完
教学 → 邀请 → 接受 → 出题（含冻结计划）→ 作答 → 一次评分 → 双轨 → finalize →
公开投影 → 重放 → 隔离。

## 13. 失败重试是否会重复创建作答或诊断？

否。R12：失败后显式重试，`evaluation_attempts = 2`、attempt 行数 1、一份诊断。
R13 重复提交复用 attempt；R14 重复 evaluate 重放、0 次额外调用；R15 重复 finalize
重放、不重复写证据。`assets/recovery/recovery.json` 为真实服务产物。

## 14. 进程重启后是否保持原有冻结信息？

是。R17 新建 store 实例读到同一诊断；R18 重启后 finalize 只写一次证据；e2e 用真实
子进程重启并验证公开状态仍含同一 verdict、不含内部字段。

## 15. 专项诊断是否越权推进误区生命周期？

否。四种结论 finalize 后误区状态均为 `active → active`
（`assets/profile-snapshots/*.before/after.json`）；证据不含 `misconception_id`，
`kind` 仍为题目类型。B3 未实现。

## 16. 前端是否泄露内部诊断数据？

否。公开诊断只有 `{verdict, learner_summary}`；公开状态不含 `answer_sha256`、
`diagnostic_plan`、指标 id、`basis`、`misconception_id`。e2e 键集合断言与浏览器 W15
（抓取页面实际收到的 JSON）共同验证。

## 17. 哪些验证使用确定性 fixture？

- M01–M08 语义样例；
- 跨领域 12 例；
- 双轨 7 组；
- Provider 调用计数；
- 端到端 4 结论 + 隔离 2 例（真实服务、确定性 Provider）；
- 恢复与并发（真实服务、确定性 Provider）；
- 浏览器 18 场景（确定性 fixture Provider）。

这些证明工程接线与判定规则，**不**证明真实模型能力。

## 18. 哪些真实模型能力尚未验证？

真实模型诊断准确率、计划语义质量、跨领域真实模型能力、保守降级对学习者的影响、
诊断措辞的教学效果、提示曝光来源。全部 NOT_VERIFIED。

## 19. 是否引入新的已知问题？

没有新增缺陷。已登记的限制（`known-limitations.md`）：

- 服务端不能判断引文语义（D17-2，M08 即此边界）；
- 保守降级可能过度；
- 两份计划都被删除时无法与历史题区分；
- 全量测试在默认并发下的既有时序抖动（沿用 `--maxWorkers=2`）。

S01/S02 的修正是收紧，没有放宽任何既有校验。

## 20. 当前是否具备进入 B2-B3 真实模型验证的工程条件？

具备工程条件：生产链路、双轨、冻结、持久化、恢复、并发、B1 回归与 B3 隔离均有
可复核证据，全量测试与构建通过。真实模型效果尚未验证，进入 B2-B3 时应以真实模型
在独立环境中重跑同样的判定路径，并保留本轮 fixture 作为基线。

---

## 提交信息

| 项 | 值 |
|---|---|
| Branch | `feat/e52-b2-diagnostic-assessment` |
| Parent Commit SHA | `f8228848b1868b015f14c8bc5c2c571706733579` |
| Tested Source Commit SHA | `abc5249f0b8d90e76e5ff78629958fe66cecee58`（生产修复 + 测试 + 实验脚本；生产与测试内容与 `501d398` 相同） |
| Tested Source Tree SHA | `dd1da56515a37c5ee31465f0eb01224d6c9a6892` |
| Delivery Commit SHA | 本报告所在的文档提交；其 SHA 与 tree 由紧随其后的 `chore(learning): record E5.2-B2-B2 delivery SHA` 提交写入 `assets/git/delivery.txt` 供复核 |
| Delivery Tree SHA | 同上 |
| Remote Main Commit SHA | `4c21b7e4777951f46935b4df03ce8595f17102de`（未修改） |
| Production Files Changed | 3（`answer-service.ts`、`contracts.ts`、`diagnostic-derive.ts`） |
| Test Files Changed | 4（1 修改 + 3 新增） |

## 结果汇总

| 项 | 结果 |
|---|---|
| S01 Reproduction Result | 复现成功（6 类篡改被接受并持久化） |
| S01 Fix Result | S01-02…S01-11 全部 409、0 次调用；S01-01/12 正常 |
| S02 Reproduction Result | 复现成功（5 类空引文被接受） |
| S02 Fix Result | 12/12 契约用例 + 2 例 HTTP 通过 |
| End-to-End Result | 6 例 HTTP 全链路通过；4 结论 evaluate→finalize；隔离 2/2 |
| Ordinary Learning Regression Result | 普通题无诊断；`scoring.ts` 未改；10/10 + 34/34 |
| B1 Regression Result | 四套件 28/28，文件未改动 |
| B3 Isolation Result | 四种结论证据无 `misconception_id`；画像 `active → active` |
| Targeted Test Result | 17 文件 / 317 例 / 0 失败 / exit 0 |
| Full-suite Result | 256 文件 / 3183 passed / 3 skipped / 0 failed / exit 0（`--maxWorkers=2`） |
| Browser Result | 18/18，0 失败，exit 0 |
| TypeScript Result | 前后端 exit 0 |
| Build Result | exit 0 |
| Acceptance Matrix Result | G01–G40 全部 PASS，6 项 NOT_VERIFIED |

## 已知限制

见 `known-limitations.md`。核心三条：服务端不判断引文语义（D17-2）；保守降级可能
过度；两份计划都被删除时无法与历史题区分。真实模型效果全部未验证。

## 状态

```
E52_B2B2_ENGINEERING_ACCEPTANCE_PASS
SINGLE_FROZEN_SCORING_SNAPSHOT_PASS
STRICT_DIAGNOSTIC_SCHEMA_PASS
DIAGNOSTIC_PLAN_FREEZE_PASS
DUAL_TRACK_ASSESSMENT_PASS
PRODUCTION_END_TO_END_PASS
PERSISTENCE_RECOVERY_PASS
B1_REGRESSION_PASS
B3_ISOLATION_PASS
READY_FOR_FINAL_INDEPENDENT_REVIEW
REAL_MODEL_EFFECTIVENESS_NOT_VERIFIED
B3_NOT_STARTED
MERGE_APPROVAL_PENDING
```

该状态表示研发方提交工程验收候选，不代替独立审查。未创建 PR、未修改 main、
未开始 B3。

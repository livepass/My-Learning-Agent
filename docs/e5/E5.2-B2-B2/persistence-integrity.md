# 持久化完整性

原始数据：`assets/end-to-end/*.json`、`assets/evidence-events/*.json`、
`assets/profile-snapshots/*.json`、`diagnostic-snapshot.test.ts`、
`diagnostic-recovery.test.ts`。

## 1. 写入路径

| 数据 | 唯一写入者 | 入口 |
|---|---|---|
| 题目 + 冻结计划 | `LearningRecordStore.commitQuestion` | `generateAndCommitQuestion` |
| 作答快照 | `commitAttempt`（经 `saveAnswer`） | `saveAnswer` |
| 评分 + 诊断 | `completeEvaluation` | `evaluateAttempt` |
| 学习证据 | `recordEvidence` | `finalizeAttempt` |
| L1 画像投影 | `recordProfileProjected` | `finalizeAttempt` |

没有第二条写入路径；实验脚本只读记录并计数。

## 2. 读回校验

`validateRecord` 在每次 `get()` 时执行：计划绑定、诊断绑定（含 `answer_sha256`、
`attempt_id`、身份字段）。损坏记录抛 `LearningRecordError`，不返回半成品。

## 3. S01 与持久化

`sameQuestionSnapshot` 在**评分入口**比较两份副本（`questions[]` 与
`attempt.question`），不是在读回阶段。原因见 `snapshot-consistency.md` 第 3 节：
读回阶段强行比对会让历史记录变成读失败，影响面过大。

比较字段：`question_id`、`question_version`、`concept_id`、`goal_id`、`kind`、
`prompt`、`reference_answer`、`rubric`（顺序敏感）、`repair_target`、
`diagnostic_plan`。运行时元数据（`concept_label` / `generation` / `knowledge`）不比较。

## 4. 四种结论的持久化证据

`assets/end-to-end/verdicts.json`：

| 结论 | evaluate 后 | finalize 后 | 证据 `kind` |
|---|---|---|---|
| correct_understanding | evaluated | completed | application |
| partial_understanding | evaluated | completed | application |
| misconception_present | evaluated | completed | application |
| insufficient_evidence | evaluated | completed | application |

诊断记录（`assessment.diagnosis`）含 `misconception_id`、`answer_sha256`、
`attempt_id`；学习证据不含这些字段。

## 5. 重启读取

`diagnostic-recovery.test.ts` R17：关闭 store、新建实例读同一记录，诊断仍在。
R18：重启后 finalize 只写一次证据。e2e 套件用真实子进程重启验证同一性质。

## 6. 已知限制

两份计划**都**被删除时，无法与真正的历史题（本来无计划）区分。本轮不补版本标记。

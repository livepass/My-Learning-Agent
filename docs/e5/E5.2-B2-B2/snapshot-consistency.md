# 单一权威评分快照（S01）

原始数据：`assets/reproduction-{before,after}/S01-*.json`、
`apps/learning-agent/src/learning/diagnostic-snapshot.test.ts`（11 例）。

## 1. 修正内容

```ts
// answer-service.ts, before beginEvaluation
const snapshot = sameQuestionSnapshot(question, attempt.question);
if (!snapshot.ok) {
  return failure(409, "learning_state_invalid", `…（${snapshot.fields.join(", ")}）…`);
}
const scoringQuestion = attempt.question;
```

`scoringQuestion` 统一用于：

- `buildScoringPrompt`
- `parseAssessmentCandidate`
- `validateAssessmentCandidate`（其内部读 `attempt.question.rubric`，即同一份快照）
- 诊断分支的判断与 `validateDiagnosis`（内部读 `attempt.question.diagnostic_plan`）

## 2. 比较字段

| 字段 | 纳入 | 理由 |
|---|---|---|
| `question_id` | 是 | 题目身份 |
| `question_version` | 是 | 版本身份 |
| `concept_id` | 是 | 证据归属 |
| `goal_id` | 是 | 学习目标 |
| `kind` | 是 | 题型（决定证据 kind 与计划校验） |
| `prompt` | 是 | Provider 输入 |
| `reference_answer` | 是 | Provider 输入 |
| `rubric` | 是，顺序敏感 | 普通评分依据 |
| `repair_target` | 是 | 权威目标 |
| `diagnostic_plan` | 是 | 专项诊断依据 |
| `concept_label` / `generation` / `knowledge` | 否 | 运行时元数据，允许不同 |

比较用规范化 JSON：对象键排序、`undefined` 成员剔除、数组保持顺序。没有依赖
属性插入顺序，也没有只比较 ID。

## 3. 异常处理边界

选择在**评价入口**拒绝，而不是记录读回：

- 记录读回只校验 `questions[]` 内部一致；`attempt.question` 是历史快照，读回阶段
  强行比对会让「同一题目的两份副本」变成读记录失败，影响面过大。
- 评价入口是两份副本第一次同时被使用的时刻，也是唯一会产生分歧后果的时刻。
- 使用既有 `409 learning_state_invalid`，不新增生命周期状态。

拒绝时：

| 项 | 结果 |
|---|---|
| Provider 调用 | 0 |
| `evaluation_attempts` | 不增加 |
| `beginEvaluation` | 未执行（仍为 `answer_saved`） |
| 普通评价 / 专项诊断 | 未保存 |
| 学习证据 | 未创建 |
| 检查点 | 未推进 |
| 已保存作答 | 保留 |

测试 `diagnostic-recovery.test.ts` 的 R11 断言 `calls - before === 0` 且
`evaluation_attempts === 0`。

## 4. S01-01…S01-12

| 编号 | 场景 | 修正后 |
|---|---|---|
| S01-01 | 两份一致 | 正常评分 |
| S01-02 | 指标 description 不同 | 409，0 次调用 |
| S01-03 | 组 matching 不同 | 409，0 次调用 |
| S01-04 | 组成员不同 | 409，0 次调用 |
| S01-05 | 指标 ID 集合不同 | 409，0 次调用 |
| S01-06 | 各自合法但绑定不同误区 | 409，0 次调用 |
| S01-07 | 只有 `questions[]` 有计划 | 409，0 次调用 |
| S01-08 | 只有 `attempt.question` 有计划 | 409，0 次调用 |
| S01-09 | rubric 不同 | 409，0 次调用 |
| S01-10 | 参考答案不同 | 409，0 次调用 |
| S01-11 | 作答快照身份与外层不一致 | 409，0 次调用 |
| S01-12 | 历史普通题两份均无计划 | 正常评分 |
| S01-13 | B1 历史验证题两份均无计划 | 由 B1 四套件覆盖（无计划 → 普通路径） |

## 5. 历史兼容

- 两份都无计划：`sameQuestionSnapshot` 比较两个 `undefined`，相等；普通题正常评分。
- 合法 B2 题：两份计划相同，相等。
- 只有一份有计划：`undefined` vs 对象 → 不等 → 拒绝。
- 已知限制：两份计划**都**被删除时无法与真正的历史题区分，已登记在
  `known-limitations.md`。

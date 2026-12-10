# 普通学习回归

原始数据：`server.e52-b2b2-e2e.test.ts`（普通题会话）、`scoring.test.ts`（10 例）、
`answer-service.test.ts`（34 例）、`assets/contract-tests/`。

## 1. 普通题仍然无诊断

e2e 的第二个会话生成一道普通题（无 `intent=misconception_verification`）：

| 断言 | 结果 |
|---|---|
| 公开题目无 `verification` | 是 |
| 评分返回 `diagnosis` | `undefined` |
| 记录中 `questions[0].diagnostic_plan` | 不存在 |
| 评分 Prompt | 不含 `<<<DIAGNOSTIC_PLAN` |

浏览器 W08 / W17 同样验证普通会话不显示诊断块、不继承验证题目标。

## 2. 普通评分算法未改

`scoring.ts` 本轮 diff 为空。`scoring.test.ts` 10/10、`answer-service.test.ts` 34/34
通过（含定向复核）。

普通题如果模型回复里带 `diagnostic_observations`，仍按既有规则 422
`invalid_assessment`（`diagnostic-assessment.test.ts` 覆盖），不会静默产生诊断。

## 3. S01 对普通题的影响

`sameQuestionSnapshot` 对普通题比较两个 `undefined` 计划，相等。历史普通题（两份都
无计划）正常评分（S01-12）。只有两份副本确实不一致时才拒绝，且拒绝发生在 Provider
调用之前。

## 4. 既有会话兼容

- 合法 B2 验证题：两份计划相同 → 正常；
- 只有一份有计划：拒绝（S01-07/08）；
- 两份都无计划：正常（S01-12）。

## 5. 掌握度与推荐

`finalizeAttempt` 的 L1 投影路径未改；`server.recommendations.test.ts`、
`server.learning-continuation.test.ts` 在全量运行中通过。

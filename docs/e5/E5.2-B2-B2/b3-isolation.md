# B3 隔离

原始数据：`assets/end-to-end/verdicts.json`、`assets/evidence-events/*.json`、
`assets/profile-snapshots/*.json`、`server.e52-b2b2-e2e.test.ts`。

## 1. 四种结论走完 finalize

| 结论 | 证据含 `misconception_id` | 证据 `kind` | 误区状态 before → after |
|---|---|---|---|
| `correct_understanding` | 否 | `application` | `active → active` |
| `partial_understanding` | 否 | `application` | `active → active` |
| `misconception_present` | 否 | `application` | `active → active` |
| `insufficient_evidence` | 否 | `application` | `active → active` |

`misconception_id` 只存在于 `attempt.progress.assessment.diagnosis`（内部诊断记录），
`LearningEvent.evidence` 用 `hasOwnProperty` 检查为 false。

## 2. 画像生命周期未推进

`assets/profile-snapshots/*.before.json` 与 `.after.json` 的误区条目：

```
{"misconception_id":"misc_v2_196dc6bd79df0292e04aff1a0416e23f","status":"active"}
```

四种结论前后完全相同。没有 `active → repairing`，没有 `repairing → resolved`。

## 3. e2e 中的同一断言

`server.e52-b2b2-e2e.test.ts`：

- finalize 后 `evidence` 无 `misconception_id`，`evidence.result` 为普通评分结果；
- 画像中该误区 `status` 前后都是 `active`；
- 第三个会话（误区作答）产生 `misconception_present` 后目标仍 `active`。

## 4. 公开投影

公开状态与公开诊断只有 `{verdict, learner_summary}`；`answer_sha256`、
`diagnostic_plan`、指标 id、`basis`、`misconception_id` 都不出现在 HTTP 响应里
（e2e 断言 + 浏览器 W15）。

## 5. 未实现

- 没有证据资格（B3 核心）；
- 没有误区状态推进；
- 没有把诊断接入证据适配器。

B3 未开始。

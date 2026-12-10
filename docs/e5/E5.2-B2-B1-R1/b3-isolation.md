# B3 隔离

原始数据：`assets/http-tests/t12-isolation.json`、`assets/evidence-events/*.event.json`。

## 1. 断言

对四种诊断结论分别走完 `evaluate → finalize`：

| 断言 | 结果 |
|---|---|
| 诊断记录含 `misconception_id` | 是（`misc_v2_fixture_target`） |
| `LearningEvidence` 含 `misconception_id` 属性 | 否（`hasOwnProperty` 为 false） |
| 误区状态 `active → repairing` | 未发生 |
| `repairing → resolved` | 未发生 |
| 证据 `kind` | 仍为题目类型（`application`） |

## 2. 新增字段是否扩大暴露面

本轮新增的 `incomplete_signature_support` / `incomplete_signature_groups` 只存在于：

- `DiagnosisBasisRecord`（内部记录，随 `assessment.diagnosis.basis` 持久化）；
- 公开投影不包含它们：`publicAttemptView` 只取 `{verdict, learner_summary}`。

`diagnostic-persistence.test.ts` 的「F03-13b」用例断言公开视图序列化后不含
`answer_sha256`、指标 id、`misconception_id`。

## 3. 未实现

- 没有证据资格（B3 的核心）。
- 没有误区状态推进。
- 没有把诊断接入证据适配器。

## 4. 未触碰的文件

`repair-target.ts`、`misconception-identity.ts`、`evidence-adapter.ts`、
`state-engine.ts` 在本轮 diff 中为空（`assets/git/baseline.txt`）。

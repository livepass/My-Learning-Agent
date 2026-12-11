# 逐指标闭合 Schema

原始数据：`assets/contract-tests/F02-schema.json`、`assets/contract-tests/ordinary-question.json`、
`assets/recovery/recovery.json`、`assets/reproduction-{before,after}/F02-*.json`。

## 1. 白名单

模型能写的字段只有四个：

```ts
interface RawDiagnosticJudgment {
  indicator_id: string;
  judgment: "supported" | "contradicted" | "not_observed";
  form: "verbatim_quote" | "semantic_paraphrase" | "model_inference" | "not_observed";
  quote?: string;
}
```

被拒绝的字段包括但不限于：`misconception_id`、`question_id`、`question_version`、
`attempt_id`、`diagnostic_version`、`answer_sha256`、`side`、`provenance`、
`qualification`、`verdict`、`basis`、`material_conflict`、
`incomplete_signature_support`。

## 2. 运行时检查顺序

1. 数组本身（`MALFORMED_OUTPUT`）；
2. 元素是普通对象（`MALFORMED_OUTPUT`）；
3. `provenance`（`MALFORMED_OUTPUT`）与 `verdict`（`VERDICT_MISMATCH`）保留专用码；
4. 其余未知字段（`MALFORMED_OUTPUT`）；
5. `quote` 存在但不是字符串（`MALFORMED_OUTPUT`）；
6. `indicator_id` 是字符串、在计划内、不重复（`MALFORMED_OUTPUT` / `UNKNOWN_INDICATOR` / `DUPLICATE_INDICATOR`）；
7. `judgment`、`form` 枚举（`MALFORMED_OUTPUT` / `INVALID_FORM`）；
8. `not_observed` 与引文/形式的组合（`NOT_OBSERVED_WITH_QUOTE` / `INVALID_FORM`）；
9. `verbatim_quote` 缺引文（`INVALID_FORM`）；
10. 引文超长或不在作答中（**降级**为 `not_observed`，`provenance=none`）；
11. paraphrase / inference 携带引文（`INVALID_FORM`）；
12. 计划内每个指标都必须出现（`MISSING_INDICATOR`）。

## 3. F02-01…F02-15

全部通过（`assets/contract-tests/F02-schema.json`）。修正前后对照见
`defect-reproduction.md`。

要点：

- **格式错误 vs 资格不足**：`quote: 123` / `null` / 数组是格式错误，拒绝整份评分；
  引文不存在或超长是资格不足，按冻结规则降级。两者在修正前被混为一谈。
- **普通题不变**：`diagnostic_observations` 只在题目有冻结计划时进入允许字段；
  普通题带该字段仍为 422 `invalid_assessment`（F02-15）。

## 4. HTTP 受控失败

`apps/learning-agent/src/server.e52-b2b1r1-http.test.ts`（2 例，真实服务器 + 真实
HTTP 路由）：

| 场景 | 结果 |
|---|---|
| 观察带 `misconception_id` | 422 `invalid_assessment` |
| attempt stage | `evaluation_failed` |
| 已保存作答 | 保留 |
| 部分诊断 | 未写入（`assessment` 不存在） |
| 普通学习证据 | 未提前写入（公开视图无 assessment / diagnosis） |
| attempt 行数 | 1（重试不新增作答记录） |
| 合法重试 | 200，`correct_understanding` |
| 公开响应字段 | 仅 `{verdict, learner_summary}` |
| finalize 后 | 诊断仍在，证据事件不含 `misconception_id` |

`assets/recovery/recovery.json` 记录了同一路径的服务层结果：R-INJECTED 422、
R-RETRY 200、R-DUPLICATE 0 次模型调用、R-RESTART 诊断仍在。

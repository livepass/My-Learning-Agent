# E5.2-B2-B1 证据资格

实现：`apps/learning-agent/src/learning/diagnostic-derive.ts`
`qualifyDiagnosticJudgments(plan, answer, raw)`。
原始实验：`assets/contract-tests/B-evidence-qualification.json`（B01–B10）。

## 1. 模型允许提交什么

每条观察只允许四个键：`indicator_id`、`judgment`、`form`、`quote`。

| 字段 | 闭集 |
|---|---|
| `judgment` | `supported` / `contradicted` / `not_observed` |
| `form` | `verbatim_quote` / `semantic_paraphrase` / `model_inference` / `not_observed` |

模型**不得**填写 `provenance`（资格）或 `verdict`（结论）——这两个由服务端决定。

## 2. 资格规则

| 输入 | 结果 | 依据 |
|---|---|---|
| `verbatim_quote`，引文非空、≤200 字、且 `answer.includes(quote)` | `qualified` | §6.5 |
| `verbatim_quote`，引文不在作答中 | **降级** `not_observed`（provenance `none`） | §6.5；B02 |
| `verbatim_quote`，引文 >200 字 | **降级** `not_observed` | B03 |
| `semantic_paraphrase` | `weak` | B04 |
| `model_inference` | `weak` | B05 |
| `not_observed` + `form=not_observed` 且无引文 | `not_observed` | 正常 |
| `not_observed` 带引文，或有结论却用 `form=not_observed` | 拒绝 | B10 |
| `supported`/`contradicted` 用 `verbatim_quote` 但缺引文 | 拒绝 | `INVALID_FORM` |

**降级 vs 拒绝**：引文不存在时，正确的结论是「这条观察不成立」，而不是「整份
作答无法诊断」。降级会留痕（`qualification` 文本），永不参与确定诊断；只有结构
层面的错误（未知指标、缺指标、重复、非法形式、模型越权）才拒绝整份输出。

## 3. 拒绝码

| 码 | 触发 | 实验 |
|---|---|---|
| `MALFORMED_OUTPUT` | 非数组 / 非对象条目 / 非字符串 id / 非法 judgment / 模型声明 `provenance` | B06 |
| `VERDICT_MISMATCH` | 模型声明 `verdict` | B07 |
| `UNKNOWN_INDICATOR` | 指标不在冻结计划中 | B08 |
| `DUPLICATE_INDICATOR` | 同一指标出现两次 | `diagnostic-derive.test.ts` |
| `MISSING_INDICATOR` | 计划中某个指标没有任何观察 | B09 |
| `INVALID_FORM` | 非法 form；有结论却用 `not_observed` 形式；paraphrase 带引文 | `diagnostic-derive.test.ts` |
| `NOT_OBSERVED_WITH_QUOTE` | `not_observed` 携带引文 | B10 |

## 4. 必须覆盖全部指标

计划里的每个指标都必须恰好有一条观察。缺一条就无法区分「未观察到」与「模型漏判」，
因此 `MISSING_INDICATOR` 拒绝整份输出（B09）。

## 5. 能力边界（D17-2，如实登记）

- 子串校验只证明**引文来自这份作答**。
- 它**不证明**引文支持该判断。模型把一段正确的话标成 `contradicted`，服务端无法识别。
- `semantic_paraphrase` / `model_inference` 永远是 `weak`，不能单独支撑确定诊断
  （`groupSatisfied` 只认 `provenance === "qualified"`）。
- 本轮没有引入置信度数值，也没有声称能验证语义方向。

## 6. 引文与答案的绑定

`answer` 来自 `attempt.answer`（已保存的作答），不是请求里的新文本。诊断记录另存
`answer_sha256 = sha256(attempt.answer)`，使诊断与作答文本可复核绑定
（`diagnostic-assessment.test.ts`「binds the diagnosis to the saved answer and question」）。

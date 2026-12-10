# 空引文字段闭合（S02）

原始数据：`assets/reproduction-{before,after}/S02-*.json`；
`apps/learning-agent/src/learning/diagnostic-derive.test.ts` 的 S02 用例（7 例）。

## 1. 区分三件事

| 维度 | 检查 | 结果 |
|---|---|---|
| 字段是否存在 | `Object.prototype.hasOwnProperty.call(item, "quote")` | 存在即视为「携带」 |
| 字段类型 | `typeof item.quote !== "string"` | `MALFORMED_OUTPUT` |
| 字段内容 | `item.quote.trim()` | 空 → 格式错误或降级，取决于 form |

## 2. 规则

| form | 携带 quote | 结果 |
|---|---|---|
| `not_observed` | 是（无论内容） | `NOT_OBSERVED_WITH_QUOTE` |
| `not_observed` | 否 | 接受，`provenance=none` |
| `semantic_paraphrase` | 是（无论内容） | `INVALID_FORM` |
| `model_inference` | 是（无论内容） | `INVALID_FORM` |
| `verbatim_quote` | 否 / 空 / 纯空白 | `INVALID_FORM` |
| `verbatim_quote` | 非空且是作答子串 | `qualified` |
| `verbatim_quote` | 非空但不在作答中 | 降级 `not_observed`（`provenance=none`） |
| `verbatim_quote` | 超过 200 字 | 降级 `not_observed`（`provenance=none`） |

格式错误与资格不足分开：前者让整份评分受控失败（`invalid_assessment`），后者按
冻结规则降级，不拒绝整份输出。

## 3. S02-01…S02-12

全部通过（`assets/reproduction-after/S02-cases-after.json`）。修正前 S02-02/03/04/05/06
被接受，见 `defect-reproduction.md`。

## 4. 服务链路

S02-02 与 S02-04 走真实 `evaluateAttempt`：

| 项 | 结果 |
|---|---|
| 状态 | 422 `invalid_assessment` |
| attempt | `evaluation_failed` |
| 作答 | 保留 |
| 部分诊断 | 未写入 |
| 普通证据 | 未提前发布 |
| 合法重试 | 成功（`diagnostic-recovery.test.ts` R12 覆盖同类路径） |
| 新增模型调用 | 无（仍是每次评估一次评分调用） |

## 5. 对既有规则的影响

- S02-09/10/11 证明合法引文、缺失引文、超长引文的既有资格规则没有改变。
- `diagnostic-derive.test.ts` 中原有 qualification 用例（B01–B10 等价项）全部保留并通过。

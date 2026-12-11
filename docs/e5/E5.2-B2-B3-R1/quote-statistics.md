# 引文统计

## 1. 四层分离（§8）

| 层 | 内容 | 谁能判定 |
|---|---|---|
| 1 原始输出 | 模型提交的每个 `quote` 字段，原样保留 | 代码 |
| 2 原始引文 | 该字段是否为空、是否为字符串、是否超过 200 字、是否为作答子串 | 代码 |
| 3 资格化判定 | 生产 `qualifyDiagnosticJudgments` 的 `qualified` / `weak` 与降级原因 | 代码 |
| 4 语义正确性 | 引文是否真的支持该判断 | 只能人工 |

第 4 层本轮未做，`known-limitations.md` 与验收矩阵中登记为待人工审核。

## 2. 旧实现的问题（F06）

旧代码从 `evaluation.outcome.judgments` 取引文。该结果是资格化之后的，被降级为
`not_observed` 的引文不再出现在分母里，于是“引文不在作答中”的错误统计不出来。

复现：2 条提交引文，其中 1 条不在作答中。旧分母 1，旧来源率 1.0。

## 3. 新实现

`scripts/b2b3/quotes.ts`：

- `extractRawQuotes` 读原始回复的 `diagnostic_observations.judgments`，保留每一条
  提交的 `quote` 字段；
- `extractE1Quotes` 读 `diagnosis.evidence_quotes`；
- **空字符串不计为来源**。`"".includes("")` 为 true 是原实现的隐患，现在显式排除；
- 超过 200 字、非字符串、不在作答中分别计数。

`summarizeQuotes` 输出：

```
total_submitted  non_empty_strings  in_answer  source_rate
qualification_rate  empty_strings  non_string_values  too_long  not_in_answer
```

`source_rate = in_answer / total_submitted`；无法解析的回复返回空数组，
`source_rate` 为 null 而不是 0——两者含义不同。

## 4. 实际数值

| 场景 | 提交 | 在作答中 | 来源率 | 证据 |
|---|---:|---:|---:|---|
| 手算夹具（1 真 1 假） | 2 | 1 | 0.5 | `F01-F10-after.json` F06 |
| fixture 全量 E1 | 48 | 48 | 1.0 | `assets/quote-tests/smoke-fixture-c2/summary.json` |
| fixture 全量 E2 | 82 | 82 | 1.0 | 同上 |

fixture 的来源率 1.0 是构造结果（夹具从作答前 20 字取引文），不能作为模型能力证据。

## 5. 单元测试

`assets/quote-tests/unit.txt`，8 个用例：

1. 会被降级的引文仍保留在分母中；
2. 空字符串不算来源；
3. 非字符串引文计数；
4. 超长引文计数；
5. 无法解析的回复返回空数组、来源率为 null；
6. 资格化结果与降级原因附加；
7. E1 空字符串处理；
8. E1 缺少 diagnosis 时无引文。

## 6. 能力边界

子串校验只能证明“引文来自这份作答”，**不能**证明“引文支持这个判断”。模型把引文
读反时，服务端无法发现。这一限制在 D17-2 审核表与 `known-limitations.md` 中保留。

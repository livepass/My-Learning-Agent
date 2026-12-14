# 额度结算策略：批准与实现

## 1. 批准

用户于 2026-12-14 批准「成功且 usage 一致按实测结算、其余保留全额预留」的策略。批准在代码中体现为授权的 `quota_settlement` 字段，值为 `"actual_usage"`。

该字段是**绑定字段**：批准后修改它会使后续请求被守卫拒绝（`changedBindingFields` 包含 `quota_settlement`）。没有这个字段的授权沿用原有全额预留机制。

## 2. 实现

### 2.1 数据

| 文件 | 角色 |
|---|---|
| `ledger.jsonl` | 原始账本，**只追加，永不修改** |
| `settlement.jsonl` | 派生结算视图，每次成功调用一行 |

`settlement.jsonl` 可删除并从账本重放重建；原始预留始终可查。

### 2.2 结算行

```json
{
  "call_id": "call_00004",
  "run_id": "main-formal",
  "reserved_tokens": 4269,
  "settled_tokens": 589,
  "basis": "actual_usage",
  "reason": "ok reply; usage present and equal to the ledger completion",
  "actual_input_tokens": 355,
  "actual_output_tokens": 234,
  "at": "2026-12-14T..."
}
```

### 2.3 判定

只有同时满足以下全部条件才结算：

| 条件 | 检查位置 |
|---|---|
| `reply.status === "ok"` | `ProviderCaller.issue` |
| 输入、输出均为正整数 | `settlementUsage()` |
| 解析出的 usage 与完整响应记录一致 | `settlementUsage()` |
| 完整响应记录与原始 `exchange.usage` 一致 | `settlementUsage()` |

任一不满足 → 不结算，保留全额预留。

`output_truncated`、`error`、`timeout`、`invalid_json`、`unknown` 一律不结算。

### 2.4 额度占用

`occupiedTokens()`：

```
未启用结算 → Σ reserved_tokens            （与 reservedTokens 相同）
启用结算   → Σ (已结算 ? settled : reserved)
```

`reserve()` 与每次请求前的守卫都用 `occupiedTokens()`，所以：

- 在途请求按上界预留。
- 失败/未知请求按上界占用。
- 只有成功且 usage 一致才降到实测。

### 2.5 只结算 Token

费用预留（`reservedCost()`）完全不参与结算。Token 与 CNY 分别管理，Token 结算不会放松费用上限。

## 3. 门禁变化

原有规则「验证的 Token 预留不得超过批准上限」对 156 次 Main 不成立（上界 1,876,692 > 900,000）。启用结算时替换为：

| 规则 | 检查 |
|---|---|
| 授权必须写明 `quota_settlement: "actual_usage"` | 未知名被拒绝 |
| `approved_max_tokens` 不得超过 900,000 | 超过则 `FREE_QUOTA_NOT_VERIFIED` |
| 运行时 `occupiedTokens()` 不得超过 `approved_max_tokens` | 每次请求前 |

未启用结算时，旧规则原样保留。

## 4. 验证

`scripts/b2b3/__tests__/settlement.test.ts`，11 个用例：

| 用例 | 断言 |
|---|---|
| T01 结算写入 | 12 次成功调用产生 12 条结算，`settled < reserved`，账本行未变 |
| T01 占用 | `occupiedTokens < reservedTokens`，等于结算之和 |
| T02 默认关闭 | 无 `quota_settlement` 时无结算文件，占用 = 预留 |
| T02 未知策略 | 被拒绝，0 次请求 |
| T02 绑定字段 | 修改 `quota_settlement` 被识别为绑定变化 |
| T03 Provider 失败 | 失败调用无结算行 |
| T03 截断 | `output_truncated` 无结算行 |
| T03 重复结算 | 同一 call 的第二次结算被忽略 |
| T04 费用 | `reservedCost()` 保持全额 |
| T05 容量 | 40,000 上限下，全额预留超额但 12 次全部完成 |
| T05 对照 | 同一上限下关闭结算则在部分调用后停止 |

全套 18 文件 / 274 用例通过。

## 5. 对 Main 的影响

| 项 | 值 |
|---|---:|
| 历史预留 | 103,379 |
| Main 全额上界 | 1,876,692 |
| 结算后预计占用（P3-R1 实测外推） | 约 214,924 |
| 历史 + 预计 | 约 318,303 |
| 本地预算 | 900,000 |
| 预计余量 | 约 581,697 |

**这仍是期望值，不是上界。** 计划冻结后、评分前仍必须用真实计划重算 `after_plan`；若 `after_plan` 与已占用之和超过 900,000，运行停止。

## 6. 没有改变的东西

- 原始账本、历史预留、P3 与 P3-R1 的全部记录。
- 费用上限机制。
- 调用次数上限。
- 实际付费 0 元。
- `apps/learning-agent/src` 与 `electron`：零改动。

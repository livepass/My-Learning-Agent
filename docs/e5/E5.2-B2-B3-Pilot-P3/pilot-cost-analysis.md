# Pilot 费用与免费额度分析（P3）

## 1. 输出上界

| 项 | 值 |
|---|---|
| `max_completion_tokens` | 3000（含思考与回复） |
| `thinking_budget` | 1024 |
| 10 token 偏差 | +10 |
| 单次输出预留 | 3010 |
| 12 次输出上界 | 36,120 tokens |

## 2. Pilot 预留

| 项 | 值 |
|---|---:|
| 调用 | 12 |
| 输入上界 | 23,581 tokens |
| 输出上界 | 36,120 tokens |
| **Token 预留** | **59,701** |
| 理论费用 | 1.31941 CNY |
| 申请费用上限 | 1.32 CNY |

## 3. Main 初步

| 项 | 值 |
|---|---:|
| 调用 | 156 |
| 输入上界 | 349,893 tokens |
| 输出上界 | 469,560 tokens |
| **Token 预留** | **819,453** |
| 理论费用 | 17.59 CNY |

## 4. 免费额度

| 项 | 值 |
|---|---:|
| 免费额度 | 1,000,000 |
| 本地预留预算 | 900,000 |
| 安全余量 | 100,000 |
| Pilot + Main 合计预留 | 879,154 |
| 是否在预算内 | 是 |

## 5. 三种费用口径

1. **理论费用**：未抵扣免费额度，Pilot 1.32 CNY、Main 17.59 CNY。不因免费额度计为 0。
2. **免费额度消耗**：真实执行后从账本 usage 统计；当前无数据。
3. **实际账单**：需 Provider 账单证据；当前未核实。

## 6. 运行时保护

- 每次请求写入 `reserved_cost` 与 `reserved_input_tokens` / `reserved_output_tokens`。
- 账本同时检查费用上限与 Token 上限。
- 失败、超时、未知调用保留预留。
- 额度耗尽返回 403 `AllocationQuota.FreeTierOnly` → 停止，不切换模型。

## 7. 证据

`assets/authorization/pilot-cost-verification.json`，SHA256 `6021cc743ae3d99f1b750ecfba25e6827f7626a9b9ce8385d6239acc95fd2687`。

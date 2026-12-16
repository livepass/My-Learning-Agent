# Pilot 费用估算

## 1. 状态

```
PILOT_COST_LIMIT_PENDING
COST_LIMIT_NOT_VERIFIED
```

## 2. 已知的调用规模（上限）

| 调用类型 | 次数 | 备注 |
|---|---:|---|
| 诊断计划生成 | 3 | 每题一次，失败不重试 |
| E0 评分 | 3 | |
| E1 评分 | 3 | |
| E2 评分 | 3 | 计划失败时对应 E2 不发出 |
| 合计 | **12** | 失败与超时同样计费 |

## 3. 计价规则（未确认）

`assets/configurations/provider-configuration-proposal.json` 的
`cost_estimation_inputs` 目前为：

```json
{ "input_price_per_1k_tokens": null, "output_price_per_1k_tokens": null }
```

价格必须来自用户确认的计价规则。在得到价格之前：

- 不能给出可执行的费用上限；
- `cost_limit_verified` 保持 false；
- 真实 pilot 以 `COST_LIMIT_NOT_VERIFIED` 被拒绝（集成用例 P13 验证该拒绝路径）。

## 4. 可先固定的量

| 项 | 值 |
|---|---|
| 最大请求数 | 12 |
| 单请求 `max_tokens` | 2000 |
| 超时 | 60000 ms |
| 预估输入 Token（计划） | 未测量（需真实调用） |
| 预估输入 Token（评分） | 未测量 |

Token 用量只有在真实调用后才可得；当前不填写 0 冒充测量值。

## 5. 主实验估算公式（待填）

```
Estimated_Main_Cost
= 12 × 平均计划生成费用
+ 48 × 平均 E0 费用
+ 48 × 平均 E1 费用
+ 48 × 平均 E2 费用
```

输入值全部来自预运行实测。预运行未执行，因此公式只有形式，没有数值。

## 6. 费用限制执行方式

候选方式（需用户选择并确认）：

1. Provider 项目级硬预算（需平台支持与证据截图/记录）；
2. 基于单请求 `max_tokens` 与计价规则的保守上限：`12 × (输入上限 × 输入价 + 2000 × 输出价)`；
3. 预运行前预充值额度。

只有选定其中一种并记录到授权文件的 `cost_limit_enforcement`，才能把
`cost_limit_verified` 置为 true。

## 7. 结论

当前无法验证费用上限，因此不开始真实调用。这不是技术故障，而是缺少用户确认的计价规则。

# Main 执行准备（P3）

## 状态

```
MAIN_NOT_STARTED
MAIN_AUTHORIZATION_NOT_REQUESTED
```

## 免费额度约束

Pilot + Main 合计预留 879,154 tokens，低于 90 万本地预算，保留 10 万安全余量。Main 必须在 Pilot 完成后用实测 Token 重算，并单独授权。

## 启动前条件

1. Pilot 技术验收。
2. 基于实测重算 Main 预留与费用。
3. 用户单独批准 156 次调用、Token 上限与费用上限。
4. 使用 gold-v1 与正式人工标注哈希绑定 Main 授权。

## 重新计算（P3 冻结配置）

| 项 | 值 |
|---|---:|
| Main 调用 | 156 |
| Main Token 预留 | 819,453 |
| Pilot Token 预留 | 59,701 |
| 合计 | 879,154 |
| 免费额度 | 1,000,000 |
| 本地预留预算 | 900,000 |
| 剩余安全余量 | 100,000 |

Pilot 尚未执行，因此该预算仍基于静态 Prompt 估算，未使用实测 Token。Pilot 完成后必须用实测值重算；若实测显著高于估算，Main 可能超出 90 万预算，需要用户重新决定。

Main 仍未开始、未申请授权。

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

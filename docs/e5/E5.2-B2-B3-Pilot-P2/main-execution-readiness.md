# Main 实验执行准备

## 1. 当前状态

```
MAIN_NOT_STARTED
MAIN_AUTHORIZATION_NOT_REQUESTED
```

Main 实验（156 次）未开始，也未申请授权。本轮只验证执行保护与费用机制。

## 2. 与 Pilot 的隔离（已实现并有测试）

| 隔离项 | 机制 | 测试 |
|---|---|---|
| 数据集 | pilot 阶段拒绝 48 条正式数据 | F12 / F07(P1) |
| 标签来源 | `PILOT_REFERENCE_LABEL` 只允许 pilot | F07(P1) |
| 调用上限 | `PILOT_MAX_CALLS = 12`，`MAIN_MAX_CALLS = 156` | F07(P1) |
| 预算 | 授权 `approved_stages` 必须显式包含 `main` | 既有 |
| 目录 | P2 使用独立 `runs/` 与 `call-ledger/` | 预检路径记录 |

## 3. Main 费用估算（初步）

| 项 | 值 |
|---|---:|
| 调用 | 156 |
| 输入上界 | 349,893 tokens |
| 输出上界 | 625,560 tokens（156 × 4010） |
| 保守上限 | 约 0.35 USD |

该数字**不是** Main 的授权依据。获得 Pilot 实测 token、计划长度与失败类型后必须重新计算，并单独申请授权。

## 4. Main 启动前仍需完成

1. Pilot 技术验收（`PILOT_TECHNICAL_PASS`）。
2. 基于 Pilot 实测数据重新计算 Main 费用。
3. 用户单独批准 Main 的 156 次调用与费用上限。
4. 使用 gold-v1 与正式人工标注哈希绑定 Main 授权。

未满足以上条件前，Main 不得执行。

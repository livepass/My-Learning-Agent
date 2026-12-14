# E5.2-B2-B3-Pilot-P3 最终报告

## 1. 基线

| 项 | 值 |
|---|---|
| 起始 HEAD | `dc6beb35b89d5014f6cc265394b58061a70b5ccc`（tree `649c70b…`） |
| 远程 main | `f68f29ad3d186f9cacd6b820baf9c07631f5bfcb`（未修改） |
| 本轮源码 | 见 `assets/git/delivery.txt` |
| 真实模型调用 | 0 |

## 2. 本轮完成

1. 核实 qwen4-max 的官方参数：`max_completion_tokens` 含思维链，`thinking_budget` 默认 131072 且与 `reasoning_effort` 互斥。
2. 配置支持显式 `thinking_budget = 1024`，并校验其小于输出上限、拒绝 `reasoning_effort`。
3. 免费额度以 Token 计：账本新增累计 Token 上限，与费用上限并列。
4. 403 `AllocationQuota.FreeTierOnly` 停止，不切换模型。
5. 重算费用：Pilot 59,701 tokens / 1.32 CNY；Main 819,453 tokens / 17.59 CNY；合计 879,154，低于 90 万预算。
6. 生成 P3 授权申请与预检。

## 3. 测试

| 项 | 结果 |
|---|---|
| 实验测试 | 15 文件 / 233 用例通过 |
| 类型检查 | 退出码 0 |
| 构建 | 成功 |
| 生产目录差异 | 0 行 |
| 真实模型调用 | 0 |

## 4. 授权与执行

用户于 2026-12-14 批准 qwen4-max / 12 次 / 59,701 tokens / 1.32 CNY / 仅 Pilot，正式授权文件已生成并绑定源码、数据、配置与费用核验哈希。

预检中授权、费用、源码、数据检查全部通过，唯一失败项是 `PROVIDER_CREDENTIAL_PRESENT`：本机 Process / User / Machine 三个作用域均无 `B2B3_MODEL_API_KEY`。按「只有 `ready_for_real_calls: true` 才允许执行」的要求，未发出任何请求。

## 5. 状态

```
PILOT_EXECUTION_BLOCKED_AT_PREFLIGHT
EXTERNAL_REAL_MODEL_CALLS_ZERO
MAIN_NOT_STARTED
B3_NOT_STARTED
PRODUCTION_MECHANISM_UNCHANGED
```

适用**情况 D 的凭证子集**（执行中止），原因不是模型或机制故障，而是凭证缺失。

## 5. 研究结论

```
INSUFFICIENT_EVIDENCE
```

## 6. 下一步

1. 在本机设置 `B2B3_MODEL_API_KEY`（账户与工作空间须与批准一致）。
2. 重跑预检至 `ready_for_real_calls: true`。
3. 执行 `pilot-execution-readiness.md` §4 的命令。

未增加预算、未切换模型、未使用 `DASHSCOPE_API_KEY` 绕过。

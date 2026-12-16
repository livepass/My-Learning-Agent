# P3 真实执行授权申请（免费额度）

> 本文件是**申请**，不是批准。`pilot-authorization.pending.json` 保持 `pending`，批准人、时间、预算字段为空。

## 1. 模型变更

P2 配置使用 `qwen3.8-flash`；本轮按任务书改为 `qwen4-max`，理由是用户控制台截图显示该模型有 100 万 Token 免费额度。Pilot 与 Main 必须使用同一模型。

**不修改生产环境默认模型**，只改本轮独立实验配置。生产仍为 `qwen3.8-flash`。

## 2. 申请内容

| 项 | 申请值 |
|---|---|
| Provider | `bailian` |
| Model | `qwen4-max` |
| Endpoint | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| 接入地区 | 华北2（北京） |
| 最大完整输出 Token | `max_completion_tokens = 3000`（含思考与回复）+ 10 偏差 |
| 思考预算 | `thinking_budget = 1024` |
| 思考开关 | `enable_thinking` 不发送（模型默认开启） |
| 最大调用次数 | 12 |
| 理论费用上限 | 1.32 CNY |
| **Token 预留上限** | **59,701 tokens** |
| 运行阶段 | 仅 `pilot` |

## 3. 为什么显式设置 thinking_budget

qwen4-max 默认 `thinking_budget = 131072`，远高于 3000 的输出上限。若不设置，思考过程会吃满整个输出预算，`content` 为空、`finish_reason=length`，拿不到可解析的诊断结果。

显式设为 1024，留出约 2000 token 给回复。该参数与 `reasoning_effort` 互斥，因此 `reasoning_effort` **不发送**（配置校验会拒绝两者同时出现）。

`enable_thinking` 不关闭：关闭会改变模型行为、降低费用，属于为通过 Pilot 调整实验条件。三组与计划生成使用完全相同的 `thinking_budget = 1024`（F02 断言）。

## 4. 实际请求体

```json
{
  "model": "qwen4-max",
  "messages": [{ "role": "user", "content": "<prompt>" }],
  "max_completion_tokens": 3000,
  "thinking_budget": 1024,
  "stream": false
}
```

不发送：`max_tokens`、`reasoning_effort`、`enable_thinking`、`temperature`、`top_p`、`seed`。

## 5. 免费额度约束

| 项 | 值 |
|---|---|
| 免费额度 | 1,000,000 tokens（qwen4-max，华北2） |
| 本地预留预算 | 900,000 tokens |
| 安全余量 | 100,000 tokens |
| Pilot 预留 | 59,701 tokens |
| Main 预留（初步） | 819,453 tokens |
| 合计 | 879,154 tokens |

合计低于 90 万预算，保留 10 万 Token 余量。

运行时用同一账本累计输入与输出 Token 预留，超出即拒绝下一次请求；失败、超时、未知结果仍计入预留。额度耗尽时百炼返回 HTTP 403 + `AllocationQuota.FreeTierOnly`，运行停止，不切换模型。

## 6. 费用口径

理论费用按官方华北2 费率（输入 10 元 / 输出 30 元每百万 Token）计算：Pilot 1.32 CNY，Main 17.59 CNY。**理论费用不因免费额度而计为 0**；免费额度消耗、实际账单是另外两项，需真实执行后分别登记。

## 7. 执行身份

| 项 | 值 |
|---|---|
| Pilot 数据 SHA256 | `1a0e1b22cecc58fa343001ee3aa04bb93ab739ec611693189beef3e72f0ac7c2` |
| Pilot 标注 SHA256 | `06c04bacc6b1aa574ff115e3173d5d0593757ef2c504ad433db0c9eb741c1ad2` |
| 配置 SHA256 | `3f2ffe8a828291498693d83544a60585ea0773a807a1fbdd394525a301bc2139` |
| 费用核验 SHA256 | `6021cc743ae3d99f1b750ecfba25e6827f7626a9b9ce8385d6239acc95fd2687` |
| Phase-zero | `afcac82780a026e1b57b64d8bc441c3f90681d0acdff95d87c3e59121f1f9101` |
| Run ID | `pilot-real` |

本轮代码提交为 `f00549b`（tree `5a4fef8`），源码清单 `8e569be…`（39 文件）。commit/tree 必须在批准时从当时 checkout 读取；清单哈希在代码不变时恒定。

## 8. 待批准时填写

```json
{
  "authorization_status": "approved",
  "approved_by": "<真实批准人>",
  "approved_at": "<ISO 时间>",
  "approved_stages": ["pilot"],
  "run_id": "pilot-real",
  "provider_id": "bailian",
  "model_id": "qwen4-max",
  "approved_max_calls": 12,
  "approved_cost_limit": 1.32,
  "approved_max_tokens": 59701,
  "cost_limit_enforcement": "per-request token and cost reservation, cumulative ledger check before each request, never released",
  "cost_verification_sha256": "6021cc743ae3d99f1b750ecfba25e6827f7626a9b9ce8385d6239acc95fd2687"
}
```

`approved_max_tokens` 是本轮新增字段，与 `approved_cost_limit` 并列，专门保护免费额度。

## 9. 需用户确认

1. 改用 `qwen4-max`。
2. `max_completion_tokens = 3000` + `thinking_budget = 1024`。
3. 不发送 `reasoning_effort`、不关闭思考。
4. 12 次调用。
5. 理论费用上限 1.32 CNY，Token 预留 59,701。
6. 设置 `B2B3_MODEL_API_KEY`（当前 absent）。
7. 控制台确认：免费额度剩余量、免费额度用完即停已开启、Key 属于正确账户与工作空间。

未获批准前，真实模型调用保持 **0 次**。

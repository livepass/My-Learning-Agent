# Provider 与 Model 核实（P3）

## 1. 模型

| 项 | 值 |
|---|---|
| provider_id | `bailian` |
| model_id | `qwen4-max` |
| Endpoint | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| 地区 | 华北2（北京） |
| 免费额度 | 1,000,000 tokens（用户控制台截图） |

生产默认模型仍为 `qwen3.8-flash`，本轮只改独立实验配置。

## 2. 官方参数（qwen4-max）

| 参数 | 官方语义 | 本轮 |
|---|---|---|
| `max_completion_tokens` | 模型输出最大长度，**包含思维链和模型回答**；思考模式下默认 262144 | 3000 |
| `thinking_budget` | 思考过程最大 token；默认 131072；与 `reasoning_effort` 互斥 | 1024 |
| `enable_thinking` | 是否开启思考，默认 `true` | 不发送 |
| `reasoning_effort` | low / high / xhigh，默认 high；与 `thinking_budget` 互斥 | 不发送 |
| `max_tokens` | 在 qwen4-max 上等价于 `max_completion_tokens` | 不发送 |
| 10 token 偏差 | 实际输出与设定值最多相差 10 | 每次输出预留 +10 |

来源：
- https://help.aliyun.com/zh/model-studio/qwen4-max
- https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions/
- https://help.aliyun.com/zh/model-studio/new-free-quota

## 3. 免费额度规则

- 仅华北2（北京）地域模型享有；每模型通常 100 万 Token；90 天有效。
- 输入与输出共用同一额度。
- 默认用完后转按量付费。
- 开启「免费额度用完即停」后，额度耗尽返回 HTTP 403 + `AllocationQuota.FreeTierOnly`，不再计费。
- 该开关默认关闭，需用户手动开启。

## 4. 计价（华北2）

| 项 | 值 |
|---|---|
| 输入 | 10 CNY / 1M tokens |
| 输出 | 30 CNY / 1M tokens |
| 思维链 | 按输出 token 计费 |

## 5. 仍未验证

- 本账户是否可访问 `qwen4-max`。
- 免费额度剩余量。
- `thinking_budget` 是否被实际接受。
- 实际 usage 是否含 `reasoning_tokens`。
- 实际模型名是否与批准一致。

以上只能由获授权的真实 Pilot 验证。

## 6. 凭证

```
B2B3_MODEL_API_KEY: absent
```

只检查存在性。

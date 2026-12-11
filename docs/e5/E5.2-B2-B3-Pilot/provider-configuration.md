# Provider 与 Model 配置

## 1. 当前状态

```
PROVIDER_CONFIGURATION_PENDING
PILOT_COST_LIMIT_PENDING
PILOT_EXECUTION_APPROVAL_PENDING
```

## 2. 项目实际使用的模型（只读观察）

读取 `runtime/config/config.json` 的 `defaultProvider` / `defaultModel`（未读取任何密钥）：

| 项 | 值 |
|---|---|
| `defaultProvider` | `bailian` |
| `defaultModel` | `qwen3.8-flash` |
| `base_url` | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| `api` | `openai-completions` |

这是本项目当前真实使用的组合，因此预运行优先复用，而不是另选一个只为提高指标的模型。

## 3. 建议配置（未确认）

`assets/configurations/provider-configuration-proposal.json` 的 `proposed` 块：

```json
{
  "provider_id": "bailian",
  "model_id": "qwen3.8-flash",
  "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
  "api_key_env": "B2B3_MODEL_API_KEY",
  "temperature": null,
  "top_p": null,
  "seed": null,
  "max_tokens": 2000,
  "timeout_ms": 60000
}
```

- `null` 表示**不发送**该参数，使用 Provider 默认；没有假定模型支持固定温度或固定种子。
- 密钥只从环境变量 `B2B3_MODEL_API_KEY` 读取；不写入仓库、报告或任何资产文件。
- `status` 仍是 `PROPOSAL_PENDING_USER_CONFIRMATION`，预检据此判定
  `PROVIDER_CONFIGURATION_READY = false`。

## 4. 参数一致性（§8.3）

E0 / E1 / E2 使用同一 Provider、同一 Model、相同推理参数、相同输入范围、相同普通评分规则；
每个请求独立，不共享历史消息。E2 的计划生成与评分使用同一模型。

## 5. 需要用户确认的字段

```
provider_id, model_id, base_url, api_key_env,
temperature, top_p, seed, max_tokens, timeout_ms,
input_price_per_1k_tokens, output_price_per_1k_tokens
```

确认后把 proposal 的 `status` 改为 `CONFIRMED` 并回填 `proposed`，预检才会判定配置就绪。

## 6. 模型能力核对清单

| 检查项 | 状态 |
|---|---|
| 是否支持 `/chat/completions` 兼容接口 | 未验证（未调用） |
| 是否返回 `usage.prompt_tokens` / `completion_tokens` | 未验证 |
| 是否返回 `model` 字段 | 未验证 |
| 是否接受 `max_tokens` | 未验证 |
| 是否接受 `temperature` / `top_p` / `seed` | 未验证（当前不发送） |
| 是否支持结构化 JSON 输出 | 未验证 |

这些项目只有在真实预运行后才有证据；本文件不预填结果。

# Provider 与 Model 核实（P2）

## 1. 实际组合

| 项 | 值 | 来源 |
|---|---|---|
| provider_id | `bailian` | `runtime/config/config.json`（只读） |
| model_id | `qwen3.8-flash` | 同上 |
| Endpoint | `https://dashscope.aliyuncs.com/compatible-mode/v1` | 同上 |
| 接入地区 | 中国北京（`dashscope.aliyuncs.com` 为北京接入域名） | 官方文档 |
| API 形态 | OpenAI 兼容 `/chat/completions` | 官方文档 |

**未因其他地区价格更低而切换 Endpoint。** 所有计价与估算基于 `dashscope.aliyuncs.com`。

## 2. 官方参数语义

| 参数 | 官方语义 | 本轮处理 |
|---|---|---|
| `max_tokens` | 对 qwen3.8-flash 只限制回复文本，**不含** chain of thought | **不发送** |
| `max_completion_tokens` | 限制模型输出，**包含** chain of thought 与回复；预算耗尽时 `finish_reason=length`，思考占满时 `content` 可能为空 | 发送，值 4000 |
| 10 token 偏差 | 官方记录实际输出与设定值最多相差 10 个 token | 每次输出预留 +10 |
| `enable_thinking` | 混合思考模型的思考开关，非 OpenAI 标准参数 | 不发送 |
| `thinking_budget` | 思考过程最大 token 数；与 `reasoning_effort` 互斥 | 不发送 |
| `reasoning_effort` | 思考强度 | 不发送 |
| `temperature` | `[0, 2)`，0 无意义 | 不发送 |
| `top_p` | `(0, 1.0)` | 不发送 |
| `seed` | unsigned 64-bit | 不发送 |
| `stream` | 默认 false | 显式 false |

来源：
- https://www.alibabacloud.com/help/en/model-studio/qwen-api-via-openai-chat-completions
- https://www.alibabacloud.com/help/en/model-studio/qwen3-8-flash
- https://www.alibabacloud.com/help/en/model-studio/model-pricing

## 3. 思考模式的实验公平性

**不发送任何思考参数**，让三组与计划生成都使用 Provider 默认行为。

如果显式关闭思考：

- 会降低输出 token 与费用，但改变模型行为；
- 属于为通过 Pilot 调整实验条件，任务书禁止；
- 三组虽然同时关闭，但关闭本身不是项目生产环境的默认行为，外推性下降。

如果显式设置 `thinking_budget`：

- 会改变计费口径，需用户单独批准；
- 与 `reasoning_effort` 互斥，增加参数组合风险。

结论：保持不发送，在 `parameter_status` 中登记为 `not_sent`。

## 4. 计价

| 项 | 值 |
|---|---|
| 币种 | USD |
| 单位 | 每 1M tokens |
| 输入 | 0.15 |
| 输出 | 0.47 |
| 口径 | 最高区域档（Singapore International），作为保守上限 |
| 推理 token | 按普通输出 token 计费，无独立计价项 |

官方价格页：https://www.alibabacloud.com/help/en/model-studio/model-pricing（retrieved 2026-12-14）。

## 5. 仍未验证

以下只能由获授权的真实 Pilot 验证：

- 本账户是否可访问 `qwen3.8-flash`；
- 实际响应是否返回 `usage.prompt_tokens` / `completion_tokens` / `completion_tokens_details.reasoning_tokens`；
- 实际 `model` 字段是否与批准值一致；
- `max_completion_tokens` 是否被实际接受；
- 输出是否稳定为可解析 JSON；
- 真实 token 数与延迟。

## 6. 凭证

```
B2B3_MODEL_API_KEY: absent
```

只检查存在性，未读取或打印内容。`runtime/config/config.json` 内其他 provider 的凭据未读取、未写入任何文件。

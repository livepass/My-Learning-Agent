# Provider 与 Model 核实

## 1. 项目实际使用的组合（只读观察）

读取 `runtime/config/config.json` 的 `defaultProvider` / `defaultModel`（未读取或输出任何密钥）：

| 项 | 值 |
|---|---|
| defaultProvider | `bailian` |
| defaultModel | `qwen3.8-flash` |
| baseUrl | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| api | `openai-completions` |

本轮复用该组合，不做多模型横向比较。

## 2. 官方资料核实

| 项 | 结论 | 来源 |
|---|---|---|
| 模型 ID `qwen3.8-flash` 真实存在 | 是，官方模型列表「文本生成」分类列出 | https://www.alibabacloud.com/help/en/model-studio/models （retrieved 2026-12-13） |
| 支持区域 | 列表指向 `ap-southeast-1` 控制台；计费文档列出 Singapore / Beijing / Hong Kong / Germany / US / Japan 多区域 | 同上 |
| OpenAI 兼容接口 | 官方文档支持 `/compatible-mode/v1` chat completions，响应含 `usage.prompt_tokens` / `completion_tokens` / `model` | https://www.alibabacloud.com/help/en/model-studio/compatibility-of-openai-with-dashscope |
| temperature | 支持，范围 `[0, 2)`；官方说明 0 无意义 | 同上 |
| top_p | 支持，范围 `(0, 1.0)` | 同上 |
| seed | 支持，unsigned 64-bit 整数 | 同上 |
| max_tokens | 支持，含义为「模型可生成的最大 token 数」（输出上限），各模型上限不同 | 同上 |
| stream | 支持，默认 `False` | 同上 |
| 推理 Token 计费 | thinking / non-thinking 使用同一费率；无独立 reasoning-token 计价项 | https://www.alibabacloud.com/help/en/model-studio/billing-for-model-studio |
| 可验证费用限制 | 官方文档未提供项目级硬预算 API；本轮以「调用次数 × max_tokens + 保守输入上限」建立可执行约束 | 同上 |

### 2.1 计价（qwen3.8-flash，USD / 1M tokens）

| 区域 / 部署 | 输入 | 输出 | 免费额度 |
|---|---:|---:|---|
| Singapore — International | 0.15 | 0.47 | 1M tokens |
| Singapore — Global | 0.113 | 0.382 | 无 |
| China (Beijing) | 0.113 | 0.382 | 无 |
| Hong Kong — local | 0.15 | 0.47 | 无 |
| Germany / US — 本地区 | 0.15 | 0.47 | 无 |
| 各区域 Global 部署 | 0.113 | 0.382 | 无 |

本轮估算采用**最高档**（0.15 / 0.47）作为保守上限；未假定免费额度可用。

## 3. 未验证项

官方文档支持某项能力，不等于已通过实际接口验证。以下仍为 `NOT_VERIFIED`，只能由后续获授权的 Pilot 验证：

- 实际 `/chat/completions` 调用是否成功；
- 响应是否确实返回 `usage` 与 `model` 字段；
- 本区域账户是否可访问 `qwen3.8-flash`；
- 输出是否稳定为可解析 JSON（生产解析器会拒绝非 JSON，不自动重试）；
- 真实 Token 数与延迟。

## 4. 凭证

只检查环境变量是否存在：

```
B2B3_MODEL_API_KEY: absent
```

未读取、未输出真实密钥。`runtime/config/config.json` 内存在其他 provider 的凭据，本轮未读取其值，也未写入任何报告或资产文件。密钥不进入仓库、报告或资产。

## 5. 需要用户确认

```
provider_id, model_id, base_url, api_key_env,
temperature, top_p, seed, max_tokens, timeout_ms,
以及是否接受本轮以最高区域档计价作为费用上限
```

在用户确认前，`pilot-execution-config.json` 的 `provider_id` / `model_id` 等字段仍视为「待确认的建议值」，预检与授权不据此放行真实调用。

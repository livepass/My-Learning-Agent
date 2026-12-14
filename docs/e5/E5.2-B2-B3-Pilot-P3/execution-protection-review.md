# P3 执行保护复核

## 1. 本轮改动

只做两项最小适配，不改诊断计划、评分规则、证据资格与服务端推导。

### 1.1 thinking_budget

qwen4-max 是思考模型，默认 `thinking_budget = 131072`，而输出上限只设 3000。若不显式设置，思考会吃满预算，`content` 为空、`finish_reason=length`，拿不到可解析结果。

- `ExecutionConfig` 新增 `thinking_budget: number | null`，`null` 仍表示不发送。
- 校验：必须为正整数；必须**小于** `max_completion_tokens`（否则回答无法输出）；`null` 必须在 `parameter_status` 登记 `not_sent`。
- 校验：拒绝 `reasoning_effort`——官方文档明确两者同时设置会报错。
- `buildRequestBody` 把 `thinking_budget` 放在顶层，与 `model`、`messages` 并列。
- `sentParameters` 记录实际发送值，供响应记录核对。

### 1.2 免费额度 Token 上限

免费额度以 Token 计，不以货币计，因此新增 Token 上限，与费用上限并列：

- `CallLedger` 新增 `maxTokens` 选项与 `reservedTokens()`。
- `reserve()` 在写账本行前检查 `已预留 Token + 本次预留 ≤ 上限`，超出抛 `CostLimitExceededError`。
- 预留字段复用 P2 的 `reserved_input_tokens` / `reserved_output_tokens`，不新建额度系统。
- 失败、超时、未知结果保留预留，不释放。
- 授权新增 `approved_max_tokens`，纳入逐请求绑定比较。
- 费用核验文档新增 `conservative_max_tokens`，门禁校验其不超过 `approved_max_tokens`。

### 1.3 免费额度耗尽停止

- `response.ts` 新增 `FREE_TIER_EXHAUSTED_CODE` 与 `isFreeTierExhausted()`：仅 HTTP 403 且响应体含 `AllocationQuota.FreeTierOnly` 时为真。
- runner 在通用 403 分支之前检查，停止原因记录为 `free tier exhausted (...); not switching models or continuing`。
- 不切换模型、不重试、不继续。

## 2. 未改动

- 生产诊断模块、Prompt、评分算法：0 行改动（测试 F13 断言）。
- gold-v1、人工标注、rubric 修订：哈希与 P1 一致。
- Pilot 数据与参考标签：未增加、未修改。
- 生产默认模型仍为 `qwen3.8-flash`。

## 3. 测试

| 编号 | 内容 | 结果 |
|---|---|---|
| F01 | thinking_budget 发送、校验、互斥 | PASS |
| F02 | 三组与计划参数一致 | PASS |
| F03 | 403 FreeTierOnly 停止 | PASS |
| F04 | Token 上限累计拦截、绑定变更 | PASS |
| F05 | P3 配置与 90 万预算 | PASS |

实验测试 15 文件 / 233 用例通过。

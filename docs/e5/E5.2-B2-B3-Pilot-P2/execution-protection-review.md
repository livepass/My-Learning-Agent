# P2 执行保护复核与修复

## 1. 结论摘要

P1 遗留的四项执行保护问题已全部修复，均有离线测试覆盖（F01–F13，23 例）。本轮真实模型调用 **0 次**。

| 问题 | 状态 | 证据 |
|---|---|---|
| 输出 Token 费用边界不含思考过程 | 已修复 | `config.ts` / `runner.ts`；F01、F03 |
| 逐请求授权复核不完整 | 已修复 | `authorization.ts` / `runner.ts`；F04–F06 |
| 动态 Prompt 未进入费用预算 | 已修复 | `ledger.ts` / `runner.ts`；F07–F09 |
| 未保存完整原始请求与响应 | 已修复 | `response.ts` / `runner.ts`；F10 |

## 2. B01 输出 Token 费用边界

### 2.1 缺陷

`max_tokens: 2000` 在 qwen3.8-flash 上只限制**回复文本**，不含 chain of thought。官方文档：

> `max_tokens` — for other models: limits "the maximum number of tokens for the model response (excluding the chain of thought)."

因此 `12 × 2000` 不是计费输出上界。思考过程可能把预算吃满，`content` 为空，而计费 token 远高于 2000。

### 2.2 修复

- 配置字段由 `max_tokens` 改为 `max_completion_tokens`。官方语义：

> `max_completion_tokens` — Limits "The maximum length of the model output, including the chain of thought and the model response."

- 新增 `output_limit_tolerance: 10`，对应官方 "a difference of up to 10 tokens"。
- `validateExecutionConfig` 拒绝仍带 `max_tokens` 的配置，两个含义冲突的限制不可能同时发送。
- `buildRequestBody` 是唯一构造请求体的函数，`max_completion_tokens` 是唯一输出上限。
- 每次请求的输出预留为 `max_completion_tokens + output_limit_tolerance = 4010`。

### 2.3 思考模式

**未发送** `enable_thinking`、`thinking_budget`、`reasoning_effort`。

理由：

- 三组（计划生成、E0、E1、E2）必须使用完全相同的推理参数；显式开关只在一处生效会破坏公平性。
- 关闭思考会改变模型行为，属于为通过 Pilot 调整实验条件，任务书禁止。
- 发送 `thinking_budget` 会改变计费口径，需要用户单独批准。

`parameter_status` 中三项均登记为 `not_sent`，不是"使用默认值"的假设。

### 2.4 输出预算提高

`max_completion_tokens = 4000`（P1 为 2000）是本轮建议值，理由：思考模式可能占满预算导致无可解析输出。4000 尚未获批，见 `pilot-authorization-request.md`。

## 3. B02 逐请求授权复核

### 3.1 缺陷

P1 的 `authorizationGuard` 只比较 `authorization_status`、`authorization_id`、`approved_stages` 和剩余调用数。修改费用上限、数据哈希、模型或运行目录都不会在运行中被发现。

### 3.2 修复

- `authorization.ts` 新增 `AUTHORIZATION_BINDING_FIELDS`（21 个字段）与 `changedBindingFields()`，逐字段比较规范 JSON。
- runner 的 guard 每次新请求前：
  1. 重新读取授权文件；
  2. 状态非 approved → 立即拒绝；
  3. 任一绑定字段变化 → 拒绝并列出字段名；
  4. 阶段不在批准列表 → 拒绝；
  5. 调用数达到上限 → 拒绝；
  6. 重新哈希费用核验文件，与 `cost_verification_sha256` 不一致 → 拒绝；
  7. 已预留费用超过批准上限 → 拒绝。

覆盖字段：

```
authorization_id, authorization_status, approved_by, approved_at,
approved_stages, approved_max_calls, approved_cost_limit,
cost_limit_enforcement, cost_verification_sha256, run_id,
canonical_run_directory, canonical_ledger_directory,
phase_zero_evidence_sha256, experiment_source_commit, experiment_source_tree,
experiment_source_manifest_sha256, dataset_sha256, annotation_records_sha256,
experiment_config_sha256, provider_id, model_id
```

`authorizationBinding()` 仍保留为指纹，但不再作为完整性证明——P2 直接比较字段本身。

### 3.3 测试

| 测试 | 行为 |
|---|---|
| F04 | 运行中调高 `approved_cost_limit` → 下一次请求前停止 |
| F05 | 运行中修改费用核验文件 → 下一次请求前停止 |
| F06 | 修改 `model_id` → 停止；21 字段逐一可检出 |
| P11（回归） | 撤销授权 → "authorization is no longer approved" |

## 4. B03 动态请求费用保护

### 4.1 缺陷

费用估算使用固定 3,000 token 的 E2 计划块余量，与实际动态 Prompt 无关；运行时不核对累计费用。

### 4.2 修复

- `runner.inputTokenUpperBound(prompt, config)` = `Buffer.byteLength(prompt) + message_overhead_tokens`。中文 1 字 ≈ 3 字节，1 token ≤ 1 字节，偏保守。
- `config.requestCostUpperBound(config, inputTokens)` 计算单次上限：
  `(T_input × p_input + 4010 × p_output) / 10^6`
- `CallLedger` 新增 `maxCost` 选项与 `reservedCost()`：
  - `reserve()` 在写账本行**之前**检查 `已预留 + 本次预留 ≤ 批准上限`；
  - 超出抛 `CostLimitExceededError`，请求不会发出；
  - 预留写入 `reserved_cost`、`reserved_input_tokens`、`reserved_output_tokens`、`reserved_currency`。
- 预留**从不释放**：失败、超时、未知结果都保留，因为可能已被计费。
- 进程恢复时 `reservedCost()` 从账本重算，不重置预算。

### 4.3 测试

| 测试 | 行为 |
|---|---|
| F07 | 长 Prompt 的预留按实际字节增长；超出上限的预留被拒绝 |
| F08 | 费用上限低于单次预留 → 第一次调用即停止，0 请求 |
| F09 | 超时后崩溃恢复，预留保留且不减少，不重复请求 |

## 5. B04 完整响应与请求证据

### 5.1 缺陷

`ProviderResponseRecord` 只保存提取后的文本、模型名、token 数与状态。完整记录哈希不等于保存了完整原始响应。

### 5.2 修复

`liveReply` 现在返回 `{ reply, exchange }`，`exchange` 保存：

```
request:  { url, method, body, body_sha256 }
response: { http_status, body_text, body_sha256, headers }
request_id: Provider 请求 ID（x-request-id 等）
usage:     完整 usage 对象（原样）
reasoning_tokens: completion_tokens_details.reasoning_tokens 或顶层字段
received_at
```

- `body` 是实际发送的请求体（不含 Authorization 头）。
- `headers` 只保留白名单：`x-request-id`、`request-id`、`x-dashscope-request-id`、`content-type`、`date`。
- 非 200 响应保留 Provider 原始错误体（截断 2000 字符），不只保留摘要。
- 非 JSON 响应标记 `invalid_json` / `protocol_incompatible`，不静默当成成功。
- 模型身份不一致（返回模型 ≠ 批准模型）立即停止，`stopReason` 记录两者。
- `exchange` 进入 `ProviderResponseRecord`，其哈希由 P1 的 `responseHash`（完整记录）覆盖。
- 缺失字段写 `null`，不推断。

### 5.3 测试

| 测试 | 行为 |
|---|---|
| F10 | 请求体、原始响应体、两个哈希、request id、usage 均可读；不含 Authorization/Bearer |
| F10 | 429 响应保留 `mock status 429` 原文 |
| F10 | 返回模型不符 → 停止，仅 1 次请求 |
| F03 | reasoning tokens 从 usage 读出，不计入 `output_tokens` |

## 6. 未改动

- 生产诊断模块、Prompt、评分算法：0 行改动（F13 断言）。
- gold-v1、人工标注、rubric 修订：哈希与 P1 一致（见 `pilot-execution-readiness.md`）。
- Pilot 数据与参考标签：未增加、未修改。

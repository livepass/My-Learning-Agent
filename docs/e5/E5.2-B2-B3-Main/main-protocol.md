# 正式 Main 实验协议

> 本文件是**协议**，不是执行记录。本轮真实调用 0 次。

## 1. 模型与参数

与 P3 / P3-R1 完全一致，不因阶段变化调整：

| 项 | 值 |
|---|---|
| Provider | `bailian` |
| Model | `qwen4-max` |
| Endpoint | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| 地区 | 华北2（北京） |
| `max_completion_tokens` | 3000 |
| `thinking_budget` | 1024 |
| `reasoning_effort` | 不发送 |
| `enable_thinking` | 不发送（默认开启） |
| `stream` | false |
| 配置 SHA256 | `7b5bff26d2ffb298f9a6e816daa4e21ea092f5c48c72297bb641df5e123213f8` |

配置文件：`assets/configurations/main-execution-config.json`。

## 2. 数据

| 项 | 值 |
|---|---|
| 文件 | `docs/e5/E5.2-B2-B3-Pilot-P1/assets/dataset/gold-v1.jsonl` |
| SHA256 | `f1852afe554e09edf0866f79ced79ed2cb04fda6a17c235765fd4ab76c3ffc76` |
| 样本 | 48 |
| 题目 | 12（每题 4 样本） |
| 目标误区 | 6 |
| 领域 | python / probability / english |
| 标签分布 | correct 15 / misconception 16 / insufficient 12 / partial 5 |
| 带提示样本 | 3 |

人工标注：`docs/e5/E5.2-B2-B3-Pilot-P1/assets/annotations/annotation-records.jsonl`，SHA256 `b23f3d8e…41fc5b`，48 条，全部 `reviewer_type: human`、`status: confirmed`。

**gold-v1 与人工标注哈希必须保持不变。** 不重新标注、不改标签、不改题。

## 3. 调用构成（156 次）

| 阶段 | 调用 | 说明 |
|---|---:|---|
| 正式计划生成 | 12 | 每题一份，一次为限 |
| E0 | 48 | 每样本一次 |
| E1 | 48 | 每样本一次 |
| E2 | 48 | 每样本一次 |
| **合计** | **156** | |

评分调用顺序沿用既定交错协议：`armOrder(index)` 按样本轮换 `E0,E1,E2` / `E1,E2,E0` / `E2,E0,E1`，使任何一臂都不总是先跑。

## 4. 执行流程

```
1. 提交代码，工作树干净
2. 用户在仓库外绑定授权到当时 HEAD
3. 预检 → ready_for_real_calls: true, gate_reasons: []
4. 生成 12 份正式计划并冻结
5. 【硬门禁】用真实冻结计划渲染全部 144 条评分 Prompt，重算 after_plan
6. 若 after_plan + 历史占用 > 900,000 → 停止，不执行任何评分
   （历史占用 = 已结算调用的实测 Token + 未结算调用的全额预留）
7. 评分：48 样本 × 3 臂，按 armOrder 交错
8. 停止后提交全部结果
```

### 4.1 计划阶段

- 12 次计划生成，每题一次。
- 计划失败（`invalid_plan`、Provider 失败、结果未知）**保留为正式实验结果**，不自动重新生成。
- 失败计划的题目，其 4 个 E2 样本记为 `plan_unavailable`，仍进入分母。

### 4.2 评分前预算核验与逐请求门禁（v2，2026-12-15 批准）

> 变更依据：用户批准方案 B。原「一次性覆盖整个评分阶段的全额预留」门禁在 P3-R1 规模计划下无法通过（评分预留 873,187 > 可用约 661,055），因此改为逐请求门禁；全量估算保留，仅作风险评估。

计划冻结后、任何评分请求发出前，仍然执行：

1. 读取 12 份冻结计划。
2. 由 `runner.ts` 在 `bindPlans()` 之后、评分循环之前调用 `checkScoringBudget()`；它复用 `estimateCallBounds()` 渲染每条待执行评分 Prompt（`after_plan`），只统计待发出的调用。
3. 结果写入运行目录 `scoring-budget.json`，标记 `advisory: true`。
4. 全量数字**不再**作为停止条件：它是风险评估，不是一次性预留。

硬门禁改为**逐请求**，由账本在每次 `reserve()` 前执行：

```
occupiedTokens() + 本次请求保守预留 ≤ approved_max_tokens (796,621)
```

- `occupiedTokens()` 只统计本次 Main 账本；历史 103,379 已从 796,621 中扣除，**不重复计入**。
- 满足即发出；不满足 → 请求不发出，`stopped.json` 落盘，运行停止。
- 成功且 usage 完整、合法、可核验的请求按实测结算；失败、超时、结果未知、usage 缺失或异常的请求保留全额预留。
- 实测消耗**超过**该请求的保守预留时：结算行记录真实消耗（占用相应升高），并立即停止运行，保留证据。
- 预算策略是授权绑定字段 `budget_policy: "per_request_reservation"`，运行中修改会使后续请求被拒。

不修改模型、参数、计划或 Prompt，不缩减样本，不提高预算。

### 4.3 评分阶段

- 48 样本，按数据集顺序。
- 每样本按 `armOrder(index)` 跑三臂。
- 每臂：预留 → 绑定 call_id → 标记 request_issued → 发送 → 保存完整响应 → 解析 → 提交结果。

## 5. 停止条件

任一触发即停止，保留结果，不自动恢复：

| 条件 | 处理 |
|---|---|
| 调用数达到 156 | 停止 |
| Token 预留超限 | 账本拒绝，请求不发出，`stopped.json` 落盘 |
| 费用预留超限 | 同上 |
| HTTP 403 `AllocationQuota.FreeTierOnly` | 停止，不换模型 |
| 返回模型不是 `qwen4-max` | 停止 |
| 凭证无效 / 模型不存在 | 停止 |
| 连续 5 次 Provider 失败 | 停止 |
| 授权任一绑定字段变化 | 停止 |
| 费用核验文件哈希变化 | 停止 |
| 计划阶段预算门禁不通过 | 停止 |
| 评分前预算门禁不通过 | 不发送任何评分请求，`scoring-budget.json` + `stopped.json` 落盘 |

## 6. 证据要求

每次调用必须留存：

- 完整请求体（含 `model`、`messages`、`max_completion_tokens`、`thinking_budget`、`stream`）。
- 原始响应文本与完整 `usage`（含 `reasoning_tokens`）。
- 请求体与响应体的 SHA256。
- `request_id`、HTTP 状态、`finish_reason`、延迟。
- 任务记录：`prompt_sha256`、`raw_response_sha256`、`response_sha256`、`result_sha256`。

计划记录额外留存：`generation_prompt`、`generation_prompt_sha256`、`frozen_plan`、`frozen_plan_sha256`。

## 7. 评价

- 分母为 48 个样本 × 3 臂，任何未执行/无效/计划缺失都计入假阴性。
- 六类结果分别报告：`executed_valid`、`executed_invalid`、`plan_unavailable`、`not_executed`、`result_missing`、`outcome_unknown`。
- 普通评分与专项诊断分开报告，并给出联合有效率。
- 不把 Pilot 的 3 个样本作为正式研究结果。

## 8. 不在本轮范围

- 真实模型调用 0 次。
- 不重新开展 Pilot，不补跑英语 E0/E1。
- 不提前生成正式诊断计划。
- 不重新标注。
- 不修改 B2 生产机制。
- 不开展 B3。
- 不修改 main 分支。

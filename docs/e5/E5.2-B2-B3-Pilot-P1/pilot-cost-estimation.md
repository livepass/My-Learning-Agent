# 真实调用预算与保守费用估算

## 1. 调用预算

### 1.1 Pilot

| 调用类型 | 最大次数 |
|---|---:|
| E2 诊断计划生成 | 3 |
| E0 普通评分 | 3 |
| E1 直接专项诊断 | 3 |
| E2 冻结计划诊断 | 3 |
| **合计** | **12** |

代码约束：`authorization.ts` 的 `PILOT_MAX_CALLS = 12`；pilot 授权 `approved_max_calls > 12` 即拒绝（F07）。计划失败时该题的 E2 评分不发出（`skipped_due_to_plan_failure`），实际调用只会 ≤ 12。

### 1.2 Main

| 调用类型 | 最大次数 |
|---|---:|
| E2 诊断计划生成 | 12 |
| E0 普通评分 | 48 |
| E1 直接专项诊断 | 48 |
| E2 冻结计划诊断 | 48 |
| **合计** | **156** |

代码约束：`MAIN_MAX_CALLS = 156`；main 授权超出即拒绝。main 预算独立授权，不随 Pilot 自动开放。

两阶段总上限：`12 + 156 = 168`。本轮实际授权调用数：**0**。

## 2. 计价依据

| 项 | 值 |
|---|---|
| 来源 | https://www.alibabacloud.com/help/en/model-studio/billing-for-model-studio |
| 获取时间 | 2026-12-13 |
| 币种 | USD |
| 单位 | 每 1M tokens |
| 输入价 | 0.15 |
| 输出价 | 0.47 |
| 口径 | 最高区域档（Singapore International），作为保守上限 |
| 推理 Token | 按普通输出 token 计费，无独立计价项 |

## 3. Token 估算方法

不是实测，是上限：

- 输入：用 runner 实际构造的 Prompt 文本（`buildPlanPrompt`、`buildScoringPrompt`、E1 Prompt），按 **UTF-8 字节数**作为 token 上限（中英混排下 1 token ≤ 1 字节，偏保守）。
- E2 评分 Prompt = E0 Prompt + 3,000 token 的计划块余量（远高于 12 指标 / 8 组的实际上限）。
- 输出：每次调用都按 `max_tokens = 2000` 全额计。

## 4. 估算结果

### 4.1 Pilot（12 次）

| 项 | 上限 |
|---|---:|
| 输入 tokens | 22,813 |
| 输出 tokens | 24,000（2000 × 12） |
| 输入费用 | $0.0034 |
| 输出费用 | $0.0113 |
| **保守上限** | **$0.02** |

### 4.2 Main（156 次，初步）

| 项 | 上限 |
|---|---:|
| 输入 tokens | 337,584 |
| 输出 tokens | 312,000 |
| **保守上限** | **$0.20** |

两阶段合计保守上限：**$0.22**。

`main` 为初步估算；Pilot 实测 Token 后仍需更新，不得当作实际账单。

## 5. 边界声明

- 这是上限估计，不是账单。
- 未假定免费额度可用。
- 未自动追加预算。
- 未将理论费用冒充实际费用。
- 未忽略可能计费的推理 Token（已按输出价计入上限）。

## 6. 可执行约束

没有可用的项目级硬预算 API，因此采用可执行约束：

1. 调用账本在每次请求前写入 `started` 行，进程崩溃也不丢失；
2. 每次请求前重读授权与账本，`calls_used >= approved_max_calls` 即停止；
3. 授权绑定 `cost_verification_sha256`，费用核验文档被改即拒绝；
4. 核验上限 > 批准上限即拒绝；
5. `--cost-limit-verified` 单独不构成证明（F09）。

证据：`assets/authorization/pilot-cost-verification.json`，SHA256 `e86010268ca9b97c9bf78c8b9bc17f50e10df59fd1e583bc95ac14472e9e2ce1`。

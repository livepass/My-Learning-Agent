# Prompt 预算估算修正

## 1. 问题

P3-R1 的 Pilot 只发出 10 次调用（批准 12），第 11 次被 Token 上限拒绝。根因不是账本，而是**估算方法**：

```typescript
// 旧：scripts/e52-b2b3-p3r1-cost.mts
const PLAN_ALLOWANCE = 3000;
const pilotE2 = pilotE0.map((value) => value + PLAN_ALLOWANCE);
```

真实 E2 Prompt 会渲染完整冻结计划，长度是 E0 的 4.3–5.2 倍。三个样本实测：

| 样本 | E0 预留输入 | E2 实际预留输入 | 差额 |
|---|---:|---:|---:|
| P_PY_01 | 1,249 | 5,405 | +4,156 |
| P_PR_01 | 1,149 | 5,953 | +4,804 |
| P_EN_01 | 1,267 | 6,155 | +4,888 |

估算按 +3,000/样本计，实际 +4,613/样本，三样本合计多出 4,848 tokens——正好挤掉最后两个 E0/E1。

## 2. 修正

新增 [scripts/b2b3/budget-estimate.ts](scripts/b2b3/budget-estimate.ts)，估算与发送**共用同一个 Prompt 构建函数**：

| 环节 | 函数 | 说明 |
|---|---|---|
| 计划 Prompt | `buildPlanPrompt`（`plan-freeze.ts`） | 与 runner 生成计划时完全相同 |
| E0 / E1 / E2 Prompt | `armPrompt`（`runner.ts`，本轮新导出） | runner 的评分循环现在也调用它，不再是两份代码 |
| 提示上下文 | `armPrompt` 内部调用 `withHint` | 与发送路径一致 |
| 消息封装开销 | `inputTokenUpperBound`（`runner.ts`） | 字节数 + `message_overhead_tokens` |
| 输出预算 | `max_completion_tokens + output_limit_tolerance` | 每次 3,010 |

`runner.ts` 的评分循环改为调用 `armPrompt`，所以「估算用的字符串」和「真正发送的字符串」在代码层面是同一个函数产生的，不存在两处维护。

旧常量 `PLAN_ALLOWANCE = 3000` 已从 `e52-b2b3-p3r1-cost.mts` 删除。`e52-b2b3-p1-cost.mts` / `p2-cost.mts` / `p3-cost.mts` 是历史轮次已交付的证据文件生成器，保持原样不改。

## 3. 两种精度，明确区分

| 精度 | 何时可用 | E2 如何计价 |
|---|---|---|
| `before_plan` | 计划尚未生成（正式 Main 申请阶段） | 渲染**契约允许的最大计划**：12 指标 × 400 字描述、8 组 × 全引用，用真实构建函数生成 |
| `after_plan` | 计划已冻结 | 用真实冻结计划逐样本渲染 |

最大计划由 `worstCasePlan()` 构造，并通过测试断言：

- 12 个指标、8 个组、每条描述 400 字、ID 不超 48 字符。
- 对每个真实样本，worst-case 的 E2 上界 ≥ 真实计划的 E2 上界。
- 因此 `before_plan` 总量 ≥ `after_plan` 总量，事前批准的额度不会被事后计划撑破。

## 4. 离线验证：估算与账本逐条一致

`e52-b2b3-p3r1-cost.mts` 现在对 P3-R1 已发出的 10 次调用逐条重算，并与账本记录的 `reserved_input_tokens` 比较：

```
replay_all_match: true
replay_compared: 10
```

10/10 完全相同。这正是旧方法无法通过的检查——旧估算的 E2 是 4,249 / 4,149 / 4,267，账本是 5,405 / 5,953 / 6,155。

## 5. P3-R1 修正后的数字

| 项 | 旧估算 | 新 `before_plan` | 新 `after_plan` |
|---|---:|---:|---:|
| 计划 3 次输入 | 3,980 | 10,184 | 10,184 |
| E0 3 次输入 | 3,665 | 3,665 | 3,665 |
| E1 3 次输入 | 5,107 | 5,107 | 5,107 |
| E2 3 次输入 | 13,665 | **75,356** | **17,513** |
| 输入合计 | 26,417 | 94,312 | 36,469 |
| 输出（12 × 3010） | 36,120 | 36,120 | 36,120 |
| **预留总量** | 62,537 | **130,432** | **72,589** |
| 费用上限 | 1.35 | 2.03 | 1.45 |

旧估算的 62,537 与上一轮实际写入的 65,905 不同：上一轮额外把 E2 的 3,000 常量也乘进了输出侧口径，且历史计算有独立差异。本轮以重算脚本的输出为准，不试图复现旧数字。

`after_plan` 的 72,589 才是「计划已知时的精确预留」。P3-R1 批准的 65,905 低于这个数，所以 12 次必然不够——**即使没有估算错误，65,905 也只够约 11 次**。这一点上一轮没有算出来，本轮补上。

`before_plan` 的 130,432 远高于实际，因为最大计划比真实计划长 4 倍多。它适合做「计划未生成时」的审批上界，不适合做日常估算。

## 6. 正式 Main 的估算

见 `main-budget.md`。正式计划尚未生成，只能用 `before_plan`：**1,876,692 tokens / 28.16 CNY**。

## 7. 证据

- 修正后的 P3-R1 重算：`docs/e5/E5.2-B2-B3-Pilot-P3-R1/assets/authorization/pilot-cost-recompute.json`（`72ad16af…`）
- 旧文件 `pilot-cost-verification.json`（`c14c70db…`）是已执行授权的绑定证据，**保持原样未覆盖**。
- 测试：`scripts/b2b3/__tests__/main-readiness.test.ts` G01（5 个用例）。

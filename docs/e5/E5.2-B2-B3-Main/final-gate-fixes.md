# 正式执行门禁修正（M01–M04）

> 本轮真实模型调用 **0 次**。仅修正正式执行接口，不改认知诊断机制、不改正式数据与标注。

## 1. 起因

独立源码审查在 156 次 Main 授权前发现四处会在正式执行时暴露的问题：费用核验文件的字段契约、评分前预算门禁缺失、预检只支持 pilot、结算记录缺少一致性校验。四项都在离线可复现，因此先修再申请授权。

## 2. M01：费用核验文件与读取契约

**问题**：`main-cost-verification.json` 把 `conservative_max_cost` / `conservative_max_tokens` 放在 `before_plan` 内部，而 `loadCostVerification` 读顶层。P3-R1 的文档两个字段在顶层，所以当时没暴露。按原样执行 Main，门禁会以 `COST_LIMIT_NOT_VERIFIED: cost verification reports no conservative ceiling` 拒绝一份本身正确的文档。

**修正**：

| 位置 | 改动 |
|---|---|
| `scripts/b2b3/cost-verification.ts`（新） | 唯一的读取实现，从 `runner.ts` 移出 |
| `scripts/b2b3/runner.ts` | 改为导入共享读取器 |
| `scripts/e52-b2b3-pilot-preflight.mts` | 删除本地副本，改为同一读取器 |
| `scripts/e52-b2b3-main-cost.mts` | 顶层写出两个字段，同时保留 `before_plan` 内的可读副本 |

没有采用「读取器兼容两种形状」的做法：那会让两份文档再次分叉。也没有忽略费用字段、把上限设为 `null` 或绕过门禁。

重新生成的哈希：`08f470ec35f4e41208d3fc09e8ae6c02d86e5ab9ec8cf7cd76349e92709ad0e1`（旧 `2de15b04…` 作废，文档中已替换）。

## 3. M02：评分前预算硬门禁

**问题**：协议 §4.2 要求「计划冻结后、任何评分请求前」用真实计划重算预算，但 runner 里没有这一步。`after_plan` 只存在于文档里。

**修正**：`runner.ts` 在 `runs.bindPlans()` 之后、评分循环之前调用 `checkScoringBudget()`（实现于 `budget-estimate.ts`，复用 `estimateCallBounds()`，即同一 `armPrompt` 渲染器）：

1. 渲染每条**待发出**评分 Prompt 的输入上界 + 输出上界。
2. 与 `ledger.occupiedTokens()`、`ledger.tokenCeiling` 比较。
3. 结果写入运行目录 `scoring-budget.json`（无论通过与否）。
4. 不通过 → 置停止标志，评分请求 0 次，`stopped.json` 落盘，计划保持冻结。

计数规则（只统计待发出）：

| 任务状态 | 是否计入待发预留 | 理由 |
|---|---|---|
| 无任务 / `not_started` | 是 | 尚未发出 |
| `not_issued` | 是 | 预留被拒，请求从未到达 Provider |
| `failed` | 否 | 终态，不重试 |
| `result_committed` | 否 | 已付费 |
| `raw_response_saved` | 否 | 离线解析，免费 |
| `reserved` / `request_issued` / `outcome_unknown` | 否 | 可能已发出，预留已在占用中 |
| E2 且计划不可用 | 否 | 永不调用，仍进评价分母 |

计划生成调用不计入：它们已执行、已在账本里，重复计算会虚增。失败计划的 E2 不计入待发。没有用 Pilot 平均长度代替实际渲染。

CLI：`--stage main` 默认开启，其他阶段用 `--scoring-budget-gate` 显式开启。

**与结算的关系**：门禁比较的是**预留**，不是实测消耗——即任务书要求的「当前占用 + 待执行评分预留 ≤ 批准上限」。它一次覆盖整个评分阶段。结算只降低**已完成**调用的占用，因此它不能帮门禁通过，两者不互相替代。

**门禁的可行性（重要）**：按任务书 v1 公式，门禁会在计划冻结后一次性比较 144 条评分的**全额预留**。用 P3-R1 三份真实计划按领域代理渲染，评分预留合计 **873,187**，而批准上限 796,621 下评分开始时可用约 661,055——缺口约 212,132。

用户于 2026-12-15 批准**方案 B**（`main-authorization-request.md` §6.1）：全量估算保留为 `advisory` 风险评估，硬门禁改为逐请求 `occupiedTokens() + 本次预留 ≤ 796,621`。代码随之调整：`checkScoringBudget` 只记录不拦截；`budget_policy: "per_request_reservation"` 成为绑定字段；实测超过单次预留时记录真实消耗并立即停止（`over_reservation` 结算行）。

## 4. M03：正式 Main 预检

`e52-b2b3-pilot-preflight.mts` 复用同一 `checkExecutionGate()`，新增：

| 参数 | main 默认 |
|---|---|
| `--stage` | `main` |
| `--expected-samples` | 48 |
| `--planned-calls` | 156 |

标注检查按阶段分支：main 要求 48/48 `reviewer_type: human` + `reviewer_id` + `status: confirmed`，且 `PILOT_REFERENCE_LABEL` 计数必须为 0。没有新增第二套授权框架，也没有用 test 模式绕过。

离线运行结果（`assets/preflight/preflight-main.json`）：

- `FORMAL_ANNOTATIONS_HUMAN_CONFIRMED`：**48/48**，0 条 Pilot 参考标签。
- `COST_VERIFICATION_PRESENT`：读到 28.16 CNY / 1,876,692 tokens。
- `DATASET_COVERAGE`、`DATASET_VALID`、`EXPERIMENT_SOURCE_MANIFEST`：通过。
- 剩余失败全部是预期的：工作树有未提交改动、环境无凭证、授权仍是 `pending`。

该报告是**提交前快照**（因此 `EXPERIMENT_SOURCE_CLEAN` 失败）。正式预检必须在修正提交之后、在仓库外绑定授权到实际 HEAD 时重跑，那一次要求 `ready_for_real_calls: true`、`gate_reasons: []`。

## 5. M04：结算记录一致性

**问题**：`occupiedTokens()` 直接信任 `settlement.jsonl` 里写的 `settled_tokens`。文件是普通 JSON，被改动、截断或写入异常时，额度占用会被悄悄降低。

**修正**：`ledger.ts` 新增 `verifySettlement()`，每条结算记录必须同时满足才降低占用：

| 条件 | 不满足时 |
|---|---|
| 账本里有该 `call_id` | 保留全额预留 |
| 该调用完成行为 `ok` | 保留全额预留 |
| 输入、输出都是正整数 | 保留全额预留 |
| 与账本完成行记录的 usage 完全一致 | 保留全额预留 |
| 结算量 ≤ 该调用的预留 | 保留全额预留 |
| 记录里的 `reserved_tokens` 与账本一致（若存在） | 保留全额预留 |

同一 `call_id` 仍以首条记录为准。原始 `ledger.jsonl` 不改。历史 P3 / P3-R1 账本没有 `settlement.jsonl`，占用恒等于预留（测试断言 63,537）。

## 6. 离线验收

`scripts/b2b3/__tests__/main-gate.test.ts`（15 用例）与既有套件：

| 测试项 | 结果 |
|---|---|
| 实际 Main 费用文件能被门禁读取 | M01：顶层值 = `before_plan` 值；门禁无 `COST_LIMIT_NOT_VERIFIED` |
| 嵌套-only 文档不产生虚构上限 | M01：返回 `undefined` |
| 正式 Main 预检验证 48 条人工标注 | M03：48/48，无 Pilot 标签 |
| 计划冻结后预算充足 | M02：`fits: true`，9 条评分全部发出 |
| 计划冻结后预算不足 | M02：只发出 3 条计划请求，评分 0 次，`scoring-budget.json` + `stopped.json` 落盘 |
| 失败计划 E2 不发送、仍进分母 | M02 计数规则 + 既有 I09 |
| 历史额度不被重复使用 | M04：R1 账本 63,537，占用 = 预留 |
| 异常结算记录不降低占用 | M04：缺行、usage 不符、负数/零/小数、超额、非 `ok` 六种 |
| 超限停止持久化 | M02 端到端 + 既有 F04 |
| 生产代码零改动 | `apps/learning-agent/src`、`electron` 无 diff |

全量：**19 文件 / 289 用例通过**；`tsc -p scripts/b2b3/tsconfig.json --noEmit` 退出 0；`npm run build` 成功。

## 7. 未改变

- 模型、推理参数、Prompt、计划校验、E2 证据资格与服务端推导。
- gold-v1、人工标注、Pilot 参考标签、已归档的计划与原始响应。
- 预算上限 900,000、实际付费 0 元、调用上限 156。
- 原始账本与历史预留。

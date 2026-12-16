# 执行保护修复

三处修改，全部在实验执行层，`apps/learning-agent/src` 与 `electron` 零改动。

## 1. 停止状态持久化

### 1.1 原问题

P3-R1 第 11 次调用被 Token 上限拒绝，进程以退出码 1 结束，但运行目录里**没有 `stopped.json`**。

原因：`CallLedger.reserve()` 抛出 `CostLimitExceededError`，异常从 `callBound` 一路抛到 `runExperiment` 之外。`stops.save()` 在函数的正常返回路径上，异常路径直接跳过它。任务记录停在 `reserved`，而 `accounting.ts` 把 `reserved` 归为 `unknown_outcome`——意思是「可能已经发出、已计费、不能重试」，但实际一个字节都没发。

### 1.2 修复

| 改动 | 文件 | 行为 |
|---|---|---|
| 新任务状态 `not_issued` | `tasks.ts` | 预留被拒、账本无行时使用；可回到 `reserved`，永不视为已计费 |
| `accounting` 归类 | `accounting.ts` | `not_issued` → `pending_external`（仍欠一次调用），不是 `unknown_outcome` |
| 拒绝时标记任务 | `runner.ts callBound` | 捕获 `BudgetExhaustedError` / `CostLimitExceededError` / `StopConditionError`，把任务转到 `not_issued`，记录停止原因与任务 id，然后**照常抛出**（保持既有契约） |
| 异常路径保存停止 | `runner.ts runExperiment` | `catch` 里若 `caller.stopRequested`，先写 `stopped.json`（含 `task_id`），再 rethrow |
| `StopRecord.task_id` | `runner.ts` | 记录被拒任务，便于复盘 |

### 1.3 保证

- **超限请求不发出**：账本在写行之前就拒绝，`callBound` 之前没有任何网络调用。
- **停止原因持久化**：正常停止与异常停止两条路径都写 `stopped.json`。
- **区分未发出与未知**：`not_issued`（未发、未计费）vs `outcome_unknown`（可能已发、已计费）。
- **不自动重试**：`not_issued` 的任务下次运行可以重新预留，但必须显式 `--resume-after-stop`；`outcome_unknown` 仍然永不重试。
- **重启不绕过门禁**：`previousStop` 检查在第一次请求之前，未带 `resumeAfterStop` 时直接抛 `StopConditionError`。

### 1.4 验证

`p3.test.ts` F04「stops a pilot run whose token ceiling is below one call, and persists the stop」：

- 运行抛出 `free-quota token budget`。
- `provider.requests.length === 0`。
- `stopped.json` 存在，`reason` 含配额错误，`task_id` 为 `plan:P_Q_PY_01`。
- 任务状态 `not_issued`，`call_id` 为 `null`。
- `ledger.jsonl` 为空。

## 2. 授权时间检查

### 2.1 原问题

P3-R1 的授权文件写 `approved_at: 2026-12-14T08:20:00.000Z`，而运行在 `08:05:09` 就发出了第一个请求。原门禁只检查「字段非空」，因此这条晚于执行的记录被接受了。

### 2.2 修复

`authorization.ts` 在 `STAGE_AUTHORIZED` 下新增：

- `approved_at` 必须匹配 `^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$`。
- 不得晚于执行时间 + `APPROVAL_CLOCK_SKEW_MS`（2 分钟）。
- `GateInput.now` 可注入固定时刻，便于确定性测试。

不改历史授权文件，不降低 commit/tree/manifest 的任何校验。

### 2.3 验证

`main-readiness.test.ts` G02（5 个用例）：

| 用例 | 期望 |
|---|---|
| 批准早于执行 | 通过 |
| 批准晚 30 秒（钟差内） | 通过 |
| 批准晚 15 分钟（P3-R1 的形状） | 拒绝，理由含 `later than the execution time` |
| 非 ISO 时刻（`2026-12-14`、`14/12/2026 08:00`、`yesterday`、带 `+08:00`） | 拒绝 |
| 钟差上限 | ≤ 5 分钟 |

## 3. 指标分母核验

### 3.1 原问题

`e52-b2b3-metrics.mts` 对「有任务记录但无结果」与「根本没有任务」都只看 `run.json` 的 `completed`：

- 计划非法时，runner 从不创建 E2 任务（`arm === "E2" && !plan` 直接跳过）。
- 该 case 没有结果、没有任务、不在 `completed`，于是被判为 `not_executed`。

结果是 P3 的三次「计划非法导致 E2 无法执行」被误报为「运行没走到」，把计划失败混进了执行顺序问题。

### 3.2 修复

`readPlanStatus()` 读取 `plans/*.json` 的 `status`；E2 且计划不可用时判 `plan_unavailable`。同时 `not_issued` 错误码映射为 `not_executed`。

六类分母全部可区分：

| 类别 | 判定 |
|---|---|
| `executed_valid` | 有结果且 verdict 合法 |
| `executed_invalid` | 有结果但 verdict 非法或缺失 |
| `plan_unavailable` | E2 且该题计划非 `valid` |
| `not_executed` | 无结果、未完成、非计划原因（含预算拒绝） |
| `result_missing` | `run.json` 标记完成但结果文件缺失 |
| `outcome_unknown` | 任务停在 `request_issued` / `reserved` / `outcome_unknown` |

所有预期样本都进入分母：`computeMetrics` 以数据集为权威列表，缺行计为该类别的假阴性。

### 3.3 验证

`main-readiness.test.ts` G03（3 个用例）：

- P3 归档：E2 `plan_unavailable = 3`，`not_executed = 0`。
- P3-R1 归档：E1 `not_executed = 1`，`plan_unavailable = 0`；E2 `executed_valid = 3`。
- 单元用例：`plan_unavailable` / `not_executed` / `result_missing` 各计 1，同一类别的 support 为 3、假阴性为 3，`complete = false`。

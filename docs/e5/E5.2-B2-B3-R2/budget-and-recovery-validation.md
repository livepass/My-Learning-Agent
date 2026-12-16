# 预算与恢复验证

## 1. 实际调用数对照

所有集成测试都让本地模拟 Provider 记录它**实际收到**的 HTTP 请求，再与运行账本对照。

| 用例 | 模拟 Provider 收到 | 账本唯一调用 | 说明 |
|---|---:|---:|---|
| I01 未授权 | 0 | 0 | 门禁在请求前拒绝 |
| I02 数据集哈希不符 | 0 | 0 | 同上 |
| I02b 配置哈希不符 | 0 | 0 | 同上 |
| I03 标注记录为空 | 0 | 0 | 同上 |
| I11 更换 run_id | 0 | 0 | `STAGE_AUTHORIZED` |
| I12 源码清单不符 | 0 | 0 | `EXPERIMENT_SOURCE_FROZEN` |
| I15 授权撤销 | 0 | 0 | `STAGE_AUTHORIZED` |
| I16 未实现阶段 | 0 | 0 | 退出码 2 |
| 成本限制无执行方式 | 0 | 0 | `CALL_BUDGET_APPROVED` |
| I04 pilot | 12 | 12 | 3 计划 + 9 评分 |
| I05 主实验 | 156 | 156 | 12 计划 + 144 评分 |
| I14 完成后再运行 | 0（新增） | 156 | 全部复用 |
| I06 中断于 50 次后恢复 | 156 | 156 | 见第 2 节 |
| I07 请求已发未回 | 0（崩溃前未发出） | ≥ 1 | 见第 3 节 |
| I08 回复已存未提交 | 156 | 156 | 见第 4 节 |
| I09 计划首次非法 | 1 计划 + 12 评分 | 13 | 见第 5 节 |
| I10 并发两进程 | ≤ 156 | ≤ 156 | 见第 6 节 |
| I13 连续五次故障 | 5 | 5 | 见第 7 节 |

账本允许「保守多计」：已预留但尚未发出的调用会留在账本里。模拟 Provider 的计数只会
小于或等于账本，不会反过来。

## 2. I06：156 次预算，已完成 50 次后恢复

```
第一次运行：在第 50 个 result_committed 处模拟进程终止
  → 模拟 Provider 收到 50 次请求
  → 账本 issued 50

第二次运行（同一授权、同一目录）
  → 门禁 planned_calls = 106（未冻结计划 + 未提交评分）
  → 50 + 106 = 156，通过
  → 模拟 Provider 累计 156 次
  → 账本 issued 156
```

R1 在同一情形下会算 `50 + 156 > 156` 并拒绝（`assets/defect-reproduction/R1-defects.txt`）。

## 3. I07：请求已发出但回复未保存

注入点在 `request_issued` 之后、HTTP 请求之前。崩溃后：

- 模拟 Provider 收到 0 次请求（这次调用确实没发出）；
- 账本已有一条 `started` 行，计入预算；
- 恢复时该计划任务被冻结为 `request_outcome_unknown`，不再请求；
- 账本唯一调用数 ≥ 模拟 Provider 计数（保守多计）。

这正是任务书 §4.5 要求的处理：无法确认是否真正发出时，按「可能已经调用」计费。

## 4. I08：回复已保存但结果未提交

注入点在 `raw_response_saved` 之后、结果写入之前。恢复时：

- 读取 `raw/score:*.txt`；
- 用同一 `parseArm` 离线解析；
- 写入结果、补 `result_committed`；
- **不发出任何新请求**。

最终模拟 Provider 计数与账本一致（156 / 156）。

## 5. I09：计划首次非法

模拟 Provider 第 1 个请求返回非 JSON。

- 计划记录状态 `invalid_plan`，原始回复被保存；
- 该题 4 条作答的 E2 记 `plan_unavailable`，不再请求 E2（模拟 Provider 的 E2 计数为 0）；
- 第二次运行不会重新生成计划（计划请求计数仍为 1）。

## 6. I10：两个进程同时启动

两个真实子进程（`runner.test.ts` 的 S01-03b）与两个并发 `runExperiment`（I10）都验证：

- 最多一个进程进入调用阶段；
- 另一个被 `LockHeldError` 拒绝，或以退出码 2 结束；
- 账本唯一调用数不超过一次完整运行。

## 7. I13：连续五次故障

模拟 Provider 前 5 个请求都返回 HTTP 500。

- 第 5 次失败后停止，模拟 Provider 计数为 5；
- `plans/Q_PY_01.json` 保存 `provider_failure` 与原始（空）回复；
- 停止条件不会因为重启而清除：计划已冻结，恢复运行不会重试该题。

## 8. 预算口径

`summarizeBudget` 输出：

```
approved_max_calls
issued_calls          唯一 call_id 数（含失败与未知）
remaining_budget      max(0, approved - issued)
unknown_outcome_calls started 或 unknown 的调用数
```

fixture 主实验实测：`issued 156 / unknown 0`。fixture 运行没有真实授权，账本上限取 10000；
交付目录的指标报告用 `--approved-max-calls 156` 复核，得到 `remaining 0`，与主实验的预算
规模一致。真实运行的 `approved_max_calls` 只来自授权文件。

## 9. 证据

- `assets/concurrent-execution/`：并发用例输出
- `assets/interruption-recovery/`：中断与恢复用例输出
- `assets/call-ledger/fixture-main-c3/ledger.jsonl`：312 行 / 156 唯一调用
- `assets/frozen-plans/`：12 份计划记录
- `assets/test-logs/experiment-tests.txt`：11 文件 / 140 用例

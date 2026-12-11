# 调用预算保护与运行账本

## 1. 分批预算（§4.2）

| 批次 | 内容 | 计划调用 | 本轮状态 |
|---|---|---:|---|
| 第一批 | 独立预运行 | 12 | 协议与数据集就绪，未获批准 |
| 第二批 | 固定题目计划生成 | 12 | 协议就绪，未获批准 |
| 第二批 | 48 条样本 E0/E1/E2 主评分 | 144 | 协议就绪，未获批准 |
| 第三批 | 重复稳定性 | 72 | 未启动 |
| 第四批 | 出题质量与完整链路 | 30 | 未启动 |

第一、二批合计 168 次。本轮**没有**批准任何批次，授权文件的 `approved_max_calls`
为 null。

## 2. 账本实现

`scripts/b2b3/ledger.ts`。每次调用产生两行：`started` 行在请求发出前追加，
完成行在收到结果后追加。

每条记录字段（§4.3 要求的全部字段）：

```
run_id  call_id  stage  case_id  question_id  target_id  arm  call_type
repeat_index  retry_index  request_sha256  plan_sha256  provider_id  model_id
requested_at  completed_at  status  finish_reason  input_tokens  output_tokens  latency_ms
```

预算口径：

- `used()` 返回**唯一 call_id 数**，start/complete 两行只算一次；
- 失败、超时、结果未知的调用都计入；
- 两个 `CallLedger` 实例指向同一目录时共享预算；
- 进程重启后从文件恢复，不重置。

## 3. 调用前保护（§4.4）

```
reserve()  →  发出请求  →  complete()  →  streak.record()
```

`reserve()` 在预算耗尽时抛 `BudgetExhaustedError`，请求不会发出。账本行先落盘，
所以即使进程在请求中途被杀，这一次调用也已经计入。

## 4. 停止条件（§4.5）

| 条件 | 实现 |
|---|---|
| 授权预算耗尽 | `reserve()` 抛错，运行终止 |
| 连续 5 次 Provider 不可用或限流 | `FailureStreak(5)`，`tripped` 时抛错 |
| 某组持续性配置错误 | 由门禁在运行前拦截（provider/model/凭证） |
| 模型版本非预期变化 | 真实运行登记 `provider_id` / `model_id`；版本信息缺失时记 `version_source: "unavailable"` |

## 5. 实测

| 场景 | 结果 | 证据 |
|---|---|---|
| 预算 3，第 4 次调用 | 抛 `BudgetExhaustedError` | `ledger.test.ts` |
| 失败请求计费 | 计入 | 同上 |
| 结果未知计费 | 计入 | 同上 |
| 重启不重置 | 计入 | 同上 |
| 两个实例共享预算 | 计入 | 同上 |
| 连续 5 次故障 | `tripped === true` | `ledger.test.ts`；`F01-F10-after.json` F02 |
| fixture 全量运行 | 156 次调用，全部 ok | `assets/call-ledger/smoke-fixture-c2/ledger.jsonl` |
| 再次运行同一目录 | 仍为 156 次，未新增 | `assets/recovery/smoke-fixture-c2/resume.txt` |

账本文件核对：312 行 = 156 条 start 行 + 156 条 complete 行；唯一 `call_id` = 156。

## 6. fixture 模式的上限

fixture 模式没有授权文件，账本上限取 10 000，仅用于防止脚本失控。它不构成真实调用
授权：`PROVIDER === "fixture"` 时不会读取凭证，也不会发出网络请求。

## 7. 未做与不能声称的事

- 未执行任何真实模型调用，`REAL_MODEL_CALLS_ZERO`。
- 未批准任何批次，`CALL_BUDGET_APPROVED` 在真实运行前必然失败。
- 账本里的 token 与延迟字段在 fixture 模式下为 null（无真实计费数据）。

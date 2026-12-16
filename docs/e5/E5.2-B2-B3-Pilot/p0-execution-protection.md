# P0 执行保护修正

## 1. P0-01 严格预算下的恢复口径

### 1.1 R2.1 的缺陷

`remainingCalls()` 只排除 `result_committed` 的评分任务。于是：

- 已发出请求、结果未知的任务（`request_issued` / `outcome_unknown`）被算成「还要再请求」，
  恢复时会重复付费；
- 原始回复已保存、只差提交的任务（`raw_response_saved`）也被算成外部请求，而它本可离线完成；
- E2 因计划失败而永远无法执行的任务仍被计入剩余调用。

### 1.2 修正

新增 `scripts/b2b3/accounting.ts`。恢复时逐任务分类：

| 分类 | 含义 | 是否计入剩余外部调用 |
|---|---|---|
| `pending_external` | 尚未发出请求、仍有资格执行 | 是 |
| `pending_offline_recovery` | 原始回复已保存，解析即可 | 否 |
| `unknown_outcome` | 请求可能已到达 Provider | 否（已计费，冻结） |
| `terminal_failed` | 首次尝试失败，不重试 | 否 |
| `skipped_plan_failure` | E2 计划不可用，永不执行 | 否（仍进正式分母） |
| `completed` | 结果已提交 | 否 |

门禁只把 `pending_external_calls` 与剩余预算比较。`RunSummary.accounting` 输出全部分类，
`assets/p0-tests/` 中的运行记录可复核。

### 1.3 调用顺序（§3.3）

`after_request_issued` 钩子原先在 `caller.call()` **之前**触发，因此「请求已发出但回复未保存」
的测试从未真正到达 Provider。现在的顺序是：

```
任务 reserved（含 prompt 哈希）
→ 账本 reserve，分配 call_id
→ 任务 request_issued 并绑定 call_id
→ 发出 HTTP 请求
→ Provider 已应答（或传输层失败）
→ after_request_issued 钩子（测试在此注入崩溃）
→ 账本 complete
→ 保存完整响应记录
→ 保存原始文本
→ raw_response_saved
→ 解析并提交结果
```

集成用例 P03 断言：崩溃发生后模拟 Provider **确实收到了 1 次请求**，恢复后同一 prompt 不再发送。

## 2. P0-02 完整响应与完整性校验

### 2.1 完整响应记录

`scripts/b2b3/response.ts` 定义 `ProviderResponseRecord`，每任务保存为
`raw/<task>.response.json`：

```
call_id, logical_task_id, requested_model_id, returned_model_id, model_version,
status, finish_reason, http_status, error_type, raw_response_text,
input_tokens, output_tokens, latency_ms, request_parameters, saved_at
```

- Provider 未返回的字段为 `null`；`model_version` 不推断，固定 `null`。
- 非 2xx 响应保存状态码与可安全记录的错误体（截断到 2000 字符）。
- 不保存 API Key 或请求头。

离线恢复使用该记录重建回复，**保留原始 status**：

```
replyFromRecord(record) → { status: record.status, finish_reason: record.finish_reason, ... }
```

R2 的 `{status:"ok", finish_reason:"recovered"}` 写法已删除。用例验证：第 1 次请求超时 →
崩溃 → 恢复后计划状态仍为 `provider_failure`，该题 E2 不发出请求。

### 2.2 哈希校验（§4.3）

`scripts/b2b3/integrity.ts` 在**任何新请求之前**核验：

| 对象 | 校验 |
|---|---|
| 原始回复文本 | 文件 sha256 == 任务的 `raw_response_sha256` |
| 完整响应记录 | call_id 与任务一致；文本哈希一致 |
| 冻结计划 | 计划记录自封 `record_sha256`；`frozen_plan_sha256` 与重算一致 |
| 评分结果 | 解析后 `sha256(JSON.stringify(result))` == 任务 `result_sha256` |
| 孤儿结果文件 | live 运行拒绝没有任务与账本证据的结果文件 |

计划记录新增 `record_sha256`（`sealPlanRecord`），任何字段被改都会失配。发现不一致时：
停止后续调用、登记 `EvidenceIntegrityError`、保留现有文件、不重新生成。

指标入口（`e52-b2b3-metrics.mts`）同样校验每个已提交任务的 `result_sha256`；被篡改的结果
记入 `binding_issues`，该 arm 记 `result_tampered`，`run_status` 为 `INCOMPLETE`。

## 3. P0-03 授权、停止与费用

### 3.1 标注门禁（§5.1）

正式 main 运行要求每条记录：

```
reviewer_type = human
reviewer_id 非空
final_label 合法且与数据集一致
final_ordinary_result 非空、合法且与数据集一致
status = confirmed
label_source ≠ PILOT_REFERENCE_LABEL
```

Pilot 使用 `--pilot-reference-labels`，并要求每条记录 `label_source = PILOT_REFERENCE_LABEL`。
两种资格互斥：main 出现参考标签会被拒绝，Pilot 未登记参考标签也会被拒绝。

### 3.2 Pilot 规模（§5.2）

`checkCoverage` 对 `pilot` 强制 3 样本 / 3 题目 / 一题一样本，并显式拒绝 48 条正式数据集。
集成测试原先借 `pilot` 跑 4–6 条子集，现改为新增的 `test` 阶段：同样走 runner、门禁与账本，
但只允许回环地址（`stages.ts` 与门禁双重检查），且上限 8 样本 / 4 题目。

### 3.3 授权撤销与停止（§5.3–5.4）

- 每次 `reserve()` 前重新读取授权文件：状态仍为 `approved`、`authorization_id` 未变、
  阶段仍获批准、预算未耗尽；否则抛 `StopConditionError`，不发出请求（P11）。
- 连续 5 次 Provider 故障后保存第 5 次记录、写 `stopped.json` 并停止。
- 进程重启后 `stopped.json` 存在且未传 `--resume-after-stop` 时拒绝继续（P12）。
- 401/403/404 或 `credential_invalid` / `model_not_found` / `protocol_incompatible`
  立即停止，不等 5 次（P13b）。

### 3.4 费用（§5.6）

真实 pilot 运行要求 `approved_cost_limit` 非空且 `cost_limit_verified === true`，否则以
`COST_LIMIT_NOT_VERIFIED` 拒绝（P13）。`cost_limit_enforcement` 文本本身不再被视为证明。
当前授权文件保持 `pending`，因此真实运行被阻塞。

## 4. 测试

`scripts/b2b3/__tests__/p0.test.ts`（24 例）：

| 编号 | 场景 | 结果 |
|---|---|---|
| P01 | 12 次严格预算正常完成 | 12 |
| P02 | 完成部分任务后退出，恢复后累计 | ≤ 12（实测 12） |
| P03 | Provider 已收到请求、回复未保存 | 不重复该 prompt |
| P04 | 原始回复已保存、评分未提交 | 离线恢复，总数 12 |
| P05 | 首次计划非法 | 不重生成，E2 跳过 |
| P06 | 完成后再次运行 | 0 次新请求 |
| P07 | main 记录缺少人工来源 | 拒绝 |
| P08 | main 缺少最终普通评分 | 拒绝 |
| P09 | pilot 参考标签按独立协议校验 | 通过 |
| P10 | pilot 使用 48 条正式数据 | 拒绝 |
| P11 | 运行中撤销授权 | 不再请求（Provider 仅见 1 次） |
| P12 | 故障停止后重启 | 不自动继续 |
| P13 | 费用无法验证 | 拒绝真实运行 |
| 附加 | 超时响应离线恢复保持失败状态 | 保持 |
| 附加 | 篡改原始回复 / 结果 / 计划 | 拒绝 |
| 附加 | 删除已提交结果 | 不重新付费 |
| 附加 | 指标入口识别篡改结果 | `INCOMPLETE` |
| 附加 | 401 立即停止 | 1 次请求 |

全量实验测试：12 文件 / 164 用例通过（`assets/test-logs/experiment-tests.txt`）。

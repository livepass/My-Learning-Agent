# 执行入口修正（S01 / S02 / S03）

## 1. 问题

R1 的模块通过单元测试，但实际入口没有落实对应保护：

- `checkExecutionGate` 用 `calls_used + planned_calls > approved_max_calls`，而入口每次启动
  都按全部样本重算 `planned_calls`。实测：156 次授权、已完成 50 次 → 拒绝恢复。
- `CallLedger.reserve()` 先读账本再追加，没有单机排他锁；两个进程可能同时进入调用阶段。
- 计划记录的 `generation_call_id` 恒为 null；E2 账本行的 `plan_sha256` 恒为 null。
- 请求发出后、回复保存前进程被杀，重启会重新请求。
- 源码身份可被 `B2B3_SOURCE_COMMIT` / `B2B3_SOURCE_TREE` 环境变量覆盖。
- 只检查 `annotation_status = confirmed`，不检查记录是否逐条对应、是否人类来源。
- `repeatability` / `generation` / `production-chain` 没有实现，却会执行普通主循环。

## 2. S01：授权身份、预算口径与单机排他锁

### 2.1 授权身份（§3.3）

`ExecutionAuthorization` 增加：

```
authorization_id
run_id
canonical_run_directory
canonical_ledger_directory
experiment_source_manifest_sha256
cost_limit_enforcement
```

门禁逐项比较：`authorization_id` 必须存在；`run_id`、两个规范化目录必须与本次运行一致。
规范化使用 `realpath` 作用于最近的已存在祖先再拼接剩余路径，因此授权文件在运行目录尚未
创建时写入也不会因路径形式不同而误判。

后果：复制授权文件、改 `--run-id`、改 `--run-dir` 或 `--ledger-dir` 都会在 `STAGE_AUTHORIZED`
失败（集成用例 I11）。

### 2.2 预算口径（§3.5）

入口先读已有任务与计划，只把**尚未执行、仍有资格执行**的任务数作为 `planned_calls`：

```
remaining = 未冻结的计划数 + 尚未提交结果的 (case, arm) 数
```

因此 156 次授权、已用 50 次、剩余 106 个任务可以通过（集成用例 I06）。已发出但结果未知的
调用仍计入 `issued_calls`（`summarizeBudget` 的 `unknown_outcome_calls`）。

已结束的运行仍可零调用读取：指标脚本只读文件，不经过预算门禁（I14 第二次运行 0 次新请求）。

### 2.3 排他锁（§3.4）

`scripts/b2b3/lock.ts`：

- 用 `open(path, "wx")` 原子独占创建，两个进程不可能同时成功；
- 锁内记录 pid、host、token；
- 陈旧锁不按时间过期：只有持有者 pid 在本机已确认不存在时才处理，且先把旧文件 `rename`
  走，再重新 `wx` 创建；若期间有进程抢先，`wx` 失败并报告那个进程；
- 释放时先读回锁文件，token 不同则不删除，避免误删别人的锁；
- 入口在**任何 Provider 请求之前**取锁，`finally` 中释放。

## 3. S02：逻辑任务身份与恢复（§4）

### 3.1 任务身份

```
plan:${question_id}
score:${case_id}:${arm}:${repeat_index}
```

任务 id 不随 call id 变化。重试会得到新的 call id，但不会让同一逻辑任务看起来没执行过。

### 3.2 状态机

```
not_started → reserved → request_issued → raw_response_saved → result_committed
                                  ↘ failed / outcome_unknown
```

只允许向前迁移（`TaskTransitionError` 拦截回退）。`scripts/b2b3/tasks.ts` 用「写临时文件
再 rename」的原子写，崩溃只会留下旧记录或新记录，不会留下半个 JSON。

### 3.3 保存顺序

```
预留授权与预算
→ 记录任务身份与 Prompt 哈希（reserved）
→ 标记 request_issued
→ 发出 HTTP 请求
→ 保存原始回复（raw/）
→ 标记 raw_response_saved
→ 解析并写结果
→ 标记 result_committed
```

原始回复先于解析落盘，因此「已保存回复、尚未解析」可以离线恢复。

### 3.4 恢复规则

| 磁盘状态 | 处理 |
|---|---|
| 无任务记录 | 正常执行 |
| `result_committed` 且有结果文件 | 直接复用 |
| 有结果文件但无任务记录（R1 目录） | 采纳为已完成，零调用 |
| `raw_response_saved` | 读原始回复离线重解析，不发请求 |
| `request_issued` / `reserved` / `outcome_unknown` | 冻结为 `outcome_unknown`，不重试 |
| 计划文件存在 | 复用，不重新生成 |
| 计划记录首次失败 | 冻结失败状态，该题 4 条 E2 记 `plan_unavailable` |

### 3.5 停止条件与保存顺序

`ProviderCaller` 在第五次连续失败时只设置 `stopRequested`，不立即抛错；调用方先保存该次
原始回复与失败记录，循环检查到标志后再停止。集成用例 I13 验证：停止发生在第 5 次请求之后，
`plans/Q_PY_01.json` 中保存了 `provider_failure`。

### 3.6 计划冻结字段

计划记录现在包含：`generation_call_id`（预留调用 id）、`generation_prompt_sha256`、
`raw_provider_reply`、`validation_result`、`frozen_plan_sha256`、`model_identity`。

实测（`assets/frozen-plans/plans/Q_PY_01.json`）：`generation_call_id: "call_00001"`。
账本中 E2 行 `plan_sha256` 非空 48/48，全部评分行 144/144 非空。

## 4. S03：源码、数据与配置冻结

### 4.1 源码清单

`scripts/b2b3/source-manifest.ts` 对 27 个实际依赖文件做 `path:sha256` 清单：

- 生产诊断模块：`diagnostic-plan.ts`、`diagnostic-derive.ts`、`contracts.ts`、`scoring.ts`、
  `evidence-adapter.ts`、`repair-target.ts`、`misconception-identity.ts`、`state-engine.ts`、
  `types.ts`；
- 实验入口与全部 `scripts/b2b3/*.ts`（共 18 个脚本文件）。

清单比两个入口的直接 import 闭包更大：额外包含 `evidence-adapter.ts`、`repair-target.ts`、
`misconception-identity.ts`、`state-engine.ts`。这四者不在本次脚本的 import 闭包里（闭包为
23 个文件），它们是被评估的生产诊断机制的一部分，纳入清单是为了让「实验依赖的源码」比
「脚本碰巧 import 的文件」更宽，而不是更窄。

清单不允许重复项（`runner.test.ts` 新增断言 `new Set(SOURCE_MANIFEST_FILES).size` 等于长度）：
重复项会让「N 个文件」的说法失真，也会让某个缺失文件被同名的另一项掩盖。

授权必须绑定 `experiment_source_manifest_sha256`。环境变量覆盖已删除；`B2B3_TEST_SOURCE_IDENTITY`
只在 base URL 是回环地址时放宽「工作树必须干净」，清单哈希仍然必须一致。

### 4.2 标注完整性（§5.3）

`HUMAN_ANNOTATION_CONFIRMED` 现在检查：

- 记录逐条对应 48 个 case，且没有重复、没有未知 case_id；
- 每条记录 `status = confirmed`；
- `final_label` 与数据集 `gold_diagnosis` 一致；
- `final_ordinary_result`（若有）与数据集普通标签一致；
- 两个标签都在合法枚举内；
- `reviewer_type` 若存在必须是 `human`。

空记录文件因此直接失败——数据集不能自己确认自己（集成用例 I03）。

### 4.3 阶段路由（§5.5）

`assertStageImplemented`：`repeatability` / `generation` / `production-chain` 直接抛
`STAGE_NOT_IMPLEMENTED`；`smoke` 只允许 fixture。CLI 捕获后以退出码 2 结束（I16），
数据集不会被读取，HTTP 请求为 0。

### 4.4 模型身份

真实运行记录 `provider_id`、`model_id`，`model_version` 无法获取时记
`version_source: "unavailable"`；fixture 使用独立的 `fixture-b2b3r2` 身份，不会写进真实实验。

## 5. 验收结果

| 用例 | 结果 | 证据 |
|---|---|---|
| S01-01 预算 3，第 4 次拒绝 | 通过 | `ledger.test.ts` |
| S01-02 失败/超时消耗预算 | 通过 | `ledger.test.ts` |
| S01-03 两进程同时启动 | 通过（真实子进程，见 I10 与 `runner.test.ts`） | `assets/concurrent-execution/` |
| S01-04 更换 run_id | 通过 | I11 |
| S01-05 更换账本目录 | 通过 | `authorization.test.ts` |
| S01-06 156 预算、已用 50 | 通过 | I06 |
| S01-07 全部完成零调用复核 | 通过 | I14 |
| S01-08 授权撤销 | 通过 | I15 |
| S02-01…S02-12 | 通过 | I07–I09、I13、`recovery.test.ts` |

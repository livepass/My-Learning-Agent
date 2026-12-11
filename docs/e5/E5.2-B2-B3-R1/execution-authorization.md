# 正式执行授权门禁

## 1. 授权文件

`assets/authorization/execution-authorization.json`，初始状态：

```json
{
  "authorization_version": "v1",
  "experiment_id": "E52-B2B3-R1",
  "authorization_status": "pending",
  "approved_by": null,
  "approved_at": null,
  "approved_stages": [],
  "phase_zero_evidence_sha256": null,
  "experiment_source_commit": null,
  "experiment_source_tree": null,
  "dataset_sha256": null,
  "annotation_records_sha256": null,
  "experiment_config_sha256": null,
  "provider_id": null,
  "model_id": null,
  "approved_max_calls": null,
  "approved_cost_limit": null
}
```

本轮**没有**填写批准人、批准时间、批准阶段或预算。该文件只能由用户在完成真实审核后
修改；任何自动化流程都不得代填。

## 2. 八项条件

`scripts/b2b3/authorization.ts` 的 `checkExecutionGate` 是纯函数，返回**全部**失败原因
而不是第一个，便于一次看清缺什么。

| 条件 | 判定依据 |
|---|---|
| `PHASE_ZERO_EVIDENCE_PASS` | 授权记录的 `phase_zero_evidence_sha256` 与实测哈希一致 |
| `HUMAN_ANNOTATION_CONFIRMED` | 48 条样本 `annotation_status` 全为 confirmed；标注记录哈希一致；逐条 `final_label` 与数据集标签一致 |
| `DATASET_FROZEN` | 数据集哈希与授权一致；样本数等于期望值；case_id 唯一；`--limit` 未改变覆盖 |
| `EXPERIMENT_CONFIG_FROZEN` | 配置文件哈希与授权一致 |
| `EXPERIMENT_SOURCE_FROZEN` | 运行源码 commit 与 tree 与授权一致 |
| `PROVIDER_CONFIG_READY` | 仅有 live 时检查：环境中有凭证；provider/model/base_url 不是 `REPLACE_WITH` 占位；provider/model 与授权一致 |
| `CALL_BUDGET_APPROVED` | `approved_max_calls` 为正数且 `已用 + 本次计划 ≤ 上限` |
| `STAGE_AUTHORIZED` | `authorization_status === "approved"`、有批准人与时间、当前阶段在 `approved_stages` 内 |

`PHASE_ZERO_EVIDENCE_PASS` 在本轮被改成有独立判据。上一版把八项条件里的这一项在通过时
无条件置真，名字成了装饰；现在它绑定 `assets/semantic-isolation/isolation.json` 的哈希。

## 3. 参数约束（§3.4）

| 约束 | 实现 |
|---|---|
| 允许的 provider | `fixture` / `live`，未知名称直接抛 `ArgumentError` |
| 允许的 stage | `smoke` / `pilot` / `main` / `repeatability` / `generation` / `production-chain` |
| 未知名称不得默认为 live | `parseRunRequest` 在读取数据集之前校验 |
| 不得仅改 `--stage` 就执行主实验 | main 阶段要求 48 样本 / 12 题目 |
| 主实验禁止 `--limit` 改变覆盖 | `checkCoverage` 在切片前拒绝 |
| 调试模式隔离 | `--run-dir` / `--ledger-dir` / `--out-dir` 让 pilot 与 smoke 各用独立目录 |

## 4. 实际拒绝记录

### 4.1 未批准授权

```
node_modules/.bin/tsx scripts/e52-b2b3-experiment.mts --provider live --stage main
```

输出（节选）：

```
live run refused: STAGE_AUTHORIZED: authorization_status is "pending"
 | STAGE_AUTHORIZED: approved_by/approved_at missing
 | DATASET_FROZEN: dataset hash does not match the authorization
 | HUMAN_ANNOTATION_CONFIRMED: 48 samples are not confirmed
 | HUMAN_ANNOTATION_CONFIRMED: annotation records hash does not match the authorization
 | HUMAN_ANNOTATION_CONFIRMED: 48 samples have no annotation record
 | HUMAN_ANNOTATION_CONFIRMED: 48 annotation records do not match the dataset label
 | EXPERIMENT_CONFIG_FROZEN: experiment config hash does not match the authorization
 | EXPERIMENT_SOURCE_FROZEN: source commit/tree does not match the authorization
 | PROVIDER_CONFIG_READY: no credential in the environment
 | PROVIDER_CONFIG_READY: provider_id is a placeholder
 | PROVIDER_CONFIG_READY: model_id is a placeholder
 | PROVIDER_CONFIG_READY: provider does not match the authorization
 | PROVIDER_CONFIG_READY: model does not match the authorization
 | STAGE_AUTHORIZED: stage "main" is not approved
 | CALL_BUDGET_APPROVED: approved_max_calls missing
```

**外部调用次数为零**：拒绝发生在任何 `fetch` 之前。

### 4.2 未知 provider

```
ArgumentError: unknown provider "openai"; expected fixture | live
```

### 4.3 测试覆盖

`assets/authorization/gate-tests.txt`：22 个用例通过，覆盖 A01–A13 与两项补充
（phase-zero 哈希不匹配、授权未记录 phase-zero）。A01–A12 均为纯函数调用，不触网。
A13 使用独立测试授权对象，不写入正式授权文件。

## 5. 凭证处理

API Key 只从环境变量读取，变量名由配置文件的 `api_key_env` 指定。门禁只检查
`Boolean(process.env[name])`，不读取值、不记录值、不写入任何交付文件。

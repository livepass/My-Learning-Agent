# Pilot 真实执行结果（P3）

## 状态

```
PILOT_EXECUTION_BLOCKED_AT_PREFLIGHT
EXTERNAL_REAL_MODEL_CALLS_ZERO
```

授权已批准，但预检未通过：本机没有 `B2B3_MODEL_API_KEY`。按任务书「只有 `ready_for_real_calls: true` 才允许执行」，未发出任何真实请求。

## 1. 授权

`assets/authorization/pilot-authorization.json`（SHA256 `16dde26a9955b4af3991c77612573ff87588c55845365da2a4813c9c9db50602`）已按用户批准填写：

| 字段 | 值 |
|---|---|
| authorization_id | `E52-B2B3-PILOT-P3-2026-12-14` |
| authorization_status | `approved` |
| approved_by | `project_owner`（角色标识，非真实姓名） |
| approved_at | `2026-12-14T00:00:00.000Z` |
| approved_stages | `["pilot"]` |
| provider_id / model_id | `bailian` / `qwen4-max` |
| approved_max_calls | 12 |
| approved_cost_limit | 1.32 CNY |
| approved_max_tokens | 59,701 |
| experiment_source_commit / tree | `e6a9075` / `208c7f2` |
| experiment_source_manifest_sha256 | `8e569be…` |
| dataset_sha256 | `1a0e1b22…0ac7c2` |
| annotation_records_sha256 | `06c04bac…1c1ad2` |
| experiment_config_sha256 | `3f2ffe8a…2139` |
| cost_verification_sha256 | `6021cc74…2687` |

## 2. 预检

`assets/preflight/preflight-report.json`：

| 条件 | 结果 |
|---|---|
| EXPERIMENT_SOURCE_CLEAN | true |
| EXPERIMENT_SOURCE_MANIFEST | true |
| EXPERIMENT_SOURCE_COMMIT | true |
| PILOT_DATASET_PRESENT / VALID | true |
| PILOT_REFERENCE_LABELS_REVIEWED | true |
| PROVIDER_CONFIGURATION_READY | true |
| PILOT_COST_VERIFICATION_PRESENT | true |
| PILOT_EXECUTION_AUTHORIZED | **true** |
| PILOT_COST_LIMIT_VERIFIED | **true** |
| PROVIDER_CREDENTIAL_PRESENT | **false** |
| PILOT_GATE | **false**（唯一原因：`no credential in the environment`） |

`ready_for_real_calls: false`。

## 3. 阻塞原因

| 项 | 结果 |
|---|---|
| `B2B3_MODEL_API_KEY`（Process） | absent |
| `B2B3_MODEL_API_KEY`（User） | absent |
| `B2B3_MODEL_API_KEY`（Machine） | absent |
| `DASHSCOPE_API_KEY`（User） | present，但**未读取、未复制、未使用** |

`DASHSCOPE_API_KEY` 存在，但它不是本轮批准的凭证变量，且无法确认其对应的账户与工作空间是否与批准一致。用它替代会绕过「确认本地 API Key、账户及工作空间正确」的要求，因此未使用。

## 4. 实际执行

| 项 | 值 |
|---|---|
| 真实模型调用 | **0** |
| 发出的 HTTP 请求 | 0 |
| 账本行 | 0 |
| 运行目录 | 空（仅创建） |
| 理论费用消耗 | 0 |
| 免费额度消耗 | 0（未调用） |
| 实际账单 | 无（未调用） |

未执行 3 次计划生成、3 次 E0、3 次 E1、3 次 E2。

## 5. 未完成的分析

计划语义审核、证据语义审核、三组评分对照、Token/延迟统计均无真实数据，保持 `NOT_EXECUTED`，不填充模拟结果。

## 6. 解除阻塞

1. 在本机设置 `B2B3_MODEL_API_KEY`，其对应账户与工作空间须与批准一致。
2. 重跑预检，确认 `ready_for_real_calls: true`。
3. 执行 `pilot-execution-readiness.md` §4 的命令。

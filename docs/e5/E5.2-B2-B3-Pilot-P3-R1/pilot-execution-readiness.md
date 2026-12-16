# P3-R1 执行准备与预检

## 0.1 执行前最终预检（通过）

`assets/preflight/preflight-final.json`，在 `569a88a` 上生成，使用仓库外绑定的授权：

| 项 | 值 |
|---|---|
| `ready_for_real_calls` | **true** |
| `failed` | `[]` |
| `gate_reasons` | `[]` |
| 源码 commit / tree | `569a88a` / `71cded1` |
| 工作树 | 干净 |
| 授权 SHA256 | `250e917dbd1f2625c9c11297655b28cd5e252e509f05c506b2297303b4ee696f` |
| 12 项检查 | 全部 true（含 `PROVIDER_CREDENTIAL_PRESENT`、`PILOT_GATE`） |

执行结果见 `pilot-results.md`。

## 0. 提交后预检

`assets/preflight/preflight-post-commit.json`，在 `ed3cb46` 上生成：

| 项 | 值 |
|---|---|
| 源码 commit / tree | `ed3cb46` / `7993c0a` |
| 工作树 | 干净（`dirty_files: []`） |
| 源码清单 SHA256 | `fa0d5299edf264bb9bc1b63ec346ae2f42eec866f662aa48b11bbfa5cd1c28fe`（40 文件） |
| `EXPERIMENT_SOURCE_CLEAN` | **true** |
| 其余代码/材料检查 | 全部 true |
| `ready_for_real_calls` | **false** |
| 剩余失败项 | `PROVIDER_CREDENTIAL_PRESENT`、`PILOT_EXECUTION_AUTHORIZED`、`PILOT_COST_LIMIT_VERIFIED`、`PILOT_GATE` |

剩余失败项只有两类：**授权未填写**、**该 shell 无凭证**。提交与工作树类失败已消失。

源码清单哈希与 `1db6cc7` 时相同（`fa0d5299…`）：文档不在 40 文件清单里，提交文档不会改变被绑定的源码身份。最终授权仍按 `pilot-execution-readiness.md` §2 的顺序，在仓库外绑定到执行时的实际 HEAD。

`gate_reasons` 共 18 条，全部是授权字段为 null 造成的比较失败：`STAGE_AUTHORIZED` 7 条、`PHASE_ZERO_EVIDENCE_PASS` 1、`DATASET_FROZEN` 1、`HUMAN_ANNOTATION_CONFIRMED` 1、`EXPERIMENT_CONFIG_FROZEN` 1、`EXPERIMENT_SOURCE_FROZEN` 2、`PROVIDER_CONFIG_READY` 3、`CALL_BUDGET_APPROVED` 2。授权填入后应清零。

## 1. 提交前预检

`assets/preflight/preflight-before-commit.json` 是**提交前**生成的一份，用于确认除外部条件外的检查项：

| 检查项 | 结果 | 说明 |
|---|---|---|
| `EXPERIMENT_SOURCE_CLEAN` | false | Prompt 修复尚未提交 |
| `EXPERIMENT_SOURCE_MANIFEST` | true | 40 文件清单可计算 |
| `EXPERIMENT_SOURCE_COMMIT` | true | 读取到当时 HEAD |
| `PILOT_DATASET_PRESENT` | true | 3 样本 / 3 题目 |
| `PILOT_DATASET_VALID` | true | 无错误 |
| `PILOT_REFERENCE_LABELS_REVIEWED` | true | 3/3 |
| `PROVIDER_CONFIGURATION_READY` | true | bailian / qwen4-max / 3000 |
| `PROVIDER_CREDENTIAL_PRESENT` | false | 该 shell 未设置 `B2B3_MODEL_API_KEY` |
| `PILOT_COST_VERIFICATION_PRESENT` | true | `c14c70db…`；费用上限 1.39，Token 上限 65,905 |
| `PILOT_EXECUTION_AUTHORIZED` | false | `pending` |
| `PILOT_COST_LIMIT_VERIFIED` | false | 授权未绑定费用上限 |
| `PILOT_GATE` | false | 见下 |

`gate_reasons` 全量（不是仅失败项名称）：

```
STAGE_AUTHORIZED: authorization_status is "pending"
STAGE_AUTHORIZED: approved_by/approved_at missing
STAGE_AUTHORIZED: authorization_id missing
STAGE_AUTHORIZED: run_id "pilot-real-r1" does not match the authorization (none)
STAGE_AUTHORIZED: run directory does not match the authorization
STAGE_AUTHORIZED: ledger directory does not match the authorization
PHASE_ZERO_EVIDENCE_PASS: phase-zero evidence hash does not match the authorization
DATASET_FROZEN: dataset hash does not match the authorization
HUMAN_ANNOTATION_CONFIRMED: annotation records hash does not match the authorization
EXPERIMENT_CONFIG_FROZEN: experiment config hash does not match the authorization
EXPERIMENT_SOURCE_FROZEN: source commit/tree does not match the authorization
EXPERIMENT_SOURCE_FROZEN: source manifest hash does not match the authorization
EXPERIMENT_SOURCE_FROZEN: working tree has uncommitted changes: scripts/b2b3/plan-freeze.ts, scripts/b2b3/source-manifest.ts
PROVIDER_CONFIG_READY: no credential in the environment
PROVIDER_CONFIG_READY: provider does not match the authorization
PROVIDER_CONFIG_READY: model does not match the authorization
STAGE_AUTHORIZED: stage "pilot" is not approved
CALL_BUDGET_APPROVED: approved_max_calls missing
CALL_BUDGET_APPROVED: COST_LIMIT_NOT_VERIFIED: a real pilot needs an approved cost limit
```

分三类，全部属预期：

1. **授权未填写**（`STAGE_AUTHORIZED` 6 条、`PHASE_ZERO_EVIDENCE_PASS`、`DATASET_FROZEN`、`HUMAN_ANNOTATION_CONFIRMED`、`EXPERIMENT_CONFIG_FROZEN`、`PROVIDER_CONFIG_READY` 的 provider/model 两条、`CALL_BUDGET_APPROVED` 两条）：授权字段为 null，比较必然不等。填入后消失。
2. **工作树未提交**（`EXPERIMENT_SOURCE_FROZEN` 3 条）：Prompt 修复与清单登记仍在工作区。提交后只剩 manifest 需要与授权绑定。
3. **该 shell 无凭证**（`PROVIDER_CONFIG_READY: no credential`）：预检只报告 present/absent，不读取密钥。执行时在进程内注入。

没有任何一条指向数据、配置或代码本身的错误。

## 2. 提交后、批准前的正确顺序

1. 提交本轮代码与文档，工作树干净。
2. 用户批准新授权。
3. 在**仓库外**把授权文件绑定到当时 checkout 的实际 `commit` / `tree`，并填入其余绑定字段。
4. 用该授权与费用核验（`c14c70db…`）重跑预检。
5. 仅当 `ready_for_real_calls: true` 且 `gate_reasons: []` 时执行 12 次调用。
6. 执行期间冻结 HEAD，不再提交，避免授权身份失效。

## 3. 授权后命令

```powershell
node_modules/.bin/tsx scripts/e52-b2b3-experiment.mts --provider live --stage pilot --run-id pilot-real-r1 --dataset docs/e5/E5.2-B2-B3-R1/assets/pilot-dataset/pilot.jsonl --annotations docs/e5/E5.2-B2-B3-Pilot/assets/annotations/pilot-annotations.jsonl --config docs/e5/E5.2-B2-B3-Pilot-P3-R1/assets/configurations/pilot-execution-config.json --authorization "$HOME/b2b3-p3r1-exec/pilot-authorization.json" --cost-verification docs/e5/E5.2-B2-B3-Pilot-P3-R1/assets/authorization/pilot-cost-verification.json --run-dir docs/e5/E5.2-B2-B3-Pilot-P3-R1/assets/runs/pilot-real-r1 --ledger-dir docs/e5/E5.2-B2-B3-Pilot-P3-R1/assets/call-ledger/pilot-real-r1 --pilot-reference-labels --cost-limit-verified
```

凭证按 P3 方式在进程内复用，不打印、不提交：

```powershell
$env:B2B3_MODEL_API_KEY = $env:DASHSCOPE_API_KEY
```

## 4. 停止条件

- 授权任一绑定字段变化（21 字段，含 `approved_max_tokens`）。
- 费用核验文件哈希变化。
- 调用数达到 12。
- Token 预留或费用预留超限。
- HTTP 403 `AllocationQuota.FreeTierOnly`。
- 返回模型不是 `qwen4-max`。
- 凭证无效、模型不存在。
- 连续 5 次 Provider 失败。

任何一条触发即停止并保留结果，**不重试、不追加预算、不切换模型**。

## 5. 未执行

真实模型调用 **0 次**。授权仍为 `pending`。

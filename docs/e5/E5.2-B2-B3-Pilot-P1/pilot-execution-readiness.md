# Pilot 执行准备与授权申请

## 1. 预运行数据（§16）

复用 `docs/e5/E5.2-B2-B3-R1/assets/pilot-dataset/pilot.jsonl`，未增加样本。

| 项 | 值 |
|---|---|
| 样本数 | 3 |
| 题目数 | 3 |
| 领域数 | 3（python / probability / english） |
| SHA256 | `1a0e1b22cecc58fa343001ee3aa04bb93ab739ec611693189beef3e72f0ac7c2` |
| 与正式 48 条重叠 | 0（case_id、题目、作答均不同） |
| 标签来源 | `PILOT_REFERENCE_LABEL`（research_side_reference，非人工确认） |
| 参考答案事实 | 已由 R1 `fact-checks` 核验；本轮复核通过 |
| 普通评分标准 | 合理，且与正式数据使用同一生产评分函数 |
| 专项参考标签与作答一致 | 是（3/3） |

未用正式数据做预运行调试；pilot 阶段会拒绝 48 条数据集（F07）。

## 2. 授权申请状态

`assets/authorization/pilot-authorization.pending.json`：

```
authorization_status: pending
approved_by: null
approved_at: null
approved_stages: []
approved_max_calls: null
approved_cost_limit: null
cost_verification_sha256: null
```

尚未批准。需要用户明确批准 12 次预运行后，才能填写批准人、时间、运行目录与预算。

## 3. 预检结果

`assets/preflight/preflight-report.json`（`sends_requests: false`）：

在**已提交**的实验源码上重跑（commit `cf2331f071ff75e08363381e98dc7199189301c4`，tree `e1deb7d9b9046b2f5a76d98b91f89ec1501970f3`，清单 `d53faab1d4b6b4a8333117bea37dd4273cc06075a1d7837fe3f2479c91109d68`）：

| 条件 | 结果 | 说明 |
|---|---|---|
| EXPERIMENT_SOURCE_CLEAN | true | 工作树无未提交的清单文件 |
| EXPERIMENT_SOURCE_MANIFEST | true | 清单覆盖全部 37 个文件，无缺失 |
| EXPERIMENT_SOURCE_COMMIT | true | `cf2331f…` / `e1deb7d…` |
| PILOT_DATASET_PRESENT | true | 3 samples / 3 questions |
| PILOT_DATASET_VALID | true | no errors |
| PILOT_REFERENCE_LABELS_REVIEWED | true | 3/3 登记为 PILOT_REFERENCE_LABEL |
| PROVIDER_CONFIGURATION_READY | true | bailian / qwen3.8-flash / max_tokens 2000 |
| PROVIDER_CREDENTIAL_PRESENT | **false** | 环境变量 `B2B3_MODEL_API_KEY` 未设置 |
| PILOT_COST_VERIFICATION_PRESENT | true | ceiling 0.02 USD |
| PILOT_EXECUTION_AUTHORIZED | **false** | authorization_status=pending |
| PILOT_COST_LIMIT_VERIFIED | **false** | 授权未绑定费用核验 |
| PILOT_GATE | **false** | 仅因上述三项外部条件 |

`ready_for_real_calls: false`。剩余失败项全部是外部条件（凭证、授权、费用绑定），代码与材料侧无失败项。

## 4. 已就绪 / 待确认

### 4.1 已就绪（代码与材料）

```
FORMAL_DATASET_FROZEN            gold-v1, 48/12/6, 0 errors
PILOT_REFERENCE_DATA_READY       3 samples, 3 questions, 0 overlap
PILOT_EXECUTION_CONFIGURATION_READY
PILOT_COST_VERIFICATION_READY    ceiling 0.02 USD
EXECUTION_PROTECTION_PASS        F01–F09
```

### 4.2 待用户确认（阻塞真实执行）

| 阻塞项 | 实际原因 | 已取得证据 | 最小解决方案 |
|---|---|---|---|
| Provider / Model 确认 | proposal 状态未确认 | 官方列表可核实 `qwen3.8-flash` 存在；实际接口未验证 | 用户确认 `pilot-execution-config.json` 的 provider/model/参数 |
| 凭证 | `B2B3_MODEL_API_KEY` 未设置 | 预检记录 absent | 用户设置该环境变量（不写入仓库） |
| 费用限制批准 | 授权未绑定 `cost_verification_sha256` | 费用核验文档已生成，上限 $0.02 | 用户批准时填入该哈希与 `approved_cost_limit ≥ 0.02` |
| 12 次调用授权 | 授权文件 pending | `pilot-authorization.pending.json` | 用户批准 12 次 pilot 并填写授权字段 |
| 源码清洁 | 本轮改动未提交 | `git status` | 提交本轮改动后重跑预检 |

## 5. 授权申请（供用户批准时填写）

```json
{
  "authorization_id": "<用户分配>",
  "authorization_status": "approved",
  "approved_by": "<真实批准人>",
  "approved_at": "<ISO 时间>",
  "approved_stages": ["pilot"],
  "run_id": "pilot-real",
  "canonical_run_directory": "<提交后由预检报告给出>",
  "canonical_ledger_directory": "<提交后由预检报告给出>",
  "phase_zero_evidence_sha256": "afcac82780a026e1b57b64d8bc441c3f90681d0acdff95d87c3e59121f1f9101",
  "experiment_source_commit": "<提交后给出>",
  "experiment_source_tree": "<提交后给出>",
  "experiment_source_manifest_sha256": "<提交后给出>",
  "dataset_sha256": "1a0e1b22cecc58fa343001ee3aa04bb93ab739ec611693189beef3e72f0ac7c2",
  "annotation_records_sha256": "06c04bacc6b1aa574ff115e3173d5d0593757ef2c504ad433db0c9eb741c1ad2",
  "experiment_config_sha256": "eb17cf07a61a9f0abd6c05cfadebb24b2657776bbba7148722e111ecf5393302",
  "provider_id": "bailian",
  "model_id": "qwen3.8-flash",
  "approved_max_calls": 12,
  "approved_cost_limit": 0.02,
  "cost_limit_enforcement": "12 calls × max_tokens 2000 + conservative input bound; ledger checked before each request",
  "cost_verification_sha256": "e86010268ca9b97c9bf78c8b9bc17f50e10df59fd1e583bc95ac14472e9e2ce1"
}
```

`dataset_sha256` 与 `annotation_records_sha256` 指 **pilot** 数据与 **pilot** 参考标签，不是 gold-v1。gold-v1 与人工记录只用于正式 main。

## 6. 本轮未做

- 未发出任何真实模型请求（0 次）。
- 未执行 12 次预运行。
- 未执行 156 次正式实验。
- 未开始 B3 状态机研发。
- 未修改 main，未创建 PR，未自动合并。

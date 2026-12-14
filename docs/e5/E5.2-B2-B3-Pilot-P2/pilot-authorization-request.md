# Pilot 真实执行授权申请（P2）

> 本文件是**申请**，不是批准。`pilot-authorization.pending.json` 保持 `pending`，批准人、批准时间与预算字段为空，等待用户明确批准。

## 1. 申请内容

| 项 | 申请值 |
|---|---|
| Provider | `bailian` |
| Model | `qwen3.8-flash` |
| Endpoint | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| 接入地区 | 中国北京 |
| 最大完整输出 Token | `max_completion_tokens = 4000`（含思考与回复）+ 10 偏差 |
| 思考模式 | 不显式设置，使用 Provider 默认 |
| 最大调用次数 | 12 |
| 保守费用估算 | 0.026153 USD |
| **申请费用限制** | **0.05 USD** |
| 运行阶段 | 仅 `pilot` |

## 2. 实际推理参数

```json
{
  "model": "qwen3.8-flash",
  "max_completion_tokens": 4000,
  "stream": false
}
```

`temperature`、`top_p`、`seed`、`enable_thinking`、`thinking_budget`、`reasoning_effort` 均**不发送**。计划生成与 E0/E1/E2 使用同一组参数（F02 断言）。

## 3. 执行身份

本轮修复的代码提交为 `3e6aaf3`（tree `1b5ac18`），源码清单 `d274f149…`（38 文件）。不使用 P1 的历史身份（`cf2331f` / `e1deb7d` / `d53faab…`）。

**commit/tree 必须在批准时从当时的 checkout 读取**：清单只覆盖代码文件，批准后再提交任何文档都会改变 HEAD 而不改变清单。门禁比较的是实际 HEAD，因此授权文件不能用生成文档时的历史 commit 回填。清单哈希在代码不变时恒定，可作为跨提交的绑定依据。

| 项 | 值 |
|---|---|
| 数据 | `docs/e5/E5.2-B2-B3-R1/assets/pilot-dataset/pilot.jsonl` |
| Pilot 数据 SHA256 | `1a0e1b22cecc58fa343001ee3aa04bb93ab739ec611693189beef3e72f0ac7c2` |
| Pilot 参考标签 | `docs/e5/E5.2-B2-B3-Pilot/assets/annotations/pilot-annotations.jsonl` |
| Pilot 标注 SHA256 | `06c04bacc6b1aa574ff115e3173d5d0593757ef2c504ad433db0c9eb741c1ad2` |
| 执行配置 | `docs/e5/E5.2-B2-B3-Pilot-P2/assets/configurations/pilot-execution-config.json` |
| 配置 SHA256 | `753d1c77ab57585bcd28fe9b2c33f8812ce9d52c725a0bd262829cdf1550fd17` |
| 费用核验 | `docs/e5/E5.2-B2-B3-Pilot-P2/assets/authorization/pilot-cost-verification.json` |
| 费用核验 SHA256 | `7f1575a09c14155f4749e1b035dba6f03f41fb75dbdc72b0cb77f2dffbb79b84` |
| Phase-zero 证据 SHA256 | `afcac82780a026e1b57b64d8bc441c3f90681d0acdff95d87c3e59121f1f9101` |
| Run ID | `pilot-real` |
| Canonical run dir | `d:/wo/code/my-learning-agent/docs/e5/e5.2-b2-b3-pilot-p2/assets/runs/pilot-real` |
| Canonical ledger dir | `d:/wo/code/my-learning-agent/docs/e5/e5.2-b2-b3-pilot-p2/assets/call-ledger/pilot-real` |

正式 gold-v1 与正式人工标注**不进入**本授权的 `dataset_sha256` / `annotation_records_sha256` 字段。

## 4. 待批准时填写的授权文件

```json
{
  "authorization_version": "v2",
  "authorization_id": "<用户分配>",
  "experiment_id": "E52-B2B3-PILOT-P2",
  "authorization_status": "approved",
  "approved_by": "<真实批准人>",
  "approved_at": "<ISO 时间>",
  "approved_stages": ["pilot"],
  "run_id": "pilot-real",
  "canonical_run_directory": "d:/wo/code/my-learning-agent/docs/e5/e5.2-b2-b3-pilot-p2/assets/runs/pilot-real",
  "canonical_ledger_directory": "d:/wo/code/my-learning-agent/docs/e5/e5.2-b2-b3-pilot-p2/assets/call-ledger/pilot-real",
  "phase_zero_evidence_sha256": "afcac82780a026e1b57b64d8bc441c3f90681d0acdff95d87c3e59121f1f9101",
  "experiment_source_commit": "<批准时 checkout 的实际 HEAD；见下方说明>",
  "experiment_source_tree": "<同一 HEAD 的 tree>",
  "experiment_source_manifest_sha256": "d274f149456f4cdbe1722fb507abf7caa42a2a94cfe014e15e794200b5bc94b7",
  "dataset_sha256": "1a0e1b22cecc58fa343001ee3aa04bb93ab739ec611693189beef3e72f0ac7c2",
  "annotation_records_sha256": "06c04bacc6b1aa574ff115e3173d5d0593757ef2c504ad433db0c9eb741c1ad2",
  "experiment_config_sha256": "753d1c77ab57585bcd28fe9b2c33f8812ce9d52c725a0bd262829cdf1550fd17",
  "provider_id": "bailian",
  "model_id": "qwen3.8-flash",
  "approved_max_calls": 12,
  "approved_cost_limit": 0.05,
  "cost_limit_enforcement": "per-call reservation from the real prompt, cumulative check in the ledger before each request, never released",
  "cost_verification_sha256": "7f1575a09c14155f4749e1b035dba6f03f41fb75dbdc72b0cb77f2dffbb79b84"
}
```

## 5. 凭证

```
B2B3_MODEL_API_KEY: absent
```

需用户在本机环境变量中设置，不写入仓库、报告或任何资产文件。

## 6. 需用户确认的事项

1. 是否批准上述 Provider / Model / Endpoint / 地区。
2. 是否接受 `max_completion_tokens = 4000`（高于 P1 的 2000，为思考过程留预算）。
3. 是否接受不发送任何思考参数（使用 Provider 默认）。
4. 是否批准 12 次调用。
5. 是否批准 0.05 USD 费用上限。
6. 设置 `B2B3_MODEL_API_KEY`。

未获批准前，真实模型调用保持 **0 次**。

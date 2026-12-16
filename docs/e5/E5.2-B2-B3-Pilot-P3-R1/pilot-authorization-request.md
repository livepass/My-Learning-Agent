# P3-R1 真实执行授权申请

> 本文件是**申请**，不是批准。`pilot-authorization.pending.json` 保持 `pending`，批准人、时间、预算字段为空。
> P3 的授权（`run_id: pilot-real`）已执行并耗尽，**不得**用于本轮；P3 未使用的 3 次调用也不构成本轮的复验授权。

## 1. 本轮与原 P3 的关系

| 项 | P3 | P3-R1 |
|---|---|---|
| `run_id` | `pilot-real` | `pilot-real-r1` |
| 调用状态 | 已执行 9 次，停止 | 尚未开始，0 次 |
| 授权状态 | 已执行（历史） | pending |
| 运行目录 | `.../P3/assets/runs/pilot-real` | `.../P3-R1/assets/runs/pilot-real-r1` |
| 账本目录 | `.../P3/assets/call-ledger/pilot-real` | `.../P3-R1/assets/call-ledger/pilot-real-r1` |
| 历史消耗 | 9 次 / 39,842 预留 / 9,542 实际 | 保留在历史，不释放、不复用 |

本轮是新授权：12 次全新调用，独立目录，独立账本。

## 2. 申请内容

| 项 | 申请值 |
|---|---|
| Provider | `bailian` |
| Model | `qwen4-max`（与 P3 相同，不更换） |
| Endpoint | `https://dashscope.aliyuncs.com/compatible-mode/v1` |
| 接入地区 | 华北2（北京） |
| `max_completion_tokens` | 3000（含思考与回复）+ 10 偏差 |
| `thinking_budget` | 1024 |
| `reasoning_effort` | 不发送 |
| `enable_thinking` | 不发送（模型默认开启） |
| 最大调用次数 | **12** |
| Token 预留上限 | **65,905** |
| 理论费用上限 | **1.39 CNY** |
| **实际允许付费金额** | **0 元** |
| 授权范围 | 仅 `pilot` |

请求体与 P3 完全一致（模型与推理参数未变）：

```json
{
  "model": "qwen4-max",
  "messages": [{ "role": "user", "content": "<prompt>" }],
  "max_completion_tokens": 3000,
  "thinking_budget": 1024,
  "stream": false
}
```

## 3. 为什么 Token 与费用比 P3 高

唯一原因是计划生成 Prompt 增加了「标识符格式 / 结构规则 / 语义规则」三节，每道题 +2,068 字节：

| 项 | P3 | P3-R1 |
|---|---:|---:|
| Pilot 输入上界 | 23,581 | 29,785 |
| Pilot 输出上界 | 36,120 | 36,120 |
| Token 预留 | 59,701 | **65,905** |
| 费用上限 | 1.32 CNY | **1.39 CNY** |

输出上界不变。详见 `pilot-cost-analysis.md`。

## 4. 累计预算提示

Pilot 本身（65,905）加历史预留（39,842）共 105,747，低于 90 万本地预算，**本轮可以执行**。

但若把初步 Main 预留（844,269）与历史预留一并计入，累计为 950,016，超出 90 万 50,016。这意味着**正式 Main 授权前必须重新核算累计预算**，本轮不解决、也不通过调整预算参数掩盖。见 `pilot-cost-analysis.md` §3。

## 5. 免费额度约束

| 项 | 值 |
|---|---:|
| 免费额度 | 1,000,000 tokens（qwen4-max，华北2） |
| 本地预留预算 | 900,000 |
| 安全余量 | 100,000 |
| 本轮预留 | 65,905 |
| 历史实际消耗 | 9,542 |

额度耗尽时 Provider 返回 HTTP 403 `AllocationQuota.FreeTierOnly`，运行立即停止，不切换模型、不重试、不追加预算。账本在每次请求发送前写入预留，失败/超时/未知结果均不释放。

## 6. 执行身份（批准时绑定）

| 项 | 值 |
|---|---|
| 配置 SHA256 | `0ff23c9f0d834a60c69c5a7e1ed8170c87b8d072a975af94777504961347f304` |
| 费用核验 SHA256 | `c14c70db0e55722bb06ef641277de1bdc14dc6c6a1dadb2fa223eee67fc0499a` |
| Pilot 数据 SHA256 | `1a0e1b22cecc58fa343001ee3aa04bb93ab739ec611693189beef3e72f0ac7c2` |
| Pilot 标注 SHA256 | `06c04bacc6b1aa574ff115e3173d5d0593757ef2c504ad433db0c9eb741c1ad2` |
| Phase-zero SHA256 | `afcac82780a026e1b57b64d8bc441c3f90681d0acdff95d87c3e59121f1f9101` |
| 源码清单 | 40 文件（新增 `scripts/e52-b2b3-p3r1-cost.mts`） |

`experiment_source_commit` / `experiment_source_tree` **不在此处预先填写**。按 P3 的修正方案：先提交本轮代码，再在**仓库外**把授权绑定到当时 checkout 的实际 commit/tree，最后运行预检。这样避免再次出现「授权绑定旧 commit、预检失败、需要再改授权」的循环。

`experiment_source_manifest_sha256` 由预检按实际文件计算，提交后在预检输出中读取。

## 7. 待批准时填写

```json
{
  "authorization_status": "approved",
  "approved_by": "<真实批准人>",
  "approved_at": "<ISO 时间>",
  "approved_stages": ["pilot"],
  "run_id": "pilot-real-r1",
  "canonical_run_directory": "<repo>/docs/e5/E5.2-B2-B3-Pilot-P3-R1/assets/runs/pilot-real-r1",
  "canonical_ledger_directory": "<repo>/docs/e5/E5.2-B2-B3-Pilot-P3-R1/assets/call-ledger/pilot-real-r1",
  "provider_id": "bailian",
  "model_id": "qwen4-max",
  "approved_max_calls": 12,
  "approved_cost_limit": 1.39,
  "approved_max_tokens": 65905,
  "cost_limit_enforcement": "per-request token and cost reservation, cumulative ledger check before each request, never released",
  "cost_verification_sha256": "c14c70db0e55722bb06ef641277de1bdc14dc6c6a1dadb2fa223eee67fc0499a"
}
```

另需在批准时绑定：`authorization_id`、`phase_zero_evidence_sha256`、`dataset_sha256`、`annotation_records_sha256`、`experiment_config_sha256`、`experiment_source_commit`、`experiment_source_tree`、`experiment_source_manifest_sha256`。

## 8. 需用户确认

1. 允许以 **`run_id: pilot-real-r1`** 新开一轮 12 次真实调用。
2. 同意 Token 预留 65,905、理论费用上限 1.39 CNY。
3. 确认实际允许付费仍为 **0 元**。
4. 确认 P3 的 9 次调用与 39,842 预留保留在历史，不用于本轮。
5. 确认沿用 `DASHSCOPE_API_KEY` 的本地环境变量复用方式，不打印、不上传、不提交。

未获批准前，本轮真实模型调用保持 **0 次**。

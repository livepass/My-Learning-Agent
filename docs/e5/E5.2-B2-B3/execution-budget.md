# 执行预算与授权状态

## 1. 调用预算（任务书 11.3）

| 阶段 | 计划调用 |
|---|---:|
| 小规模预运行（独立样本） | 12 |
| 固定题计划生成 | 12 |
| 48 样本主评分 | 144 |
| 重复稳定性 | 72 |
| 出题质量对照 | 12 |
| 完整链路评分 | 18 |
| 合计 | 270 |

预运行样本独立于 48 条测试集。预算不含网络故障重试与教学调用。

## 2. 硬性上限与停止条件

- 硬性上限：**270 次**模型调用；达到即停止，不自动追加。
- 停止条件：连续 5 次 `provider_unavailable` / `rate_limited`；或单次实验组错误率超过
  30%（说明 Provider 或配置有问题，继续只会消耗预算）。
- 模型数量：**1 个**。未经用户确认不增加模型或显著扩大预算。

## 3. 成本登记（待真实运行时填写）

| 项 | 值 |
|---|---|
| 实际调用数 | 待运行 |
| 输入 Token | 待运行 |
| 输出 Token | 待运行 |
| 单价 | 待用户确认 Provider 与计费方式 |
| 预估费用 | 待运行 |

## 4. 授权状态

| 条件 | 状态 |
|---|---|
| PHASE_ZERO_EVIDENCE_PASS | **PASS**（`phase-zero-evidence-closure.md`，P0-01…P0-06 全通过） |
| HUMAN_ANNOTATION_CONFIRMED | **PENDING**（48 条均为 `annotation_status: pending`） |
| DATASET_FROZEN | **NO**（等待人工确认后重算 SHA256） |
| EXPERIMENT_CONFIG_FROZEN | **NO**（`assets/configurations/experiment.json` 仍是模板） |
| PROVIDER_CONFIG_READY | **NO**（未提供真实 Provider 端点与模型） |
| CALL_BUDGET_APPROVED | **NO**（用户尚未批准 270 次调用预算） |

适配器本身也拒绝越界：在 48 条全部 `confirmed` 之前，`--provider live` 直接退出，
原始输出见 `assets/execution-logs/live-gate.txt`。

因此当前停止在：

```
READY_FOR_REAL_MODEL_EXECUTION
EXECUTION_APPROVAL_PENDING
```

## 5. 已经完成、不消耗真实模型的部分

- 阶段零全部证据（确定性 fixture）；
- 48 条候选样本与标注表；
- 标注规范；
- 实验适配器（E0/E1/E2）与指标脚本；
- 实验配置模板与预算清单；
- 确定性 fixture 的接线检查（`smoke` 阶段，48 条 × 3 组，全部本地）。

`smoke` 阶段的结果**只证明接线**，不能作为诊断能力证据。

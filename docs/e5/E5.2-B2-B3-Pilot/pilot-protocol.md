# 预运行协议（P2）

## 1. 状态

```
PILOT_EXECUTION_APPROVAL_PENDING
```

本协议已冻结为可执行步骤，但**尚未执行**：没有获得 12 次调用的单独授权。

## 2. 数据

| 项 | 值 |
|---|---|
| 数据 | `docs/e5/E5.2-B2-B3-R1/assets/pilot-dataset/pilot.jsonl`（复用 R1） |
| 样本 / 题目 | 3 / 3（Python 字典赋值、条件概率方向、used to 与 would） |
| SHA256 | `1a0e1b22cecc58fa343001ee3aa04bb93ab739ec611693189beef3e72f0ac7c2` |
| 参考标签 | `assets/annotations/pilot-annotations.jsonl`，全部 `PILOT_REFERENCE_LABEL` |
| 参考标签 SHA256 | `06c04bacc6b1aa574ff115e3173d5d0593757ef2c504ad433db0c9eb741c1ad2` |
| 与正式 48 条的关系 | 独立；`checkCoverage` 拒绝把 48 条用于 pilot |

预运行样本不是正式数据，正式数据不用于接口调试。

## 3. 实验组

| 组 | 机制 |
|---|---|
| E0 | 普通评分，无专项 verdict |
| E1 | 直接给出目标误区，模型输出专项诊断 |
| E2 | 先生成并冻结诊断计划，再逐指标观察，服务端确定性推导 |

## 4. 调用预算

| 调用 | 次数 |
|---|---:|
| E2 计划生成 | 3 |
| E0 评分 | 3 |
| E1 评分 | 3 |
| E2 评分 | 3 |
| 合计上限 | **12** |

失败与超时仍消耗预算；不自动重试；不补足次数。

## 5. 交错顺序

| 样本 | 顺序 |
|---|---|
| P_PY_01 | E0 → E1 → E2 |
| P_PR_01 | E1 → E2 → E0 |
| P_EN_01 | E2 → E0 → E1 |

顺序由 `armOrder(index)` 固定，不随观察到的表现改变。

## 6. 执行步骤

### 6.1 预检

```
npx tsx scripts/e52-b2b3-pilot-preflight.mts
```

写 `assets/preflight/preflight-report.json`，不发请求。当前实测：`ready_for_real_calls: false`，
未通过项为源码工作树（未提交）、Provider 配置、凭证、授权、费用、门禁。

### 6.2 授权后运行

```
npx tsx scripts/e52-b2b3-experiment.mts \
  --provider live --stage pilot \
  --dataset docs/e5/E5.2-B2-B3-R1/assets/pilot-dataset/pilot.jsonl \
  --annotations docs/e5/E5.2-B2-B3-Pilot/assets/annotations/pilot-annotations.jsonl \
  --config docs/e5/E5.2-B2-B3-Pilot/assets/configurations/provider-configuration.json \
  --authorization docs/e5/E5.2-B2-B3-Pilot/assets/authorization/pilot-authorization.json \
  --run-id pilot-real \
  --run-dir docs/e5/E5.2-B2-B3-Pilot/assets/runs/pilot-real \
  --ledger-dir docs/e5/E5.2-B2-B3-Pilot/assets/call-ledger/pilot-real \
  --pilot-reference-labels --cost-limit-verified
```

`--pilot-reference-labels` 与 `--cost-limit-verified` 是显式声明，不是默认值；
`--resume-after-stop` 只在用户确认恢复时使用。

### 6.3 运行记录

每个样本保存（§11.4）：

```
case_id, target_id, question_id, arm, call_id, actual_execution_order,
request_prompt, request_parameters, raw_provider_response, provider_response_status,
ordinary_candidate_result, ordinary_result, ordinary_score, ordinary_criteria,
diagnosis_verdict, raw_diagnostic_observations, qualified_judgments, diagnostic_basis,
input_tokens, output_tokens, latency_ms, finish_reason, error_type
```

E0 的专项字段、E1 的证据组推导字段标记 N/A，不为不同组虚构相同的中间结果。

## 7. 前置门禁

```
P0_EXECUTION_PROTECTION_PASS
PILOT_DATASET_FROZEN
PILOT_REFERENCE_LABELS_REVIEWED
EXPERIMENT_SOURCE_FROZEN
EXPERIMENT_CONFIG_FROZEN
PROVIDER_CONFIGURATION_READY
PILOT_COST_LIMIT_VERIFIED
PILOT_CALL_BUDGET_APPROVED
PILOT_EXECUTION_AUTHORIZED
```

正式 48 条的 `HUMAN_ANNOTATION_CONFIRMED` 与 `DATASET_FROZEN` 单独登记，不因 Pilot 而放宽。

## 8. 分析计划

预运行不以 3 条样本判断 E2 是否优于 E1，只检查：

1. Provider 兼容性与返回完整性
2. 诊断计划结构与语义质量
3. E0/E1/E2 普通评分是否遵守 rubric
4. E1/E2 专项诊断的失败模式
5. Token、延迟与费用

## 9. 裁定

| 情况 | 登记 |
|---|---|
| 接口与结构化输出可用 | `PILOT_TECHNICAL_PASS` |
| 结构/协议问题 | `PILOT_TECHNICAL_NOT_PASS` |
| 计划结构合法但语义偏离 | `PILOT_PLAN_SEMANTIC_RISK` |
| 费用或授权保护失败 | `PILOT_EXECUTION_ABORTED` |

本轮停留在第 2 节的状态；上述四个登记均未产生。

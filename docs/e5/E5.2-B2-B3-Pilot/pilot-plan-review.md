# 预运行结果与计划审核

## 1. 状态

```
PILOT_NOT_EXECUTED
EXTERNAL_REAL_MODEL_CALLS_ZERO
```

未获得 12 次调用的单独授权，因此没有真实 Provider 请求，也没有真实计划或评分记录。
本文件不填写任何模型输出。

## 2. 计划审核

### 2.1 检查维度（§12.2）

| 维度 | 检查内容 |
|---|---|
| 结构合法性 | 是否符合冻结诊断计划契约 |
| 目标一致性 | 指标是否针对指定误区 |
| 正确认知指标 | 是否真正反映目标认知 |
| 误区指标 | 是否足以识别特定错误理解 |
| 证据组 | any/all 语义是否合理 |
| 普通评分混淆 | 是否把计算结果或答题正确性当作必要认知条件 |
| 可观察性 | 指标能否从当前作答取得证据 |

### 2.2 当前证据

无真实计划。fixture 与本地模拟 Provider 生成的计划只用于验证链路，**不是**计划质量证据；
它们已记录在 R2 交付中，本轮不重复引用为真实结果。

### 2.3 已知的审核限制

`validateDiagnosticPlan` 只检查结构。结构合法但语义偏离（例如把「答案数值正确」写成正确认知
指标）必须人工或显式标记为 AI 辅助的语义审查发现。本轮未产生真实计划，因此没有可审对象。

## 3. 评分与专项诊断

无真实评分记录。以下字段在真实运行后才会填写：

```
ordinary_candidate_result / ordinary_result / ordinary_score / ordinary_criteria
diagnosis_verdict / raw_diagnostic_observations / qualified_judgments / diagnostic_basis
input_tokens / output_tokens / latency_ms / finish_reason / error_type
```

## 4. Token、延迟与费用

未测量。不填 0 冒充测量值。

## 5. 预运行裁定

四个裁定均未产生：

```
PILOT_TECHNICAL_PASS           未产生
PILOT_TECHNICAL_NOT_PASS       未产生
PILOT_PLAN_SEMANTIC_RISK       未产生
PILOT_EXECUTION_ABORTED        未产生
```

原因相同：没有真实调用。

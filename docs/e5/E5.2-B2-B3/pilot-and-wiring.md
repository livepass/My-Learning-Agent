# 接线检查（确定性 fixture）

原始数据：`assets/metrics/smoke-fixture-recomputed.json`、`assets/execution-logs/smoke/fixture/`、
`assets/provider-input/{E0,E1,E2}/`、`assets/provider-output/{E0,E1,E2}/`。

## 1. 这一阶段能证明什么

- 三个实验组确实拿到同一份题目、rubric 与作答；
- E1 的 Prompt 含目标误区与四类定义，E2 的 Prompt 含 `<<<DIAGNOSTIC_PLAN`；
- E2 的逐指标观察经生产 `evaluateDiagnosis` 推导，E1 的 verdict 只经结构校验；
- 指标脚本能从原始日志重算，结果与实验脚本一致；
- E0 的普通评分经生产 `validateAssessmentCandidate` 重算。

**不能证明**：任何真实模型的诊断能力。fixture 用金标签构造回复，因此下面的 1.00 是
自洽检查，不是模型性能。

## 2. 结果

| 项 | 值 |
|---|---|
| 样本 | 48（3 领域 × 2 误区 × 2 题 × 4 状态） |
| E0 普通评分与 `gold_ordinary_result` 一致 | 48/48 |
| E1 Accuracy / Macro-F1 | 1.0000 / 1.0000（fixture） |
| E2 Accuracy / Macro-F1 | 1.0000 / 1.0000（fixture） |
| E1 覆盖率 | 48/48 |
| E2 覆盖率 | 48/48 |
| 引文为真实子串 | E1 48/48；E2 72/72 |
| 其他错误误归因（C） | E1 0/2；E2 0/2 |
| 配对 | 双方正确 48；仅 E1 正确 0；仅 E2 正确 0；双方错误 0 |

## 3. 逐指标观察的构造

fixture 的 E2 回复必须让**生产规则**推出金标签：

- `correct_understanding`：全部正确指标 supported（真实子串引文）；
- `partial_understanding`：只有第一条正确指标 supported；
- `misconception_present`：正确指标 contradicted、签名组 supported；
- `insufficient_evidence`：全部 not_observed。

这不是「直接写 verdict」，而是构造合法的逐指标观察。若推导规则与构造不符，结果会
立刻偏离，因此这项检查同时验证了接线与规则的可达性。

## 4. 证据位置

| 内容 | 路径 |
|---|---|
| 每组 Prompt（按 case） | `assets/provider-input/E{0,1,2}/smoke-fixture-<case>.txt` |
| 每组原始回复 | `assets/provider-output/E{0,1,2}/smoke-fixture-<case>.json` |
| 每 case 全量日志 | `assets/execution-logs/smoke/fixture/<case>.json` |
| 混淆矩阵 | `assets/confusion-matrices/smoke-fixture-E{1,2}.json` |
| 引文审核表 | `assets/quote-review/smoke-fixture.jsonl`（语义一栏 pending） |
| 计划审核表 | `assets/frozen-plans/smoke-fixture-review.md`（pending） |

## 5. 下一步

真实模型运行需要先满足 `execution-budget.md` 第 4 节的六个条件。fixture 结果不得写入
任何「真实模型能力」结论。

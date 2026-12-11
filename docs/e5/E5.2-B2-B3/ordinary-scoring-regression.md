# 普通评分保护

> 真实模型尚未运行；本文件记录已完成的回归与将要在真实运行时比较的项。

## 1. 生产普通评分未改

本轮生产代码零改动（`assets/git/baseline.txt`），普通评分路径与 B2-B2 完全相同。
定向回归：`diagnostic-derive`、`diagnostic-snapshot`、`diagnostic-recovery`、
`answer-service`、`scoring`、`question-service`、`record-store` 共 7 文件 / 222 例全通过
（`assets/execution-logs/targeted-regression.txt`，exit 0）。

## 2. 适配器里的普通评分

E0 与 E2 的普通分都由生产 `validateAssessmentCandidate` 从 criteria 重算，不是脚本
写死。fixture 阶段三组的普通结果与 `gold_ordinary_result` 全部一致（48/48）。

## 3. 真实运行时要比较的项

| 项 | 方法 |
|---|---|
| 普通评分 Accuracy | 三组 result 与 `gold_ordinary_result` 的一致率 |
| 普通评分混淆矩阵 | correct / partial / incorrect |
| 与人工 rubric 标签一致性 | 逐条比对 |
| 专项任务是否干扰普通评分 | 比较 E0 与 E1/E2 的普通结果一致率 |

如果 E1/E2 的普通评分比 E0 明显更差，说明增加专项任务干扰了普通评分，必须在最终
报告中如实登记。

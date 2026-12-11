# E5.2-B2-B1 真实模型可观测性预留

## 1. 本轮做了什么

生产代码只持久化**结构化的诊断结果**，不记录完整作答、完整 Prompt 或原始模型输出：

| 可观测项 | 位置 | 是否含敏感内容 |
|---|---|---|
| 冻结计划 | `question.diagnostic_plan` | 指标描述，不含学习者作答 |
| 诊断结果 | `attempt.progress.assessment.diagnosis` | verdict / judgments / basis / `answer_sha256` |
| `answer_sha256` | 诊断记录 | 单向哈希，可判断作答是否变化，不可还原文本 |
| 调用次数 | 每次评估一次（无独立计数字段） | — |
| Prompt 字符数 / token 上限 / 超时 | 实验脚本在临时目录捕获 | 不进生产日志 |
| 普通评分 | `assessment.result` / `score` | 既有 |

`judgments` 中的 `quote` 是学习者作答的片段——这是诊断可复核所必需的，但它确实
包含作答原文。当前它随 attempt 持久化在本地学习记录中（与 `attempt.answer` 同级），
不会进入日志。若后续要把诊断导出到远程服务，必须先脱敏。

## 2. 为真实模型实验预留的读取点

E0/E1/E2 实验需要以下数据，本轮均已可读取：

| 需求 | 读取方式 |
|---|---|
| 冻结计划原文 | `record.questions[].diagnostic_plan` |
| Provider 输入 | `buildScoringPrompt({question, answer})` 的返回值（纯函数） |
| Provider 原始输出 | 调用方的 `complete()` 结果，实验脚本捕获 |
| schema 校验结果 | `parseAssessmentCandidate` / `evaluateDiagnosis` 的返回值 |
| 引文资格 | `judgment.provenance` / `judgment.qualification` |
| verdict 与依据 | `diagnosis.verdict` / `diagnosis.basis` |
| 调用次数与耗时 | 实验脚本计时 |
| 普通评分 | `assessment.result` / `score` |

## 3. 本轮未执行的实验

- **E0/E1/E2 均未执行。** 没有真实模型参与。
- 不得声称 E2 优于 E0/E1。
- 不得把 fixture 结果当作真实模型判定质量。
- 真实模型实验至少需要：48 个人工标注样本、标注先于模型输出、两名独立标注者、
  分歧处理与标注不确定性说明；本轮没有做。

## 4. 建议的真实模型实验前置条件

1. 冻结本轮计划结构（`d1`）与判定规则；
2. 用真实模型跑同一批计划，记录 `judgments` 与 `provenance`；
3. 人工标注只针对「这次作答是否体现该指标」，不针对 verdict；
4. 报告指标：误区识别准确率、正确理解识别准确率、误归因率、
   证据不足判定准确率、引文准确率、重复一致性、调用次数与成本；
5. 明确 48 样本只做可行性检查，不具统计功效。

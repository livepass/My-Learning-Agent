# 基线公平性

## 1. 三组同输入

E0、E1、E2 使用同一份：

- 题目（`sample.question`）
- 参考答案（`sample.reference_answer`）
- 普通 rubric（`sample.ordinary_rubric`，条目与权重一致）
- 学习者作答（`sample.student_answer`）

脚本里 E0 与 E2 的普通评分 Prompt 都来自同一个 `buildScoringPrompt`；E1 的 Prompt 在
同一段文字后追加目标描述与四类定义，其余部分相同。

## 2. 没有削弱对照

| 可能的削弱 | 本轮做法 |
|---|---|
| 不给 E1 目标信息 | E1 拿到目标误区描述与四类定义 |
| 不给 E1 引文能力 | E1 可以输出 `evidence_quotes` |
| 让 E0 输出错误格式 | E0 走生产 Prompt 与生产解析 |
| 只统计成功样本 | 覆盖率以全部 48 条为分母 |
| E2 用另一套规则 | E2 只调用生产 `parseAssessmentCandidate` + `evaluateDiagnosis` |

## 3. E0 的两类评价

- **原生**：普通评分 result 与人工 `gold_ordinary_result` 的一致率；反馈是否提及目标
  误区（待真实运行时人工判断）。
- **E0-proxy**：由不知晓人工标签的审核者，仅依据 E0 的反馈与目标描述，判断它支持哪种
  专项结论。无法判断的记为「无法分类」并单独报告覆盖率，不映射为 incorrect。

E0-proxy 必须标为代理结果，不得当作 E0 原生四分类准确率。

## 4. 提示与顺序

- 每组是独立请求，不共享对话历史；
- 同一 case 的三组连续执行，减少批次漂移；
- 未使用提示的样本不等于生产环境中独立完成（`hint_context` 逐条记录已知提示）。

## 5. 已知偏差

- 48 条样本由研究侧起草，可能偏向「机制可区分」的表述；
- 同一道题的 4 条作答共享 E2 计划，存在聚类相关性；
- 正式运行前必须完成人工复核，否则 E0-proxy 与人工标签都不成立。

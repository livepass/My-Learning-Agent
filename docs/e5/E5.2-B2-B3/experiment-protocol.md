# 实验协议

## 1. 三个实验组

| 组 | 输入 | 输出 | 判定来源 |
|---|---|---|---|
| E0 | 题目、参考答案、rubric、作答 | 普通 result/score/feedback | 生产普通评分（`buildScoringPrompt` + 解析 + `validateAssessmentCandidate`） |
| E1 | 同上 + 目标误区描述 + 四类定义 | `ordinary_assessment` + `diagnosis{verdict, explanation, evidence_quotes}` | 模型直接给 verdict；适配器只校验结构 |
| E2 | 同上 + 冻结计划（指标 + 证据组） | 普通评分 + 逐指标观察 | 生产解析 + 引文资格 + `evaluateDiagnosis` 推导 |

三组使用同一份题目、参考答案、rubric 与作答；只改变评分诊断机制。适配器没有削弱
E0 或 E1：E1 同样拿到目标描述、四类定义，并被允许给出原文引文。

## 2. 固定题目实验

- 12 道固定题，每道题的计划**只生成一次**并冻结，供该题的 4 条作答共享；
- 计划生成输入只有：目标误区、固定题目、参考答案、rubric；不提供任何作答、标签、
  其他组输出；
- E2 必须复用生产函数，不另写规则：`assembleDiagnosticPlan` → `validateDiagnosticPlan`
  → `buildScoringPrompt`（含计划段）→ `parseAssessmentCandidate` → `evaluateDiagnosis`。

## 3. 调用规模

| 阶段 | 次数 |
|---|---:|
| 预运行（独立样本） | 12 |
| 固定题计划生成 | 12 |
| 48 样本主评分 | 144 |
| 重复稳定性（12 样本 × 2 个新重复 × 3 组） | 72 |
| 出题质量对照 | 12 |
| 完整链路评分 | 18 |
| 合计 | 270 |

预运行样本独立于 48 条测试集，不参与精度指标。网络或服务故障可按统一规则重试；模型
格式错误后的恢复结果另行统计，不覆盖首次结果。

## 4. 执行控制

登记项：`provider_id`、`model_id`、`model_version`、`version_source`、`temperature`、
`top_p`、`max_tokens`、`timeout`、`seed`、Prompt hash、实际输出、`finish_reason`、
调用时间、Token usage。接口不支持的参数记 `null`（未发送），不伪造。

E0/E1/E2 是独立请求，不共享对话历史。三组按样本交错执行（同一 case 的三组连续执行），
降低批次漂移。

## 5. 适配器

`scripts/e52-b2b3-experiment.mts`：

- `--provider fixture`：确定性本地 Provider，只用金标签构造回复，**只用于接线检查**；
- `--provider live`：OpenAI 兼容端点，配置在 `assets/configurations/experiment.json`，
  API Key 只从环境变量读取，不写入任何归档；
- live 模式在数据集未全部 `annotation_status: confirmed` 时拒绝运行。

## 6. 指标

主指标：Macro-F1、Accuracy，附完整四分类混淆矩阵与逐类 Precision/Recall/F1。
必须报告无效输出与 Provider 失败样本，以及覆盖率（全部 48 条为分母）。

高风险指标（分子/分母均报告）：

- A 错误确认正确理解率：分母 = 非 correct 标签，分子 = 被判为 correct；
- B 指定误区漏检率：分母 = misconception_present，分子 = 未被判为该类；
- C 其他错误误归因率：分母 = 标记 `other_knowledge_error` 且人工确认不体现目标误区，
  分子 = 被判为 misconception_present；
- D 证据不足误确认率：分母 = insufficient_evidence，分子 = 被判为 correct。

## 7. 失败归因

若 E2 未达预期，先离线归因（A 题目质量 / B 计划错误 / C 模型观察 / D 引文 / E 资格
限制 / F 规则 / G 标签歧义 / H 不稳定），允许 Oracle 实验（人工核实的观察 + 同一套
确定性推导），Oracle 不计入主结果。

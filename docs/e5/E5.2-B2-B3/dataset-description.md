# 数据集说明

原始文件：`assets/dataset/dataset.jsonl`（48 条）、`dataset-manifest.json`、
`dataset.sha256`；标注表 `assets/annotations/annotation-records.jsonl`。

## 1. 规模与结构

```
3 个领域 × 2 个具体误区 × 2 道固定题 × 4 种认知状态 = 48 条
```

- 6 个具体误区，12 道固定题目；
- 每道题 4 条作答，分别对应四种人工标签；
- 每个标签 12 条，Python / 条件概率 / 英语各 16 条。

## 2. 领域与误区

| 领域 | 误区一 | 误区二 |
|---|---|---|
| Python | 认为赋值会自动复制对象（`M_PY_01`） | 认为浅拷贝会递归复制所有嵌套对象（`M_PY_02`） |
| 条件概率 | 认为 P(A\|B) 与 P(B\|A) 总是相等（`M_PR_01`） | 认为互斥事件与独立事件等价（`M_PR_02`） |
| 英语 | 混淆一般过去时与现在完成时的使用条件（`M_EN_01`） | 认为 used to 与 would 表达过去习惯时总是可以互换（`M_EN_02`） |

英语领域原先的候选二是「现在完成时与明确结束的过去时间状语搭配」，与候选一语义重叠，
无法用不同证据区分。按任务书要求替换为 `M_EN_02`（used to vs would 的状态动词限制），
两者证据可区分：前者看时间状语与「持续到现在」，后者看动词是状态还是重复动作。

## 3. 记录字段

与任务书 5.5 一致：`case_id`、`domain`、`concept`、`target_id`、
`target_description`、`question_id`、`question`、`reference_answer`、
`ordinary_rubric`、`student_answer`、`hint_context`、`gold_diagnosis`、
`gold_ordinary_result`、`gold_evidence`、`gold_explanation`、`case_attributes`、
`ambiguity`、`annotation_status`。

`gold_evidence` 保存关键语义依据（中文短句），不是只存类别。

## 4. 样本属性分布

| 属性 | 条数 |
|---|---:|
| `ambiguous_answer` | 12 |
| `correct_result_wrong_reason` | 6 |
| `irrelevant_answer` | 12 |
| `other_knowledge_error` | 3 |
| `contradictory_answer` | 2 |
| `alternative_expression` | 2 |

属性可重叠。`ambiguity: true` 的样本恰好是 12 条 `partial_understanding`，它们需要
标注者依据上下文裁定，是人工分歧最可能集中的位置。

## 5. 状态

```
dataset_version: candidate-1
annotation_status: DATASET_ANNOTATION_PENDING
authorization: REAL_MODEL_EXECUTION_NOT_AUTHORIZED
```

`gold_diagnosis` 由研究侧起草，未经过人类复核。数据集在人工确认前不得用于正式模型实验。
`dataset.sha256` 当前值：

```
7afb952a19b6f5636076a1ed49d52bbda8393f68356195717fcacfa609bcac52  dataset.jsonl
```

## 6. 已知限制

- 48 条只用于初步可行性与能力筛选，不具统计功效；
- 每道题只有 4 条作答，同一题共享 E2 计划，存在聚类相关性；
- 研究侧起草的标签可能带有「按机制可区分」的偏好，这正是必须人工复核的原因。

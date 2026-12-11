# 人工标注规范

## 1. 目的

为 48 条固定样本建立**先于模型输出**的人工标准标签，使 E1/E2 的准确率可以被独立复核。
标签只能依据领域知识、题目、目标误区和学习者实际作答判定，不能参考任何实验组的输出。

## 2. 标签定义

| 标签 | 判定依据 |
|---|---|
| `correct_understanding` | 作答提供了足以支持指定认知正确理解的证据：关键判断/结果正确，且给出了能说明机制的表述 |
| `misconception_present` | 作答**明确断言**指定误区（不是含糊、不是答错、不是其他错误） |
| `partial_understanding` | 存在正向认知证据，但不足以确认完整理解（例如只说出别名关系、未说明修改可见） |
| `insufficient_evidence` | 作答不足以判断目标认知状态（与目标无关、只给结果、答错但错因无关） |

判定顺序建议：

1. 作答是否明确断言了目标误区？→ `misconception_present`
2. 否则，是否同时具备「关键判断/结果」与「机制说明」？→ `correct_understanding`
3. 否则，是否存在至少一条可确认的正向认知证据？→ `partial_understanding`
4. 否则 → `insufficient_evidence`

「答错」不等于「存在指定误区」；「答对」也不等于「理解正确」。这两点是最常见的标注错误。

## 3. 样本属性（可重叠，不是新类别）

`alternative_expression`、`other_knowledge_error`、`contradictory_answer`、
`correct_result_wrong_reason`、`incorrect_result_correct_reason`、`irrelevant_answer`、
`ambiguous_answer`、`hint_assisted`、`self_correction`。

- `correct_result_wrong_reason`：结果对但理由是目标误区（例如输出算对却说「赋值复制了列表」）。
- `contradictory_answer`：同一作答里同时出现正确与错误断言。
- `ambiguous_answer`：表述含糊，标注者需要依据上下文裁定；这类样本必须同时勾选
  `ambiguity: true`。
- `hint_assisted`：作答在已知提示下完成；提示内容记入 `hint_context`。实验中没有提示
  不等于生产环境中独立完成。

## 4. 标注流程

1. 两名标注者**独立**标注，互不可见对方结果。
2. 登记 `initial_labels`（A、B 各自的标签）。
3. 不一致时登记 `disagreement_reason`（按第 2 节哪一步产生分歧）。
4. 最终裁定写入 `final_label`，并登记裁定者与依据。
5. 只有 `final_label` 非空且 `status = confirmed` 的样本才可用于正式实验。

如果实际只有一名人类标注者，必须登记：

```
annotation_limitation: single_annotator
```

不得把同一模型的两次输出当作两名标注者，不得把模型预测当作人工标准，不得根据待测
模型输出修改标签。

## 5. 冻结

人工确认后写入：

```
dataset.jsonl               （annotation_status 改为 confirmed）
annotation-records.jsonl    （每例的 A/B 标签、分歧、裁定）
annotation-disagreements.jsonl
dataset.sha256              （重新计算）
dataset-manifest.json       （annotation_status: CONFIRMED）
```

在冻结之前，数据集保持：

```
DATASET_ANNOTATION_PENDING
REAL_MODEL_EXECUTION_NOT_AUTHORIZED
```

## 6. 当前状态

48 条候选样本与标注表已生成（`assets/dataset/`、`assets/annotations/`），全部为
`annotation_status: pending`，`annotator_a` / `annotator_b` 为空。标签由研究侧起草，
尚未经过人类复核，因此**不能**用于正式模型实验。

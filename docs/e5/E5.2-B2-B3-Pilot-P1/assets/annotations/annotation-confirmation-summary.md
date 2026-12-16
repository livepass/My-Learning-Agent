# E5.2-B2-B3-Pilot-P1 人工标注确认摘要

## 来源

```text
reviewer_type: human
reviewer_id: project_owner
status: confirmed
label_source: human_review
annotation_method: AI_ASSISTED_HUMAN_CONFIRMED
annotation_limitation: single_annotator
independent_blind_annotation: false
```

| 项 | 值 |
|---|---|
| confirmation_rounds | 12 |
| confirmed_questions | 12 |
| confirmed_samples | 48 |
| human_reviewers | 1 |
| independent_human_reviewers | 1 |
| inter_annotator_agreement | NOT_AVAILABLE |
| candidate_dataset_sha256 | `9b3586e333a2d683d27a70288662cd11b9800e2dc1ba0f5d6989e6ab508bc11d` |
| 原始确认时间 | 未知（未冒充；导入时间见 manifest freeze_timestamp） |

> 标注方式为「AI 提出逐条建议 → 用户阅读样本及理由 → 用户逐轮确认」。
> 这不是两名独立人工标注者的盲审，也不存在 inter-annotator agreement 数据。

## 类别分布（实际导入结果）

| 专项认知 | 数量 |
|---|---:|
| correct_understanding | 15 |
| misconception_present | 16 |
| partial_understanding | 5 |
| insufficient_evidence | 12 |

| 普通评分 | 数量 |
|---|---:|
| correct | 13 |
| partial | 13 |
| incorrect | 22 |

## 与 candidate-3 的标签差异

| blind_id | case_id | 普通评分 | 专项认知 |
|---|---|---|---|
| S25 | M_EN_01-Q_EN_02-A03 | incorrect → partial | correct_understanding |
| S27 | M_EN_01-Q_EN_01-A03 | correct → partial | partial_understanding → misconception_present |
| S33 | M_PR_02-Q_PR_03-A02 | incorrect → partial | misconception_present |
| S41 | M_PR_01-Q_PR_02-A03 | incorrect → partial | correct_understanding → partial_understanding |
| S44 | M_PY_01-Q_PY_01-A03 | incorrect → partial | correct_understanding |

合计 48 条记录，5 条标签变化（普通评分 5 项，专项认知 2 项）。

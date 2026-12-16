# 正式金标 gold-v1 审查

## 1. 冻结结果

| 项 | 值 |
|---|---|
| dataset_version | `gold-v1` |
| formal_dataset_sha256 | `f1852afe554e09edf0866f79ced79ed2cb04fda6a17c235765fd4ab76c3ffc76` |
| candidate_dataset_sha256 | `9b3586e333a2d683d27a70288662cd11b9800e2dc1ba0f5d6989e6ab508bc11d` |
| annotation_records_sha256 | `b23f3d8e651f4ce6258af3925f92f78d8ff64a61a8d4a9f11d5c694b1a41fc5b` |
| rubric_revisions_sha256 | `906b8f2bd4549b764b2bf52b794b828688e2c45c9d2c20d208ebdf131efa55e6` |
| sample_count | 48 |
| question_count | 12 |
| target_count | 6 |
| domain_count | 3 |
| hint_assisted_count | 3 |
| validation_errors | 0 |
| validation_warnings | 0 |

冻结命令（可复现）：

```powershell
node_modules/.bin/tsx scripts/e52-b2b3-p1-annotations.mts
node_modules/.bin/tsx scripts/e52-b2b3-p1-rubric-revisions.mts
node_modules/.bin/tsx scripts/e52-b2b3-gold-freeze.mts --candidate docs/e5/E5.2-B2-B3-R2/assets/dataset/candidate-3.jsonl --annotations docs/e5/E5.2-B2-B3-Pilot-P1/assets/annotations/annotation-records.jsonl --rubric-revisions docs/e5/E5.2-B2-B3-Pilot-P1/assets/dataset/rubric-revisions.json --expected-candidate-sha256 9b3586e333a2d683d27a70288662cd11b9800e2dc1ba0f5d6989e6ab508bc11d --out docs/e5/E5.2-B2-B3-Pilot-P1/assets/dataset
```

## 2. 类别分布（实际导入结果，与任务书 §4.5 逐项一致）

| 专项认知 | Python | 概率论 | 英语 | 总数 |
|---|---:|---:|---:|---:|
| correct_understanding | 5 | 5 | 5 | 15 |
| misconception_present | 5 | 5 | 6 | 16 |
| partial_understanding | 2 | 2 | 1 | 5 |
| insufficient_evidence | 4 | 4 | 4 | 12 |

| 普通评分 | 总数 |
|---|---:|
| correct | 13 |
| partial | 13 |
| incorrect | 22 |

类别不平衡未通过修改人工标签处理。

## 3. 五条标签差异（候选 → 最终）

| blind_id | case_id | 普通评分 | 专项认知 |
|---|---|---|---|
| S44 | M_PY_01-Q_PY_01-A03 | incorrect → partial | 不变 |
| S41 | M_PR_01-Q_PR_02-A03 | incorrect → partial | correct_understanding → partial_understanding |
| S33 | M_PR_02-Q_PR_03-A02 | incorrect → partial | 不变 |
| S27 | M_EN_01-Q_EN_01-A03 | correct → partial | partial_understanding → misconception_present |
| S25 | M_EN_01-Q_EN_02-A03 | incorrect → partial | 不变 |

普通评分变化 5 项，专项认知变化 2 项，与任务书 §5 完全一致（`annotation-disagreements.jsonl` 5 行）。

`gold-v1.jsonl` 每行同时保留 `candidate_diagnosis` / `candidate_ordinary_result`，使变化在数据本身可见，而不只存在于差异文件。

## 4. 关键样本的普通评分复核（§7.3）

使用冻结的生产评分函数 `validateAssessmentCandidate`（经 `scripts/b2b3/arms.ts` 的 `validateOrdinary`），不是另写实验专用评分：

| 样本 | 判定 | 预期 | 实际结果 | 实际分数 |
|---|---|---|---:|---:|
| S44 `M_PY_01-Q_PY_01-A03` | c_output=not_met；c_reason=met | 0.5 | partial | 0.5 |
| S41 `M_PR_01-Q_PR_02-A03` | c_formula=partially_met；c_value=not_met | 0.25 | partial | 0.25 |
| S33 `M_PR_02-Q_PR_03-A02` | c_exclusive=not_met；c_independent=met | 0.5 | partial | 0.5 |
| S27 `M_EN_01-Q_EN_01-A03` | c_form=met；c_reason=partially_met | 2/3 | partial | 0.6667 |
| S25 `M_EN_01-Q_EN_02-A03` | c_form=not_met；c_reason=met | 0.5 | partial | 0.5 |
| S42 `M_EN_02-Q_EN_03-A03` | c_form=met；c_reason=partially_met | 0.75 | partial | 0.75 |

六项全部一致，无冲突。证据见 `assets/dataset/ordinary-score-verification.json`。

S33 说明：普通评分只要求正确判断独立性，因此保留部分得分；专项诊断仍为 `misconception_present`。

## 5. Q_PY_04 等价解法（§7.1）

`c_method` 由「给出 deepcopy」澄清为「给出 deepcopy，或对题目给定的两层整数列表能够实现互不影响的等价复制方法」。`criterion_id` 与权重（2）不变，Q_PY_04 四条样本统一应用，E0/E1/E2 使用同一修订后 rubric。

- S32 的 `[[x for x in row] for row in data]` 在新标准下满足 `c_method`，普通评分维持 `correct`，专项认知维持 `correct_understanding`。
- 其余 11 题的 rubric 与 candidate-3 逐字段相同（F03 测试断言）。

修订记录：`assets/dataset/rubric-revisions.json`。

## 6. Q_PY_02 适用范围（§7.2）

S31 的 `x[:]` 对普通非嵌套列表是合理复制方法，维持 `correct` / `correct_understanding`。题目未限定对象类型产生的歧义记录在 `rubric-revisions.json` 的 `interpretation_notes`，不改变原题，也不将浅拷贝解释为对所有嵌套对象都能产生完全独立副本。

## 7. 证据与解释同步（§8）

- 所有 `gold_evidence` 均为 `student_answer` 中的逐字子串（冻结时校验，F01/F04 断言）。
- 五条标签变化的解释按最终标签重写，不再沿用候选解释（例如 S41 不再描述为「单纯数值计算错误」，S27 记录「正确形式不能抵消后续明确表达的使用条件混淆」）。
- S44、S25 保留错误结果与正确认知的区别；S33 记录「结论正确但推理错误」；S31 记录合理替代方法与适用范围歧义。
- 附加属性只使用已有词表（S33 增加 `correct_result_wrong_reason`），并标记 `attribute_source: codex_organized_from_confirmed_labels`——不宣称由用户独立手工填写。

## 8. 提示辅助样本（§9）

三条提示辅助样本：S30 `M_PY_01-Q_PY_01-A01`、S35 `M_PR_01-Q_PR_02-A01`、S09 `M_PR_02-Q_PR_04-A01`，最终专项标签均为 `correct_understanding`。

该标签表示本次作答体现正确认知，不代表学习者已独立掌握或永久消除误区。`hint_context` 原样保留。

## 9. 覆盖度

挑战属性覆盖（`dataset-validation.json` 的 `attribute_counts`）：

| 属性 | 数量 | 目标 | 结论 |
|---|---:|---:|---|
| other_knowledge_error | 7 | 6 | 达标 |
| correct_result_wrong_reason | 5 | 4 | 达标 |
| wrong_result_correct_reason | 4 | 4 | 达标 |
| alternative_expression | 4 | 4 | 达标 |
| contradictory_answer | 5 | 4 | 达标 |
| self_correction | 3 | 3 | 达标 |
| hint_assisted | 3 | 3 | 达标 |
| irrelevant_answer | 12 | 3 | 达标 |

无覆盖度警告。`correct_result_wrong_reason` 由 4 增至 5 是因为 S33 的最终解释记录了「独立结论正确但推理错误」，属于已确认标签的自然结果，不是为凑数修改。未为消除任何警告修改已确认标签。

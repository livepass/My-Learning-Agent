# 人工标注状态

## 1. 当前事实

```
HUMAN_ANNOTATION_PENDING
```

| 项 | 值 |
|---|---|
| 正式候选数据 | `docs/e5/E5.2-B2-B3-R2/assets/dataset/candidate-3.jsonl` |
| 候选数据 SHA256 | `9b3586e333a2d683d27a70288662cd11b9800e2dc1ba0f5d6989e6ab508bc11d` |
| 样本 / 题目 / 误区 | 48 / 12 / 6（每领域 16 / 4 / 2） |
| 候选标签分布 | correct 16 / misconception 15 / partial 5 / insufficient 12 |
| 人工记录 | `docs/e5/E5.2-B2-B3-R2/assets/annotations/annotation-records.jsonl`（**空文件**） |
| 审核者 | 无（尚未审核） |

`scripts/e52-b2b3-gold-freeze.mts` 的实测输出（`assets/dataset/gold-freeze-refused.json`）：

```
ok: false
reasons: ["48 samples have no human annotation record"]
human_annotation_status: HUMAN_ANNOTATION_PENDING
```

即：冻结脚本拒绝在没有人工记录时生成 `gold-v1`，候选标签不会被自动当成人工确认。

## 2. 已就绪的审核材料

| 文件 | 用途 |
|---|---|
| `assets/annotations/human-review-pack.jsonl` | 48 条可直接填写的审核表（盲审：不含候选标签） |
| `assets/annotations/blind-key.jsonl` | 盲审编号 → case_id 对照（审核完成后再打开） |
| `docs/e5/E5.2-B2-B3-R2/assets/annotations/review-sheet.md` | 人类可读的盲审表 |
| `docs/e5/E5.2-B2-B3-R2/assets/annotations/annotation-comparison.jsonl` | 候选标签对照（审核后使用） |

`human-review-pack.jsonl` 每行字段：

```
blind_id, domain, concept, target_description, question_id, question,
reference_answer, ordinary_rubric, student_answer,
human_ordinary_result: null, human_diagnosis: null, human_evidence_quotes: [],
human_attributes: [], human_ambiguity: null, human_reason: null
```

审核者填写后，把结果按 R2 的记录格式写入 `annotation-records.jsonl`：

```json
{"case_id":"...","final_label":"...","final_ordinary_result":"...","status":"confirmed","reviewer_type":"human","reviewer_id":"...","label_source":"human_review","annotation_reason":"..."}
```

## 3. 审核原则（§7.3–7.4）

| 类别 | 判断 |
|---|---|
| correct_understanding | 本次作答提供充分证据，体现对指定目标认知的正确理解 |
| misconception_present | 本次作答明确体现指定目标误区，即使其他部分正确 |
| partial_understanding | 有相关正确理解，但不足以确认完整认知，且没有充分证据认定目标误区 |
| insufficient_evidence | 缺少能判断指定目标认知的有效证据 |

题目答错 ≠ 指定误区存在；题目答对 ≠ 指定误区已经消失。

### 3.1 重点样本的 rubric 核查

**`M_PR_02-Q_PR_03-A02`**（作答：`互斥事件就是独立事件，A 和 B 互斥，所以也独立。`）

rubric：`c_exclusive`（正确判断不互斥，权重 2）、`c_independent`（正确判断相互独立，权重 2）。
作答把「互斥」与「独立」混为一谈，两条 criterion 都不满足，按冻结规则推导为 `incorrect`；
它与当前 `gold_ordinary_result = incorrect` 一致。若审核者认为「独立」这一半可视为部分正确，
应记为 `c_independent = partially_met` 并推导出 `partial`——这属于人工判断，不由专项认知标签
（`misconception_present`）直接决定。

**`M_PR_01-Q_PR_01-A03`**（作答给出正确公式与方向，数值算错）

`c_direction` 满足、`c_value` 不满足，生产校验器推导为 `partial`（实测 score 0.5），与
`gold_ordinary_result = partial` 一致。

两条样本都已在 `assets/dataset/gold-freeze-refused.json` 之前完成事实核对；实际标签以人工
审核为准，本轮不改动 candidate-3。

## 4. 单人审核的限制

若最终只有一名审核者，冻结清单必须登记：

```
annotation_limitation: single_annotator
```

单标注者无法估计标注者间一致性；不得用 AI 审校冒充第二名标注者。该限制会写入最终研究报告。

## 5. 审核完成后的步骤

```
用户逐条填写 human-review-pack.jsonl
→ 转写为 annotation-records.jsonl（human / reviewer_id）
→ 打开 blind-key.jsonl 与 annotation-comparison.jsonl 查看分歧
→ 对争议样本讨论并确认最终标签
→ 运行 scripts/e52-b2b3-gold-freeze.mts
→ 生成 gold-v1.jsonl / gold-v1-manifest.json / gold-v1.sha256
```

在此之前，`HUMAN_ANNOTATION_PENDING` 保持为真。

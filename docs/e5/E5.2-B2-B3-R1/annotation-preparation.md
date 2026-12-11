# 人工标注准备与冻结门禁

## 1. 本轮产出

| 文件 | 内容 | 是否含候选标签 |
|---|---|---|
| `assets/annotations/review-sheet.md` | 48 条盲审表，供人工填写 | 否 |
| `assets/annotations/blind-review.jsonl` | 同上，机器可读 | 否 |
| `assets/annotations/annotation-comparison.jsonl` | 候选标签 / 人工标签 / 分歧 / 裁定 | 是（审后查看） |
| `assets/annotations/annotation-records.jsonl` | 人工标注记录 | 空文件 |
| `assets/annotations/annotation-disagreements.jsonl` | 分歧记录 | 空文件 |

生成脚本：`scripts/e52-b2b3-r1-annotations.mts`。

`annotation-records.jsonl` **是空的**。脚本无法知道人的判断，因此不写任何记录——写入候选
标签就等于伪造标注。

## 2. 盲审设计

盲审文件只包含：

```
blind_id  domain  concept  target_description
question_id  question  reference_answer  ordinary_rubric  student_answer
```

`blind_id` 按 `sha256("E52-B2B3-R1-blind:" + case_id)` 排序后编号 S01–S48。若按数据集顺序
编号，S01/S02/S03/S04 会分别对应 A01/A02/A03/A04，候选标签就通过位置泄露了。

对照文件保留 `case_id`，供审后核对。

## 3. 冻结门禁

正式运行前必须全部满足：

```
48 条样本均已实际确认
最终普通评分标签已确认
最终认知标签已确认
人工依据完整（逐条引文）
分歧得到处理
数据集哈希已计算
标注记录哈希已计算
正式实验尚未开始
```

执行层面对应授权文件的 `HUMAN_ANNOTATION_CONFIRMED` 与 `DATASET_FROZEN`：数据集里每条
`annotation_status` 必须是 `confirmed`，标注记录的 `final_label` 必须与数据集标签一致，
两个文件的哈希都要写进授权文件。

## 4. 当前状态

```
CANDIDATE_DATASET_REVISED
ANNOTATION_REVIEW_PACKAGE_READY
HUMAN_ANNOTATION_PENDING
```

48 条样本的 `annotation_status` 仍为 `pending`。授权文件中 `approved_by`、`approved_at`、
`dataset_sha256`、`annotation_records_sha256` 均为 null。

这是任务书允许的正常等待状态，**不是**数据冻结完成。

## 5. 用户需要做的事

1. 打开 `assets/annotations/review-sheet.md`。
2. 按 `annotation-guideline.md` 逐条填写六个字段。
3. 填完后查看 `annotation-comparison.jsonl`，把分歧写入 `annotation-disagreements.jsonl`。
4. 将结果整理为 `annotation-records.jsonl`，每条形如：

```json
{"case_id":"M_PY_01-Q_PY_01-A01","reviewer_id":"<你的标识>","reviewer_type":"human","ordinary_result":"correct","diagnosis_label":"correct_understanding","evidence_quotes":["b = a 只是让 b 指向同一个列表"],"annotation_reason":"...","case_attributes":["hint_assisted"],"ambiguity":false,"review_status":"confirmed"}
```

5. 更新数据集每条的 `annotation_status` 为 `confirmed`（若标签有变化，同时改标签）。
6. 计算两个文件的 sha256，写入 `execution-authorization.json`。

只有一名人工审核者时，在标注记录中登记 `annotation_limitation: single_annotator`。

## 6. 脚本校验

`checkExecutionGate` 会检查：

- 样本数等于期望值、case_id 唯一；
- 每条样本 `annotation_status === "confirmed"`；
- 每条样本在标注记录中都有对应项；
- 标注记录的 `status === "confirmed"` 且 `final_label === gold_diagnosis`；
- 数据集与标注记录的哈希与授权一致。

任何一条不满足，`HUMAN_ANNOTATION_CONFIRMED` 或 `DATASET_FROZEN` 失败，运行被拒。

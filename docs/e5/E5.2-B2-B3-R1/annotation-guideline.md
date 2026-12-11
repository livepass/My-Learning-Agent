# 人工标注规范

## 1. 标注对象

`assets/dataset/candidate-2.jsonl` 的 48 条样本。候选标签由研究侧给出，**尚未**经人工确认。

## 2. 标注者身份

记录字段 `reviewer_type` 只能是：

```
human
ai_assisted_review
```

AI 可以帮助发现事实错误、生成候选标签、检查一致性，但 AI 审校**不得**登记为人类标注。
如果只有用户一名实际人工审核者，登记：

```
annotation_limitation: single_annotator
```

不虚构第二名标注者。

## 3. 标注记录字段

```
case_id  reviewer_id  reviewer_type
ordinary_result  diagnosis_label  evidence_quotes  annotation_reason
case_attributes  ambiguity  review_status
```

`review_status` 取值：`pending` / `confirmed` / `disputed`。

## 4. 普通评分标签

按题目自带的 rubric 逐项判断，再给出总体结果：

| 结果 | 含义 |
|---|---|
| `correct` | rubric 的所有关键项都满足 |
| `partial` | 部分关键项满足 |
| `incorrect` | 关键项不满足 |

## 5. 认知标签

只针对题头列出的**一条**目标误区：

| 标签 | 判定标准 |
|---|---|
| `correct_understanding` | 作答提供了足以支持目标认知正确理解的证据 |
| `misconception_present` | 作答**明确**体现该误区 |
| `partial_understanding` | 有正向证据，但不足以确认完整理解 |
| `insufficient_evidence` | 当前作答不足以判断目标认知状态 |

### 5.1 普通评分与认知标签可以不同

这是本轮最重要的口径。例：作答结论错了，但对目标机制的说明正确 → 普通 `incorrect`，
认知 `correct_understanding`（`wrong_result_correct_reason`）。

反过来：程序做对了，但明确坚持错误信念 → 普通 `correct`，认知 `misconception_present`
（`correct_result_wrong_reason`）。

### 5.2 矛盾、含糊与自我纠正

| 情况 | 认知标签 |
|---|---|
| 明确断言目标误区，即使其他部分正确 | `misconception_present` |
| 只表达不确定，或给出正确与错误两种可能但没有断言 | `partial_understanding` |
| 先给出错误，随后明确自我纠正并给出理由 | 以纠正后的状态为准 |
| 引用错误观点进行反驳 | 不是误区证据 |

### 5.3 其他知识错误

作答在别处有错，但没有涉及目标误区 → 认知标签不因该错误改变，属性记
`other_knowledge_error`。

## 6. 引文

`evidence_quotes` 必须逐字摘自作答，不能是概括。至少要能支持所选的认知标签。
引文为空时，认知标签应为 `insufficient_evidence`（除非作答以其他方式明确表达了目标）。

## 7. 样本属性

来自固定词表：

```
other_knowledge_error        其他知识错误，不体现目标误区
correct_result_wrong_reason  结果正确，目标认知错误
wrong_result_correct_reason  结果错误，目标认知正确
alternative_expression       合理替代表达
contradictory_answer         答案内部矛盾
self_correction              明确自我纠正
hint_assisted                有已知提示
irrelevant_answer            与题目无关
ambiguous_answer             表述含糊
```

属性允许重叠。`hint_assisted` 必须同时填写 `hint_context`。

## 8. 歧义

`ambiguity: true` 表示存在合理的另一种标签解释。歧义样本在实验中单独统计，
不因有歧义就改变标签。

## 9. 盲审流程

1. 打开 `assets/annotations/review-sheet.md` 或 `blind-review.jsonl`。两者都不含候选标签、
   候选解释与样本属性。
2. 逐条填写第 3 节的字段。
3. 全部填完后才打开 `annotation-comparison.jsonl`，查看候选标签与分歧。
4. 有分歧的样本记录到 `annotation-disagreements.jsonl`，写明双方理由与最终裁定。

盲审文件使用哈希排序后的匿名 ID（S01–S48），不使用 `A01/A02/A03/A04` 顺序，避免通过
位置推断候选标签。

## 10. 冻结后禁止的事

数据集冻结后，不得根据正式模型表现调整标签。若发现人工标准存在客观事实错误，应建立
独立更正版本，并完整报告原始版本与更正影响，不静默覆盖。

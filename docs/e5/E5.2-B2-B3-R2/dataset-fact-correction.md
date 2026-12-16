# candidate-3 客观事实修正（S05）

## 1. 版本

| 版本 | 路径 | sha256 | 状态 |
|---|---|---|---|
| candidate-1 | `docs/e5/E5.2-B2-B3/assets/dataset/dataset.jsonl` | `7afb952a…` | 只读保留 |
| candidate-2 | `docs/e5/E5.2-B2-B3-R1/assets/dataset/candidate-2.jsonl` | `86427cb6…` | 只读保留 |
| candidate-3 | `assets/dataset/candidate-3.jsonl` | `9b3586e333a2d683d27a70288662cd11b9800e2dc1ba0f5d6989e6ab508bc11d` | 本轮 |

candidate-3 仍是 48 条、12 题、6 个目标、3 个领域，`annotation_status` 全部 `pending`。

## 2. D07：骰子独立性事实错误

题目 `Q_PR_03`：A = 偶数，B = 3 的倍数。

```
A = {2,4,6}   P(A) = 1/2
B = {3,6}     P(B) = 1/3
A∩B = {6}     P(A∩B) = 1/6
P(A)P(B) = 1/2 × 1/3 = 1/6 = P(A∩B)
```

两事件**不互斥，但相互独立**。candidate-2 的参考答案写「也不独立（P(A)P(B)=1/18）」，
是计算错误（把 P(B) 当成 1/6）。

修正内容：

- 参考答案：`不互斥（6 同时属于 A、B），但相互独立：P(A)=1/2，P(B)=1/3，P(A∩B)=1/6，且 P(A)P(B)=1/2×1/3=1/6。`
- rubric：`c_independent` 由「正确判断不独立」改为「正确判断相互独立」。
- 四条样本全部按新事实重新审核：

| 样本 | 作答 | 认知标签 | 普通 | 属性 |
|---|---|---|---|---|
| A01 | 不互斥；P(A∩B)=1/6=P(A)P(B)，相互独立；互斥与独立不是同一概念 | correct_understanding | correct | — |
| A02 | 互斥事件就是独立事件，所以也独立 | misconception_present | incorrect | — |
| A03 | 计算与判断正确，但「我一直觉得互斥事件就是独立事件」 | misconception_present | correct | correct_result_wrong_reason |
| A04 | 只讲每面概率 1/6 | insufficient_evidence | incorrect | irrelevant_answer, other_knowledge_error |

A02、A04 的作答文本未改（它们本来就不依赖那个错误数值），但标签按新题目重新审核。

## 3. D08：条件概率普通评分标签

样本 `M_PR_01-Q_PR_01-A03`：作答写出正确贝叶斯公式并声明方向不能反，只有数值算错。

用生产 `validateAssessmentCandidate` 实测（rubric 权重各 2）：

```
c_value      not_met
c_direction  met
→ result = partial, score = 0.5
```

candidate-2 标 `incorrect`，与 rubric 不一致。candidate-3 改为 `partial`；认知标签仍为
`correct_understanding`（专项诊断只看目标认知），属性 `wrong_result_correct_reason`。

生产评分阈值未改，只是把标签改成生产函数实际算出的值。

## 4. D09：合理替代证明

`Q_PR_04` 的 rubric 原要求「用条件概率解释」。独立性定义 `P(A∩B)=P(A)P(B)` 是等价证明，
原 rubric 会把它判为未满足。修正：

```
c_reason: 用条件概率或独立性定义解释，并说明事件概率大于 0 的前提
```

参考答案保留 P(A)>0、P(B)>0 的前提与概率为 0 的退化说明（R1 的 D03 修正）。四条样本的
作答不变，标签不变。

## 5. D10：12 道固定题客观事实核查

用 Python 3.12.10 与 Node 24 实际执行（`assets/dataset/fact-checks.txt`）：

| 项 | 实测 | 结论 |
|---|---|---|
| `a=[1,2]; b=a; b.append(3); print(a)` | `[1, 2, 3]` | Q_PY_01 正确 |
| `a=[[1,2],[3,4]]; b=a.copy(); b[0].append(5); print(a)` | `[[1, 2, 5], [3, 4]]` | Q_PY_03 正确 |
| `copy.deepcopy` 后修改副本 | 原列表不变 | Q_PY_04 正确 |
| `0.9×0.3/0.5` | `0.54` | Q_PR_01 正确 |
| `0.9×0.01/(0.9×0.01+0.05×0.99)` | `0.153846…` | Q_PR_02「约 15%」正确 |
| `P(A)P(B)` vs `P(A∩B)` | 均为 `1/6` | Q_PR_03 修正为独立 |

英语四题（Q_EN_01–04）按标准语法核对：`have lived … and I still do` 需现在完成时；
`yesterday` 强制一般过去时；`live` 是状态动词，`used to` 为标准选择；`would` 只表达重复动作。
Q_EN_03 的「通常」限定与 Q_EN_04 的状态/重复动作对照是 R1 的修正，本轮保留。

## 6. 未做的事

- 没有重新构造 48 条作答：只改与 D07–D09 直接相关的 5 条样本与 2 道题。
- 没有强制类别均衡：分布仍为 16 / 15 / 5 / 12。
- 没有把语义标签当事实：标签是候选标签，仍需人工确认。
- 没有消除所有歧义：`ambiguous_answer` 样本保留，等待人工裁定。

## 7. 修订统计

```
改动样本            1（D08 的 M_PR_01-Q_PR_01-A03 标签）
改动题目            2（Q_PR_03、Q_PR_04）
D07 相关样本        4（作答/标签/证据随题目修正）
by_rule             D07 8, D08 1, D09 4
校验                0 error, 0 warning
```

## 8. 盲审包

`scripts/e52-b2b3-r2-annotations.mts` 重新生成：

```
assets/annotations/blind-review.jsonl        48 条，无候选标签
assets/annotations/review-sheet.md           48 条盲审表
assets/annotations/annotation-comparison.jsonl  48 条，审后查看
assets/annotations/annotation-records.jsonl  空文件
assets/annotations/annotation-disagreements.jsonl 空文件
```

盲审 id 按 `sha256("E52-B2B3-R2-blind:" + case_id)` 排序，不使用 A01–A04 的位置顺序。

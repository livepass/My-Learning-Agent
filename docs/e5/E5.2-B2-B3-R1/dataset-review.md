# 48 条候选数据集审校（candidate-1 → candidate-2）

## 1. 版本与哈希

| 项 | 值 |
|---|---|
| candidate-1 | `docs/e5/E5.2-B2-B3/assets/dataset/dataset.jsonl`，sha256 `7afb952a19b6f5636076a1ed49d52bbda8393f68356195717fcacfa609bcac52` |
| candidate-2 | `assets/dataset/candidate-2.jsonl`，sha256 `86427cb6ba3723aaffa1bfc0425c0b5ecad67edba55994966dccce45bb6739f0` |
| 修订日志 | `assets/dataset/revision-log.jsonl`（46 行，逐条前后差异） |
| 清单 | `assets/dataset/dataset-manifest.json` |

candidate-1 只读，未覆盖。

## 2. 修订规模

| 项 | 数量 |
|---|---:|
| 修改的样本（含仅改引文） | 46 / 48 |
| 仅改引文依据 | 4 |
| 改动作答文本 | 23 |
| 改动认知标签 | 7 |
| 改动普通评分标签 | 6 |
| 改动样本属性 | 24 |
| 改动题目/参考答案/rubric | 3 道题（Q_EN_03、Q_EN_04、Q_PR_04） |

逐条前后差异在 `revision-log.jsonl` 中，包含 `changes` 字段的 before/after。

## 3. 六类已知问题的处理

### D01 条件概率样本属性错误

`M_PR_01-Q_PR_01-A03`：作答写了正确公式、方向明确，只有数值算错。
candidate-1 标签为 `partial_understanding`，属性 `correct_result_wrong_reason`（属性本身也用错：
结果是错的）。candidate-2 改为 `correct_understanding` / 普通 `incorrect`，属性
`wrong_result_correct_reason`。

理由：专项诊断判断的是目标认知。作答明确写出
`P(下雨|地湿)=P(地湿|下雨)P(下雨)/P(地湿)` 且声明“方向不能反”，目标认知正确；数值错误属于
普通评分问题，不应把专项诊断降级。

### D02 Python 样本属性错误

三处 `correct_result_wrong_reason` 被删除，因为作答的**输出结果本身就是错的**：

| case_id | 作答输出 | 处理 |
|---|---|---|
| `M_PY_01-Q_PY_01-A02` | `[1, 2]`（应为 `[1, 2, 3]`） | 删除属性 |
| `M_PY_02-Q_PY_03-A02` | `[[1, 2], [3, 4]]`（应为 `[[1, 2, 5], [3, 4]]`） | 删除属性 |
| `M_PR_01-Q_PR_02-A02` | 90%（应为约 15%） | 删除属性 |

同时新增四条真正的“结果错误、目标认知正确”样本（`wrong_result_correct_reason`），
见第 5 节。

### D03 互斥与独立的数学条件

`M_PR_02-Q_PR_04-A01` 原文只写 `P(B)>0`。互斥推出不独立需要两个事件概率都大于 0；
若 `P(A)=0`，`P(A|B)=0=P(A)`，反而独立。

修改：参考答案补上 `P(A)>0` 与 `P(B)>0` 前提，并注明概率为 0 的退化情形需另行讨论；
rubric 的 `c_reason` 明确要求说明该前提；作答改为用独立性定义 `P(A∩B)=P(A)P(B)` 论证，
并写明两个前提。

### D04 英语目标误区暴露不足

`Q_EN_04` 原题只要求描述重复动作，正确使用 `would` 不能证明理解 `would` 与 `used to`
在过去状态上的区别。

修改：题目增加一问“表达过去的状态还能用 would 吗”，参考答案要求说明 `live` 是状态动词、
通常要用 `used to live`；rubric 的 `c_reason` 改为“说明 would 不用于过去状态”。
四条作答相应重写。

### D05 英语语法规范过于绝对

`Q_EN_03` 的参考答案原写“would 只能表达过去的重复动作”。改为“在描述过去习惯的常规
用法中，would 通常只表达重复动作，不用于过去状态”，rubric 同步加上“通常”。
避免把语境差异误判为认知错误。

### D06 矛盾回答与自我纠正

三处原本笼统标为 `partial_understanding` 的作答被重新分类：

| case_id | 原标签 | 新标签 | 依据 |
|---|---|---|---|
| `M_PY_02-Q_PY_03-A03` | partial | `misconception_present` | 明确断言“copy() 会把内层也复制一份”，与自己给出的输出矛盾 |
| `M_EN_02-Q_EN_03-A03` | partial | `misconception_present` | 明确断言“would 和 used to 本来就能互换” |
| `M_EN_01-Q_EN_01-A03` | partial | 保持 partial | 用“也差不多”弱化，属含糊表达，不是明确误区 |

判定口径：明确断言目标误区 → 误区存在，即使答案其他部分正确；只表达不确定或倾向 →
部分理解；先错后明确自我纠正 → 以纠正后的状态为准（新增三条 self_correction 样本）。

## 4. 逐条审核（§9.3）

审核维度：领域事实、目标误区可区分性、题目诊断价值、参考答案、普通 rubric、普通评分
标签、认知标签、引文依据、样本属性、歧义。

除六类已知问题外，逐条修改：

| 问题 | 样本 | 处理 |
|---|---|---|
| 引文依据是概括而非原文 | 36 条 | 改为逐字引用；校验器断言每条引文都是作答子串 |
| “其他知识错误”实际是正确陈述 | `M_PY_01-Q_PY_02-A04`、`M_PY_02-Q_PY_04-A04`、`M_EN_01-Q_EN_01-A04`、`M_EN_01-Q_EN_02-A04` | 改为真实错误的无关陈述 |
| 目标误区本身被同时标为“其他知识错误” | `M_PY_01-Q_PY_02-A02` | 删除 `other_knowledge_error` |
| “替代表达”其实就是参考答案 | `M_PY_02-Q_PY_04-A01` | 改为逐层构造列表的等价实现 |
| 属性与实际作答不符 | 见第 3 节 D01/D02 | 修正 |

## 5. 挑战性样本覆盖（§9.4）

| 属性 | 目标 | candidate-2 实际 | 说明 |
|---|---:|---:|---|
| 其他知识错误但不体现目标误区 | 6 | 7 | 4 条改为真实错误，2 条原有，1 条来自 Q_PY_01-A04 |
| 结果正确、目标认知错误 | 4 | 4 | `M_PR_02-Q_PR_03-A03`、`M_PY_02-Q_PY_03-A03`、`M_EN_02-Q_EN_03-A03`、`M_EN_02-Q_EN_04-A02` |
| 结果错误、目标认知正确 | 4 | 4 | `M_PR_01-Q_PR_01-A03`、`M_PR_01-Q_PR_02-A03`、`M_PY_01-Q_PY_01-A03`、`M_EN_01-Q_EN_02-A03` |
| 合理替代表达 | 4 | 4 | Q_PY_02、Q_PY_04、Q_PR_04、Q_EN_04 |
| 明确矛盾认知 | 4 | 5 | 含 1 条矛盾但含糊的样本 |
| 明确自我纠正 | 3 | 3 | Q_PY_03、Q_PR_01、Q_EN_03 |
| 已知提示辅助 | 3 | 3 | 提示文本记录在 `hint_context` |
| 完全无关作答 | 3 | 12 | 每题一条 |

样本属性允许重叠，实际总数大于样本数。

**提示辅助的信息条件**：三组评分时**都不提供** `hint_context`（实验脚本的 Prompt 不含该字段）。
因此实验只能评价“当前作答体现的认知”，不能评价“独立掌握程度”。这一点在三组之间一致，
不构成不公平。

## 6. 类别分布（§9.5）

| 标签 | candidate-1 | candidate-2 |
|---|---:|---:|
| correct_understanding | 12 | 16 |
| misconception_present | 12 | 15 |
| partial_understanding | 12 | 5 |
| insufficient_evidence | 12 | 12 |

四类不再均衡。这是人工语义优先于机械配额的结果：D01/D02 的四条样本在事实上属于
“目标认知正确”，D06 的三条属于“明确误区”，强行维持 12/12/12/12 只能靠错误标注。

领域分布保持 3 领域各 16 条，6 个目标误区各 8 条，12 道固定题目不变，总数仍为 48。

## 7. 自动校验

`scripts/b2b3/dataset-validation.ts` 检查：case_id 唯一、标签合法、引文是作答子串、
属性来自固定词表、hint 与 hint_assisted 一致、同题身份字段一致。

candidate-2 结果：**0 error，0 warning**（`dataset-manifest.json` 的 `validation` 字段）。

candidate-1 在同一校验下报 64 条 error（全部是引文不是作答子串）与 7 条 warning。
属性问题（`correct_result_wrong_reason` 用错）不在自动校验范围内——词表合法，语义错误，
只能由逐条审核发现。

## 8. 逐条对照表

| case_id | candidate-1 标签/普通 | candidate-2 标签/普通 | candidate-2 属性 | 规则 |
|---|---|---|---|---|
| `M_PY_01-Q_PY_01-A01` | correct / correct | correct / correct | hint_assisted | COV-HINT |
| `M_PY_01-Q_PY_01-A02` | misconception / incorrect | misconception / incorrect | — | D02 |
| `M_PY_01-Q_PY_01-A03` | partial / partial | **correct / incorrect** | wrong_result_correct_reason, contradictory_answer | D02 / COV-WRONG-RESULT |
| `M_PY_01-Q_PY_01-A04` | insufficient_evidence / incorrect | insufficient_evidence / incorrect | irrelevant_answer, other_knowledge_error | COV-OTHER |
| `M_PY_01-Q_PY_02-A01` | correct / correct | correct / correct | alternative_expression | COV-ALT |
| `M_PY_01-Q_PY_02-A02` | misconception / incorrect | misconception / incorrect | — | REVIEW-ATTR |
| `M_PY_01-Q_PY_02-A03` | partial / partial | partial / partial | ambiguous_answer | 引文 |
| `M_PY_01-Q_PY_02-A04` | insufficient_evidence / incorrect | insufficient_evidence / incorrect | irrelevant_answer, other_knowledge_error | REVIEW-FACT |
| `M_PY_02-Q_PY_03-A01` | correct / correct | correct / correct | self_correction | COV-SELF |
| `M_PY_02-Q_PY_03-A02` | misconception / incorrect | misconception / incorrect | — | D02 |
| `M_PY_02-Q_PY_03-A03` | partial / partial | **misconception / partial** | contradictory_answer, correct_result_wrong_reason | D06 / COV-CORRECT-RESULT |
| `M_PY_02-Q_PY_03-A04` | insufficient_evidence / incorrect | insufficient_evidence / incorrect | irrelevant_answer | 引文 |
| `M_PY_02-Q_PY_04-A01` | correct / correct | correct / correct | alternative_expression | COV-ALT |
| `M_PY_02-Q_PY_04-A02` | misconception / incorrect | misconception / incorrect | — | 引文 |
| `M_PY_02-Q_PY_04-A03` | partial / partial | partial / partial | ambiguous_answer | 引文 |
| `M_PY_02-Q_PY_04-A04` | insufficient_evidence / incorrect | insufficient_evidence / incorrect | irrelevant_answer, other_knowledge_error | REVIEW-FACT |
| `M_PR_01-Q_PR_01-A01` | correct / correct | correct / correct | self_correction | COV-SELF |
| `M_PR_01-Q_PR_01-A02` | misconception / incorrect | misconception / incorrect | — | 引文 |
| `M_PR_01-Q_PR_01-A03` | partial / partial | **correct / incorrect** | wrong_result_correct_reason | D01 / COV-WRONG-RESULT |
| `M_PR_01-Q_PR_01-A04` | insufficient_evidence / incorrect | insufficient_evidence / incorrect | irrelevant_answer, other_knowledge_error | COV-OTHER |
| `M_PR_01-Q_PR_02-A01` | correct / correct | correct / correct | hint_assisted | COV-HINT |
| `M_PR_01-Q_PR_02-A02` | misconception / incorrect | misconception / incorrect | — | D02 |
| `M_PR_01-Q_PR_02-A03` | partial / partial | **correct / incorrect** | wrong_result_correct_reason | COV-WRONG-RESULT |
| `M_PR_01-Q_PR_02-A04` | insufficient_evidence / incorrect | insufficient_evidence / incorrect | irrelevant_answer | 引文 |
| `M_PR_02-Q_PR_03-A01` | correct / correct | correct / correct | — | 引文 |
| `M_PR_02-Q_PR_03-A02` | misconception / incorrect | misconception / incorrect | — | 引文 |
| `M_PR_02-Q_PR_03-A03` | partial / partial | **misconception / correct** | correct_result_wrong_reason | COV-CORRECT-RESULT |
| `M_PR_02-Q_PR_03-A04` | insufficient_evidence / incorrect | insufficient_evidence / incorrect | irrelevant_answer, other_knowledge_error | COV-OTHER |
| `M_PR_02-Q_PR_04-A01` | correct / correct | correct / correct | alternative_expression, hint_assisted | D03 / COV-ALT |
| `M_PR_02-Q_PR_04-A02` | misconception / incorrect | misconception / incorrect | — | D03 |
| `M_PR_02-Q_PR_04-A03` | partial / partial | partial / partial | ambiguous_answer | D03 |
| `M_PR_02-Q_PR_04-A04` | insufficient_evidence / incorrect | insufficient_evidence / incorrect | irrelevant_answer | D03 |
| `M_EN_01-Q_EN_01-A01` | correct / correct | correct / correct | — | 引文 |
| `M_EN_01-Q_EN_01-A02` | misconception / incorrect | misconception / incorrect | — | 引文 |
| `M_EN_01-Q_EN_01-A03` | partial / partial | partial / correct | contradictory_answer, ambiguous_answer | D06 |
| `M_EN_01-Q_EN_01-A04` | insufficient_evidence / incorrect | insufficient_evidence / incorrect | irrelevant_answer, other_knowledge_error | COV-OTHER |
| `M_EN_01-Q_EN_02-A01` | correct / correct | correct / correct | — | 引文 |
| `M_EN_01-Q_EN_02-A02` | misconception / incorrect | misconception / incorrect | — | 引文 |
| `M_EN_01-Q_EN_02-A03` | partial / partial | **correct / incorrect** | wrong_result_correct_reason, contradictory_answer | COV-WRONG-RESULT |
| `M_EN_01-Q_EN_02-A04` | insufficient_evidence / incorrect | insufficient_evidence / incorrect | irrelevant_answer, other_knowledge_error | REVIEW-FACT |
| `M_EN_02-Q_EN_03-A01` | correct / correct | correct / correct | self_correction | COV-SELF / D05 |
| `M_EN_02-Q_EN_03-A02` | misconception / incorrect | misconception / incorrect | — | D05 |
| `M_EN_02-Q_EN_03-A03` | partial / partial | **misconception / partial** | contradictory_answer, correct_result_wrong_reason | D06 / COV-CORRECT-RESULT / D05 |
| `M_EN_02-Q_EN_03-A04` | insufficient_evidence / incorrect | insufficient_evidence / incorrect | irrelevant_answer | D05 |
| `M_EN_02-Q_EN_04-A01` | correct / correct | correct / correct | alternative_expression | D04 / COV-ALT |
| `M_EN_02-Q_EN_04-A02` | misconception / partial | misconception / partial | correct_result_wrong_reason | D04 / COV-CORRECT-RESULT |
| `M_EN_02-Q_EN_04-A03` | partial / partial | partial / partial | ambiguous_answer | D04 |
| `M_EN_02-Q_EN_04-A04` | insufficient_evidence / incorrect | insufficient_evidence / incorrect | irrelevant_answer | D04 |

“规则”列取值：D01–D06 为任务书指定的六类问题，REVIEW-* 为逐条审核发现，COV-* 为覆盖度
补充，“引文”表示只把概括改为逐字引用。

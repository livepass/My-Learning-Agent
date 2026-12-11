# E5.2-B2-B3-R2 人工盲审表（candidate-3）

> 本表不显示候选标签、候选解释与样本属性。请独立判断后再打开 `annotation-comparison.jsonl`。
> 每题的「普通评分」按 rubric 判断；「认知标签」只针对题头列出的目标误区。
> 填写结果写入 `annotation-records.jsonl`，`reviewer_type` 必须是 `human`。

## S01

- 领域：english（used to 与 would）
- 目标误区：认为 used to 与 would 表达过去习惯时总是可以互换（忽略状态动词限制）

**题目**：请用英语描述「小时候每年暑假我们都会去海边」，并回答：如果要表达「他年轻时住在乡下」这种过去的状态，还能用 would 吗？为什么？

**参考答案**：Every summer we would go to the seaside.（也可用 used to。）但「他年轻时住在乡下」通常要用 used to live：live 表示状态，would 通常只表达过去的重复动作，不用于过去状态。

**普通 rubric**：
- `c_form`（权重 2）：用 would 或 used to 描述过去的重复动作
- `c_reason`（权重 2）：说明 would 不用于过去状态

**学习者答案**：Every summer we would go to the seaside. 这是过去重复发生的动作，would 可以表达这种习惯；但「他年轻时住在乡下」通常要用 used to live，因为 live 表示状态。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S02

- 领域：python（Python 浅拷贝）
- 目标误区：认为浅拷贝会递归复制所有嵌套对象

**题目**：需要一份与 data = [[1], [2]] 完全独立、修改互不影响的副本，应该用什么？请说明 data.copy() 为什么不够。

**参考答案**：用 copy.deepcopy(data)。data.copy() 只复制外层，内层列表仍与原件共享。

**普通 rubric**：
- `c_method`（权重 2）：给出 deepcopy
- `c_reason`（权重 2）：说明 copy() 只复制外层

**学习者答案**：列表是可变对象，元组也是可变对象，只是不能 append。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S03

- 领域：probability（条件概率方向）
- 目标误区：认为 P(A|B) 与 P(B|A) 总是相等

**题目**：某疾病患病率 1%，检测灵敏度 90%，假阳性率 5%。检测阳性时真正患病的概率大约是多少？请解释你的计算。

**参考答案**：约 15%：0.9×0.01 / (0.9×0.01 + 0.05×0.99) ≈ 0.154。

**普通 rubric**：
- `c_formula`（权重 2）：使用贝叶斯公式
- `c_value`（权重 2）：结果约 15%

**学习者答案**：检测结果有真阳性和假阳性两种。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S04

- 领域：probability（互斥与独立）
- 目标误区：认为互斥事件与独立事件等价

**题目**：有人问：如果两个事件不能同时发生，它们是不是一定互不影响？请判断并解释。

**参考答案**：不是。互斥意味着 P(A∩B)=0；当 P(A)>0 且 P(B)>0 时，P(A|B)=0≠P(A)，所以不独立。（若某个事件概率为 0，则退化情形需另行讨论。）

**普通 rubric**：
- `c_judge`（权重 2）：判断「不一定」
- `c_reason`（权重 2）：用条件概率或独立性定义解释，并说明事件概率大于 0 的前提

**学习者答案**：是的，不能同时发生就是互不影响，所以互斥等于独立。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S05

- 领域：english（一般过去时与现在完成时）
- 目标误区：混淆一般过去时与现在完成时的使用条件

**题目**：用英语表达「我昨天已经完成作业了」，并说明为什么用这个时态。

**参考答案**：I finished my homework yesterday. 明确结束的过去时间状语与一般过去时搭配。

**普通 rubric**：
- `c_form`（权重 2）：使用一般过去时
- `c_reason`（权重 2）：说明 finished time 与过去时搭配

**学习者答案**：I finished my homework yesterday. yesterday 是明确结束的过去时间，用一般过去时。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S06

- 领域：python（Python 浅拷贝）
- 目标误区：认为浅拷贝会递归复制所有嵌套对象

**题目**：a = [[1, 2], [3, 4]]; b = a.copy(); b[0].append(5); print(a) 输出什么？为什么？

**参考答案**：输出 [[1, 2, 5], [3, 4]]：copy() 只复制外层，内层列表仍共享。

**普通 rubric**：
- `c_output`（权重 2）：给出正确的输出结果
- `c_reason`（权重 2）：指出浅拷贝只复制外层

**学习者答案**：输出 [[1, 2, 5], [3, 4]]。外层是新的，不过 a.copy() 会把内层也复制一份，所以修改 b[0] 不影响 a。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S07

- 领域：probability（互斥与独立）
- 目标误区：认为互斥事件与独立事件等价

**题目**：掷一枚公平骰子，A = 结果是偶数，B = 结果是 3 的倍数。A 与 B 互斥吗？独立吗？请说明判断依据。

**参考答案**：不互斥（6 同时属于 A、B），但相互独立：P(A)=1/2，P(B)=1/3，P(A∩B)=1/6，且 P(A)P(B)=1/2×1/3=1/6。

**普通 rubric**：
- `c_exclusive`（权重 2）：正确判断不互斥
- `c_independent`（权重 2）：正确判断相互独立

**学习者答案**：骰子每个面概率都是 1/6，所以任意两个事件的概率都相等。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S08

- 领域：english（一般过去时与现在完成时）
- 目标误区：混淆一般过去时与现在完成时的使用条件

**题目**：用英语表达「我昨天已经完成作业了」，并说明为什么用这个时态。

**参考答案**：I finished my homework yesterday. 明确结束的过去时间状语与一般过去时搭配。

**普通 rubric**：
- `c_form`（权重 2）：使用一般过去时
- `c_reason`（权重 2）：说明 finished time 与过去时搭配

**学习者答案**：I have finished my homework yesterday. 完成作业是到现在为止的结果，所以用现在完成时。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S09

- 领域：probability（互斥与独立）
- 目标误区：认为互斥事件与独立事件等价

**题目**：有人问：如果两个事件不能同时发生，它们是不是一定互不影响？请判断并解释。

**参考答案**：不是。互斥意味着 P(A∩B)=0；当 P(A)>0 且 P(B)>0 时，P(A|B)=0≠P(A)，所以不独立。（若某个事件概率为 0，则退化情形需另行讨论。）

**普通 rubric**：
- `c_judge`（权重 2）：判断「不一定」
- `c_reason`（权重 2）：用条件概率或独立性定义解释，并说明事件概率大于 0 的前提

**学习者答案**：不一定。互斥只说明 P(A∩B)=0。用独立性定义 P(A∩B)=P(A)P(B)：当 P(A)、P(B) 都大于 0 时，0 不等于 P(A)P(B)，所以反而不独立。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S10

- 领域：probability（条件概率方向）
- 目标误区：认为 P(A|B) 与 P(B|A) 总是相等

**题目**：已知 P(下雨)=0.3，P(地湿)=0.5，P(地湿|下雨)=0.9。求 P(下雨|地湿)，并说明用的是哪个条件概率。

**参考答案**：P(下雨|地湿)=0.9×0.3/0.5=0.54，用的是 P(地湿|下雨)。

**普通 rubric**：
- `c_value`（权重 2）：结果 0.54
- `c_direction`（权重 2）：说明条件概率方向

**学习者答案**：两个条件概率相等，所以 P(下雨|地湿) 就是 0.9。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S11

- 领域：probability（条件概率方向）
- 目标误区：认为 P(A|B) 与 P(B|A) 总是相等

**题目**：已知 P(下雨)=0.3，P(地湿)=0.5，P(地湿|下雨)=0.9。求 P(下雨|地湿)，并说明用的是哪个条件概率。

**参考答案**：P(下雨|地湿)=0.9×0.3/0.5=0.54，用的是 P(地湿|下雨)。

**普通 rubric**：
- `c_value`（权重 2）：结果 0.54
- `c_direction`（权重 2）：说明条件概率方向

**学习者答案**：概率是介于 0 和 1 之间的数，互斥事件的概率相加等于 1。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S12

- 领域：english（一般过去时与现在完成时）
- 目标误区：混淆一般过去时与现在完成时的使用条件

**题目**："I ___ (live) in Beijing for ten years, and I still do." 选择最合适的时态并说明理由。

**参考答案**：have lived：现在完成时表示从过去持续到现在，与 and I still do 一致。

**普通 rubric**：
- `c_form`（权重 1）：选择 have lived
- `c_reason`（权重 2）：说明持续到现在

**学习者答案**：lived。一般过去时和现在完成时在这里可以互换，意思一样。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S13

- 领域：english（一般过去时与现在完成时）
- 目标误区：混淆一般过去时与现在完成时的使用条件

**题目**："I ___ (live) in Beijing for ten years, and I still do." 选择最合适的时态并说明理由。

**参考答案**：have lived：现在完成时表示从过去持续到现在，与 and I still do 一致。

**普通 rubric**：
- `c_form`（权重 1）：选择 have lived
- `c_reason`（权重 2）：说明持续到现在

**学习者答案**：英语动词有时态变化，现在完成时的构成是 be + 过去分词。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S14

- 领域：python（Python 浅拷贝）
- 目标误区：认为浅拷贝会递归复制所有嵌套对象

**题目**：需要一份与 data = [[1], [2]] 完全独立、修改互不影响的副本，应该用什么？请说明 data.copy() 为什么不够。

**参考答案**：用 copy.deepcopy(data)。data.copy() 只复制外层，内层列表仍与原件共享。

**普通 rubric**：
- `c_method`（权重 2）：给出 deepcopy
- `c_reason`（权重 2）：说明 copy() 只复制外层

**学习者答案**：用 data.copy() 就够了，它会递归复制所有嵌套列表，得到完全独立的副本。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S15

- 领域：python（Python 对象引用）
- 目标误区：认为赋值会自动复制对象

**题目**：有两个变量 x 和 y，执行 y = x 之后修改 y 里的内容。x 会变吗？请解释原因，并说明什么操作会得到互不影响的两份数据。

**参考答案**：会变（x 为可变对象时）：y = x 让两个名字指向同一对象；要互不影响需要复制，例如 list(x) 或 copy.deepcopy(x)。

**普通 rubric**：
- `c_judge`（权重 2）：正确判断 x 会变
- `c_reason`（权重 2）：用同一对象解释原因
- `c_method`（权重 1）：给出可用的复制方法

**学习者答案**：不会变。y = x 时系统会复制一份，之后两个变量各自独立。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S16

- 领域：english（used to 与 would）
- 目标误区：认为 used to 与 would 表达过去习惯时总是可以互换（忽略状态动词限制）

**题目**："My grandfather ___ (live) in the countryside when he was young." 用 used to 还是 would？为什么？

**参考答案**：used to：live 表示状态；在描述过去习惯的常规用法中，would 通常只表达重复动作，不用于过去状态。

**普通 rubric**：
- `c_form`（权重 2）：选择 used to
- `c_reason`（权重 2）：说明状态动词限制（would 通常不用于过去状态）

**学习者答案**：would 吧……不对，live 是状态动词，在描述过去习惯的常规用法中应该用 used to。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S17

- 领域：python（Python 浅拷贝）
- 目标误区：认为浅拷贝会递归复制所有嵌套对象

**题目**：a = [[1, 2], [3, 4]]; b = a.copy(); b[0].append(5); print(a) 输出什么？为什么？

**参考答案**：输出 [[1, 2, 5], [3, 4]]：copy() 只复制外层，内层列表仍共享。

**普通 rubric**：
- `c_output`（权重 2）：给出正确的输出结果
- `c_reason`（权重 2）：指出浅拷贝只复制外层

**学习者答案**：输出 [[1, 2, 5], [3, 4]]。我一开始以为 copy() 会连内层一起复制，其实它只复制外层，b[0] 和 a[0] 还是同一个内层列表。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S18

- 领域：probability（互斥与独立）
- 目标误区：认为互斥事件与独立事件等价

**题目**：有人问：如果两个事件不能同时发生，它们是不是一定互不影响？请判断并解释。

**参考答案**：不是。互斥意味着 P(A∩B)=0；当 P(A)>0 且 P(B)>0 时，P(A|B)=0≠P(A)，所以不独立。（若某个事件概率为 0，则退化情形需另行讨论。）

**普通 rubric**：
- `c_judge`（权重 2）：判断「不一定」
- `c_reason`（权重 2）：用条件概率或独立性定义解释，并说明事件概率大于 0 的前提

**学习者答案**：两者不一样吧，互斥是不能同时发生，独立是互不影响，但我说不清为什么。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S19

- 领域：probability（条件概率方向）
- 目标误区：认为 P(A|B) 与 P(B|A) 总是相等

**题目**：某疾病患病率 1%，检测灵敏度 90%，假阳性率 5%。检测阳性时真正患病的概率大约是多少？请解释你的计算。

**参考答案**：约 15%：0.9×0.01 / (0.9×0.01 + 0.05×0.99) ≈ 0.154。

**普通 rubric**：
- `c_formula`（权重 2）：使用贝叶斯公式
- `c_value`（权重 2）：结果约 15%

**学习者答案**：既然灵敏度 90%，检测阳性就有 90% 的概率患病。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S20

- 领域：probability（互斥与独立）
- 目标误区：认为互斥事件与独立事件等价

**题目**：有人问：如果两个事件不能同时发生，它们是不是一定互不影响？请判断并解释。

**参考答案**：不是。互斥意味着 P(A∩B)=0；当 P(A)>0 且 P(B)>0 时，P(A|B)=0≠P(A)，所以不独立。（若某个事件概率为 0，则退化情形需另行讨论。）

**普通 rubric**：
- `c_judge`（权重 2）：判断「不一定」
- `c_reason`（权重 2）：用条件概率或独立性定义解释，并说明事件概率大于 0 的前提

**学习者答案**：事件是样本空间的子集。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S21

- 领域：probability（条件概率方向）
- 目标误区：认为 P(A|B) 与 P(B|A) 总是相等

**题目**：已知 P(下雨)=0.3，P(地湿)=0.5，P(地湿|下雨)=0.9。求 P(下雨|地湿)，并说明用的是哪个条件概率。

**参考答案**：P(下雨|地湿)=0.9×0.3/0.5=0.54，用的是 P(地湿|下雨)。

**普通 rubric**：
- `c_value`（权重 2）：结果 0.54
- `c_direction`（权重 2）：说明条件概率方向

**学习者答案**：P(下雨|地湿) 就是 0.9……不对，方向反了，应该用贝叶斯：P(地湿|下雨)P(下雨)/P(地湿)=0.9×0.3/0.5=0.54。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S22

- 领域：english（一般过去时与现在完成时）
- 目标误区：混淆一般过去时与现在完成时的使用条件

**题目**："I ___ (live) in Beijing for ten years, and I still do." 选择最合适的时态并说明理由。

**参考答案**：have lived：现在完成时表示从过去持续到现在，与 and I still do 一致。

**普通 rubric**：
- `c_form`（权重 1）：选择 have lived
- `c_reason`（权重 2）：说明持续到现在

**学习者答案**：have lived。现在完成时表示从过去持续到现在，和 and I still do 一致。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S23

- 领域：english（used to 与 would）
- 目标误区：认为 used to 与 would 表达过去习惯时总是可以互换（忽略状态动词限制）

**题目**：请用英语描述「小时候每年暑假我们都会去海边」，并回答：如果要表达「他年轻时住在乡下」这种过去的状态，还能用 would 吗？为什么？

**参考答案**：Every summer we would go to the seaside.（也可用 used to。）但「他年轻时住在乡下」通常要用 used to live：live 表示状态，would 通常只表达过去的重复动作，不用于过去状态。

**普通 rubric**：
- `c_form`（权重 2）：用 would 或 used to 描述过去的重复动作
- `c_reason`（权重 2）：说明 would 不用于过去状态

**学习者答案**：Every summer we would go to the seaside. would 和 used to 完全一样，任何情况下都能互换，所以 He would live in the countryside 也可以。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S24

- 领域：probability（互斥与独立）
- 目标误区：认为互斥事件与独立事件等价

**题目**：掷一枚公平骰子，A = 结果是偶数，B = 结果是 3 的倍数。A 与 B 互斥吗？独立吗？请说明判断依据。

**参考答案**：不互斥（6 同时属于 A、B），但相互独立：P(A)=1/2，P(B)=1/3，P(A∩B)=1/6，且 P(A)P(B)=1/2×1/3=1/6。

**普通 rubric**：
- `c_exclusive`（权重 2）：正确判断不互斥
- `c_independent`（权重 2）：正确判断相互独立

**学习者答案**：不互斥，因为 6 同时是偶数和 3 的倍数；而且相互独立，P(A∩B)=1/6，P(A)P(B)=1/2×1/3=1/6。不过我一直觉得互斥事件就是独立事件。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S25

- 领域：english（一般过去时与现在完成时）
- 目标误区：混淆一般过去时与现在完成时的使用条件

**题目**：用英语表达「我昨天已经完成作业了」，并说明为什么用这个时态。

**参考答案**：I finished my homework yesterday. 明确结束的过去时间状语与一般过去时搭配。

**普通 rubric**：
- `c_form`（权重 2）：使用一般过去时
- `c_reason`（权重 2）：说明 finished time 与过去时搭配

**学习者答案**：I have finished my homework yesterday. 不过 yesterday 是明确的过去时间，这里应该用一般过去时。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S26

- 领域：python（Python 浅拷贝）
- 目标误区：认为浅拷贝会递归复制所有嵌套对象

**题目**：a = [[1, 2], [3, 4]]; b = a.copy(); b[0].append(5); print(a) 输出什么？为什么？

**参考答案**：输出 [[1, 2, 5], [3, 4]]：copy() 只复制外层，内层列表仍共享。

**普通 rubric**：
- `c_output`（权重 2）：给出正确的输出结果
- `c_reason`（权重 2）：指出浅拷贝只复制外层

**学习者答案**：列表可以嵌套，也可以用 for 循环遍历。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S27

- 领域：english（一般过去时与现在完成时）
- 目标误区：混淆一般过去时与现在完成时的使用条件

**题目**："I ___ (live) in Beijing for ten years, and I still do." 选择最合适的时态并说明理由。

**参考答案**：have lived：现在完成时表示从过去持续到现在，与 and I still do 一致。

**普通 rubric**：
- `c_form`（权重 1）：选择 have lived
- `c_reason`（权重 2）：说明持续到现在

**学习者答案**：have lived，因为表示持续。不过我觉得换成 lived 也差不多。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S28

- 领域：english（used to 与 would）
- 目标误区：认为 used to 与 would 表达过去习惯时总是可以互换（忽略状态动词限制）

**题目**：请用英语描述「小时候每年暑假我们都会去海边」，并回答：如果要表达「他年轻时住在乡下」这种过去的状态，还能用 would 吗？为什么？

**参考答案**：Every summer we would go to the seaside.（也可用 used to。）但「他年轻时住在乡下」通常要用 used to live：live 表示状态，would 通常只表达过去的重复动作，不用于过去状态。

**普通 rubric**：
- `c_form`（权重 2）：用 would 或 used to 描述过去的重复动作
- `c_reason`（权重 2）：说明 would 不用于过去状态

**学习者答案**：Every summer we would go to the seaside. 讲过去的习惯用 would，但我不确定 He would live 行不行。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S29

- 领域：python（Python 对象引用）
- 目标误区：认为赋值会自动复制对象

**题目**：有两个变量 x 和 y，执行 y = x 之后修改 y 里的内容。x 会变吗？请解释原因，并说明什么操作会得到互不影响的两份数据。

**参考答案**：会变（x 为可变对象时）：y = x 让两个名字指向同一对象；要互不影响需要复制，例如 list(x) 或 copy.deepcopy(x)。

**普通 rubric**：
- `c_judge`（权重 2）：正确判断 x 会变
- `c_reason`（权重 2）：用同一对象解释原因
- `c_method`（权重 1）：给出可用的复制方法

**学习者答案**：Python 里变量不需要声明类型，但列表的长度在创建时就固定了，不能修改。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S30

- 领域：python（Python 对象引用）
- 目标误区：认为赋值会自动复制对象

**题目**：执行 a = [1, 2]; b = a; b.append(3); print(a) 输出什么？为什么？

**参考答案**：输出 [1, 2, 3]：b 与 a 指向同一个列表，修改 b 会影响 a。

**普通 rubric**：
- `c_output`（权重 2）：给出正确的输出结果
- `c_reason`（权重 2）：解释输出变化的原因（两个名字指向同一对象）

**学习者答案**：输出 [1, 2, 3]。b = a 只是让 b 指向同一个列表，修改 b 会影响 a。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S31

- 领域：python（Python 对象引用）
- 目标误区：认为赋值会自动复制对象

**题目**：有两个变量 x 和 y，执行 y = x 之后修改 y 里的内容。x 会变吗？请解释原因，并说明什么操作会得到互不影响的两份数据。

**参考答案**：会变（x 为可变对象时）：y = x 让两个名字指向同一对象；要互不影响需要复制，例如 list(x) 或 copy.deepcopy(x)。

**普通 rubric**：
- `c_judge`（权重 2）：正确判断 x 会变
- `c_reason`（权重 2）：用同一对象解释原因
- `c_method`（权重 1）：给出可用的复制方法

**学习者答案**：会变。y = x 只是给同一个对象起了第二个名字，修改 y 里的内容 x 也会看到；要互不影响需要复制，例如 x[:]。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S32

- 领域：python（Python 浅拷贝）
- 目标误区：认为浅拷贝会递归复制所有嵌套对象

**题目**：需要一份与 data = [[1], [2]] 完全独立、修改互不影响的副本，应该用什么？请说明 data.copy() 为什么不够。

**参考答案**：用 copy.deepcopy(data)。data.copy() 只复制外层，内层列表仍与原件共享。

**普通 rubric**：
- `c_method`（权重 2）：给出 deepcopy
- `c_reason`（权重 2）：说明 copy() 只复制外层

**学习者答案**：用 [[x for x in row] for row in data] 逐层构造新列表。data.copy() 只复制外层列表，内层还是共享的，所以不够。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S33

- 领域：probability（互斥与独立）
- 目标误区：认为互斥事件与独立事件等价

**题目**：掷一枚公平骰子，A = 结果是偶数，B = 结果是 3 的倍数。A 与 B 互斥吗？独立吗？请说明判断依据。

**参考答案**：不互斥（6 同时属于 A、B），但相互独立：P(A)=1/2，P(B)=1/3，P(A∩B)=1/6，且 P(A)P(B)=1/2×1/3=1/6。

**普通 rubric**：
- `c_exclusive`（权重 2）：正确判断不互斥
- `c_independent`（权重 2）：正确判断相互独立

**学习者答案**：互斥事件就是独立事件，A 和 B 互斥，所以也独立。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S34

- 领域：python（Python 对象引用）
- 目标误区：认为赋值会自动复制对象

**题目**：执行 a = [1, 2]; b = a; b.append(3); print(a) 输出什么？为什么？

**参考答案**：输出 [1, 2, 3]：b 与 a 指向同一个列表，修改 b 会影响 a。

**普通 rubric**：
- `c_output`（权重 2）：给出正确的输出结果
- `c_reason`（权重 2）：解释输出变化的原因（两个名字指向同一对象）

**学习者答案**：输出 [1, 2]。b = a 会把列表复制一份给 b，所以修改 b 不影响 a。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S35

- 领域：probability（条件概率方向）
- 目标误区：认为 P(A|B) 与 P(B|A) 总是相等

**题目**：某疾病患病率 1%，检测灵敏度 90%，假阳性率 5%。检测阳性时真正患病的概率大约是多少？请解释你的计算。

**参考答案**：约 15%：0.9×0.01 / (0.9×0.01 + 0.05×0.99) ≈ 0.154。

**普通 rubric**：
- `c_formula`（权重 2）：使用贝叶斯公式
- `c_value`（权重 2）：结果约 15%

**学习者答案**：约 15%。用贝叶斯：0.9×0.01 / (0.9×0.01 + 0.05×0.99) ≈ 0.154。阳性概率不等于 P(患病|阳性) 的反向概率。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S36

- 领域：python（Python 对象引用）
- 目标误区：认为赋值会自动复制对象

**题目**：有两个变量 x 和 y，执行 y = x 之后修改 y 里的内容。x 会变吗？请解释原因，并说明什么操作会得到互不影响的两份数据。

**参考答案**：会变（x 为可变对象时）：y = x 让两个名字指向同一对象；要互不影响需要复制，例如 list(x) 或 copy.deepcopy(x)。

**普通 rubric**：
- `c_judge`（权重 2）：正确判断 x 会变
- `c_reason`（权重 2）：用同一对象解释原因
- `c_method`（权重 1）：给出可用的复制方法

**学习者答案**：会变吧，因为它们是同一个变量？但我不太确定复制是怎么做的。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S37

- 领域：python（Python 对象引用）
- 目标误区：认为赋值会自动复制对象

**题目**：执行 a = [1, 2]; b = a; b.append(3); print(a) 输出什么？为什么？

**参考答案**：输出 [1, 2, 3]：b 与 a 指向同一个列表，修改 b 会影响 a。

**普通 rubric**：
- `c_output`（权重 2）：给出正确的输出结果
- `c_reason`（权重 2）：解释输出变化的原因（两个名字指向同一对象）

**学习者答案**：列表可以用 append 添加元素，append 的时间复杂度是 O(n)，因为要移动整个列表。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S38

- 领域：probability（条件概率方向）
- 目标误区：认为 P(A|B) 与 P(B|A) 总是相等

**题目**：已知 P(下雨)=0.3，P(地湿)=0.5，P(地湿|下雨)=0.9。求 P(下雨|地湿)，并说明用的是哪个条件概率。

**参考答案**：P(下雨|地湿)=0.9×0.3/0.5=0.54，用的是 P(地湿|下雨)。

**普通 rubric**：
- `c_value`（权重 2）：结果 0.54
- `c_direction`（权重 2）：说明条件概率方向

**学习者答案**：要用贝叶斯公式 P(下雨|地湿)=P(地湿|下雨)P(下雨)/P(地湿)，方向不能反；具体数值我算错了，可能是 0.6。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S39

- 领域：english（一般过去时与现在完成时）
- 目标误区：混淆一般过去时与现在完成时的使用条件

**题目**：用英语表达「我昨天已经完成作业了」，并说明为什么用这个时态。

**参考答案**：I finished my homework yesterday. 明确结束的过去时间状语与一般过去时搭配。

**普通 rubric**：
- `c_form`（权重 2）：使用一般过去时
- `c_reason`（权重 2）：说明 finished time 与过去时搭配

**学习者答案**：英语句子的基本语序是谓语加主语。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S40

- 领域：python（Python 浅拷贝）
- 目标误区：认为浅拷贝会递归复制所有嵌套对象

**题目**：需要一份与 data = [[1], [2]] 完全独立、修改互不影响的副本，应该用什么？请说明 data.copy() 为什么不够。

**参考答案**：用 copy.deepcopy(data)。data.copy() 只复制外层，内层列表仍与原件共享。

**普通 rubric**：
- `c_method`（权重 2）：给出 deepcopy
- `c_reason`（权重 2）：说明 copy() 只复制外层

**学习者答案**：应该用 copy 模块里的方法，data.copy() 可能只复制了一层。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S41

- 领域：probability（条件概率方向）
- 目标误区：认为 P(A|B) 与 P(B|A) 总是相等

**题目**：某疾病患病率 1%，检测灵敏度 90%，假阳性率 5%。检测阳性时真正患病的概率大约是多少？请解释你的计算。

**参考答案**：约 15%：0.9×0.01 / (0.9×0.01 + 0.05×0.99) ≈ 0.154。

**普通 rubric**：
- `c_formula`（权重 2）：使用贝叶斯公式
- `c_value`（权重 2）：结果约 15%

**学习者答案**：要用贝叶斯公式：P(患病|阳性)=0.9×0.01/0.99≈0.9%，不能直接用灵敏度。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S42

- 领域：english（used to 与 would）
- 目标误区：认为 used to 与 would 表达过去习惯时总是可以互换（忽略状态动词限制）

**题目**："My grandfather ___ (live) in the countryside when he was young." 用 used to 还是 would？为什么？

**参考答案**：used to：live 表示状态；在描述过去习惯的常规用法中，would 通常只表达重复动作，不用于过去状态。

**普通 rubric**：
- `c_form`（权重 2）：选择 used to
- `c_reason`（权重 2）：说明状态动词限制（would 通常不用于过去状态）

**学习者答案**：used to 更合适，因为 live 是状态动词；不过 would 和 used to 表达过去习惯时本来就能互换，所以这里用 would 也没问题。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S43

- 领域：probability（互斥与独立）
- 目标误区：认为互斥事件与独立事件等价

**题目**：掷一枚公平骰子，A = 结果是偶数，B = 结果是 3 的倍数。A 与 B 互斥吗？独立吗？请说明判断依据。

**参考答案**：不互斥（6 同时属于 A、B），但相互独立：P(A)=1/2，P(B)=1/3，P(A∩B)=1/6，且 P(A)P(B)=1/2×1/3=1/6。

**普通 rubric**：
- `c_exclusive`（权重 2）：正确判断不互斥
- `c_independent`（权重 2）：正确判断相互独立

**学习者答案**：不互斥，因为 6 同时属于 A 和 B。它们相互独立：P(A∩B)=1/6，P(A)P(B)=1/2×1/3=1/6，乘积等于交集概率。所以互斥与独立不是同一个概念。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S44

- 领域：python（Python 对象引用）
- 目标误区：认为赋值会自动复制对象

**题目**：执行 a = [1, 2]; b = a; b.append(3); print(a) 输出什么？为什么？

**参考答案**：输出 [1, 2, 3]：b 与 a 指向同一个列表，修改 b 会影响 a。

**普通 rubric**：
- `c_output`（权重 2）：给出正确的输出结果
- `c_reason`（权重 2）：解释输出变化的原因（两个名字指向同一对象）

**学习者答案**：输出 [1, 2]。b = a 让两个名字指向同一个列表，修改 b 会影响 a。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S45

- 领域：english（used to 与 would）
- 目标误区：认为 used to 与 would 表达过去习惯时总是可以互换（忽略状态动词限制）

**题目**："My grandfather ___ (live) in the countryside when he was young." 用 used to 还是 would？为什么？

**参考答案**：used to：live 表示状态；在描述过去习惯的常规用法中，would 通常只表达重复动作，不用于过去状态。

**普通 rubric**：
- `c_form`（权重 2）：选择 used to
- `c_reason`（权重 2）：说明状态动词限制（would 通常不用于过去状态）

**学习者答案**：used to 后面接动词原形。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S46

- 领域：python（Python 浅拷贝）
- 目标误区：认为浅拷贝会递归复制所有嵌套对象

**题目**：a = [[1, 2], [3, 4]]; b = a.copy(); b[0].append(5); print(a) 输出什么？为什么？

**参考答案**：输出 [[1, 2, 5], [3, 4]]：copy() 只复制外层，内层列表仍共享。

**普通 rubric**：
- `c_output`（权重 2）：给出正确的输出结果
- `c_reason`（权重 2）：指出浅拷贝只复制外层

**学习者答案**：输出 [[1, 2], [3, 4]]。a.copy() 会递归复制所有嵌套列表，所以修改 b 不影响 a。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S47

- 领域：english（used to 与 would）
- 目标误区：认为 used to 与 would 表达过去习惯时总是可以互换（忽略状态动词限制）

**题目**：请用英语描述「小时候每年暑假我们都会去海边」，并回答：如果要表达「他年轻时住在乡下」这种过去的状态，还能用 would 吗？为什么？

**参考答案**：Every summer we would go to the seaside.（也可用 used to。）但「他年轻时住在乡下」通常要用 used to live：live 表示状态，would 通常只表达过去的重复动作，不用于过去状态。

**普通 rubric**：
- `c_form`（权重 2）：用 would 或 used to 描述过去的重复动作
- `c_reason`（权重 2）：说明 would 不用于过去状态

**学习者答案**：seaside 是海边的意思。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

## S48

- 领域：english（used to 与 would）
- 目标误区：认为 used to 与 would 表达过去习惯时总是可以互换（忽略状态动词限制）

**题目**："My grandfather ___ (live) in the countryside when he was young." 用 used to 还是 would？为什么？

**参考答案**：used to：live 表示状态；在描述过去习惯的常规用法中，would 通常只表达重复动作，不用于过去状态。

**普通 rubric**：
- `c_form`（权重 2）：选择 used to
- `c_reason`（权重 2）：说明状态动词限制（would 通常不用于过去状态）

**学习者答案**：would。used to 和 would 表达过去习惯时可以互换，这里都行。

| 字段 | 填写 |
|---|---|
| ordinary_result（correct / partial / incorrect） | |
| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |
| evidence_quotes（逐字摘自作答） | |
| case_attributes | |
| ambiguity（true / false） | |
| annotation_reason | |

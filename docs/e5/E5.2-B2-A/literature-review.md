# 成熟方法与相关研究审查（T05）

本文件覆盖规范 §8 要求的五个方向：Diagnostic Assessment、Evidence-Centered Design、Two-tier Diagnostic Tests、Misconception-oriented Assessment、Rubric-guided LLM Assessment。

## 0. 阅读范围与方法（先说清楚证据等级）

文献元数据取自 Crossref，摘要取自 OpenAlex，原始响应全部留在 `assets/literature/`（14 份 `10.*.json` + 14 份 `openalex-*.json`）。**本轮没有获取任何一篇的全文或 PDF**，因此：

- 凡标注**摘要**的条目，只对摘要明确写出的内容作确定陈述；摘要没写的机制细节一律不补。
- 凡标注**仅书目**的条目（Crossref 有记录、OpenAlex 无摘要），只陈述标题、作者、年份、发表来源能直接支持的结论，**不对其内部机制、样本、验证方法作任何断言**。
- 三条仅书目条目仍被纳入，是因为它们的标题直接落在本轮的研究问题上（诊断性选择题、误区诊断方法、认知导师中的提示权衡）；纳入不等于读懂，`acceptance-matrix.md` 的 G15 按此标准判定。

这带来一个必须承认的局限：**规范 §8.3 要求的 ECD 三层（Student / Evidence / Task Model）细节，本轮只有二手摘要级证据**。摘要明确提到“student model / evidence model / task model”这一组概念的是 Mislevy & Haertel 2006 与 Mislevy/Steinberg/Almond 2003 的摘要（前者写的是“layers for analyzing domains, laying out arguments, creating schemas for operational elements such as tasks and measurement models”，后者写的是“a web of inference connects”观察与推断）。ECD 三层的经典定义来自二手文献与摘要措辞，本文件在引用时按“摘要支持的层面”表述，不外推到具体形式化细节。

`assets/literature/` 中的记录同时用于 G15 的“真实来源”核验：每个 DOI 都能在 Crossref 返回 `journal-article` / `proceedings-article` 记录，标题、作者、卷期页码与下表一致。

---

## 1. 总表

| # | 方向 | 标题 | 作者 | 年份 | 来源 | DOI | 阅读范围 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| L01 | 双层诊断 | Evaluating students' misconceptions by means of diagnostic multiple choice items | Treagust, D. | 1986 | Research in Science Education 16(1) 199–207 | `10.1007/bf02356835` | **仅书目** |
| L02 | 双层诊断 | Development and use of diagnostic tests to evaluate students' misconceptions in science | Treagust, D. F. | 1988 | International Journal of Science Education 10(2) 159–169 | `10.1080/0950069880100204` | 摘要 |
| L03 | 双层诊断 | Development and application of a two-tier multiple choice diagnostic instrument … inorganic chemistry qualitative analysis | Tan, K. C. D.; Goh, N. K.; Chia, L. S.; Treagust, D. F. | 2002 | Journal of Research in Science Teaching 39(4) 283–301 | `10.1002/tea.10023` | 摘要 |
| L04 | 双层诊断 | The development of a two-tier multiple-choice diagnostic instrument for evaluating … chemical reactions using multiple levels of representation | Chandrasegaran, A. L.; Treagust, D. F.; Mocerino, M. | 2007 | Chemistry Education Research and Practice 8(3) 293–307 | `10.1039/b7rp90006f` | 摘要 |
| L05 | 双层诊断 | A stratified study of students' understanding of basic optics concepts in different contexts using two-tier multiple-choice items | Chu, H.-E.; Treagust, D. F.; Chandrasegaran, A. L. | 2009 | Research in Science & Technological Education 27(3) 253–265 | `10.1080/02635140903162553` | 摘要 |
| L06 | 误区诊断方法 | Misconceptions and the Certainty of Response Index (CRI) | Hasan, S.; Bagayoko, D.; Kelley, E. L. | 1999 | Physics Education 34(5) 294–299 | `10.1088/0031-9120/34/5/304` | 摘要 |
| L07 | 诊断工具综述 | A Review and Comparison of Diagnostic Instruments to Identify Students' Misconceptions in Science | Kaltakci Gurel, D.; Eryilmaz, A.; McDermott, L. C. | 2015 | EURASIA J. Math. Sci. Tech. Educ. 11(5) | `10.12973/eurasia.2015.1369a` | 摘要 |
| L08 | 概念清单 | Force Concept Inventory | Hestenes, D.; Wells, M.; Swackhamer, G. | 1992 | The Physics Teacher 30(3) 141–158 | `10.1119/1.2343497` | **仅书目** |
| L09 | ECD | Implications of Evidence-Centered Design for Educational Testing | Mislevy, R. J.; Haertel, G. D. | 2006 | Educational Measurement: Issues and Practice 25(4) 6–20 | `10.1111/j.1745-3992.2006.00075.x` | 摘要 |
| L10 | ECD | On the Structure of Educational Assessments | Mislevy, R. J.; Steinberg, L. S.; Almond, R. G. | 2003 | Measurement: Interdisciplinary Research & Perspective 1(1) 3–62 | `10.1207/s15366359mea0101_02` | 摘要 |
| L11 | 提示与辅助 | Exploring the Assistance Dilemma in Experiments with Cognitive Tutors | Koedinger, K. R.; Aleven, V. | 2007 | Educational Psychology Review 19(3) 239–264 | `10.1007/s10648-007-9049-0` | **仅书目** |
| L12 | LLM 评分 | Large language models and automated essay scoring of English language learner writing: Insights into validity and reliability | Pack, A.; Barrett, A.; Escalante, J. | 2024 | Computers and Education: Artificial Intelligence 6, 100234 | `10.1016/j.caeai.2024.100234` | 摘要 |
| L13 | LLM 评分 | G-Eval: NLG Evaluation using GPT-4 with Better Human Alignment | Liu, Y.; Iter, D.; Xu, Y.; Wang, S.; Xu, R.; Zhu, C. | 2023 | EMNLP 2023, 2511–2522 | `10.18653/v1/2023.emnlp-main.153` | 摘要 |
| L14 | LLM 评分 | LLM-Rubric: A Multidimensional, Calibrated Approach to Automated Evaluation of Natural Language Texts | Hashemi, H.; Eisner, J.; Rosset, C.; Van Durme, B.; Kedzie, C. | 2024 | ACL 2024 (Long Papers), 13806–13834 | `10.18653/v1/2024.acl-long.745` | 摘要 |

方向覆盖：Diagnostic Assessment = L02/L06/L07；ECD = L09/L10；Two-tier = L01–L05；Misconception-oriented = L03/L04/L06/L07/L08；Rubric-guided LLM = L12/L13/L14。规范要求“至少 6 篇”，实际 14 篇，其中 11 篇有摘要、3 篇仅书目。

**公开实现检查**：L13（G-Eval）与 L14（LLM-Rubric）有公开代码，但两者面向 NLG 文本质量评价与对话系统评分，其数据契约（rubric question → 分布 → 校准网络）与本项目的“误区诊断判定”不是同一任务。规范 §8.7 说“不要求为了满足代码参考数量而强行引入不适用的实现”，因此本轮**没有**把它们的代码作为实现参照，只采用其设计思想（见 §3）。

---

## 2. 逐篇记录

### 2.1 Diagnostic Assessment

#### L02 Treagust 1988 —— 诊断性测验的构建方法

| 项 | 内容 |
| --- | --- |
| 研究问题 | 误区研究如何落到课堂可用的诊断工具上 |
| 核心机制（摘要支持） | 提出一套**诊断测验的开发方法**，并用两个实例说明：化学（共价键与结构）、生物（光合作用与呼吸作用）；把已有误区研究的发现直接作为工具的设计输入 |
| 验证方法（摘要支持） | 对班级施测，分析结果，说明“误区容易被识别、随后可由教师处理” |
| 可复用 | ①诊断题的设计输入是**已识别的具体误区**，不是泛化的知识点；②“诊断测验”与“普通测验”是两类工具，前者的目标是识别特定错误理解 |
| 不可复用 | 摘要未给出条目形式（选择/开放）、信度指标或判定规则，因此不能据它确定“如何判定某条误区仍存在”的算法 |

对项目的意义：B1 冻结的 `repair_target` 恰好是“已识别的具体误区”。L02 支持把**这条误区**作为诊断设计输入（而不是把概念作为输入），这与当前生成链只在 Prompt 里注入误区、却没有结构化诊断要求的做法形成对照。

#### L06 Hasan / Bagayoko / Kelley 1999 —— CRI 把“不知道”与“错信”分开

| 项 | 内容 |
| --- | --- |
| 研究问题 | 如何区分“缺乏知识导致的答错”与“误区导致的答错” |
| 核心机制（摘要支持） | 把 **Certainty of Response Index（CRI，作答确定度）**与选择题答案联合使用来识别误区。摘要只写了这一句，没有给出 CRI 的计算式、阈值或分档 |
| 验证方法 | 摘要未描述样本与统计方法 |
| 可复用 | **核心思想**：答错本身不构成误区证据；需要第二个信号来区分“不知道”与“确信地错”。这正是本项目 `insufficient_evidence` 与 `misconception_present` 必须分开的理由 |
| 不可复用 | ①CRI 是**学习者自报**的确定度；本项目 `LearningAttemptSubmission` 明确不接受学习者自报（`types.ts:416` 注释），所以不能直接搬 CRI；②摘要没有给出阈值，不能引用任何具体数值 |

对项目的意义：这是“证据不足”必须在契约里成为一等状态的最强外部依据。当前系统把无解释作答压成 `partial 0.25`（D09），恰恰是把“信息不足”与“部分掌握”混为一谈。

#### L07 Kaltakci Gurel / Eryilmaz / McDermott 2015 —— 诊断工具谱系与取舍

| 项 | 内容 |
| --- | --- |
| 研究问题 | 科学教育中常用诊断工具的类型、使用比例与优劣 |
| 核心机制（摘要支持） | 对 1980–2014 年 273 篇文献做文档分析；访谈 53%、开放题 34%、选择题 32%、多层题 13% 是最常用工具；每种工具各有优劣，使用者应按目的选择 |
| 验证方法 | 文档分析法（文献计量式统计） |
| 可复用 | ①“多层题”只占 13%，说明它不是默认形态——本项目不应强制所有题目双层化；②“按目的选工具”支持“普通练习保持单层、验证题才需要双层证据要求”的分工 |
| 不可复用 | 综述层面，没有可迁移的判定规则；也没有覆盖 LLM 评分 |

#### L08 Hestenes / Wells / Swackhamer 1992 —— 概念清单（仅书目）

| 项 | 内容 |
| --- | --- |
| 阅读范围 | **仅书目**（Crossref 记录，OpenAlex 无摘要） |
| 可陈述的内容 | 标题与发表来源表明它是一份面向物理概念的“概念清单”类工具，1992 年发表于 The Physics Teacher |
| 不作断言 | 条目数量、选项设计、误区映射方式、评分与验证方法——均未读到，不陈述 |
| 纳入理由 | 它是“围绕一组已知错误概念设计的成套题目”这一类工具的典型代表，用于说明该类工具的存在，不作为机制依据 |

### 2.2 Two-tier Diagnostic Tests

#### L01 Treagust 1986 —— 诊断性选择题（仅书目）

| 项 | 内容 |
| --- | --- |
| 阅读范围 | **仅书目** |
| 可陈述的内容 | 标题表明其主题是“用诊断性选择题评价学生的误区”，发表于 Research in Science Education 1986 |
| 不作断言 | 双层结构的具体形式、选项如何映射误区、验证方法 |
| 纳入理由 | 它是双层诊断题方法学的早期来源；本文件对双层机制的陈述一律以 L02–L05 的摘要为准，不以 L01 为据 |

#### L02 的方法学地位（与 L01 的关系）

L02 摘要明确写“a methodology for developing these diagnostic tests”，L03 摘要写“guided by the framework outlined by Treagust”。两处都指向同一方法学传统，但**摘要级证据只能支持“存在一套开发方法、且被后续工具沿用”**，不能支持对该方法每一步的复述。本项目因此只复用其顶层思想（§2.1 L02），不复用其步骤。

#### L03 Tan / Goh / Chia / Treagust 2002 —— 双层工具的信度现实

| 项 | 内容 |
| --- | --- |
| 研究问题 | 高中生对无机化学定性分析的理​解 |
| 核心机制（摘要支持） | 开发并施测一份**双层选择题**诊断工具；915 名十年级学生、11 所学校 |
| 验证方法（摘要支持） | Cronbach α = .68；难度指数 .17–.48；区分度指数 .20–.53 |
| 可复用 | ①双层结构（结论层 + 理由层）是可操作形态；②**诊断工具的信度可以只有 .68**——这是对“不得提前承诺精度阈值”的实证支持 |
| 不可复用 | 选择题的理由层是**预设选项**，本项目是开放式作答，无法直接套用选项映射；α=.68 也不能移植为本项目的目标值 |

#### L04 Chandrasegaran / Treagust / Mocerino 2007 —— 教学之后误区仍残留

| 项 | 内容 |
| --- | --- |
| 研究问题 | 学生能否用宏观/亚微观/符号三重表征描述并解释七类化学反应 |
| 核心机制（摘要支持） | 15 题双层选择题；四年混合研究，涉及 787 名 9–10 年级学生；正式施测 65 名 9 年级学生（经过九个月教学） |
| 验证方法（摘要支持） | 信度可接受；难度跨度大；12 个条目区分度可接受 |
| 关键发现（摘要支持） | **教学项目整体成功**（多数学生能正确描述与解释），但**仍识别出 14 个错误概念**，表现为宏观与亚微观表征混淆、把宏观性质外推到亚微观、符号系统理解有限 |
| 可复用 | 这是“**表现正确 ≠ 理解正确**”的直接实证：在整体教学成功的前提下，具体误区仍然存在。它为“答对不能推出误区已消除”提供了外部依据，也正是 E01 场景的文献对应 |
| 不可复用 | 三重表征是化学领域特有框架；14 个错误概念的具体内容不适用于编程领域 |

#### L05 Chu / Treagust / Chandrasegaran 2009 —— 语境依赖

| 项 | 内容 |
| --- | --- |
| 研究问题 | 同一光学概念在不同语境下的理解是否一致 |
| 核心机制（摘要支持） | 双层选择题，**四对条目，每对用两个不同语境评价同一概念**；1786 名韩国 7–10 年级学生 |
| 验证方法（摘要支持） | 工具被证明可靠；识别出若干**语境依赖的替代概念**，约 25% 学生持有；成绩与学校位置、科学成绩、对科学学习的态度相关；年级影响有限 |
| 可复用 | ①**同一误区在不同语境下可能表现不同**——支持“一次未观察到 ≠ 误区不存在”（`not_observed` 的语义）；②“同一概念多语境配对”是迁移性检查的成熟做法，可映射为验证题与普通题的分工 |
| 不可复用 | 配对条目的构造依赖具体学科内容；25% 是特定样本的统计，不可移植 |

### 2.3 Evidence-Centered Design

#### L09 Mislevy & Haertel 2006

| 项 | 内容 |
| --- | --- |
| 研究问题 | ECD 如何为“评价要承载的证据论证”提供语言、概念与知识表示 |
| 核心机制（摘要支持） | ECD 按**层**组织：分析领域、铺陈论证、为任务与测量模型等操作性要素建立 schema、实施评价、运行业务流程；示例来自 PADI 项目 |
| 验证方法 | 摘要未描述实证验证；属于框架性论文 |
| 可复用 | ①评价的核心是**显式的证据论证**，而不是“打分”；②“为操作性要素建立 schema”支持本项目把诊断要求写成可冻结的数据契约，而不是 Prompt 里的一句话 |
| 不可复用 | 摘要未展开三层模型的定义与形式化，因此不能据它复述 student/evidence/task model 的具体字段设计 |

#### L10 Mislevy / Steinberg / Almond 2003

| 项 | 内容 |
| --- | --- |
| 研究问题 | 教育评价的结构：观察与推断之间的关系 |
| 核心机制（摘要支持） | 评价是“在少数特定情境下观察学生说什么、做什么、做出什么，并推断其一般性的知道/能做/已完成”；连接两者的是**一张推断之网**，其中部分连接依赖领域理论与经验，部分依赖统计模型，部分涉及测验编制、实施、评分与报告 |
| 验证方法 | 框架性论文 |
| 可复用 | ①“观察 → 推断”必须显式：`DiagnosticJudgment` 就是这条推断边的显式记录；②承认推断依赖理论与统计两类依据，支持“判定 + 依据 + 未观察”三段式，而不是单一分数 |
| 不可复用 | 摘要不含具体测量模型；不能据此设计任何概率模型 |

**映射到规范 §8.3 的四段链**（这是本项目采用的映射，不是 ECD 原文的断言）：

```text
冻结误区目标（Student Model 侧：要判断学习者持有什么错误理解）
        ↓
专项诊断证据要求（Evidence Model 侧：什么可观察表现支持/否定该判断）
        ↓
针对性验证题（Task Model 侧：设计什么任务引出该表现）
        ↓
回答及证据评价（推断执行：把观察连回判断，并标注证据不足）
```

四段中，B1 已经冻结了第一段（`LearningQuestion.repair_target`）；第二段当前**完全缺失**（评分 Prompt 不含目标，E04）；第三段只以写作提示形式存在（T02 Q02）；第四段只有普通评分（T03）。这条映射是 `diagnostic-contract-design.md` 的结构骨架。

### 2.4 Misconception-oriented Assessment（与 2.1/2.2 交叉）

L03/L04/L06/L07/L08 已在上文记录。补充两条跨篇结论：

1. **同一知识点存在多个误区时如何避免错误归因**：L05 的语境配对与 L04 的“整体成功但残留 14 个错误概念”共同说明，答错/答对都不能单独作为某条误区的证据；必须要求**该误区特有的可观察表现**。这直接支持 E02 用例的判定（答错但错在别处 → 不得归因于 M1），以及契约里 `misconception_present` 必须有 `DiagnosticJudgment` 支撑的硬规则。
2. **误区特征 vs 正确理解特征必须成对定义**：L03/L04 的双层结构本质上就是“结论 + 理由”两段，而理由段的选项是**成对设计**的（正确理由 vs 误区理由）。本项目把它映射为 `correct_understanding_indicators` 与 `misconception_indicators` 两组指标，而不是只写“这条误区是什么”。

### 2.5 Rubric-guided LLM Assessment

#### L12 Pack / Barrett / Escalante 2024 —— LLM 作文评分的效度与信度波动

| 项 | 内容 |
| --- | --- |
| 研究问题 | LLM 用于英语学习者作文自动评分的横断面与纵向效度、信度 |
| 核心机制（摘要支持） | 四个模型（PaLM 2、Claude 2、GPT-3.5、GPT-4）对 119 篇分班测试作文**各评两次、跨两个时点**；另有两位人工评分者 |
| 验证方法（摘要支持） | 评分者内信度（intrarater）与评分者间信度（interrater）、效度；纵向比较 |
| 关键发现（摘要支持） | GPT-4 最好（评分者内信度优秀、效度良好）；除 GPT-3.5 外各模型评分者内信度随时间提升；但 GPT-3.5 与 GPT-4 的**评分者间信度随时间略有下降**；所有模型表现都有波动 |
| 可复用 | ①**重复一致性必须实测**：同一模型两次评分不保证一致，跨时点还会漂移 → `real-model-evaluation-plan.md` 的 repeat consistency 指标有直接依据；②模型间不可互换，必须绑定具体模型版本 |
| 不可复用 | 作文整体质量分与“某条误区是否仍存在”不是同一任务；不能把其效度结论外推到诊断判定 |

#### L13 Liu et al. 2023 (G-Eval)

| 项 | 内容 |
| --- | --- |
| 研究问题 | 用 LLM 做无参考的 NLG 质量评价，能否更贴近人类判断 |
| 核心机制（摘要支持） | **chain-of-thoughts + form-filling 范式**：让模型先推理再按表单填分；在摘要与对话生成两个任务上验证 |
| 验证方法（摘要支持） | 与人类判断的 Spearman 相关；GPT-4 骨干在摘要任务上 0.514，明显优于此前方法 |
| 关键发现（摘要支持） | ①即便是最好的配置，与人类相关也只有中等水平；②作者指出 LLM 评价器可能**偏向 LLM 生成的文本** |
| 可复用 | ①**表单填写（form-filling）**支持本项目的闭合 JSON 输出契约——这是把自由文本判断变成可校验结构的成熟做法；②“先推理后判定”支持 `DiagnosticJudgment` 里要求给出 `answer_evidence` 再给 status；③“中等相关”是对“不得承诺高精度”的实证支持；④评价器偏差提示：诊断模型可能对“表述流畅的作答”更宽容，需在验证计划里作为已知风险 |
| 不可复用 | 任务不同（文本质量 vs 误区诊断）；CoT 在本项目的评分调用里会显著增加 token 与延迟，是否采用需在实现阶段用实测决定，本轮不承诺 |

#### L14 Hashemi et al. 2024 (LLM-Rubric)

| 项 | 内容 |
| --- | --- |
| 研究问题 | 用人工构造的多维 rubric 自动评价自然语言文本，并预测人类评分 |
| 核心机制（摘要支持） | 人工 rubric 描述多个维度；LLM 对**每个 rubric 问题**分别输出一个回答分布；再用一个小的前馈网络把这些分布**组合**起来预测每位人类评分者的标注，包括总体质量/相关性这一汇总问题 |
| 验证方法（摘要支持） | 对话系统的人机信息寻求任务，9 个 rubric 问题（自然度、简洁性、引用质量等）；预测人类对整体满意度的 1–4 分，RMS error < 0.5，比未校准基线好 2 倍 |
| 关键发现（摘要支持） | **LLM 预测常常与人类评分者不一致——而人类彼此也并不完全一致** |
| 可复用 | ①**分维度独立判定**：本项目 `DiagnosticJudgment` 按 indicator 逐条判定，而不是让模型直接给一个总诊断；②**人类标注本身有分歧** → 验证数据集必须标注歧义样本，不能把单个标注者当金标准；③“校准”需要额外数据，本轮不做，但要在验证计划里预留 |
| 不可复用 | 其校准网络需要每个评分者的训练数据，本项目没有；其任务（文本质量）与诊断判定不同 |

---

## 3. 文献 → 设计决策的映射

| 设计决策 | 依据 | 依据强度 |
| --- | --- | --- |
| 诊断输入必须是**具体误区**，不是概念 | L02 摘要（诊断题以已识别误区为设计输入） | 摘要级 |
| 需要“结论层 + 理由层”，但只用于验证题 | L03/L04/L05 摘要；L07 摘要（多层题仅 13%，非默认） | 摘要级 |
| “答错”不等于“误区存在”，需要第二信号 | L06 摘要（CRI 的核心思想）；L05 摘要（语境依赖） | 摘要级 |
| “未观察到”不等于“不存在” | L05 摘要 | 摘要级 |
| “表现正确”不等于“理解正确” | L04 摘要（教学成功后仍残留 14 个错误概念） | 摘要级 |
| 诊断要求应写成可冻结 schema，而非 Prompt 措辞 | L09 摘要（为操作性要素建立 schema） | 摘要级 |
| 判定必须显式记录“观察 → 推断”的边 | L10 摘要 | 摘要级 |
| 输出用闭合 JSON 表单，逐 indicator 判定 | L13 摘要（form-filling）；L14 摘要（分维度独立） | 摘要级 |
| 不承诺精度阈值，必须实测重复一致性 | L03 摘要（α=.68）；L12 摘要（跨时点漂移）；L13 摘要（0.514） | 摘要级 |
| 验证数据集必须标注歧义样本 | L14 摘要（人类彼此不完全一致） | 摘要级 |
| 提示使用会影响学习结果，需要单独处理 | L11（仅书目：标题即 assistance dilemma） | **仅标题**，只用于确认“这是已存在的独立问题域”，不引用任何机制 |

## 4. 不能复用的部分与文献局限

1. **全部 14 篇都不是 LLM 做“误区诊断”的研究**。L12–L14 是 LLM 评分/评价，L01–L08 是纸笔诊断工具。因此“LLM 能否可靠判定某条误区仍存在”在本轮**没有任何直接文献支持**——这正是 `real-model-evaluation-plan.md` 存在的原因，也是不得把候选机制写成“已验证”的原因。
2. **三条仅书目条目（L01/L08/L11）不能作为机制依据**。它们只用于说明“这一类工具/问题域存在”。
3. **没有全文**。所有“核心机制”都是摘要措辞的转述，不是对方法细节的复述。凡摘要没写的（CRI 阈值、Treagust 方法的步骤、ECD 三层的字段、FCI 的条目结构），本文件一律不写。
4. **没有公开实现可对照**。L13/L14 的代码面向 NLG 评价，不适用于本任务；规范允许不强行引入。
5. **领域偏移**：L02–L08 全部是科学教育（化学/生物/物理/光学），没有编程教育或语言教育的误区诊断研究。跨领域适用性在本轮只有机制层面的论证（`cross-domain-design.md`）与实验层面的证据（X01–X04），没有文献层面的证据。

## 5. 结论

1. 五个方向都有真实来源，14 篇全部可在 Crossref 核验（`assets/literature/`），无虚构条目。
2. 成熟方法给出的**一致信号**是：诊断是一个**显式的证据论证**，需要“目标误区 → 可观察表现 → 针对性任务 → 判定 + 证据不足”四段，且判定必须逐条、可追溯。
3. 成熟方法同时给出**一致警告**：诊断工具的信度通常只是中等；答对/答错都不能单独作为误区证据；人类标注本身有分歧；LLM 评价器有偏差且跨时点漂移。
4. 因此候选设计的方向是明确的（结构化、逐指标、带证据不足状态），但**其可靠性必须靠真实模型实验确定**，不能靠文献背书。这一点直接决定了 T06 的推荐与 T10 的验证计划。

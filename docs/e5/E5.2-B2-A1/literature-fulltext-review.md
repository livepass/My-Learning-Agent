# 文献全文复核（T06）

本文件只回答一个问题：**上一轮登记的 14 篇文献中，哪些真的读到了全文，读到了什么，对契约产生了什么具体影响。**

规范 T06 要求至少完整阅读六篇。本轮结果：

| 状态 | 数量 | 文献 |
| --- | --- | --- |
| **全文已读** | **3** | L10 Mislevy et al. 2003；L07 Kaltakci Gurel et al. 2015；L14 Hashemi et al. 2024 |
| **全文不可得（`FULL_TEXT_UNAVAILABLE`）** | **3** | L02 Treagust 1988；L03 Tan et al. 2002；L06 Hasan et al. 1999 |
| 未重新核查（沿用 B2-A 摘要级记录） | 8 | L01、L04、L05、L08、L09、L11、L12、L13 |

**这是本轮必须如实披露的缺口**：规范要求六篇，实际三篇全文、三篇不可得。按 G12 的判定标准（“至少六篇文献全文完成阅读或明确记录无法获取”），本项可以判 `PASS`，但必须同时说明：**三篇不可得的三篇恰好是双层诊断与 CRI 两条线的原始方法论文献**，因此这两条线的机制细节在本轮仍是摘要级，不得写成全文结论。

---

## 1. 编号修正

`docs/e5/E5.2-B2-A/literature-review.md` §1 的总表是权威编号。B2-A 的其他文档里有四处引用了错误的编号，本轮已就地更正：

| 文件 | 原写法 | 更正为 | 依据 |
| --- | --- | --- | --- |
| `final-report.md` §18.3 文献依据行 | ECD（L01/L02）、CRI（L06/L09）、assistance dilemma（L10/L11） | ECD（L09/L10）、CRI（L06/L08 中的 L06）、assistance dilemma（L11） | §1 总表 |
| `final-report.md` §19.4 | 五个方向写成 L01/L02/L14、ECD（L02）、L03/L05、L06/L09 | 诊断性评价（L02/L06/L07）、ECD（L09/L10）、two-tier（L01–L05）、误区导向（L03/L04/L06/L07/L08）、LLM 评分（L12/L13/L14） | §1 总表 |
| `implementation-plan.md` §3 | 全部正确 | 不变 | — |
| `candidate-comparison.md` §2.9 | 全部正确 | 不变 | — |

另一处**不是编号错误、而是阅读范围被低估**的地方：B2-A 的 `literature-review.md` 把 L10 标为“摘要”，但本轮拿到了 ERIC 技术报告全文。这是**新增证据**，不是原文错误；记录在 `assets/fulltext-notes/L10-mislevy-2003.md`。

---

## 2. 六篇指定文献的获取与阅读状态

### 2.1 已获全文（3 篇）

| # | 文献 | 获取方式 | 文件校验 | 笔记 |
| --- | --- | --- | --- | --- |
| L10 | Mislevy, Steinberg & Almond (2003), CSE Technical Report 597 | ERIC `ED480557` 官方 PDF `https://files.eric.ed.gov/fulltext/ED480557.pdf` | 981,486 B，`%PDF-`，`pdftotext -layout` 3,388 行 | `assets/fulltext-notes/L10-mislevy-2003.md` |
| L07 | Kaltakci Gurel, Eryilmaz & McDermott (2015), EURASIA 11(5) 989–1008 | DOI → 期刊文章页 `...-4429` → `/download/...-4429.pdf` | 511,642 B，`%PDF-`，1,360 行 | `assets/fulltext-notes/L07-kaltakci-2015.md` |
| L14 | Hashemi, Eisner, Rosset, Van Durme & Kedzie (2024), ACL 2024, 13806–13834 | ACL Anthology 正式 PDF | 985,422 B，`%PDF-`，1,774 行 | `assets/fulltext-notes/L14-hashemi-2024.md` |

三篇都是**出版商/会议/官方机构发布的正式版本**，不是预印本，也不是二手转述。

### 2.2 `FULL_TEXT_UNAVAILABLE`（3 篇）

| # | 文献 | 结论 | 已尝试的合法获取路径（全部失败） |
| --- | --- | --- | --- |
| L02 | Treagust (1988), *IJSE* 10(2) 159–169, `10.1080/0950069880100204` | `FULL_TEXT_UNAVAILABLE` | ① Crossref 元数据（有记录，无全文链接）；② Unpaywall：`is_oa: false`，`oa_locations: 0`；③ Semantic Scholar：`openAccessPdf.status = CLOSED`；④ OpenAlex：`open_access.is_oa = false`，唯一 location 是 DOI 页；⑤ CORE：work `437697899` 存在但 `downloadUrl` 为空、`sourceFulltextUrls` 为空、`fullText` 长度 35（空壳）；⑥ ERIC：`EJ380815`，`e_fulltextauth = 0`（无全文授权）；⑦ OpenAIRE：唯一 instance 指向 DOI 页；⑧ scholar.archive.org / fatcat：无文件记录（fatcat API 502）；⑨ Internet Archive：无条目；⑩ 猜测的 Curtin espace 链接：重定向到无关页面；⑪ 直连 Taylor & Francis PDF：403 |
| L03 | Tan, Goh, Chia & Treagust (2002), *JRST* 39(4) 283–301, `10.1002/tea.10023` | `FULL_TEXT_UNAVAILABLE` | ① Unpaywall：`is_oa: false`；② Semantic Scholar：`CLOSED`；③ OpenAlex：两个 location 都是 DOI 页（含 NIE 机构库条目）；④ **NIE Digital Repository 条目 `793f790e-be8d-4a0a-a3c4-f4b8c57b5b1e`（handle `10497/34408`）：`bundles` 返回 `totalElements: 0`，`bitstreams` 404**——机构库只登记元数据，没有附件；⑤ CORE：work `454603696`，`downloadUrl` 为空；⑥ ERIC：`EJ646026`，`e_fulltextauth = 0`；⑦ 直连 Wiley PDF：403 |
| L06 | Hasan, Bagayoko & Kelley (1999), *Physics Education* 34(5) 294–299, `10.1088/0031-9120/34/5/304` | `FULL_TEXT_UNAVAILABLE` | ① Unpaywall：`is_oa: false`；② Semantic Scholar：`CLOSED`；③ OpenAlex：唯一 location 是 DOI 页；④ CORE：work `454623974`，`downloadUrl` 为空、`fullText` 长度 35；⑤ ERIC：`EJ593857`，`e_fulltextauth = 0`；⑥ IOPscience：文章页明确显示 “subscription to this article” 的 turn-away 与 “Buy this article in print”，`citation_pdf_url` 指向的 `/pdf` 返回登录墙 HTML（138,040 B，非 PDF）；⑦ Wayback CDX：只有 302 的 HTML 快照，无 PDF；⑧ OpenAIRE：唯一 instance 指向 DOI 页；⑨ Internet Archive：无条目 |

**没有做、也不打算做的事**：不使用 Sci-Hub 等非授权镜像；不把 ResearchGate 的 403 当成“存在作者版”；不把 CORE 的空壳记录当成“有全文”。

**因此这三篇的结论在本文档中一律标注为「摘要级」，且只陈述摘要明确写出的内容。**

---

## 3. 三篇已读全文的九问回答

规范 T06 要求每篇回答九个问题。逐篇完整版见 `assets/fulltext-notes/`，下面是汇总。

### 3.1 L10 Mislevy, Steinberg & Almond (2003)

| # | 问题 | 回答（带定位） |
| --- | --- | --- |
| 1 | 研究问题 | 教育评价如何从“少数具体情境下的表现”推断“一般性的知识与能力”；主张这条连接是一张必须显式设计的推断之网（Abstract，行 134–137） |
| 2 | 具体机制 | Student Model（θ 与 p(θ)）、Task Model（work product + task-model variables）、Evidence Model（evaluation component + measurement component）（行 1219、1483、1830、2017） |
| 3 | 输入—判断—结果如何连接 | SM 定义判断对象 → TM 定义可观察条件 → evaluation 把表现转成 observable variable 的值 → measurement 把值转成对 SM 的信念更新（行 1857、2019–2022） |
| 4 | 数据或实验 | 无实证实验；框架论文，例子来自语言评价与 PADI |
| 5 | 如何评价效果 | 不适用；但给出“排除替代解释”（行 806–808）与“逐次资格检查”（行 818–832）两条原则 |
| 6 | 适用边界 | 是设计语言不是算法；依赖统计 backing，本项目没有；假定评价者能事先确定 TM/EM，而本项目由模型提案 |
| 7 | 可用于本项目 | 三段分离；“替代解释必须显式排除” → 必要/辅助证据组；evaluation 只产出观察值 → 评分与诊断分离；逐次重验身份 |
| 8 | 不适合迁移 | 概率化 measurement component、Bayes net 形式化、Rasch/IRT 公式 |
| 9 | 对契约的影响 | `DiagnosticEvidenceGroup.purpose` 三值；`insufficient_evidence` 一等状态；八项服务端校验；计划随 `question_version` 冻结；计划携带 `question_kind` |

### 3.2 L07 Kaltakci Gurel, Eryilmaz & McDermott (2015)

| # | 问题 | 回答（带定位） |
| --- | --- | --- |
| 1 | 研究问题 | 科学教育中诊断工具的类型、使用比例与优劣（p.989 摘要） |
| 2 | 具体机制 | 9 个数据库、1980–2014、4,382 篇初筛到 273 篇的文献计量分析（p.990–991，Figure 1） |
| 3 | 输入—判断—结果如何连接 | 不给判定算法，给**工具选择规则**：访谈 53%、开放题 34%、普通选择题 32%、多层题合计 13%（Table 1，p.991） |
| 4 | 数据或实验 | 273 篇文献，无被试实验 |
| 5 | 如何评价效果 | 复述效度争议：选对≠理由对（Tamir 1990，p.994）；双层题可能无效诊断（Griffard & Wandersee 2001，p.995）；双层题无法区分 lack of knowledge 与 misconception（p.995）；三层题合并信心会高估（p.996–998）；四层题拆分信心更准但更重（p.998–999） |
| 6 | 适用边界 | 仅科学教育；多层题非默认形态；所有工具都假定误区已被前期研究识别 |
| 7 | 可用于本项目 | 结论与理由必须联合判定；答对≠理解；工具与目的匹配 → 只有验证题才需要计划；不引入自报信心 |
| 8 | 不适合迁移 | 选择题 distractor 设计；百分比与信度数字；三层/四层信心评分 |
| 9 | 对契约的影响 | `correct_understanding` 必须必要证据组全部满足；普通 `correct` 与诊断 `misconception_present` 可并存；计划绑定 `question_kind`；证据资格不看自评 |

### 3.3 L14 Hashemi et al. (2024)

| # | 问题 | 回答（带定位） |
| --- | --- | --- |
| 1 | 研究问题 | 用多维 rubric 自动评价文本，并使 LLM 评分与**具体某位人类评分者**对齐（p.13806 摘要） |
| 2 | 具体机制 | 逐问题 LLM 分布（9 个问题）→ 个性化校准网络（共享参数 + 评分者特有参数）→ 预测该评分者的每个问题分布（p.13807–13809） |
| 3 | 输入—判断—结果如何连接 | 不让 LLM 直接答总体质量；先问细粒度维度再组合。LLM 直接答 Q0 比常数基线还差（Table 1 row 2/3 vs row 6，p.13812） |
| 4 | 数据或实验 | Azure 信息寻求对话；合成 750 条 + 真实对话；3/24 名标注者评每条，9 个问题 |
| 5 | 如何评价效果 | RMSE 与 Pearson/Spearman/Kendall。真实对话 RMSE 0.422、Pearson 0.350；Oracle 0.717（Table 1，p.13812）。消融：去个性化影响最大（0.601） |
| 6 | 适用边界 | 跨域未验证；分布漂移会失效（点名作文评分有对抗性写作）；下游用途未验证；每文本 9 次调用；公平性未审计（§Limitations，p.13815） |
| 7 | 可用于本项目 | 分维度独立判定；总判断不能直接问模型 → verdict 必须服务端推导；人类标注有分歧 → 双人标注 + 歧义单列；校准需要额外数据 → 本项目不做 |
| 8 | 不适合迁移 | 校准网络；9 次调用成本模型；Likert 1–4 序数假设（作者自己在脚注 6 承认有争议） |
| 9 | 对契约的影响 | `VERDICT_MISMATCH` 拒绝规则；`verdictFromDerived` 服务端推导；验证计划的双人标注；不引入置信度数值 |

---

## 4. 三篇不可得文献：只陈述摘要能支持的内容

### 4.1 L02 Treagust (1988) — 摘要级

摘要原文（OpenAlex，`10.1080/0950069880100204`）：

> “There is now a large body of research which examines students' misconceptions in a variety of science subject areas. A problem exists, however, in applying the findings of this research to the classroom. One means of improving the application of misconceptions research is by the use of diagnostic tests which incorporate the findings of this research. A methodology for developing these diagnostic tests and the use of two such tests — in chemistry (covalent bonding and structure) and in biology (photosynthesis and respiration in plants) — are described. Analysis of the results of the tests given to class groups illustrate the ease of identification of misconceptions which can be subsequently addressed by the teacher.”

**能支持的结论**：①存在一套“开发诊断测验的方法”；②诊断测验的设计输入是**已识别的具体误区**；③有两个实例（化学共价键与结构、生物光合作用与呼吸作用）。

**不能支持的结论**：方法的具体步骤、条目形式（选择还是开放）、信度指标、判定规则。B2-A 的 `literature-review.md` §2.1 对 L02 的表述与这段摘要一致，本轮复核**未发现夸大**。

### 4.2 L03 Tan et al. (2002) — 摘要级

摘要原文（OpenAlex，`10.1002/tea.10023`）：

> “This article describes the development and application of a two-tier multiple choice diagnostic instrument to assess high school students' understanding of inorganic chemistry qualitative analysis. The development of the diagnostic instrument was guided by the framework outlined by Treagust. The instrument was administered to 915 Grade 10 students (15 to 17 years old) from 11 schools after they had learned the theory involved in qualitative analysis and after a series of qualitative analysis practical sessions. The Cronbach alpha reliability of the instrument was .68, the facility indices ranged from .17 to .48, and the discrimination indices ranged from .20 to .53. The study showed that the Grade 10 students had difficulty understanding the reactions involved in the identification of cations and anions … The findings of the study and literature on practical work were used to develop a qualitative analysis teaching package.”

**能支持的结论**：①双层选择题；②样本 915 名十年级、11 所学校；③Cronbach α = .68，难度 .17–.48，区分度 .20–.53；④框架来自 Treagust。

**不能支持的结论**：双层题的具体构造步骤、第二层选项如何映射误区、如何计分、如何判定“某条误区仍存在”。B2-A 的表述（“双层结构是可操作形态”“信度可以只有 .68”）与摘要一致。

### 4.3 L06 Hasan et al. (1999) — 摘要级

摘要原文（IOPscience 文章页 `article-abstract`，与 OpenAlex 一致）：

> “We describe a simple and novel method for identifying misconceptions. This approach utilizes the Certainty of Response Index (CRI) in conjunction with answers to multiple choice questions.”

**能支持的结论**：①CRI 与选择题答案**联合**使用；②目的是识别误区。

**不能支持的结论**：CRI 的计算式、分档、阈值、样本、统计方法——**摘要一个字都没写**。B2-A 的 `literature-review.md` 正确地没有写这些，本轮复核确认。

**对本项目的关键提醒**（规范 T06 明确要求）：CRI 的核心思想是“答错本身不构成误区证据，需要第二个信号区分‘不知道’与‘确信地错’”。这个思想可以借，但**CRI 的第二个信号是学习者自报确定度**，而本项目 `LearningAttemptSubmission` 明确不接受学习者自报（`types.ts:416` 注释）。因此：

- 可以借：`insufficient_evidence` 与 `misconception_present` 必须分开。
- 不能借：让学习者给自己的答案打确定度。
- 本项目的替代“第二信号”是**作答原文中的关键表现**（`misconception_signature` 证据组 + `verbatim_quote`），这是一个**可被服务端校验**的信号，而不是自报。

---

## 5. 重点研究问题的回答

规范 T06 §8 列出五个重点问题。逐个回答，并标明证据等级。

### 5.1 ECD：Student / Evidence / Task Model 及推断关系

**全文级**（L10）。三层不是三个并列的清单，而是一条**推断链**：

```text
Student Model（要判断什么：θ 与 p(θ)）
        ↓  Task Model 定义在什么条件下能观察到（work product + TM 变量）
        ↓  Evidence Model · evaluation component：表现 → observable variable 的值
        ↓  Evidence Model · measurement component：值 → 对 SM 的信念更新
```

三者必须**共同设计**（行 1208–1211），不能只改一层。替代解释必须由任务设计预先排除（行 806–808、1676–1678）。

**对本项目的映射**（这是本项目的映射，不是 ECD 原文断言）：

```text
冻结误区目标（SM 侧）
        ↓
诊断计划：指标 + 证据组（EM · evaluation 侧）
        ↓
验证题（TM 侧）
        ↓
作答评价 + 引文资格（推断执行）
```

**上一轮的表述需要修正一处**：B2-A 说 ECD 三层“只有二手摘要级证据”。本轮读到全文后，三层的定义、两个部件的分工、替代解释原则都能落到原文。**但**“如何用统计模型做 measurement”这一块，本项目仍然不采用（无校准数据）。

### 5.2 Two-tier：答案层与理由层如何联合区分误区

**摘要级**（L02/L03；L04/L05 未重新核查）。能确定的是：

- 双层题的第一层是结论、第二层是理由，**只有两者都正确才算正确**（L03 摘要未直接写这句，但 L07 全文 p.994–995 明确复述了这一规则：“Students' answers to each item were considered correct when both the correct choice and reason are given”）。
- 因此“结论对、理由错”在双层题里是**一个独立可判定的状态**，不是“半分”。

**对本项目的映射**：`correct_understanding` 不能只看结论；必须有**理由层的证据**（必要正确理解证据组）。这正是 A1 把“任意一个正确指标 supported = 正确理解”改掉的原因。

**证据等级说明**：双层题的**具体构造方法**（如何从访谈提炼 distractor、如何配对选项）本轮只有 L07 的二手复述，没有 L02/L03 原文。因此契约**不**复用其构造方法，只复用“结论与理由必须联合判定”这一结构原则。

### 5.3 CRI：“不知道”与“确信地错误”

**摘要级**（L06）。摘要只有一句，见 §4.3。**本轮不能复述 CRI 的任何计算细节**。

可以确定的思想：答错不足以判定误区；需要第二个信号。本项目**不采用**学习者自报确定度作为第二信号，理由：

1. `types.ts:416` 明确不接受学习者自报。
2. 自报确定度无法被服务端校验真伪。
3. L07 全文 p.996–999 记录了“信心层”的实际问题：三层题合并信心会高估，四层题拆分后更准但更重——这说明信心信号本身不廉价。

本项目的替代方案：**误区关键表现 + 原文引文**。这是可校验的信号，也是本轮 D17 的核心测试对象。

### 5.4 Diagnostic Instruments：适用场景

**全文级**（L07）。核心结论：

- 没有通用最优工具；访谈 53%、开放题 34%、选择题 32%、多层题 13%，各有所长（Table 1，p.991）。
- 组合优于单一（p.999–1000）。
- 多层题**不是默认形态**，且双层题存在“无法区分 lack of knowledge 与 misconception”的已知缺陷（p.995）。

**对本项目的直接约束**：不能假定所有学习任务都适合双层选择题；本项目的任务是**开放式作答**，因此只能借“结论 + 理由联合判定”的结构，不能借选择题的选项映射。这也是 `cross-domain-validation.md` 要按学科分别验证的原因。

### 5.5 LLM-Rubric：多维评价、人工对齐与可靠性

**全文级**（L14）。三条关键结论：

1. **不能直接问模型总评**：LLM 直接答 Q0 比常数基线还差（Table 1 row 2/3 vs row 6，p.13812）。必须先问细粒度维度，再由独立组件组合。
2. **对齐需要额外数据**：校准网络需要每位评分者在全部问题上的标注（p.13809）。本项目没有这种数据，因此**不做校准**，也不引入任何置信度数字。
3. **人类评分者本身不一致**：作者据此主张 “disagreement is not noise but signal”（p.13814）。因此验证数据集必须双人标注、歧义单列。

**不能等同的地方**：LLM-Rubric 评的是**文本质量/用户满意度**，不是“某条具体误区是否仍存在”。两者的证据结构不同：文本质量没有“必须引用的原文片段”，误区诊断有。因此本轮只借其**结构**（分维度、独立组合、不信任模型总评），不借其**方法与成本模型**。

---

## 6. 六篇文献对设计的具体影响（逐条可追溯）

| # | 设计决定 | 依据 | 等级 |
| --- | --- | --- | --- |
| 1 | 诊断计划必须区分必要/辅助正确证据与误区关键证据 | L10 行 806–808（替代解释必须排除）；L07 p.994–995（结论与理由联合） | 全文 |
| 2 | `correct_understanding` 要求必要证据组**全部**满足 | L07 p.994–995；L10 行 1857（evaluation 只产出观察值，不能折成“差不多对”） | 全文 |
| 3 | `misconception_present` 优先于普通正确性 | L07 p.994（选对≠理由对）；L04 摘要（教学成功后仍残留误区，B2-A 记录） | 全文 + 摘要 |
| 4 | verdict 由服务端从逐指标判定推导，不采信模型自报 | L14 Table 1（直接问总评不可靠） | 全文 |
| 5 | 证据必须能落到作答原文（`verbatim_quote`） | L10 行 818–832（证据资格必须逐次建立）；L07 p.995（题目措辞可能造成假阳性） | 全文 |
| 6 | 同义概括与模型推断不单独支持确定诊断 | L10 行 818–832（资格由评估者建立，不由被评者声明） | 全文 |
| 7 | `insufficient_evidence` 是一等状态 | L06 摘要（答错不足以判定误区）；L07 p.995（lack of knowledge 与 misconception 必须分开） | 摘要 + 全文 |
| 8 | 计划绑定题型，跨题型复用被拒绝 | L07 p.999–1000（按目的选工具） | 全文 |
| 9 | 不引入学习者自报信心 | `types.ts:416`；L07 p.996–999（信心层的实际问题） | 代码 + 全文 |
| 10 | 验证计划必须双人标注、歧义单列 | L14 p.13814–13815 | 全文 |
| 11 | 不引入诊断置信度数值 | L14 p.13809（校准需要评分者数据，本项目没有） | 全文 |
| 12 | 计划语义质量必须单独评估，不能靠 JSON 校验 | L10 行 1208–1211（三层必须协调）；L07 p.995（工具本身可能无效诊断） | 全文 |

---

## 7. 仍然存在的文献缺口

1. **三篇原始方法论文献没有全文**（L02/L03/L06）。双层题的构造方法与 CRI 的计算细节在本轮仍是摘要级。任何写成“Treagust 方法要求……”或“CRI 阈值是……”的表述都是越界。
2. **没有一篇是“LLM 诊断指定误区”的研究**。L12–L14 是 LLM 评分/评价，L01–L08 是纸笔诊断工具。因此“LLM 能否可靠判定某条误区仍存在”在本轮**没有任何直接文献支持**。
3. **没有编程教育或语言教育的误区诊断文献**。L02–L08 全部是科学教育（化学/生物/物理/光学）。跨领域适用性只有机制论证与实验证据（`cross-domain-validation.md`），没有文献证据。
4. **L01/L04/L05/L08/L09/L11/L12/L13 未重新核查**。它们沿用 B2-A 的摘要级记录；本轮没有新增全文，也没有推翻原记录。

---

## 8. 结论

1. **三篇全文已读**，且都是正式版本；三篇不可得，已按 `FULL_TEXT_UNAVAILABLE` 记录完整尝试路径。
2. 全文级证据支持本轮最重要的三项设计：必要/辅助证据分离（L10）、结论与理由联合判定（L07）、总判断不能由模型直接给出（L14）。
3. 三篇不可得的文献**没有阻碍**契约设计：它们提供的是“为什么需要第二信号”“为什么诊断工具要按目的选”，这两点已由 L07 全文与 L06 摘要支持。
4. 本轮不声称“文献证明了候选机制有效”。文献只支持**结构选择**，不支持**可靠性**；可靠性必须由真实模型实验确定。

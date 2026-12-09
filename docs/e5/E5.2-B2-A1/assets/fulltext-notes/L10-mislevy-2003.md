# 全文阅读笔记：Mislevy, Steinberg & Almond (2003)

- 文献编号：L10（A1 编号，见 `literature-fulltext-review.md` §1）
- 版本：`On the Structure of Educational Assessments`, CSE Technical Report 597, May 2003，UCLA/CSE，72 页。
- 获取方式：ERIC `ED480557` 的官方 PDF（`https://files.eric.ed.gov/fulltext/ED480557.pdf`），981,486 字节，`%PDF-` 头校验通过，`pdftotext -layout` 抽出 3,388 行。
- 与期刊版的关系：这是 `10.1207/s15366359mea0101_02`（*Measurement: Interdisciplinary Research and Perspective* 1(1), 3–62）的技术报告版。**本轮读的是技术报告版，不是期刊排版版**。
- 定位约定：这是 ERIC 的扫描版，双栏 OCR 使页脚的两个编号（报告页码与 ERIC 帧号，恒差 4）在文本流中错位，**单凭文本无法可靠还原每一段的印刷页码**。因此下文一律用「§章节名 + 原文引句 + `pdftotext -layout` 行号」定位，可逐条复核。
- 证据等级：**全文**。

## 1. 论文研究的问题

教育评价如何把“学生在少数具体情境下说的话、做的事、做出来的东西”与“他们一般性地知道什么、能做什么”连接起来。作者的主张是：这条连接是一张**推断之网**（web of inference），必须被显式设计，而不是隐含在分数里。

> “In educational assessment, we observe what students say, do, or make in a few particular circumstances, and attempt to infer what they know, can do, or have accomplished more generally. A web of inference connects the two.”（Abstract，行 134–137）

## 2. 提出的具体机制

三个模型 + 一套论证结构：

| 模型 | 定义位置 | 内容 |
| --- | --- | --- |
| Student Model（SM） | §The Student Model，行 1219–1235 | 一个（或向量）参数 θ 与联合分布 p(θ)，是“关于学生的信念”的形式化载体，不是学生本身 |
| Task Model（TM） | §Task Models，行 1483–1520 | 设计对象：规定 work product 的形式，以及一组 task-model variables（刺激材料、指令、帮助、工具等特征及其取值范围） |
| Evidence Model（EM） | §Evidence Models，行 1830–1860 | 两个部件：**evaluation component**（从单次表现中抽取 observable variables 的规则，原文称 “task-level scoring”，行 1857）与 **measurement component**（把 observable variables 写成 SM 的似然，§The Measurement Component，行 2017–2022） |

论证结构借 Toulmin：Claim（C）— Data（D）— Warrant（W）— Backing（B）— Alternative（A）— Rebuttal（R）（§The Structure of Arguments，行 602–760，Figure 2 与 Figure 3）。

## 3. 机制如何连接输入、判断与结果

原文顺序：SM 变量定义“要判断什么” → TM 变量定义“在什么条件下能观察到” → EM 的 evaluation 部件把表现转成 observable variable 的值 → EM 的 measurement 部件把值转成对 SM 的信念更新。

关键句（行 1229–1231）：“Student-model variables are the bridge between substantive claims and the statistical machinery used to accumulate evidence.” 即：**没有 SM 变量，观察无法变成关于学生的陈述**。

另一句（行 1857）：“The evaluation component of an evidence model might be called task-level scoring.” 这直接对应本项目“普通评分”的位置：它属于 evaluation component，只负责把表现转成观察值，不负责诊断结论。

第三句（行 1208–1211）：“In practice, the models for a given assessment are not constructed sequentially but jointly, generally iteratively … Design decisions for the various models must be coordinated from the start for an assessment to embody a complete and coherent argument.” 说明三层必须协调，不能只改其中一层。

## 4. 使用的数据或实验

无实证实验。这是框架性论文，例子来自语言评价（阅读/写作）与 PADI 潜水认证。作者自称这是 design framework（Abstract）。

## 5. 如何评价诊断效果

不适用。但论文给出两条与“评价质量”直接相关的原则：

1. **替代解释必须被排除**（行 806–808）：“A well-designed protocol for gathering data addresses important issues in its interpretation, such as making sure the right kinds and right amounts of data are obtained, and heading off likely or pernicious alternative explanations.” TM 变量的作用之一就是 “heading off an alternative explanation of performance”（§Task Models）。原文的具体例子：当话题知识不是考查目标时，应把 topical knowledge demand 设为 low，“so it won't be an alternative explanation of poor performance”（行 1676–1678，TM 变量表）。
2. **评估者有两项不同职责**（行 818–832）：建立共同论证中证据的资格（“Establishing the credentials of the evidence in the common argument”，行 821），以及识别不适用该共同论证的个体（“Detecting individuals for whom the common argument does not hold”，行 829）。

## 6. 适用边界

- 是设计语言，不是可直接运行的算法。测量部件用 Rasch/IRT 举例，但明确说 CTT、IRT、因子分析、潜在类别模型都只是 Bayes net 的特例（行 1265–1277）。
- 依赖“领域理论 + 统计模型”两类 backing；本项目没有统计校准数据，只能使用前一类。
- 论文假定评价者能事先确定 task model 与 evidence model；对本项目而言，这两者由生成模型提案，因此**语义正确性没有保证**。

## 7. 可用于本项目的思想

1. **三段分离**：要判断什么（SM 侧）／什么观察算证据（EM-evaluation 侧）／什么任务能引出观察（TM 侧）。本项目映射为：冻结误区目标 → 诊断计划（指标 + 证据组）→ 验证题。B2-A 的四段链由此获得原文依据。
2. **替代解释要显式排除**：这是本轮“必要证据组”设计的直接依据。一条作答没提到内层共享，既可能是“不理解”，也可能是“答得不完整”——计划必须能区分这两者，否则就是把不完整当错误。
3. **evaluation component 只产出观察值**：支持“普通评分只算分、诊断单独判定”的分离，而不是让一个分数兼任两职。
4. **逐次资格检查**：支持每次诊断都重新校验计划、题目、作答、引文身份，而不是信任一次性的全局假设。
5. **三层必须协调**：计划、题目、评分三者的字段必须同时设计；这解释了为什么 A1 要同时修改计划结构与判定规则，而不能只改一边。

## 8. 不适合直接迁移的部分

- 概率化的 measurement component（似然、Bayes 更新、条件独立假设）。本项目没有校准数据，A1 明确禁止引入任何置信度数值。
- Bayes net 形式化。把诊断做成概率图模型需要参数估计，超出本轮范围，也没有数据支持。
- 报告里的 Rasch 公式与 IRT 例子只用于说明“测量部件长什么样”，不能作为本项目的实现规格。

## 9. 对本轮诊断契约的具体影响

| 契约元素 | 来自本文的依据 | 落点 |
| --- | --- | --- |
| 计划必须区分“必要”与“辅助”证据 | 替代解释必须被排除（行 806–808、1676–1678） | `DiagnosticEvidenceGroup.purpose` 三值 |
| 缺证据必须是一等状态，不能折成分数 | evaluation component 只产出观察值（行 1857） | `insufficient_evidence` |
| 每次诊断都要重验身份与版本 | 逐次资格检查（行 818–832） | 八项服务端校验 |
| 诊断标准在出题时冻结 | SM/TM/EM 必须共同设计（行 1208–1211） | 计划随 `question_version` 冻结 |
| 题型是任务层变量 | TM 变量定义可观察条件（行 1483–1520） | 计划携带 `question_kind` |

**一句话结论**：ECD 给的是“为什么必须有诊断计划、为什么计划必须能排除替代解释”，不是“计划里写什么字段”。字段设计仍由本项目决定，且必须靠实验验证。

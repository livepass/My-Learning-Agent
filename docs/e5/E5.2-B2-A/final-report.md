# E5.2-B2-A 最终报告

审查对象：`4c21b7e4777951f46935b4df03ce8595f17102de`（`origin/main`，同提交同 tree `0bf68209`）。
本轮性质：审查 + 设计，**不改生产代码**（`Production files changed = 0`）。

本报告按规范 §18 的五个问题组织。所有结论都能落到具体源码行、实验编号或文献编号；不能落到的，标注为未验证。

---

## 18.1 当前系统实际具备什么能力？

### (1) 已经具备的普通评分能力 — 有，且稳定

| 能力 | 位置 | 证据 |
| --- | --- | --- |
| 闭合的评分契约（模型只产出判定，不产出分数） | `scoring.ts:112`、`contracts.ts:101` | `scoring.test.ts:74` |
| 服务端从 rubric 权重重算 `result` 与 `score` | `contracts.ts:118-129` | D01–D10 十种作答的分数均可复算 |
| 四态作答评价 + 四态条目判定 | `types.ts:238`、`types.ts:423` | A01/A02 |
| 逐条解释文本（上限 4,000 字符） | `contracts.ts:113` | A02 |
| 作答快照冻结、截断与提示等级取最大 | `record-store.ts`、`answer-service.ts` | `existing-evidence-boundary.md` §2.1–2.2 |
| 证据权重 = 类型 × 提示 × 置信 × 间隔 | `evidence.ts:73-79` | A11 |
| 评分失败可重试，attempt 阶段机完整 | `answer-service.ts` | `answer_saved → … → completed` / `evaluation_failed` |

一句话：**它能稳定回答“这份作答在冻结 rubric 上得几分、每条为什么”。**

### (2) 已经具备的隐式诊断能力 — 部分具备，但只在自由文本里

| 能力 | 现状 |
| --- | --- |
| 判断“输出正确但解释错误” | **部分**：只有当 rubric 恰好把“解释”拆成独立条目时才可分（D02 → `partial 0.5`）；否则被总分吞掉（A07） |
| 判断“答错且体现指定误区” | **未实现**：D06 与 D07 产生完全相同的证据 `{application, incorrect, 0}`，只有 `criteria[].explanation` 措辞不同（A08） |
| 判断“回答信息不足” | **部分**：存在 `unknown`，但由模型自由触发，无任何服务端规则；D09（只给输出）被压成 `partial 0.25`（A10） |
| 判断“使用提示后答对不算独立掌握” | **契约具备，生产不触发**：`HINT_WEIGHT` 存在且正确，但全仓无 exposure 写入者，`hint_level` 恒 0（A11） |

这些能力都以**自由文本 + 一个标量分数**的形式存在，不可解析、不可校验、不可冻结。规范 §7 的判定口径适用于此：记为 `UNSTRUCTURED_DIAGNOSTIC_CAPABILITY`（E05 三种自然扩展形态全部 422）。

### (3) 已经具备的结构化专项诊断能力 — 没有

- 评分 Prompt **不读取**冻结的 `repair_target`：`scoring.ts:68` 的签名里没有它，`answer-service.ts:314` 调用时也不传。E04 实测：M1 与 M2 两个独立误区环境下，评分 Prompt 逐字节相同，长度 `[928, 928]`，`target_section: false`。
- 评分输出 schema **不接受**任何诊断字段：顶层、条目内、嵌套子对象三种写法全部 `422 invalid_assessment`（E05）。
- 持久化层 **无** 诊断字段：`ValidatedLearningAssessment` 与公开投影都没有（A17、`sessions.ts:1446-1460`）。
- 生成侧虽然有 `<<<MISCONCEPTION` 注入块，但**没有任何结构承载“这条误区应如何被诊断”**（Q04/Q06）。

### (4) 尚未具备的能力

1. 让评分模型知道本次要验证哪条误区。
2. 用结构化字段表达“本条作答支持 / 反驳了哪一项误区表现”。
3. 区分“未观察到误区”与“已获得误区被纠正的证据”。
4. 表达“证据不足”（现有 `unknown` 会被用于此，但语义不同，且会抹掉已得证据）。
5. 把诊断结果冻结成可版本化、可复核、可跨题比较的对象。
6. 判断“提示辅助下的正确”是否具备诊断资格（生产路径上完全不可见）。
7. 把诊断结果安全地交给 B3 而不误推进误区状态（当前靠“证据不带 id”这一隐式保护）。

---

## 18.2 哪些不足已经得到验证？

三项已确认缺陷。每项都给出问题描述、代码位置、复现实验、观察结果、影响。**未达到“确认缺陷”标准的，单列在 §18.2.4，不混入。**

### 18.2.1 缺陷 1：评分链不知道自己在验证哪条误区

- **问题描述**：B1 已把 `MisconceptionRepairTarget` 冻结到 `LearningQuestion`，但评分阶段既不读取它，也不在 Prompt 中体现。评分模型看到的只有题干、rubric、参考答案、作答。
- **代码位置**：`apps/learning-agent/src/learning/scoring.ts:68`（`buildScoringPrompt` 签名无 target）；`apps/learning-agent/src/learning/answer-service.ts:314`（只传 `question` 与 `answer`）。
- **复现实验**：E04 —— 在 M1（浅拷贝递归复制）与 M2（浅拷贝后改嵌套列表不影响原列表）两个**独立身份**的误区环境下（各自的 `misconception_id`、概念、课程），用同一道题、同一份作答分别评分。
- **观察结果**：`scoring_prompts_identical: true`，`scoring_prompt_lengths: [928, 928]`，`target_section: false`（`assets/diagnostic-experiments/contract-level/e04-comparison.json`）。
- **影响**：任何“本次作答是否表明 M1 仍存在”的判断只能靠 rubric 文本间接传达；而 rubric 由生成模型自由撰写，服务端不保证它包含误区维度（Q04/Q06/Q11/Q15）。这是 B2 需要新结构的最直接原因。

### 18.2.2 缺陷 2：正确输出 + 错误解释只能被“折分”，不能被“命名”

- **问题描述**：总分是 rubric 覆盖度，无法表达“结论对、机制错”这一独立状态；答错但错在别处与答错且体现目标误区也无法区分。
- **代码位置**：`contracts.ts:124-129`（加权覆盖度）；`contracts.ts:118-120`（`result` 由条目判定汇总）；公开投影 `server/routes/sessions.ts:1446-1460`（无诊断字段）。
- **复现实验**：E01A/B/C 与 D02、D06、D07（全部经真实 HTTP 路由 + 真实评分链）。
- **观察结果**：E01A `correct 1` / E01B（相同正确输出 + M1 式解释）`partial 0.5` / E01C `incorrect 0`；D06（答错 + 明说“递归复制”）与 D07（答错 + “列表是值类型”）均为 `incorrect 0`，证据对象完全相同。
- **影响**：B3 拿到的是一个 0.5 或 0，无法判断“M1 仍在”；同一分数也可能来自“输出错但机制对”。规范要求的“禁止将所有错误答案归因于冻结误区”在当前系统上既不能执行、也不能违反——因为它根本不携带归因。

### 18.2.3 缺陷 3：提示通路与误区联动在生产中都是断的

- **问题描述**：两套已设计好的保护在生产路径上从未执行：提示会降低证据权重；只有显式关联的可靠修复检查才能改变误区状态。
- **代码位置**：`record-store.ts` 无 exposure 写入方法（23 个 store 方法中无写入者，`exposures: []` 仅在 `create` 初始化）；`evidence-adapter.ts` 不产出 `misconception_id`（`:31` 的第六项要求）；`state-engine.ts:269` 因此 `if (!evidence.misconception_id) return false;` 恒成立。
- **复现实验**：D01–D10 + X01–X04 共 19 次真实持久化；E03 契约探针。
- **观察结果**：19/19 用例 `hint_level: 0`、`misconception_status_after: "active"`，包括完全正确的 D01。E03 的契约半边证明 `answer_revealed || hint_level === 3 → "exposure"`、`hint_level > 0 → "guided_recall"` 的映射本身正确，只是输入端无数据。
- **影响**：B2 若假设“提示会被记录并降权”，就会设计出永远不会触发的保护。B2 必须把“独立性”留在 B3，而不是自己重建一套提示判定（见 `cross-domain-design.md` §1）。

### 18.2.4 未确认为缺陷（避免把理论风险写成缺陷）

| 事项 | 为什么不算缺陷 |
| --- | --- |
| 提示导致作答虚高 | 生产无提示，不可复现。机制存在，属潜在风险（R04） |
| 模型编造引文 | 当前 `explanation` 不进入任何结构化字段，因此不构成“错误诊断”，只是“不可用的诊断”。列为 B2 契约必须新增的保护（R06） |
| `evaluator_confidence = 0.8` 系统性低估 | 无校准数据，无法判断偏高还是偏低。它只是一个统一折减，不写成缺陷（A13、R07） |
| 参考答案错误 | 现有 rubric 分条判定的路径不依赖参考答案完全正确（R02）；属内容质量问题，不是诊断契约问题 |
| 题型是标签而非约束 | 是能力不足，但它是“生成约束缺失”（Q02），不是诊断能力缺陷；B2 不修它 |
| 历史题目的诊断兼容 | 是设计约束，不是缺陷（`diagnostic-contract-design.md` §6） |

---

## 18.3 最终推荐什么机制？

| 要求 | 内容 |
| --- | --- |
| **推荐机制** | 出题时冻结诊断计划 + 评分时双通道分离（`candidate-comparison.md` §4.1：C 的冻结结构 + B 的评分分离，作为一个机制） |
| **对应解决的问题** | 缺陷 1（计划与题目一起进入评分 Prompt 的 `<<<DIAGNOSTIC_PLAN` 分区，并携带 `misconception_id`）；缺陷 2（诊断 verdict 独立于 `result`/`score`，`correct_understanding` 不被折分掩盖）；缺陷 3（不重建提示判定，独立性留给 B3） |
| **文献依据** | ECD 三层（L09/L10，摘要级）、two-tier 诊断（L02–L05）、概念清单与 CRI（L06/L08）、assistance dilemma（L11）、rubric-guided LLM 评分（L12/L13/L14）。逐条映射见 `implementation-plan.md` §3 与 `literature-review.md` §3。编号修正：本行早先版本把 ECD 写成 L01/L02、把 CRI 写成 L09、把 assistance dilemma 写成 L10/L11，与 `literature-review.md` §1 总表不符；已按总表更正。全文复核见 `docs/e5/E5.2-B2-A1/literature-fulltext-review.md` |
| **关键数据契约** | `MisconceptionDiagnosticPlan`（`diagnostic_version: "d1"`，correct / misconception 两侧指标、`required_evidence`、结构性与语义性证据不足条件）与 `MisconceptionDiagnosis`（4 态 verdict + 逐指标 `supported`/`contradicted`/`not_observed` + 引文）。全文见 `diagnostic-contract-design.md` §2 |
| **模块连接方式** | 14 条边、每条九字段，见 `information-flow-design.md` E1–E14；图见 `assets/diagrams/01–04`。关键：生成侧新增一条边（target → plan），评分侧新增一条边（plan → Prompt 分区），持久化侧新增一个可选字段 |
| **生产修改范围** | `implementation-plan.md` 14 项。改：`question-generator.ts`（计划 schema + Prompt 分区）、`question-service.ts`（校验与冻结）、`contracts.ts`（诊断校验）、`scoring.ts`（Prompt 分区 + 双通道解析）、`answer-service.ts`（装配）、`record-store.ts`（可选字段）、`types.ts`（类型）、`sessions.ts`（公开投影）。**明确不改**：`evidence-adapter.ts`、`state-engine.ts`、`repair-target.ts`、`evidence.ts` |
| **预计验证方式** | `real-model-evaluation-plan.md`：48 样本（4 领域 × 2 误区 × 6 作答）、E0/E1/E2 对照、6 项分类指标 + 6 项过程指标 + 2 条红线指标、题目质量七条。**本轮未执行**，因此不承诺任何精度阈值 |

机制的边界（与 B3 的分工）：B2 只回答“本次作答支持什么判断”，不回答“误区在学习者画像里是否已修复”。`correct_understanding ≠ resolved`；`misconception_present` 必须有引文与指标依据；模型输出不得直接改状态。

---

## 18.4 是否有必要开展下一阶段？

**有必要，且范围应保持最小。**

判断依据：

1. 现有机制**不具备**结构化专项诊断能力（§18.1(3)），缺口是结构性的：三处断点分别在 Prompt、Schema、联动层（`assets/diagrams/02-scoring-chain.md`），不是“加一个字段”能补上的。
2. 缺口有**真实证据**：E04（Prompt 逐字节相同）、E05（三种扩展形态全部 422）、D06/D07（不可区分）、D09（证据不足被压成 0.5 倍部分分）。不是理论推断。
3. 候选机制有**依据**：文献 14 篇覆盖五个方向，11 篇摘要级、3 篇仅书目，未据后者陈述任何机制细节。
4. 但候选机制**未经验证**：真实模型是否可靠、生成模型能否产出合格计划、一次调用能否稳定产出两份结果，全部为 `NOT_VERIFIED`。

因此建议：**进入 E5.2-B2 最小生产实现评审**，而不是直接实现。实现前应完成两件事：由独立方审查本设计（规范 §20 的要求）；决定是否先做一次小规模真实模型试跑，以降低“一次调用产出两份结果”的返工风险（`acceptance-matrix.md` §2 末行）。

不建议的做法：直接复用现有机制（能力不足已证实）；同时上 A/B/C 三个候选（语义互斥，见 `candidate-comparison.md` §4.4）。

---

## 18.5 最终状态

```text
E52_B2A_REVIEW_PASS
DIAGNOSTIC_CONTRACT_READY
READY_FOR_E52_B2_IMPLEMENTATION_REVIEW
```

三条同时成立，含义不同：

- `E52_B2A_REVIEW_PASS`：G01–G25 全部 `PASS`（`acceptance-matrix.md` §4）。
- `DIAGNOSTIC_CONTRACT_READY`：契约草案完整（计划 / 结果 / 逐指标判定 / 联合结果 / 引文规则 / 版本兼容），可作为下一阶段实现输入。
- `READY_FOR_E52_B2_IMPLEMENTATION_REVIEW`：设计可供独立审查；**不等于**批准实现，也不等于机制已验证。

**不采用** `E52_B2A_HYPOTHESIS_NOT_CONFIRMED`（不足已有代码位置 + 受控实验证据）与 `E52_B2A_VERIFICATION_INCOMPLETE`（15 份交付文档与 217 份实验产物齐全，见 §19.3）。

**明确不作的主张**：本报告不主张“诊断机制已验证”“能可靠识别 M1”“已通过生产验收”。规范禁止将尚未实现的候选机制登记为已通过生产验收。

---

## 19. 交付与提交回执

### 19.1 Git

| 项 | 值 |
| --- | --- |
| Branch | `research/e52-b2-diagnostic-assessment-design` |
| 基线 | `4c21b7e4777951f46935b4df03ce8595f17102de`（tree `0bf68209cc318d9f5b18ad104b09e68bd5b3e386`） |
| Commit SHA | `34482f80106e95accb8a45225270fe54c571890f` |
| Git Tree SHA | `a9534ba9e722d8149c6a7ae08e760ce03999851e` |
| 说明 | 上述 SHA 指向证据提交本身；本文件记录 SHA 的这一行由随后的绑定提交写入（提交无法自引用自身 SHA） |
| Production files changed | **0** |
| PR / main | 未创建 PR，未修改 `main`，未自动合并 |

`git status --short` 在本轮开始与结束时都只有两项：

```text
?? docs/e5/E5.2-B2-A/
?? scripts/e52-b2a-diagnostic-experiments.mts
```

### 19.2 审查过的源码

生成链：`question-generator.ts`、`question-service.ts`、`question-request.ts`、`repair-target.ts`、`contracts.ts`、`record-store.ts`、`server/routes/sessions.ts`、`action-context.ts`、`branch-edit-guard.ts`、`memory/learner/types.ts`。

评分链：`scoring.ts`、`contracts.ts`、`answer-service.ts`、`evidence-adapter.ts`、`record-store.ts`、`server/routes/sessions.ts`、`state-engine.ts`、`memory/learner/types.ts`。

前端呈现：`PracticeQuestionCard.tsx`、`web/src/api/learning.ts`。

符号定位原文在 `assets/source-trace/`（5 份）。

### 19.3 已完成的实验

D01–D10、E01–E05、X01–X04，共 22 个用例，全部驱动真实生产入口（HTTP 路由、record store、评分校验、证据适配、状态机），只有模型补全被替换为确定性 fixture。原始产物 217 份，在 `assets/diagnostic-experiments/`：

```text
results/               22
record-snapshots/      19
evidence-events/       19
provider-input/       100   （48 prompt + 48 request + 4 调用索引）
provider-output/       48
contract-level/         6
journal.json / summary.json / run.log
```

脚本：`scripts/e52-b2a-diagnostic-experiments.mts`（`tsx` 运行，`mkdtemp` 隔离目录，退出时带 realpath 守卫清理）。**全部为合成作答，无真实学习者数据。**

### 19.4 已审阅的文献

14 个来源，DOI 全部经 Crossref 核验；11 篇摘要级、3 篇仅书目（L01 Treagust 1986、L08 Hestenes 1992、L11 Koedinger & Aleven 2007）。五个方向：诊断性评价（L02/L06/L07）、ECD（L09/L10）、two-tier 诊断测验（L01–L05）、误区导向评价（L03/L04/L06/L07/L08）、rubric-guided LLM 评分（L12/L13/L14）。逐篇记录见 `literature-review.md` §2。

编号修正：本段早先版本把五个方向写成「L01/L02/L14、ECD（L02）、L03/L05、L06/L09、L12/L13/L14」，与 `literature-review.md` §1 总表不符（ECD 是 L09/L10，L14 是 LLM 评分而非诊断性评价）。已按总表更正；更正依据与逐篇全文复核见 `docs/e5/E5.2-B2-A1/literature-fulltext-review.md`。

如实声明：**没有任何一篇是“LLM 诊断指定误区”的研究**；ECD 三层细节为二手转述（无全文）；三篇仅书目者未据其陈述机制细节。

### 19.5 交付文档清单

```text
baseline-audit.md                    基线、边界、源码清单、构建与测试
existing-question-generation-audit.md  Q01–Q15 + 九节点信息流
existing-assessment-audit.md          A01–A18 + 三项确认缺陷
existing-evidence-boundary.md         快照 / 适配器 / 状态机 / B2-B3 边界
diagnostic-capability-experiments.md  D / E / X 全部用例与观察
literature-review.md                  14 篇文献与设计决策映射
candidate-comparison.md               A/B/C × 11 维度与选择理由
diagnostic-contract-design.md         契约草案、语义矩阵、引文规则、联合表
information-flow-design.md            E1–E14 九字段边表
cross-domain-design.md                提示、证据不足、跨领域
real-model-evaluation-plan.md         48 样本、E0/E1/E2、指标、题目质量
risk-register.md                      R01–R15
implementation-plan.md                14 项最小实现、不改清单、测试组
acceptance-matrix.md                  G01–G25 + 未验证事项单列
final-report.md                       本文件
```

布局说明：规范 §17 的目录树把 `provider-input/`、`record-snapshots/` 等画在 `assets/` 同级，实际落在 `assets/diagnostic-experiments/` 之下；规范允许按项目规范调整文件名与位置，此处按“原始产物按类别归档”组织。

### 19.6 验收状态

```text
G01–G25: 25 PASS / 0 FAIL / 0 NOT_VERIFIED / 0 BLOCKED
未验证事项: 8 项（acceptance-matrix.md §2）
```

25/25 只说明“该做的审查与设计都做了”，不说明设计正确，更不说明新机制有效。

---

## 20. 本轮到此为止

规范 §20 的七个硬停止条件逐条满足：知道现有机制能做什么（§18.1）、有实际证据证明诊断能力不足（§18.2）、完成文献审查（§19.4）、选出有依据的最小候选（§18.3）、完成信息传递设计（`information-flow-design.md`）、明确 B2/B3 边界（`existing-evidence-boundary.md` §3）、明确下一阶段的实现与验证方式（`implementation-plan.md` + `real-model-evaluation-plan.md`）。

本轮**未开始生产实现**，也未创建 PR。下一步由独立审查决定是否开展 E5.2-B2 最小生产实现。

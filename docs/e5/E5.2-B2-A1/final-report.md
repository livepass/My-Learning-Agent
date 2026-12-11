# E5.2-B2-A1 最终报告

审查对象：`4c21b7e4777951f46935b4df03ce8595f17102de`（`origin/main`，tree `0bf68209`）。
B2-A 研究基线：`02aed79f8842e2b9a4ec95d2c0a66a6822d6c248`（tree `39c5e005`）。
本轮性质：研究 + 设计 + 独立原型，**不改生产代码**（`Production files changed = 0`）。

本报告按规范 §16 的十五个问题组织。所有结论都能落到具体文档章节、实验编号、源码行或文献定位；不能落到的，标注为未验证。

---

## 1. 上一轮诊断状态规则为什么存在逻辑重叠？

因为四条规则被写成**并列谓词**，而不是**互斥分支**。

设 `C` = 至少一条正确指标 supported，`M` = 至少一条误区指标 supported。旧规则（`docs/e5/E5.2-B2-A/diagnostic-contract-design.md` §2.4）是：

| 规则 | 谓词 |
| --- | --- |
| `correct_understanding` | `C ∧ ¬M` |
| `misconception_present` | `M` |
| `partial_understanding` | `C ∧ M` |
| `insufficient_evidence` | `¬C ∧ ¬M` |

`C ∧ M` 同时满足 `misconception_present`（因为 `M`）与 `partial_understanding`（因为 `C ∧ M`）。这就是独立审查指出的重叠。

同源的两个问题：

1. **`correct_understanding` 只要求一条正确指标**，于是“只说对外层独立”也能判完整理解。
2. **引文规则没有进入判定谓词**，于是“有 supported 但无引文”会静默产生确定诊断。

复核记录见 `baseline-audit.md` §3.1–§3.2。

---

## 2. 最终如何构造互斥的决策规则？

**五级优先级阶梯，只依赖三个布尔量。**

```text
R1  输入与证据有效性 → 拒绝 / not_assessed / insufficient_evidence（空作答）
R2  signature_satisfied → misconception_present
R3  ¬signature ∧ all_required_satisfied → correct_understanding
R4  ¬signature ∧ ¬all_required ∧ positive_progress → partial_understanding
R5  其余 → insufficient_evidence
```

三个布尔量：`signature_satisfied`（关键误区证据组满足）、`all_required_satisfied`（全部必要正确证据组满足）、`positive_progress`（存在有资格的正面证据）。

互斥性来自结构，不来自枚举：

- R2 与 R3 的条件分别是 `S` 与 `¬S ∧ R`，互斥；
- R4 是 `¬S ∧ ¬R ∧ P`，与 R2、R3 互斥；
- R5 是 `¬S ∧ ¬R ∧ ¬P`，是剩余空间的补集；
- 四级并集 = 全集。

证明：

1. **布尔空间 8 行**，每行唯一 verdict（`assets/decision-tables/boolean-space.json`）。
2. **判定空间 64 行**，每行唯一 verdict、无拒绝（`assets/decision-tables/exhaustive-judgment-space.json`）。
3. **两条禁止的重叠直接查表**：`signature ∧ all_required` 的 4 行全部 `misconception_present`；`all_required ∧ ¬signature` 的 12 行全部 `correct_understanding`。
4. **非法输入**：9 类拒绝码 + 2 类降级，全部按预期。

完整规则见 `diagnostic-decision-rules.md`，可读决策表见 `decision-tables.md`。

---

## 3. 什么是必要正确理解证据？

**一组可观察指标，必须全部满足，才允许判 `correct_understanding`。**

结构上，它是 `purpose: "required_correct_understanding"` 的证据组。组内 `matching: "any"` 表示组内任一条指标满足即可（允许替代表达）；组间恒为 AND。

三个领域的具体定义：

| 领域 | 必要组 |
| --- | --- |
| 编程（浅拷贝） | `c_outer` 外层是新对象；`c_inner` 内层仍共享 |
| 概率统计 | `p_def` 条件概率定义（分母是条件事件）；`p_asym` 交换后分母改变 |
| 英语语法 | `e_time` 完成时连接过去与现在；`e_choice` 不可无条件互换 |

**为什么不能只写一条**：单条正确指标可能靠背结论得到。L07 全文 p.994 复述的 Tamir (1990) 结果（选对者未必能给出正确理由）是直接依据。

**为什么辅助证据不算**：`supporting` 组只提供 `positive_progress`，不参与 `all_required_satisfied`。D13 证明“只说明外层独立”落在 `partial_understanding`，不是 `correct_understanding`。

完整契约见 `required-evidence-contract.md` §1–§7。

---

## 4. 什么是指定误区关键证据？

**一条该误区特有的、由作答原文支撑的表现。**

结构上，它是 `purpose: "misconception_signature"` 的证据组。任一 signature 组满足即触发 `misconception_present`。

关键约束：

1. **必须是该误区特有的**，不能是“答错了”或“结果不对”。浅拷贝案例里，“由内层独立推出错误结果”（`m_derive`）**不进入** signature 组，因为它也可能来自“把赋值当浅拷贝”等其他错误。
2. **必须由 `verbatim_quote` 支撑**。`semantic_paraphrase` 与 `model_inference` 永远没有资格（D17-4、D17-6）。
3. **必须能通过子串校验**。引文不存在时降级，不触发（D17-3）。

三个领域的关键表现：

| 领域 | signature 指标 |
| --- | --- |
| 编程 | 明确认为浅拷贝把内层也复制成独立副本 |
| 概率统计 | 断言 P(A\|B) = P(B\|A) 对任意 A、B 成立 |
| 英语 | 断言两个时态可随时互换，或认为 “I have seen him yesterday” 正确 |

**容易混淆的错误不算关键证据**：概率统计的“分母写错”、英语的“把完成时归为过去时”都判 `insufficient_evidence`，不判 `misconception_present`。

---

## 5. 为什么不能将没有观察到误区等同于误区已纠正？

三层理由：

1. **语义上**：`not_observed` 是“作答没提到”，不是“作答否认了”。`contradicted` 才是“明确否认”。两者在契约里是不同的判定值，只有 `contradicted` 才算“否认”。
2. **证据上**：即使明确否认（`contradicted`），也不等于具备正确理解。D15 证明：作答“我知道浅拷贝不是深拷贝，内层对象不会被复制”落在 `insufficient_evidence`，因为它没有说明**为什么**。
3. **文献上**：L07 全文 p.995 复述的双层题缺陷——无法区分“缺乏知识”与“误区”；L05 摘要（B2-A 记录）的语境依赖——同一误区在不同语境下可能表现不同。一次未观察到不能推出不存在。

因此：

- `not_observed` 不产生 `positive_progress`；
- `contradicted` 也不产生 `positive_progress`（只把 `judgment === "supported" && provenance === "qualified"` 计入）；
- **R1 修正**：`positive_progress` 只认正确理解侧、属于必要或辅助正确证据组的 qualified `supported`；误区侧的 `supported` 同样不产生进展；
- 要判“已纠正”，必须有**必要正确理解证据**，不是“没有误区证据”。

`insufficient_evidence` 因此既不是正面证据，也不是负面证据。它不表示“误区消失”，也不表示“理解建立”。

---

## 6. 引文与模型语义概括分别具有什么资格？

| 形式 | 资格 | 能做什么 | 不能做什么 |
| --- | --- | --- | --- |
| `verbatim_quote`（子串校验通过） | **qualified** | 满足必要组、signature 组；在正确理解侧且属于正确证据组时计入 `positive_progress` | —— |
| `verbatim_quote`（不存在 / 超长） | none（降级） | 什么都不能 | 不能支持任何结论 |
| `semantic_paraphrase` | **weak** | 只作为记录保留，供人工复核 | 不满足任何组；不计入 `positive_progress`；不得带引文 |
| `model_inference` | **weak** | 同上 | 同上 |
| `not_observed` | none | 表示“没观察到” | 不得带引文（带了即拒绝） |

**资格由服务端判定，不由模型声明。** 模型只能提供 `judgment` / `form` / `quote`；`provenance` 由服务端写入。

**必须明确声明的能力边界**：子串校验只证明“引文来自这份作答”，**不证明“引文支持这个判断”**。D17-2 把这句话做成了可复现的用例：引文真实存在、模型读反了语义，服务端判成 `misconception_present`——一个错误的诊断，且服务端无法发现。

**`paraphrase` 与 `model_inference` 不能单独支撑任何确定诊断（R1 冻结）。** 它们不满足任何组，也不产生 `positive_progress`；R06 是定点检验：一条必要正确指标以 `semantic_paraphrase` 形式 supported，最终仍是 `insufficient_evidence`。

完整规则见 `evidence-provenance-contract.md`。

---

## 7. 如何保证诊断计划真正对应 B1 冻结的误区？

四道检查，全部在服务端：

| # | 检查 | 失败 |
| --- | --- | --- |
| 1 | `plan.misconception_id === repair_target.misconception_id` | 拒绝 `MODEL_MISCONCEPTION_ID` |
| 2 | `plan.question_id / question_version / question_kind` 与冻结题目一致 | 拒绝 `PLAN_QUESTION_MISMATCH` |
| 3 | `target_description_snapshot` 由服务端从 `repair_target.description` 写入，不信任模型 | 模型无写入权 |
| 4 | 计划在 `commitQuestion` 时与题目一起冻结，不可变 | —— |

**这四道只保证“身份与版本对应”，不保证“内容对应”。**

内容对应（指标是否真的描述了这条误区）无法自动校验，只能靠：

- 人工复核（`diagnostic-plan-quality.md` §2.2）；
- 第三层区分能力测试（同计划跑“完整正确”与“明确误区”，看 verdict 是否相反）；
- 真实模型实验的“计划不合格率”指标（`real-model-evaluation-plan.md` §5.2）。

**本轮不声称**计划内容与误区语义一致。这是 R16 风险，状态 `NOT_VERIFIED`。

---

## 8. 六篇全文研究对设计产生了哪些具体影响？

三篇全文、三篇不可得。具体影响：

| 文献 | 影响 | 落点 |
| --- | --- | --- |
| **L10 Mislevy et al. 2003（全文）** | 替代解释必须显式排除（行 806–808、1676–1678）→ 必要/辅助/signature 三组分离；evaluation component 只产出观察值（行 1857）→ 评分与诊断分离；逐次资格检查（行 818–832）→ 八项服务端校验 | `required-evidence-contract.md`、`evidence-provenance-contract.md` |
| **L07 Kaltakci Gurel et al. 2015（全文）** | 结论与理由必须联合判定（p.994–995）→ 必要组全部满足才判正确理解；答对≠理解（p.994）→ 混合证据判 `misconception_present`；工具按目的选（p.999–1000）→ 计划绑定 `question_kind`；信心层有实际问题（p.996–999）→ 不引入自报信心 | `diagnostic-decision-rules.md`、`cross-domain-validation.md` |
| **L14 Hashemi et al. 2024（全文）** | 直接问总评不可靠（Table 1，p.13812）→ verdict 只由服务端推导；人类评分者有分歧（p.13814）→ 双人标注 + 歧义单列；校准需要评分者数据（p.13809）→ 不引入置信度数值 | `diagnostic-contract-final.md` §2.1、`real-model-evaluation-plan.md` §2.4 |
| L02 Treagust 1988（摘要） | 诊断设计输入是具体误区，不是知识点 | 计划绑定 `misconception_id` |
| L03 Tan et al. 2002（摘要） | 双层题信度可低至 α=.68 → 不承诺精度阈值 | `real-model-evaluation-plan.md` §4.4 |
| L06 Hasan et al. 1999（摘要） | 答错不足以判定误区，需要第二信号；但本项目不用自报确定度 | `insufficient_evidence` 一等状态；第二信号改为原文引文 |

**三篇不可得的影响**：双层题的构造方法与 CRI 的计算细节仍是摘要级。契约只复用其结构原则（结论+理由联合、区分“不知道”与“错信”），不复用其方法。完整记录见 `literature-fulltext-review.md`。

---

## 9. D11–D17 得到了什么结果？

35 个用例，35 条断言，**全部通过**（`assets/diagnostic-experiments/summary.json`）。

| 实验 | 问题 | 结果 |
| --- | --- | --- |
| D11 | 明确回答“我不知道” | `insufficient_evidence`，无误区判断 |
| D12 | 完全无关回答 | `insufficient_evidence`，不归因为误区 |
| D13 | 只有辅助正确证据 | **`partial_understanding`**（不是 `correct_understanding`） |
| D14 | 正确 + 误区证据同时存在 | **`misconception_present`**，正确证据保留在 `satisfied_groups` |
| D15 | 明确否认误区但证据不全 | `insufficient_evidence`（否认 ≠ 理解） |
| D16 | 同一知识点 M1/M2 | 目标不可互换：M1 作答在 M1 下判误区，在 M2 下判证据不足；反之亦然 |
| D17 | 引文真实性八种情形 | 7 种按预期；**第 2 种（引文真、语义读反）判成 `misconception_present`，是已知能力边界** |

另有两组穷举：布尔空间 8 行、判定空间 64 行，各产生唯一 verdict。

**这些实验证明的是契约逻辑，不是模型能力。** 所有模型输出都是确定性 fixture。

R1 追加了 R01–R08（`E5.2-B2-A1-R1/assets/experiments/R01-R08.json`）与 15 条运行时 schema 用例，全部通过；D11–D17 在 R1 规则下重跑，verdict 与 A1 完全一致。

---

## 10. 最终推荐的数据契约是什么？

`diagnostic-contract-final.md`。

**计划**：

```ts
interface MisconceptionDiagnosticPlan {
	diagnostic_version: "d1";
	misconception_id: string;                 // 服务端写入
	target_description_snapshot: string;      // 服务端写入
	question_id: string;                      // 服务端写入
	question_version: string;                 // 服务端写入
	question_kind: "free_recall" | "application" | "transfer";
	correct_understanding_indicators: DiagnosticIndicator[];
	misconception_indicators: DiagnosticIndicator[];
	evidence_groups: DiagnosticEvidenceGroup[];
}
```

**结果**：

```ts
interface MisconceptionDiagnosis {
	diagnostic_version: "d1";
	misconception_id: string;
	question_id: string;
	question_version: string;
	attempt_id: string;          // 服务端写入
	answer_sha256: string;       // 服务端写入
	verdict: MisconceptionDiagnosisVerdict;
	judgments: DiagnosticJudgment[];
	basis: DiagnosisBasis;
	learner_summary: string;
}
```

**五态 verdict**：`correct_understanding` / `misconception_present` / `partial_understanding` / `insufficient_evidence` / `not_assessed`。

`not_assessed` 是“没有标准”的兼容状态，不是第五种认知结果。

---

## 11. 普通评分与专项诊断如何连接？

**同一次评分调用，两个独立结果。**

```text
评分 Prompt：现有四段（不变）+ <<<DIAGNOSTIC_PLAN 分区（仅带计划的题）
评分回复：  { result, feedback, criteria, judgments[] }   ← 没有 verdict
服务端：    validateAssessmentCandidate（现有，重算 result/score）
            qualifyJudgments → derive → verdictFromDerived（新增）
持久化：    assessment.result/score 与 assessment.diagnosis 并存
```

连接规则：

1. `verdict` 不参与 `score` 计算；`score` 不参与 `verdict` 推导。
2. 联合矩阵 20 种组合全部允许，只有 `incorrect × correct_understanding` 标 `inconsistent`。
3. `inconsistent` 不改变任何一方的值，只加标记供复核。

见 `diagnostic-contract-final.md` §5–§6、`decision-tables.md` §7。

---

## 12. 为什么该设计不会直接改变误区状态？

三条结构性保证：

1. **不写状态**：B2 只产出 `MisconceptionDiagnosis`，不调用任何状态机方法。`repairing` / `resolved` 仍由现有 `state-engine` 独占。
2. **不改适配器**：`evidence-adapter.ts` 明确不改，因此 `buildEvidenceFromAssessment` 仍然不产出 `misconception_id`；`state-engine.ts:269` 的 `if (!evidence.misconception_id) return false;` 仍然生效。
3. **语义写进契约**：`correct_understanding ≠ resolved`。契约里没有 `resolved` 这个值，也没有任何映射到它的规则。

`diagnostic-contract-final.md` §7 与 `implementation-plan.md` §12 都把这条列为不可越过的边界。

---

## 13. 真实模型验证需要怎样的人工标注？

`real-model-evaluation-plan.md` 的要点：

| 项 | 规定 |
| --- | --- |
| 规模 | 4 领域 × 2 误区 × 6 种回答 = 48 条 |
| 标注时机 | **先标后看**：标签在看到任何模型输出前定稿，记录时间戳与哈希 |
| 标注者 | 两人独立；分歧不强行统一，标 `ambiguous` 单列 |
| 不适合分类的样本 | 标 `unsuitable`，不进入主统计 |
| 标签依据 | 必须落到引文与计划指标，不能只写“我觉得” |
| 禁止 | 不得用模型输出反推标签 |
| 统计功效 | **48 条只是可行性验证，不具备统计功效**；每类平均 12 条，置信区间约 ±20 个百分点 |

指标分三类：

- **分类**：误区识别准确性、正确理解准确性、错误归因率、证据不足准确性、混淆矩阵；
- **过程**：引文准确性、降级率、paraphrase 比例、语义读反率、调用次数、延迟、token；
- **红线**：`insufficient_evidence → correct_understanding`、`misconception_present → correct_understanding`。

题目质量、计划质量、评分质量**分开报告**。

---

## 14. 最小生产实现具体需要修改哪些模块？

14 项，见 `implementation-plan.md` §2。核心：

| 模块 | 修改 |
| --- | --- |
| `learning/diagnostic-plan.ts`（新增） | 计划类型 + `validatePlan` |
| `learning/diagnostic-derive.ts`（新增） | `qualifyJudgments` + `derive` + `verdictFromDerived` |
| `question-generator.ts` | 生成 schema 增加计划字段 |
| `question-service.ts` | 计划校验 + 冻结 |
| `memory/learner/types.ts` | `diagnostic_plan?` / `diagnosis?` / `diagnoses[]` |
| `scoring.ts` | 诊断分区 + 解析 |
| `contracts.ts` | 诊断校验 |
| `answer-service.ts` | 装配与推导 |
| `record-store.ts` | 可选字段 + 重评追加 |
| `server/routes/sessions.ts` | 公开投影两个字段 |
| 前端两文件 | 分开呈现 |

**明确不改**：`evidence-adapter.ts`、`state-engine.ts`、`repair-target.ts`、`evidence.ts`、误区生命周期、掌握度/置信度/稳定性算法。

**必须先实测的三件事**：生成 `maxTokens`、评分 `maxTokens`、一次调用产出两份结果的稳定性。

---

## 15. 是否具备进入 B2 生产实现阶段的条件？

**具备“进入实现评审”的条件；不具备“直接进入生产实现”的条件。**

理由：

**具备的部分**

1. 四项逻辑问题全部修正，且修正有可执行证明（64 行判定表、35 条断言）。
2. 契约完整、冻结，可作为实现输入。
3. 文献缺口已如实披露（3 篇全文 / 3 篇不可得）。
4. 最小实现范围与不改清单明确。
5. 生产代码零改动。

**不具备的部分**

1. 没有任何真实模型结果。计划能否生成、一次调用能否稳定产出两份结果、引文降级率多高，全部未知。
2. 计划语义质量没有自动防线（R16）。
3. 引文“真但语义读反”没有防线（R21，D17-2 已复现）。
4. 48 样本不足以支持统计结论。

因此状态是 `READY_FOR_E52_B2_IMPLEMENTATION_REVIEW`，不是 `READY_FOR_PRODUCTION`。

---

## 15.1 R1 追加修正（`E5.2-B2-A1-R1`）

独立复核在 A1 的 `derive()` 里发现一处判定来源错误：`positive_progress` 由“任意一条 qualified `supported`”产生，**没有限定侧别**。后果是：一份没有任何正确理解证据、只体现了一条非关键误区表现的作答，会被判 `partial_understanding`。R01 是复现用例，A1 代码返回 `partial_understanding`，修正后返回 `insufficient_evidence`（`E5.2-B2-A1-R1/assets/experiments/a1-defect-reproduction.json`）。

R1 的修正范围与结论：

| 项 | A1 | R1 |
| --- | --- | --- |
| `positive_progress` 来源 | 任意一侧的 qualified `supported` | 仅正确理解侧、且属于必要/辅助正确组 |
| 审计字段 | 无 | `basis.positive_sources`（只能含正确侧 id） |
| 计划校验 | `validatePlan(plan: DiagnosticPlan \| undefined)` | `validatePlan(input: unknown)`，12 类运行时检查 |
| 定点用例 | 无 | R01–R08，每个用例带完整原始材料 |
| 断言数 | 35 | 57 |

**A1 的结论在 R1 之后仍然成立**，只有 `positive_progress` 的定义被收紧。64 行判定表的 verdict 分布不变（`misconception_present` 16 / `correct_understanding` 12 / `partial_understanding` 9 / `insufficient_evidence` 27），因为该表里的 `m_sig` 属于 signature 组，A1 与 R1 在该结构下行为一致；差异只在“误区侧指标不属于任何组”的情形，而该情形正是 R01 构造的。

R1 的最终状态为 `E52_B2A1_R1_PASS` / `DIAGNOSTIC_CONTRACT_FROZEN` / `READY_FOR_E52_B2_IMPLEMENTATION_REVIEW`，见 `E5.2-B2-A1-R1/final-report.md`。

---

## 最终状态

```text
E52_B2A1_REVIEW_PASS
DIAGNOSTIC_DECISION_RULES_FROZEN
DIAGNOSTIC_CONTRACT_READY
READY_FOR_E52_B2_IMPLEMENTATION_REVIEW
```

四条同时成立，含义不同：

- `E52_B2A1_REVIEW_PASS`：G01–G25 全部 `PASS`（`acceptance-matrix.md` §1）。
- `DIAGNOSTIC_DECISION_RULES_FROZEN`：五级阶梯 + 三个布尔量 + 64 行判定表，互斥性有结构性证明。
- `DIAGNOSTIC_CONTRACT_READY`：计划 / 结果 / 判定 / 依据 / 版本兼容完整，可作为实现输入。
- `READY_FOR_E52_B2_IMPLEMENTATION_REVIEW`：设计可供独立审查；**不等于**批准实现，也不等于机制已验证。

**不采用**：

- `E52_B2A1_CONTRACT_NOT_PASS`：四项逻辑问题全部有可执行修正与证明。
- `E52_B2A1_VERIFICATION_INCOMPLETE`：17 份文档、35 个用例、35 条断言、3 份决策表齐全；三篇不可得已按 `FULL_TEXT_UNAVAILABLE` 记录完整尝试路径。

**明确不作的主张**：

1. 不主张“诊断机制已验证”。
2. 不主张“能可靠识别 M1”。
3. 不主张“计划语义正确”。
4. 不主张“引文校验保证了诊断正确”。
5. 不主张“48 样本能支持统计结论”。

---

## 交付回执

### Git

| 项 | 值 |
| --- | --- |
| Branch | `research/e52-b2-diagnostic-assessment-design` |
| 基线 | `4c21b7e4777951f46935b4df03ce8595f17102de`（tree `0bf68209`） |
| B2-A 研究基线 | `02aed79f8842e2b9a4ec95d2c0a66a6822d6c248`（tree `39c5e005`） |
| Commit SHA | `2cff6c6b318c1507a710e5fda07b60a633ccc90d` |
| Git Tree SHA | `060d0c85cf56d0cb999bd5830d3cc5c265198efd` |
| 说明 | 上述 SHA 指向证据提交本身；本文件记录 SHA 的这一行由随后的绑定提交写入（提交无法自引用自身 SHA） |
| Production files changed | **0** |
| PR / main | 未创建 PR，未修改 `main` |

### 全文实际阅读的论文

```text
3 篇全文：
  Mislevy, Steinberg & Almond (2003)  CSE TR-597 / ERIC ED480557
  Kaltakci Gurel, Eryilmaz & McDermott (2015)  EURASIA 11(5) 989–1008
  Hashemi et al. (2024)  ACL 2024, 13806–13834

3 篇 FULL_TEXT_UNAVAILABLE：
  Treagust (1988)  IJSE 10(2) 159–169
  Tan et al. (2002)  JRST 39(4) 283–301
  Hasan, Bagayoko & Kelley (1999)  Physics Education 34(5) 294–299
```

### 完成的诊断实验

```text
D11 D12 D13 D14 D15 D16 D17
+ 布尔空间 8 行 + 判定空间 64 行
+ 11 个非法输入用例
= 35 个用例 / 35 条断言 / 0 失败
```

### 决策表测试结果

```text
boolean-space.json           8 行，每行唯一 verdict
exhaustive-judgment-space   64 行，每行唯一 verdict，无拒绝
  misconception_present     16
  correct_understanding     12
  partial_understanding      9
  insufficient_evidence     27
joint-matrix.json           20 行，仅 1 行标 inconsistent
```

### 最终契约

`diagnostic-contract-final.md`。

### 验收状态

```text
G01–G25: 25 PASS / 0 FAIL / 0 NOT_VERIFIED / 0 BLOCKED
未验证事项: 10 项（acceptance-matrix.md §2）
```

### 交付文档

```text
baseline-audit.md                  T01 基线审计 + 四项问题复核
diagnostic-decision-rules.md       T02 互斥判定阶梯
required-evidence-contract.md      T03 必要/辅助证据 + 三领域案例
evidence-provenance-contract.md    T04 证据资格
diagnostic-plan-quality.md         T05 计划语义质量三层
literature-fulltext-review.md      T06 文献全文复核
diagnostic-experiment-results.md   T07 D11–D17 结果
decision-tables.md                 T08 完整决策表
diagnostic-contract-final.md       T09 最终契约
candidate-design-revision.md       T10 B+C 重评估（14 问）
information-flow-revision.md       T10 信息流修正
cross-domain-validation.md         T03 跨领域
real-model-evaluation-plan.md      T11 验证计划
implementation-plan.md             T10 落地
risk-register.md                   R16–R28
acceptance-matrix.md               G01–G25
final-report.md                    本文件
```

### 原型与产物

```text
prototype/diagnostic-core.mts      纯函数原型（判定 + 资格 + 校验）
prototype/fixtures.mts             确定性 fixture
prototype/run-experiments.mts      实验运行器

assets/diagnostic-experiments/D11-D17.json   35 用例完整记录
assets/diagnostic-experiments/summary.json   汇总
assets/decision-tables/*.json                 3 份决策表
assets/contract-tests/assertions.json         35 条断言
assets/fulltext-notes/*.md                    3 篇全文笔记
assets/git/*                                  基线证据
assets/diagrams/*.md                          3 张文本图
```

---

## 本轮到此为止

规范 §18 的十个硬停止条件逐条满足：

1. 诊断状态规则互斥（§2，64 行证明）。
2. 必要正确证据与误区关键证据明确（§3–§4）。
3. 引文资格与模型概括资格明确（§6）。
4. 诊断计划有可检查的语义约束（`diagnostic-plan-quality.md` 三层，且明确不声称自动校验语义）。
5. 六篇文献完成或披露限制（§8，3 全文 / 3 不可得）。
6. D11–D17 完成（§9）。
7. 最终数据契约冻结（§10）。
8. B3 职责边界明确（§12）。
9. 生产实现范围明确（§14）。
10. 不存在尚未解决的核心逻辑矛盾（四项问题全部有修正与证明）。

**本轮未开始生产实现，也未创建 PR。** 下一步由独立审查决定是否开展 E5.2-B2 最小生产实现评审。

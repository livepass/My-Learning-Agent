# 诊断数据契约设计（T07）

本文件把 T06 选定的机制（冻结诊断计划 + 与普通评分分离的诊断结果）写成一份**候选契约草案**。它不是生产接口，不在本轮实现，也不得被当作已经验收的机制。

三条贯穿全文的原则：

1. **身份只有一处权威。** 误区身份来自 B1 冻结的 `MisconceptionRepairTarget`（`memory/learner/types.ts:159-172`），诊断契约不生成第二个 `misconception_id`，不改 `concept_id` / `course_id`。
2. **诊断判断只描述这一次作答。** `MisconceptionDiagnosis` 是“本次回答支持的判断”，不是画像里的长期生命周期。`correct_understanding` 不等于 `resolved`。
3. **缺证据就说缺证据。** `insufficient_evidence` 是一等状态，不能被压成 `partial`（现有系统正是这么做的：D09 → 0.25）。

---

## 1. 是否需要规范 §10.1 的全部字段

规范给出的起点有五个字段。逐个判断“是否真的需要”，而不是照抄：

| 字段 | 是否需要 | 理由 |
| --- | --- | --- |
| `diagnostic_version` | **需要** | 计划随题目冻结，重评必须用同一版本；没有版本就无法回答“这次诊断用的是哪套标准” |
| `correct_understanding_indicators` | **需要** | 只定义“误区长什么样”会让诊断退化为“找错误说法”；必须同时给出正确理解的观察点，才能区分“没提误区”与“真的理解了” |
| `misconception_indicators` | **需要** | 这是 `misconception_present` 的唯一合法依据 |
| `required_evidence` | **需要，但形式要改** | 规范给的是数组；若做成自由文本列表，服务端无法校验“本次是否覆盖了必需项”。改为**引用 indicator_id 的集合**（见 §2.4） |
| `insufficient_evidence_conditions` | **需要，但应机器可判** | 规范给的是 `string[]`。纯自然语言条件无法被服务端执行，只能当提示。本草案把它拆成两类：可由服务端判定的**结构性条件**（如“作答为空”“未观察到任何 indicator”）与只能由模型报告的**语义条件**（如“作答自相矛盾”），并分别落在不同字段 |

结论：五个字段都保留，但 `required_evidence` 与 `insufficient_evidence_conditions` 必须结构化，否则“服务端校验”无从谈起。

---

## 2. 契约草案

### 2.1 指标

```ts
/** 一条可观察的指标。id 在计划内唯一，被判定与必需证据引用。 */
interface DiagnosticIndicator {
	/** 短标识，与 rubric 的 criterion_id 同一字符集，避免两套 id 规范。 */
	indicator_id: string;
	/** 一句话说明“什么样的表述算观察到这条指标”。面向模型，也面向人工复核。 */
	description: string;
	/**
	 * 该指标属于哪一侧。冗余但必要：单个数组混放时，
	 * 模型容易把“正确理解指标”当成“误区指标”来判。
	 */
	side: "correct_understanding" | "misconception";
}
```

计划里保留两个数组而不是一个带 `side` 的数组，理由是校验与阅读都更直接：`correct_understanding_indicators` 非空且 `misconception_indicators` 非空，是一条一眼可查的结构约束。

### 2.2 计划

```ts
interface MisconceptionDiagnosticPlan {
	/** 计划形态版本；bump 需要新读者。与 target_version 分开。 */
	diagnostic_version: "d1";
	/**
	 * 计划所针对的误区身份快照。必须与 LearningQuestion.repair_target
	 * 的 misconception_id 一致；服务端在冻结前比对，不一致则拒绝。
	 * 这是“身份连续”的可校验锚点，不是第二套身份。
	 */
	misconception_id: string;
	/** 计划作者：由生成模型提案，服务端校验后冻结。 */
	authored_by: "question_generation";
	correct_understanding_indicators: DiagnosticIndicator[];
	misconception_indicators: DiagnosticIndicator[];
	/** 必须至少观察到其中一条，诊断才可能成立。引用 indicator_id。 */
	required_evidence: string[];
	/** 服务端可判定的结构性拒绝条件。 */
	structural_insufficient_conditions: StructuralInsufficientCondition[];
	/** 只能由模型报告的语义性拒绝条件（自由文本，供模型判断，不由服务端执行）。 */
	semantic_insufficient_conditions: string[];
}
```

`structural_insufficient_conditions` 的封闭枚举（本轮建议值，不是定稿）：

```ts
type StructuralInsufficientCondition =
	| "answer_empty"          // 去空白后为空
	| "answer_below_min_chars" // 低于服务端下限
	| "no_indicator_observed"  // 所有 indicator 都是 not_observed
	| "required_evidence_missing"; // required_evidence 中的 id 全部未观察到
```

这四条都能由服务端在拿到模型判定后独立复核，不依赖模型自述。

### 2.3 诊断结果

```ts
type MisconceptionDiagnosisVerdict =
	| "correct_understanding"
	| "misconception_present"
	| "partial_understanding"
	| "insufficient_evidence"
	/**
	 * 历史题目（或生成时未产出计划）的显式状态。
	 * 不得退化为 insufficient_evidence —— 两者语义不同：
	 * 前者是“没有标准”，后者是“有标准但证据不够”。
	 */
	| "not_assessed";
```

四个规范状态之外**增加一个 `not_assessed`**，理由写在 §2.8。这是对规范的一处偏离，必须显式披露。

```ts
interface MisconceptionDiagnosis {
	diagnostic_version: "d1";
	/** 复述身份，便于持久化后无需回查题目；服务端从 repair_target 写入，不信模型。 */
	misconception_id: string;
	question_id: string;
	question_version: string;
	verdict: MisconceptionDiagnosisVerdict;
	/** 逐指标判定。必须覆盖计划里的全部 indicator，且 id 不得越界。 */
	judgments: DiagnosticJudgment[];
	/** 一句话给学习者看的说明；不得包含指标 id、内部枚举或题目答案。 */
	learner_summary: string;
}
```

### 2.4 逐指标判定

```ts
interface DiagnosticJudgment {
	indicator_id: string;
	judgment: "supported" | "contradicted" | "not_observed";
	/**
	 * 作答原文中的引文。可选：not_observed 时通常为空。
	 * 服务端必须验证它是作答的子串（见 §3）。
	 */
	answer_evidence?: string;
	/** 引文不是逐字原文时，模型必须明确标注这是概括，而不是伪装成引文。 */
	evidence_form?: "verbatim" | "paraphrase";
}
```

三个状态与两个数组的语义矩阵（这是整个契约的核心，必须写死）：

| 指标侧 | `supported` 的含义 | `contradicted` 的含义 | `not_observed` 的含义 |
| --- | --- | --- | --- |
| correct_understanding | 作答体现了这条正确理解 | 作答明确反对它 | 作答没提到 |
| misconception | **作答体现了这条误区** | 作答明确否认它 | 作答没提到 |

因此：

- `misconception_present` 要求**至少一条 misconception 侧指标为 `supported`**，且带引文（§3）。仅有“答错”不够。
- `correct_understanding` 要求**所有 misconception 侧指标都不是 `supported`**，且**至少一条 correct 侧指标为 `supported`**。
- `partial_understanding` 是“两侧各有 supported”，或“correct 侧部分 supported 且存在 contradicted 的 misconception 指标”。
- `insufficient_evidence` 是“没有任何 misconception 侧 `supported`，也没有任何 correct 侧 `supported`”。

这套判定规则**由服务端实现，不由模型决定**。模型只填 `judgments[]`；`verdict` 若由模型给出，服务端必须按上述规则重算并比对，不一致即视为无效输出（与现有 `contracts.ts:118-120` 重算 `result` 的做法同构）。

---

## 3. 引文的三条硬规则

规范 §10.3 要求研究引文的六个问题。逐条回答：

| 问题 | 本轮设计 |
| --- | --- |
| 引用片段是否实际存在于原始作答 | **必须存在。** 服务端执行 `answer.includes(answer_evidence)`（逐字比较，不做归一化）。不通过 → 该条 judgment 降级为 `not_observed`，并记一次 `quote_mismatch` 计数用于验证统计 |
| 是否允许同义概括 | **允许，但必须标注。** `evidence_form: "paraphrase"` 时服务端不要求子串匹配，但该判定在 B3 侧只能作为弱证据。默认值：模型不写 `evidence_form` 视为 `verbatim` |
| 如何区分原文证据与模型推断 | 靠 `evidence_form`；同时 `answer_evidence` 长度上限（建议 200 字符）迫使模型引用具体片段，而不是整段复述 |
| 未找到相关表达时如何处理 | 模型填 `not_observed`，不填 `answer_evidence`；**不得编造引文**。服务端对 `not_observed` + 有引文的组合直接判无效 |
| 如何限制引用长度 | `MAX_EVIDENCE_CHARS = 200`（草案值，需在实现阶段用真实作答长度分布校准） |
| 是否存在隐私泄露风险 | 引文来自学习者自己的作答，回显给本人不构成新泄露；但它会被写进记录与可能的日志。因此：`answer_evidence` 不进入 `logger` 输出，持久化时与 `attempt.answer` 同等级保护 |

**为什么必须做子串校验**：E05 已经证明模型可以“看起来合理地”写出诊断解释（D02 的 feedback 就近似正确描述了 M1），但没有任何机制验证它引用的内容真实存在。不做校验，`DiagnosticJudgment` 就只是“一段看似合理的诊断解释”，规范明确禁止把它当作已验证证据。

---

## 4. 普通评分 × 专项诊断的联合结果

规范 §10.4 的六种组合，逐条给出“是否允许 / 如何校验 / 如何展示”。

约定：普通评分 `result ∈ {correct, partial, incorrect, unknown}`（现有类型，不改）；诊断 `verdict` 见 §2.3。

| # | 普通评分 | 诊断 | 是否允许 | 校验规则 | 学习者看到什么 |
| --- | --- | --- | --- | --- | --- |
| 1 | correct | correct_understanding | **允许，且是理想情形** | 诊断侧至少一条 correct 指标 supported；misconception 侧无 supported | “答对了，而且解释是对的。” |
| 2 | correct | misconception_present | **允许，且是最重要的一格** | misconception 侧至少一条 supported + 引文；不要求普通评分一致（E01B 就是 0.5，不是 correct） | “结论对，但解释里仍然有这条误解。”——**不得**显示为“已修复” |
| 3 | correct | insufficient_evidence | **允许** | 所有指标 not_observed，或作答过短 | “答案对，但没看到能判断理解程度的解释。” |
| 4 | incorrect | misconception_present | **允许** | 同 #2 | “这题答错了，而且正是这条误解导致的。” |
| 5 | incorrect | insufficient_evidence | **允许** | 结构性条件成立 | “这题答错了，但看不出是不是这条误解。” |
| 6 | partial | partial_understanding | **允许** | 两侧各有 supported | “部分理解。” |
| 7 | partial | correct_understanding | **允许但少见** | correct 侧 supported、misconception 侧无 supported，而 rubric 因其他条目扣分（例如格式、漏答次要要求） | “理解是对的，但答案还不完整。” |
| 8 | correct | partial_understanding | **允许但需警惕** | correct 侧部分 supported，且存在 contradicted 的 misconception 指标 | “结论对，解释只对了一半。” |
| 9 | incorrect | correct_understanding | **理论上矛盾，实际可能** | 例如答非所问但恰好说了正确机制；服务端不拒绝，但打 `inconsistent` 标记供复核 | 展示普通评分结果，诊断降级为“需人工复核” |
| 10 | partial / incorrect | not_assessed | **允许**（历史题目） | 无计划 | 不显示任何诊断文案 |

三条额外规则：

1. **两个结果不互相覆盖。** `verdict` 不参与 `score` 计算，`score` 也不参与 `verdict` 推导。E05 的教训是：一旦让二者互相折抵，就无法再拆开。
2. **矛盾组合（#9）不由服务端静默裁决。** 服务端只标记 `inconsistent`，保留双方原值；是否采信留给 B3 与人工复核。
3. **面向学习者的文案必须分开呈现。** 不能出现“综合得分 0.5，诊断：误区仍存在”这种把两者混成一句的表述；设计规范（`design.md`）要求的状态展示由 UI 层负责，本契约只提供两个独立字段。

---

## 5. 计划与 rubric 的关系

二者**并行，不互相替代**：

| | rubric | 诊断计划 |
| --- | --- | --- |
| 回答的问题 | 这次作答有多好 | 这次作答支持什么认知判断 |
| 输出 | `criteria[].judgment` → `score` | `judgments[]` → `verdict` |
| 是否影响掌握度 | 是（现有证据链） | 否（B2 不写状态） |
| 是否冻结 | 是（`question_version`） | 是（`question_version` + `diagnostic_version`） |
| 谁生成 | 生成模型，服务端校验结构 | 生成模型，服务端校验结构 + 身份一致 |

不允许让 rubric 的某一条“兼任”诊断指标（这是候选 A 的做法，已在 T06 否决）。允许二者描述同一件事（例如 rubric 的“内层共享”条目与计划的 `shared_inner_list` 指标），但它们是两份独立判定，不要求一致；不一致时以诊断侧为准做诊断，以 rubric 侧为准算分。

---

## 6. 版本与兼容

| 情形 | 行为 |
| --- | --- |
| 题目有 `repair_target` 且有计划 | 正常诊断 |
| 题目有 `repair_target` 但无计划（历史题目） | `verdict: "not_assessed"`，不调用诊断分支，不改评分 Prompt |
| 题目无 `repair_target` | 不进入诊断路径（`question-service.ts:222-227` 已保证普通题不携带目标） |
| 计划版本升级 | 旧题目保留旧 `diagnostic_version`；诊断结果记录当时版本；不回溯重算 |
| 重新评分 | 必须使用与首次相同的计划版本与 `question_version`；`attempt.answer` 不可变（`types.ts:455`），因此重评的事实基础不变 |
| 重评结果不同 | 保留两份诊断（见 `information-flow-design.md` §4.4），不覆盖；`evaluation_attempts` 已记录调用次数 |

**不允许**在计划缺失时“按 `repair_target.description` 现场生成计划”。那会退回候选 B 的不稳定状态，且让历史题目在两次评分间得到不同标准。

---

## 7. 这份契约明确不做什么

1. 不定义 B3 的资格规则（阈值、权重、是否需要多题一致）。
2. 不写误区状态机（`repairing` / `resolved` 仍由现有 `state-engine` 独占）。
3. 不定义掌握度、置信度、稳定性。
4. 不定义 UI 文案与布局（只规定“两个结果分开呈现”）。
5. 不引入概率或置信度数字。规范 §6.4 的 `RUBRIC_EVALUATION_CONFIDENCE = 0.8` 是启发式先验，本轮不新增任何未经校准的数字；若未来需要“诊断置信度”，必须先有真实标注实验，不能凭空给一个 0.9。
6. 不承诺模型能可靠产出计划或判定。本契约只保证“如果模型给出判定，它必须满足什么结构”；可靠性由 `real-model-evaluation-plan.md` 测量。

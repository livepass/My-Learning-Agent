# 最终诊断数据契约（T09）

本文件是冻结的候选契约。它取代 B2-A 的 `diagnostic-contract-design.md` 作为实现输入；B2-A 的旧文件保留作历史记录，不覆盖。

契约的三个不变式：

1. **身份只有一处权威**：误区身份来自 B1 冻结的 `MisconceptionRepairTarget`，诊断契约不生成第二个 `misconception_id`。
2. **诊断只描述这一次作答**：`correct_understanding` **不等于** `resolved`；B2 不写任何误区状态。
3. **缺证据就说缺证据**：`insufficient_evidence` 是一等状态，不被压成 `partial`。

---

## 1. MisconceptionDiagnosticPlan

```ts
interface MisconceptionDiagnosticPlan {
	/** 计划形态版本；bump 需要新读者。与 target_version 分开。 */
	diagnostic_version: "d1";
	/** 计划针对的误区身份。必须与 repair_target.misconception_id 一致。 */
	misconception_id: string;
	/** 服务端写入的误区描述快照，供人工复核与 Prompt 渲染；不信任模型。 */
	target_description_snapshot: string;
	/** 计划绑定的题目与版本。服务端比对，不一致拒绝。 */
	question_id: string;
	question_version: string;
	/** 题型是任务层变量；跨题型复用会让证据组失去意义。 */
	question_kind: "free_recall" | "application" | "transfer";

	correct_understanding_indicators: DiagnosticIndicator[];
	misconception_indicators: DiagnosticIndicator[];

	/** 证据组：定义“什么算完整理解”与“什么算关键误区证据”。 */
	evidence_groups: DiagnosticEvidenceGroup[];
}
```

### 1.1 DiagnosticIndicator

```ts
interface DiagnosticIndicator {
	indicator_id: string;       // ^[a-z0-9][a-z0-9_]{0,47}$
	side: "correct_understanding" | "misconception";
	description: string;        // 一句话说明“什么样的表述算观察到”
}
```

### 1.2 DiagnosticEvidenceGroup

```ts
interface DiagnosticEvidenceGroup {
	group_id: string;
	purpose:
		| "required_correct_understanding"
		| "supporting_correct_understanding"
		| "misconception_signature";
	indicator_ids: string[];
	matching: "any" | "all";
}
```

硬约束（`validatePlan` 实现）：

| 约束 | 说明 |
| --- | --- |
| `required_*` / `supporting_*` 只能引用 correct 侧指标 | 否则“必要正确理解组”可被误区指标满足 |
| `misconception_signature` 只能引用 misconception 侧指标 | 同上 |
| 一个指标只属于一个组 | 防止同一指标进入冲突组 |
| ≥1 个 `required_correct_understanding` 组 | 否则无法定义“完整理解” |
| ≥1 个 `misconception_signature` 组 | 否则永远无法判 `misconception_present` |
| `MAX_INDICATORS = 12`，`MAX_GROUPS = 8` | 防止模型用海量指标淹没判定 |

### 1.2.1 运行时校验（R1 新增，不可省略）

上述硬约束**必须在运行时对 `unknown` 执行**，不能只依赖 TypeScript 静态类型。计划的两个来源都不可信：生成模型返回的 JSON、以及持久化读回的历史记录。`null as DiagnosticPlan` 在编译期完全合法，只在运行时才暴露。

`validatePlan(input: unknown)` 至少覆盖 12 类情形，且每类都有对应的拒绝用例：

| # | 情形 | 结果 |
| --- | --- | --- |
| 1 | `null` / `undefined` | `INVALID_PLAN` |
| 2 | 数组而不是对象 | `INVALID_PLAN` |
| 3 | 字段类型非法（如 `misconception_id: 12345`） | `INVALID_PLAN` |
| 4 | 未知字段 | `INVALID_PLAN` |
| 5 | 组 `purpose` 非法枚举 | `INVALID_PLAN` |
| 6 | `matching` 非法 | `INVALID_PLAN` |
| 7 | 字符串超长（description / id / misconception_id） | `INVALID_PLAN` |
| 8 | 指标 id 重复 | `INVALID_PLAN` |
| 9 | 组引用不存在的指标（悬空） | `INVALID_PLAN` |
| 10 | 组目的与指标侧别不一致（跨侧引用） | `INVALID_PLAN` |
| 11 | 缺少必要组 / 缺少 signature 组 | `INVALID_PLAN` |
| 12 | 正确理解指标不属于任何组（死指标） | `INVALID_PLAN` |

第 12 类是本轮补充的：一条正确指标若不在任何组里，它永远不参与判定，却会让计划看起来覆盖了它。这属于“结构合法但语义虚假”，必须在冻结前拦下。用例见 `E5.2-B2-A1-R1/assets/contract-tests/schema-tests.json`（S01–S15）。

**校验只证明结构合法，不证明计划有诊断价值。** 语义有效性仍由 `diagnostic-plan-quality.md` §2 的三层检查与人工复核负责。

### 1.3 字段来源与权威

| 字段 | 来源 | 是否信任模型 |
| --- | --- | --- |
| `diagnostic_version` | 服务端常量 | 否 |
| `misconception_id` | 服务端从 `repair_target` 写入 | **否**（模型提案的值若不一致即拒绝） |
| `target_description_snapshot` | 服务端从 `repair_target.description` 写入 | 否 |
| `question_id` / `question_version` / `question_kind` | 服务端从冻结题目写入 | 否 |
| `correct_understanding_indicators` / `misconception_indicators` | 模型提案 | 结构校验 + 人工复核 |
| `evidence_groups` | 模型提案 | 结构校验 |

**服务端在冻结前做的四件事**：结构校验、身份一致、版本绑定、字段来源覆盖。它**不做**语义校验（见 `diagnostic-plan-quality.md` §2.2）。

---

## 2. MisconceptionDiagnosis

```ts
interface MisconceptionDiagnosis {
	diagnostic_version: "d1";
	/** 服务端从 repair_target 写入；模型值不采用。 */
	misconception_id: string;
	question_id: string;
	question_version: string;
	/** 诊断绑定的作答身份与内容指纹。 */
	attempt_id: string;
	answer_sha256: string;

	verdict: MisconceptionDiagnosisVerdict;
	/** 逐指标判定。必须覆盖计划里的全部指标。 */
	judgments: DiagnosticJudgment[];
	/** 推导依据，便于复核与统计。 */
	basis: DiagnosisBasis;

	learner_summary: string;
}
```

### 2.1 verdict

```ts
type MisconceptionDiagnosisVerdict =
	| "correct_understanding"
	| "misconception_present"
	| "partial_understanding"
	| "insufficient_evidence"
	| "not_assessed";   // 无计划（历史题目）；不是第五种认知结果
```

`verdict` **由服务端从 `judgments` 推导**，不接受模型自报。模型若自报且与推导不一致，整份输出拒绝（`VERDICT_MISMATCH`）。

### 2.2 DiagnosticJudgment

```ts
interface DiagnosticJudgment {
	indicator_id: string;
	judgment: "supported" | "contradicted" | "not_observed";
	/** 四种证据形式；只有 verbatim_quote 可以有资格。 */
	form: "verbatim_quote" | "semantic_paraphrase" | "model_inference" | "not_observed";
	/** 服务端判定的资格：qualified / weak / none。 */
	provenance: "qualified" | "weak" | "none";
	/** 仅 verbatim_quote 且校验通过时存在。 */
	quote?: string;
	/** 资格判定说明（降级原因），供复核。 */
	qualification: string;
}
```

**关键**：`provenance` 由服务端写入，模型不能声明。模型只提供 `judgment`、`form`、`quote`。

### 2.3 DiagnosisBasis

```ts
interface DiagnosisBasis {
	signature_satisfied: boolean;
	all_required_satisfied: boolean;
	positive_progress: boolean;
	satisfied_groups: string[];
	unsatisfied_required_groups: string[];
	/** R1 新增：真正产生 positive_progress 的指标 id，只可能来自正确理解侧。 */
	positive_sources: string[];
}
```

这三个布尔量是 verdict 的**唯一输入**，因此互斥性可以在布尔空间里穷举证明（见 `diagnostic-decision-rules.md` §3）。

**`positive_progress` 的来源被契约限定（R1）**：只有正确理解侧、属于必要或辅助正确证据组、且资格为 qualified 的 `supported` 才能把它置为 true。误区侧的 `supported` 不参与。`positive_sources` 是该定义的审计字段：它必须为空或只含正确侧指标 id；任何一条误区侧 id 出现在这里都说明实现违反了契约。原始检验见 `E5.2-B2-A1-R1/assets/experiments/R01-R08.json` 与 `assets/decision-tables/exhaustive-judgment-space.json`。

---

## 3. 判定阶梯（冻结）

```text
R1  输入与证据有效性
      无计划 → not_assessed
      计划非法 / 题目或版本不匹配 / attempt 不匹配 / 输出结构非法
          → rejected（不产生 verdict）
      作答为空 → insufficient_evidence
R2  signature_satisfied            → misconception_present
R3  ¬signature ∧ all_required      → correct_understanding
R4  ¬signature ∧ ¬all_required ∧ positive_progress → partial_understanding
R5  其余                            → insufficient_evidence
```

完整规则与证明见 `diagnostic-decision-rules.md`。证据组语义见 `required-evidence-contract.md`。资格规则见 `evidence-provenance-contract.md`。

**冻结的六条推论**（实现与评审按此逐条核对）：

| # | 结论 | 依据 |
| --- | --- | --- |
| F1 | `positive_progress` 只能来自正确理解侧；误区侧 `supported` 不驱动 `partial_understanding` | §2.3 `positive_sources`；R01 |
| F2 | 只有 `required` 全部满足才是 `correct_understanding`；单条必要指标不足 | §1.2、§3 R3；R02 / R05 |
| F3 | signature 证据优先于任何数量的正确证据 | §3 R2；R04 |
| F4 | `paraphrase` / `model_inference` 不能单独支撑确定诊断 | §2.2 `provenance`；R06 |
| F5 | 没观察到误区 ≠ 误区已纠正；`insufficient_evidence` 不是“已改善” | §7；R08 |
| F6 | `correct_understanding` ≠ `resolved`；诊断不直接修改学习者状态 | §7；不变式 2 |

---

## 4. 版本与兼容

| 情形 | 行为 |
| --- | --- |
| 题目有 `repair_target` 且有计划 | 正常诊断 |
| 题目有 `repair_target` 但无计划（历史题目） | `verdict: "not_assessed"`；不调用诊断分支；评分 Prompt 不变 |
| 题目无 `repair_target` | 不进入诊断路径（`question-service.ts:222-227` 已保证普通题不携带目标） |
| 计划版本升级 | 旧题目保留旧 `diagnostic_version`；诊断记录当时版本；不回溯重算 |
| 重新评分 | 必须使用同一份计划与同一 `question_version`；`attempt.answer` 不可变 |
| 重评结果不同 | 保留两份诊断，不覆盖；首次诊断始终可读 |
| 计划缺失时 | **不允许**“按 `repair_target.description` 现场生成计划”——那会退回候选 B 的不稳定状态 |

### 4.1 `diagnostic_version` 与 `target_version` 的区别

| 版本 | 管什么 | 谁写 |
| --- | --- | --- |
| `target_version: 1`（B1） | 误区身份的快照形态 | 服务端 |
| `diagnostic_version: "d1"` | 诊断计划与诊断结果的形态 | 服务端常量 |

两者独立升级。`target_version` 变化不影响已冻结的计划；`diagnostic_version` 变化要求新读者，旧计划按旧版本解释。

---

## 5. 与普通评分的关系

**两者独立，互不覆盖。**

| | 普通评分 | 专项诊断 |
| --- | --- | --- |
| 回答的问题 | 这次作答在 rubric 上有多好 | 这次作答支持什么认知判断 |
| 输出 | `result` / `score` / `criteria[]` | `verdict` / `judgments[]` |
| 是否影响掌握度 | 是（现有证据链） | **否**（B2 不写状态） |
| 是否冻结 | 是（`question_version`） | 是（`question_version` + `diagnostic_version`） |
| 谁生成 | 评分模型，服务端校验结构并重算 | 评分模型给观察，**服务端推导 verdict** |

`verdict` 不参与 `score` 计算；`score` 不参与 `verdict` 推导。

---

## 6. 联合呈现

`jointView(ordinary, verdict)` 的规则：

| 普通 | 诊断 | 允许 | 标记 |
| --- | --- | --- | --- |
| correct | misconception_present | 是 | 不矛盾（“结论对、解释错”） |
| correct | insufficient_evidence | 是 | 不矛盾 |
| incorrect | correct_understanding | 是 | **`inconsistent`**（方向相反，保留双方原值供复核） |
| 任意 | not_assessed | 是 | 无诊断可组合 |
| unknown | 任意 | 是 | 普通分不可用 |
| 其余 | 其余 | 是 | 不矛盾 |

`inconsistent` **不改变任何一方的值**，只加标记。是否采信留给 B3 与人工复核。

---

## 7. B3 边界

```text
B2 只回答：本次作答支持什么判断。
B3 才回答：这些判断是否具备形成正式误区修复证据的资格。
```

具体地：

| B2 做 | B2 不做 |
| --- | --- |
| 产出 `verdict` 与 `judgments` | 不推进误区状态（`repairing` / `resolved`） |
| 记录 `misconception_id` 与 `diagnostic_version` | 不定义资格阈值、权重、多题一致性 |
| 提供可读的诊断历史 | 不修改 `evidence-adapter.ts` / `state-engine.ts` |

**`correct_understanding ≠ resolved`。** 这条写进契约，不是文档注释。

**诊断不直接修改学习者状态。** B2 只产出 `verdict` 与 `judgments`，不调用 `state-engine`、不写 sidecar、不改变 `repairing` / `resolved`。任何状态推进都必须由 B3 依据自己的资格规则，从诊断记录重新判断。

**没观察到误区，不等于误区已纠正。** `insufficient_evidence` 只说明这次作答没有提供判断依据。把“这次没说出来”当作“已经改好”，会让 B3 在没有证据的情况下推进状态；契约因此把这两件事分开：`insufficient_evidence` 既不是正面证据，也不是负面证据。

---

## 8. 明确不做

1. 不定义 B3 的资格规则（阈值、权重、是否需要多题一致）。
2. 不写误区状态机（`repairing` / `resolved` 仍由现有 `state-engine` 独占）。
3. 不定义掌握度、置信度、稳定性。
4. 不定义 UI 文案与布局（只规定“两个结果分开呈现”）。
5. 不引入概率或置信度数字。`RUBRIC_EVALUATION_CONFIDENCE = 0.8` 是启发式先验，本轮不新增任何未经校准的数字。
6. 不承诺模型能可靠产出计划或判定。契约只保证“如果模型给出判定，它必须满足什么结构”。

---

## 9. 与 B2-A 契约的差异

| 项 | B2-A | 最终版 |
| --- | --- | --- |
| 计划字段 | `required_evidence: string[]` | `evidence_groups`（purpose + matching） |
| 计划绑定 | 只有 `misconception_id` | 增加 `question_id` / `question_version` / `question_kind` / `target_description_snapshot` |
| 判定字段 | `evidence_form?: verbatim \| paraphrase` | `form` 四值 + 服务端 `provenance` 三值 |
| verdict 来源 | 模型给、服务端重算比对 | **只由服务端推导** |
| 诊断结果字段 | 无 attempt 绑定 | `attempt_id` + `answer_sha256` |
| 判定规则 | 四条并列谓词（重叠） | 五级优先级（互斥） |
| 非法输入 | 未系统定义 | 九类拒绝码 + 两类降级 |
| `not_assessed` | 有 | 有，且明确“不是第五种认知结果” |

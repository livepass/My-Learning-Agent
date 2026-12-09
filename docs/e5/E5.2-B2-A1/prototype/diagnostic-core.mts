/**
 * E5.2-B2-A1 独立决策原型（纯函数，不进入生产调用链）。
 *
 * 本文件只做一件事：把“模型给出的逐指标观察”经服务端资格校验后，
 * 按互斥优先级推导出唯一 verdict。它不读文件、不调用 Provider、不写持久化。
 *
 * 设计约束来自规范 T02/T03/T04/T08：
 *   - 判定必须互斥（每个合法输入恰好一个 verdict）。
 *   - 必要正确理解证据组全部满足才允许 correct_understanding。
 *   - 指定误区的关键表现必须由 verbatim_quote 支撑，才允许 misconception_present。
 *   - 同义概括（semantic_paraphrase）与模型推断（model_inference）不单独支持确定诊断。
 *   - 非法输入必须显式拒绝，不得静默降级。
 */

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 引文长度上限。草案值，实现阶段需用真实作答长度分布校准。 */
export const MAX_EVIDENCE_CHARS = 200;
/** 计划规模上限（防止模型用海量指标淹没判定）。 */
export const MAX_INDICATORS = 12;
export const MAX_GROUPS = 8;
/** 每个计划必须至少有一条必要正确理解证据组，否则无法定义“完整理解”。 */
export const MIN_REQUIRED_GROUPS = 1;

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

export type IndicatorSide = "correct_understanding" | "misconception";
export type Judgment = "supported" | "contradicted" | "not_observed";
export type EvidenceForm =
	| "verbatim_quote"
	| "semantic_paraphrase"
	| "model_inference"
	| "not_observed";

export type GroupPurpose =
	| "required_correct_understanding"
	| "supporting_correct_understanding"
	| "misconception_signature";

export interface DiagnosticIndicator {
	indicator_id: string;
	side: IndicatorSide;
	description: string;
}

export interface DiagnosticEvidenceGroup {
	group_id: string;
	purpose: GroupPurpose;
	indicator_ids: string[];
	matching: "any" | "all";
}

export interface DiagnosticPlan {
	diagnostic_version: "d1";
	misconception_id: string;
	question_id: string;
	question_version: string;
	/** 计划只对同一种题型有效：题型是任务层变量，跨题型复用会让证据组失去意义。 */
	question_kind: "free_recall" | "application" | "transfer";
	correct_understanding_indicators: DiagnosticIndicator[];
	misconception_indicators: DiagnosticIndicator[];
	evidence_groups: DiagnosticEvidenceGroup[];
}

/** 模型原始输出的一条逐指标观察。 */
export interface RawJudgment {
	indicator_id: string;
	judgment: Judgment;
	form: EvidenceForm;
	quote?: string;
	note?: string;
}

export interface RawModelOutput {
	attempt_id: string;
	/** 可选：模型自报的结论。服务端不采用，若与推导结果不一致则整体拒绝。 */
	verdict?: string;
	judgments: RawJudgment[];
	learner_summary?: string;
}

export interface AttemptView {
	attempt_id: string;
	answer: string;
	/** 服务端计算，用于把诊断绑定到具体作答快照。 */
	answer_sha256: string;
}

export type Verdict =
	| "correct_understanding"
	| "misconception_present"
	| "partial_understanding"
	| "insufficient_evidence"
	| "not_assessed";

export type RejectionCode =
	| "NO_PLAN"
	| "INVALID_PLAN"
	| "PLAN_QUESTION_MISMATCH"
	| "ATTEMPT_MISMATCH"
	| "ANSWER_EMPTY"
	| "MALFORMED_OUTPUT"
	| "UNKNOWN_INDICATOR"
	| "MISSING_INDICATOR"
	| "DUPLICATE_INDICATOR"
	| "INVALID_FORM"
	| "NOT_OBSERVED_WITH_QUOTE"
	| "VERDICT_MISMATCH"
	| "MODEL_MISCONCEPTION_ID";

export type Provenance = "qualified" | "weak" | "none";

export interface QualifiedJudgment {
	indicator_id: string;
	side: IndicatorSide;
	judgment: Judgment;
	form: EvidenceForm;
	provenance: Provenance;
	quote?: string;
	/** 资格判定说明（降级原因）。 */
	qualification: string;
}

export interface DiagnosisBasis {
	signature_satisfied: boolean;
	all_required_satisfied: boolean;
	positive_progress: boolean;
	/** 哪些组被满足，便于复核。 */
	satisfied_groups: string[];
	unsatisfied_required_groups: string[];
}

export interface Diagnosis {
	status: "diagnosed";
	verdict: Verdict;
	diagnostic_version: "d1";
	misconception_id: string;
	attempt_id: string;
	question_id: string;
	question_version: string;
	judgments: QualifiedJudgment[];
	basis: DiagnosisBasis;
	/** 决策路径，按实际执行的规则顺序。 */
	path: string[];
	learner_summary: string;
}

export interface Rejection {
	status: "rejected";
	code: RejectionCode;
	detail: string;
	path: string[];
}

export type DiagnosticOutcome = Diagnosis | Rejection;

// ---------------------------------------------------------------------------
// 计划校验（冻结前；也用于读取时复核）
// ---------------------------------------------------------------------------

export interface PlanValidation {
	ok: boolean;
	errors: string[];
}

const ID_PATTERN = /^[a-z0-9][a-z0-9_]{0,47}$/;

export function validatePlan(plan: DiagnosticPlan | undefined): PlanValidation {
	const errors: string[] = [];
	if (!plan) return { ok: false, errors: ["plan missing"] };

	if (plan.diagnostic_version !== "d1") errors.push("diagnostic_version must be d1");
	if (!plan.misconception_id) errors.push("misconception_id missing");
	if (!plan.question_id) errors.push("question_id missing");
	if (!plan.question_version) errors.push("question_version missing");
	if (!["free_recall", "application", "transfer"].includes(plan.question_kind)) {
		errors.push("question_kind invalid");
	}

	const all = [
		...plan.correct_understanding_indicators,
		...plan.misconception_indicators,
	];
	if (all.length === 0) errors.push("no indicators");
	if (all.length > MAX_INDICATORS) errors.push(`too many indicators (>${MAX_INDICATORS})`);
	if (plan.correct_understanding_indicators.length === 0) {
		errors.push("no correct_understanding indicators");
	}
	if (plan.misconception_indicators.length === 0) {
		errors.push("no misconception indicators");
	}

	const ids = new Set<string>();
	for (const indicator of all) {
		if (!ID_PATTERN.test(indicator.indicator_id)) {
			errors.push(`indicator_id invalid: ${indicator.indicator_id}`);
		}
		if (ids.has(indicator.indicator_id)) {
			errors.push(`indicator_id duplicated: ${indicator.indicator_id}`);
		}
		ids.add(indicator.indicator_id);
		if (!indicator.description.trim()) {
			errors.push(`indicator description empty: ${indicator.indicator_id}`);
		}
	}

	// 侧别一致性：数组位置即权威，防止模型把误区指标写进正确侧。
	for (const indicator of plan.correct_understanding_indicators) {
		if (indicator.side !== "correct_understanding") {
			errors.push(`side mismatch: ${indicator.indicator_id}`);
		}
	}
	for (const indicator of plan.misconception_indicators) {
		if (indicator.side !== "misconception") {
			errors.push(`side mismatch: ${indicator.indicator_id}`);
		}
	}

	if (plan.evidence_groups.length === 0) errors.push("no evidence groups");
	if (plan.evidence_groups.length > MAX_GROUPS) {
		errors.push(`too many groups (>${MAX_GROUPS})`);
	}

	const groupIds = new Set<string>();
	const membership = new Map<string, string>();
	let requiredGroups = 0;
	let signatureGroups = 0;

	for (const group of plan.evidence_groups) {
		if (!ID_PATTERN.test(group.group_id)) errors.push(`group_id invalid: ${group.group_id}`);
		if (groupIds.has(group.group_id)) errors.push(`group_id duplicated: ${group.group_id}`);
		groupIds.add(group.group_id);

		if (group.indicator_ids.length === 0) errors.push(`group empty: ${group.group_id}`);
		if (group.matching !== "any" && group.matching !== "all") {
			errors.push(`matching invalid: ${group.group_id}`);
		}
		if (group.purpose === "required_correct_understanding") requiredGroups += 1;
		if (group.purpose === "misconception_signature") signatureGroups += 1;

		for (const id of group.indicator_ids) {
			const indicator = all.find((item) => item.indicator_id === id);
			if (!indicator) {
				errors.push(`dangling indicator reference: ${group.group_id} -> ${id}`);
				continue;
			}
			// 组的目的必须与指标的侧别一致，否则“正确理解组”可以被误区指标满足。
			const expected: IndicatorSide =
				group.purpose === "misconception_signature" ? "misconception" : "correct_understanding";
			if (indicator.side !== expected) {
				errors.push(`group side mismatch: ${group.group_id} -> ${id}`);
			}
			// 一个指标只能属于一个组。多组归属会让“满足”计数出现歧义，
			// 也会让同一指标同时进入相互冲突的证据组。
			const previous = membership.get(id);
			if (previous) {
				errors.push(`indicator in multiple groups: ${id} (${previous}, ${group.group_id})`);
			} else {
				membership.set(id, group.group_id);
			}
		}
	}

	if (requiredGroups < MIN_REQUIRED_GROUPS) errors.push("no required_correct_understanding group");
	if (signatureGroups === 0) errors.push("no misconception_signature group");

	return { ok: errors.length === 0, errors };
}

// ---------------------------------------------------------------------------
// 证据资格
// ---------------------------------------------------------------------------

function indicatorIndex(plan: DiagnosticPlan): Map<string, DiagnosticIndicator> {
	const map = new Map<string, DiagnosticIndicator>();
	for (const indicator of plan.correct_understanding_indicators) {
		map.set(indicator.indicator_id, indicator);
	}
	for (const indicator of plan.misconception_indicators) {
		map.set(indicator.indicator_id, indicator);
	}
	return map;
}

/**
 * 服务端证据资格判定。
 *
 * 关键点：资格由服务端决定，模型只能声明形式。
 *   - verbatim_quote：要求 quote 非空、长度合规、是**当前作答**的子串。
 *   - semantic_paraphrase / model_inference：不得携带 quote，且永远不是 qualified。
 *   - not_observed：不得携带 quote。
 *
 * 不合格的 verbatim_quote **降级**为 not_observed 而不是拒绝整份输出，
 * 理由：引文不存在时，正确结论是“这条观察不成立”，不是“整份作答无法诊断”。
 * 但降级会记录原因，且永远不会被计入确定诊断。
 */
export function qualifyJudgments(
	plan: DiagnosticPlan,
	attempt: AttemptView,
	raw: RawJudgment[],
): { qualified: QualifiedJudgment[]; errors: RejectionCode[]; notes: string[] } {
	const index = indicatorIndex(plan);
	const errors: RejectionCode[] = [];
	const notes: string[] = [];
	const seen = new Set<string>();
	const qualified: QualifiedJudgment[] = [];

	for (const item of raw) {
		const indicator = index.get(item.indicator_id);
		if (!indicator) {
			errors.push("UNKNOWN_INDICATOR");
			notes.push(`unknown indicator_id: ${item.indicator_id}`);
			continue;
		}
		if (seen.has(item.indicator_id)) {
			errors.push("DUPLICATE_INDICATOR");
			notes.push(`duplicate judgment for ${item.indicator_id}`);
			continue;
		}
		seen.add(item.indicator_id);

		if (!["supported", "contradicted", "not_observed"].includes(item.judgment)) {
			errors.push("MALFORMED_OUTPUT");
			notes.push(`invalid judgment: ${String(item.judgment)}`);
			continue;
		}
		if (
			!["verbatim_quote", "semantic_paraphrase", "model_inference", "not_observed"].includes(
				item.form,
			)
		) {
			errors.push("INVALID_FORM");
			notes.push(`invalid form: ${String(item.form)}`);
			continue;
		}

		const quote = typeof item.quote === "string" ? item.quote.trim() : "";

		// not_observed 不得携带引文：否则等于用“没观察到”包装一条未经校验的断言。
		if (item.judgment === "not_observed") {
			if (item.form !== "not_observed" || quote) {
				errors.push("NOT_OBSERVED_WITH_QUOTE");
				notes.push(`not_observed carries evidence: ${item.indicator_id}`);
				continue;
			}
			qualified.push({
				indicator_id: item.indicator_id,
				side: indicator.side,
				judgment: "not_observed",
				form: "not_observed",
				provenance: "none",
				qualification: "not observed",
			});
			continue;
		}

		// 有结论（supported / contradicted）时，形式必须与引文一致。
		if (item.form === "not_observed") {
			errors.push("INVALID_FORM");
			notes.push(`conclusion with not_observed form: ${item.indicator_id}`);
			continue;
		}

		if (item.form === "verbatim_quote") {
			if (!quote) {
				errors.push("INVALID_FORM");
				notes.push(`verbatim_quote without quote: ${item.indicator_id}`);
				continue;
			}
			if (quote.length > MAX_EVIDENCE_CHARS) {
				// 超长引文不是“不存在”，但也无法作为精确证据；降级并记录。
				qualified.push({
					indicator_id: item.indicator_id,
					side: indicator.side,
					judgment: "not_observed",
					form: "verbatim_quote",
					provenance: "none",
					qualification: `quote too long (${quote.length} > ${MAX_EVIDENCE_CHARS})`,
				});
				notes.push(`quote_too_long: ${item.indicator_id}`);
				continue;
			}
			if (!attempt.answer.includes(quote)) {
				qualified.push({
					indicator_id: item.indicator_id,
					side: indicator.side,
					judgment: "not_observed",
					form: "verbatim_quote",
					provenance: "none",
					qualification: "quote not found in current attempt answer",
				});
				notes.push(`quote_mismatch: ${item.indicator_id}`);
				continue;
			}
			qualified.push({
				indicator_id: item.indicator_id,
				side: indicator.side,
				judgment: item.judgment,
				form: "verbatim_quote",
				provenance: "qualified",
				quote,
				qualification: "verbatim quote found in current attempt",
			});
			continue;
		}

		// semantic_paraphrase / model_inference：不得携带引文，且永远不是 qualified。
		if (quote) {
			errors.push("INVALID_FORM");
			notes.push(`${item.form} must not carry a quote: ${item.indicator_id}`);
			continue;
		}
		qualified.push({
			indicator_id: item.indicator_id,
			side: indicator.side,
			judgment: item.judgment,
			form: item.form,
			provenance: "weak",
			qualification:
				item.form === "semantic_paraphrase"
					? "paraphrase: cannot support a determinate verdict alone"
					: "model inference: not learner evidence",
		});
	}

	// 必须覆盖计划的全部指标：缺一条就无法判断“未观察到”还是“漏判”。
	for (const id of index.keys()) {
		if (!seen.has(id)) {
			errors.push("MISSING_INDICATOR");
			notes.push(`missing judgment for ${id}`);
		}
	}

	return { qualified, errors, notes };
}

// ---------------------------------------------------------------------------
// 组满足与 verdict 推导
// ---------------------------------------------------------------------------

function groupSatisfied(
	group: DiagnosticEvidenceGroup,
	byId: Map<string, QualifiedJudgment>,
): boolean {
	const judged = group.indicator_ids.map((id) => byId.get(id));
	const qualifies = (item: QualifiedJudgment | undefined) =>
		item !== undefined && item.judgment === "supported" && item.provenance === "qualified";
	return group.matching === "all" ? judged.every(qualifies) : judged.some(qualifies);
}

export interface Derived {
	signature_satisfied: boolean;
	all_required_satisfied: boolean;
	positive_progress: boolean;
	satisfied_groups: string[];
	unsatisfied_required_groups: string[];
}

/**
 * 从**已资格化**的判定推导三个布尔量。verdict 只依赖这三个量，
 * 因此互斥性可以在布尔空间里穷举证明（见 exhaustive.mts）。
 */
export function derive(plan: DiagnosticPlan, qualified: QualifiedJudgment[]): Derived {
	const byId = new Map(qualified.map((item) => [item.indicator_id, item]));
	const satisfiedGroups: string[] = [];
	const unsatisfiedRequired: string[] = [];

	let signature = false;
	let requiredCount = 0;
	let requiredSatisfied = 0;

	for (const group of plan.evidence_groups) {
		const ok = groupSatisfied(group, byId);
		if (ok) satisfiedGroups.push(group.group_id);
		if (group.purpose === "misconception_signature" && ok) signature = true;
		if (group.purpose === "required_correct_understanding") {
			requiredCount += 1;
			if (ok) requiredSatisfied += 1;
			else unsatisfiedRequired.push(group.group_id);
		}
	}

	// 正向进展：任何一侧出现**有资格**的 supported 观察。
	// 注意 contradicted 不计入：明确否认误区不等于具备正确理解证据（T02 §4.5）。
	const positiveProgress = qualified.some(
		(item) => item.judgment === "supported" && item.provenance === "qualified",
	);

	return {
		signature_satisfied: signature,
		all_required_satisfied: requiredCount > 0 && requiredSatisfied === requiredCount,
		positive_progress: positiveProgress,
		satisfied_groups: satisfiedGroups,
		unsatisfied_required_groups: unsatisfiedRequired,
	};
}

/**
 * 互斥优先级阶梯。
 *
 *   1. 输入与证据有效性（在 diagnose 里先执行，失败即拒绝）
 *   2. 指定误区关键证据组满足            → misconception_present（优先于普通正确性）
 *   3. 必要正确理解证据组全部满足且无关键误区证据 → correct_understanding
 *   4. 存在有资格的正面证据但不足以构成 2/3 → partial_understanding
 *   5. 其余                              → insufficient_evidence
 *
 * 每一级都显式否定前一级的条件，最后一级是前四级的补集，
 * 因此对任意 (signature, allRequired, positiveProgress) 组合只可能命中一条。
 */
export function verdictFromDerived(d: Derived): { verdict: Verdict; path: string[] } {
	const path: string[] = [];
	if (d.signature_satisfied) {
		path.push("R2: misconception signature group satisfied -> misconception_present");
		return { verdict: "misconception_present", path };
	}
	path.push("R2: no misconception signature group satisfied");
	if (d.all_required_satisfied) {
		path.push("R3: all required correct-understanding groups satisfied -> correct_understanding");
		return { verdict: "correct_understanding", path };
	}
	path.push("R3: required correct-understanding groups incomplete");
	if (d.positive_progress) {
		path.push("R4: qualified positive evidence exists -> partial_understanding");
		return { verdict: "partial_understanding", path };
	}
	path.push("R5: no qualified positive evidence -> insufficient_evidence");
	return { verdict: "insufficient_evidence", path };
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

export interface DiagnoseInput {
	plan: DiagnosticPlan | undefined;
	question: { question_id: string; question_version: string; question_kind: string };
	attempt: AttemptView;
	model: RawModelOutput;
	/** 服务端持有的权威误区身份；模型自报的 id 一律不采用。 */
	authoritative_misconception_id: string | undefined;
	/** 历史作答，仅用于证明“跨作答引用”会被当前作答子串检查拦下。 */
	prior_answers?: string[];
}

const VERDICT_VALUES: Verdict[] = [
	"correct_understanding",
	"misconception_present",
	"partial_understanding",
	"insufficient_evidence",
	"not_assessed",
];

export function diagnose(input: DiagnoseInput): DiagnosticOutcome {
	const path: string[] = [];

	// R1a: 没有计划 → not_assessed（历史题目）。这不是第五种认知结果。
	if (!input.plan) {
		path.push("R1: no frozen diagnostic plan -> not_assessed");
		return {
			status: "diagnosed",
			verdict: "not_assessed",
			diagnostic_version: "d1",
			misconception_id: input.authoritative_misconception_id ?? "",
			attempt_id: input.attempt.attempt_id,
			question_id: input.question.question_id,
			question_version: input.question.question_version,
			judgments: [],
			basis: {
				signature_satisfied: false,
				all_required_satisfied: false,
				positive_progress: false,
				satisfied_groups: [],
				unsatisfied_required_groups: [],
			},
			path,
			learner_summary: "本题没有专项诊断标准，本次不产生诊断。",
		};
	}

	const plan = input.plan;
	path.push("R1: plan present");

	const validation = validatePlan(plan);
	if (!validation.ok) {
		return {
			status: "rejected",
			code: "INVALID_PLAN",
			detail: validation.errors.join("; "),
			path: [...path, "R1: plan invalid -> reject"],
		};
	}

	// 计划与题目必须同源：跨题型或跨版本复用会让证据组失去意义。
	if (
		plan.question_id !== input.question.question_id ||
		plan.question_version !== input.question.question_version ||
		plan.question_kind !== input.question.question_kind
	) {
		return {
			status: "rejected",
			code: "PLAN_QUESTION_MISMATCH",
			detail: `plan(${plan.question_id}@${plan.question_version}/${plan.question_kind}) != question(${input.question.question_id}@${input.question.question_version}/${input.question.question_kind})`,
			path: [...path, "R1: plan/question identity mismatch -> reject"],
		};
	}

	// 误区身份只能来自服务端权威目标。
	if (!input.authoritative_misconception_id) {
		return {
			status: "rejected",
			code: "INVALID_PLAN",
			detail: "authoritative misconception identity missing",
			path: [...path, "R1: no authoritative misconception id -> reject"],
		};
	}
	if (plan.misconception_id !== input.authoritative_misconception_id) {
		return {
			status: "rejected",
			code: "MODEL_MISCONCEPTION_ID",
			detail: `plan misconception_id ${plan.misconception_id} != authoritative ${input.authoritative_misconception_id}`,
			path: [...path, "R1: plan misconception identity mismatch -> reject"],
		};
	}

	// 诊断必须绑定当前 attempt。
	if (input.model.attempt_id !== input.attempt.attempt_id) {
		return {
			status: "rejected",
			code: "ATTEMPT_MISMATCH",
			detail: `model attempt ${input.model.attempt_id} != current ${input.attempt.attempt_id}`,
			path: [...path, "R1: attempt identity mismatch -> reject"],
		};
	}

	if (!input.attempt.answer.trim()) {
		path.push("R1: answer empty -> insufficient_evidence");
		return {
			status: "diagnosed",
			verdict: "insufficient_evidence",
			diagnostic_version: "d1",
			misconception_id: plan.misconception_id,
			attempt_id: input.attempt.attempt_id,
			question_id: input.question.question_id,
			question_version: input.question.question_version,
			judgments: [],
			basis: {
				signature_satisfied: false,
				all_required_satisfied: false,
				positive_progress: false,
				satisfied_groups: [],
				unsatisfied_required_groups: plan.evidence_groups
					.filter((g) => g.purpose === "required_correct_understanding")
					.map((g) => g.group_id),
			},
			path,
			learner_summary: "本次作答为空，无法判断。",
		};
	}

	if (!input.model || !Array.isArray(input.model.judgments)) {
		return {
			status: "rejected",
			code: "MALFORMED_OUTPUT",
			detail: "judgments missing",
			path: [...path, "R1: malformed model output -> reject"],
		};
	}

	const { qualified, errors, notes } = qualifyJudgments(plan, input.attempt, input.model.judgments);
	if (errors.length > 0) {
		return {
			status: "rejected",
			code: errors[0],
			detail: notes.join("; "),
			path: [...path, "R1: evidence qualification failed -> reject"],
		};
	}

	const derived = derive(plan, qualified);
	const { verdict, path: verdictPath } = verdictFromDerived(derived);
	path.push(...verdictPath);

	// 模型自报 verdict 不采用；若存在且与推导不一致，整体拒绝，避免静默分歧。
	if (input.model.verdict !== undefined && input.model.verdict !== verdict) {
		return {
			status: "rejected",
			code: "VERDICT_MISMATCH",
			detail: `model verdict ${String(input.model.verdict)} != derived ${verdict}`,
			path: [...path, "R1: model verdict disagrees with server derivation -> reject"],
		};
	}

	return {
		status: "diagnosed",
		verdict,
		diagnostic_version: "d1",
		misconception_id: plan.misconception_id,
		attempt_id: input.attempt.attempt_id,
		question_id: input.question.question_id,
		question_version: input.question.question_version,
		judgments: qualified,
		basis: {
			signature_satisfied: derived.signature_satisfied,
			all_required_satisfied: derived.all_required_satisfied,
			positive_progress: derived.positive_progress,
			satisfied_groups: derived.satisfied_groups,
			unsatisfied_required_groups: derived.unsatisfied_required_groups,
		},
		path,
		learner_summary: summaryFor(verdict),
	};
}

function summaryFor(verdict: Verdict): string {
	switch (verdict) {
		case "correct_understanding":
			return "你的解释已经覆盖了理解这条内容所需的关键要点。";
		case "misconception_present":
			return "你的回答里仍然出现了这条误解的具体说法。";
		case "partial_understanding":
			return "你的回答有一部分正确，但还不足以确认完整理解。";
		case "insufficient_evidence":
			return "这次回答的信息还不足以判断你是否理解了这条内容。";
		case "not_assessed":
			return "本题没有专项诊断标准。";
	}
}

/** 普通评分与专项诊断的联合呈现：只标记矛盾，不静默裁决。 */
export function jointView(
	ordinary: "correct" | "partial" | "incorrect" | "unknown",
	verdict: Verdict,
): { allowed: boolean; inconsistent: boolean; note: string } {
	if (verdict === "not_assessed") {
		return { allowed: true, inconsistent: false, note: "no diagnosis to combine" };
	}
	if (ordinary === "unknown") {
		return { allowed: true, inconsistent: false, note: "ordinary score unavailable" };
	}
	if (ordinary === "correct" && verdict === "misconception_present") {
		return { allowed: true, inconsistent: false, note: "correct outcome with a wrong explanation" };
	}
	if (ordinary === "incorrect" && verdict === "correct_understanding") {
		return { allowed: true, inconsistent: true, note: "opposite directions: keep both, flag for review" };
	}
	if (ordinary === "correct" && verdict === "insufficient_evidence") {
		return { allowed: true, inconsistent: false, note: "answer correct but no diagnostic explanation" };
	}
	return { allowed: true, inconsistent: false, note: "consistent" };
}

/** 供测试与决策表使用：判定一个具体判定向量是否合法（每个指标恰好一次）。 */
export function isLegalJudgmentSet(plan: DiagnosticPlan, raw: RawJudgment[]): boolean {
	const ids = new Set<string>();
	for (const indicator of [
		...plan.correct_understanding_indicators,
		...plan.misconception_indicators,
	]) {
		ids.add(indicator.indicator_id);
	}
	const seen = new Set<string>();
	for (const item of raw) {
		if (!ids.has(item.indicator_id)) return false;
		if (seen.has(item.indicator_id)) return false;
		seen.add(item.indicator_id);
	}
	return seen.size === ids.size;
}

export { VERDICT_VALUES };

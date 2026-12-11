/**
 * E5.2-B2-A1-R1 独立决策原型（纯函数，不进入生产调用链）。
 *
 * 本文件相对 A1 版的三处修正：
 *
 *   1. positive_progress 只由**正确理解侧**、且**属于必要或辅助正确证据组**的
 *      qualified supported 产生。A1 版把误区侧的 supported 也算作“正面进展”，
 *      导致“没有任何正确理解证据、只有一条非关键误区表现”的作答被判
 *      partial_understanding（R01 复现）。
 *   2. 计划校验从“只靠 TypeScript 静态类型”改为**运行时 schema 校验**：
 *      null / 数组 / 字段类型 / 未知字段 / 枚举 / 长度 / 重复 / 悬空 / 跨侧别
 *      全部在运行时检查，不依赖调用方类型正确。
 *   3. 每条判定与每个组都记录到决策路径，便于复核“为什么是这个 verdict”。
 *
 * 仍然只做一件事：把模型给出的逐指标观察经服务端资格校验后，按互斥优先级
 * 推导出唯一 verdict。它不读文件、不调用 Provider、不写持久化。
 */

// ---------------------------------------------------------------------------
// 常量
// ---------------------------------------------------------------------------

/** 引文长度上限。草案值，实现阶段需用真实作答长度分布校准。 */
export const MAX_EVIDENCE_CHARS = 200;
/** 计划规模上限（防止模型用海量指标淹没判定）。 */
export const MAX_INDICATORS = 12;
export const MAX_GROUPS = 8;
/** 指标描述长度上限。 */
export const MAX_DESCRIPTION_CHARS = 400;
/** id 长度上限（`^[a-z0-9][a-z0-9_]*$`）。 */
export const MAX_ID_CHARS = 48;
/** 误区身份长度上限。 */
export const MAX_MISCONCEPTION_ID_CHARS = 200;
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
	/**
	 * R1 新增：真正产生 positive_progress 的指标 id。
	 * 只可能来自正确理解侧、且属于必要或辅助正确证据组。
	 * 误区侧指标永远不会出现在这里。
	 */
	positive_sources: string[];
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
// 运行时 schema 校验（不依赖 TypeScript 静态类型）
// ---------------------------------------------------------------------------

export interface PlanValidation {
	ok: boolean;
	errors: string[];
	/** 校验通过时返回规范化的计划；否则为 undefined。 */
	plan?: DiagnosticPlan;
}

const ID_PATTERN = /^[a-z0-9][a-z0-9_]*$/;
const PURPOSES: GroupPurpose[] = [
	"required_correct_understanding",
	"supporting_correct_understanding",
	"misconception_signature",
];
const QUESTION_KINDS = ["free_recall", "application", "transfer"];

const PLAN_KEYS = new Set([
	"diagnostic_version",
	"misconception_id",
	"question_id",
	"question_version",
	"question_kind",
	"correct_understanding_indicators",
	"misconception_indicators",
	"evidence_groups",
]);
const INDICATOR_KEYS = new Set(["indicator_id", "side", "description"]);
const GROUP_KEYS = new Set(["group_id", "purpose", "indicator_ids", "matching"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function unknownKeys(value: Record<string, unknown>, allowed: Set<string>): string[] {
	return Object.keys(value).filter((key) => !allowed.has(key));
}

function isNonEmptyString(value: unknown, maxChars: number): value is string {
	return typeof value === "string" && value.trim().length > 0 && value.length <= maxChars;
}

/**
 * 运行时校验一份计划。输入类型是 `unknown`，因为调用方可能是：
 *   - 生成模型返回的 JSON（完全不可信）；
 *   - 持久化读回的历史记录（可能被手工改过）；
 *   - 测试里故意构造的畸形值（null / 数组 / 错类型）。
 *
 * TypeScript 的类型在这里不起作用：`null` 能通过 `as DiagnosticPlan`。
 */
export function validatePlan(input: unknown): PlanValidation {
	const errors: string[] = [];

	if (input === null || input === undefined) {
		return { ok: false, errors: ["plan is null or undefined"] };
	}
	if (Array.isArray(input)) {
		return { ok: false, errors: ["plan is an array, expected object"] };
	}
	if (!isPlainObject(input)) {
		return { ok: false, errors: [`plan is ${typeof input}, expected object`] };
	}

	const extra = unknownKeys(input, PLAN_KEYS);
	if (extra.length > 0) errors.push(`unknown plan keys: ${extra.join(", ")}`);

	if (input.diagnostic_version !== "d1") errors.push("diagnostic_version must be d1");
	if (!isNonEmptyString(input.misconception_id, MAX_MISCONCEPTION_ID_CHARS)) {
		errors.push("misconception_id must be a non-empty string within limit");
	}
	if (!isNonEmptyString(input.question_id, MAX_MISCONCEPTION_ID_CHARS)) {
		errors.push("question_id must be a non-empty string within limit");
	}
	if (!isNonEmptyString(input.question_version, MAX_MISCONCEPTION_ID_CHARS)) {
		errors.push("question_version must be a non-empty string within limit");
	}
	if (typeof input.question_kind !== "string" || !QUESTION_KINDS.includes(input.question_kind)) {
		errors.push("question_kind invalid");
	}

	const correct = input.correct_understanding_indicators;
	const wrong = input.misconception_indicators;
	if (!Array.isArray(correct)) errors.push("correct_understanding_indicators must be an array");
	if (!Array.isArray(wrong)) errors.push("misconception_indicators must be an array");
	if (!Array.isArray(input.evidence_groups)) errors.push("evidence_groups must be an array");
	if (errors.length > 0) return { ok: false, errors };

	const correctList = correct as unknown[];
	const wrongList = wrong as unknown[];
	const groups = input.evidence_groups as unknown[];

	if (correctList.length === 0) errors.push("no correct_understanding indicators");
	if (wrongList.length === 0) errors.push("no misconception indicators");
	if (correctList.length + wrongList.length > MAX_INDICATORS) {
		errors.push(`too many indicators (>${MAX_INDICATORS})`);
	}
	if (groups.length === 0) errors.push("no evidence groups");
	if (groups.length > MAX_GROUPS) errors.push(`too many groups (>${MAX_GROUPS})`);

	// --- 指标 ---
	const ids = new Set<string>();
	const sides = new Map<string, IndicatorSide>();

	const checkIndicator = (raw: unknown, expectedSide: IndicatorSide, label: string) => {
		if (!isPlainObject(raw)) {
			errors.push(`${label} is not an object`);
			return;
		}
		const extraKeys = unknownKeys(raw, INDICATOR_KEYS);
		if (extraKeys.length > 0) errors.push(`${label} unknown keys: ${extraKeys.join(", ")}`);

		const id = raw.indicator_id;
		if (typeof id !== "string" || id.length > MAX_ID_CHARS || !ID_PATTERN.test(id)) {
			errors.push(`${label} indicator_id invalid: ${String(id)}`);
			return;
		}
		if (ids.has(id)) errors.push(`indicator_id duplicated: ${id}`);
		ids.add(id);
		sides.set(id, expectedSide);

		// 数组位置即权威：放在 correct 数组里就只能是 correct。
		if (raw.side !== expectedSide) {
			errors.push(`side mismatch: ${id} (expected ${expectedSide}, got ${String(raw.side)})`);
		}
		if (!isNonEmptyString(raw.description, MAX_DESCRIPTION_CHARS)) {
			errors.push(`indicator description invalid: ${id}`);
		}
	};

	for (const raw of correctList) checkIndicator(raw, "correct_understanding", "correct indicator");
	for (const raw of wrongList) checkIndicator(raw, "misconception", "misconception indicator");

	// --- 证据组 ---
	const groupIds = new Set<string>();
	const membership = new Map<string, string>();
	const correctIndicators = new Set<string>();
	for (const id of ids) if (sides.get(id) === "correct_understanding") correctIndicators.add(id);

	let requiredGroups = 0;
	let signatureGroups = 0;

	for (const raw of groups) {
		if (!isPlainObject(raw)) {
			errors.push("group is not an object");
			continue;
		}
		const extraKeys = unknownKeys(raw, GROUP_KEYS);
		if (extraKeys.length > 0) errors.push(`group unknown keys: ${extraKeys.join(", ")}`);

		const gid = raw.group_id;
		if (typeof gid !== "string" || gid.length > MAX_ID_CHARS || !ID_PATTERN.test(gid)) {
			errors.push(`group_id invalid: ${String(gid)}`);
			continue;
		}
		if (groupIds.has(gid)) errors.push(`group_id duplicated: ${gid}`);
		groupIds.add(gid);

		if (typeof raw.purpose !== "string" || !PURPOSES.includes(raw.purpose as GroupPurpose)) {
			errors.push(`group purpose invalid: ${gid}`);
			continue;
		}
		const purpose = raw.purpose as GroupPurpose;
		if (purpose === "required_correct_understanding") requiredGroups += 1;
		if (purpose === "misconception_signature") signatureGroups += 1;

		if (raw.matching !== "any" && raw.matching !== "all") {
			errors.push(`group matching invalid: ${gid}`);
		}

		const refs = raw.indicator_ids;
		if (!Array.isArray(refs) || refs.length === 0) {
			errors.push(`group indicator_ids invalid: ${gid}`);
			continue;
		}
		if (refs.length > MAX_INDICATORS) errors.push(`group too many refs: ${gid}`);

		for (const ref of refs) {
			if (typeof ref !== "string" || !ids.has(ref)) {
				errors.push(`dangling indicator reference: ${gid} -> ${String(ref)}`);
				continue;
			}
			// 组目的必须与指标的侧别一致，否则“正确理解组”可以被误区指标满足。
			const expected: IndicatorSide =
				purpose === "misconception_signature" ? "misconception" : "correct_understanding";
			if (sides.get(ref) !== expected) {
				errors.push(`group side mismatch: ${gid} -> ${ref}`);
			}
			// 一个指标只能属于一个组。多组归属会让“满足”计数出现歧义，
			// 也会让同一指标同时进入相互冲突的证据组。
			const previous = membership.get(ref);
			if (previous) {
				errors.push(`indicator in multiple groups: ${ref} (${previous}, ${gid})`);
			} else {
				membership.set(ref, gid);
			}
		}
	}

	if (requiredGroups < MIN_REQUIRED_GROUPS) errors.push("no required_correct_understanding group");
	if (signatureGroups === 0) errors.push("no misconception_signature group");

	// 每条正确理解指标都必须属于某个正确组：否则它永远不会参与判定，
	// 是一颗“死指标”——会让人误以为计划覆盖了它。
	for (const id of correctIndicators) {
		if (!membership.has(id)) errors.push(`correct indicator not in any group: ${id}`);
	}

	if (errors.length > 0) return { ok: false, errors };
	return { ok: true, errors: [], plan: input as unknown as DiagnosticPlan };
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
 *   - semantic_paraphrase / model_inference：不得携带引文，且永远不是 qualified。
 *   - not_observed：不得携带引文。
 *
 * 不合格的 verbatim_quote **降级**为 not_observed 而不是拒绝整份输出，
 * 理由：引文不存在时，正确结论是“这条观察不成立”，不是“整份作答无法诊断”。
 * 但降级会记录原因，且永远不会被计入确定诊断。
 */
export function qualifyJudgments(
	plan: DiagnosticPlan,
	attempt: AttemptView,
	raw: unknown,
): { qualified: QualifiedJudgment[]; errors: RejectionCode[]; notes: string[] } {
	const index = indicatorIndex(plan);
	const errors: RejectionCode[] = [];
	const notes: string[] = [];
	const seen = new Set<string>();
	const qualified: QualifiedJudgment[] = [];

	if (!Array.isArray(raw)) {
		return { qualified: [], errors: ["MALFORMED_OUTPUT"], notes: ["judgments is not an array"] };
	}

	for (const item of raw) {
		if (!isPlainObject(item)) {
			errors.push("MALFORMED_OUTPUT");
			notes.push("judgment is not an object");
			continue;
		}
		const indicatorId = item.indicator_id;
		if (typeof indicatorId !== "string") {
			errors.push("MALFORMED_OUTPUT");
			notes.push("indicator_id is not a string");
			continue;
		}
		const indicator = index.get(indicatorId);
		if (!indicator) {
			errors.push("UNKNOWN_INDICATOR");
			notes.push(`unknown indicator_id: ${indicatorId}`);
			continue;
		}
		if (seen.has(indicatorId)) {
			errors.push("DUPLICATE_INDICATOR");
			notes.push(`duplicate judgment for ${indicatorId}`);
			continue;
		}
		seen.add(indicatorId);

		const judgment = item.judgment;
		if (judgment !== "supported" && judgment !== "contradicted" && judgment !== "not_observed") {
			errors.push("MALFORMED_OUTPUT");
			notes.push(`invalid judgment: ${String(judgment)}`);
			continue;
		}
		const form = item.form;
		if (
			form !== "verbatim_quote" &&
			form !== "semantic_paraphrase" &&
			form !== "model_inference" &&
			form !== "not_observed"
		) {
			errors.push("INVALID_FORM");
			notes.push(`invalid form: ${String(form)}`);
			continue;
		}

		const quote = typeof item.quote === "string" ? item.quote.trim() : "";

		// not_observed 不得携带引文：否则等于用“没观察到”包装一条未经校验的断言。
		if (judgment === "not_observed") {
			if (form !== "not_observed" || quote) {
				errors.push("NOT_OBSERVED_WITH_QUOTE");
				notes.push(`not_observed carries evidence: ${indicatorId}`);
				continue;
			}
			qualified.push({
				indicator_id: indicatorId,
				side: indicator.side,
				judgment: "not_observed",
				form: "not_observed",
				provenance: "none",
				qualification: "not observed",
			});
			continue;
		}

		// 有结论（supported / contradicted）时，形式必须与引文一致。
		if (form === "not_observed") {
			errors.push("INVALID_FORM");
			notes.push(`conclusion with not_observed form: ${indicatorId}`);
			continue;
		}

		if (form === "verbatim_quote") {
			if (!quote) {
				errors.push("INVALID_FORM");
				notes.push(`verbatim_quote without quote: ${indicatorId}`);
				continue;
			}
			if (quote.length > MAX_EVIDENCE_CHARS) {
				// 超长引文不是“不存在”，但也无法作为精确证据；降级并记录。
				qualified.push({
					indicator_id: indicatorId,
					side: indicator.side,
					judgment: "not_observed",
					form: "verbatim_quote",
					provenance: "none",
					qualification: `quote too long (${quote.length} > ${MAX_EVIDENCE_CHARS})`,
				});
				notes.push(`quote_too_long: ${indicatorId}`);
				continue;
			}
			if (!attempt.answer.includes(quote)) {
				qualified.push({
					indicator_id: indicatorId,
					side: indicator.side,
					judgment: "not_observed",
					form: "verbatim_quote",
					provenance: "none",
					qualification: "quote not found in current attempt answer",
				});
				notes.push(`quote_mismatch: ${indicatorId}`);
				continue;
			}
			qualified.push({
				indicator_id: indicatorId,
				side: indicator.side,
				judgment,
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
			notes.push(`${form} must not carry a quote: ${indicatorId}`);
			continue;
		}
		qualified.push({
			indicator_id: indicatorId,
			side: indicator.side,
			judgment,
			form,
			provenance: "weak",
			qualification:
				form === "semantic_paraphrase"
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
	positive_sources: string[];
}

/**
 * 从**已资格化**的判定推导三个布尔量。verdict 只依赖这三个量，
 * 因此互斥性可以在布尔空间里穷举证明（见 run-experiments.mts）。
 *
 * R1 修正：positive_progress 只由正确理解侧、且属于必要或辅助正确证据组的
 * qualified supported 产生。误区侧的 supported（包括非关键误区指标）不计入。
 */
export function derive(plan: DiagnosticPlan, qualified: QualifiedJudgment[]): Derived {
	const byId = new Map(qualified.map((item) => [item.indicator_id, item]));
	const satisfiedGroups: string[] = [];
	const unsatisfiedRequired: string[] = [];

	// 指标 -> 组目的。一个指标只属于一个组（validatePlan 已保证）。
	const purposeOf = new Map<string, GroupPurpose>();
	for (const group of plan.evidence_groups) {
		for (const id of group.indicator_ids) purposeOf.set(id, group.purpose);
	}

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

	// 正向进展：只认正确理解侧、且属于正确证据组、且资格合格的 supported。
	// contradicted 不计入：明确否认误区不等于具备正确理解证据。
	// 误区侧任何 supported 都不计入：否则一条“非关键误区表现”就能把
	// 一份没有任何正确理解证据的作答推成 partial（R01）。
	const positiveSources: string[] = [];
	for (const item of qualified) {
		if (item.side !== "correct_understanding") continue;
		if (item.judgment !== "supported") continue;
		if (item.provenance !== "qualified") continue;
		const purpose = purposeOf.get(item.indicator_id);
		if (purpose !== "required_correct_understanding" && purpose !== "supporting_correct_understanding") {
			continue;
		}
		positiveSources.push(item.indicator_id);
	}

	return {
		signature_satisfied: signature,
		all_required_satisfied: requiredCount > 0 && requiredSatisfied === requiredCount,
		positive_progress: positiveSources.length > 0,
		satisfied_groups: satisfiedGroups,
		unsatisfied_required_groups: unsatisfiedRequired,
		positive_sources: positiveSources,
	};
}

/**
 * 互斥优先级阶梯。
 *
 *   1. 输入与证据有效性（在 diagnose 里先执行，失败即拒绝）
 *   2. 指定误区关键证据组满足            → misconception_present（优先于普通正确性）
 *   3. 必要正确理解证据组全部满足且无关键误区证据 → correct_understanding
 *   4. 存在有资格的**正确理解侧**正面证据但不足以构成 2/3 → partial_understanding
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
		path.push(
			`R4: qualified correct-side positive evidence (${d.positive_sources.join(",")}) -> partial_understanding`,
		);
		return { verdict: "partial_understanding", path };
	}
	path.push("R5: no qualified correct-side positive evidence -> insufficient_evidence");
	return { verdict: "insufficient_evidence", path };
}

// ---------------------------------------------------------------------------
// 入口
// ---------------------------------------------------------------------------

export interface DiagnoseInput {
	/** 运行时校验：可能是 null / 数组 / 错类型。 */
	plan: unknown;
	question: { question_id: string; question_version: string; question_kind: string };
	attempt: AttemptView;
	model: unknown;
	/** 服务端持有的权威误区身份；模型自报的 id 一律不采用。 */
	authoritative_misconception_id: string | undefined;
}

const VERDICT_VALUES: Verdict[] = [
	"correct_understanding",
	"misconception_present",
	"partial_understanding",
	"insufficient_evidence",
	"not_assessed",
];

function emptyBasis(): DiagnosisBasis {
	return {
		signature_satisfied: false,
		all_required_satisfied: false,
		positive_progress: false,
		satisfied_groups: [],
		unsatisfied_required_groups: [],
		positive_sources: [],
	};
}

export function diagnose(input: DiagnoseInput): DiagnosticOutcome {
	const path: string[] = [];

	// R1a: 没有计划 → not_assessed（历史题目）。这不是第五种认知结果。
	// 注意：只有 null / undefined 才算“没有计划”；数组或错类型是“计划存在但非法”。
	if (input.plan === null || input.plan === undefined) {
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
			basis: emptyBasis(),
			path,
			learner_summary: "本题没有专项诊断标准，本次不产生诊断。",
		};
	}

	const validation = validatePlan(input.plan);
	if (!validation.ok || !validation.plan) {
		return {
			status: "rejected",
			code: "INVALID_PLAN",
			detail: validation.errors.join("; "),
			path: [...path, "R1: plan invalid -> reject"],
		};
	}
	const plan = validation.plan;
	path.push("R1: plan valid");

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

	if (!isPlainObject(input.model)) {
		return {
			status: "rejected",
			code: "MALFORMED_OUTPUT",
			detail: "model output is not an object",
			path: [...path, "R1: malformed model output -> reject"],
		};
	}
	const model = input.model as Record<string, unknown>;

	// 诊断必须绑定当前 attempt。
	if (model.attempt_id !== input.attempt.attempt_id) {
		return {
			status: "rejected",
			code: "ATTEMPT_MISMATCH",
			detail: `model attempt ${String(model.attempt_id)} != current ${input.attempt.attempt_id}`,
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
				...emptyBasis(),
				unsatisfied_required_groups: plan.evidence_groups
					.filter((g) => g.purpose === "required_correct_understanding")
					.map((g) => g.group_id),
			},
			path,
			learner_summary: "本次作答为空，无法判断。",
		};
	}

	if (!Array.isArray(model.judgments)) {
		return {
			status: "rejected",
			code: "MALFORMED_OUTPUT",
			detail: "judgments missing",
			path: [...path, "R1: malformed model output -> reject"],
		};
	}

	const { qualified, errors, notes } = qualifyJudgments(plan, input.attempt, model.judgments);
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
	if (model.verdict !== undefined && model.verdict !== verdict) {
		return {
			status: "rejected",
			code: "VERDICT_MISMATCH",
			detail: `model verdict ${String(model.verdict)} != derived ${verdict}`,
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
			positive_sources: derived.positive_sources,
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

export { VERDICT_VALUES };

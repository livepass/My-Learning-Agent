/**
 * E5.2-B2-B1 — 证据资格与专项诊断推导。
 *
 * 设计来源：`docs/e5/E5.2-B2-A1-R1/prototype/diagnostic-core.mts`（R1 冻结原型）。
 *
 * 三条不可让渡的规则（来自 R1 契约）：
 *
 * 1. `positive_progress` 只由**正确理解侧**、属于**必要或辅助正确组**、且资格为
 *    `qualified` 的 `supported` 产生。误区侧的 `supported` 不推进任何正面结论。
 * 2. `correct_understanding` 要求**全部**必要组满足；单条必要指标不足。
 * 3. signature 证据优先于任何数量的正确证据。
 *
 * 本轮新增（任务书 §6.4）：
 *
 * 4. **实质性矛盾保护。** 一个 `any` 必要组里如果同时有 qualified `supported` 与
 *    qualified `contradicted`，该组虽然“满足”，但成员之间存在实质否定。此时不得
 *    无条件判 `correct_understanding`；原始正反证据全部保留，落到 `partial_understanding`。
 *
 * E5.2-B2-B1-R1（F01）：
 *
 * 5. **不完整关键证据保护。** 一个尚未成立的 `misconception_signature` 组里，只要
 *    有一条 qualified `supported`，就记 `incomplete_signature_support`。它不等于
 *    “已证明完整误区”，也不等于语义矛盾，只是阻止“关键组未成立”被读成“没有任何
 *    反向证据”而直接判 `correct_understanding`。weak / paraphrase / inference /
 *    not_observed / 无效引文都不计入。
 *
 * 本模块是纯函数：不读文件、不调用 Provider、不写持久化。
 */

import { MAX_QUOTE_CHARS } from "./diagnostic-plan.js";
import type {
	DiagnosisBasisRecord,
	DiagnosticEvidenceForm,
	DiagnosticEvidenceGroup,
	DiagnosticGroupPurpose,
	DiagnosticIndicatorSide,
	DiagnosticJudgmentRecord,
	DiagnosticJudgmentValue,
	MisconceptionDiagnosisVerdict,
	MisconceptionDiagnosticPlan,
} from "../memory/learner/types.js";

export type {
	DiagnosisBasisRecord,
	DiagnosticEvidenceForm,
	DiagnosticJudgmentRecord,
	DiagnosticJudgmentValue,
	MisconceptionDiagnosisVerdict,
} from "../memory/learner/types.js";

/** 模型原始输出的一条逐指标观察；`provenance` 与 `verdict` 由服务端决定。 */
export interface RawDiagnosticJudgment {
	indicator_id: string;
	judgment: DiagnosticJudgmentValue;
	form: DiagnosticEvidenceForm;
	quote?: string;
}

/** 资格化之后的观察（与持久化记录同构）。 */
export type QualifiedDiagnosticJudgment = DiagnosticJudgmentRecord;

export type DiagnosisBasis = DiagnosisBasisRecord;

/** 诊断被拒绝的码；与 A1 的拒绝码同名，便于跨轮对照。 */
export type DiagnosticRejectionCode =
	| "MALFORMED_OUTPUT"
	| "UNKNOWN_INDICATOR"
	| "MISSING_INDICATOR"
	| "DUPLICATE_INDICATOR"
	| "INVALID_FORM"
	| "NOT_OBSERVED_WITH_QUOTE"
	| "VERDICT_MISMATCH"
	| "MODEL_MISCONCEPTION_ID"
	| "ATTEMPT_MISMATCH";

export interface QualifyResult {
	qualified: QualifiedDiagnosticJudgment[];
	errors: DiagnosticRejectionCode[];
	notes: string[];
}

/**
 * E5.2-B2-B1-R1 (F02): the only fields a model may put on one observation.
 *
 * Everything else — identity (`misconception_id`, `question_id`, …), derived
 * state (`side`, `provenance`, `verdict`, `material_conflict`, …) and plain
 * junk — is refused by `qualifyDiagnosticJudgments`.
 */
const RAW_JUDGMENT_KEYS = new Set(["indicator_id", "judgment", "form", "quote"]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function indicatorIndex(plan: MisconceptionDiagnosticPlan): Map<string, { side: DiagnosticIndicatorSide }> {
	const map = new Map<string, { side: DiagnosticIndicatorSide }>();
	for (const indicator of plan.correct_understanding_indicators) map.set(indicator.indicator_id, indicator);
	for (const indicator of plan.misconception_indicators) map.set(indicator.indicator_id, indicator);
	return map;
}

/**
 * 服务端证据资格判定。
 *
 * - `verbatim_quote`：引文非空、长度合规、且是**当前作答**的子串 → `qualified`。
 *   不满足时**降级**为 `not_observed`（不是拒绝整份输出）：引文不存在时正确的
 *   结论是“这条观察不成立”，不是“整份作答无法诊断”。降级会留痕，永不参与确定诊断。
 * - `semantic_paraphrase` / `model_inference`：不得携带引文，且永远是 `weak`。
 * - `not_observed`：不得携带引文。
 *
 * 能力边界（D17-2）：子串校验只证明“引文来自这份作答”，**不证明“引文支持这个
 * 判断”**。模型把引文读反时，服务端无法发现。
 */
export function qualifyDiagnosticJudgments(
	plan: MisconceptionDiagnosticPlan,
	answer: string,
	raw: unknown,
): QualifyResult {
	const index = indicatorIndex(plan);
	const errors: DiagnosticRejectionCode[] = [];
	const notes: string[] = [];
	const seen = new Set<string>();
	const qualified: QualifiedDiagnosticJudgment[] = [];

	if (!Array.isArray(raw)) {
		return { qualified: [], errors: ["MALFORMED_OUTPUT"], notes: ["judgments 不是数组"] };
	}

	for (const item of raw) {
		if (!isPlainObject(item)) {
			errors.push("MALFORMED_OUTPUT");
			notes.push("judgment 不是对象");
			continue;
		}
		// Keep the two dedicated codes for the fields the model most plausibly
		// tries to control; the whitelist below catches everything else.
		if (item.provenance !== undefined) {
			errors.push("MALFORMED_OUTPUT");
			notes.push(`模型不得声明 provenance: ${String(item.indicator_id)}`);
			continue;
		}
		if (item.verdict !== undefined) {
			errors.push("VERDICT_MISMATCH");
			notes.push("模型不得自行声明诊断结论");
			continue;
		}
		// E5.2-B2-B1-R1 (F02): the per-indicator object is a closed schema. Any
		// field the model adds beyond these four is refused instead of ignored —
		// otherwise `misconception_id`, `side`, `material_conflict` and friends
		// would look accepted while silently doing nothing, and a later reader
		// could believe the model had set them.
		const extraKeys = Object.keys(item).filter((key) => !RAW_JUDGMENT_KEYS.has(key));
		if (extraKeys.length > 0) {
			errors.push("MALFORMED_OUTPUT");
			notes.push(`逐指标观察包含不允许的字段: ${extraKeys.join(", ")}`);
			continue;
		}
		// The quote must be a string when present. A number/array/object/null is a
		// format error, not an empty quote: treating it as empty would silently
		// turn a malformed paraphrase into an accepted weak observation.
		if (item.quote !== undefined && typeof item.quote !== "string") {
			errors.push("MALFORMED_OUTPUT");
			notes.push(`quote 不是字符串: ${String(item.indicator_id)}`);
			continue;
		}

		const indicatorId = item.indicator_id;
		if (typeof indicatorId !== "string") {
			errors.push("MALFORMED_OUTPUT");
			notes.push("indicator_id 不是字符串");
			continue;
		}
		const indicator = index.get(indicatorId);
		if (!indicator) {
			errors.push("UNKNOWN_INDICATOR");
			notes.push(`未知指标: ${indicatorId}`);
			continue;
		}
		if (seen.has(indicatorId)) {
			errors.push("DUPLICATE_INDICATOR");
			notes.push(`指标重复判定: ${indicatorId}`);
			continue;
		}
		seen.add(indicatorId);

		const judgment = item.judgment;
		if (judgment !== "supported" && judgment !== "contradicted" && judgment !== "not_observed") {
			errors.push("MALFORMED_OUTPUT");
			notes.push(`判定值不合法: ${String(judgment)}`);
			continue;
		}
		const form = item.form;
		if (form !== "verbatim_quote" && form !== "semantic_paraphrase"
			&& form !== "model_inference" && form !== "not_observed") {
			errors.push("INVALID_FORM");
			notes.push(`证据形式不合法: ${String(form)}`);
			continue;
		}

		// E5.2-B2-B2 (S02): presence is checked on the field itself, not on the
		// trimmed text. A rule that says "must not carry a quote" cannot be
		// satisfied by `quote: ""` or `quote: "   "` — those are still a quote
		// field the model chose to write.
		const hasQuote = Object.prototype.hasOwnProperty.call(item, "quote");
		const quote = typeof item.quote === "string" ? item.quote.trim() : "";

		if (judgment === "not_observed") {
			if (form !== "not_observed" || hasQuote) {
				errors.push("NOT_OBSERVED_WITH_QUOTE");
				notes.push(`not_observed 携带了证据: ${indicatorId}`);
				continue;
			}
			qualified.push({
				indicator_id: indicatorId,
				side: indicator.side,
				judgment: "not_observed",
				form: "not_observed",
				provenance: "none",
				qualification: "未观察到",
			});
			continue;
		}

		if (form === "not_observed") {
			errors.push("INVALID_FORM");
			notes.push(`有结论却使用 not_observed 形式: ${indicatorId}`);
			continue;
		}

		if (form === "verbatim_quote") {
			// A quote field that trims to empty is a format error: the form
			// promises a verbatim excerpt, and there is none.
			if (!quote) {
				errors.push("INVALID_FORM");
				notes.push(`verbatim_quote 缺少引文: ${indicatorId}`);
				continue;
			}
			if (quote.length > MAX_QUOTE_CHARS) {
				qualified.push({
					indicator_id: indicatorId,
					side: indicator.side,
					judgment: "not_observed",
					form: "verbatim_quote",
					provenance: "none",
					qualification: `引文超长（${quote.length} > ${MAX_QUOTE_CHARS}）`,
				});
				notes.push(`quote_too_long: ${indicatorId}`);
				continue;
			}
			if (!answer.includes(quote)) {
				qualified.push({
					indicator_id: indicatorId,
					side: indicator.side,
					judgment: "not_observed",
					form: "verbatim_quote",
					provenance: "none",
					qualification: "引文不在当前作答中",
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
				qualification: "引文存在于当前作答",
			});
			continue;
		}

		// semantic_paraphrase / model_inference
		if (hasQuote) {
			errors.push("INVALID_FORM");
			notes.push(`${form} 不得携带引文: ${indicatorId}`);
			continue;
		}
		qualified.push({
			indicator_id: indicatorId,
			side: indicator.side,
			judgment,
			form,
			provenance: "weak",
			qualification: form === "semantic_paraphrase"
				? "语义概括：不能单独支撑确定诊断"
				: "模型推断：不是学习者证据",
		});
	}

	// 必须覆盖计划里的全部指标：缺一条就无法区分“未观察到”与“漏判”。
	for (const id of index.keys()) {
		if (!seen.has(id)) {
			errors.push("MISSING_INDICATOR");
			notes.push(`缺少指标判定: ${id}`);
		}
	}

	return { qualified, errors, notes };
}

function groupSatisfied(group: DiagnosticEvidenceGroup, byId: Map<string, QualifiedDiagnosticJudgment>): boolean {
	const judged = group.indicator_ids.map((id) => byId.get(id));
	const qualifies = (item: QualifiedDiagnosticJudgment | undefined) =>
		item !== undefined && item.judgment === "supported" && item.provenance === "qualified";
	return group.matching === "all" ? judged.every(qualifies) : judged.some(qualifies);
}

/** 组内是否存在 qualified `contradicted`。 */
function groupHasQualifiedContradiction(
	group: DiagnosticEvidenceGroup,
	byId: Map<string, QualifiedDiagnosticJudgment>,
): boolean {
	return group.indicator_ids.some((id) => {
		const item = byId.get(id);
		return item !== undefined && item.judgment === "contradicted" && item.provenance === "qualified";
	});
}

/** 组内是否存在 qualified `supported`（仅用于「关键组未成立但已有反向支持」）。 */
function groupHasQualifiedSupport(
	group: DiagnosticEvidenceGroup,
	byId: Map<string, QualifiedDiagnosticJudgment>,
): boolean {
	return group.indicator_ids.some((id) => {
		const item = byId.get(id);
		return item !== undefined && item.judgment === "supported" && item.provenance === "qualified";
	});
}

/**
 * 从已资格化的判定推导布尔量 + 两个保守保护标记。
 *
 * verdict 只依赖这些量，因此互斥性可以在布尔空间里穷举证明
 * （见 `diagnostic-derive.test.ts`）。
 */
export function deriveDiagnosis(plan: MisconceptionDiagnosticPlan, qualified: QualifiedDiagnosticJudgment[]): DiagnosisBasis {
	const byId = new Map(qualified.map((item) => [item.indicator_id, item]));
	const satisfiedGroups: string[] = [];
	const unsatisfiedRequired: string[] = [];
	const conflictGroups: string[] = [];
	// E5.2-B2-B1-R1 (F01): a signature group that is not satisfied but holds a
	// qualified `supported` member. "The signature is incomplete" is not "no
	// reverse evidence was observed", so it must block a clean correct verdict.
	const incompleteSignatureGroups: string[] = [];

	// 指标 -> 组目的。一个指标只属于一个组（validateDiagnosticPlan 已保证）。
	const purposeOf = new Map<string, DiagnosticGroupPurpose>();
	for (const group of plan.evidence_groups) {
		for (const id of group.indicator_ids) purposeOf.set(id, group.purpose);
	}

	let signature = false;
	let requiredCount = 0;
	let requiredSatisfied = 0;

	for (const group of plan.evidence_groups) {
		const ok = groupSatisfied(group, byId);
		if (ok) satisfiedGroups.push(group.group_id);
		if (group.purpose === "misconception_signature") {
			if (ok) signature = true;
			// Only qualified `supported` counts; weak / paraphrase / inference /
			// not_observed never trigger this guard.
			else if (groupHasQualifiedSupport(group, byId)) incompleteSignatureGroups.push(group.group_id);
		}
		if (group.purpose === "required_correct_understanding") {
			requiredCount += 1;
			if (ok) requiredSatisfied += 1;
			else unsatisfiedRequired.push(group.group_id);
			// 实质性矛盾：组已满足，但组内还有一条 qualified 的明确否定。
			// `all` 组若含 contradicted 本就不满足，因此这里只可能命中 `any` 组。
			if (ok && groupHasQualifiedContradiction(group, byId)) conflictGroups.push(group.group_id);
		}
	}

	// 正向进展：只认正确理解侧、属于正确证据组、且资格合格的 supported。
	// contradicted 不计入：明确否认误区不等于具备正确理解证据。
	// 误区侧任何 supported 都不计入（R1 修正，缺陷 D-01）。
	const positiveSources: string[] = [];
	for (const item of qualified) {
		if (item.side !== "correct_understanding") continue;
		if (item.judgment !== "supported") continue;
		if (item.provenance !== "qualified") continue;
		const purpose = purposeOf.get(item.indicator_id);
		if (purpose !== "required_correct_understanding" && purpose !== "supporting_correct_understanding") continue;
		positiveSources.push(item.indicator_id);
	}

	return {
		signature_satisfied: signature,
		all_required_satisfied: requiredCount > 0 && requiredSatisfied === requiredCount,
		positive_progress: positiveSources.length > 0,
		satisfied_groups: satisfiedGroups,
		unsatisfied_required_groups: unsatisfiedRequired,
		positive_sources: positiveSources,
		conflict_groups: conflictGroups,
		material_conflict: conflictGroups.length > 0,
		incomplete_signature_support: incompleteSignatureGroups.length > 0,
		incomplete_signature_groups: incompleteSignatureGroups,
	};
}

/**
 * 互斥优先级阶梯（R1 + 矛盾保护 + R1 修正的不完整关键证据保护）。
 *
 *   R2  signature                                   → misconception_present
 *   R3  ¬signature ∧ all_required ∧ ¬conflict ∧ ¬incomplete → correct_understanding
 *   R4  ¬R3 ∧ positive                              → partial_understanding
 *   R5  其余                                         → insufficient_evidence
 *
 * 每一级都显式否定前一级的条件，最后一级是前面的补集。
 * R3 与 R4 的条件互斥（R4 取 R3 条件的否定），R4 与 R5 由 positive 互斥。
 *
 * F01（E5.2-B2-B1-R1）：「关键组未成立」不等于「没有观察到反向证据」。
 * `incomplete_signature_support` 把「关键组已有合格支持成员、但组本身未满足」
 * 降级到 R4，而不是无条件判 correct_understanding。这是保守保护，不宣称服务端
 * 能理解自然语言语义矛盾。
 */
export function verdictFromBasis(basis: DiagnosisBasis): { verdict: MisconceptionDiagnosisVerdict; path: string[] } {
	const path: string[] = [];
	if (basis.signature_satisfied) {
		path.push("R2: 指定误区关键证据组成立 -> misconception_present");
		return { verdict: "misconception_present", path };
	}
	path.push("R2: 指定误区关键证据组未成立");

	const cleanCorrect = basis.all_required_satisfied
		&& !basis.material_conflict
		&& !basis.incomplete_signature_support;
	if (cleanCorrect) {
		path.push("R3: 必要正确理解组全部满足、无实质矛盾且无未完整的关键证据 -> correct_understanding");
		return { verdict: "correct_understanding", path };
	}
	if (basis.all_required_satisfied && basis.material_conflict) {
		path.push(`R3: 必要组满足但存在实质矛盾（${basis.conflict_groups.join(",")}），不判正确理解`);
	} else if (basis.all_required_satisfied && basis.incomplete_signature_support) {
		path.push(`R3: 必要组满足，但关键误区组存在未完整的合格反向证据（${(basis.incomplete_signature_groups ?? []).join(",")}），不判正确理解`);
	} else {
		path.push("R3: 必要正确理解组不完整");
	}

	if (basis.positive_progress) {
		path.push(`R4: 存在正确侧合格正面证据（${basis.positive_sources.join(",")}） -> partial_understanding`);
		return { verdict: "partial_understanding", path };
	}
	path.push("R5: 没有正确侧合格正面证据 -> insufficient_evidence");
	return { verdict: "insufficient_evidence", path };
}

export interface DiagnosticOutcome {
	verdict: MisconceptionDiagnosisVerdict;
	basis: DiagnosisBasis;
	judgments: QualifiedDiagnosticJudgment[];
	path: string[];
}

export type DiagnosticEvaluation =
	| { ok: true; outcome: DiagnosticOutcome }
	| { ok: false; code: DiagnosticRejectionCode; detail: string; path: string[] };

/**
 * 评分阶段入口：把模型给出的逐指标观察绑定到当前作答，推导唯一 verdict。
 *
 * 调用方必须已经确认：计划来自**冻结题目**、`answer` 来自**已保存的作答**。
 * 本函数不读取任何外部状态，因此不能用它“补造”计划或换一个目标。
 */
export function evaluateDiagnosis(input: {
	plan: MisconceptionDiagnosticPlan;
	answer: string;
	raw: unknown;
}): DiagnosticEvaluation {
	const { qualified, errors, notes } = qualifyDiagnosticJudgments(input.plan, input.answer, input.raw);
	if (errors.length > 0) {
		return { ok: false, code: errors[0], detail: notes.join("; "), path: ["R1: 证据资格校验失败 -> 拒绝"] };
	}
	const basis = deriveDiagnosis(input.plan, qualified);
	const { verdict, path } = verdictFromBasis(basis);
	return { ok: true, outcome: { verdict, basis, judgments: qualified, path: ["R1: 计划与作答有效", ...path] } };
}

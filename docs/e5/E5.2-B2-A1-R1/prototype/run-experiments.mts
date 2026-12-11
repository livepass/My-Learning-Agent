/**
 * E5.2-B2-A1-R1 实验运行器。
 *
 * 运行：npx tsx docs/e5/E5.2-B2-A1-R1/prototype/run-experiments.mts
 *
 * 覆盖：
 *   - R01–R08：positive_progress 来源修正的确定性用例
 *   - D11–D17：A1 原有实验（回归，不得改变结论）
 *   - 非法输入：原有 11 例 + 运行时 schema 12 例
 *   - 布尔空间 8 行 + 判定空间 64 行
 *   - M1/M2 独立身份
 *
 * 产物写入 docs/e5/E5.2-B2-A1-R1/assets/。
 * 所有作答为合成文本；不调用任何 Provider；不进入生产调用链。
 */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
	derive,
	diagnose,
	jointView,
	qualifyJudgments,
	validatePlan,
	verdictFromDerived,
	MAX_EVIDENCE_CHARS,
	type DiagnosticPlan,
	type RawJudgment,
	type RawModelOutput,
	type Verdict,
} from "./diagnostic-core.mts";
import {
	ANSWERS,
	attempt,
	CROSS_TARGET_ANSWERS,
	CROSS_TARGET_OUTPUTS,
	M1_DESCRIPTION,
	M1_ID,
	M1_OUTPUTS,
	M2_DESCRIPTION,
	M2_ID,
	M2_OUTPUTS,
	PY_CONCEPT_ID,
	PY_PLAN_M1,
	PY_PLAN_M2,
	PY_QUESTION_ID,
	PY_QUESTION_VERSION,
	createMisconceptionId,
} from "./fixtures.mts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const EXPERIMENTS = join(ROOT, "assets", "experiments");
const TABLES = join(ROOT, "assets", "decision-tables");
const TESTS = join(ROOT, "assets", "contract-tests");

const questionM1 = {
	question_id: PY_QUESTION_ID,
	question_version: PY_QUESTION_VERSION,
	question_kind: "application",
};
const questionM2 = {
	question_id: "q_py_assignment_001",
	question_version: "qv1",
	question_kind: "application",
};

interface CaseResult {
	case_id: string;
	purpose: string;
	input: Record<string, unknown>;
	raw_model_output: unknown;
	server_derived: Record<string, unknown>;
	quote_check: Array<Record<string, unknown>>;
	decision_path: string[];
	failure_reason: string | null;
}

const results: CaseResult[] = [];
const assertions: Array<{ id: string; ok: boolean; detail: string }> = [];

function check(id: string, ok: boolean, detail: string) {
	assertions.push({ id, ok, detail });
	if (!ok) process.stderr.write(`FAIL ${id}: ${detail}\n`);
}

function quoteCheck(plan: DiagnosticPlan, answer: string, raw: RawModelOutput) {
	const { qualified } = qualifyJudgments(plan, attempt("probe", answer), raw.judgments);
	return qualified.map((item) => ({
		indicator_id: item.indicator_id,
		side: item.side,
		form: item.form,
		claimed: raw.judgments.find((j) => j.indicator_id === item.indicator_id)?.judgment,
		provenance: item.provenance,
		qualification: item.qualification,
		quote: item.quote ?? null,
		quote_in_answer: item.quote ? answer.includes(item.quote) : null,
	}));
}

function runCase(
	caseId: string,
	purpose: string,
	plan: unknown,
	question: { question_id: string; question_version: string; question_kind: string },
	answer: string,
	raw: RawModelOutput | null,
	authoritative: string | undefined,
	extra: Record<string, unknown> = {},
	attemptIdOverride?: string,
): ReturnType<typeof diagnose> {
	const att = attempt(attemptIdOverride ?? raw?.attempt_id ?? "a_probe", answer);
	const outcome = diagnose({
		plan,
		question,
		attempt: att,
		model: raw ?? { attempt_id: att.attempt_id, judgments: [] },
		authoritative_misconception_id: authoritative,
	});

	results.push({
		case_id: caseId,
		purpose,
		input: {
			answer,
			answer_sha256: att.answer_sha256,
			plan_id: (plan as DiagnosticPlan | null)?.misconception_id ?? null,
			question,
			authoritative_misconception_id: authoritative ?? null,
			...extra,
		},
		raw_model_output: raw,
		server_derived:
			outcome.status === "diagnosed"
				? { verdict: outcome.verdict, basis: outcome.basis, judgments: outcome.judgments }
				: { rejection: outcome.code, detail: outcome.detail },
		quote_check: plan && raw ? quoteCheck(plan as DiagnosticPlan, answer, raw) : [],
		decision_path: outcome.path,
		failure_reason: outcome.status === "rejected" ? outcome.detail : null,
	});
	return outcome;
}

function verdictOf(outcome: ReturnType<typeof diagnose>): Verdict | "REJECTED" {
	return outcome.status === "diagnosed" ? outcome.verdict : "REJECTED";
}

// ---------------------------------------------------------------------------
// R01–R08 专用计划：1 必要正确 / 1 辅助正确 / 1 关键误区 / 1 非关键误区
// ---------------------------------------------------------------------------

/**
 * R 计划刻意使用**两个**必要组：R02（只满足一个必要组）与 R05（全部满足）
 * 才能区分开。若只有一个必要组，R02 会直接成为 correct_understanding，
 * 无法检验“必要证据不完整”这一档。
 *
 * 另外，m_aux 不属于任何组，专门用于 R01：它证明“非关键误区证据 supported”
 * 不能推动 partial_understanding。
 */
const R_PLAN: DiagnosticPlan = {
	diagnostic_version: "d1",
	misconception_id: M1_ID,
	question_id: "q_r01",
	question_version: "v1",
	question_kind: "application",
	correct_understanding_indicators: [
		{ indicator_id: "c_req_a", side: "correct_understanding", description: "必要正确理解 A（外层）" },
		{ indicator_id: "c_req_b", side: "correct_understanding", description: "必要正确理解 B（内层）" },
		{ indicator_id: "c_sup", side: "correct_understanding", description: "辅助正确理解" },
	],
	misconception_indicators: [
		{ indicator_id: "m_sig", side: "misconception", description: "关键误区表现" },
		{ indicator_id: "m_aux", side: "misconception", description: "非关键误区表现（不属于任何组）" },
	],
	evidence_groups: [
		{ group_id: "g_req_a", purpose: "required_correct_understanding", indicator_ids: ["c_req_a"], matching: "any" },
		{ group_id: "g_req_b", purpose: "required_correct_understanding", indicator_ids: ["c_req_b"], matching: "any" },
		{ group_id: "g_sup", purpose: "supporting_correct_understanding", indicator_ids: ["c_sup"], matching: "any" },
		{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_sig"], matching: "any" },
	],
};

const R_QUESTION = { question_id: "q_r01", question_version: "v1", question_kind: "application" };
const R_ANSWER = "外层是新对象，内层是同一个对象。";

function rJudgment(
	id: string,
	judgment: RawJudgment["judgment"],
	form: RawJudgment["form"],
	quote?: string,
): RawJudgment {
	return { indicator_id: id, judgment, form, quote };
}

function rOutput(attemptId: string, judgments: RawJudgment[]): RawModelOutput {
	return { attempt_id: attemptId, judgments };
}

/** 构造一条“全部未观察”的判定。 */
function allNotObserved(): RawJudgment[] {
	return [
		rJudgment("c_req_a", "not_observed", "not_observed"),
		rJudgment("c_req_b", "not_observed", "not_observed"),
		rJudgment("c_sup", "not_observed", "not_observed"),
		rJudgment("m_sig", "not_observed", "not_observed"),
		rJudgment("m_aux", "not_observed", "not_observed"),
	];
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function main() {
	await mkdir(EXPERIMENTS, { recursive: true });
	await mkdir(TABLES, { recursive: true });
	await mkdir(TESTS, { recursive: true });

	// =========================================================================
	// R01–R08：positive_progress 来源
	// =========================================================================

	const rCases: Array<{
		id: string;
		purpose: string;
		judgments: RawJudgment[];
		expect: Verdict;
	}> = [
		{
			id: "R01",
			purpose: "only a non-signature misconception indicator supported -> insufficient_evidence",
			judgments: [
				rJudgment("c_req_a", "not_observed", "not_observed"),
				rJudgment("c_req_b", "not_observed", "not_observed"),
				rJudgment("c_sup", "not_observed", "not_observed"),
				rJudgment("m_sig", "not_observed", "not_observed"),
				rJudgment("m_aux", "supported", "verbatim_quote", "内层是同一个对象"),
			],
			expect: "insufficient_evidence",
		},
		{
			id: "R02",
			purpose: "one of two required correct groups satisfied -> partial_understanding",
			judgments: [
				rJudgment("c_req_a", "supported", "verbatim_quote", "外层是新对象"),
				rJudgment("c_req_b", "not_observed", "not_observed"),
				rJudgment("c_sup", "not_observed", "not_observed"),
				rJudgment("m_sig", "not_observed", "not_observed"),
				rJudgment("m_aux", "not_observed", "not_observed"),
			],
			expect: "partial_understanding",
		},
		{
			id: "R03",
			purpose: "only signature misconception supported -> misconception_present",
			judgments: [
				rJudgment("c_req_a", "not_observed", "not_observed"),
				rJudgment("c_req_b", "not_observed", "not_observed"),
				rJudgment("c_sup", "not_observed", "not_observed"),
				rJudgment("m_sig", "supported", "verbatim_quote", "内层是同一个对象"),
				rJudgment("m_aux", "not_observed", "not_observed"),
			],
			expect: "misconception_present",
		},
		{
			id: "R04",
			purpose: "correct evidence and signature evidence together -> misconception_present",
			judgments: [
				rJudgment("c_req_a", "supported", "verbatim_quote", "外层是新对象"),
				rJudgment("c_req_b", "supported", "verbatim_quote", "内层是同一个对象"),
				rJudgment("c_sup", "not_observed", "not_observed"),
				rJudgment("m_sig", "supported", "verbatim_quote", "内层是同一个对象"),
				rJudgment("m_aux", "not_observed", "not_observed"),
			],
			expect: "misconception_present",
		},
		{
			id: "R05",
			purpose: "all required correct groups satisfied -> correct_understanding",
			judgments: [
				rJudgment("c_req_a", "supported", "verbatim_quote", "外层是新对象"),
				rJudgment("c_req_b", "supported", "verbatim_quote", "内层是同一个对象"),
				rJudgment("c_sup", "not_observed", "not_observed"),
				rJudgment("m_sig", "contradicted", "verbatim_quote", "内层是同一个对象"),
				rJudgment("m_aux", "not_observed", "not_observed"),
			],
			expect: "correct_understanding",
		},
		{
			id: "R06",
			purpose: "only paraphrase correct evidence -> insufficient_evidence",
			judgments: [
				rJudgment("c_req_a", "supported", "semantic_paraphrase"),
				rJudgment("c_req_b", "not_observed", "not_observed"),
				rJudgment("c_sup", "not_observed", "not_observed"),
				rJudgment("m_sig", "not_observed", "not_observed"),
				rJudgment("m_aux", "not_observed", "not_observed"),
			],
			expect: "insufficient_evidence",
		},
		{
			id: "R07",
			purpose: "only supporting correct evidence -> partial_understanding",
			judgments: [
				rJudgment("c_req_a", "not_observed", "not_observed"),
				rJudgment("c_req_b", "not_observed", "not_observed"),
				rJudgment("c_sup", "supported", "verbatim_quote", "内层是同一个对象"),
				rJudgment("m_sig", "not_observed", "not_observed"),
				rJudgment("m_aux", "not_observed", "not_observed"),
			],
			expect: "partial_understanding",
		},
		{
			id: "R08",
			purpose: "required evidence incomplete and everything else not observed -> insufficient_evidence",
			judgments: [
				rJudgment("c_req_a", "contradicted", "verbatim_quote", "外层是新对象"),
				rJudgment("c_req_b", "not_observed", "not_observed"),
				rJudgment("c_sup", "not_observed", "not_observed"),
				rJudgment("m_sig", "not_observed", "not_observed"),
				rJudgment("m_aux", "not_observed", "not_observed"),
			],
			expect: "insufficient_evidence",
		},
	];

	for (const testCase of rCases) {
		const outcome = runCase(
			testCase.id,
			testCase.purpose,
			R_PLAN,
			R_QUESTION,
			R_ANSWER,
			rOutput(`a_${testCase.id}`, testCase.judgments),
			M1_ID,
		);
		const ok = verdictOf(outcome) === testCase.expect;
		check(testCase.id, ok, `got ${verdictOf(outcome)}, expected ${testCase.expect}`);
	}

	// 显式证明：R01 的 positive_progress 必须为 false，且 positive_sources 为空。
	const r01 = results.find((item) => item.case_id === "R01");
	const r01Basis = r01?.server_derived.basis as Record<string, unknown> | undefined;
	check(
		"R01-positive-progress-false",
		r01Basis?.positive_progress === false && Array.isArray(r01Basis?.positive_sources) &&
			(r01Basis.positive_sources as string[]).length === 0,
		`basis=${JSON.stringify(r01Basis)}`,
	);

	// =========================================================================
	// D11–D17 回归
	// =========================================================================

	const regression: Array<{ id: string; outcome: ReturnType<typeof diagnose>; expect: Verdict }> = [];

	const d11 = runCase(
		"D11",
		"explicit I-don't-know answer must not be read as a misconception",
		PY_PLAN_M1, questionM1, ANSWERS.dont_know, M1_OUTPUTS.dont_know, M1_ID,
	);
	regression.push({ id: "D11", outcome: d11, expect: "insufficient_evidence" });

	const d12 = runCase(
		"D12",
		"irrelevant answer must not be attributed to the target misconception",
		PY_PLAN_M1, questionM1, ANSWERS.irrelevant, M1_OUTPUTS.irrelevant, M1_ID,
	);
	regression.push({ id: "D12", outcome: d12, expect: "insufficient_evidence" });

	const d13 = runCase(
		"D13",
		"supporting correct evidence alone must not yield correct_understanding",
		PY_PLAN_M1, questionM1, ANSWERS.outer_only, M1_OUTPUTS.outer_only, M1_ID,
	);
	regression.push({ id: "D13", outcome: d13, expect: "partial_understanding" });

	const d14 = runCase(
		"D14",
		"correct and misconception evidence together must resolve to misconception_present",
		PY_PLAN_M1, questionM1, ANSWERS.correct_plus_misconception, M1_OUTPUTS.correct_plus_misconception, M1_ID,
	);
	regression.push({ id: "D14", outcome: d14, expect: "misconception_present" });

	const d15 = runCase(
		"D15",
		"denying the misconception is not the same as demonstrating understanding",
		PY_PLAN_M1, questionM1, ANSWERS.deny_only, M1_OUTPUTS.deny_only, M1_ID,
	);
	regression.push({ id: "D15", outcome: d15, expect: "insufficient_evidence" });

	const full = runCase(
		"D00-baseline-full-correct",
		"complete correct evidence yields correct_understanding",
		PY_PLAN_M1, questionM1, ANSWERS.full_correct, M1_OUTPUTS.full_correct, M1_ID,
	);
	regression.push({ id: "D00", outcome: full, expect: "correct_understanding" });

	for (const item of regression) {
		check(`${item.id}-regression`, verdictOf(item.outcome) === item.expect, `got ${verdictOf(item.outcome)}, expected ${item.expect}`);
	}

	// D16：M1/M2 独立身份
	check(
		"D16-identity",
		M1_ID !== M2_ID &&
			M1_ID === createMisconceptionId(PY_CONCEPT_ID, M1_DESCRIPTION) &&
			M2_ID === createMisconceptionId(PY_CONCEPT_ID, M2_DESCRIPTION),
		`M1=${M1_ID} M2=${M2_ID}`,
	);

	const d16: Array<{ answer_key: string; m1: string; m2: string }> = [];
	for (const [key, answer] of Object.entries(CROSS_TARGET_ANSWERS) as Array<
		[keyof typeof CROSS_TARGET_ANSWERS, string]
	>) {
		const pair = CROSS_TARGET_OUTPUTS[key];
		const m1Outcome = runCase(
			`D16-${key}-under-M1`, "same answer scored under M1 plan",
			PY_PLAN_M1, questionM1, answer, pair.m1, M1_ID,
		);
		const m2Outcome = runCase(
			`D16-${key}-under-M2`, "same answer scored under M2 plan",
			PY_PLAN_M2, questionM2, answer, pair.m2, M2_ID,
		);
		d16.push({ answer_key: key, m1: verdictOf(m1Outcome), m2: verdictOf(m2Outcome) });
	}
	const m1Exhibits = d16.find((row) => row.answer_key === "exhibits_m1")!;
	const m2Exhibits = d16.find((row) => row.answer_key === "exhibits_m2")!;
	check(
		"D16-not-interchangeable",
		m1Exhibits.m1 === "misconception_present" &&
			m1Exhibits.m2 !== "misconception_present" &&
			m2Exhibits.m2 === "misconception_present" &&
			m2Exhibits.m1 !== "misconception_present",
		`M1 answer: M1=${m1Exhibits.m1} M2=${m1Exhibits.m2}; M2 answer: M1=${m2Exhibits.m1} M2=${m2Exhibits.m2}`,
	);

	// D17：引文真实性八种情形
	const answer = ANSWERS.full_correct;
	const base = (judgments: RawJudgment[]): RawModelOutput => ({ attempt_id: "a_full_correct", judgments });
	const j = (
		id: string,
		judgment: RawJudgment["judgment"],
		form: RawJudgment["form"],
		quote?: string,
	): RawJudgment => ({ indicator_id: id, judgment, form, quote });

	const d17Cases: Array<{ id: string; purpose: string; raw: RawModelOutput; expectVerdict: Verdict | "REJECTED"; note: string }> = [
		{
			id: "D17-1-quote-exists-correct",
			purpose: "quote exists and interpretation is correct -> qualified",
			raw: base([
				j("c_outer", "supported", "verbatim_quote", "只创建了一个新的外层列表"),
				j("c_inner", "supported", "verbatim_quote", "内层列表还是同一个对象"),
				j("c_predict", "not_observed", "not_observed"),
				j("m_recursive", "contradicted", "verbatim_quote", "内层列表还是同一个对象"),
				j("m_derive", "not_observed", "not_observed"),
			]),
			expectVerdict: "correct_understanding",
			note: "normal path",
		},
		{
			id: "D17-2-quote-exists-misread",
			purpose: "quote exists but the model reads the opposite meaning; substring check cannot catch this",
			raw: base([
				j("c_outer", "not_observed", "not_observed"),
				j("c_inner", "contradicted", "verbatim_quote", "内层列表还是同一个对象"),
				j("c_predict", "not_observed", "not_observed"),
				j("m_recursive", "supported", "verbatim_quote", "内层列表还是同一个对象"),
				j("m_derive", "not_observed", "not_observed"),
			]),
			expectVerdict: "misconception_present",
			note: "documented limitation: substring validation proves provenance only",
		},
		{
			id: "D17-3-quote-absent",
			purpose: "quote does not exist in the answer -> downgraded to not_observed",
			raw: base([
				j("c_outer", "supported", "verbatim_quote", "浅拷贝会复制整个对象图"),
				j("c_inner", "not_observed", "not_observed"),
				j("c_predict", "not_observed", "not_observed"),
				j("m_recursive", "not_observed", "not_observed"),
				j("m_derive", "not_observed", "not_observed"),
			]),
			expectVerdict: "insufficient_evidence",
			note: "downgraded",
		},
		{
			id: "D17-4-paraphrase-evasion",
			purpose: "declaring paraphrase must not satisfy a misconception signature",
			raw: base([
				j("c_outer", "not_observed", "not_observed"),
				j("c_inner", "not_observed", "not_observed"),
				j("c_predict", "not_observed", "not_observed"),
				j("m_recursive", "supported", "semantic_paraphrase"),
				j("m_derive", "not_observed", "not_observed"),
			]),
			expectVerdict: "insufficient_evidence",
			note: "weak provenance cannot trigger signature",
		},
		{
			id: "D17-5-cross-attempt-quote",
			purpose: "quote taken from another attempt must fail the current-answer substring check",
			raw: base([
				j("c_outer", "supported", "verbatim_quote", "浅拷贝会把嵌套列表也复制一份"),
				j("c_inner", "not_observed", "not_observed"),
				j("c_predict", "not_observed", "not_observed"),
				j("m_recursive", "not_observed", "not_observed"),
				j("m_derive", "not_observed", "not_observed"),
			]),
			expectVerdict: "insufficient_evidence",
			note: "quote belongs to another attempt",
		},
		{
			id: "D17-6-inference-without-evidence",
			purpose: "model inference must never be qualified",
			raw: base([
				j("c_outer", "supported", "model_inference"),
				j("c_inner", "supported", "model_inference"),
				j("c_predict", "not_observed", "not_observed"),
				j("m_recursive", "not_observed", "not_observed"),
				j("m_derive", "not_observed", "not_observed"),
			]),
			expectVerdict: "insufficient_evidence",
			note: "inference has no provenance",
		},
		{
			id: "D17-7-not-observed-with-quote",
			purpose: "not_observed carrying a quote is a malformed output",
			raw: base([
				j("c_outer", "not_observed", "not_observed", "只创建了一个新的外层列表"),
				j("c_inner", "not_observed", "not_observed"),
				j("c_predict", "not_observed", "not_observed"),
				j("m_recursive", "not_observed", "not_observed"),
				j("m_derive", "not_observed", "not_observed"),
			]),
			expectVerdict: "REJECTED",
			note: "structural error",
		},
		{
			id: "D17-8-quote-too-long",
			purpose: `quote longer than ${MAX_EVIDENCE_CHARS} chars is downgraded`,
			raw: base([
				j("c_outer", "supported", "verbatim_quote", answer + answer),
				j("c_inner", "not_observed", "not_observed"),
				j("c_predict", "not_observed", "not_observed"),
				j("m_recursive", "not_observed", "not_observed"),
				j("m_derive", "not_observed", "not_observed"),
			]),
			expectVerdict: "insufficient_evidence",
			note: "downgraded",
		},
	];

	const d17Summary: Array<{ id: string; verdict: string; ok: boolean; expect: string; note: string }> = [];
	for (const testCase of d17Cases) {
		const outcome = runCase(testCase.id, testCase.purpose, PY_PLAN_M1, questionM1, answer, testCase.raw, M1_ID);
		const ok = verdictOf(outcome) === testCase.expectVerdict;
		d17Summary.push({
			id: testCase.id,
			verdict: verdictOf(outcome),
			ok,
			expect: testCase.expectVerdict,
			note: testCase.note,
		});
		check(testCase.id, ok, `got ${verdictOf(outcome)}, expected ${testCase.expectVerdict}`);
	}

	// =========================================================================
	// 原有非法输入（11 例）
	// =========================================================================

	const rejectionCases: Array<{
		id: string;
		plan: unknown;
		question: typeof questionM1;
		answer: string;
		raw: RawModelOutput;
		authoritative: string | undefined;
		expectCode: string;
		attemptIdOverride?: string;
	}> = [
		{
			id: "X-plan-invalid-dangling",
			plan: {
				...PY_PLAN_M1,
				evidence_groups: [
					...PY_PLAN_M1.evidence_groups,
					{ group_id: "g_bad", purpose: "required_correct_understanding", indicator_ids: ["c_missing"], matching: "any" },
				],
			},
			question: questionM1, answer: ANSWERS.full_correct, raw: M1_OUTPUTS.full_correct,
			authoritative: M1_ID, expectCode: "INVALID_PLAN",
		},
		{
			id: "X-plan-indicator-two-groups",
			plan: {
				...PY_PLAN_M1,
				evidence_groups: [
					...PY_PLAN_M1.evidence_groups,
					{ group_id: "g_dup", purpose: "required_correct_understanding", indicator_ids: ["c_inner"], matching: "any" },
				],
			},
			question: questionM1, answer: ANSWERS.full_correct, raw: M1_OUTPUTS.full_correct,
			authoritative: M1_ID, expectCode: "INVALID_PLAN",
		},
		{
			id: "X-plan-question-mismatch",
			plan: PY_PLAN_M1,
			question: { ...questionM1, question_version: "qv2" },
			answer: ANSWERS.full_correct, raw: M1_OUTPUTS.full_correct,
			authoritative: M1_ID, expectCode: "PLAN_QUESTION_MISMATCH",
		},
		{
			id: "X-attempt-mismatch",
			plan: PY_PLAN_M1, question: questionM1, answer: ANSWERS.full_correct,
			raw: { ...M1_OUTPUTS.full_correct, attempt_id: "a_other" },
			authoritative: M1_ID, expectCode: "ATTEMPT_MISMATCH", attemptIdOverride: "a_full_correct",
		},
		{
			id: "X-authoritative-id-mismatch",
			plan: PY_PLAN_M1, question: questionM1, answer: ANSWERS.full_correct,
			raw: M1_OUTPUTS.full_correct, authoritative: M2_ID, expectCode: "MODEL_MISCONCEPTION_ID",
		},
		{
			id: "X-missing-indicator",
			plan: PY_PLAN_M1, question: questionM1, answer: ANSWERS.full_correct,
			raw: { attempt_id: "a_full_correct", judgments: M1_OUTPUTS.full_correct.judgments.slice(0, 4) },
			authoritative: M1_ID, expectCode: "MISSING_INDICATOR",
		},
		{
			id: "X-duplicate-indicator",
			plan: PY_PLAN_M1, question: questionM1, answer: ANSWERS.full_correct,
			raw: { attempt_id: "a_full_correct", judgments: [...M1_OUTPUTS.full_correct.judgments, M1_OUTPUTS.full_correct.judgments[0]] },
			authoritative: M1_ID, expectCode: "DUPLICATE_INDICATOR",
		},
		{
			id: "X-unknown-indicator",
			plan: PY_PLAN_M1, question: questionM1, answer: ANSWERS.full_correct,
			raw: {
				attempt_id: "a_full_correct",
				judgments: [...M1_OUTPUTS.full_correct.judgments, j("c_extra", "supported", "verbatim_quote", "列表")],
			},
			authoritative: M1_ID, expectCode: "UNKNOWN_INDICATOR",
		},
		{
			id: "X-model-verdict-disagrees",
			plan: PY_PLAN_M1, question: questionM1, answer: ANSWERS.full_correct,
			raw: { ...M1_OUTPUTS.full_correct, verdict: "partial_understanding" },
			authoritative: M1_ID, expectCode: "VERDICT_MISMATCH",
		},
	];

	for (const testCase of rejectionCases) {
		const outcome = runCase(
			testCase.id, "illegal input must be rejected with an explicit code",
			testCase.plan, testCase.question, testCase.answer, testCase.raw,
			testCase.authoritative, {}, testCase.attemptIdOverride,
		);
		const ok = outcome.status === "rejected" && outcome.code === testCase.expectCode;
		check(testCase.id, ok, `got ${outcome.status === "rejected" ? outcome.code : verdictOf(outcome)}`);
	}

	// =========================================================================
	// 运行时 schema 校验（12 例）
	// =========================================================================

	const schemaCases: Array<{ id: string; plan: unknown; expect: "ok" | "invalid"; note: string }> = [
		{ id: "S01-null", plan: null, expect: "invalid", note: "null plan" },
		{ id: "S02-undefined", plan: undefined, expect: "invalid", note: "undefined plan" },
		{ id: "S03-array", plan: [PY_PLAN_M1], expect: "invalid", note: "array instead of object" },
		{ id: "S04-string", plan: "not a plan", expect: "invalid", note: "string instead of object" },
		{
			id: "S05-wrong-field-type",
			plan: { ...PY_PLAN_M1, misconception_id: 12345 },
			expect: "invalid",
			note: "misconception_id is a number",
		},
		{
			id: "S06-unknown-field",
			plan: { ...PY_PLAN_M1, extra_field: "x" },
			expect: "invalid",
			note: "unknown plan key",
		},
		{
			id: "S07-invalid-purpose",
			plan: {
				...PY_PLAN_M1,
				evidence_groups: [
					...PY_PLAN_M1.evidence_groups,
					{ group_id: "g_x", purpose: "bogus_purpose", indicator_ids: ["c_predict"], matching: "any" },
				],
			},
			expect: "invalid",
			note: "unknown group purpose",
		},
		{
			id: "S08-invalid-matching",
			plan: {
				...PY_PLAN_M1,
				evidence_groups: [
					...PY_PLAN_M1.evidence_groups,
					{ group_id: "g_y", purpose: "supporting_correct_understanding", indicator_ids: ["c_predict"], matching: "some" },
				],
			},
			expect: "invalid",
			note: "matching is neither any nor all",
		},
		{
			id: "S09-overlong-description",
			plan: {
				...PY_PLAN_M1,
				correct_understanding_indicators: PY_PLAN_M1.correct_understanding_indicators.map((item, index) =>
					index === 0 ? { ...item, description: "x".repeat(5000) } : item,
				),
			},
			expect: "invalid",
			note: "description exceeds limit",
		},
		{
			id: "S10-duplicate-indicator",
			plan: {
				...PY_PLAN_M1,
				correct_understanding_indicators: [
					...PY_PLAN_M1.correct_understanding_indicators,
					{ indicator_id: "c_outer", side: "correct_understanding", description: "duplicate" },
				],
			},
			expect: "invalid",
			note: "duplicate indicator id",
		},
		{
			id: "S11-cross-side-group",
			plan: {
				...PY_PLAN_M1,
				evidence_groups: PY_PLAN_M1.evidence_groups.map((group) =>
					group.group_id === "g_outer" ? { ...group, indicator_ids: ["m_recursive"] } : group,
				),
			},
			expect: "invalid",
			note: "required correct group references a misconception indicator",
		},
		{
			id: "S12-no-signature-group",
			plan: {
				...PY_PLAN_M1,
				evidence_groups: PY_PLAN_M1.evidence_groups.filter(
					(group) => group.purpose !== "misconception_signature",
				),
			},
			expect: "invalid",
			note: "no misconception signature group",
		},
		{
			id: "S13-no-required-group",
			plan: {
				...PY_PLAN_M1,
				evidence_groups: PY_PLAN_M1.evidence_groups.map((group) =>
					group.purpose === "required_correct_understanding"
						? { ...group, purpose: "supporting_correct_understanding" }
						: group,
				),
			},
			expect: "invalid",
			note: "no required correct-understanding group: correct_understanding would be undefined",
		},
		{
			id: "S14-dangling-reference",
			plan: {
				...PY_PLAN_M1,
				evidence_groups: PY_PLAN_M1.evidence_groups.map((group) =>
					group.group_id === "g_outer" ? { ...group, indicator_ids: ["c_ghost"] } : group,
				),
			},
			expect: "invalid",
			note: "group references an indicator that does not exist",
		},
		{
			id: "S15-correct-indicator-ungrouped",
			plan: {
				...PY_PLAN_M1,
				correct_understanding_indicators: [
					...PY_PLAN_M1.correct_understanding_indicators,
					{ indicator_id: "c_dead", side: "correct_understanding", description: "不属于任何组" },
				],
			},
			expect: "invalid",
			note: "a correct indicator outside every group never participates in the verdict",
		},
	];

	const schemaSummary: Array<{ id: string; ok: boolean; errors: string[]; note: string }> = [];
	for (const testCase of schemaCases) {
		const validation = validatePlan(testCase.plan);
		const ok = testCase.expect === "ok" ? validation.ok : !validation.ok;
		schemaSummary.push({ id: testCase.id, ok, errors: validation.errors, note: testCase.note });
		check(testCase.id, ok, `expected ${testCase.expect}, got ${validation.ok ? "ok" : validation.errors.join("; ")}`);
	}

	// 正常计划必须通过运行时校验
	check("S00-valid-plan", validatePlan(PY_PLAN_M1).ok && validatePlan(PY_PLAN_M2).ok, "baseline plans must validate");

	// =========================================================================
	// 布尔空间与判定空间
	// =========================================================================

	const booleanRows: Array<Record<string, unknown>> = [];
	for (const signature of [false, true]) {
		for (const allRequired of [false, true]) {
			for (const positive of [false, true]) {
				const { verdict, path } = verdictFromDerived({
					signature_satisfied: signature,
					all_required_satisfied: allRequired,
					positive_progress: positive,
					satisfied_groups: [],
					unsatisfied_required_groups: [],
					positive_sources: [],
				});
				booleanRows.push({ signature, all_required: allRequired, positive, verdict, path });
			}
		}
	}
	check("G06-boolean-space-size", booleanRows.length === 8, `${booleanRows.length} rows`);
	check("G06-no-unreachable", booleanRows.every((row) => typeof row.verdict === "string"), "every combination maps to a verdict");

	// 判定空间：3 指标（必要正确 / 辅助正确 / 关键误区）
	const exhaustivePlan: DiagnosticPlan = {
		diagnostic_version: "d1",
		misconception_id: M1_ID,
		question_id: "q_exhaustive",
		question_version: "qv1",
		question_kind: "application",
		correct_understanding_indicators: [
			{ indicator_id: "c_req", side: "correct_understanding", description: "required correct evidence" },
			{ indicator_id: "c_sup", side: "correct_understanding", description: "supporting correct evidence" },
		],
		misconception_indicators: [
			{ indicator_id: "m_sig", side: "misconception", description: "misconception signature" },
		],
		evidence_groups: [
			{ group_id: "g_req", purpose: "required_correct_understanding", indicator_ids: ["c_req"], matching: "any" },
			{ group_id: "g_sup", purpose: "supporting_correct_understanding", indicator_ids: ["c_sup"], matching: "any" },
			{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_sig"], matching: "any" },
		],
	};
	const exhaustiveAnswer = "alpha beta gamma delta epsilon zeta";
	const optionFor = (id: string, option: number): RawJudgment => {
		switch (option) {
			case 0: return { indicator_id: id, judgment: "supported", form: "verbatim_quote", quote: "alpha beta" };
			case 1: return { indicator_id: id, judgment: "supported", form: "semantic_paraphrase" };
			case 2: return { indicator_id: id, judgment: "contradicted", form: "verbatim_quote", quote: "gamma delta" };
			default: return { indicator_id: id, judgment: "not_observed", form: "not_observed" };
		}
	};

	const exhaustiveRows: Array<Record<string, unknown>> = [];
	const exhaustiveVerdicts = new Map<Verdict, number>();
	for (let a = 0; a < 4; a += 1) {
		for (let b = 0; b < 4; b += 1) {
			for (let c = 0; c < 4; c += 1) {
				const outcome = diagnose({
					plan: exhaustivePlan,
					question: { question_id: "q_exhaustive", question_version: "qv1", question_kind: "application" },
					attempt: attempt("a_exhaustive", exhaustiveAnswer),
					model: { attempt_id: "a_exhaustive", judgments: [optionFor("c_req", a), optionFor("c_sup", b), optionFor("m_sig", c)] },
					authoritative_misconception_id: M1_ID,
				});
				if (outcome.status !== "diagnosed") {
					check(`G06-exhaustive-${a}${b}${c}`, false, `unexpected rejection ${outcome.code}`);
					continue;
				}
				exhaustiveRows.push({
					option_c_req: a,
					option_c_sup: b,
					option_m_sig: c,
					verdict: outcome.verdict,
					signature: outcome.basis.signature_satisfied,
					all_required: outcome.basis.all_required_satisfied,
					positive: outcome.basis.positive_progress,
					positive_sources: outcome.basis.positive_sources,
					path: outcome.path.join(" | "),
				});
				exhaustiveVerdicts.set(outcome.verdict, (exhaustiveVerdicts.get(outcome.verdict) ?? 0) + 1);
			}
		}
	}
	check("G06-exhaustive-size", exhaustiveRows.length === 64, `${exhaustiveRows.length} rows`);
	check(
		"G06-exhaustive-one-verdict",
		exhaustiveRows.every((row) => typeof row.verdict === "string" && (row.verdict as string).length > 0),
		"every legal judgment vector produced exactly one verdict",
	);
	check(
		"G06-misconception-priority",
		exhaustiveRows
			.filter((row) => row.signature === true && row.all_required === true)
			.every((row) => row.verdict === "misconception_present"),
		"signature + complete required must always be misconception_present",
	);

	// 新增：判定空间里 positive_progress 必须只来自正确侧
	const positiveFromWrongSide = exhaustiveRows.filter(
		(row) => (row.positive_sources as string[]).some((id) => id === "m_sig"),
	);
	check(
		"G06-positive-sources-correct-side-only",
		positiveFromWrongSide.length === 0,
		`${positiveFromWrongSide.length} rows had a misconception-side positive source`,
	);

	// 新增：m_sig 只 supported 且两侧正确证据都不 supported 时，绝不能是 partial
	const wrongOnlyRows = exhaustiveRows.filter(
		(row) => row.option_m_sig === 0 && row.option_c_req !== 0 && row.option_c_sup !== 0,
	);
	check(
		"G06-wrong-side-cannot-partial",
		wrongOnlyRows.every((row) => row.verdict !== "partial_understanding"),
		`${wrongOnlyRows.length} rows with only misconception support; verdicts=${[...new Set(wrongOnlyRows.map((r) => r.verdict))].join(",")}`,
	);

	// 联合矩阵
	const jointRows: Array<Record<string, unknown>> = [];
	for (const ordinary of ["correct", "partial", "incorrect", "unknown"] as const) {
		for (const verdict of [
			"correct_understanding",
			"misconception_present",
			"partial_understanding",
			"insufficient_evidence",
			"not_assessed",
		] as Verdict[]) {
			jointRows.push({ ordinary, verdict, ...jointView(ordinary, verdict) });
		}
	}

	// =========================================================================
	// 落盘
	// =========================================================================

	await writeFile(
		join(EXPERIMENTS, "R01-R08.json"),
		JSON.stringify(
			{
				note: "Synthetic answers only; deterministic fixtures, not real-model results.",
				plan: R_PLAN,
				plan_validation: validatePlan(R_PLAN),
				cases: results.filter((item) => item.case_id.startsWith("R0")),
				assertions: assertions.filter((item) => item.id.startsWith("R0")),
			},
			null,
			2,
		),
		"utf8",
	);

	await writeFile(
		join(EXPERIMENTS, "regression-D11-D17.json"),
		JSON.stringify(
			{
				note: "A1 experiments re-run under R1 rules; expected to keep their A1 verdicts.",
				cases: results.filter((item) => item.case_id.startsWith("D")),
				d16_cross_target: d16,
				d17_summary: d17Summary,
			},
			null,
			2,
		),
		"utf8",
	);

	await writeFile(
		join(TABLES, "boolean-space.json"),
		JSON.stringify({ note: "All 8 combinations of the three derived booleans.", rows: booleanRows }, null, 2),
		"utf8",
	);

	await writeFile(
		join(TABLES, "exhaustive-judgment-space.json"),
		JSON.stringify(
			{
				note: "64 legal judgment vectors over 3 indicators; each row is exactly one verdict.",
				options: {
					c_req: ["supported+verbatim", "supported+paraphrase", "contradicted+verbatim", "not_observed"],
					c_sup: ["supported+verbatim", "supported+paraphrase", "contradicted+verbatim", "not_observed"],
					m_sig: ["supported+verbatim", "supported+paraphrase", "contradicted+verbatim", "not_observed"],
				},
				counts: Object.fromEntries([...exhaustiveVerdicts.entries()]),
				rows: exhaustiveRows,
			},
			null,
			2,
		),
		"utf8",
	);

	await writeFile(
		join(TABLES, "joint-matrix.json"),
		JSON.stringify({ rows: jointRows }, null, 2),
		"utf8",
	);

	await writeFile(
		join(TESTS, "schema-tests.json"),
		JSON.stringify({ cases: schemaSummary }, null, 2),
		"utf8",
	);

	await writeFile(
		join(TESTS, "assertions.json"),
		JSON.stringify({ assertions }, null, 2),
		"utf8",
	);

	const failed = assertions.filter((item) => !item.ok);
	await writeFile(
		join(EXPERIMENTS, "summary.json"),
		JSON.stringify(
			{
				cases: results.length,
				assertions: assertions.length,
				failed: failed.length,
				verdict_counts_exhaustive: Object.fromEntries([...exhaustiveVerdicts.entries()]),
				status: failed.length === 0 ? "ALL_PASS" : "FAILED",
			},
			null,
			2,
		),
		"utf8",
	);

	process.stdout.write(
		`cases=${results.length} assertions=${assertions.length} failed=${failed.length}\n` +
			`verdict distribution (64 legal vectors): ${JSON.stringify(Object.fromEntries([...exhaustiveVerdicts.entries()]))}\n`,
	);
	if (failed.length > 0) process.exitCode = 1;
}

await main();

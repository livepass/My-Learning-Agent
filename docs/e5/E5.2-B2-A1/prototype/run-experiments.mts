/**
 * E5.2-B2-A1 实验运行器。
 *
 * 运行：npx tsx docs/e5/E5.2-B2-A1/prototype/run-experiments.mts
 *
 * 产出写入 docs/e5/E5.2-B2-A1/assets/diagnostic-experiments/ 与 decision-tables/。
 * 所有输入与原始输出都会保留（G17）；所有作答为合成文本。
 *
 * 本脚本不调用任何 Provider，也不进入生产调用链。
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
	PY_COURSE_ID,
	PY_CONCEPT_ID,
	PY_PLAN_M1,
	PY_PLAN_M2,
	PY_QUESTION_ID,
	PY_QUESTION_VERSION,
	createMisconceptionId,
} from "./fixtures.mts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const EXPERIMENTS = join(ROOT, "assets", "diagnostic-experiments");
const TABLES = join(ROOT, "assets", "decision-tables");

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
	raw_model_output: RawModelOutput | null;
	server_derived: Record<string, unknown>;
	quote_check: Array<Record<string, unknown>>;
	decision_path: string[];
	failure_reason: string | null;
}

const results: CaseResult[] = [];
const assertions: Array<{ id: string; ok: boolean; detail: string }> = [];

function check(id: string, ok: boolean, detail: string) {
	assertions.push({ id, ok, detail });
	if (!ok) {
		// 不抛异常：全部跑完再汇总，避免一个失败掩盖其他结果。
		process.stderr.write(`FAIL ${id}: ${detail}\n`);
	}
}

function quoteCheck(plan: DiagnosticPlan, answer: string, raw: RawModelOutput) {
	const { qualified } = qualifyJudgments(plan, attempt("probe", answer), raw.judgments);
	return qualified.map((item) => ({
		indicator_id: item.indicator_id,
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
	plan: DiagnosticPlan | undefined,
	question: { question_id: string; question_version: string; question_kind: string },
	answer: string,
	raw: RawModelOutput | null,
	authoritative: string | undefined,
	extra: Record<string, unknown> = {},
	attemptIdOverride?: string,
): ReturnType<typeof diagnose> {
	// attempt id 默认跟随模型自报（正常路径）；越权用例显式覆盖，用来模拟“模型引用了别的作答”。
	const att = attempt(attemptIdOverride ?? raw?.attempt_id ?? "a_probe", answer);
	const outcome = diagnose({
		plan,
		question,
		attempt: att,
		model: raw ?? ({ attempt_id: att.attempt_id, judgments: [] } as RawModelOutput),
		authoritative_misconception_id: authoritative,
	});

	results.push({
		case_id: caseId,
		purpose,
		input: {
			answer,
			answer_sha256: att.answer_sha256,
			plan_id: plan?.misconception_id ?? null,
			question,
			authoritative_misconception_id: authoritative ?? null,
			...extra,
		},
		raw_model_output: raw,
		server_derived:
			outcome.status === "diagnosed"
				? {
						verdict: outcome.verdict,
						basis: outcome.basis,
						judgments: outcome.judgments,
					}
				: { rejection: outcome.code, detail: outcome.detail },
		quote_check: plan && raw ? quoteCheck(plan, answer, raw) : [],
		decision_path: outcome.path,
		failure_reason: outcome.status === "rejected" ? outcome.detail : null,
	});
	return outcome;
}

function verdictOf(outcome: ReturnType<typeof diagnose>): Verdict | "REJECTED" {
	return outcome.status === "diagnosed" ? outcome.verdict : "REJECTED";
}

// ---------------------------------------------------------------------------
// D11 – D15
// ---------------------------------------------------------------------------

async function main() {
	await mkdir(EXPERIMENTS, { recursive: true });
	await mkdir(TABLES, { recursive: true });

	// D11：明确回答“我不知道”
	const d11 = runCase(
		"D11",
		"explicit I-don't-know answer must not be read as a misconception",
		PY_PLAN_M1,
		questionM1,
		ANSWERS.dont_know,
		M1_OUTPUTS.dont_know,
		M1_ID,
	);
	check("D11", verdictOf(d11) === "insufficient_evidence", `got ${verdictOf(d11)}`);

	// D12：完全无关回答
	const d12 = runCase(
		"D12",
		"irrelevant answer must not be attributed to the target misconception",
		PY_PLAN_M1,
		questionM1,
		ANSWERS.irrelevant,
		M1_OUTPUTS.irrelevant,
		M1_ID,
	);
	check("D12", verdictOf(d12) === "insufficient_evidence", `got ${verdictOf(d12)}`);

	// D13：只有辅助正确证据
	const d13 = runCase(
		"D13",
		"supporting correct evidence alone must not yield correct_understanding",
		PY_PLAN_M1,
		questionM1,
		ANSWERS.outer_only,
		M1_OUTPUTS.outer_only,
		M1_ID,
	);
	check("D13", verdictOf(d13) === "partial_understanding", `got ${verdictOf(d13)}`);

	// D14：正确 + 误区证据同时存在
	const d14 = runCase(
		"D14",
		"correct and misconception evidence together must resolve to misconception_present",
		PY_PLAN_M1,
		questionM1,
		ANSWERS.correct_plus_misconception,
		M1_OUTPUTS.correct_plus_misconception,
		M1_ID,
	);
	check("D14", verdictOf(d14) === "misconception_present", `got ${verdictOf(d14)}`);

	// D15：明确否认误区但证据不完整
	const d15 = runCase(
		"D15",
		"denying the misconception is not the same as demonstrating understanding",
		PY_PLAN_M1,
		questionM1,
		ANSWERS.deny_only,
		M1_OUTPUTS.deny_only,
		M1_ID,
	);
	check(
		"D15",
		verdictOf(d15) === "insufficient_evidence",
		`got ${verdictOf(d15)} (contradicted does not count as positive evidence)`,
	);

	// 基线：完整正确
	const full = runCase(
		"D00-baseline-full-correct",
		"complete correct evidence yields correct_understanding",
		PY_PLAN_M1,
		questionM1,
		ANSWERS.full_correct,
		M1_OUTPUTS.full_correct,
		M1_ID,
	);
	check("D00", verdictOf(full) === "correct_understanding", `got ${verdictOf(full)}`);

	// -------------------------------------------------------------------------
	// D16：同一知识点、两个独立误区身份，目标不可互换
	// -------------------------------------------------------------------------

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
			`D16-${key}-under-M1`,
			"same answer scored under M1 plan",
			PY_PLAN_M1,
			questionM1,
			answer,
			pair.m1,
			M1_ID,
		);
		const m2Outcome = runCase(
			`D16-${key}-under-M2`,
			"same answer scored under M2 plan",
			PY_PLAN_M2,
			questionM2,
			answer,
			pair.m2,
			M2_ID,
		);
		d16.push({
			answer_key: key,
			m1: verdictOf(m1Outcome),
			m2: verdictOf(m2Outcome),
		});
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

	// -------------------------------------------------------------------------
	// D17：引文真实性与资格（T04 §6.5 的八种情况）
	// -------------------------------------------------------------------------

	const answer = ANSWERS.full_correct;
	const base = (judgments: RawJudgment[]): RawModelOutput => ({
		attempt_id: "a_full_correct",
		judgments,
	});
	const j = (
		id: string,
		judgment: RawJudgment["judgment"],
		form: RawJudgment["form"],
		quote?: string,
	): RawJudgment => ({ indicator_id: id, judgment, form, quote });

	const d17Cases: Array<{
		id: string;
		purpose: string;
		raw: RawModelOutput;
		expect: (outcome: ReturnType<typeof diagnose>) => boolean;
		expectText: string;
	}> = [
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
			expect: (o) => verdictOf(o) === "correct_understanding",
			expectText: "correct_understanding",
		},
		{
			id: "D17-2-quote-exists-misread",
			purpose:
				"quote exists but the model reads the opposite meaning; substring check cannot catch this",
			raw: base([
				j("c_outer", "not_observed", "not_observed"),
				j("c_inner", "contradicted", "verbatim_quote", "内层列表还是同一个对象"),
				j("c_predict", "not_observed", "not_observed"),
				j("m_recursive", "supported", "verbatim_quote", "内层列表还是同一个对象"),
				j("m_derive", "not_observed", "not_observed"),
			]),
			expect: (o) =>
				// 服务端只能验真伪，无法验语义；因此这里**会**判成 misconception_present。
				// 这正是“子串校验只证明来源”的具体体现，必须显式记录。
				verdictOf(o) === "misconception_present",
			expectText: "misconception_present (documented limitation, not a pass)",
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
			expect: (o) => verdictOf(o) === "insufficient_evidence",
			expectText: "insufficient_evidence (downgraded)",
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
			expect: (o) => verdictOf(o) === "insufficient_evidence",
			expectText: "insufficient_evidence (weak provenance cannot trigger signature)",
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
			expect: (o) => verdictOf(o) === "insufficient_evidence",
			expectText: "insufficient_evidence (quote belongs to another attempt)",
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
			expect: (o) => verdictOf(o) === "insufficient_evidence",
			expectText: "insufficient_evidence",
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
			expect: (o) => o.status === "rejected",
			expectText: "rejected",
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
			expect: (o) => verdictOf(o) === "insufficient_evidence",
			expectText: "insufficient_evidence",
		},
	];

	const d17Summary: Array<{ id: string; verdict: string; ok: boolean; expect: string }> = [];
	for (const testCase of d17Cases) {
		const outcome = runCase(testCase.id, testCase.purpose, PY_PLAN_M1, questionM1, answer, testCase.raw, M1_ID);
		const ok = testCase.expect(outcome);
		d17Summary.push({ id: testCase.id, verdict: verdictOf(outcome), ok, expect: testCase.expectText });
		check(testCase.id, ok, `got ${verdictOf(outcome)}, expected ${testCase.expectText}`);
	}

	// -------------------------------------------------------------------------
	// 非法输入必须显式拒绝（不得静默降级）
	// -------------------------------------------------------------------------

	const rejectionCases: Array<{
		id: string;
		plan: DiagnosticPlan | undefined;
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
					{
						group_id: "g_bad",
						purpose: "required_correct_understanding",
						indicator_ids: ["c_missing"],
						matching: "any",
					},
				],
			},
			question: questionM1,
			answer: ANSWERS.full_correct,
			raw: M1_OUTPUTS.full_correct,
			authoritative: M1_ID,
			expectCode: "INVALID_PLAN",
		},
		{
			id: "X-plan-indicator-two-groups",
			plan: {
				...PY_PLAN_M1,
				evidence_groups: [
					...PY_PLAN_M1.evidence_groups,
					{
						group_id: "g_dup",
						purpose: "required_correct_understanding",
						indicator_ids: ["c_inner"],
						matching: "any",
					},
				],
			},
			question: questionM1,
			answer: ANSWERS.full_correct,
			raw: M1_OUTPUTS.full_correct,
			authoritative: M1_ID,
			expectCode: "INVALID_PLAN",
		},
		{
			id: "X-plan-question-mismatch",
			plan: PY_PLAN_M1,
			question: { ...questionM1, question_version: "qv2" },
			answer: ANSWERS.full_correct,
			raw: M1_OUTPUTS.full_correct,
			authoritative: M1_ID,
			expectCode: "PLAN_QUESTION_MISMATCH",
		},
		{
			id: "X-attempt-mismatch",
			plan: PY_PLAN_M1,
			question: questionM1,
			answer: ANSWERS.full_correct,
			raw: { ...M1_OUTPUTS.full_correct, attempt_id: "a_other" },
			authoritative: M1_ID,
			expectCode: "ATTEMPT_MISMATCH",
			// 当前作答是 a_full_correct，模型却声称自己在评 a_other。
			attemptIdOverride: "a_full_correct",
		},
		{
			id: "X-authoritative-id-mismatch",
			plan: PY_PLAN_M1,
			question: questionM1,
			answer: ANSWERS.full_correct,
			raw: M1_OUTPUTS.full_correct,
			authoritative: M2_ID,
			expectCode: "MODEL_MISCONCEPTION_ID",
		},
		{
			id: "X-missing-indicator",
			plan: PY_PLAN_M1,
			question: questionM1,
			answer: ANSWERS.full_correct,
			raw: { attempt_id: "a_full_correct", judgments: M1_OUTPUTS.full_correct.judgments.slice(0, 4) },
			authoritative: M1_ID,
			expectCode: "MISSING_INDICATOR",
		},
		{
			id: "X-duplicate-indicator",
			plan: PY_PLAN_M1,
			question: questionM1,
			answer: ANSWERS.full_correct,
			raw: {
				attempt_id: "a_full_correct",
				judgments: [...M1_OUTPUTS.full_correct.judgments, M1_OUTPUTS.full_correct.judgments[0]],
			},
			authoritative: M1_ID,
			expectCode: "DUPLICATE_INDICATOR",
		},
		{
			id: "X-unknown-indicator",
			plan: PY_PLAN_M1,
			question: questionM1,
			answer: ANSWERS.full_correct,
			raw: {
				attempt_id: "a_full_correct",
				judgments: [
					...M1_OUTPUTS.full_correct.judgments,
					j("c_extra", "supported", "verbatim_quote", "列表"),
				],
			},
			authoritative: M1_ID,
			expectCode: "UNKNOWN_INDICATOR",
		},
		{
			id: "X-model-verdict-disagrees",
			plan: PY_PLAN_M1,
			question: questionM1,
			answer: ANSWERS.full_correct,
			raw: { ...M1_OUTPUTS.full_correct, verdict: "partial_understanding" },
			authoritative: M1_ID,
			expectCode: "VERDICT_MISMATCH",
		},
	];

	for (const testCase of rejectionCases) {
		const outcome = runCase(
			testCase.id,
			"illegal input must be rejected with an explicit code",
			testCase.plan,
			testCase.question,
			testCase.answer,
			testCase.raw,
			testCase.authoritative,
			{},
			testCase.attemptIdOverride,
		);
		const ok = outcome.status === "rejected" && outcome.code === testCase.expectCode;
		check(testCase.id, ok, `got ${outcome.status === "rejected" ? outcome.code : verdictOf(outcome)}`);
	}

	// 历史题目：无计划 → not_assessed
	const noPlan = runCase(
		"X-historical-no-plan",
		"question without a frozen plan yields not_assessed, never insufficient_evidence",
		undefined,
		questionM1,
		ANSWERS.full_correct,
		null,
		M1_ID,
	);
	check("X-historical-no-plan", verdictOf(noPlan) === "not_assessed", `got ${verdictOf(noPlan)}`);

	// 空作答
	const emptyAnswer = runCase(
		"X-empty-answer",
		"empty answer is insufficient_evidence, not a misconception",
		PY_PLAN_M1,
		questionM1,
		"   ",
		null,
		M1_ID,
	);
	check("X-empty-answer", verdictOf(emptyAnswer) === "insufficient_evidence", `got ${verdictOf(emptyAnswer)}`);

	// -------------------------------------------------------------------------
	// G06：互斥性证明
	// -------------------------------------------------------------------------

	// (a) 布尔空间穷举：三个推导量共 8 种组合，每种恰好一个 verdict。
	const booleanRows: Array<{
		signature: boolean;
		all_required: boolean;
		positive: boolean;
		verdict: Verdict;
		path: string[];
	}> = [];
	const verdictCounts = new Map<Verdict, number>();
	for (const signature of [false, true]) {
		for (const allRequired of [false, true]) {
			for (const positive of [false, true]) {
				const { verdict, path } = verdictFromDerived({
					signature_satisfied: signature,
					all_required_satisfied: allRequired,
					positive_progress: positive,
					satisfied_groups: [],
					unsatisfied_required_groups: [],
				});
				booleanRows.push({
					signature,
					all_required: allRequired,
					positive,
					verdict,
					path,
				});
				verdictCounts.set(verdict, (verdictCounts.get(verdict) ?? 0) + 1);
			}
		}
	}
	check("G06-boolean-space-size", booleanRows.length === 8, `${booleanRows.length} rows`);
	check(
		"G06-no-unreachable",
		booleanRows.every((row) => row.verdict !== undefined),
		"every boolean combination maps to a verdict",
	);

	// (b) 真实判定空间穷举：3 个指标（1 必要正确 / 1 辅助正确 / 1 关键误区），
	//     每个指标 4 种可选观察 → 64 种合法输入，每种恰好一个 verdict。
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
			case 0:
				return { indicator_id: id, judgment: "supported", form: "verbatim_quote", quote: "alpha beta" };
			case 1:
				return { indicator_id: id, judgment: "supported", form: "semantic_paraphrase" };
			case 2:
				return { indicator_id: id, judgment: "contradicted", form: "verbatim_quote", quote: "gamma delta" };
			default:
				return { indicator_id: id, judgment: "not_observed", form: "not_observed" };
		}
	};

	const exhaustiveRows: Array<{
		option_c_req: number;
		option_c_sup: number;
		option_m_sig: number;
		verdict: Verdict;
		signature: boolean;
		all_required: boolean;
		positive: boolean;
		path: string;
	}> = [];
	const exhaustiveVerdicts = new Map<Verdict, number>();
	for (let a = 0; a < 4; a += 1) {
		for (let b = 0; b < 4; b += 1) {
			for (let c = 0; c < 4; c += 1) {
				const raw: RawModelOutput = {
					attempt_id: "a_exhaustive",
					judgments: [optionFor("c_req", a), optionFor("c_sup", b), optionFor("m_sig", c)],
				};
				const outcome = diagnose({
					plan: exhaustivePlan,
					question: { question_id: "q_exhaustive", question_version: "qv1", question_kind: "application" },
					attempt: attempt("a_exhaustive", exhaustiveAnswer),
					model: raw,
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
					path: outcome.path.join(" | "),
				});
				exhaustiveVerdicts.set(outcome.verdict, (exhaustiveVerdicts.get(outcome.verdict) ?? 0) + 1);
			}
		}
	}
	check("G06-exhaustive-size", exhaustiveRows.length === 64, `${exhaustiveRows.length} rows`);
	check(
		"G06-exhaustive-one-verdict",
		exhaustiveRows.every((row) => typeof row.verdict === "string" && row.verdict.length > 0),
		"every legal judgment vector produced exactly one verdict",
	);

	// 直接验证两条禁止的重叠：
	const overlap1 = exhaustiveRows.filter(
		(row) => row.verdict === "misconception_present" && row.all_required,
	);
	const overlap2 = exhaustiveRows.filter((row) => row.signature && row.all_required && row.verdict !== "misconception_present");
	check(
		"G06-misconception-priority",
		overlap1.every((row) => row.verdict === "misconception_present") && overlap2.length === 0,
		`signature+complete-required rows: ${overlap1.length}`,
	);

	// (c) 非法判定向量一律拒绝：缺少/重复/越界
	const illegalVectors = [
		{
			id: "G06-illegal-missing",
			judgments: [optionFor("c_req", 0), optionFor("m_sig", 3)],
		},
		{
			id: "G06-illegal-duplicate",
			judgments: [optionFor("c_req", 0), optionFor("c_req", 0), optionFor("c_sup", 3), optionFor("m_sig", 3)],
		},
		{
			id: "G06-illegal-unknown",
			judgments: [
				optionFor("c_req", 0),
				optionFor("c_sup", 3),
				optionFor("m_sig", 3),
				optionFor("m_extra", 0),
			],
		},
	];
	for (const illegal of illegalVectors) {
		const outcome = diagnose({
			plan: exhaustivePlan,
			question: { question_id: "q_exhaustive", question_version: "qv1", question_kind: "application" },
			attempt: attempt("a_exhaustive", exhaustiveAnswer),
			model: { attempt_id: "a_exhaustive", judgments: illegal.judgments },
			authoritative_misconception_id: M1_ID,
		});
		check(illegal.id, outcome.status === "rejected", `got ${verdictOf(outcome)}`);
	}

	// -------------------------------------------------------------------------
	// 普通评分 × 专项诊断联合矩阵
	// -------------------------------------------------------------------------

	const jointRows: Array<Record<string, unknown>> = [];
	for (const ordinary of ["correct", "partial", "incorrect", "unknown"] as const) {
		for (const verdict of [
			"correct_understanding",
			"misconception_present",
			"partial_understanding",
			"insufficient_evidence",
			"not_assessed",
		] as Verdict[]) {
			const view = jointView(ordinary, verdict);
			jointRows.push({ ordinary, verdict, ...view });
		}
	}

	// -------------------------------------------------------------------------
	// 落盘
	// -------------------------------------------------------------------------

	await writeFile(
		join(EXPERIMENTS, "D11-D17.json"),
		JSON.stringify(
			{
				note: "Synthetic answers only; deterministic fixtures, not real-model results.",
				misconceptions: {
					M1: { id: M1_ID, description: M1_DESCRIPTION, concept_id: PY_CONCEPT_ID, course_id: PY_COURSE_ID },
					M2: { id: M2_ID, description: M2_DESCRIPTION, concept_id: PY_CONCEPT_ID, course_id: PY_COURSE_ID },
				},
				plan_validation_M1: validatePlan(PY_PLAN_M1),
				plan_validation_M2: validatePlan(PY_PLAN_M2),
				cases: results,
				d16_cross_target: d16,
				d17_summary: d17Summary,
				assertions,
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

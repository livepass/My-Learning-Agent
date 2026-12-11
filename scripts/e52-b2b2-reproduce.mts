/**
 * E5.2-B2-B2 — phase one: reproduce S01 and S02 on the candidate code.
 *
 * Run **before** any fix, against `f822884`, and keep the output. Each case
 * drives the real service/store path; nothing is hand-written into the final
 * assessment record.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b2-reproduce.mts <outDir>
 */

import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import { SessionMetaStore } from "../apps/learning-agent/src/shared/session-meta-store.js";
import { LearningRecordError, LearningRecordStore } from "../apps/learning-agent/src/learning/record-store.js";
import { generateAndCommitQuestion, type QuestionServiceDeps, type QuestionRequestGate } from "../apps/learning-agent/src/learning/question-service.js";
import { evaluateAttempt, saveAnswer, type AnswerServiceDeps } from "../apps/learning-agent/src/learning/answer-service.js";
import { parseQuestionRequest } from "../apps/learning-agent/src/learning/question-request.js";
import { DIAGNOSTIC_PLAN_PROPOSAL } from "../apps/learning-agent/src/learning/diagnostic-fixture.js";
import { evaluateDiagnosis } from "../apps/learning-agent/src/learning/diagnostic-derive.js";
import type { ModelCompletion, ModelCompletionOutcome } from "../apps/learning-agent/src/shared/model-completion.js";
import type {
	LearningModelIdentity,
	MisconceptionDiagnosticPlan,
	MisconceptionRepairTarget,
} from "../apps/learning-agent/src/memory/learner/types.js";

const OUT = process.argv[2] ? resolve(process.argv[2]) : resolve("docs/e5/E5.2-B2-B2/assets/reproduction-before");
const STAGE = basename(OUT).includes("after") ? "after" : "before";

const MODEL: LearningModelIdentity = {
	provider_id: "fixture",
	model_id: "dummy",
	model_version: null,
	version_source: "unavailable",
};

const ANSWER_TEXT = "赋值只是让另一个名字指向同一个对象，修改其中一个会影响另一个；复制会创建新的对象。";

const TARGET: MisconceptionRepairTarget = {
	target_version: 1,
	misconception_id: "misc_v2_fixture_target",
	concept_id: "concept_assign",
	course_id: "course_python",
	description: "认为赋值会创建与原对象完全独立的副本",
	profile_version: 3,
	confirmed_at: "2026-11-02T00:00:00.000Z",
	source: "learner_selected",
};

const QUESTION_REPLY = {
	prompt: "请解释 Python 中赋值与复制的区别。",
	kind: "application",
	reference_answer: "赋值绑定名字到同一对象，复制创建新对象。",
	rubric: [{ criterion_id: "c1", description: "指出赋值不复制对象", weight: 1 }],
	hints: ["想想两个名字指向什么"],
};

interface Env {
	dataDir: string;
	meta: SessionMetaStore;
	store: LearningRecordStore;
	offerId: string;
	prompts: string[];
}

const envs: Env[] = [];

async function makeEnv(label: string): Promise<Env> {
	const dataDir = await mkdtemp(join(tmpdir(), `inno-b2b2-${label}-`));
	const meta = new SessionMetaStore({ dataDir });
	const store = new LearningRecordStore({ dataDir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
	await store.create("s1.jsonl");
	await store.beginTeachingTarget("s1.jsonl", { executionId: "exec_b2b2", target: TARGET });
	await store.completeTeachingTarget("s1.jsonl", "exec_b2b2");
	const offer = (await store.get("s1.jsonl"))!.teaching_offer!;
	await store.setPendingRepairTarget("s1.jsonl", offer);
	const env: Env = { dataDir, meta, store, offerId: offer.offer_id, prompts: [] };
	envs.push(env);
	return env;
}

async function closeAll(): Promise<void> {
	for (const env of envs) {
		await env.store.close();
		await env.meta.close();
		const real = await realpath(env.dataDir);
		if (dirname(real) !== resolve(tmpdir()) || !basename(real).startsWith("inno-b2b2-")) {
			throw new Error(`refusing to remove ${real}`);
		}
		await rm(real, { recursive: true, force: true });
	}
}

function questionDeps(env: Env, proposal: unknown = DIAGNOSTIC_PLAN_PROPOSAL): QuestionServiceDeps {
	return {
		learningRecordStore: env.store,
		l2DataDir: join(env.dataDir, "l2"),
		l2Enabled: false,
		search: null,
		complete: async (request) => {
			env.prompts.push(request.prompt);
			return {
				status: "ok",
				text: JSON.stringify({ ...QUESTION_REPLY, diagnostic_plan_proposal: proposal }),
				model: MODEL,
			};
		},
		currentModel: () => MODEL,
		sessionExists: () => true,
		now: () => new Date("2026-11-02T00:00:00.000Z"),
		validateRequest: async (): Promise<QuestionRequestGate> => ({ ok: true, repairTarget: TARGET, repairOfferId: env.offerId }),
	};
}

function answerDeps(env: Env, observations: unknown[]): AnswerServiceDeps {
	const complete: ModelCompletion = async (request) => {
		env.prompts.push(request.prompt);
		const text = JSON.stringify({
			result: "correct",
			feedback: "答案正确。",
			criteria: [{ criterion_id: "c1", judgment: "met", explanation: "说明了指向同一对象" }],
			diagnostic_observations: { judgments: observations },
		});
		return { status: "ok", text, model: MODEL };
	};
	return {
		learningRecordStore: env.store,
		complete,
		processRunId: "run_b2b2",
		maxEvaluationAttempts: 3,
		sessionExists: () => true,
		now: () => new Date("2026-11-02T00:00:00.000Z"),
	};
}

async function generate(env: Env, requestId = "req_b2b2", proposal: unknown = PLAN_A) {
	const generated = await generateAndCommitQuestion(
		questionDeps(env, proposal),
		"s1.jsonl",
		parseQuestionRequest({
			concept: "Python 赋值与复制",
			concept_id: "concept_assign",
			request_id: requestId,
			expected_revision: 1,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: env.offerId,
		}),
	);
	if (!generated.ok) throw new Error(`generation failed: ${generated.error} ${generated.message}`);
	return generated;
}

async function save(env: Env, generated: Awaited<ReturnType<typeof generate>>, attemptId: string) {
	const saved = await saveAnswer(answerDeps(env, []), "s1.jsonl", {
		attempt_id: attemptId,
		question_id: generated.question.question_id,
		question_version: generated.question.question_version,
		expected_revision: generated.record.checkpoint.revision,
		answer: ANSWER_TEXT,
	});
	if (!saved.ok) throw new Error(`save failed: ${saved.error}`);
	return saved;
}

async function writeJson(name: string, value: unknown): Promise<void> {
	await writeFile(join(OUT, name), JSON.stringify(value, null, 2) + "\n", "utf-8");
}

// ---------------------------------------------------------------------------
// S01: two frozen copies of the same question
// ---------------------------------------------------------------------------

/**
 * Two internally valid plans with the **same indicator ids** but different
 * signature semantics:
 *   A (questions[]): g_signature = any(m_independent)
 *   B (attempt.question): g_signature = all(m_independent, m_no_effect)
 * The provider sees A and answers accordingly; the server derives from B.
 */
const PLAN_A = {
	correct_understanding_indicators: [
		{ indicator_id: "c_assign", side: "correct_understanding", description: "说明赋值只是把名字绑定到同一个对象" },
		{ indicator_id: "c_copy", side: "correct_understanding", description: "说明复制会创建新的对象" },
	],
	misconception_indicators: [
		{ indicator_id: "m_independent", side: "misconception", description: "认为赋值后两个变量互不影响" },
		{ indicator_id: "m_no_effect", side: "misconception", description: "认为修改原对象不会影响副本" },
	],
	evidence_groups: [
		{ group_id: "g_assign", purpose: "required_correct_understanding", indicator_ids: ["c_assign"], matching: "any" },
		{ group_id: "g_copy", purpose: "required_correct_understanding", indicator_ids: ["c_copy"], matching: "any" },
		{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_independent"], matching: "any" },
	],
} as const;

const PLAN_B = {
	...PLAN_A,
	evidence_groups: [
		{ group_id: "g_assign", purpose: "required_correct_understanding", indicator_ids: ["c_assign"], matching: "any" },
		{ group_id: "g_copy", purpose: "required_correct_understanding", indicator_ids: ["c_copy"], matching: "any" },
		{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_independent", "m_no_effect"], matching: "all" },
	],
} as const;

const OBSERVATIONS_FOR_A = [
	{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
	{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制会创建新的对象" },
	{ indicator_id: "m_independent", judgment: "supported", form: "verbatim_quote", quote: "修改其中一个会影响另一个" },
	{ indicator_id: "m_no_effect", judgment: "not_observed", form: "not_observed" },
];

async function s01(): Promise<void> {
	const rows: Array<Record<string, unknown>> = [];

	type Tamper = {
		id: string;
		expect: "consistent" | "divergent";
		/** Which copy to edit and how. `a` = questions[], `b` = attempt.question. */
		apply: (record: Record<string, any>) => void;
	};

	const tampers: Tamper[] = [
		{ id: "S01-01", expect: "consistent", apply: () => undefined },
		{
			id: "S01-02",
			expect: "divergent",
			apply: (record) => { record.attempts[0].question.diagnostic_plan.correct_understanding_indicators[0].description = "另一条指标描述"; },
		},
		{
			id: "S01-03",
			expect: "divergent",
			apply: (record) => {
				const group = record.attempts[0].question.diagnostic_plan.evidence_groups.find((item: any) => item.group_id === "g_signature");
				group.matching = "all";
				group.indicator_ids = ["m_independent", "m_no_effect"];
			},
		},
		{
			id: "S01-04",
			expect: "divergent",
			apply: (record) => {
				const group = record.attempts[0].question.diagnostic_plan.evidence_groups.find((item: any) => item.group_id === "g_signature");
				group.indicator_ids = ["m_no_effect"];
			},
		},
		{
			id: "S01-05",
			expect: "divergent",
			apply: (record) => { record.attempts[0].question.diagnostic_plan.misconception_indicators[1].indicator_id = "m_other"; },
		},
		{
			id: "S01-06",
			expect: "divergent",
			apply: (record) => {
				record.attempts[0].question.repair_target.misconception_id = "misc_other_target";
				record.attempts[0].question.diagnostic_plan.misconception_id = "misc_other_target";
			},
		},
		{
			id: "S01-07",
			expect: "divergent",
			apply: (record) => { delete record.attempts[0].question.diagnostic_plan; },
		},
		{
			id: "S01-08",
			expect: "divergent",
			apply: (record) => { delete record.questions[0].diagnostic_plan; },
		},
		{
			id: "S01-09",
			expect: "divergent",
			apply: (record) => { record.attempts[0].question.rubric[0].weight = 2; },
		},
		{
			id: "S01-10",
			expect: "divergent",
			apply: (record) => { record.attempts[0].question.reference_answer = "另一份参考答案。"; },
		},
		{
			id: "S01-11",
			expect: "divergent",
			apply: (record) => { record.attempts[0].question.question_version = "999"; },
		},
	];

	for (const item of tampers) {
		const env = await makeEnv(`s01-${item.id}`);
		const generated = await generate(env, `req_${item.id}`);
		const saved = await save(env, generated, `att_${item.id}`);
		const recordPath = join(env.dataDir, "learning", "s1.jsonl.json");
		const baseline = JSON.parse(await readFile(recordPath, "utf-8")) as Record<string, any>;
		const tampered = structuredClone(baseline);
		item.apply(tampered);
		await writeFile(recordPath, JSON.stringify(tampered, null, 2) + "\n", "utf-8");

		// Read-back result (the record reader may already refuse it).
		let read = "accepted";
		try {
			await env.store.get("s1.jsonl");
		} catch (err) {
			read = err instanceof LearningRecordError ? err.code : `OTHER:${String(err)}`;
		}

		const promptsBefore = env.prompts.length;
		const evaluated = await evaluateAttempt(
			answerDeps(env, OBSERVATIONS_FOR_A),
			"s1.jsonl",
			`att_${item.id}`,
			saved.record.checkpoint.revision,
		);
		const after = read === "accepted" ? (await env.store.get("s1.jsonl")) : undefined;
		const attempt = after?.attempts[0];

		await writeJson(`S01-${item.id}-${STAGE}.json`, {
			id: item.id,
			expected: item.expect,
			read_result: read,
			evaluate_ok: evaluated.ok,
			evaluate_status: evaluated.ok ? undefined : evaluated.status,
			evaluate_error: evaluated.ok ? undefined : evaluated.error,
			provider_calls: env.prompts.length - promptsBefore,
			prompt_plan_matching: env.prompts.slice(promptsBefore).map((prompt) => ({
				has_plan_section: prompt.includes("<<<DIAGNOSTIC_PLAN"),
				signature_all: prompt.includes("matching=all"),
				signature_ids: prompt.includes("m_independent, m_no_effect"),
			})),
			verdict: evaluated.ok ? (evaluated.assessment as any)?.diagnosis?.verdict : undefined,
			persisted_stage: attempt?.progress?.stage,
			questions_plan: baseline.questions[0].diagnostic_plan,
			attempt_plan: tampered.attempts[0].question.diagnostic_plan,
		});
		rows.push({
			id: item.id,
			expected: item.expect,
			read,
			evaluate: evaluated.ok ? "ok" : `${evaluated.status} ${evaluated.error}`,
			verdict: evaluated.ok ? (evaluated.assessment as any)?.diagnosis?.verdict : undefined,
			provider_calls: env.prompts.length - promptsBefore,
			persisted: attempt?.progress?.stage,
		});
	}

	// S01-12/13: historical shapes with no plan on either copy.
	{
		const env = await makeEnv("s01-ordinary");
		const generated = await generateAndCommitQuestion(
			{
				...questionDeps(env),
				validateRequest: async () => ({ ok: true }),
				complete: async () => ({ status: "ok", text: JSON.stringify(QUESTION_REPLY), model: MODEL }),
			},
			"s1.jsonl",
			parseQuestionRequest({
				concept: "Python 赋值与复制",
				concept_id: "concept_assign",
				request_id: "req_ordinary",
				expected_revision: 1,
				allow_model_fallback: true,
			}),
		);
		if (!generated.ok) throw new Error("ordinary generation failed");
		const saved = await saveAnswer(answerDeps(env, []), "s1.jsonl", {
			attempt_id: "att_ordinary",
			question_id: generated.question.question_id,
			question_version: generated.question.question_version,
			expected_revision: generated.record.checkpoint.revision,
			answer: ANSWER_TEXT,
		});
		if (!saved.ok) throw new Error("ordinary save failed");
		const evaluated = await evaluateAttempt({
			...answerDeps(env, []),
			complete: async () => ({
				status: "ok",
				text: JSON.stringify({
					result: "correct",
					feedback: "答案正确。",
					criteria: [{ criterion_id: "c1", judgment: "met", explanation: "说明" }],
				}),
				model: MODEL,
			}),
		}, "s1.jsonl", "att_ordinary", saved.record.checkpoint.revision);
		rows.push({
			id: "S01-12",
			expected: "consistent",
			read: "accepted",
			evaluate: evaluated.ok ? "ok" : `${evaluated.status} ${evaluated.error}`,
			verdict: evaluated.ok ? ((evaluated.assessment as any)?.diagnosis?.verdict ?? null) : undefined,
		});
	}

	await writeJson(`S01-summary-${STAGE}.json`, rows);
	console.log("S01", JSON.stringify(rows, null, 2));
}

// ---------------------------------------------------------------------------
// S02: a forbidden quote field carrying an empty string
// ---------------------------------------------------------------------------

const S02_PLAN: MisconceptionDiagnosticPlan = {
	diagnostic_version: "d1",
	misconception_id: "misc_s02",
	target_description_snapshot: "认为赋值创建独立副本",
	question_id: "q_s02",
	question_version: "1",
	question_kind: "application",
	correct_understanding_indicators: [{ indicator_id: "c1", side: "correct_understanding", description: "赋值只是绑定名字" }],
	misconception_indicators: [{ indicator_id: "m1", side: "misconception", description: "认为赋值创建独立副本" }],
	evidence_groups: [
		{ group_id: "g_req", purpose: "required_correct_understanding", indicator_ids: ["c1"], matching: "any" },
		{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m1"], matching: "any" },
	],
};

const S02_ANSWER = "赋值只是让另一个名字指向同一个对象，修改其中一个会影响另一个；复制会创建新的对象。";

async function s02(): Promise<void> {
	const cases: Array<{ id: string; expected: "accept" | "reject"; code?: string; mutate: (obs: Array<Record<string, unknown>>) => void }> = [
		{ id: "S02-01", expected: "accept", mutate: () => undefined },
		{ id: "S02-02", expected: "reject", code: "NOT_OBSERVED_WITH_QUOTE", mutate: (o) => { o[1].quote = ""; } },
		{ id: "S02-03", expected: "reject", code: "NOT_OBSERVED_WITH_QUOTE", mutate: (o) => { o[1].quote = "   "; } },
		{ id: "S02-04", expected: "reject", code: "INVALID_FORM", mutate: (o) => { o[0] = { indicator_id: "c1", judgment: "supported", form: "semantic_paraphrase", quote: "" }; } },
		{ id: "S02-05", expected: "reject", code: "INVALID_FORM", mutate: (o) => { o[0] = { indicator_id: "c1", judgment: "supported", form: "model_inference", quote: "" }; } },
		{ id: "S02-06", expected: "reject", code: "INVALID_FORM", mutate: (o) => { o[0] = { indicator_id: "c1", judgment: "supported", form: "semantic_paraphrase", quote: "  " }; } },
		{ id: "S02-07", expected: "reject", code: "INVALID_FORM", mutate: (o) => { o[0] = { indicator_id: "c1", judgment: "supported", form: "verbatim_quote", quote: "" }; } },
		{ id: "S02-08", expected: "reject", code: "INVALID_FORM", mutate: (o) => { o[0] = { indicator_id: "c1", judgment: "supported", form: "verbatim_quote", quote: "   " }; } },
		{ id: "S02-09", expected: "accept", mutate: () => undefined },
		{ id: "S02-10", expected: "accept", mutate: (o) => { (o[0] as Record<string, unknown>).quote = "这句话不在作答里"; } },
		{ id: "S02-11", expected: "accept", mutate: (o) => { (o[0] as Record<string, unknown>).quote = S02_ANSWER.repeat(40); } },
		{ id: "S02-12", expected: "reject", code: "MALFORMED_OUTPUT", mutate: (o) => { (o[0] as Record<string, unknown>).quote = 42; } },
	];

	const base = () => [
		{ indicator_id: "c1", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
		{ indicator_id: "m1", judgment: "not_observed", form: "not_observed" },
	];

	const rows = cases.map((item) => {
		const observations = base();
		item.mutate(observations);
		const result = evaluateDiagnosis({ plan: S02_PLAN, answer: S02_ANSWER, raw: observations });
		const accepted = result.ok;
		const pass = item.expected === "accept" ? accepted : (!accepted && result.code === item.code);
		return {
			id: item.id,
			expected: item.expected,
			expected_code: item.code,
			observations,
			actual: result.ok ? `accepted:${result.outcome.verdict}` : `rejected:${result.code}`,
			pass,
		};
	});

	// HTTP-level proof for S02-02 and S02-04 through the real route.
	// Each case gets its own environment so the attempt starts at answer_saved.
	const httpRows: Array<Record<string, unknown>> = [];
	const httpCases: Array<{ id: string; observations: Array<Record<string, unknown>> }> = [
		{
			id: "S02-02",
			observations: [
				{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
				{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制会创建新的对象" },
				{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed", quote: "" },
				{ indicator_id: "m_no_effect", judgment: "not_observed", form: "not_observed" },
			],
		},
		{
			id: "S02-04",
			observations: [
				{ indicator_id: "c_assign", judgment: "supported", form: "semantic_paraphrase", quote: "" },
				{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制会创建新的对象" },
				{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed" },
				{ indicator_id: "m_no_effect", judgment: "not_observed", form: "not_observed" },
			],
		},
	];
	for (const item of httpCases) {
		const env = await makeEnv(`s02-${item.id}`);
		const generated = await generate(env, `req_${item.id}`, PLAN_A);
		const saved = await save(env, generated, `att_${item.id}`);
		const promptsBefore = env.prompts.length;
		const evaluated = await evaluateAttempt(
			answerDeps(env, item.observations),
			"s1.jsonl",
			`att_${item.id}`,
			saved.record.checkpoint.revision,
		);
		const after = await env.store.get("s1.jsonl");
		const attempt = after?.attempts[0];
		const assessment = attempt?.progress.stage === "evaluated" ? attempt.progress.assessment : undefined;
		httpRows.push({
			id: item.id,
			ok: evaluated.ok,
			status: evaluated.ok ? undefined : evaluated.status,
			error: evaluated.ok ? undefined : evaluated.error,
			message: evaluated.ok ? undefined : (evaluated as { message?: string }).message,
			verdict: evaluated.ok ? (evaluated.assessment as any)?.diagnosis?.verdict : undefined,
			provider_calls: env.prompts.length - promptsBefore,
			persisted_stage: attempt?.progress.stage,
			answer_preserved: attempt?.answer === ANSWER_TEXT,
			diagnosis_persisted: assessment?.diagnosis !== undefined,
		});
	}

	await writeJson(`S02-cases-${STAGE}.json`, rows);
	await writeJson(`S02-http-${STAGE}.json`, httpRows);
	console.log("S02", JSON.stringify(rows.map((row) => `${row.id} ${row.actual} ${row.pass ? "PASS" : "FAIL"}`), null, 2));
	console.log("S02 HTTP", JSON.stringify(httpRows, null, 2));
}

async function main(): Promise<void> {
	await mkdir(OUT, { recursive: true });
	try {
		await s01();
		await s02();
	} finally {
		await closeAll();
	}
	console.log(`\nreproduction written to ${OUT}`);
}

await main();

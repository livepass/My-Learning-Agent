/**
 * E5.2-B2-B1-R1 — phase one: reproduce F01 / F02 / F03 on the candidate code.
 *
 * Run this **before** any fix, against the candidate commit, and keep its
 * output. Each case prints the real production result; a case that does not
 * reproduce is reported as such instead of being forced.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b1r1-reproduce.mts <outDir>
 *
 * Everything is deterministic and lives in a fresh mkdtemp directory.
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
import { evaluateDiagnosis, deriveDiagnosis, qualifyDiagnosticJudgments, verdictFromBasis } from "../apps/learning-agent/src/learning/diagnostic-derive.js";
import { validateDiagnosticPlan, assembleDiagnosticPlan } from "../apps/learning-agent/src/learning/diagnostic-plan.js";
import type { ModelCompletion, ModelCompletionOutcome } from "../apps/learning-agent/src/shared/model-completion.js";
import type { LearningModelIdentity, MisconceptionRepairTarget, MisconceptionDiagnosticPlan } from "../apps/learning-agent/src/memory/learner/types.js";

const OUT = process.argv[2] ? resolve(process.argv[2]) : resolve("docs/e5/E5.2-B2-B1-R1/assets/reproduction-before");
/** `before` / `after` — keeps the two runs distinguishable inside their dirs. */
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

async function makeEnv(label: string): Promise<Env> {
	const dataDir = await mkdtemp(join(tmpdir(), `inno-b2b1r1-${label}-`));
	const meta = new SessionMetaStore({ dataDir });
	const store = new LearningRecordStore({ dataDir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
	await store.create("s1.jsonl");
	const executionId = "exec_r1";
	await store.beginTeachingTarget("s1.jsonl", { executionId, target: TARGET });
	await store.completeTeachingTarget("s1.jsonl", executionId);
	const offer = (await store.get("s1.jsonl"))!.teaching_offer!;
	await store.setPendingRepairTarget("s1.jsonl", offer);
	return { dataDir, meta, store, offerId: offer.offer_id, prompts: [] };
}

async function closeEnv(env: Env): Promise<void> {
	await env.store.close();
	await env.meta.close();
	const real = await realpath(env.dataDir);
	if (dirname(real) !== resolve(tmpdir()) || !basename(real).startsWith("inno-b2b1r1-")) {
		throw new Error(`refusing to remove ${real}`);
	}
	await rm(real, { recursive: true, force: true });
}

function questionDeps(env: Env): QuestionServiceDeps {
	return {
		learningRecordStore: env.store,
		l2DataDir: join(env.dataDir, "l2"),
		l2Enabled: false,
		search: null,
		complete: async (request) => {
			env.prompts.push(request.prompt);
			return {
				status: "ok",
				text: JSON.stringify({ ...QUESTION_REPLY, diagnostic_plan_proposal: DIAGNOSTIC_PLAN_PROPOSAL }),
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
		processRunId: "run_repro",
		maxEvaluationAttempts: 3,
		sessionExists: () => true,
		now: () => new Date("2026-11-02T00:00:00.000Z"),
	};
}

async function generateVerification(env: Env, requestId = "req_r1") {
	const generated = await generateAndCommitQuestion(
		questionDeps(env),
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

const judge = (id: string, judgment: string, quote?: string) => (judgment === "not_observed"
	? { indicator_id: id, judgment, form: "not_observed" }
	: { indicator_id: id, judgment, form: "verbatim_quote", quote });

async function runCycle(env: Env, observations: unknown[], attemptId: string) {
	const generated = await generateVerification(env, `req_${attemptId}`);
	const saved = await saveAnswer(answerDeps(env, observations), "s1.jsonl", {
		attempt_id: attemptId,
		question_id: generated.question.question_id,
		question_version: generated.question.question_version,
		expected_revision: generated.record.checkpoint.revision,
		answer: ANSWER_TEXT,
	});
	if (!saved.ok) throw new Error(`save failed: ${saved.error}`);
	const evaluated = await evaluateAttempt(answerDeps(env, observations), "s1.jsonl", attemptId, saved.record.checkpoint.revision);
	return { generated, saved, evaluated };
}

function resultOf(evaluated: Awaited<ReturnType<typeof evaluateAttempt>>) {
	if (!evaluated.ok) return { ok: false, status: evaluated.status, error: evaluated.error };
	const assessment = evaluated.assessment as unknown as Record<string, unknown>;
	const diagnosis = assessment.diagnosis as { verdict?: string; basis?: Record<string, unknown>; judgments?: unknown[] } | undefined;
	return {
		ok: true,
		ordinary_result: assessment.result,
		verdict: diagnosis?.verdict ?? null,
		basis: diagnosis?.basis ?? null,
		judgments: diagnosis?.judgments ?? null,
	};
}

async function writeJson(name: string, value: unknown): Promise<void> {
	await writeFile(join(OUT, name), JSON.stringify(value, null, 2) + "\n", "utf-8");
}

// ---------------------------------------------------------------------------
// F01: incomplete signature support is not treated as a conflict
// ---------------------------------------------------------------------------

/**
 * A plan whose signature group needs **two** indicators (matching=all).
 * Two required correct groups are separately satisfiable, so the case can reach
 * "all required satisfied, signature not satisfied, one signature member
 * qualified-supported" — the exact gap F01 describes.
 */
const F01_PLAN_PROPOSAL = {
	correct_understanding_indicators: [
		{ indicator_id: "c_one", side: "correct_understanding", description: "说明赋值只是绑定名字" },
		{ indicator_id: "c_two", side: "correct_understanding", description: "说明复制创建新对象" },
	],
	misconception_indicators: [
		{ indicator_id: "m_a", side: "misconception", description: "认为赋值创建独立副本" },
		{ indicator_id: "m_b", side: "misconception", description: "认为修改互不影响" },
	],
	evidence_groups: [
		{ group_id: "g_one", purpose: "required_correct_understanding", indicator_ids: ["c_one"], matching: "any" },
		{ group_id: "g_two", purpose: "required_correct_understanding", indicator_ids: ["c_two"], matching: "any" },
		{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_a", "m_b"], matching: "all" },
	],
} as const;

async function f01(): Promise<void> {
	const env = await makeEnv("f01");
	try {
		// Rebuild the plan through the production validator so it is legal.
		const assembled = validateDiagnosticPlan(assembleDiagnosticPlan({
			misconceptionId: TARGET.misconception_id,
			targetDescription: TARGET.description,
			questionId: "q_f01",
			questionVersion: "1",
			questionKind: "application",
			proposal: F01_PLAN_PROPOSAL,
		}));
		if (!assembled.ok) throw new Error(`plan invalid: ${assembled.errors.join("; ")}`);
		const plan = assembled.plan as MisconceptionDiagnosticPlan;

		const observations = [
			judge("c_one", "supported", "赋值只是让另一个名字指向同一个对象"),
			judge("c_two", "supported", "复制会创建新的对象"),
			judge("m_a", "supported", "修改其中一个会影响另一个"),
			judge("m_b", "not_observed"),
		];
		const evaluation = evaluateDiagnosis({ plan, answer: ANSWER_TEXT, raw: observations });
		await writeJson(`F01-${STAGE}.json`, {
			plan,
			observations,
			answer: ANSWER_TEXT,
			evaluation: evaluation.ok
				? { verdict: evaluation.outcome.verdict, basis: evaluation.outcome.basis, path: evaluation.outcome.path }
				: evaluation,
			question: "全部必要组满足、误区关键组部分合格支持：是否被当成 correct_understanding？",
		});

		// Also drive the real generation → answer → evaluate chain, so the gap is
		// shown at the service boundary, not only in the pure function.
		const cycle = await runCycle(env, [
			judge("c_assign", "supported", "赋值只是让另一个名字指向同一个对象"),
			judge("c_copy", "supported", "复制会创建新的对象"),
			judge("c_alias", "supported", "修改其中一个会影响另一个"),
			judge("m_independent", "supported", "修改其中一个会影响另一个"),
		], "att_f01");
		await writeJson(`F01-service-${STAGE}.json`, {
			plan: cycle.generated.question.diagnostic_plan,
			result: resultOf(cycle.evaluated),
			note: "fixture 计划的 signature 组是单指标 any，此例只证明服务端链路可走通；缺口本体由 F01-before.json 的 all 组证明。",
		});
	} finally {
		await closeEnv(env);
	}
}

// ---------------------------------------------------------------------------
// F02: per-indicator schema is not closed
// ---------------------------------------------------------------------------

const F02_PLAN: MisconceptionDiagnosticPlan = {
	diagnostic_version: "d1",
	misconception_id: "misc_f02",
	target_description_snapshot: "认为赋值创建独立副本",
	question_id: "q_f02",
	question_version: "1",
	question_kind: "application",
	correct_understanding_indicators: [
		{ indicator_id: "c_one", side: "correct_understanding", description: "赋值只是绑定名字" },
	],
	misconception_indicators: [
		{ indicator_id: "m_a", side: "misconception", description: "认为赋值创建独立副本" },
	],
	evidence_groups: [
		{ group_id: "g_one", purpose: "required_correct_understanding", indicator_ids: ["c_one"], matching: "any" },
		{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_a"], matching: "any" },
	],
};

function baseObservations(): Array<Record<string, unknown>> {
	return [
		{ indicator_id: "c_one", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
		{ indicator_id: "m_a", judgment: "not_observed", form: "not_observed" },
	];
}

async function f02(): Promise<void> {
	const cases: Array<{ id: string; mutate: (obs: Array<Record<string, unknown>>) => unknown }> = [
		{ id: "F02-01 unknown field", mutate: (obs) => { (obs[0] as Record<string, unknown>).unexpected_field = true; return obs; } },
		{ id: "F02-02 misconception_id", mutate: (obs) => { (obs[0] as Record<string, unknown>).misconception_id = "another_target"; return obs; } },
		{ id: "F02-03 provenance", mutate: (obs) => { (obs[0] as Record<string, unknown>).provenance = "qualified"; return obs; } },
		{ id: "F02-04 verdict", mutate: (obs) => { (obs[0] as Record<string, unknown>).verdict = "correct_understanding"; return obs; } },
		{ id: "F02-05 side", mutate: (obs) => { (obs[0] as Record<string, unknown>).side = "misconception"; return obs; } },
		{ id: "F02-06 material_conflict", mutate: (obs) => { (obs[0] as Record<string, unknown>).material_conflict = false; return obs; } },
		{ id: "F02-07 quote number", mutate: (obs) => { (obs[0] as Record<string, unknown>).quote = 123; return obs; } },
		{ id: "F02-08 quote null", mutate: (obs) => { (obs[0] as Record<string, unknown>).quote = null; return obs; } },
		{ id: "F02-09 quote array", mutate: (obs) => { (obs[0] as Record<string, unknown>).quote = ["赋值只是让另一个名字指向同一个对象"]; return obs; } },
		{ id: "F02-10 not_observed with quote", mutate: (obs) => { (obs[1] as Record<string, unknown>).quote = "赋值只是让另一个名字指向同一个对象"; return obs; } },
		{ id: "F02-11 paraphrase with quote", mutate: (obs) => { obs[0] = { indicator_id: "c_one", judgment: "supported", form: "semantic_paraphrase", quote: "赋值只是让另一个名字指向同一个对象" }; return obs; } },
		{ id: "F02-12 valid quote", mutate: (obs) => obs },
		{ id: "F02-13 absent quote", mutate: (obs) => { (obs[0] as Record<string, unknown>).quote = "这句话不在作答里"; return obs; } },
		{ id: "F02-14 oversized quote", mutate: (obs) => { (obs[0] as Record<string, unknown>).quote = ANSWER_TEXT.repeat(40); return obs; } },
	];

	const rows: unknown[] = [];
	for (const item of cases) {
		const observations = item.mutate(baseObservations());
		const result = evaluateDiagnosis({ plan: F02_PLAN, answer: ANSWER_TEXT, raw: observations });
		rows.push({
			id: item.id,
			observations,
			result: result.ok
				? {
					accepted: true,
					verdict: result.outcome.verdict,
					judgments: result.outcome.judgments,
					note: "模型输入被接受",
				}
				: { accepted: false, code: result.code, detail: result.detail },
		});
	}

	// F02-15: an ordinary question must still reject every extra field.
	const env = await makeEnv("f02");
	try {
		const ordinaryDeps: QuestionServiceDeps = {
			...questionDeps(env),
			validateRequest: async () => ({ ok: true }),
			complete: async () => ({ status: "ok", text: JSON.stringify(QUESTION_REPLY), model: MODEL }),
		};
		const ordinary = await generateAndCommitQuestion(
			ordinaryDeps,
			"s1.jsonl",
			parseQuestionRequest({
				concept: "Python 赋值与复制",
				concept_id: "concept_assign",
				request_id: "req_ordinary",
				expected_revision: 1,
				allow_model_fallback: true,
			}),
		);
		if (!ordinary.ok) throw new Error("ordinary generation failed");
		const saved = await saveAnswer({
			...answerDeps(env, []),
			complete: async () => ({
				status: "ok",
				text: JSON.stringify({
					result: "correct",
					feedback: "答案正确。",
					criteria: [{ criterion_id: "c1", judgment: "met", explanation: "说明" }],
					diagnostic_observations: { judgments: [] },
				}),
				model: MODEL,
			}),
		}, "s1.jsonl", {
			attempt_id: "att_f02_ordinary",
			question_id: ordinary.question.question_id,
			question_version: ordinary.question.question_version,
			expected_revision: ordinary.record.checkpoint.revision,
			answer: ANSWER_TEXT,
		});
		if (!saved.ok) throw new Error(`ordinary save failed: ${saved.error}`);
		const evaluated = await evaluateAttempt({
			...answerDeps(env, []),
			complete: async () => ({
				status: "ok",
				text: JSON.stringify({
					result: "correct",
					feedback: "答案正确。",
					criteria: [{ criterion_id: "c1", judgment: "met", explanation: "说明" }],
					diagnostic_observations: { judgments: [] },
				}),
				model: MODEL,
			}),
		}, "s1.jsonl", "att_f02_ordinary", saved.record.checkpoint.revision);
		rows.push({
			id: "F02-15 ordinary question with observations",
			ordinary_plan_present: ordinary.question.diagnostic_plan !== undefined,
			result: evaluated.ok
				? { accepted: true, ordinary_result: (evaluated.assessment as unknown as Record<string, unknown>).result }
				: { accepted: false, status: evaluated.status, error: evaluated.error },
		});
	} finally {
		await closeEnv(env);
	}

	await writeJson(`F02-${STAGE}.json`, rows);
}

// ---------------------------------------------------------------------------
// F03: persisted binding is not fully checked
// ---------------------------------------------------------------------------

async function f03(): Promise<void> {
	const env = await makeEnv("f03");
	const rows: unknown[] = [];
	const recordPath = join(env.dataDir, "learning", "s1.jsonl.json");
	try {
		const cycle = await runCycle(env, [
			judge("c_assign", "supported", "赋值只是让另一个名字指向同一个对象"),
			judge("c_copy", "supported", "复制会创建新的对象"),
			judge("c_alias", "supported", "修改其中一个会影响另一个"),
			judge("m_independent", "not_observed"),
		], "att_f03");
		if (!cycle.evaluated.ok) throw new Error("baseline evaluation failed");
		const baseline = JSON.parse(await readFile(recordPath, "utf-8")) as Record<string, unknown>;
		await writeJson(`F03-baseline-${STAGE}.json`, {
			question: (baseline.questions as unknown[])[0],
			attempt: (baseline.attempts as unknown[])[0],
		});

		type Tamper = { id: string; expect: "refuse" | "accept"; apply: (record: Record<string, any>) => void };
		const tampers: Tamper[] = [
			{
				id: "F03-01 legal ordinary history",
				expect: "accept",
				apply: () => undefined,
			},
			{
				id: "F03-04 plan without repair_target",
				expect: "refuse",
				apply: (record) => { delete record.questions[0].repair_target; },
			},
			{
				id: "F03-05 misconception id mismatch",
				expect: "refuse",
				apply: (record) => { record.questions[0].diagnostic_plan.misconception_id = "misc_other"; },
			},
			{
				id: "F03-06 question id mismatch",
				expect: "refuse",
				apply: (record) => { record.questions[0].diagnostic_plan.question_id = "q_other"; },
			},
			{
				id: "F03-07 question version mismatch",
				expect: "refuse",
				apply: (record) => { record.questions[0].diagnostic_plan.question_version = "999"; },
			},
			{
				id: "F03-08 question kind mismatch",
				expect: "refuse",
				apply: (record) => { record.questions[0].diagnostic_plan.question_kind = "free_recall"; },
			},
			{
				id: "F03-09 target description snapshot mismatch",
				expect: "refuse",
				apply: (record) => { record.questions[0].diagnostic_plan.target_description_snapshot = "另一条误区描述"; },
			},
			{
				id: "F03-10 unsupported plan version",
				expect: "refuse",
				apply: (record) => { record.questions[0].diagnostic_plan.diagnostic_version = "d9"; },
			},
			{
				id: "F03-12 diagnosis answer hash mismatch",
				expect: "refuse",
				apply: (record) => { record.attempts[0].progress.assessment.diagnosis.answer_sha256 = "0".repeat(64); },
			},
		];

		for (const item of tampers) {
			const tampered = structuredClone(baseline);
			item.apply(tampered);
			await writeFile(recordPath, JSON.stringify(tampered, null, 2) + "\n", "utf-8");
			let outcome: Record<string, unknown>;
			try {
				await env.store.get("s1.jsonl");
				outcome = { read: "accepted" };
			} catch (err) {
				outcome = {
					read: "refused",
					code: err instanceof LearningRecordError ? err.code : "OTHER",
					message: err instanceof Error ? err.message : String(err),
				};
			}
			rows.push({ id: item.id, expected: item.expect, ...outcome });
		}
	} finally {
		await closeEnv(env);
	}
	await writeJson(`F03-${STAGE}.json`, rows);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
	await mkdir(OUT, { recursive: true });
	await f01();
	await f02();
	await f03();
	console.log(`reproduction written to ${OUT}`);
}

await main();

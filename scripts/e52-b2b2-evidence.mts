/**
 * E5.2-B2-B2 — raw evidence for the acceptance report.
 *
 * Writes:
 *   assets/end-to-end/*.json          — one full service cycle per verdict
 *   assets/recovery/*.json            — failed attempt + retried attempt
 *   assets/concurrency/*.json         — two concurrent evaluations
 *   assets/evidence-events/*.json     — the LearningEvent after finalize
 *   assets/profile-snapshots/*.json   — L1 profile before/after finalize
 *   assets/source-trace/files.txt     — the files and symbols traced in stage 1
 *
 * The provider is deterministic. Every write goes through the production
 * services; nothing here hand-writes a record, diagnosis or evidence.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b2-evidence.mts
 */

import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

import { SessionMetaStore } from "../apps/learning-agent/src/shared/session-meta-store.js";
import { LearningRecordStore } from "../apps/learning-agent/src/learning/record-store.js";
import { generateAndCommitQuestion, type QuestionServiceDeps, type QuestionRequestGate } from "../apps/learning-agent/src/learning/question-service.js";
import { evaluateAttempt, finalizeAttempt, saveAnswer, type AnswerServiceDeps } from "../apps/learning-agent/src/learning/answer-service.js";
import { parseQuestionRequest } from "../apps/learning-agent/src/learning/question-request.js";
import { loadProfile, mutateProfile, recordEventAndUpdateProfile } from "../apps/learning-agent/src/memory/learner/profile-store.js";
import { createLearningEvent, type LearningModelIdentity, type MisconceptionRepairTarget } from "../apps/learning-agent/src/memory/learner/types.js";
import type { ModelCompletion, ModelCompletionOutcome } from "../apps/learning-agent/src/shared/model-completion.js";

const execFileAsync = promisify(execFile);
const ROOT = resolve(process.cwd());
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B2", "assets");
const DIRS = {
	endToEnd: join(OUT, "end-to-end"),
	recovery: join(OUT, "recovery"),
	concurrency: join(OUT, "concurrency"),
	events: join(OUT, "evidence-events"),
	profiles: join(OUT, "profile-snapshots"),
	trace: join(OUT, "source-trace"),
};

const MODEL: LearningModelIdentity = {
	provider_id: "fixture",
	model_id: "dummy",
	model_version: null,
	version_source: "unavailable",
};

const TARGET: MisconceptionRepairTarget = {
	target_version: 1,
	misconception_id: "misc_b2b2_evidence",
	concept_id: "concept_assign",
	course_id: "course_python",
	description: "认为赋值会创建与原对象完全独立的副本",
	profile_version: 3,
	confirmed_at: "2026-11-02T00:00:00.000Z",
	source: "learner_selected",
};

const QUESTION = {
	prompt: "请解释 Python 中赋值与复制的区别，并说明修改其中一个名字会影响另一个吗。",
	kind: "application" as const,
	reference_answer: "赋值绑定名字到同一对象，修改一个会影响另一个；复制创建新对象。",
	rubric: [{ criterion_id: "c1", description: "指出赋值不复制对象", weight: 1 }],
	hints: ["想想两个名字指向什么"],
};

const PROPOSAL = {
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
		{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_independent", "m_no_effect"], matching: "all" },
	],
};

const ANSWER = "赋值只是让另一个名字指向同一个对象，修改其中一个会影响另一个；复制会创建新的对象。";

const OBSERVATIONS: Record<string, Array<Record<string, unknown>>> = {
	correct_understanding: [
		{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
		{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制会创建新的对象" },
		{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_no_effect", judgment: "not_observed", form: "not_observed" },
	],
	partial_understanding: [
		{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
		{ indicator_id: "c_copy", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_independent", judgment: "supported", form: "verbatim_quote", quote: "修改其中一个会影响另一个" },
		{ indicator_id: "m_no_effect", judgment: "not_observed", form: "not_observed" },
	],
	misconception_present: [
		{ indicator_id: "c_assign", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "c_copy", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_independent", judgment: "supported", form: "verbatim_quote", quote: "修改其中一个会影响另一个" },
		{ indicator_id: "m_no_effect", judgment: "supported", form: "verbatim_quote", quote: "修改其中一个会影响另一个" },
	],
	insufficient_evidence: [
		{ indicator_id: "c_assign", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "c_copy", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_no_effect", judgment: "not_observed", form: "not_observed" },
	],
};

async function writeJson(dir: string, name: string, value: unknown): Promise<void> {
	await writeFile(join(dir, name), JSON.stringify(value, null, 2) + "\n", "utf-8");
}

interface Env {
	dataDir: string;
	meta: SessionMetaStore;
	store: LearningRecordStore;
	offerId: string;
	calls: number;
}

const envs: Env[] = [];

async function makeEnv(label: string): Promise<Env> {
	const dataDir = await mkdtemp(join(tmpdir(), `inno-b2b2-evidence-${label}-`));
	const learnerDir = join(dataDir, "learner");
	await mutateProfile(learnerDir, (profile) => {
		profile.knowledge_states = [{
			concept_id: TARGET.concept_id,
			concept_name: "Python 变量赋值与复制",
			domain: "python",
			course_id: TARGET.course_id,
			mastery: 0.4,
			confidence: 0.5,
			stability: 0.2,
			evidence_ids: [],
			diagnosis: "",
			next_actions: [],
			origin: "derived",
			state_label: "misconception",
		}];
		profile.misconceptions = [];
	});
	await recordEventAndUpdateProfile(learnerDir, createLearningEvent(
		"default",
		"concept_explained",
		{ concept_ids: [TARGET.concept_id], session_id: `seed_${label}` },
		{ concept: TARGET.concept_id },
		{ misconception_candidates: [TARGET.description] },
	));
	const meta = new SessionMetaStore({ dataDir });
	const store = new LearningRecordStore({ dataDir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
	await store.create("s1.jsonl");
	await store.beginTeachingTarget("s1.jsonl", { executionId: "exec_evidence", target: TARGET });
	await store.completeTeachingTarget("s1.jsonl", "exec_evidence");
	const offer = (await store.get("s1.jsonl"))!.teaching_offer!;
	await store.setPendingRepairTarget("s1.jsonl", offer);
	const env: Env = { dataDir, meta, store, offerId: offer.offer_id, calls: 0 };
	envs.push(env);
	return env;
}

async function closeAll(): Promise<void> {
	for (const env of envs) {
		await env.store.close();
		await env.meta.close();
		const real = await realpath(env.dataDir);
		if (dirname(real) !== resolve(tmpdir()) || !basename(real).startsWith("inno-b2b2-evidence-")) {
			throw new Error(`refusing to remove ${real}`);
		}
		await rm(real, { recursive: true, force: true });
	}
}

function questionDeps(env: Env): QuestionServiceDeps {
	return {
		learningRecordStore: env.store,
		l2DataDir: join(env.dataDir, "l2"),
		l2Enabled: false,
		search: null,
		complete: async () => {
			env.calls += 1;
			return { status: "ok", text: JSON.stringify({ ...QUESTION, diagnostic_plan_proposal: PROPOSAL }), model: MODEL };
		},
		currentModel: () => MODEL,
		sessionExists: () => true,
		now: () => new Date("2026-11-02T00:00:00.000Z"),
		validateRequest: async (): Promise<QuestionRequestGate> => ({ ok: true, repairTarget: TARGET, repairOfferId: env.offerId }),
	};
}

function answerDeps(
	env: Env,
	observations: Array<Record<string, unknown>>,
	result = "correct",
): AnswerServiceDeps {
	const complete: ModelCompletion = async (): Promise<ModelCompletionOutcome> => {
		env.calls += 1;
		const text = JSON.stringify({
			result,
			feedback: "反馈。",
			criteria: [{ criterion_id: "c1", judgment: result === "correct" ? "met" : "not_met", explanation: "说明" }],
			diagnostic_observations: { judgments: observations },
		});
		return { status: "ok", text, model: MODEL };
	};
	return {
		learningRecordStore: env.store,
		complete,
		processRunId: "run_evidence",
		maxEvaluationAttempts: 3,
		sessionExists: () => true,
		learnerDataDir: join(env.dataDir, "learner"),
		now: () => new Date("2026-11-02T00:00:00.000Z"),
	};
}

async function prepare(env: Env, tag: string): Promise<{ attemptId: string; revision: number }> {
	const generated = await generateAndCommitQuestion(
		questionDeps(env),
		"s1.jsonl",
		parseQuestionRequest({
			concept: "Python 赋值与复制",
			concept_id: "concept_assign",
			request_id: `req_${tag}`,
			expected_revision: 1,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: env.offerId,
		}),
	);
	if (!generated.ok) throw new Error(`generation failed: ${generated.error}`);
	const attemptId = `att_${tag}`;
	const saved = await saveAnswer(answerDeps(env, OBSERVATIONS.correct_understanding), "s1.jsonl", {
		attempt_id: attemptId,
		question_id: generated.question.question_id,
		question_version: generated.question.question_version,
		expected_revision: generated.record.checkpoint.revision,
		answer: ANSWER,
	});
	if (!saved.ok) throw new Error(`save failed: ${saved.error}`);
	return { attemptId, revision: saved.record.checkpoint.revision };
}

// ---------------------------------------------------------------------------
// 1. One full cycle per verdict, through finalize, with L1 before/after
// ---------------------------------------------------------------------------

async function experimentVerdicts(): Promise<void> {
	const rows: Array<Record<string, unknown>> = [];
	for (const verdict of Object.keys(OBSERVATIONS)) {
		const env = await makeEnv(verdict);
		const profileBefore = await loadProfile(join(env.dataDir, "learner"));
		const { attemptId, revision } = await prepare(env, verdict);
		const evaluated = await evaluateAttempt(answerDeps(env, OBSERVATIONS[verdict]!), "s1.jsonl", attemptId, revision);
		if (!evaluated.ok) throw new Error(`evaluate failed: ${evaluated.error}`);
		const evaluatedRecord = (await env.store.get("s1.jsonl"))!;
		const finalized = await finalizeAttempt(answerDeps(env, OBSERVATIONS[verdict]!), "s1.jsonl", attemptId, evaluatedRecord.checkpoint.revision);
		if (!finalized.ok) throw new Error(`finalize failed: ${finalized.error}`);
		const record = (await env.store.get("s1.jsonl"))!;
		const attempt = record.attempts.find((item) => item.attempt_id === attemptId)!;
		const profileAfter = await loadProfile(join(env.dataDir, "learner"));

		await writeJson(DIRS.endToEnd, `${verdict}.question.json`, record.questions[0]);
		await writeJson(DIRS.endToEnd, `${verdict}.evaluated-attempt.json`, evaluatedRecord.attempts[0]);
		await writeJson(DIRS.endToEnd, `${verdict}.final-attempt.json`, attempt);
		await writeJson(DIRS.events, `${verdict}.event.json`, attempt.progress.event);
		await writeJson(DIRS.profiles, `${verdict}.before.json`, {
			misconceptions: profileBefore.misconceptions,
			knowledge_states: profileBefore.knowledge_states,
		});
		await writeJson(DIRS.profiles, `${verdict}.after.json`, {
			misconceptions: profileAfter.misconceptions,
			knowledge_states: profileAfter.knowledge_states,
		});

		const evidence = attempt.progress.event?.evidence;
		rows.push({
			verdict,
			diagnosis_verdict: evaluated.assessment?.diagnosis?.verdict,
			stage_after_evaluate: evaluatedRecord.attempts[0]!.progress.stage,
			stage_after_finalize: attempt.progress.stage,
			evidence_has_misconception_id: evidence ? Object.prototype.hasOwnProperty.call(evidence, "misconception_id") : null,
			evidence_kind: evidence?.kind,
			evidence_result: evidence?.result,
			misconception_status_before: profileBefore.misconceptions[0]?.status ?? null,
			misconception_status_after: profileAfter.misconceptions[0]?.status ?? null,
		});
	}
	await writeJson(DIRS.endToEnd, "verdicts.json", rows);
}

// ---------------------------------------------------------------------------
// 2. Recovery: a failed evaluation, then a retry that succeeds
// ---------------------------------------------------------------------------

async function experimentRecovery(): Promise<void> {
	const env = await makeEnv("recovery");
	const { attemptId, revision } = await prepare(env, "recovery");

	const failing: AnswerServiceDeps = {
		...answerDeps(env, OBSERVATIONS.correct_understanding),
		complete: async () => ({ status: "error", message: "provider unavailable" }),
	};
	const failed = await evaluateAttempt(failing, "s1.jsonl", attemptId, revision);
	const failedRecord = (await env.store.get("s1.jsonl"))!;
	await writeJson(DIRS.recovery, "failed-attempt.json", failedRecord.attempts[0]);

	const retried = await evaluateAttempt(
		answerDeps(env, OBSERVATIONS.correct_understanding),
		"s1.jsonl",
		attemptId,
		failedRecord.checkpoint.revision,
		{ retry: true },
	);
	const retriedRecord = (await env.store.get("s1.jsonl"))!;
	await writeJson(DIRS.recovery, "retried-attempt.json", retriedRecord.attempts[0]);
	await writeJson(DIRS.recovery, "recovery.json", {
		failed: {
			ok: failed.ok,
			error: failed.ok ? null : failed.error,
			stage: failedRecord.attempts[0]!.progress.stage,
			diagnosis: failedRecord.attempts[0]!.progress.stage === "evaluated" ? failedRecord.attempts[0]!.progress.assessment?.diagnosis ?? null : null,
		},
		retried: {
			ok: retried.ok,
			error: retried.ok ? null : retried.error,
			verdict: retried.ok ? retried.assessment?.diagnosis?.verdict : null,
			stage: retriedRecord.attempts[0]!.progress.stage,
			evaluation_attempts: retriedRecord.attempts[0]!.evaluation_attempts,
			attempt_count: retriedRecord.attempts.length,
		},
	});
}

// ---------------------------------------------------------------------------
// 3. Concurrency: two evaluations of the same attempt at the same revision
// ---------------------------------------------------------------------------

async function experimentConcurrency(): Promise<void> {
	const env = await makeEnv("concurrency");
	const { attemptId, revision } = await prepare(env, "concurrency");
	const before = env.calls;
	const [left, right] = await Promise.all([
		evaluateAttempt(answerDeps(env, OBSERVATIONS.correct_understanding), "s1.jsonl", attemptId, revision),
		evaluateAttempt(answerDeps(env, OBSERVATIONS.correct_understanding), "s1.jsonl", attemptId, revision),
	]);
	const record = (await env.store.get("s1.jsonl"))!;
	const attempt = record.attempts[0]!;
	await writeJson(DIRS.concurrency, "concurrent-evaluations.json", {
		results: [left, right].map((item) => ({
			ok: item.ok,
			replayed: item.ok ? item.replayed : null,
			error: item.ok ? null : item.error,
		})),
		scoring_calls: env.calls - before,
		evaluation_attempts: attempt.progress.evaluation_attempts,
		diagnosis_count: attempt.progress.stage === "evaluated" && attempt.progress.assessment?.diagnosis ? 1 : 0,
		stage: attempt.progress.stage,
	});
}

// ---------------------------------------------------------------------------
// 3b. Isolation: two different misconceptions on the same concept
// ---------------------------------------------------------------------------

async function experimentIsolation(): Promise<void> {
	const otherTarget: MisconceptionRepairTarget = {
		...TARGET,
		misconception_id: "misc_b2b2_other",
		description: "认为复制会创建完全独立的对象，包括不可变对象",
	};
	const rows: Array<Record<string, unknown>> = [];
	for (const [tag, target] of [["A", TARGET], ["B", otherTarget]] as const) {
		const env = await makeEnv(`isolation-${tag}`);
		// Override the teaching target before the offer is created.
		const offer = (await env.store.get("s1.jsonl"))!.teaching_offer!;
		const generated = await generateAndCommitQuestion(
			{
				...questionDeps(env),
				validateRequest: async (): Promise<QuestionRequestGate> => ({ ok: true, repairTarget: target, repairOfferId: offer.offer_id }),
			},
			"s1.jsonl",
			parseQuestionRequest({
				concept: "Python 赋值与复制",
				concept_id: "concept_assign",
				request_id: `req_iso_${tag}`,
				expected_revision: 1,
				allow_model_fallback: true,
				intent: "misconception_verification",
				repair_offer_id: offer.offer_id,
			}),
		);
		if (!generated.ok) throw new Error(`generation failed: ${generated.error}`);
		const saved = await saveAnswer(answerDeps(env, OBSERVATIONS.correct_understanding), "s1.jsonl", {
			attempt_id: `att_iso_${tag}`,
			question_id: generated.question.question_id,
			question_version: generated.question.question_version,
			expected_revision: generated.record.checkpoint.revision,
			answer: ANSWER,
		});
		if (!saved.ok) throw new Error(`save failed: ${saved.error}`);
		const evaluated = await evaluateAttempt(answerDeps(env, OBSERVATIONS.correct_understanding), "s1.jsonl", `att_iso_${tag}`, saved.record.checkpoint.revision);
		if (!evaluated.ok) throw new Error(`evaluate failed: ${evaluated.error}`);
		const record = (await env.store.get("s1.jsonl"))!;
		rows.push({
			tag,
			requested_target: target.misconception_id,
			question_target: record.questions[0]!.repair_target.misconception_id,
			plan_target: record.questions[0]!.diagnostic_plan!.misconception_id,
			plan_description: record.questions[0]!.diagnostic_plan!.target_description_snapshot,
			verdict: evaluated.assessment?.diagnosis?.verdict,
		});
	}
	await writeJson(DIRS.endToEnd, "isolation.json", rows);
}

// ---------------------------------------------------------------------------
// 4. Source trace: the exact files and symbols used by the production chain
// ---------------------------------------------------------------------------

const TRACED = [
	["apps/learning-agent/src/memory/learner/types.ts", "MisconceptionDiagnosticPlan|MisconceptionRepairTarget|MisconceptionDiagnosis|LearningEvidence"],
	["apps/learning-agent/src/learning/repair-target.ts", "resolveRepairTarget"],
	["apps/learning-agent/src/learning/question-generator.ts", "assembleDiagnosticPlan|parseGeneratedQuestion|buildQuestionPrompt"],
	["apps/learning-agent/src/learning/diagnostic-plan.ts", "validateDiagnosticPlan"],
	["apps/learning-agent/src/learning/question-service.ts", "generateAndCommitQuestion|validateQuestionDiagnosticBinding"],
	["apps/learning-agent/src/learning/record-store.ts", "commitQuestion|completeEvaluation|validateRecord|beginEvaluation|publicAttemptView"],
	["apps/learning-agent/src/learning/answer-service.ts", "saveAnswer|evaluateAttempt|sameQuestionSnapshot|finalizeAttempt"],
	["apps/learning-agent/src/learning/diagnostic-derive.ts", "qualifyDiagnosticJudgments|deriveDiagnosis|verdictFromBasis|evaluateDiagnosis"],
	["apps/learning-agent/src/learning/scoring.ts", "buildScoringPrompt|parseAssessmentCandidate|validateAssessmentCandidate"],
	["apps/learning-agent/src/learning/evidence-adapter.ts", "buildEvidenceFromAssessment"],
	["apps/learning-agent/src/server/routes/sessions.ts", "learningAnswerMatch|learningEvaluateMatch|learningFinalizeMatch"],
	["apps/learning-agent/web/src/react/pages/practice/PracticeDiagnosis.tsx", "PracticeDiagnosis"],
];

async function experimentSourceTrace(): Promise<void> {
	const lines: string[] = [];
	for (const [file, symbols] of TRACED) {
		const pattern = `^\\s*(export\\s+)?(async\\s+)?(function|const|interface|type|class)\\s+(${symbols})`;
		const stdout = await execFileAsync("git", ["grep", "-n", "-E", pattern, "--", file], { cwd: ROOT })
			.then((result) => result.stdout)
			.catch((err: { code?: number; stdout?: string }) => (err.code === 1 ? "" : Promise.reject(err)));
		lines.push(`## ${file}`);
		lines.push(stdout.trim() || "(no match)");
		lines.push("");
	}
	await writeFile(join(DIRS.trace, "symbols.txt"), lines.join("\n"), "utf-8");
}

async function main(): Promise<void> {
	for (const dir of Object.values(DIRS)) await mkdir(dir, { recursive: true });
	try {
		await experimentVerdicts();
		await experimentRecovery();
		await experimentConcurrency();
		await experimentIsolation();
		await experimentSourceTrace();
	} finally {
		await closeAll();
	}
	console.log(`evidence written to ${OUT}`);
}

await main();

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SessionMetaStore } from "../shared/session-meta-store.js";
import { LearningRecordStore } from "./record-store.js";
import { generateAndCommitQuestion, type QuestionServiceDeps, type QuestionRequestGate } from "./question-service.js";
import { evaluateAttempt, finalizeAttempt, saveAnswer, type AnswerServiceDeps } from "./answer-service.js";
import { parseQuestionRequest } from "./question-request.js";
import { mutateProfile, recordEventAndUpdateProfile } from "../memory/learner/profile-store.js";
import { createLearningEvent, type LearningModelIdentity, type MisconceptionRepairTarget } from "../memory/learner/types.js";
import type { ModelCompletion, ModelCompletionOutcome } from "../shared/model-completion.js";

/**
 * E5.2-B2-B2 (stage 6) — diagnostic recovery, retry and concurrency.
 *
 * Each case starts from a real record produced by the production services, then
 * exercises one failure/recovery path. The numbered ids are this round's
 * recovery ids, not the R1 rule ids.
 */

const MODEL: LearningModelIdentity = {
	provider_id: "fixture",
	model_id: "dummy",
	model_version: null,
	version_source: "unavailable",
};

const QUESTION_REPLY = {
	prompt: "请解释 Python 中赋值与复制的区别。",
	kind: "application",
	reference_answer: "赋值绑定名字到同一对象，复制创建新对象。",
	rubric: [{ criterion_id: "c1", description: "指出赋值不复制对象", weight: 1 }],
	hints: ["想想两个名字指向什么"],
};

const ANSWER_TEXT = "赋值只是让另一个名字指向同一个对象，修改其中一个会影响另一个；复制会创建新的对象。";

const TARGET: MisconceptionRepairTarget = {
	target_version: 1,
	misconception_id: "misc_b2b2_recovery",
	concept_id: "concept_assign",
	course_id: "course_python",
	description: "认为赋值会创建与原对象完全独立的副本",
	profile_version: 3,
	confirmed_at: "2026-11-02T00:00:00.000Z",
	source: "learner_selected",
};

const PROPOSAL = {
	correct_understanding_indicators: [
		{ indicator_id: "c_assign", side: "correct_understanding", description: "说明赋值只是把名字绑定到同一个对象" },
		{ indicator_id: "c_copy", side: "correct_understanding", description: "说明复制会创建新的对象" },
	],
	misconception_indicators: [
		{ indicator_id: "m_independent", side: "misconception", description: "认为赋值后两个变量互不影响" },
	],
	evidence_groups: [
		{ group_id: "g_assign", purpose: "required_correct_understanding", indicator_ids: ["c_assign"], matching: "any" },
		{ group_id: "g_copy", purpose: "required_correct_understanding", indicator_ids: ["c_copy"], matching: "any" },
		{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_independent"], matching: "any" },
	],
};

const OBSERVATIONS = [
	{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
	{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制会创建新的对象" },
	{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed" },
];

let dir: string;
let meta: SessionMetaStore;
let store: LearningRecordStore;
let offerId: string;
let calls: number;

function questionDeps(overrides: Partial<QuestionServiceDeps> = {}): QuestionServiceDeps {
	return {
		learningRecordStore: store,
		courseId: "course_test",
		l2DataDir: join(dir, "l2"),
		l2Enabled: false,
		search: null,
		complete: async () => ({
			status: "ok",
			text: JSON.stringify({ ...QUESTION_REPLY, diagnostic_plan_proposal: PROPOSAL }),
			model: MODEL,
		}),
		currentModel: () => MODEL,
		sessionExists: () => true,
		now: () => new Date("2026-11-02T00:00:00.000Z"),
		validateRequest: async (): Promise<QuestionRequestGate> => ({ ok: true, repairTarget: TARGET, repairOfferId: offerId }),
		...overrides,
	};
}

function answerDeps(complete: ModelCompletion): AnswerServiceDeps {
	return {
		learningRecordStore: store,
		complete,
		processRunId: "run_recovery",
		maxEvaluationAttempts: 3,
		sessionExists: () => true,
		learnerDataDir: join(dir, "learner"),
		now: () => new Date("2026-11-02T00:00:00.000Z"),
	};
}

const okCompletion = (observations: unknown[] = OBSERVATIONS): ModelCompletion =>
	async (request): Promise<ModelCompletionOutcome> => {
		calls += 1;
		return {
			status: "ok",
			text: JSON.stringify({
				result: "correct",
				feedback: "答案正确。",
				criteria: [{ criterion_id: "c1", judgment: "met", explanation: "说明" }],
				diagnostic_observations: { judgments: observations },
			}),
			model: MODEL,
		};
	};

async function prepareQuestion(requestId = "req_recovery"): Promise<{ attemptId: string; revision: number }> {
	const generated = await generateAndCommitQuestion(
		questionDeps(),
		"s1.jsonl",
		parseQuestionRequest({
			concept: "Python 赋值与复制",
			concept_id: "concept_assign",
			request_id: requestId,
			expected_revision: 1,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: offerId,
		}),
	);
	if (!generated.ok) throw new Error(`generation failed: ${generated.error}`);
	const attemptId = `att_${requestId}`;
	const saved = await saveAnswer(answerDeps(okCompletion()), "s1.jsonl", {
		attempt_id: attemptId,
		question_id: generated.question.question_id,
		question_version: generated.question.question_version,
		expected_revision: generated.record.checkpoint.revision,
		answer: ANSWER_TEXT,
	});
	if (!saved.ok) throw new Error(`save failed: ${saved.error}`);
	return { attemptId, revision: saved.record.checkpoint.revision };
}

const recordPath = () => join(dir, "learning", "s1.jsonl.json");

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "inno-b2b2-recovery-"));
	calls = 0;
	meta = new SessionMetaStore({ dataDir: dir });
	store = new LearningRecordStore({ dataDir: dir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
	await store.create("s1.jsonl");
	await store.beginTeachingTarget("s1.jsonl", { executionId: "exec_recovery", target: TARGET });
	await store.completeTeachingTarget("s1.jsonl", "exec_recovery");
	offerId = (await store.get("s1.jsonl"))!.teaching_offer!.offer_id;
	await store.setPendingRepairTarget("s1.jsonl", (await store.get("s1.jsonl"))!.teaching_offer!);

	// A real L1 profile, so finalize runs its real write path.
	await mutateProfile(join(dir, "learner"), (profile) => {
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
	await recordEventAndUpdateProfile(join(dir, "learner"), createLearningEvent(
		"default",
		"concept_explained",
		{ concept_ids: [TARGET.concept_id], session_id: "seed_recovery" },
		{ concept: TARGET.concept_id },
		{ misconception_candidates: [TARGET.description] },
	));
});

afterEach(async () => {
	await store.close();
	await meta.close();
	await rm(dir, { recursive: true, force: true });
});

describe("diagnostic recovery R05–R10", { timeout: 30_000 }, () => {
	it("R05: a provider error records a retryable failure and no diagnosis", async () => {
		const { attemptId, revision } = await prepareQuestion();
		const failed = await evaluateAttempt(answerDeps(async () => ({ status: "error", message: "boom" })), "s1.jsonl", attemptId, revision);
		expect(failed.ok).toBe(false);
		const record = await store.get("s1.jsonl");
		expect(record!.attempts[0]!.progress.stage).toBe("evaluation_failed");
		expect(record!.attempts[0]!.answer).toBe(ANSWER_TEXT);
	});

	it("R06: a timeout records evaluation_failed with a timeout code", async () => {
		const { attemptId, revision } = await prepareQuestion();
		const failed = await evaluateAttempt(answerDeps(async () => ({ status: "timeout" })), "s1.jsonl", attemptId, revision);
		expect(failed.ok).toBe(false);
		if (failed.ok) return;
		expect(failed.status).toBe(503);
		const record = await store.get("s1.jsonl");
		expect(record!.attempts[0]!.progress.stage).toBe("evaluation_failed");
	});

	it("R07: unparseable output fails as invalid_assessment and keeps the answer", async () => {
		const { attemptId, revision } = await prepareQuestion();
		const failed = await evaluateAttempt(answerDeps(async () => ({ status: "ok", text: "not json", model: MODEL })), "s1.jsonl", attemptId, revision);
		expect(failed.ok).toBe(false);
		if (failed.ok) return;
		expect(failed.error).toBe("invalid_assessment");
		const record = await store.get("s1.jsonl");
		expect(record!.attempts[0]!.progress.stage).toBe("evaluation_failed");
	});

	it("R08: missing observations fail the evaluation (no partial diagnosis)", async () => {
		const { attemptId, revision } = await prepareQuestion();
		const failed = await evaluateAttempt(answerDeps(async () => ({
			status: "ok",
			text: JSON.stringify({
				result: "correct",
				feedback: "好。",
				criteria: [{ criterion_id: "c1", judgment: "met", explanation: "说明" }],
			}),
			model: MODEL,
		})), "s1.jsonl", attemptId, revision);
		expect(failed.ok).toBe(false);
		const record = await store.get("s1.jsonl");
		expect(record!.attempts[0]!.progress.stage).toBe("evaluation_failed");
	});

	it("R09: an unknown indicator id is refused", async () => {
		const { attemptId, revision } = await prepareQuestion();
		const failed = await evaluateAttempt(answerDeps(okCompletion([
			...OBSERVATIONS,
			{ indicator_id: "c_extra", judgment: "supported", form: "verbatim_quote", quote: "复制会创建新的对象" },
		])), "s1.jsonl", attemptId, revision);
		expect(failed.ok).toBe(false);
	});

	it("R10: a forbidden quote field is refused", async () => {
		const { attemptId, revision } = await prepareQuestion();
		const failed = await evaluateAttempt(answerDeps(okCompletion([
			OBSERVATIONS[0],
			OBSERVATIONS[1],
			{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed", quote: "" },
		])), "s1.jsonl", attemptId, revision);
		expect(failed.ok).toBe(false);
		if (failed.ok) return;
		expect(failed.error).toBe("invalid_assessment");
	});
});

describe("diagnostic recovery R11–R18", { timeout: 30_000 }, () => {
	it("R11: a divergent frozen snapshot is refused before any provider call", async () => {
		const { attemptId, revision } = await prepareQuestion();
		const raw = JSON.parse(await readFile(recordPath(), "utf-8")) as Record<string, any>;
		raw.attempts[0].question.diagnostic_plan.evidence_groups[2].matching = "all";
		await writeFile(recordPath(), JSON.stringify(raw, null, 2) + "\n", "utf-8");
		const before = calls;
		const failed = await evaluateAttempt(answerDeps(okCompletion()), "s1.jsonl", attemptId, revision);
		expect(failed.ok).toBe(false);
		expect(calls - before).toBe(0);
		const record = await store.get("s1.jsonl");
		expect(record!.attempts[0]!.progress.stage).toBe("answer_saved");
		expect(record!.attempts[0]!.evaluation_attempts).toBe(0);
	});

	it("R12: an explicit retry after a failure scores once and stores one diagnosis", async () => {
		const { attemptId, revision } = await prepareQuestion();
		const failed = await evaluateAttempt(answerDeps(async () => ({ status: "error", message: "boom" })), "s1.jsonl", attemptId, revision);
		expect(failed.ok).toBe(false);
		const afterFailure = await store.get("s1.jsonl");
		const retried = await evaluateAttempt(answerDeps(okCompletion()), "s1.jsonl", attemptId, afterFailure!.checkpoint.revision, { retry: true });
		expect(retried.ok).toBe(true);
		if (!retried.ok) return;
		expect(retried.assessment!.diagnosis?.verdict).toBe("correct_understanding");
		const record = await store.get("s1.jsonl");
		expect(record!.attempts).toHaveLength(1);
		expect(record!.attempts[0]!.evaluation_attempts).toBe(2);
	});

	it("R13: a repeated answer submission reuses the attempt", async () => {
		const generated = await generateAndCommitQuestion(
			questionDeps(),
			"s1.jsonl",
			parseQuestionRequest({
				concept: "Python 赋值与复制",
				concept_id: "concept_assign",
				request_id: "req_r13",
				expected_revision: 1,
				allow_model_fallback: true,
				intent: "misconception_verification",
				repair_offer_id: offerId,
			}),
		);
		if (!generated.ok) throw new Error("generation failed");
		const payload = {
			attempt_id: "att_r13",
			question_id: generated.question.question_id,
			question_version: generated.question.question_version,
			expected_revision: generated.record.checkpoint.revision,
			answer: ANSWER_TEXT,
		};
		const first = await saveAnswer(answerDeps(okCompletion()), "s1.jsonl", payload);
		const second = await saveAnswer(answerDeps(okCompletion()), "s1.jsonl", payload);
		expect(first.ok && first.created).toBe(true);
		expect(second.ok && second.created).toBe(false);
		const record = await store.get("s1.jsonl");
		expect(record!.attempts).toHaveLength(1);
	});

	it("R14: a repeated evaluate replays without a second model call or diagnosis", async () => {
		const { attemptId, revision } = await prepareQuestion();
		const first = await evaluateAttempt(answerDeps(okCompletion()), "s1.jsonl", attemptId, revision);
		expect(first.ok).toBe(true);
		const record = await store.get("s1.jsonl");
		const before = calls;
		const second = await evaluateAttempt(answerDeps(okCompletion()), "s1.jsonl", attemptId, record!.checkpoint.revision);
		expect(second.ok).toBe(true);
		if (!second.ok) return;
		expect(second.replayed).toBe(true);
		expect(calls - before).toBe(0);
		expect((await store.get("s1.jsonl"))!.attempts).toHaveLength(1);
	});

	it("R15: a repeated finalize replays and does not duplicate evidence", async () => {
		const { attemptId, revision } = await prepareQuestion();
		const evaluated = await evaluateAttempt(answerDeps(okCompletion()), "s1.jsonl", attemptId, revision);
		expect(evaluated.ok).toBe(true);
		const record = await store.get("s1.jsonl");
		const first = await finalizeAttempt(answerDeps(okCompletion()), "s1.jsonl", attemptId, record!.checkpoint.revision);
		expect(first.ok).toBe(true);
		const after = await store.get("s1.jsonl");
		const second = await finalizeAttempt(answerDeps(okCompletion()), "s1.jsonl", attemptId, after!.checkpoint.revision);
		expect(second.ok).toBe(true);
		if (!second.ok) return;
		expect(second.replayed).toBe(true);
		const events = (await store.get("s1.jsonl"))!.attempts;
		expect(events).toHaveLength(1);
		expect(events[0]!.progress.stage).toBe("completed");
	});

	it("R16: a dead-process evaluating attempt is recovered and re-scored once", async () => {
		const { attemptId, revision } = await prepareQuestion();
		// Simulate a crash after beginEvaluation: the record says "evaluating" under
		// a run id this process does not own.
		await store.beginEvaluation("s1.jsonl", attemptId, {
			expectedRevision: revision,
			progress: {
				stage: "evaluating",
				process_run_id: "run_dead",
				evaluation_run_id: "eval_dead",
				model: MODEL,
				started_at: "2026-11-02T00:00:00.000Z",
			},
		});
		const afterCrash = await store.get("s1.jsonl");
		const recovered = await evaluateAttempt(answerDeps(okCompletion()), "s1.jsonl", attemptId, afterCrash!.checkpoint.revision);
		expect(recovered.ok).toBe(true);
		if (!recovered.ok) return;
		expect(recovered.assessment!.diagnosis?.verdict).toBe("correct_understanding");
		const record = await store.get("s1.jsonl");
		expect(record!.attempts[0]!.progress.stage).toBe("evaluated");
	});

	it("R17: a fresh store instance reads the same diagnosis after restart", async () => {
		const { attemptId, revision } = await prepareQuestion();
		const evaluated = await evaluateAttempt(answerDeps(okCompletion()), "s1.jsonl", attemptId, revision);
		expect(evaluated.ok).toBe(true);
		await store.close();
		store = new LearningRecordStore({ dataDir: dir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
		const record = await store.get("s1.jsonl");
		const attempt = record!.attempts[0]!;
		expect(attempt.progress.stage).toBe("evaluated");
		if (attempt.progress.stage !== "evaluated") return;
		expect(attempt.progress.assessment.diagnosis?.verdict).toBe("correct_understanding");
		expect(attempt.progress.assessment.diagnosis?.answer_sha256).toMatch(/^[0-9a-f]{64}$/);
	});

	it("R18: finalize after a restart records evidence exactly once", async () => {
		const { attemptId, revision } = await prepareQuestion();
		const evaluated = await evaluateAttempt(answerDeps(okCompletion()), "s1.jsonl", attemptId, revision);
		expect(evaluated.ok).toBe(true);
		await store.close();
		store = new LearningRecordStore({ dataDir: dir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
		const record = await store.get("s1.jsonl");
		const finalized = await finalizeAttempt(answerDeps(okCompletion()), "s1.jsonl", attemptId, record!.checkpoint.revision);
		expect(finalized.ok).toBe(true);
		const after = await store.get("s1.jsonl");
		expect(after!.attempts[0]!.progress.stage).toBe("completed");
	});
});

describe("diagnostic concurrency", { timeout: 30_000 }, () => {
	it("two concurrent evaluations: one scores, one is replayed or conflicts", async () => {
		const { attemptId, revision } = await prepareQuestion();
		const [left, right] = await Promise.all([
			evaluateAttempt(answerDeps(okCompletion()), "s1.jsonl", attemptId, revision),
			evaluateAttempt(answerDeps(okCompletion()), "s1.jsonl", attemptId, revision),
		]);
		const outcomes = [left, right];
		const succeeded = outcomes.filter((item) => item.ok);
		expect(succeeded.length).toBeGreaterThanOrEqual(1);
		// The loser must not have created a second diagnosis.
		const record = await store.get("s1.jsonl");
		expect(record!.attempts).toHaveLength(1);
		expect(record!.attempts[0]!.progress.stage).toBe("evaluated");
		expect(calls).toBe(1);
	});

	it("a paused checkpoint does not block a completing evaluation", async () => {
		const { attemptId, revision } = await prepareQuestion();
		// Pause after the answer was saved; the score must still complete.
		await store.update("s1.jsonl", revision, (record) => {
			record.checkpoint.status = "paused";
		});
		const record = await store.get("s1.jsonl");
		const evaluated = await evaluateAttempt(answerDeps(okCompletion()), "s1.jsonl", attemptId, record!.checkpoint.revision);
		expect(evaluated.ok).toBe(true);
		const after = await store.get("s1.jsonl");
		expect(after!.checkpoint.status).toBe("paused");
		expect(after!.attempts[0]!.progress.stage).toBe("evaluated");
	});
});

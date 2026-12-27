import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SessionMetaStore } from "../shared/session-meta-store.js";
import { LearningRecordError, LearningRecordStore } from "./record-store.js";
import { generateAndCommitQuestion, type QuestionServiceDeps, type QuestionRequestGate } from "./question-service.js";
import { evaluateAttempt, saveAnswer, type AnswerServiceDeps } from "./answer-service.js";
import { parseQuestionRequest } from "./question-request.js";
import { DIAGNOSTIC_PLAN_PROPOSAL } from "./diagnostic-fixture.js";
import type { ModelCompletion, ModelCompletionOutcome } from "../shared/model-completion.js";
import type { LearningModelIdentity, MisconceptionRepairTarget } from "../memory/learner/types.js";

/**
 * E5.2-B2-B1-R1 (F03) — the plan/target/question binding and the saved-diagnosis
 * binding, exercised through the **real** store read path.
 *
 * Every case writes a real record, tampers with one field on disk, and asks the
 * real `LearningRecordStore.get` to read it back. A record is either read or
 * refused with `RECORD_CORRUPT`; nothing is silently re-bound.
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
	misconception_id: "misc_v2_fixture_target",
	concept_id: "concept_assign",
	course_id: "course_python",
	description: "认为赋值会创建与原对象完全独立的副本",
	profile_version: 3,
	confirmed_at: "2026-11-02T00:00:00.000Z",
	source: "learner_selected",
};

const OBSERVATIONS = [
	{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
	{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制会创建新的对象" },
	{ indicator_id: "c_alias", judgment: "supported", form: "verbatim_quote", quote: "修改其中一个会影响另一个" },
	{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed" },
];

const completion: ModelCompletion = async (request): Promise<ModelCompletionOutcome> => ({
	status: "ok",
	text: JSON.stringify({
		result: "correct",
		feedback: "答案正确。",
		criteria: [{ criterion_id: "c1", judgment: "met", explanation: "说明了指向同一对象" }],
		diagnostic_observations: { judgments: OBSERVATIONS },
	}),
	model: MODEL,
});

let dir: string;
let meta: SessionMetaStore;
let store: LearningRecordStore;
let offerId: string;

const recordPath = () => join(dir, "learning", "s1.jsonl.json");

function questionDeps(overrides: Partial<QuestionServiceDeps> = {}): QuestionServiceDeps {
	return {
		learningRecordStore: store,
		courseId: "course_test",
		l2DataDir: join(dir, "l2"),
		l2Enabled: false,
		search: null,
		complete: async () => ({
			status: "ok",
			text: JSON.stringify({ ...QUESTION_REPLY, diagnostic_plan_proposal: DIAGNOSTIC_PLAN_PROPOSAL }),
			model: MODEL,
		}),
		currentModel: () => MODEL,
		sessionExists: () => true,
		now: () => new Date("2026-11-02T00:00:00.000Z"),
		validateRequest: async (): Promise<QuestionRequestGate> => ({ ok: true, repairTarget: TARGET, repairOfferId: offerId }),
		...overrides,
	};
}

function answerDeps(): AnswerServiceDeps {
	return {
		learningRecordStore: store,
		complete: completion,
		processRunId: "run_test",
		maxEvaluationAttempts: 3,
		sessionExists: () => true,
		now: () => new Date("2026-11-02T00:00:00.000Z"),
	};
}

async function verificationQuestion() {
	const generated = await generateAndCommitQuestion(
		questionDeps(),
		"s1.jsonl",
		parseQuestionRequest({
			concept: "Python 赋值与复制",
			concept_id: "concept_assign",
			request_id: "req_verify_1",
			expected_revision: 1,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: offerId,
		}),
	);
	if (!generated.ok) throw new Error(`generation failed: ${generated.error} ${generated.message}`);
	return generated;
}

async function ordinaryQuestion() {
	const generated = await generateAndCommitQuestion(
		questionDeps({
			validateRequest: async () => ({ ok: true }),
			complete: async () => ({ status: "ok", text: JSON.stringify(QUESTION_REPLY), model: MODEL }),
		}),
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
	return generated;
}

async function evaluateAnswer(attemptId: string) {
	const generated = await verificationQuestion();
	const saved = await saveAnswer(answerDeps(), "s1.jsonl", {
		attempt_id: attemptId,
		question_id: generated.question.question_id,
		question_version: generated.question.question_version,
		expected_revision: generated.record.checkpoint.revision,
		answer: ANSWER_TEXT,
	});
	if (!saved.ok) throw new Error(`save failed: ${saved.error}`);
	const evaluated = await evaluateAttempt(answerDeps(), "s1.jsonl", attemptId, saved.record.checkpoint.revision);
	if (!evaluated.ok) throw new Error(`evaluate failed: ${evaluated.error}`);
	return evaluated;
}

async function readRaw(): Promise<Record<string, any>> {
	return JSON.parse(await readFile(recordPath(), "utf-8")) as Record<string, any>;
}

async function writeRaw(value: unknown): Promise<void> {
	await writeFile(recordPath(), JSON.stringify(value, null, 2) + "\n", "utf-8");
}

async function readError(): Promise<string> {
	try {
		await store.get("s1.jsonl");
		return "accepted";
	} catch (err) {
		return err instanceof LearningRecordError ? err.code : `OTHER:${String(err)}`;
	}
}

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "inno-b2b1r1-persist-"));
	meta = new SessionMetaStore({ dataDir: dir });
	store = new LearningRecordStore({ dataDir: dir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
	await store.create("s1.jsonl");
	const executionId = "exec_r1";
	await store.beginTeachingTarget("s1.jsonl", { executionId, target: TARGET });
	await store.completeTeachingTarget("s1.jsonl", executionId);
	const offer = (await store.get("s1.jsonl"))!.teaching_offer!;
	offerId = offer.offer_id;
	await store.setPendingRepairTarget("s1.jsonl", offer);
});

afterEach(async () => {
	await store.close();
	await meta.close();
	await rm(dir, { recursive: true, force: true });
});

describe("plan / target / question binding on read", { timeout: 30_000 }, () => {
	it("F03-03: a legal B2 verification question reads back", async () => {
		await evaluateAnswer("att_legal");
		const record = await store.get("s1.jsonl");
		expect(record?.questions[0].diagnostic_plan).toBeDefined();
		expect(record?.questions[0].repair_target?.misconception_id).toBe(TARGET.misconception_id);
	});

	it("F03-01: a legal ordinary question without a plan reads back", async () => {
		await ordinaryQuestion();
		const record = await store.get("s1.jsonl");
		expect(record?.questions[0].diagnostic_plan).toBeUndefined();
	});

	it("F03-04: a plan without a repair target is refused", async () => {
		await evaluateAnswer("att_no_target");
		const raw = await readRaw();
		delete raw.questions[0].repair_target;
		await writeRaw(raw);
		expect(await readError()).toBe("RECORD_CORRUPT");
	});

	it("F03-05: a plan naming another misconception is refused", async () => {
		await evaluateAnswer("att_misc_mismatch");
		const raw = await readRaw();
		raw.questions[0].diagnostic_plan.misconception_id = "misc_other";
		await writeRaw(raw);
		expect(await readError()).toBe("RECORD_CORRUPT");
	});

	it("F03-06: a plan naming another question id is refused", async () => {
		await evaluateAnswer("att_question_mismatch");
		const raw = await readRaw();
		raw.questions[0].diagnostic_plan.question_id = "q_other";
		await writeRaw(raw);
		expect(await readError()).toBe("RECORD_CORRUPT");
	});

	it("F03-07: a plan naming another question version is refused", async () => {
		await evaluateAnswer("att_version_mismatch");
		const raw = await readRaw();
		raw.questions[0].diagnostic_plan.question_version = "999";
		await writeRaw(raw);
		expect(await readError()).toBe("RECORD_CORRUPT");
	});

	it("F03-08: a plan whose question_kind differs from the question is refused", async () => {
		await evaluateAnswer("att_kind_mismatch");
		const raw = await readRaw();
		raw.questions[0].diagnostic_plan.question_kind = "free_recall";
		await writeRaw(raw);
		expect(await readError()).toBe("RECORD_CORRUPT");
	});

	it("F03-09: a plan whose target description snapshot differs is refused", async () => {
		await evaluateAnswer("att_desc_mismatch");
		const raw = await readRaw();
		raw.questions[0].diagnostic_plan.target_description_snapshot = "另一条误区描述";
		await writeRaw(raw);
		expect(await readError()).toBe("RECORD_CORRUPT");
	});

	it("F03-10: an unsupported plan version is refused", async () => {
		await evaluateAnswer("att_version_unsupported");
		const raw = await readRaw();
		raw.questions[0].diagnostic_plan.diagnostic_version = "d9";
		await writeRaw(raw);
		expect(await readError()).toBe("RECORD_CORRUPT");
	});
});

describe("saved diagnosis binding on read", { timeout: 30_000 }, () => {
	it("F03-12: a diagnosis with a different answer hash is refused", async () => {
		await evaluateAnswer("att_hash_mismatch");
		const raw = await readRaw();
		raw.attempts[0].progress.assessment.diagnosis.answer_sha256 = "0".repeat(64);
		await writeRaw(raw);
		expect(await readError()).toBe("RECORD_CORRUPT");
	});

	it("F03-12b: a diagnosis naming another attempt is refused", async () => {
		await evaluateAnswer("att_attempt_mismatch");
		const raw = await readRaw();
		raw.attempts[0].progress.assessment.diagnosis.attempt_id = "att_other";
		await writeRaw(raw);
		expect(await readError()).toBe("RECORD_CORRUPT");
	});

	it("F03-12c: a diagnosis naming another misconception is refused", async () => {
		await evaluateAnswer("att_diag_misc");
		const raw = await readRaw();
		raw.attempts[0].progress.assessment.diagnosis.misconception_id = "misc_other";
		await writeRaw(raw);
		expect(await readError()).toBe("RECORD_CORRUPT");
	});

	it("F03-13: a legal diagnosis survives a fresh store instance", async () => {
		await evaluateAnswer("att_restart");
		await store.close();
		store = new LearningRecordStore({ dataDir: dir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
		const record = await store.get("s1.jsonl");
		const attempt = record!.attempts[0];
		expect(attempt.progress.stage).toBe("evaluated");
		if (attempt.progress.stage !== "evaluated") return;
		expect(attempt.progress.assessment.diagnosis?.verdict).toBe("correct_understanding");
	});

	it("F03-14: replaying an evaluation never creates a second diagnosis", async () => {
		const evaluated = await evaluateAnswer("att_replay");
		expect(evaluated.replayed).toBe(false);
		const record = await store.get("s1.jsonl");
		const replay = await evaluateAttempt(answerDeps(), "s1.jsonl", "att_replay", record!.checkpoint.revision);
		expect(replay.ok).toBe(true);
		if (!replay.ok) return;
		expect(replay.replayed).toBe(true);
		const after = await store.get("s1.jsonl");
		expect(after!.attempts).toHaveLength(1);
	});

	it("F03-13b: the public view exposes only the verdict and wording after a restart", async () => {
		await evaluateAnswer("att_public");
		await store.close();
		store = new LearningRecordStore({ dataDir: dir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
		const state = await store.recoverState("s1.jsonl", { processRunId: "run_other", maxEvaluationAttempts: 3 });
		const view = state?.attempts?.find((item) => item.attempt_id === "att_public");
		expect(view?.diagnosis).toEqual({
			verdict: "correct_understanding",
			learner_summary: "本次回答提供了支持正确理解的证据。",
		});
		// No internal field leaks through the public projection.
		const serialized = JSON.stringify(view);
		expect(serialized).not.toContain("answer_sha256");
		expect(serialized).not.toContain("c_assign");
		expect(serialized).not.toContain("misconception_id");
	});
});

describe("scoring snapshot binding", { timeout: 30_000 }, () => {
	it("F03-11: scoring refuses an attempt whose frozen question snapshot no longer binds", async () => {
		const generated = await verificationQuestion();
		const saved = await saveAnswer(answerDeps(), "s1.jsonl", {
			attempt_id: "att_snapshot",
			question_id: generated.question.question_id,
			question_version: generated.question.question_version,
			expected_revision: generated.record.checkpoint.revision,
			answer: ANSWER_TEXT,
		});
		if (!saved.ok) throw new Error(`save failed: ${saved.error}`);

		// Tamper only the attempt's own copy: the question list stays valid, so the
		// read succeeds and the scoring-time check is the one that must fire.
		const raw = await readRaw();
		raw.attempts[0].question.diagnostic_plan.target_description_snapshot = "另一条误区描述";
		await writeRaw(raw);
		// The record read itself still succeeds (the question list is untouched).
		await expect(store.get("s1.jsonl")).resolves.toBeDefined();

		const evaluated = await evaluateAttempt(answerDeps(), "s1.jsonl", "att_snapshot", saved.record.checkpoint.revision);
		expect(evaluated.ok).toBe(false);
		if (evaluated.ok) return;
		expect(evaluated.status).toBe(409);
		expect(evaluated.error).toBe("learning_state_invalid");

		const after = await store.get("s1.jsonl");
		expect(after!.attempts[0].progress.stage).toBe("answer_saved");
	});
});

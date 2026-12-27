import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SessionMetaStore } from "../shared/session-meta-store.js";
import { LearningRecordStore } from "./record-store.js";
import { generateAndCommitQuestion, type QuestionServiceDeps, type QuestionRequestGate } from "./question-service.js";
import { evaluateAttempt, saveAnswer, type AnswerServiceDeps } from "./answer-service.js";
import { parseQuestionRequest } from "./question-request.js";
import { sameQuestionSnapshot } from "./contracts.js";
import type { ModelCompletion, ModelCompletionOutcome } from "../shared/model-completion.js";
import type { LearningModelIdentity, LearningQuestion, MisconceptionRepairTarget } from "../memory/learner/types.js";

/**
 * E5.2-B2-B2 (S01) — the record holds the question twice: in `questions[]` and
 * frozen on the attempt. Scoring must use one authoritative copy, and a
 * divergent pair must be refused **before** any provider call.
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

/** A two-member signature group so "partially supported" is expressible. */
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
} as const;

const OBSERVATIONS = [
	{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
	{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制会创建新的对象" },
	{ indicator_id: "m_independent", judgment: "supported", form: "verbatim_quote", quote: "修改其中一个会影响另一个" },
	{ indicator_id: "m_no_effect", judgment: "not_observed", form: "not_observed" },
];

let dir: string;
let meta: SessionMetaStore;
let store: LearningRecordStore;
let offerId: string;
let prompts: string[];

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

function answerDeps(): AnswerServiceDeps {
	const complete: ModelCompletion = async (request): Promise<ModelCompletionOutcome> => {
		prompts.push(request.prompt);
		const text = JSON.stringify({
			result: "correct",
			feedback: "答案正确。",
			criteria: [{ criterion_id: "c1", judgment: "met", explanation: "说明了指向同一对象" }],
			diagnostic_observations: { judgments: OBSERVATIONS },
		});
		return { status: "ok", text, model: MODEL };
	};
	return {
		learningRecordStore: store,
		complete,
		processRunId: "run_snapshot",
		maxEvaluationAttempts: 3,
		sessionExists: () => true,
		now: () => new Date("2026-11-02T00:00:00.000Z"),
	};
}

async function prepare(): Promise<{ attemptId: string; revision: number }> {
	const generated = await generateAndCommitQuestion(
		questionDeps(),
		"s1.jsonl",
		parseQuestionRequest({
			concept: "Python 赋值与复制",
			concept_id: "concept_assign",
			request_id: "req_snapshot",
			expected_revision: 1,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: offerId,
		}),
	);
	if (!generated.ok) throw new Error(`generation failed: ${generated.error}`);
	const attemptId = "att_snapshot";
	const saved = await saveAnswer(answerDeps(), "s1.jsonl", {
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

async function tamper(mutate: (record: Record<string, any>) => void): Promise<void> {
	const raw = JSON.parse(await readFile(recordPath(), "utf-8")) as Record<string, any>;
	mutate(raw);
	await writeFile(recordPath(), JSON.stringify(raw, null, 2) + "\n", "utf-8");
}

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "inno-b2b2-snapshot-"));
	prompts = [];
	meta = new SessionMetaStore({ dataDir: dir });
	store = new LearningRecordStore({ dataDir: dir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
	await store.create("s1.jsonl");
	await store.beginTeachingTarget("s1.jsonl", { executionId: "exec_snapshot", target: TARGET });
	await store.completeTeachingTarget("s1.jsonl", "exec_snapshot");
	const offer = (await store.get("s1.jsonl"))!.teaching_offer!;
	offerId = offer.offer_id;
	await store.setPendingRepairTarget("s1.jsonl", offer);
});

afterEach(async () => {
	await store.close();
	await meta.close();
	await rm(dir, { recursive: true, force: true });
});

describe("sameQuestionSnapshot", () => {
	const base = {
		question_id: "q", question_version: "1", concept_id: "c", prompt: "p", kind: "application",
		rubric_version: "r1", rubric: [{ criterion_id: "c1", description: "d", weight: 1 }],
		hints: [], reference_answer: "a",
	} as unknown as LearningQuestion;

	it("treats equal snapshots as equal regardless of key order", () => {
		const reordered = {
			reference_answer: base.reference_answer,
			hints: [],
			rubric: base.rubric,
			rubric_version: base.rubric_version,
			kind: base.kind,
			prompt: base.prompt,
			concept_id: base.concept_id,
			question_version: base.question_version,
			question_id: base.question_id,
		} as unknown as LearningQuestion;
		expect(sameQuestionSnapshot(base, reordered)).toEqual({ ok: true });
	});

	it("reports the fields that differ", () => {
		const changed = { ...base, prompt: "different" } as LearningQuestion;
		const result = sameQuestionSnapshot(base, changed);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.fields).toEqual(["prompt"]);
	});

	it("keeps rubric order significant", () => {
		const reordered = {
			...base,
			rubric: [
				{ criterion_id: "c2", description: "d2", weight: 1 },
				{ criterion_id: "c1", description: "d", weight: 1 },
			],
		} as LearningQuestion;
		expect(sameQuestionSnapshot(base, reordered).ok).toBe(false);
	});

	it("ignores runtime metadata that is allowed to differ", () => {
		const withMeta = {
			...base,
			concept_label: "标签",
			generation: { request_id: "r", fingerprint: "f" },
			knowledge: { source: "none" },
		} as unknown as LearningQuestion;
		expect(sameQuestionSnapshot(base, withMeta)).toEqual({ ok: true });
	});
});

describe("S01 — scoring reads one frozen snapshot", { timeout: 30_000 }, () => {
	it("S01-01: identical copies score normally", async () => {
		const { attemptId, revision } = await prepare();
		const evaluated = await evaluateAttempt(answerDeps(), "s1.jsonl", attemptId, revision);
		expect(evaluated.ok).toBe(true);
		if (!evaluated.ok) return;
		expect(evaluated.assessment!.diagnosis?.verdict).toBe("partial_understanding");
		expect(prompts).toHaveLength(1);
	});

	it("S01-02: a differing indicator description is refused before any provider call", async () => {
		const { attemptId, revision } = await prepare();
		await tamper((record) => {
			record.attempts[0].question.diagnostic_plan.correct_understanding_indicators[0].description = "另一条描述";
		});
		const evaluated = await evaluateAttempt(answerDeps(), "s1.jsonl", attemptId, revision);
		expect(evaluated.ok).toBe(false);
		if (evaluated.ok) return;
		expect(evaluated.status).toBe(409);
		expect(evaluated.error).toBe("learning_state_invalid");
		expect(evaluated.message).toContain("diagnostic_plan");
		expect(prompts).toHaveLength(0);
		const record = await store.get("s1.jsonl");
		expect(record!.attempts[0]!.progress.stage).toBe("answer_saved");
		expect(record!.attempts[0]!.evaluation_attempts).toBe(0);
	});

	it("S01-03: a differing group matching is refused", async () => {
		const { attemptId, revision } = await prepare();
		await tamper((record) => {
			record.attempts[0].question.diagnostic_plan.evidence_groups[2].matching = "any";
		});
		const evaluated = await evaluateAttempt(answerDeps(), "s1.jsonl", attemptId, revision);
		expect(evaluated.ok).toBe(false);
		expect(prompts).toHaveLength(0);
	});

	it("S01-04: a differing group membership is refused", async () => {
		const { attemptId, revision } = await prepare();
		await tamper((record) => {
			record.attempts[0].question.diagnostic_plan.evidence_groups[2].indicator_ids = ["m_independent"];
		});
		const evaluated = await evaluateAttempt(answerDeps(), "s1.jsonl", attemptId, revision);
		expect(evaluated.ok).toBe(false);
		expect(prompts).toHaveLength(0);
	});

	it("S01-09/10: a differing rubric weight or reference answer is refused", async () => {
		for (const mutate of [
			(record: Record<string, any>) => { record.attempts[0].question.rubric[0].weight = 2; },
			(record: Record<string, any>) => { record.attempts[0].question.reference_answer = "另一份参考答案。"; },
		]) {
			await store.close();
			await meta.close();
			dir = await mkdtemp(join(tmpdir(), "inno-b2b2-snapshot-"));
			meta = new SessionMetaStore({ dataDir: dir });
			store = new LearningRecordStore({ dataDir: dir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
			await store.create("s1.jsonl");
			await store.beginTeachingTarget("s1.jsonl", { executionId: "exec_snapshot", target: TARGET });
			await store.completeTeachingTarget("s1.jsonl", "exec_snapshot");
			offerId = (await store.get("s1.jsonl"))!.teaching_offer!.offer_id;
			await store.setPendingRepairTarget("s1.jsonl", (await store.get("s1.jsonl"))!.teaching_offer!);
			const { attemptId, revision } = await prepare();
			prompts = [];
			await tamper(mutate);
			const evaluated = await evaluateAttempt(answerDeps(), "s1.jsonl", attemptId, revision);
			expect(evaluated.ok).toBe(false);
			expect(prompts).toHaveLength(0);
		}
	});

	it("S01-07/08: a plan on only one copy is refused", async () => {
		for (const side of ["attempt", "question"] as const) {
			await store.close();
			await meta.close();
			dir = await mkdtemp(join(tmpdir(), "inno-b2b2-snapshot-"));
			meta = new SessionMetaStore({ dataDir: dir });
			store = new LearningRecordStore({ dataDir: dir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
			await store.create("s1.jsonl");
			await store.beginTeachingTarget("s1.jsonl", { executionId: "exec_snapshot", target: TARGET });
			await store.completeTeachingTarget("s1.jsonl", "exec_snapshot");
			offerId = (await store.get("s1.jsonl"))!.teaching_offer!.offer_id;
			await store.setPendingRepairTarget("s1.jsonl", (await store.get("s1.jsonl"))!.teaching_offer!);
			const { attemptId, revision } = await prepare();
			prompts = [];
			await tamper((record) => {
				if (side === "attempt") delete record.attempts[0].question.diagnostic_plan;
				else delete record.questions[0].diagnostic_plan;
			});
			const evaluated = await evaluateAttempt(answerDeps(), "s1.jsonl", attemptId, revision);
			expect(evaluated.ok).toBe(false);
			expect(prompts).toHaveLength(0);
		}
	});

	it("S01-12: a historical ordinary question with no plan on either copy still scores", async () => {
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
		const saved = await saveAnswer({
			...answerDeps(),
			complete: async () => ({
				status: "ok",
				text: JSON.stringify({
					result: "correct",
					feedback: "答案正确。",
					criteria: [{ criterion_id: "c1", judgment: "met", explanation: "说明" }],
				}),
				model: MODEL,
			}),
		}, "s1.jsonl", {
			attempt_id: "att_ordinary",
			question_id: generated.question.question_id,
			question_version: generated.question.question_version,
			expected_revision: generated.record.checkpoint.revision,
			answer: ANSWER_TEXT,
		});
		if (!saved.ok) throw new Error("ordinary save failed");
		const evaluated = await evaluateAttempt({
			...answerDeps(),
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
		expect(evaluated.ok).toBe(true);
		if (!evaluated.ok) return;
		expect(evaluated.assessment!.diagnosis).toBeUndefined();
	});
});

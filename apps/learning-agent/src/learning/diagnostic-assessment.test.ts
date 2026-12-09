import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SessionMetaStore } from "../shared/session-meta-store.js";
import { LearningRecordStore } from "./record-store.js";
import { generateAndCommitQuestion, type QuestionServiceDeps, type QuestionRequestGate } from "./question-service.js";
import { evaluateAttempt, saveAnswer, type AnswerServiceDeps } from "./answer-service.js";
import { parseQuestionRequest } from "./question-request.js";
import { DIAGNOSTIC_PLAN_PROPOSAL } from "./diagnostic-fixture.js";
import type { ModelCompletion, ModelCompletionRequest, ModelCompletionOutcome } from "../shared/model-completion.js";
import type { LearningModelIdentity, MisconceptionRepairTarget } from "../memory/learner/types.js";

/**
 * E5.2-B2-B1 — the dual-track chain at the service level:
 *
 *   verification generation → frozen plan → answer → one scoring call →
 *   ordinary assessment + independently derived diagnosis.
 *
 * The provider is a deterministic fixture; this proves the wiring and the
 * contract, not model capability.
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

// Every quote below must be a real substring of this text: §6.5 downgrades a
// quote the answer does not contain, which would silently empty the evidence.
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

let dir: string;
let meta: SessionMetaStore;
let store: LearningRecordStore;
let prompts: string[];
/** The offer handle the record actually holds; the server compares it on commit. */
let offerId: string;

const JUDGMENT = (
	id: string,
	judgment: "supported" | "contradicted" | "not_observed",
	quote?: string,
) => (judgment === "not_observed"
	? { indicator_id: id, judgment, form: "not_observed" }
	: { indicator_id: id, judgment, form: "verbatim_quote", quote });

/** One model call that returns both the ordinary assessment and the observations. */
function dualModel(observations: unknown[]): ModelCompletion {
	return async (request: ModelCompletionRequest): Promise<ModelCompletionOutcome> => {
		prompts.push(request.prompt);
		const text = JSON.stringify({
			result: "correct",
			feedback: "答案正确。",
			criteria: [{ criterion_id: "c1", judgment: "met", explanation: "说明了指向同一对象" }],
			diagnostic_observations: { judgments: observations },
		});
		return { status: "ok", text, model: MODEL };
	};
}

function questionDeps(overrides: Partial<QuestionServiceDeps> = {}): QuestionServiceDeps {
	return {
		learningRecordStore: store,
		l2DataDir: join(dir, "l2"),
		l2Enabled: false,
		search: null,
		complete: async (request) => {
			prompts.push(request.prompt);
			return {
				status: "ok",
				text: JSON.stringify({ ...QUESTION_REPLY, diagnostic_plan_proposal: DIAGNOSTIC_PLAN_PROPOSAL }),
				model: MODEL,
			};
		},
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

async function answerAndEvaluate(observations: unknown[]) {
	const generated = await verificationQuestion();
	const saved = await saveAnswer(answerDeps(dualModel(observations)), "s1.jsonl", {
		attempt_id: "att_1",
		question_id: generated.question.question_id,
		question_version: generated.question.question_version,
		expected_revision: generated.record.checkpoint.revision,
		answer: ANSWER_TEXT,
	});
	if (!saved.ok) throw new Error(`save failed: ${saved.error}`);
	const evaluated = await evaluateAttempt(
		answerDeps(dualModel(observations)),
		"s1.jsonl",
		"att_1",
		saved.record.checkpoint.revision,
	);
	if (!evaluated.ok) throw new Error(`evaluate failed: ${evaluated.error}`);
	return { generated, evaluated };
}

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "inno-b2b1-"));
	prompts = [];
	meta = new SessionMetaStore({ dataDir: dir });
	store = new LearningRecordStore({ dataDir: dir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
	await store.create("s1.jsonl");
	// E5.2-B1-Final F03: the commit compares the offer handle with the record, so
	// the fixture must hold a real completed-teaching offer, not a literal id.
	const executionId = "exec_b2b1_1";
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

describe("verification question generation", { timeout: 30_000 }, () => {
	it("freezes a plan bound to the target and the issued question identity", async () => {
		const generated = await verificationQuestion();
		const plan = generated.question.diagnostic_plan;
		expect(plan).toBeDefined();
		expect(plan!.misconception_id).toBe(TARGET.misconception_id);
		expect(plan!.target_description_snapshot).toBe(TARGET.description);
		expect(plan!.question_id).toBe(generated.question.question_id);
		expect(plan!.question_version).toBe(generated.question.question_version);
		expect(plan!.question_kind).toBe(generated.question.kind);
		// The proposal never supplies identity; the server overwrites it.
		expect(JSON.stringify(plan)).not.toContain("misc_v2_forged");
	});

	it("asks the model for a plan proposal on a verification question", async () => {
		await verificationQuestion();
		expect(prompts).toHaveLength(1);
		expect(prompts[0]).toContain("本次针对性验证");
		expect(prompts[0]).toContain("diagnostic_plan_proposal");
	});

	it("refuses a verification question whose model reply has no proposal", async () => {
		const result = await generateAndCommitQuestion(
			questionDeps({
				complete: async () => ({ status: "ok", text: JSON.stringify(QUESTION_REPLY), model: MODEL }),
			}),
			"s1.jsonl",
			parseQuestionRequest({
				concept: "Python 赋值与复制",
				concept_id: "concept_assign",
				request_id: "req_verify_2",
				expected_revision: 1,
				allow_model_fallback: true,
				intent: "misconception_verification",
				repair_offer_id: offerId,
			}),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.status).toBe(422);
		expect(result.error).toBe("invalid_output");
		// Nothing was written.
		const record = await store.get("s1.jsonl");
		expect(record?.questions).toEqual([]);
	});

	it("refuses a structurally invalid proposal", async () => {
		const result = await generateAndCommitQuestion(
			questionDeps({
				complete: async () => ({
					status: "ok",
					text: JSON.stringify({
						...QUESTION_REPLY,
						// No signature group: the plan cannot ever detect the misconception.
						diagnostic_plan_proposal: {
							correct_understanding_indicators: DIAGNOSTIC_PLAN_PROPOSAL.correct_understanding_indicators,
							misconception_indicators: DIAGNOSTIC_PLAN_PROPOSAL.misconception_indicators,
							evidence_groups: DIAGNOSTIC_PLAN_PROPOSAL.evidence_groups.filter((group) => group.purpose !== "misconception_signature"),
						},
					}),
					model: MODEL,
				}),
			}),
			"s1.jsonl",
			parseQuestionRequest({
				concept: "Python 赋值与复制",
				concept_id: "concept_assign",
				request_id: "req_verify_3",
				expected_revision: 1,
				allow_model_fallback: true,
				intent: "misconception_verification",
				repair_offer_id: offerId,
			}),
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error).toBe("invalid_output");
	});

	it("leaves an ordinary question without any plan", async () => {
		const result = await generateAndCommitQuestion(
			questionDeps({
				validateRequest: async () => ({ ok: true }),
				complete: async () => ({ status: "ok", text: JSON.stringify(QUESTION_REPLY), model: MODEL }),
			}),
			"s1.jsonl",
			parseQuestionRequest({
				concept: "Python 赋值与复制",
				concept_id: "concept_assign",
				request_id: "req_ordinary_1",
				expected_revision: 1,
				allow_model_fallback: true,
			}),
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.question.diagnostic_plan).toBeUndefined();
	});
});

describe("dual-track evaluation", { timeout: 30_000 }, () => {
	it("derives correct_understanding from qualified correct-side evidence", async () => {
		const { evaluated } = await answerAndEvaluate([
			JUDGMENT("c_assign", "supported", "赋值只是让另一个名字指向同一个对象"),
			JUDGMENT("c_copy", "supported", "复制会创建新的对象"),
			JUDGMENT("c_alias", "supported", "修改其中一个会影响另一个"),
			JUDGMENT("m_independent", "not_observed"),
		]);
		if (!evaluated.ok) throw new Error("expected success");
		const diagnosis = evaluated.assessment?.diagnosis;
		expect(diagnosis?.verdict).toBe("correct_understanding");
		expect(diagnosis?.basis.positive_sources).toEqual(["c_assign", "c_copy", "c_alias"]);
		// The ordinary score is untouched by the diagnosis.
		expect(evaluated.assessment?.result).toBe("correct");
		expect(evaluated.assessment?.score).toBe(1);
	});

	it("keeps a misconception_present diagnosis while the ordinary score is correct", async () => {
		const { evaluated } = await answerAndEvaluate([
			JUDGMENT("c_assign", "supported", "赋值只是让另一个名字指向同一个对象"),
			JUDGMENT("c_copy", "not_observed"),
			JUDGMENT("c_alias", "not_observed"),
			JUDGMENT("m_independent", "supported", "修改其中一个会影响另一个"),
		]);
		if (!evaluated.ok) throw new Error("expected success");
		expect(evaluated.assessment?.result).toBe("correct");
		expect(evaluated.assessment?.diagnosis?.verdict).toBe("misconception_present");
	});

	it("never lets a misconception-side observation produce partial_understanding", async () => {
		const { evaluated } = await answerAndEvaluate([
			JUDGMENT("c_assign", "not_observed"),
			JUDGMENT("c_copy", "not_observed"),
			JUDGMENT("c_alias", "not_observed"),
			JUDGMENT("m_independent", "supported", "修改其中一个会影响另一个"),
		]);
		if (!evaluated.ok) throw new Error("expected success");
		expect(evaluated.assessment?.diagnosis?.verdict).toBe("misconception_present");
		expect(evaluated.assessment?.diagnosis?.basis.positive_sources).toEqual([]);
	});

	it("falls back to insufficient_evidence for an unrelated answer", async () => {
		const { evaluated } = await answerAndEvaluate([
			JUDGMENT("c_assign", "not_observed"),
			JUDGMENT("c_copy", "not_observed"),
			JUDGMENT("c_alias", "not_observed"),
			JUDGMENT("m_independent", "not_observed"),
		]);
		if (!evaluated.ok) throw new Error("expected success");
		expect(evaluated.assessment?.diagnosis?.verdict).toBe("insufficient_evidence");
	});

	it("binds the diagnosis to the saved answer and question", async () => {
		const { generated, evaluated } = await answerAndEvaluate([
			JUDGMENT("c_assign", "supported", "赋值只是让另一个名字指向同一个对象"),
			JUDGMENT("c_copy", "supported", "复制会创建新的对象"),
			JUDGMENT("c_alias", "supported", "修改其中一个会影响另一个"),
			JUDGMENT("m_independent", "not_observed"),
		]);
		if (!evaluated.ok) throw new Error("expected success");
		const diagnosis = evaluated.assessment!.diagnosis!;
		expect(diagnosis.attempt_id).toBe("att_1");
		expect(diagnosis.question_id).toBe(generated.question.question_id);
		expect(diagnosis.question_version).toBe(generated.question.question_version);
		expect(diagnosis.misconception_id).toBe(TARGET.misconception_id);
		expect(diagnosis.answer_sha256).toMatch(/^[0-9a-f]{64}$/);
		expect(diagnosis.diagnostic_version).toBe("d1");
	});

	it("fails the whole evaluation when the plan's observations are missing", async () => {
		const generated = await verificationQuestion();
		const saved = await saveAnswer(answerDeps(dualModel([])), "s1.jsonl", {
			attempt_id: "att_missing",
			question_id: generated.question.question_id,
			question_version: generated.question.question_version,
			expected_revision: generated.record.checkpoint.revision,
			answer: ANSWER_TEXT,
		});
		if (!saved.ok) throw new Error("save failed");
		// A reply with an ordinary assessment but no observations.
		const complete: ModelCompletion = async () => ({
			status: "ok",
			text: JSON.stringify({
				result: "correct",
				feedback: "ok",
				criteria: [{ criterion_id: "c1", judgment: "met", explanation: "ok" }],
			}),
			model: MODEL,
		});
		const evaluated = await evaluateAttempt(answerDeps(complete), "s1.jsonl", "att_missing", saved.record.checkpoint.revision);
		expect(evaluated.ok).toBe(false);
		if (evaluated.ok) return;
		expect(evaluated.error).toBe("invalid_assessment");
		const record = await store.get("s1.jsonl");
		const attempt = record?.attempts.find((item) => item.attempt_id === "att_missing");
		expect(attempt?.progress.stage).toBe("evaluation_failed");
	});

	it("never writes a diagnosis when the question has no plan", async () => {
		const generated = await generateAndCommitQuestion(
			questionDeps({
				validateRequest: async () => ({ ok: true }),
				complete: async () => ({ status: "ok", text: JSON.stringify(QUESTION_REPLY), model: MODEL }),
			}),
			"s1.jsonl",
			parseQuestionRequest({
				concept: "Python 赋值与复制",
				concept_id: "concept_assign",
				request_id: "req_ordinary_2",
				expected_revision: 1,
				allow_model_fallback: true,
			}),
		);
		if (!generated.ok) throw new Error("generation failed");
		const saved = await saveAnswer(answerDeps(dualModel([])), "s1.jsonl", {
			attempt_id: "att_ordinary",
			question_id: generated.question.question_id,
			question_version: generated.question.question_version,
			expected_revision: generated.record.checkpoint.revision,
			answer: ANSWER_TEXT,
		});
		if (!saved.ok) throw new Error("save failed");
		const complete: ModelCompletion = async () => ({
			status: "ok",
			text: JSON.stringify({
				result: "correct",
				feedback: "ok",
				criteria: [{ criterion_id: "c1", judgment: "met", explanation: "ok" }],
			}),
			model: MODEL,
		});
		const evaluated = await evaluateAttempt(answerDeps(complete), "s1.jsonl", "att_ordinary", saved.record.checkpoint.revision);
		expect(evaluated.ok).toBe(true);
		if (!evaluated.ok) return;
		expect(evaluated.assessment?.diagnosis).toBeUndefined();
	});

	it("exposes only verdict and wording in the public attempt view", async () => {
		await answerAndEvaluate([
			JUDGMENT("c_assign", "supported", "赋值只是让另一个名字指向同一个对象"),
			JUDGMENT("c_copy", "supported", "复制会创建新的对象"),
			JUDGMENT("c_alias", "supported", "修改其中一个会影响另一个"),
			JUDGMENT("m_independent", "not_observed"),
		]);
		const state = await store.recoverState("s1.jsonl", { processRunId: "run_test", maxEvaluationAttempts: 3 });
		const view = state?.attempts?.find((item) => item.attempt_id === "att_1");
		expect(view?.diagnosis).toEqual({
			verdict: "correct_understanding",
			learner_summary: "本次回答提供了支持正确理解的证据。",
		});
		const serialised = JSON.stringify(state);
		expect(serialised).not.toContain("c_assign");
		expect(serialised).not.toContain("answer_sha256");
		expect(serialised).not.toContain("positive_sources");
	});

	it("does not leak the plan through the public question projection", async () => {
		const generated = await verificationQuestion();
		const serialised = JSON.stringify(generated.publicQuestion);
		expect(serialised).not.toContain("diagnostic_plan");
		expect(serialised).not.toContain("c_assign");
		expect(serialised).not.toContain("g_signature");
		// The verification target description is still shown, as B1 intends.
		expect(serialised).toContain("认为赋值会创建与原对象完全独立的副本");
	});
});

describe("incomplete required evidence", { timeout: 30_000 }, () => {
	// The genuine material-conflict path (one `any` group holding a supported and
	// a contradicted member) needs a plan the fixture does not have — it lives in
	// `diagnostic-derive.test.ts`. What is checked here is the service-level
	// consequence of the neighbouring case: a required group denied outright is
	// "incomplete", and must still never be reported as correct understanding.
	it("does not report correct_understanding when a required group is denied", async () => {
		const { evaluated } = await answerAndEvaluate([
			JUDGMENT("c_assign", "supported", "赋值只是让另一个名字指向同一个对象"),
			JUDGMENT("c_copy", "contradicted", "复制创建新对象"),
			JUDGMENT("c_alias", "not_observed"),
			JUDGMENT("m_independent", "not_observed"),
		]);
		if (!evaluated.ok) throw new Error("expected success");
		const diagnosis = evaluated.assessment!.diagnosis!;
		expect(diagnosis.verdict).toBe("partial_understanding");
		expect(diagnosis.basis.all_required_satisfied).toBe(false);
		expect(diagnosis.basis.unsatisfied_required_groups).toEqual(["g_copy"]);
	});
});

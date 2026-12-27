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
 * E5.2-B3-P1 / F6(a) — the diagnosis survives a rejected ordinary score.
 *
 * In the Main run, `M_PR_02-Q_PR_03-A03` produced a valid, re-derivable
 * `misconception_present` and lost it because the ordinary track rejected the
 * same reply (its `result` contradicted its rubric judgments). The two are
 * separate validations now, and the failure record keeps the diagnosis.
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

let dir: string;
let meta: SessionMetaStore;
let store: LearningRecordStore;
let offerId: string;

function questionDeps(): QuestionServiceDeps {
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
	};
}

/** A reply whose ordinary result contradicts its rubric judgments, but whose observations are valid. */
const contradictoryReply: ModelCompletion = async (request: ModelCompletionRequest): Promise<ModelCompletionOutcome> => ({
	status: "ok",
	text: JSON.stringify({
		result: "correct",
		feedback: "答案正确。",
		// `not_met` makes the derived result `incorrect`, so the candidate is refused.
		criteria: [{ criterion_id: "c1", judgment: "not_met", explanation: "未说明" }],
		diagnostic_observations: { judgments: OBSERVATIONS },
	}),
	model: MODEL,
});

const validReply: ModelCompletion = async (request: ModelCompletionRequest): Promise<ModelCompletionOutcome> => ({
	status: "ok",
	text: JSON.stringify({
		result: "correct",
		feedback: "答案正确。",
		criteria: [{ criterion_id: "c1", judgment: "met", explanation: "说明了指向同一对象" }],
		diagnostic_observations: { judgments: OBSERVATIONS },
	}),
	model: MODEL,
});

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

async function askAndAnswer(attemptId: string) {
	const generated = await generateAndCommitQuestion(
		questionDeps(),
		"s1.jsonl",
		parseQuestionRequest({
			concept: "Python 赋值与复制",
			concept_id: "concept_assign",
			request_id: `req_${attemptId}`,
			expected_revision: 1,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: offerId,
		}),
	);
	if (!generated.ok) throw new Error(`generation failed: ${generated.error}`);
	const saved = await saveAnswer(answerDeps(validReply), "s1.jsonl", {
		attempt_id: attemptId,
		question_id: generated.question.question_id,
		question_version: generated.question.question_version,
		expected_revision: generated.record.checkpoint.revision,
		answer: ANSWER_TEXT,
	});
	if (!saved.ok) throw new Error(`save failed: ${saved.error}`);
	return saved.record.checkpoint.revision;
}

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "inno-b3p1-decouple-"));
	meta = new SessionMetaStore({ dataDir: dir });
	store = new LearningRecordStore({ dataDir: dir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
	await store.create("s1.jsonl");
	const executionId = "exec_b3p1";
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

describe("diagnosis and ordinary score are separate failure domains", { timeout: 30_000 }, () => {
  it("keeps a valid diagnosis when the ordinary result is rejected", async () => {
    const revision = await askAndAnswer("att_decoupled");
    const evaluated = await evaluateAttempt(answerDeps(contradictoryReply), "s1.jsonl", "att_decoupled", revision);
    expect(evaluated.ok).toBe(false);
    if (evaluated.ok) return;
    expect(evaluated.error).toBe("invalid_assessment");

    const record = await store.get("s1.jsonl");
    const attempt = record!.attempts.find((item) => item.attempt_id === "att_decoupled")!;
    expect(attempt.progress.stage).toBe("evaluation_failed");
    if (attempt.progress.stage !== "evaluation_failed") return;
    const diagnosis = attempt.progress.failure.diagnosis;
    expect(diagnosis?.verdict).toBe("correct_understanding");
    expect(diagnosis?.misconception_id).toBe(TARGET.misconception_id);
    // The failure itself is still recorded, so the retry path is unchanged.
    expect(attempt.progress.failure.code).toBe("invalid_assessment");
  });

  it("still fails the evaluation when the diagnosis itself is invalid", async () => {
    const revision = await askAndAnswer("att_bad_diagnosis");
    const badDiagnosis: ModelCompletion = async () => ({
      status: "ok",
      text: JSON.stringify({
        result: "correct",
        feedback: "答案正确。",
        criteria: [{ criterion_id: "c1", judgment: "met", explanation: "ok" }],
        // Missing indicators: the diagnosis cannot be derived.
        diagnostic_observations: { judgments: [OBSERVATIONS[0]] },
      }),
      model: MODEL,
    });
    const evaluated = await evaluateAttempt(answerDeps(badDiagnosis), "s1.jsonl", "att_bad_diagnosis", revision);
    expect(evaluated.ok).toBe(false);
    const record = await store.get("s1.jsonl");
    const attempt = record!.attempts.find((item) => item.attempt_id === "att_bad_diagnosis")!;
    if (attempt.progress.stage !== "evaluation_failed") throw new Error("expected a failure record");
    expect(attempt.progress.failure.diagnosis).toBeUndefined();
    expect(attempt.progress.failure.diagnosis_error).toBeTruthy();
  });

  it("a valid reply still produces both tracks", async () => {
    const revision = await askAndAnswer("att_both");
    const evaluated = await evaluateAttempt(answerDeps(validReply), "s1.jsonl", "att_both", revision);
    expect(evaluated.ok).toBe(true);
    if (!evaluated.ok) return;
    expect(evaluated.assessment?.result).toBe("correct");
    expect(evaluated.assessment?.diagnosis?.verdict).toBe("correct_understanding");
  });
});

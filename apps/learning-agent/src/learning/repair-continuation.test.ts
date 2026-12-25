import { describe, expect, it } from "vitest";
import { describeRepairContinuation, REPAIR_CONTINUATION_RANK } from "./repair-continuation.js";
import type { LearningAttempt, LearningQuestion, LearningSessionRecord } from "../memory/learner/types.js";

/**
 * E5.2-B3-P4-R2 (P01) — what the learner's session can accept right now.
 *
 * The distinction these cases pin: a valid teaching invitation ("this repair is
 * still real") is not the same answer as "a new question may be generated now".
 * Getting that wrong offers 「生成验证题」 on top of an unanswered question, which
 * the checkpoint would refuse anyway — the learner would just see a dead button.
 */

const MISCONCEPTION = "misc_assign";
const OTHER = "misc_other";

function question(overrides: Partial<LearningQuestion> = {}): LearningQuestion {
	return {
		question_id: "q_1",
		question_version: "1",
		concept_id: "concept_assign",
		concept_label: "Python 变量赋值",
		prompt: "题目",
		kind: "application",
		rubric_version: "r1",
		rubric: [],
		hints: [],
		reference_answer: "参考答案",
		...overrides,
	} as LearningQuestion;
}

function attempt(attemptId: string, stage: string): LearningAttempt {
	return {
		attempt_id: attemptId,
		question_id: "q_1",
		question_version: "1",
		answer: "作答",
		progress: { stage },
	} as unknown as LearningAttempt;
}

function record(overrides: Partial<LearningSessionRecord>): LearningSessionRecord {
	return {
		schema_version: 1,
		checkpoint: {
			schema_version: 1,
			session_id: "sess_1",
			revision: 3,
			status: "active",
			step: "conversation",
			exposure_sequence: 0,
			updated_at: "2026-12-24T00:00:00.000Z",
		},
		questions: [],
		exposures: [],
		attempts: [],
		...overrides,
	} as LearningSessionRecord;
}

describe("describeRepairContinuation", () => {
	it("B01 a fresh conversation may generate the next verification question", () => {
		expect(describeRepairContinuation(record({}), MISCONCEPTION)).toEqual({ action: "generate" });
	});

	it("B01 the feedback step may generate again once the previous attempt completed", () => {
		const value = record({
			checkpoint: {
				schema_version: 1, session_id: "sess_1", revision: 5, status: "active",
				step: "feedback", exposure_sequence: 0, updated_at: "2026-12-24T00:00:00.000Z",
				question: { question_id: "q_1", question_version: "1" },
				last_completed_attempt_id: "att_1",
			},
			questions: [question()],
			attempts: [attempt("att_1", "completed")],
		});
		expect(describeRepairContinuation(value, MISCONCEPTION)).toEqual({ action: "generate" });
	});

	it("B02 an unanswered question about this misconception is resumed, not regenerated", () => {
		const value = record({
			checkpoint: {
				schema_version: 1, session_id: "sess_1", revision: 3, status: "active",
				step: "awaiting_answer", exposure_sequence: 0, updated_at: "2026-12-24T00:00:00.000Z",
				question: { question_id: "q_1", question_version: "1" },
			},
			questions: [question({
				repair_target: {
					target_version: 1, misconception_id: MISCONCEPTION, concept_id: "concept_assign",
					course_id: "course_py", description: "认为赋值会创建副本", profile_version: 4,
					confirmed_at: "2026-12-24T00:00:00.000Z", source: "learner_selected",
				},
			})],
		});
		expect(describeRepairContinuation(value, MISCONCEPTION)).toEqual({
			action: "resume_question",
			question_id: "q_1",
			question_version: "1",
		});
	});

	it("B03 a question about something else must be finished first, never overwritten", () => {
		const value = record({
			checkpoint: {
				schema_version: 1, session_id: "sess_1", revision: 3, status: "active",
				step: "awaiting_answer", exposure_sequence: 0, updated_at: "2026-12-24T00:00:00.000Z",
				question: { question_id: "q_1", question_version: "1" },
			},
			questions: [question({
				repair_target: {
					target_version: 1, misconception_id: OTHER, concept_id: "concept_assign",
					course_id: "course_py", description: "另一条误区", profile_version: 4,
					confirmed_at: "2026-12-24T00:00:00.000Z", source: "learner_selected",
				},
			})],
		});
		const span = describeRepairContinuation(value, MISCONCEPTION);
		expect(span.action).toBe("finish_other_question");
		expect(span.question_id).toBe("q_1");
	});

	it("B03 a review question never counts as resuming this repair loop", () => {
		const value = record({
			checkpoint: {
				schema_version: 1, session_id: "sess_1", revision: 3, status: "active",
				step: "awaiting_answer", exposure_sequence: 0, updated_at: "2026-12-24T00:00:00.000Z",
				question: { question_id: "q_1", question_version: "1" },
			},
			questions: [question({
				repair_target: {
					target_version: 1, misconception_id: MISCONCEPTION, concept_id: "concept_assign",
					course_id: "course_py", description: "认为赋值会创建副本", profile_version: 4,
					confirmed_at: "2026-12-24T00:00:00.000Z", source: "learner_selected", purpose: "review",
				},
			})],
		});
		expect(describeRepairContinuation(value, MISCONCEPTION).action).toBe("finish_other_question");
	});

	it("B04/B05 a saved but unfinished attempt is resumed at its own stage", () => {
		for (const stage of ["answer_saved", "evaluating", "evaluated", "evidence_recorded"]) {
			const value = record({
				checkpoint: {
					schema_version: 1, session_id: "sess_1", revision: 4, status: "active",
					step: "awaiting_answer", exposure_sequence: 0, updated_at: "2026-12-24T00:00:00.000Z",
					question: { question_id: "q_1", question_version: "1" },
					pending_attempt_id: "att_1",
				},
				questions: [question()],
				attempts: [attempt("att_1", stage)],
			});
			expect(describeRepairContinuation(value, MISCONCEPTION)).toEqual({
				action: "resume_attempt",
				attempt_stage: stage,
			});
		}
	});

	it("a pending attempt outranks an unanswered question, so nothing is regenerated", () => {
		const value = record({
			checkpoint: {
				schema_version: 1, session_id: "sess_1", revision: 4, status: "active",
				step: "awaiting_answer", exposure_sequence: 0, updated_at: "2026-12-24T00:00:00.000Z",
				question: { question_id: "q_1", question_version: "1" },
				pending_attempt_id: "att_1",
			},
			questions: [question()],
			attempts: [attempt("att_1", "evaluating")],
		});
		expect(describeRepairContinuation(value, MISCONCEPTION).action).toBe("resume_attempt");
	});

	it("a paused or completed conversation cannot take a question", () => {
		for (const status of ["paused", "completed"] as const) {
			const value = record({
				checkpoint: {
					schema_version: 1, session_id: "sess_1", revision: 2, status,
					step: "conversation", exposure_sequence: 0, updated_at: "2026-12-24T00:00:00.000Z",
				},
			});
			expect(describeRepairContinuation(value, MISCONCEPTION)).toEqual({ action: "session_paused" });
		}
	});

	it("the rank puts in-progress work ahead of new generation", () => {
		expect(REPAIR_CONTINUATION_RANK.resume_question).toBeLessThan(REPAIR_CONTINUATION_RANK.generate);
		expect(REPAIR_CONTINUATION_RANK.resume_attempt).toBeLessThan(REPAIR_CONTINUATION_RANK.generate);
		expect(REPAIR_CONTINUATION_RANK.generate).toBeLessThan(REPAIR_CONTINUATION_RANK.finish_other_question);
	});
});

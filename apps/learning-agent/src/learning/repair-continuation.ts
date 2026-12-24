import type { LearningSessionRecord } from "../memory/learner/types.js";

/**
 * E5.2-B3-P4-R2 (P01) — what the learner's own session can accept right now for
 * one misconception repair.
 *
 * "A valid teaching invitation exists" and "a new question may be generated
 * now" are different questions. The invitation lives on the conversation the
 * lesson ran in; whether that conversation can take another question is decided
 * by its checkpoint — the same state machine `canCommitNextQuestion` enforces
 * inside the record store. This module only *names* the situation so the
 * profile page can send the learner to the right step instead of offering a
 * button the server would refuse.
 *
 * Pure: no IO, no clock, no model. It never decides eligibility — the
 * continuation route re-checks the record, the course and the target first.
 */

export type RepairContinuationAction =
	/** The checkpoint is free: a new verification question may be generated. */
	| "generate"
	/** This very target already has a question waiting for an answer. */
	| "resume_question"
	/** An answer was saved but has not finished being recorded. */
	| "resume_attempt"
	/** Another question is open in the conversation: finish it first. */
	| "finish_other_question"
	/** The conversation is paused or completed. */
	| "session_paused";

/**
 * In-progress work outranks new work. Offering 「生成新的验证题」 while an
 * unanswered question sits in the conversation is exactly the duplicate the
 * checkpoint forbids.
 */
export const REPAIR_CONTINUATION_RANK: Record<RepairContinuationAction, number> = {
	resume_question: 0,
	resume_attempt: 1,
	generate: 2,
	finish_other_question: 3,
	session_paused: 4,
};

export interface RepairContinuationSpan {
	action: RepairContinuationAction;
	question_id?: string;
	question_version?: string;
	attempt_stage?: string;
}

export function describeRepairContinuation(
	record: Pick<LearningSessionRecord, "checkpoint" | "questions" | "attempts">,
	misconceptionId: string,
): RepairContinuationSpan {
	const checkpoint = record.checkpoint;
	if (checkpoint.status !== "active") return { action: "session_paused" };
	if (checkpoint.pending_attempt_id) {
		const pending = record.attempts.find((attempt) => attempt.attempt_id === checkpoint.pending_attempt_id);
		const stage = pending?.progress.stage;
		return { action: "resume_attempt", ...(stage ? { attempt_stage: stage } : {}) };
	}
	if (checkpoint.step !== "awaiting_answer") return { action: "generate" };

	const current = checkpoint.question;
	const asked = current
		? record.questions.find((question) => (
			question.question_id === current.question_id
			&& question.question_version === current.question_version
		))
		: undefined;
	const target = asked?.repair_target;
	// Only a *repair* question about this record counts as "the second half of
	// this loop". A review question asks whether a closed conclusion still
	// holds, so resuming it here would mix the two purposes.
	const isRepairOfThis = Boolean(target
		&& target.misconception_id === misconceptionId
		&& (target.purpose ?? "repair") === "repair");
	return {
		action: isRepairOfThis ? "resume_question" : "finish_other_question",
		...(asked ? { question_id: asked.question_id, question_version: asked.question_version } : {}),
	};
}

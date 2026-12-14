import type { TaskRecord } from "./tasks.js";

/**
 * E5.2-B2-B3-Pilot — what a resumed run still has to *pay for*.
 *
 * R2 counted "tasks without a committed result" as remaining calls, which is
 * wrong in both directions: a task whose request was already issued has
 * consumed budget and must not be requested again, while a task whose raw
 * reply is on disk can be finished offline for free. The budget gate therefore
 * needs the breakdown, not a single number:
 *
 *   pending_external_calls    no request yet; will call the provider
 *   pending_offline_recovery  reply saved; parse it, no provider call
 *   unknown_outcome_tasks     request may have reached the provider; charged, frozen
 *   terminal_failed_tasks     first attempt failed; not retried
 *   skipped_due_to_plan_failure  E2 tasks whose plan failed; not called, still in the denominator
 *   completed                 result committed
 *
 * Only `pending_external_calls` may be compared with the remaining budget.
 */

export type Disposition =
	| "completed"
	| "pending_external"
	| "pending_offline_recovery"
	| "unknown_outcome"
	| "terminal_failed"
	| "skipped_plan_failure";

export interface TaskDisposition {
	task_id: string;
	kind: "plan_generation" | "scoring";
	question_id: string | null;
	case_id: string | null;
	arm: string | null;
	disposition: Disposition;
}

export interface TaskAccounting {
	/** Unique calls in the ledger, counted by the caller. */
	issued_calls: number;
	remaining_budget: number;
	pending_external_calls: number;
	pending_offline_recovery: number;
	unknown_outcome_tasks: number;
	terminal_failed_tasks: number;
	skipped_due_to_plan_failure: number;
	completed_tasks: number;
	tasks: TaskDisposition[];
}

export interface AccountingInput {
	samples: ReadonlyArray<{ case_id: string; question_id: string }>;
	/** A question is planned when it has a frozen plan record (valid or not). */
	plannedQuestions: ReadonlySet<string>;
	/** A question's plan is usable only when this map holds a plan object. */
	usablePlans: ReadonlyMap<string, unknown>;
	tasks: readonly TaskRecord[];
}

function dispositionOf(task: TaskRecord | undefined): Disposition {
	if (!task) return "pending_external";
	switch (task.state) {
		case "result_committed": return "completed";
		case "raw_response_saved": return "pending_offline_recovery";
		case "reserved":
		case "request_issued":
		case "outcome_unknown": return "unknown_outcome";
		case "failed": return "terminal_failed";
		// A refused reservation never reached the provider and was never charged,
		// so the task is still owed a call — the same as one never attempted.
		case "not_issued":
		case "not_started":
		default: return "pending_external";
	}
}

/**
 * Classify every logical task of the run. The output is deterministic and
 * depends only on the task records and the plans found on disk, so a resumed
 * run and a fresh process agree.
 */
export function accountTasks(input: AccountingInput): TaskAccounting {
	const byId = new Map(input.tasks.map((task) => [task.task_id, task]));
	const dispositions: TaskDisposition[] = [];
	const seen = new Set<string>();

	const push = (task_id: string, kind: "plan_generation" | "scoring", question_id: string | null, case_id: string | null, arm: string | null, disposition: Disposition) => {
		seen.add(task_id);
		dispositions.push({ task_id, kind, question_id, case_id, arm, disposition });
	};

	const questions = [...new Set(input.samples.map((sample) => sample.question_id))];
	for (const questionId of questions) {
		const taskId = `plan:${questionId}`;
		const task = byId.get(taskId);
		// A frozen plan record without a task record is still a committed plan
		// (R1/R2 directories): it is not going to be requested again.
		const disposition = task ? dispositionOf(task) : input.plannedQuestions.has(questionId) ? "completed" : "pending_external";
		push(taskId, "plan_generation", questionId, null, null, disposition);
	}

	for (const sample of input.samples) {
		const planUsable = input.usablePlans.has(sample.question_id);
		const planSettled = input.plannedQuestions.has(sample.question_id);
		for (const arm of ["E0", "E1", "E2"] as const) {
			const taskId = `score:${sample.case_id}:${arm}:0`;
			const task = byId.get(taskId);
			if (arm === "E2" && !planUsable && planSettled) {
				// The plan exists and is unusable: this scoring task can never run.
				push(taskId, "scoring", sample.question_id, sample.case_id, arm, "skipped_plan_failure");
				continue;
			}
			push(taskId, "scoring", sample.question_id, sample.case_id, arm, dispositionOf(task));
		}
	}

	// Task records the run does not own (a different dataset) are reported, not
	// silently ignored: they may be leftover evidence.
	for (const task of input.tasks) {
		if (seen.has(task.task_id)) continue;
		dispositions.push({
			task_id: task.task_id,
			kind: task.kind,
			question_id: task.question_id,
			case_id: task.case_id,
			arm: task.arm,
			disposition: dispositionOf(task),
		});
	}

	const count = (value: Disposition) => dispositions.filter((item) => item.disposition === value).length;
	return {
		issued_calls: 0,
		remaining_budget: 0,
		pending_external_calls: count("pending_external"),
		pending_offline_recovery: count("pending_offline_recovery"),
		unknown_outcome_tasks: count("unknown_outcome"),
		terminal_failed_tasks: count("terminal_failed"),
		skipped_due_to_plan_failure: count("skipped_plan_failure"),
		completed_tasks: count("completed"),
		tasks: dispositions,
	};
}

/** Attach ledger numbers once they are known. */
export function withBudget(accounting: TaskAccounting, issuedCalls: number, approvedMaxCalls: number): TaskAccounting {
	return {
		...accounting,
		issued_calls: issuedCalls,
		remaining_budget: Math.max(0, approvedMaxCalls - issuedCalls),
	};
}

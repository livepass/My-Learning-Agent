import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { frozenPlanHash, verifyPlanRecord, type FrozenPlanRecord, type PlanStore } from "./plan-freeze.js";
import { EvidenceIntegrityError, rawTextHash, responseHash, type ProviderResponseRecord } from "./response.js";
import { sha256 } from "./hash.js";
import type { TaskRecord, TaskStore } from "./tasks.js";

/**
 * E5.2-B2-B3-Pilot — evidence integrity (§4.3).
 *
 * R2 recorded hashes (task prompt hash, raw response hash, plan hash, result
 * hash) but recovery never re-read them, so a tampered or replaced file was
 * accepted as the original. This module is the verification pass: before a
 * resumed run may issue a single new request, every committed artifact must
 * still hash to what its task record says.
 *
 * A failure here stops the run. Nothing is regenerated, nothing is deleted:
 * the operator has to look at what changed.
 */

export interface IntegrityProblem {
	task_id: string;
	kind: "raw" | "response" | "result" | "plan" | "orphan_result";
	message: string;
}

export interface IntegrityOptions {
	runDir: string;
	tasks: TaskStore;
	plans: PlanStore;
	taskRecords: readonly TaskRecord[];
	/** A live run must never adopt a result file that has no task and ledger evidence. */
	requireEvidenceForOrphans: boolean;
	/** Result files that exist on disk, as `caseId.arm` keys. */
	existingResultKeys?: ReadonlySet<string>;
}

async function fileSha256(path: string): Promise<string | undefined> {
	try {
		const buffer = await readFile(path);
		return sha256(buffer.toString("utf-8"));
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw err;
	}
}

/** Verify one saved response against its task record. */
export function checkResponse(task: TaskRecord, record: ProviderResponseRecord): IntegrityProblem[] {
	const problems: IntegrityProblem[] = [];
	if (record.call_id !== (task.call_id ?? record.call_id)) {
		problems.push({ task_id: task.task_id, kind: "response", message: `response names call ${record.call_id}, task names ${task.call_id ?? "none"}` });
	}
	if (task.raw_response_sha256 && rawTextHash(record) !== task.raw_response_sha256) {
		problems.push({ task_id: task.task_id, kind: "response", message: "saved response text does not match the task's raw_response_sha256" });
	}
	// P1 (§13): the text hash alone misses a changed status, token count, model
	// identity or finish reason. The task pins the whole record's hash; a record
	// that no longer hashes to it was edited after it was saved.
	if (task.response_sha256 && responseHash(record) !== task.response_sha256) {
		problems.push({ task_id: task.task_id, kind: "response", message: "complete response record does not match the task's response_sha256" });
	}
	// §13 also requires the logical identity to agree: a response saved under one
	// task must not name another.
	if (record.logical_task_id !== task.task_id) {
		problems.push({ task_id: task.task_id, kind: "response", message: `response names logical task ${record.logical_task_id}` });
	}
	return problems;
}

/**
 * Verify every task that claims durable evidence. Missing files, changed
 * hashes and identity mismatches are all reported; the caller refuses the run.
 */
export async function verifyEvidence(options: IntegrityOptions): Promise<IntegrityProblem[]> {
	const problems: IntegrityProblem[] = [];
	for (const task of options.taskRecords) {
		if (task.state !== "raw_response_saved" && task.state !== "result_committed") continue;

		// --- raw reply text ------------------------------------------------------
		if (task.raw_response_sha256) {
			const hash = await fileSha256(options.tasks.rawPathFor(task.task_id));
			if (hash === undefined) {
				problems.push({ task_id: task.task_id, kind: "raw", message: "raw reply file is missing" });
			} else if (hash !== task.raw_response_sha256) {
				problems.push({ task_id: task.task_id, kind: "raw", message: "raw reply was modified after it was saved" });
			}
		}

		// --- complete response record -------------------------------------------
		const response = await options.tasks.readResponse(task.task_id);
		if (response) {
			problems.push(...checkResponse(task, response));
		} else if (options.requireEvidenceForOrphans) {
			problems.push({ task_id: task.task_id, kind: "response", message: "no complete response record for a saved reply" });
		}

		// --- committed result ----------------------------------------------------
		if (task.state === "result_committed" && task.result_sha256) {
			if (task.kind === "plan_generation") {
				const plan = await options.plans.load(task.question_id ?? "");
				if (!plan) {
					problems.push({ task_id: task.task_id, kind: "plan", message: "frozen plan record is missing" });
				} else {
					// A sealed record carries its own hash; any edit to any field —
					// including `reason` or the stored prompt — changes it.
					const sealed = verifyPlanRecord(plan);
					if (sealed === false) {
						problems.push({ task_id: task.task_id, kind: "plan", message: "frozen plan record was modified after it was written" });
					}
					const hash = plan.frozen_plan_sha256 ?? sha256(JSON.stringify(plan));
					if (sealed === undefined && hash !== task.result_sha256) {
						problems.push({ task_id: task.task_id, kind: "plan", message: "frozen plan was modified after it was committed" });
					}
					// A valid plan must still hash to its own recorded plan hash.
					if (plan.status === "valid" && plan.frozen_plan) {
						const recomputed = frozenPlanHash(plan.frozen_plan);
						if (plan.frozen_plan_sha256 !== recomputed) {
							problems.push({ task_id: task.task_id, kind: "plan", message: "frozen_plan does not match frozen_plan_sha256" });
						}
					}
				}
			} else if (task.case_id && task.arm) {
				const path = join(options.runDir, "results", `${sanitize(task.case_id)}.${task.arm}.r${task.repeat_index}.json`);
				let value: unknown;
				try {
					value = JSON.parse(await readFile(path, "utf-8"));
				} catch (err) {
					if ((err as NodeJS.ErrnoException).code === "ENOENT") {
						problems.push({ task_id: task.task_id, kind: "result", message: "committed result file is missing" });
						continue;
					}
					problems.push({ task_id: task.task_id, kind: "result", message: "committed result file is unreadable" });
					continue;
				}
				if (sha256(JSON.stringify(value)) !== task.result_sha256) {
					problems.push({ task_id: task.task_id, kind: "result", message: "result file was modified after it was committed" });
				}
			}
		}
	}

	// --- orphan result files ----------------------------------------------------
	if (options.requireEvidenceForOrphans && options.existingResultKeys) {
		const owned = new Set(options.taskRecords
			.filter((task) => task.kind === "scoring" && task.case_id && task.arm)
			.map((task) => `${task.case_id}:${task.arm}`));
		for (const key of options.existingResultKeys) {
			if (!owned.has(key)) {
				problems.push({ task_id: key, kind: "orphan_result", message: "result file has no task evidence" });
			}
		}
	}
	return problems;
}

export function assertIntegrity(problems: readonly IntegrityProblem[]): void {
	if (problems.length === 0) return;
	const detail = problems.map((item) => `${item.task_id}: ${item.message}`);
	throw new EvidenceIntegrityError(`evidence integrity check failed: ${detail.join(" | ")}`, { problems });
}

/** The response record's own hash, exposed for the run record. */
export function responseRecordHash(record: ProviderResponseRecord): string {
	return responseHash(record);
}

function sanitize(id: string): string {
	return id.replace(/[^A-Za-z0-9_.-]/gu, "_");
}

export type { FrozenPlanRecord };

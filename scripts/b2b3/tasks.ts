import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { sha256 } from "./hash.js";
import { replyFromRecord, responseHash, type ProviderResponseRecord } from "./response.js";

/**
 * E5.2-B2-B3-R2 — one durable record per *logical* task.
 *
 * A logical task is the unit the experiment must not repeat: one plan per
 * question, one scoring per (case, arm, repeat). Its id is derived from those
 * facts, never from a call id — a retry gets a new call id but cannot pretend
 * the task never ran.
 *
 * The states are ordered. The important ones for recovery:
 *
 *   not_issued         the reservation was refused before a ledger row existed;
 *                      no request reached the provider, nothing was charged
 *   request_issued     the request may have reached the provider; a crash here
 *                      is charged and must not be retried silently
 *   raw_response_saved the provider answered; parsing can be redone offline
 *   result_committed   the formal result exists and is hash-pinned
 */

export type TaskState =
	| "not_started"
	| "reserved"
	/**
	 * P3-R1 follow-up: the task was registered but its reservation was refused
	 * (call or token ceiling) *before* a ledger row existed, so no request ever
	 * reached the provider. It is resumable and never charged. It is deliberately
	 * distinct from `outcome_unknown`, which means a request may have been sent.
	 */
	| "not_issued"
	| "request_issued"
	| "raw_response_saved"
	| "result_committed"
	| "failed"
	| "outcome_unknown";

export type TaskKind = "plan_generation" | "scoring";

export interface TaskRecord {
	task_id: string;
	kind: TaskKind;
	question_id: string | null;
	case_id: string | null;
	arm: string | null;
	repeat_index: number;
	state: TaskState;
	call_id: string | null;
	prompt_sha256: string | null;
	raw_response_sha256: string | null;
	/**
	 * P1 (§13): hash of the complete `ProviderResponseRecord`. The text hash
	 * alone cannot see a changed status, token count or model identity, so the
	 * record is pinned separately. `null` on records written before P1.
	 */
	response_sha256?: string | null;
	result_sha256: string | null;
	updated_at: string;
	history: Array<{ state: TaskState; at: string; note?: string }>;
}

export function planTaskId(questionId: string): string {
	return `plan:${questionId}`;
}

export function scoreTaskId(caseId: string, arm: string, repeatIndex = 0): string {
	return `score:${caseId}:${arm}:${repeatIndex}`;
}

const FORWARD: Record<TaskState, TaskState[]> = {
	not_started: ["reserved", "not_issued", "failed"],
	// A refused reservation leaves the task unissued; a resume may reserve again.
	reserved: ["request_issued", "not_issued", "failed", "outcome_unknown"],
	not_issued: ["reserved"],
	request_issued: ["raw_response_saved", "failed", "outcome_unknown"],
	raw_response_saved: ["result_committed", "failed", "outcome_unknown"],
	result_committed: [],
	failed: [],
	outcome_unknown: [],
};

export class TaskTransitionError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "TaskTransitionError";
	}
}

/**
 * The task store for one run directory. Writes are atomic (write to a sibling
 * temp file, then rename), so a crash leaves either the old record or the new
 * one, never a truncated JSON file.
 */
export class TaskStore {
	constructor(private readonly dir: string) {}

	private get tasksDir(): string {
		return join(this.dir, "tasks");
	}

	private get rawDir(): string {
		return join(this.dir, "raw");
	}

	pathFor(taskId: string): string {
		return join(this.tasksDir, `${sanitize(taskId)}.json`);
	}

	rawPathFor(taskId: string): string {
		return join(this.rawDir, `${sanitize(taskId)}.txt`);
	}

	async load(taskId: string): Promise<TaskRecord | undefined> {
		try {
			return JSON.parse(await readFile(this.pathFor(taskId), "utf-8")) as TaskRecord;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
			throw err;
		}
	}

	async all(): Promise<TaskRecord[]> {
		await mkdir(this.tasksDir, { recursive: true });
		const files = (await readdir(this.tasksDir)).filter((name) => name.endsWith(".json"));
		const records: TaskRecord[] = [];
		for (const file of files) records.push(JSON.parse(await readFile(join(this.tasksDir, file), "utf-8")) as TaskRecord);
		return records;
	}

	/** Create or advance a task. Only forward transitions are allowed. */
	async transition(
		taskId: string,
		next: TaskState,
		patch: Partial<Omit<TaskRecord, "task_id" | "state" | "history" | "updated_at">> = {},
		note?: string,
	): Promise<TaskRecord> {
		await mkdir(this.tasksDir, { recursive: true });
		const existing = await this.load(taskId);
		const now = new Date().toISOString();
		if (!existing) {
			if (next === "not_started") throw new TaskTransitionError("a task is created at a later state");
			const record: TaskRecord = {
				task_id: taskId,
				kind: (patch.kind ?? (taskId.startsWith("plan:") ? "plan_generation" : "scoring")) as TaskKind,
				question_id: patch.question_id ?? null,
				case_id: patch.case_id ?? null,
				arm: patch.arm ?? null,
				repeat_index: patch.repeat_index ?? 0,
				state: next,
				call_id: patch.call_id ?? null,
				prompt_sha256: patch.prompt_sha256 ?? null,
				raw_response_sha256: patch.raw_response_sha256 ?? null,
				response_sha256: patch.response_sha256 ?? null,
				result_sha256: patch.result_sha256 ?? null,
				updated_at: now,
				history: [{ state: next, at: now, ...(note ? { note } : {}) }],
			};
			await this.write(record);
			return record;
		}
		if (existing.state === next) {
			const merged = { ...existing, ...patch, updated_at: now };
			await this.write(merged);
			return merged;
		}
		if (!FORWARD[existing.state].includes(next)) {
			throw new TaskTransitionError(`task ${taskId} cannot move from ${existing.state} to ${next}`);
		}
		const record: TaskRecord = {
			...existing,
			...patch,
			state: next,
			updated_at: now,
			history: [...existing.history, { state: next, at: now, ...(note ? { note } : {}) }],
		};
		await this.write(record);
		return record;
	}

	/** Save the raw provider reply before it is parsed. */
	async saveRaw(taskId: string, text: string): Promise<string> {
		await mkdir(this.rawDir, { recursive: true });
		const hash = sha256(text);
		await atomicWrite(this.rawPathFor(taskId), text);
		return hash;
	}

	async readRaw(taskId: string): Promise<string | undefined> {
		try {
			return await readFile(this.rawPathFor(taskId), "utf-8");
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
			throw err;
		}
	}

	/** Where the complete response record for one task lives. */
	responsePathFor(taskId: string): string {
		return join(this.rawDir, `${sanitize(taskId)}.response.json`);
	}

	/**
	 * Persist the complete provider response. Written once; an existing record is
	 * never replaced, so a resume cannot rewrite what the provider said.
	 *
	 * The record's own hash is returned so the task can pin it (§13): the raw
	 * text hash cannot see a changed status, token count or model identity.
	 */
	async saveResponse(taskId: string, record: ProviderResponseRecord): Promise<{ hash: string; written: boolean }> {
		await mkdir(this.rawDir, { recursive: true });
		const path = this.responsePathFor(taskId);
		const hash = responseHash(record);
		try {
			await readFile(path);
			return { hash, written: false };
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
		}
		await atomicWrite(path, JSON.stringify(record, null, 2) + "\n");
		return { hash, written: true };
	}

	/**
	 * The response hash on disk right now, computed over the parsed record. Used
	 * by the integrity pass: the file is pretty-printed, so it must be parsed
	 * before hashing, exactly as `saveResponse` hashed the in-memory value.
	 */
	async responseHashOnDisk(taskId: string): Promise<string | undefined> {
		const record = await this.readResponse(taskId);
		return record === undefined ? undefined : responseHash(record);
	}

	async readResponse(taskId: string): Promise<ProviderResponseRecord | undefined> {
		try {
			return JSON.parse(await readFile(this.responsePathFor(taskId), "utf-8")) as ProviderResponseRecord;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
			throw err;
		}
	}

	/**
	 * The reply a saved task should be re-parsed from, with its original
	 * classification. R2 rebuilt every saved reply as `ok`, which turned a
	 * timeout into a success; a record is used as recorded.
	 */
	async recoveredReply(taskId: string): Promise<{ reply: ReturnType<typeof replyFromRecord>; record: ProviderResponseRecord } | undefined> {
		const record = await this.readResponse(taskId);
		if (!record) return undefined;
		return { reply: replyFromRecord(record), record };
	}

	private async write(record: TaskRecord): Promise<void> {
		await atomicWrite(this.pathFor(record.task_id), JSON.stringify(record, null, 2) + "\n");
	}
}

/**
 * Write `value` to `path` via a temp sibling and a rename. A reader never sees
 * a half-written file; a crash leaves the temp file, which the next write
 * overwrites by name.
 */
export async function atomicWrite(path: string, value: string): Promise<void> {
	await mkdir(join(path, ".."), { recursive: true });
	const temp = `${path}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
	await writeFile(temp, value, "utf-8");
	await rename(temp, path);
}

function sanitize(id: string): string {
	// `:` is legal in a path on POSIX but not on Windows, where it names an
	// alternate data stream and `rename` fails with EINVAL.
	return id.replace(/[^A-Za-z0-9_.-]/gu, "_");
}

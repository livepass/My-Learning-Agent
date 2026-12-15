import { mkdir, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

import { atomicWrite } from "./tasks.js";

/**
 * E5.2-B2-B3-R2 — resume state and original-result protection.
 *
 * A run is a directory. Its `run.json` records what the run is bound to; its
 * `results/` holds one file per case and arm. A second start against the same
 * directory either resumes (same binding, existing results kept) or refuses
 * (different binding, or the directory already holds formal results from
 * another run).
 *
 * R2 split the binding in two so the *binding check* can run before any plan
 * is generated (§4.6): the run identity is written when the directory is
 * opened, and the frozen plan hashes are attached afterwards, once the plans
 * exist. A resumed run compares them against the plans it found on disk.
 */

export interface RunBinding {
	run_id: string;
	stage: string;
	provider: string;
	source_commit: string;
	source_tree: string;
	source_manifest_sha256: string;
	dataset_sha256: string;
	config_sha256: string;
	authorization_id: string | null;
	created_at: string;
}

export interface RunState {
	binding: RunBinding;
	/** `case_id\u0000arm\u0000repeat` values that already produced a formal result. */
	completed: string[];
	/** `question_id -> frozen plan hash`; filled after plan generation. */
	plans: Record<string, string>;
}

export class RunDirectoryError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "RunDirectoryError";
	}
}

export function completionKey(caseId: string, arm: string, repeatIndex = 0): string {
	return `${caseId}\u0000${arm}\u0000${repeatIndex}`;
}

export class RunStateStore {
	constructor(private readonly dir: string) {}

	private get statePath(): string {
		return join(this.dir, "run.json");
	}

	get resultsDir(): string {
		return join(this.dir, "results");
	}

	resultPath(caseId: string, arm: string, repeatIndex = 0): string {
		return join(this.resultsDir, `${sanitize(caseId)}.${arm}.r${repeatIndex}.json`);
	}

	async load(): Promise<RunState | undefined> {
		try {
			return JSON.parse(await readFile(this.statePath, "utf-8")) as RunState;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
			throw err;
		}
	}

	/**
	 * Open (or create) a run directory. This happens *before* any plan is
	 * generated, so a changed dataset/config/source is refused before the first
	 * provider call rather than after a new plan was written.
	 */
	async open(binding: RunBinding): Promise<RunState> {
		await mkdir(this.resultsDir, { recursive: true });
		const existing = await this.load();
		if (!existing) {
			const state: RunState = { binding, completed: [], plans: {} };
			await atomicWrite(this.statePath, JSON.stringify(state, null, 2) + "\n");
			return state;
		}
		// R1 files stored plan hashes inside the binding; accept them as the
		// initial `plans` map so an old directory still resumes correctly.
		const legacyPlans = (existing.binding as unknown as { plan_hashes?: Record<string, string> }).plan_hashes;
		const normalized: RunState = {
			binding: existing.binding,
			completed: existing.completed,
			plans: existing.plans ?? legacyPlans ?? {},
		};
		const differences = compareBindings(normalized.binding, binding);
		if (differences.length > 0) {
			throw new RunDirectoryError(`run directory is bound to a different run (${differences.join(", ")})`);
		}
		return normalized;
	}

	/** Record that one case/arm/repeat has a durable result. Idempotent. */
	async markCompleted(caseId: string, arm: string, repeatIndex = 0): Promise<void> {
		const state = await this.load();
		if (!state) throw new RunDirectoryError("run state missing");
		const key = completionKey(caseId, arm, repeatIndex);
		if (state.completed.includes(key)) return;
		state.completed.push(key);
		await atomicWrite(this.statePath, JSON.stringify(state, null, 2) + "\n");
	}

	isCompleted(state: RunState, caseId: string, arm: string, repeatIndex = 0): boolean {
		return state.completed.includes(completionKey(caseId, arm, repeatIndex));
	}

	/** Attach the frozen plan hashes. An existing different hash is a hard error. */
	async bindPlans(hashes: Record<string, string>): Promise<void> {
		const state = await this.load();
		if (!state) throw new RunDirectoryError("run state missing");
		const conflicts = Object.entries(hashes).filter(([questionId, hash]) => (
			state.plans[questionId] !== undefined && state.plans[questionId] !== hash
		));
		if (conflicts.length > 0) {
			throw new RunDirectoryError(`frozen plan changed for ${conflicts.map(([id]) => id).join(", ")}`);
		}
		state.plans = { ...state.plans, ...hashes };
		await atomicWrite(this.statePath, JSON.stringify(state, null, 2) + "\n");
	}

	/**
	 * Persist the scoring-phase budget check, so a refusal is evidence rather
	 * than a line in a terminal. The latest check wins: a resumed run recomputes
	 * it against the plans it finds, and the file must describe that run.
	 */
	async saveScoringBudget(check: unknown): Promise<void> {
		await atomicWrite(join(this.dir, "scoring-budget.json"), JSON.stringify(check, null, 2) + "\n");
	}

	/** Write a result file once; an existing file is never overwritten. */
	async writeResult(caseId: string, arm: string, repeatIndex: number, value: unknown): Promise<boolean> {
		await mkdir(this.resultsDir, { recursive: true });
		const path = this.resultPath(caseId, arm, repeatIndex);
		try {
			await readFile(path);
			return false;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
		}
		await atomicWrite(path, JSON.stringify(value, null, 2) + "\n");
		return true;
	}

	async readResult(caseId: string, arm: string, repeatIndex = 0): Promise<unknown | undefined> {
		try {
			return JSON.parse(await readFile(this.resultPath(caseId, arm, repeatIndex), "utf-8")) as unknown;
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
			throw err;
		}
	}

	/** Every result file on disk, parsed from its name (`<case>.<arm>.r<n>.json`). */
	async listResults(): Promise<Array<{ caseId: string; arm: string; repeatIndex: number }>> {
		let names: string[];
		try {
			names = await readdir(this.resultsDir);
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
			throw err;
		}
		const out: Array<{ caseId: string; arm: string; repeatIndex: number }> = [];
		for (const name of names) {
			const match = /^(.*)\.(E[012])\.r(\d+)\.json$/u.exec(name);
			if (!match) continue;
			out.push({ caseId: match[1]!, arm: match[2]!, repeatIndex: Number(match[3]) });
		}
		return out;
	}
}

export function compareBindings(a: RunBinding, b: RunBinding): string[] {
	const fields: Array<keyof RunBinding> = [
		"run_id", "stage", "provider", "source_commit", "source_tree", "source_manifest_sha256",
		"dataset_sha256", "config_sha256", "authorization_id",
	];
	return fields.filter((field) => a[field] !== b[field]);
}

function sanitize(id: string): string {
	return id.replace(/[^A-Za-z0-9_.-]/gu, "_");
}

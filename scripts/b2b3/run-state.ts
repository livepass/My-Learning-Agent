import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * E5.2-B2-B3-R1 — resume state and original-result protection.
 *
 * A run is a directory. Its `run.json` records what the run is bound to; its
 * `results/` holds one file per case and arm. A second start against the same
 * directory either resumes (same binding, existing results kept) or refuses
 * (different binding, or the directory already holds formal results from
 * another run).
 */

export interface RunBinding {
	run_id: string;
	stage: string;
	provider: string;
	source_commit: string;
	source_tree: string;
	dataset_sha256: string;
	config_sha256: string;
	/** `question_id -> frozen plan hash`; a changed plan invalidates the run. */
	plan_hashes: Record<string, string>;
	created_at: string;
}

export interface RunState {
	binding: RunBinding;
	/** `case_id\u0000arm\u0000repeat` values that already produced a formal result. */
	completed: string[];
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
	 * Open (or create) a run directory.
	 *
	 * - No state yet: create it.
	 * - Existing state with the same binding: resume.
	 * - Existing state with a different binding: refuse — the caller must choose
	 *   a new run id, never overwrite another run's results.
	 */
	async open(binding: RunBinding): Promise<RunState> {
		await mkdir(this.resultsDir, { recursive: true });
		const existing = await this.load();
		if (!existing) {
			const state: RunState = { binding, completed: [] };
			await writeFile(this.statePath, JSON.stringify(state, null, 2) + "\n", "utf-8");
			return state;
		}
		const differences = compareBindings(existing.binding, binding);
		if (differences.length > 0) {
			throw new RunDirectoryError(`run directory is bound to a different run (${differences.join(", ")})`);
		}
		return existing;
	}

	/** Record that one case/arm/repeat has a durable result. Idempotent. */
	async markCompleted(caseId: string, arm: string, repeatIndex = 0): Promise<void> {
		const state = await this.load();
		if (!state) throw new RunDirectoryError("run state missing");
		const key = completionKey(caseId, arm, repeatIndex);
		if (state.completed.includes(key)) return;
		state.completed.push(key);
		await writeFile(this.statePath, JSON.stringify(state, null, 2) + "\n", "utf-8");
	}

	isCompleted(state: RunState, caseId: string, arm: string, repeatIndex = 0): boolean {
		return state.completed.includes(completionKey(caseId, arm, repeatIndex));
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
		await writeFile(path, JSON.stringify(value, null, 2) + "\n", "utf-8");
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
}

export function compareBindings(a: RunBinding, b: RunBinding): string[] {
	const fields: Array<keyof RunBinding> = [
		"run_id", "stage", "provider", "source_commit", "source_tree", "dataset_sha256", "config_sha256",
	];
	const differences = fields.filter((field) => a[field] !== b[field]);
	if (canonicalPlanHashes(a.plan_hashes) !== canonicalPlanHashes(b.plan_hashes)) differences.push("plan_hashes");
	return differences;
}

function canonicalPlanHashes(hashes: Record<string, string>): string {
	return Object.entries(hashes)
		.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
		.map(([key, value]) => `${key}=${value}`)
		.join(";");
}

function sanitize(id: string): string {
	return id.replace(/[^A-Za-z0-9_.-]/gu, "_");
}

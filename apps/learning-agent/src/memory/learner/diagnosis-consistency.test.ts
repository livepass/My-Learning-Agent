import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 60_000 });

/**
 * E5.2-B3-P3 — state consistency through the real store and a real restart.
 *
 * The rules themselves are pinned in `shared/misconception-fold.test.ts`. This
 * file proves the *wiring*: an incremental projection, a batched one, a full
 * rebuild and a second process booting on the same directory must all reach the
 * same observable state, and the three defects (P01/P02/P03) must be gone from
 * what is actually persisted.
 *
 * Every case drives the production write path in a separate process
 * (`__fixtures__/p3-diagnosis-worker.ts`), so "restart" is a real second
 * process taking writer ownership — never a reset of an in-memory object.
 */

const WORKER = fileURLToPath(new URL("./__fixtures__/p3-diagnosis-worker.ts", import.meta.url));

type Policy = "off" | "repairing" | "suggest" | "reactivate";

interface DiagnosisState {
	rule_version: number;
	applied_seq: number;
	cycle_items: string[];
	cycle_started_by_seq: number | null;
	proposed_resolved?: true;
	integrity_error_seq?: number;
}

interface WorkerState {
	status: string | null;
	diagnosis_state: DiagnosisState | null;
	manual_status: { at_seq: number; edit: number } | null;
	evidence_count: number;
	applied_seq: number | null;
	rule_version: number | null;
}

const dirs: string[] = [];

async function makeDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "inno-p3-consistent-"));
	dirs.push(dir);
	return dir;
}

afterEach(async () => {
	for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

function runWorker(args: string[]): Promise<{ code: number | null; stdout: string; stderr: string }> {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, ["--import", "tsx", WORKER, ...args], {
			cwd: process.cwd(),
			env: process.env,
			stdio: ["ignore", "pipe", "pipe"],
		});
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk) => { stdout += String(chunk); });
		child.stderr.on("data", (chunk) => { stderr += String(chunk); });
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
			reject(new Error(`worker timed out: ${args.join(" ")}`));
		}, 120_000);
		child.on("error", (err) => {
			clearTimeout(timer);
			reject(err);
		});
		child.on("exit", (code) => {
			clearTimeout(timer);
			resolve({ code, stdout, stderr });
		});
	});
}

/** Apply steps through the production path and return the persisted state. */
async function apply(
	dir: string,
	policy: Policy,
	steps: unknown[],
	mode: "run" | "batch" = "run",
): Promise<WorkerState> {
	const result = await runWorker([mode, dir, policy, JSON.stringify(steps)]);
	expect(result.code, result.stderr).toBe(0);
	return JSON.parse(result.stdout) as WorkerState;
}

/** A second process that only boots: a real restart on the same directory. */
async function read(dir: string, policy: Policy | "as-is"): Promise<WorkerState> {
	const result = await runWorker(["read", dir, policy]);
	expect(result.code, result.stderr).toBe(0);
	return JSON.parse(result.stdout) as WorkerState;
}

type Hint = 0 | 1 | 2 | 3;

const positive = (key: string, item: string | null, hint: Hint = 0) => ({
	kind: "evidence", key, verdict: "correct_understanding", item, hint,
});
const negative = (key: string, item: string | null = null) => ({
	kind: "evidence", key, verdict: "misconception_present", item, hint: 0 as Hint,
});
const manual = (status: string) => ({ kind: "manual", status });
const rebuild = { kind: "rebuild" };

describe("P01 through the store", () => {
	it("an unknown fingerprint never becomes a second distinct item, in either order", async () => {
		for (const policy of ["repairing", "suggest", "reactivate"] as Policy[]) {
			const forward = await apply(await makeDir(), policy, [
				positive("u1", null),
				positive("k1", "stem:known"),
			]);
			const reverse = await apply(await makeDir(), policy, [
				positive("k1", "stem:known"),
				positive("u1", null),
			]);

			// One qualified positive still enters `repairing`, but neither order
			// may claim two distinct items or propose a closure.
			expect(forward.status, policy).toBe("repairing");
			expect(reverse.status, policy).toBe("repairing");
			expect(forward.diagnosis_state?.cycle_items, policy).toEqual(["stem:known"]);
			expect(reverse.diagnosis_state?.cycle_items, policy).toEqual(["stem:known"]);
			expect(forward.diagnosis_state?.proposed_resolved, policy).toBeUndefined();
			expect(reverse.diagnosis_state?.proposed_resolved, policy).toBeUndefined();
		}
	});

	it("still closes on two distinct known fingerprints", async () => {
		const state = await apply(await makeDir(), "suggest", [
			positive("a", "stem:a"),
			positive("b", "stem:b"),
		]);
		expect(state.status).toBe("repairing");
		expect(state.diagnosis_state?.proposed_resolved).toBe(true);
	});
});

describe("P02 through the store", () => {
	it("a target negative removes the closure proposal", async () => {
		for (const policy of ["suggest", "reactivate"] as Policy[]) {
			const dir = await makeDir();
			const proposed = await apply(dir, policy, [
				positive("a", "stem:a"),
				positive("b", "stem:b"),
			]);
			expect(proposed.diagnosis_state?.proposed_resolved, policy).toBe(true);

			const reopened = await apply(dir, policy, [negative("c")]);
			expect(reopened.status, policy).toBe("active");
			expect(reopened.diagnosis_state?.proposed_resolved, policy).toBeUndefined();
			expect(reopened.diagnosis_state?.cycle_items, policy).toEqual([]);
			expect(reopened.diagnosis_state?.cycle_started_by_seq, policy).toBe(3);

			// A full rebuild must reach the same answer: the proposal is derived
			// from the final state, not accumulated while folding.
			const rebuilt = await apply(dir, policy, [rebuild]);
			expect(rebuilt, policy).toEqual(reopened);
		}
	});

	it("a human status clears a proposal that has become stale", async () => {
		const dir = await makeDir();
		const proposed = await apply(dir, "suggest", [
			positive("a", "stem:a"),
			positive("b", "stem:b"),
		]);
		expect(proposed.diagnosis_state?.proposed_resolved).toBe(true);

		const closed = await apply(dir, "suggest", [manual("resolved")]);
		expect(closed.status).toBe("resolved");
		expect(closed.diagnosis_state?.proposed_resolved).toBeUndefined();
		expect(closed.manual_status).not.toBeNull();
	});
});

describe("P03 through the store", () => {
	it("records the broken position, freezes there, and survives a rebuild", async () => {
		const dir = await makeDir();
		const frozen = await apply(dir, "repairing", [
			positive("a", "stem:a"),
			{ ...positive("b", "stem:b"), tamper: true },
			positive("c", "stem:c"),
		]);

		// The cursor is the last *folded* row; the boundary is the broken one.
		expect(frozen.diagnosis_state?.applied_seq).toBe(1);
		expect(frozen.diagnosis_state?.integrity_error_seq).toBe(2);
		expect(frozen.diagnosis_state?.cycle_items).toEqual(["stem:a"]);
		expect(frozen.status).toBe("repairing");
		// The ledger cursor is separate from the diagnosis cursor.
		expect(frozen.applied_seq).toBe(3);

		// An incremental write after the freeze must not advance the state.
		const later = await apply(dir, "repairing", [positive("d", "stem:d")]);
		expect(later.applied_seq).toBe(4);
		expect(later.diagnosis_state?.applied_seq).toBe(1);
		expect(later.diagnosis_state?.integrity_error_seq).toBe(2);
		expect(later.diagnosis_state?.cycle_items).toEqual(["stem:a"]);

		// A rebuild derives the same boundary from the untouched ledger.
		const rebuilt = await apply(dir, "repairing", [rebuild]);
		expect(rebuilt).toEqual(later);
	});

	it("records a break in the first row without inventing progress", async () => {
		const state = await apply(await makeDir(), "repairing", [
			{ ...positive("a", "stem:a"), tamper: true },
			positive("b", "stem:b"),
		]);
		expect(state.status).toBe("active");
		expect(state.diagnosis_state?.applied_seq).toBe(0);
		expect(state.diagnosis_state?.integrity_error_seq).toBe(1);
		expect(state.diagnosis_state?.cycle_items).toEqual([]);
	});
});

describe("policy matrix through the store", () => {
	it("records and moves exactly what each policy allows, and never writes resolved", async () => {
		const steps = [positive("a", "stem:a"), positive("b", "stem:b")];
		const expected: Record<Policy, { status: string; items: string[]; proposed?: true }> = {
			off: { status: "active", items: [] },
			repairing: { status: "repairing", items: ["stem:a", "stem:b"] },
			suggest: { status: "repairing", items: ["stem:a", "stem:b"], proposed: true },
			reactivate: { status: "repairing", items: ["stem:a", "stem:b"], proposed: true },
		};

		for (const policy of Object.keys(expected) as Policy[]) {
			const dir = await makeDir();
			const state = await apply(dir, policy, steps);
			expect(state.status, policy).toBe(expected[policy].status);
			expect(state.diagnosis_state?.cycle_items, policy).toEqual(expected[policy].items);
			expect(state.diagnosis_state?.proposed_resolved, policy).toBe(expected[policy].proposed);
			expect(state.status, policy).not.toBe("resolved");

			// A restart applies the same policy to the same ledger: identical state.
			const restarted = await read(dir, policy);
			expect(restarted, policy).toEqual(state);
		}
	});

	it("switching off to suggest refolds the whole history under the new policy", async () => {
		const dir = await makeDir();
		const off = await apply(dir, "off", [
			positive("a", "stem:a"),
			positive("b", "stem:b"),
		]);
		expect(off.status).toBe("active");
		// `off` still records what it saw, so a later switch is not re-read as new.
		expect(off.diagnosis_state?.applied_seq).toBe(2);
		expect(off.diagnosis_state?.cycle_items).toEqual([]);

		const switched = await read(dir, "suggest");
		expect(switched.status).toBe("repairing");
		expect(switched.diagnosis_state?.cycle_items).toEqual(["stem:a", "stem:b"]);
		expect(switched.diagnosis_state?.proposed_resolved).toBe(true);
	});
});

describe("human status and history", () => {
	it("a human close survives replay, and later evidence only corroborates", async () => {
		const dir = await makeDir();
		await apply(dir, "suggest", [positive("a", "stem:a"), positive("b", "stem:b")]);

		const closed = await apply(dir, "suggest", [manual("resolved")]);
		expect(closed.status).toBe("resolved");
		expect(closed.manual_status).not.toBeNull();
		expect(closed.diagnosis_state?.proposed_resolved).toBeUndefined();

		const later = await apply(dir, "suggest", [positive("c", "stem:c")]);
		expect(later.status).toBe("resolved");
		expect(later.diagnosis_state?.proposed_resolved).toBeUndefined();

		const rebuilt = await apply(dir, "suggest", [rebuild]);
		expect(rebuilt).toEqual(later);
	});

	it("a human reopen keeps the status, and old positives cannot close it again", async () => {
		const dir = await makeDir();
		await apply(dir, "suggest", [positive("a", "stem:a"), positive("b", "stem:b")]);

		const reopened = await apply(dir, "suggest", [manual("active")]);
		expect(reopened.status).toBe("active");
		expect(reopened.diagnosis_state?.proposed_resolved).toBeUndefined();

		const rebuilt = await apply(dir, "suggest", [rebuild]);
		expect(rebuilt.status).toBe("active");
		expect(rebuilt.diagnosis_state?.proposed_resolved).toBeUndefined();
		// The cycle starts at the human edit: nothing before it counts.
		expect(rebuilt.diagnosis_state?.cycle_started_by_seq).toBe(2);
		expect(rebuilt.diagnosis_state?.cycle_items).toEqual([]);
	});
});

describe("incremental, batched, rebuilt and restarted agree", () => {
	const HISTORY = [
		positive("h1", "stem:a"),
		// Same item again: not a second distinct item.
		positive("h2", "stem:a"),
		// No content fingerprint: a qualified positive that cannot count as an item.
		positive("h3", null),
		// A target negative restarts the cycle.
		negative("h4", "stem:b"),
		// Teaching progress, exposure and partial understanding move nothing.
		positive("h5", "stem:b", 2),
		positive("h6", "stem:b", 3),
		{ kind: "evidence", key: "h7", verdict: "partial_understanding", item: "stem:c", hint: 0 as Hint },
		// Two distinct items in the new cycle.
		positive("h8", "stem:c"),
		positive("h9", "stem:d"),
	];

	it("reaches the same state on every path, including a real restart", async () => {
		const incrementalDir = await makeDir();
		const incremental = await apply(incrementalDir, "suggest", HISTORY);

		// The expected end state, asserted explicitly so "all equal" cannot mean
		// "all equally wrong".
		expect(incremental.status).toBe("repairing");
		expect(incremental.diagnosis_state).toMatchObject({
			rule_version: 2,
			applied_seq: 9,
			cycle_items: ["stem:c", "stem:d"],
			cycle_started_by_seq: 4,
			proposed_resolved: true,
		});
		expect(incremental.diagnosis_state?.integrity_error_seq).toBeUndefined();

		const batched = await apply(await makeDir(), "suggest", HISTORY, "batch");
		const rebuilt = await apply(await makeDir(), "suggest", [...HISTORY, rebuild]);
		const restarted = await read(incrementalDir, "suggest");
		const reloaded = await read(incrementalDir, "as-is");

		expect(batched).toEqual(incremental);
		expect(rebuilt).toEqual(incremental);
		expect(restarted).toEqual(incremental);
		expect(reloaded).toEqual(incremental);
	});
});

describe("historical compatibility", () => {
	it("a profile written under the old fold is rebuilt, not reinterpreted", async () => {
		const dir = await makeDir();
		await apply(dir, "suggest", [positive("a", "stem:a"), positive("b", "stem:b")]);

		// Simulate data written by the previous rule: a `resolved` status and a
		// stale proposal, with only the derived fields rewritten (the ledger is
		// untouched, exactly as a real upgrade would find it).
		const downgraded = await runWorker([
			"run", dir, "suggest", JSON.stringify([{ kind: "downgrade" }]),
		]);
		expect(downgraded.code, downgraded.stderr).toBe(0);

		const migrated = await read(dir, "suggest");
		expect(migrated.rule_version).toBe(4);
		expect(migrated.diagnosis_state?.rule_version).toBe(2);
		// The ledger is the authority: the two positives re-derive repairing.
		expect(migrated.status).toBe("repairing");
		expect(migrated.diagnosis_state?.proposed_resolved).toBe(true);
		expect(migrated.diagnosis_state?.cycle_items).toEqual(["stem:a", "stem:b"]);
		// The bogus stored `resolved` was not frozen as a human decision.
		expect(migrated.manual_status).toBeNull();
	});
});

describe("seeded random sequences agree on every path", () => {
	/**
	 * Deterministic pseudo-random history: the same seed produces the same rows on
	 * every run, so a disagreement found here is reproducible by seed alone.
	 */
	function seededHistory(seed: number, length: number): unknown[] {
		let state = seed >>> 0;
		const next = () => {
			state = (state * 1664525 + 1013904223) >>> 0;
			return state / 2 ** 32;
		};
		const verdicts = [
			"correct_understanding",
			"correct_understanding",
			"correct_understanding",
			"misconception_present",
			"partial_understanding",
			"insufficient_evidence",
			"not_assessed",
		] as const;
		const hints: Hint[] = [0, 0, 1, 2, 3];
		const steps: unknown[] = [];
		for (let index = 1; index <= length; index += 1) {
			const itemRoll = next();
			steps.push({
				kind: "evidence",
				key: `r${index}`,
				verdict: verdicts[Math.floor(next() * verdicts.length)],
				// One third of the rows carry no content fingerprint.
				item: itemRoll < 0.33 ? null : `stem:${Math.floor(itemRoll * 10) % 4}`,
				hint: hints[Math.floor(next() * hints.length)] ?? 0,
			});
		}
		return steps;
	}

	it("incremental, batched, rebuilt and restarted reach one state", async () => {
		const history = seededHistory(20260101, 14);
		for (const policy of ["repairing", "suggest", "reactivate"] as Policy[]) {
			const dir = await makeDir();
			const incremental = await apply(dir, policy, history);
			// The shipped contract: no policy writes `resolved` on its own.
			expect(incremental.status, policy).not.toBe("resolved");
			expect(incremental.diagnosis_state?.rule_version, policy).toBe(2);

			const batched = await apply(await makeDir(), policy, history, "batch");
			const rebuilt = await apply(await makeDir(), policy, [...history, rebuild]);
			const restarted = await read(dir, policy);
			const reloaded = await read(dir, "as-is");

			expect(batched, policy).toEqual(incremental);
			expect(rebuilt, policy).toEqual(incremental);
			expect(restarted, policy).toEqual(incremental);
			expect(reloaded, policy).toEqual(incremental);
		}
	});
});

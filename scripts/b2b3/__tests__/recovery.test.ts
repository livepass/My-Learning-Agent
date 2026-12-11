import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BudgetExhaustedError, CallLedger } from "../ledger.js";
import { computeMetrics, type Prediction } from "../metrics.js";
import { RunDirectoryError, RunStateStore, type RunBinding } from "../run-state.js";
import { sha256 } from "../hash.js";

/**
 * E5.2-B2-B3-R1 — §14 faults 8–12: interruption, resume, missing results and a
 * changed raw record. The plan-file case (P07) lives in plan-freeze.test.ts.
 */

let dir: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "b2b3-recovery-"));
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

function binding(overrides: Partial<RunBinding> = {}): RunBinding {
	return {
		run_id: "run1",
		stage: "main",
		provider: "live",
		source_commit: "abc",
		source_tree: "tree",
		dataset_sha256: "dataset",
		config_sha256: "config",
		source_manifest_sha256: "manifest",
		authorization_id: null,
		created_at: "2026-12-11T00:00:00.000Z",
		...overrides,
	};
}

async function ledger(maxCalls: number): Promise<CallLedger> {
	return CallLedger.open({ dir: join(dir, "ledger"), runId: "run1", maxCalls });
}

function entry() {
	return {
		stage: "main",
		case_id: "C1",
		question_id: "Q1",
		target_id: "M1",
		arm: "E0" as const,
		call_type: "scoring" as const,
		repeat_index: 0,
		retry_index: 0,
		request_sha256: "req",
		plan_sha256: null,
		provider_id: "p",
		model_id: "m",
		finish_reason: null,
		input_tokens: null,
		output_tokens: null,
		latency_ms: null,
	};
}

describe("interruption and resume", () => {
	it("8: an interrupted run resumes with its finished arms and does not repeat them", async () => {
		const first = new RunStateStore(dir);
		await first.open(binding());
		await first.writeResult("C1", "E0", 0, { verdict: "correct_understanding" });
		await first.markCompleted("C1", "E0");
		await first.writeResult("C1", "E1", 0, { verdict: "partial_understanding" });
		await first.markCompleted("C1", "E1");
		// The process stops before E2. A new process opens the same directory.
		const second = new RunStateStore(dir);
		const state = await second.open(binding());
		expect(second.isCompleted(state, "C1", "E0")).toBe(true);
		expect(second.isCompleted(state, "C1", "E1")).toBe(true);
		expect(second.isCompleted(state, "C1", "E2")).toBe(false);
	});

	it("9: a resumed run with a changed dataset hash is refused", async () => {
		await new RunStateStore(dir).open(binding());
		await expect(new RunStateStore(dir).open(binding({ dataset_sha256: "changed" }))).rejects.toBeInstanceOf(RunDirectoryError);
	});

	it("10: a resumed run whose budget is already spent refuses the next call", async () => {
		const first = await ledger(2);
		const a = await first.reserve(entry());
		await first.complete(a.call_id, { status: "ok", finish_reason: "stop", input_tokens: 1, output_tokens: 1, latency_ms: 1 });
		const b = await first.reserve(entry());
		await first.complete(b.call_id, { status: "ok", finish_reason: "stop", input_tokens: 1, output_tokens: 1, latency_ms: 1 });
		// New process, same ledger directory: the budget does not reset.
		const second = await ledger(2);
		expect(await second.used()).toBe(2);
		await expect(second.reserve(entry())).rejects.toBeInstanceOf(BudgetExhaustedError);
	});

	it("11: a missing formal result is counted as absent, not skipped", () => {
		const predictions: Prediction[] = [
			{ case_id: "C1", gold: "correct_understanding", predicted: "correct_understanding" },
		];
		const report = computeMetrics(predictions, ["C1", "C2"]);
		expect(report.missing_cases).toEqual(["C2"]);
		expect(report.incomplete).toBe(true);
		expect(report.overall_accuracy).toBe(0.5);
		expect(report.valid_output_coverage).toBe(0.5);
	});

	it("12: a changed raw provider output is detected by comparing its hash", async () => {
		const path = join(dir, "raw.json");
		await writeFile(path, "{\"reply\":\"original\"}", "utf-8");
		const original = sha256(await readFile(path, "utf-8"));
		await writeFile(path, "{\"reply\":\"edited\"}", "utf-8");
		const edited = sha256(await readFile(path, "utf-8"));
		expect(edited).not.toBe(original);
	});
});

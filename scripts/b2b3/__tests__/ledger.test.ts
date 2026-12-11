import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BudgetExhaustedError, CallLedger, FailureStreak, countCalls, totalIssued, type LedgerEntry } from "../ledger.js";

/**
 * E5.2-B2-B3-R1 — budget protection and the durable call ledger.
 *
 * The budget must survive a restart and must charge failed and unknown-outcome
 * requests too, because those may have been billed.
 */

let dir: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "b2b3-ledger-"));
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

function entry(overrides: Partial<Omit<LedgerEntry, "call_id" | "run_id" | "requested_at" | "completed_at" | "status">> = {}) {
	return {
		stage: "main",
		case_id: "C01",
		question_id: "Q1",
		target_id: "M1",
		arm: "E0" as const,
		call_type: "scoring" as const,
		repeat_index: 0,
		retry_index: 0,
		request_sha256: "req",
		plan_sha256: null,
		provider_id: "fixture",
		model_id: "fixture",
		finish_reason: null,
		input_tokens: null,
		output_tokens: null,
		latency_ms: null,
		...overrides,
	};
}

describe("call ledger", () => {
	it("reserves calls up to the budget and refuses the next one", async () => {
		const ledger = await CallLedger.open({ dir, runId: "run1", maxCalls: 3 });
		await ledger.reserve(entry({ case_id: "C01" }));
		await ledger.reserve(entry({ case_id: "C02" }));
		await ledger.reserve(entry({ case_id: "C03" }));
		await expect(ledger.reserve(entry({ case_id: "C04" }))).rejects.toBeInstanceOf(BudgetExhaustedError);
		expect(await ledger.used()).toBe(3);
	});

	it("charges a failed request to the budget", async () => {
		const ledger = await CallLedger.open({ dir, runId: "run1", maxCalls: 2 });
		const first = await ledger.reserve(entry({ case_id: "C01" }));
		await ledger.complete(first.call_id, { status: "error", finish_reason: "http_500", input_tokens: null, output_tokens: null, latency_ms: 5 });
		const second = await ledger.reserve(entry({ case_id: "C02" }));
		await ledger.complete(second.call_id, { status: "ok", finish_reason: "stop", input_tokens: 10, output_tokens: 20, latency_ms: 30 });
		await expect(ledger.reserve(entry({ case_id: "C03" }))).rejects.toBeInstanceOf(BudgetExhaustedError);
	});

	it("charges a request whose outcome was never learned", async () => {
		const ledger = await CallLedger.open({ dir, runId: "run1", maxCalls: 2 });
		const started = await ledger.reserve(entry({ case_id: "C01" }));
		await ledger.markUnknown(started.call_id);
		const second = await ledger.reserve(entry({ case_id: "C02" }));
		await ledger.complete(second.call_id, { status: "ok", finish_reason: "stop", input_tokens: null, output_tokens: null, latency_ms: 1 });
		await expect(ledger.reserve(entry({ case_id: "C03" }))).rejects.toBeInstanceOf(BudgetExhaustedError);
		const summary = await ledger.summary();
		expect(summary.byStatus.unknown).toBe(1);
		expect(summary.byStatus.ok).toBe(1);
	});

	it("does not reset after a restart", async () => {
		const first = await CallLedger.open({ dir, runId: "run1", maxCalls: 2 });
		await first.reserve(entry({ case_id: "C01" }));
		await first.reserve(entry({ case_id: "C02" }));
		const second = await CallLedger.open({ dir, runId: "run1", maxCalls: 2 });
		expect(await second.used()).toBe(2);
		expect(await second.remaining()).toBe(0);
		await expect(second.reserve(entry({ case_id: "C03" }))).rejects.toBeInstanceOf(BudgetExhaustedError);
	});

	it("two ledgers over one directory share the budget", async () => {
		const a = await CallLedger.open({ dir, runId: "run1", maxCalls: 2 });
		const b = await CallLedger.open({ dir, runId: "run1", maxCalls: 2 });
		await a.reserve(entry({ case_id: "C01" }));
		await b.reserve(entry({ case_id: "C02" }));
		await expect(a.reserve(entry({ case_id: "C03" }))).rejects.toBeInstanceOf(BudgetExhaustedError);
	});

	it("does not double-charge a completed call", async () => {
		const ledger = await CallLedger.open({ dir, runId: "run1", maxCalls: 1 });
		const started = await ledger.reserve(entry({ case_id: "C01" }));
		await ledger.complete(started.call_id, { status: "ok", finish_reason: "stop", input_tokens: null, output_tokens: null, latency_ms: 1 });
		const summary = await ledger.summary();
		expect(summary.calls).toBe(1);
		expect(summary.entries[0]!.status).toBe("ok");
	});

	it("counts a started row as issued", async () => {
		const ledger = await CallLedger.open({ dir, runId: "run1", maxCalls: 5 });
		const started = await ledger.reserve(entry({ case_id: "C01" }));
		const rows = await ledger.read();
		expect(totalIssued(rows)).toBe(1);
		expect(countCalls(rows)).toBe(1);
		expect(started.status).toBe("started");
	});

	it("appends a start row before returning, so a crash leaves a record", async () => {
		const ledger = await CallLedger.open({ dir, runId: "run1", maxCalls: 5 });
		await ledger.reserve(entry({ case_id: "C01" }));
		const text = await readFile(join(dir, "ledger.jsonl"), "utf-8");
		expect(text.trim().split("\n")).toHaveLength(1);
		expect(JSON.parse(text.trim()).status).toBe("started");
	});
});

describe("failure streak", () => {
	it("trips after the configured number of consecutive failures", () => {
		const streak = new FailureStreak(5);
		for (let index = 0; index < 4; index += 1) streak.record("error");
		expect(streak.tripped).toBe(false);
		streak.record("timeout");
		expect(streak.tripped).toBe(true);
	});

	it("resets on a success", () => {
		const streak = new FailureStreak(3);
		streak.record("error");
		streak.record("error");
		streak.record("ok");
		expect(streak.current).toBe(0);
		expect(streak.tripped).toBe(false);
	});
});

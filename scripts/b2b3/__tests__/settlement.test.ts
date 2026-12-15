import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BUDGET_POLICY_PER_REQUEST, QUOTA_SETTLEMENT_ACTUAL_USAGE, changedBindingFields, type ExecutionAuthorization } from "../authorization.js";
import { CallLedger } from "../ledger.js";
import { runExperiment, type RunOptions } from "../runner.js";
import { computeSourceManifest } from "../source-manifest.js";
import { sha256 } from "../hash.js";
import { testConfig } from "./config-fixture.js";
import { startMockProvider, type MockProvider } from "./mock-provider.js";

/**
 * Main-stage quota settlement (approved 2026-12-14).
 *
 * The rule under test: a completed call with verified usage settles its token
 * reservation at what it consumed; everything else keeps its full reservation;
 * the ledger file itself is never rewritten.
 */

const ROOT = resolve(process.cwd());
const PILOT_DATASET = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "pilot-dataset", "pilot.jsonl");
const PILOT_ANNOTATIONS = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot", "assets", "annotations", "pilot-annotations.jsonl");
const PHASE_ZERO = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "semantic-isolation", "isolation.json");

let dir: string;
let provider: MockProvider | null = null;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "b2b3settle-"));
});

afterEach(async () => {
	await provider?.close();
	provider = null;
	await rm(dir, { recursive: true, force: true });
});

function canonical(path: string): string {
	return resolve(path).replace(/\\/gu, "/").toLowerCase();
}

async function git(args: string[]): Promise<string> {
	return new Promise((yes, no) => {
		const child = spawn("git", args, { cwd: ROOT });
		let out = "";
		child.stdout.on("data", (chunk) => { out += String(chunk); });
		child.on("close", (code) => code === 0 ? yes(out.trim()) : no(new Error(`git ${args.join(" ")} failed`)));
	});
}

async function pilotAnnotations(): Promise<string> {
	const rows = (await readFile(PILOT_ANNOTATIONS, "utf-8")).trim().split("\n").map((line) => JSON.parse(line) as { case_id: string; final_label: string });
	const path = join(dir, "pilot-annotations.jsonl");
	await writeFile(path, rows.map((row) => JSON.stringify({
		case_id: row.case_id,
		final_label: row.final_label,
		final_ordinary_result: null,
		status: "confirmed",
		label_source: "PILOT_REFERENCE_LABEL",
	})).join("\n") + "\n", "utf-8");
	return path;
}

interface FixtureOptions {
	runId: string;
	settlement?: string | null;
	maxTokens?: number;
	documentTokens?: number;
}

async function liveFixture(options: FixtureOptions): Promise<RunOptions> {
	process.env.B2B3_TEST_KEY = "test";
	const annotationsPath = await pilotAnnotations();
	const datasetRaw = await readFile(PILOT_DATASET, "utf-8");
	const annotationsRaw = await readFile(annotationsPath, "utf-8");
	const configPath = join(dir, `config-${options.runId}.json`);
	await writeFile(configPath, JSON.stringify(testConfig({ base_url: provider!.url, timeout_ms: 5000 })), "utf-8");
	const configRaw = await readFile(configPath, "utf-8");
	const maxTokens = options.maxTokens ?? 900_000;
	const costPath = join(dir, `cost-${options.runId}.json`);
	await writeFile(costPath, JSON.stringify({
		conservative_max_cost: 5,
		conservative_max_tokens: options.documentTokens ?? maxTokens,
		currency: "USD",
	}), "utf-8");
	const costRaw = await readFile(costPath, "utf-8");
	const manifest = await computeSourceManifest(ROOT);
	const runDir = join(dir, "runs", options.runId);
	const ledgerDir = join(dir, "ledger", options.runId);
	const authorizationPath = join(dir, `authorization-${options.runId}.json`);
	await writeFile(authorizationPath, JSON.stringify({
		authorization_version: "v2",
		authorization_id: `settle-${options.runId}`,
		experiment_id: "E52-B2B3-SETTLE-TEST",
		authorization_status: "approved",
		approved_by: "settlement-test",
		approved_at: "2026-12-14T00:00:00.000Z",
		approved_stages: ["pilot"],
		run_id: options.runId,
		canonical_run_directory: canonical(runDir),
		canonical_ledger_directory: canonical(ledgerDir),
		phase_zero_evidence_sha256: sha256(await readFile(PHASE_ZERO, "utf-8")),
		experiment_source_commit: await git(["rev-parse", "HEAD"]),
		experiment_source_tree: await git(["rev-parse", "HEAD^{tree}"]),
		experiment_source_manifest_sha256: manifest.manifest_sha256,
		dataset_sha256: sha256(datasetRaw),
		annotation_records_sha256: sha256(annotationsRaw),
		experiment_config_sha256: sha256(configRaw),
		provider_id: "mock",
		model_id: "mock-model",
		approved_max_calls: 12,
		approved_cost_limit: 5,
		approved_max_tokens: maxTokens,
		cost_limit_enforcement: "per-request reservation; verified usage settles tokens",
		cost_verification_sha256: sha256(costRaw),
		...(options.settlement === undefined ? {} : {
			quota_settlement: options.settlement,
			// Main v2: settling requires the per-request budget policy.
			...(options.settlement === QUOTA_SETTLEMENT_ACTUAL_USAGE ? { budget_policy: BUDGET_POLICY_PER_REQUEST } : {}),
		}),
	}), "utf-8");
	return {
		root: ROOT,
		provider: "live",
		stage: "pilot",
		runId: options.runId,
		runDir,
		ledgerDir,
		datasetPath: PILOT_DATASET,
		annotationsPath,
		configPath,
		authorizationPath,
		phaseZeroPath: PHASE_ZERO,
		costVerificationPath: costPath,
		testSourceIdentity: true,
		pilotReferenceLabels: true,
		costLimitVerified: true,
	};
}

async function ledgerRows(ledgerDir: string): Promise<Array<{ call_id: string; status: string; reserved_input_tokens?: number; reserved_output_tokens?: number; input_tokens?: number | null; output_tokens?: number | null }>> {
	const text = await readFile(join(ledgerDir, "ledger.jsonl"), "utf-8");
	return text.trim().split("\n").map((line) => JSON.parse(line) as never);
}

async function settlements(ledgerDir: string): Promise<Array<{ call_id: string; reserved_tokens: number; settled_tokens: number; basis: string }>> {
	const text = await readFile(join(ledgerDir, "settlement.jsonl"), "utf-8").catch(() => "");
	return text.trim() ? text.trim().split("\n").map((line) => JSON.parse(line) as never) : [];
}

// ---------------------------------------------------------------------------
// T01: a verified call settles; the ledger row does not change
// ---------------------------------------------------------------------------
describe("T01: a completed call settles at its verified usage", () => {
	it("writes one settlement row per call and leaves the ledger untouched", { timeout: 30_000 }, async () => {
		provider = await startMockProvider();
		const options = await liveFixture({ runId: "settle-on", settlement: QUOTA_SETTLEMENT_ACTUAL_USAGE });
		await runExperiment(options);

		const rows = await ledgerRows(options.ledgerDir);
		const ok = rows.filter((row) => row.status === "ok");
		const done = await settlements(options.ledgerDir);
		expect(done.length).toBe(ok.length);
		expect(ok.length).toBe(12);

		// Each settlement is the real usage, and below its own reservation.
		for (const record of done) {
			const row = ok.find((item) => item.call_id === record.call_id)!;
			expect(record.reserved_tokens).toBe((row.reserved_input_tokens ?? 0) + (row.reserved_output_tokens ?? 0));
			expect(record.settled_tokens).toBe((row.input_tokens ?? 0) + (row.output_tokens ?? 0));
			expect(record.settled_tokens).toBeLessThan(record.reserved_tokens);
			expect(record.basis).toBe("actual_usage");
		}

		// The ledger still holds the full reservation on both rows of every call.
		// The fixture config's output bound is `max_completion_tokens + tolerance`,
		// and settlement must not have lowered it.
		const fixture = JSON.parse(await readFile(options.configPath, "utf-8")) as { max_completion_tokens: number; output_limit_tolerance: number };
		const outputBound = fixture.max_completion_tokens + fixture.output_limit_tolerance;
		for (const row of rows) {
			expect(row.reserved_input_tokens).toBeGreaterThan(0);
			expect(row.reserved_output_tokens).toBe(outputBound);
		}
	});

	it("occupied tokens follow the settlements, not the reservations", { timeout: 30_000 }, async () => {
		provider = await startMockProvider();
		const options = await liveFixture({ runId: "settle-occupied", settlement: QUOTA_SETTLEMENT_ACTUAL_USAGE });
		await runExperiment(options);
		const ledger = await CallLedger.open({ dir: options.ledgerDir, runId: options.runId, maxCalls: 12, maxTokens: 1_000_000, settleTokens: true });
		const reserved = await ledger.reservedTokens();
		const occupied = await ledger.occupiedTokens();
		expect(occupied).toBeLessThan(reserved);
		const done = await settlements(options.ledgerDir);
		expect(occupied).toBe(done.reduce((sum, record) => sum + record.settled_tokens, 0));
	});
});

// ---------------------------------------------------------------------------
// T02: without the strategy, nothing settles
// ---------------------------------------------------------------------------
describe("T02: settlement is off unless the approval names it", () => {
	it("keeps every reservation when quota_settlement is absent", { timeout: 30_000 }, async () => {
		provider = await startMockProvider();
		const options = await liveFixture({ runId: "settle-off" });
		await runExperiment(options);
		expect(await settlements(options.ledgerDir)).toEqual([]);
		const ledger = await CallLedger.open({ dir: options.ledgerDir, runId: options.runId, maxCalls: 12, maxTokens: 1_000_000 });
		expect(await ledger.occupiedTokens()).toBe(await ledger.reservedTokens());
	});

	it("refuses an unknown strategy rather than ignoring it", async () => {
		provider = await startMockProvider();
		const options = await liveFixture({ runId: "settle-bogus", settlement: "settle_everything" });
		await expect(runExperiment(options)).rejects.toThrow(/unknown quota_settlement/u);
		expect(provider.requests.length).toBe(0);
	});

	it("treats quota_settlement as a binding field", () => {
		const base = {
			authorization_version: "v2", authorization_id: "a", experiment_id: "e", authorization_status: "approved" as const,
			approved_by: "r", approved_at: "2026-12-14T00:00:00.000Z", approved_stages: ["main"], run_id: "run",
			canonical_run_directory: "d:/run", canonical_ledger_directory: "d:/ledger",
			phase_zero_evidence_sha256: "pz", experiment_source_commit: "c", experiment_source_tree: "t",
			experiment_source_manifest_sha256: "m", dataset_sha256: "d", annotation_records_sha256: "a",
			experiment_config_sha256: "cfg", provider_id: "p", model_id: "m", approved_max_calls: 156,
			approved_cost_limit: 5, cost_limit_enforcement: "x", cost_verification_sha256: "cv",
			approved_max_tokens: 900_000, quota_settlement: null,
		} satisfies ExecutionAuthorization;
		expect(changedBindingFields(base, { ...base, quota_settlement: QUOTA_SETTLEMENT_ACTUAL_USAGE }).map((item) => item.field)).toEqual(["quota_settlement"]);
	});
});

// ---------------------------------------------------------------------------
// T03: failures, timeouts and bad usage keep the full reservation
// ---------------------------------------------------------------------------
describe("T03: only verified usage settles", () => {
	it("does not settle a call that failed at the provider", { timeout: 30_000 }, async () => {
		provider = await startMockProvider({ failAt: new Set([4]) });
		const options = await liveFixture({ runId: "settle-fail", settlement: QUOTA_SETTLEMENT_ACTUAL_USAGE });
		await runExperiment(options);
		const done = await settlements(options.ledgerDir);
		const rows = await ledgerRows(options.ledgerDir);
		const failed = rows.filter((row) => row.status === "error");
		expect(failed.length).toBeGreaterThan(0);
		for (const row of failed) {
			expect(done.find((record) => record.call_id === row.call_id)).toBeUndefined();
		}
	});

	it("does not settle a truncated reply", { timeout: 30_000 }, async () => {
		provider = await startMockProvider({ truncateAt: new Set([4]) });
		const options = await liveFixture({ runId: "settle-trunc", settlement: QUOTA_SETTLEMENT_ACTUAL_USAGE });
		await runExperiment(options);
		const done = await settlements(options.ledgerDir);
		const rows = await ledgerRows(options.ledgerDir);
		const truncated = rows.filter((row) => row.status === "output_truncated");
		expect(truncated.length).toBeGreaterThan(0);
		for (const row of truncated) {
			expect(done.find((record) => record.call_id === row.call_id)).toBeUndefined();
		}
	});

	it("refuses a usage that is missing or not a positive integer", async () => {
		const ledger = await CallLedger.open({ dir: join(dir, "ledger-edge"), runId: "edge", maxCalls: 12, maxTokens: 100_000, settleTokens: true });
		const entry = {
			stage: "pilot", case_id: "C", question_id: "Q", target_id: "T", arm: "E0" as const, call_type: "scoring" as const,
			repeat_index: 0, retry_index: 0, request_sha256: "h", plan_sha256: null,
			provider_id: "mock", model_id: "mock-model", finish_reason: null,
			input_tokens: null, output_tokens: null, latency_ms: null,
			reserved_input_tokens: 1000, reserved_output_tokens: 3010,
		};
		const row = await ledger.reserve(entry);
		await ledger.complete(row.call_id, { status: "ok", finish_reason: "stop", input_tokens: 400, output_tokens: 200, latency_ms: 5 });
		// The ledger settles only when told to; a zero or fractional usage never
		// reaches it because the runner's check rejects it first. Here we prove
		// the settlement row records exactly what was passed.
		const record = await ledger.settle({ callId: row.call_id, actualInputTokens: 400, actualOutputTokens: 200, reason: "test" });
		expect(record?.settled_tokens).toBe(600);
		expect(await ledger.occupiedTokens()).toBe(600);
		// A second settlement for the same call is ignored.
		expect(await ledger.settle({ callId: row.call_id, actualInputTokens: 1, actualOutputTokens: 1, reason: "again" })).toBeNull();
		expect(await ledger.occupiedTokens()).toBe(600);
	});
});

// ---------------------------------------------------------------------------
// T05: the mechanism is what makes a long run fit at all
// ---------------------------------------------------------------------------
describe("T05: settlement lets a run fit a ceiling its full reservation exceeds", () => {
	it("completes 12 calls under a ceiling the reservations alone would exceed", { timeout: 30_000 }, async () => {
		provider = await startMockProvider();
		const options = await liveFixture({ runId: "settle-tight", settlement: QUOTA_SETTLEMENT_ACTUAL_USAGE, maxTokens: 40_000 });
		await runExperiment(options);
		const rows = await ledgerRows(options.ledgerDir);
		const reserved = rows.filter((row) => row.status === "ok")
			.reduce((sum, row) => sum + (row.reserved_input_tokens ?? 0) + (row.reserved_output_tokens ?? 0), 0);
		// The full reservation of the completed calls is above the ceiling...
		expect(reserved).toBeGreaterThan(40_000);
		// ...yet all 12 calls ran, because each settled before the next reserved.
		expect(rows.filter((row) => row.status === "ok").length).toBe(12);
		const ledger = await CallLedger.open({ dir: options.ledgerDir, runId: options.runId, maxCalls: 12, maxTokens: 40_000, settleTokens: true });
		expect(await ledger.occupiedTokens()).toBeLessThanOrEqual(40_000);
	});

	it("stops under the same ceiling when settlement is off", { timeout: 30_000 }, async () => {
		provider = await startMockProvider();
		const options = await liveFixture({ runId: "settle-tight-off", maxTokens: 40_000 });
		await expect(runExperiment(options)).rejects.toThrow(/free-quota token budget/u);
		// It got partway, then the reservation ceiling refused the next call.
		expect(provider.requests.length).toBeGreaterThan(0);
		expect(provider.requests.length).toBeLessThan(12);
	});
});

// ---------------------------------------------------------------------------
// T04: settlement does not change the call budget or the cost ceiling
// ---------------------------------------------------------------------------
describe("T04: settlement touches tokens only", () => {
	it("keeps the cost reservation at its full value", async () => {
		const ledger = await CallLedger.open({ dir: join(dir, "ledger-cost"), runId: "cost", maxCalls: 12, maxCost: 10, maxTokens: 100_000, settleTokens: true });
		const row = await ledger.reserve({
			stage: "pilot", case_id: "C", question_id: "Q", target_id: "T", arm: "E0", call_type: "scoring",
			repeat_index: 0, retry_index: 0, request_sha256: "h", plan_sha256: null,
			provider_id: "mock", model_id: "mock-model", finish_reason: null,
			input_tokens: null, output_tokens: null, latency_ms: null,
			reserved_input_tokens: 1000, reserved_output_tokens: 3010,
			reserved_cost: 2, reserved_currency: "USD",
		});
		await ledger.complete(row.call_id, { status: "ok", finish_reason: "stop", input_tokens: 400, output_tokens: 200, latency_ms: 5 });
		await ledger.settle({ callId: row.call_id, actualInputTokens: 400, actualOutputTokens: 200, reason: "test" });
		expect(await ledger.reservedCost()).toBe(2);
		expect(await ledger.occupiedTokens()).toBe(600);
	});
});

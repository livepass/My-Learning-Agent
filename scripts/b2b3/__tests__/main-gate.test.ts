import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BUDGET_POLICY_PER_REQUEST, QUOTA_SETTLEMENT_ACTUAL_USAGE, checkExecutionGate, type ExecutionAuthorization, type GateInput } from "../authorization.js";
import { loadCostVerification } from "../cost-verification.js";
import { CallLedger, type LedgerEntry } from "../ledger.js";
import { runExperiment, type RunOptions, type Sample } from "../runner.js";
import { checkScoringBudget } from "../budget-estimate.js";
import { computeSourceManifest } from "../source-manifest.js";
import { sha256 } from "../hash.js";
import { testConfig } from "./config-fixture.js";
import { startMockProvider, type MockProvider } from "./mock-provider.js";

/**
 * E5.2-B2-B3-Main final-gate fixes (M01–M04), offline.
 *
 * M01 the cost-verification document and its reader agree on one shape.
 * M02 the scoring phase is priced from the frozen plans before it starts.
 * M03 the preflight serves the formal Main stage with human annotations.
 * M04 a settlement row can only lower occupancy when the ledger re-derives it.
 */

const ROOT = resolve(process.cwd());
const MAIN = join(ROOT, "docs", "e5", "E5.2-B2-B3-Main", "assets");
const MAIN_COST = join(MAIN, "budget", "main-cost-verification.json");
const MAIN_CONFIG = join(MAIN, "configurations", "main-execution-config.json");
const GOLD = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets", "dataset", "gold-v1.jsonl");
const ANNOTATIONS = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets", "annotations", "annotation-records.jsonl");
const PILOT_DATASET = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "pilot-dataset", "pilot.jsonl");
const PILOT_ANNOTATIONS = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot", "assets", "annotations", "pilot-annotations.jsonl");
const PHASE_ZERO = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "semantic-isolation", "isolation.json");
const PREFLIGHT = join(ROOT, "scripts", "e52-b2b3-pilot-preflight.mts");
const TSX = join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");

let dir: string;
let provider: MockProvider | null = null;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "b2b3maingate-"));
});

afterEach(async () => {
	await provider?.close();
	provider = null;
	await rm(dir, { recursive: true, force: true });
});

async function git(args: string[]): Promise<string> {
	return new Promise((yes, no) => {
		const child = spawn("git", args, { cwd: ROOT });
		let out = "";
		child.stdout.on("data", (chunk) => { out += String(chunk); });
		child.on("close", (code) => code === 0 ? yes(out.trim()) : no(new Error(`git ${args.join(" ")} failed`)));
	});
}

function canonical(path: string): string {
	return resolve(path).replace(/\\/gu, "/").toLowerCase();
}

// ---------------------------------------------------------------------------
// M01: one document shape, one reader
// ---------------------------------------------------------------------------
describe("M01: the cost-verification document and its reader agree", () => {
	it("reads the real Main document's ceilings at the top level", async () => {
		const cost = await loadCostVerification(MAIN_COST);
		const document = JSON.parse(await readFile(MAIN_COST, "utf-8")) as {
			before_plan: { conservative_max_cost: number; reserved_tokens: number };
		};
		expect(cost.maxCost).toBe(document.before_plan.conservative_max_cost);
		expect(cost.maxTokens).toBe(document.before_plan.reserved_tokens);
		// The document must not rely on a nested shape the reader would miss.
		expect(cost.maxCost).toBeTypeOf("number");
		expect(cost.maxTokens).toBeTypeOf("number");
	});

	it("does not invent a ceiling from a nested-only document", async () => {
		const path = join(dir, "nested-only.json");
		await writeFile(path, JSON.stringify({ before_plan: { conservative_max_cost: 28.16, conservative_max_tokens: 1_876_692 } }), "utf-8");
		const cost = await loadCostVerification(path);
		expect(cost.sha256).toBeDefined();
		expect(cost.maxCost).toBeUndefined();
		expect(cost.maxTokens).toBeUndefined();
	});

	it("lets the gate read the real Main document without a budget failure", async () => {
		const cost = await loadCostVerification(MAIN_COST);
		const configRaw = await readFile(MAIN_CONFIG, "utf-8");
		const authorization: ExecutionAuthorization = {
			authorization_version: "v2",
			authorization_id: "main-gate-test",
			experiment_id: "E52-B2B3-MAIN-TEST",
			authorization_status: "approved",
			approved_by: "test",
			approved_at: "2026-12-14T00:00:00.000Z",
			approved_stages: ["main"],
			run_id: "main-formal",
			canonical_run_directory: "d:/run",
			canonical_ledger_directory: "d:/ledger",
			phase_zero_evidence_sha256: "pz",
			experiment_source_commit: "c",
			experiment_source_tree: "t",
			experiment_source_manifest_sha256: "m",
			dataset_sha256: "d",
			annotation_records_sha256: "a",
			experiment_config_sha256: sha256(configRaw),
			provider_id: "bailian",
			model_id: "qwen4-max",
			approved_max_calls: 156,
			approved_cost_limit: 28.16,
			cost_limit_enforcement: "per-request reservation; verified usage settles tokens",
			cost_verification_sha256: cost.sha256,
			approved_max_tokens: 796_621,
			quota_settlement: QUOTA_SETTLEMENT_ACTUAL_USAGE,
			budget_policy: BUDGET_POLICY_PER_REQUEST,
		};
		const input: GateInput = {
			request: { provider: "live", stage: "main" },
			authorization,
			actual: {
				dataset_sha256: "d",
				annotation_records_sha256: "a",
				experiment_config_sha256: sha256(configRaw),
				phase_zero_evidence_sha256: "pz",
				cost_verification_sha256: cost.sha256,
				cost_verification_max_cost: cost.maxCost,
				cost_verification_max_tokens: cost.maxTokens,
				source_commit: "c",
				source_tree: "t",
				source_manifest_sha256: "m",
				source_dirty_files: [],
				run_id: "main-formal",
				canonical_run_directory: "d:/run",
				canonical_ledger_directory: "d:/ledger",
			},
			now: "2026-12-14T01:00:00.000Z",
			samples: [],
			annotations: [],
			expected_sample_count: 0,
			configured: { provider_id: "bailian", model_id: "qwen4-max", base_url: "https://dashscope.aliyuncs.com/compatible-mode/v1" },
			calls_used: 0,
			credentials_ready: true,
			planned_calls: 156,
			cost_limit_verified: true,
		};
		const result = checkExecutionGate(input);
		const budget = result.ok ? [] : result.reasons.filter((reason) => /COST_LIMIT_NOT_VERIFIED|FREE_QUOTA_NOT_VERIFIED/u.test(reason));
		expect(budget).toEqual([]);
	});
});

// ---------------------------------------------------------------------------
// M02: the scoring phase is priced from the frozen plans before it starts
// ---------------------------------------------------------------------------
describe("M02: the scoring-phase budget gate", () => {
	const samples: Sample[] = [1, 2].map((index) => ({
		case_id: `C${index}`,
		domain: "python",
		concept: "c",
		target_id: "T",
		target_description: "t",
		question_id: "Q",
		question: "q",
		reference_answer: "r",
		ordinary_rubric: [{ criterion_id: "r1", description: "d", weight: 1 }],
		student_answer: "a",
		hint_context: null,
		gold_diagnosis: "correct_understanding",
		gold_ordinary_result: "correct",
		gold_evidence: [],
		gold_explanation: "e",
		case_attributes: [],
		ambiguity: false,
		annotation_status: "confirmed",
	}));
	const config = testConfig({ max_completion_tokens: 100 }) as unknown as Parameters<typeof checkScoringBudget>[0]["config"];

	it("counts only pending calls: E2 without a plan and committed tasks are not reserved", async () => {
		const check = await checkScoringBudget({
			samples,
			config,
			plans: new Map(),
			tasks: [
				{ task_id: "score:C1:E0:0", state: "result_committed" },
				{ task_id: "score:C1:E1:0", state: "failed" },
				{ task_id: "score:C2:E0:0", state: "not_issued" },
			],
			occupiedTokens: 0,
			ceilingTokens: 1_000_000,
		});
		// C1/E0 committed, C1/E1 failed, every E2 has no plan: 1 (C2/E0) + 1 (C2/E1) remain.
		expect(check.pending_calls).toBe(2);
		expect(check.by_arm.E2).toBe(0);
		expect(check.by_arm.E0).toBeGreaterThan(0);
		expect(check.by_arm.E1).toBeGreaterThan(0);
		expect(check.fits).toBe(true);
	});

	it("refuses when the pending scoring calls do not fit the remaining ceiling", async () => {
		const check = await checkScoringBudget({
			samples,
			config,
			plans: new Map(),
			tasks: [],
			occupiedTokens: 0,
			ceilingTokens: 10,
		});
		expect(check.fits).toBe(false);
		expect(check.detail).toMatch(/only 10 remain/u);
	});
});

// ---------------------------------------------------------------------------
// M02 (end to end): a refused gate sends no scoring request and persists
// ---------------------------------------------------------------------------
async function pilotFixture(options: { runId: string; documentTokens: number; gate: boolean }): Promise<RunOptions> {
	process.env.B2B3_TEST_KEY = "test";
	const rows = (await readFile(PILOT_ANNOTATIONS, "utf-8")).trim().split("\n").map((line) => JSON.parse(line) as { case_id: string; final_label: string });
	const annotationsPath = join(dir, `annotations-${options.runId}.jsonl`);
	await writeFile(annotationsPath, rows.map((row) => JSON.stringify({
		case_id: row.case_id,
		final_label: row.final_label,
		final_ordinary_result: null,
		status: "confirmed",
		label_source: "PILOT_REFERENCE_LABEL",
	})).join("\n") + "\n", "utf-8");
	const datasetRaw = await readFile(PILOT_DATASET, "utf-8");
	const annotationsRaw = await readFile(annotationsPath, "utf-8");
	const configPath = join(dir, `config-${options.runId}.json`);
	await writeFile(configPath, JSON.stringify(testConfig({ base_url: provider!.url, timeout_ms: 5000 })), "utf-8");
	const configRaw = await readFile(configPath, "utf-8");
	const costPath = join(dir, `cost-${options.runId}.json`);
	await writeFile(costPath, JSON.stringify({ conservative_max_cost: 5, conservative_max_tokens: options.documentTokens, currency: "USD" }), "utf-8");
	const costRaw = await readFile(costPath, "utf-8");
	const manifest = await computeSourceManifest(ROOT);
	const runDir = join(dir, "runs", options.runId);
	const ledgerDir = join(dir, "ledger", options.runId);
	const authorizationPath = join(dir, `authorization-${options.runId}.json`);
	await writeFile(authorizationPath, JSON.stringify({
		authorization_version: "v2",
		authorization_id: `gate-${options.runId}`,
		experiment_id: "E52-B2B3-GATE-TEST",
		authorization_status: "approved",
		approved_by: "gate-test",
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
		approved_max_tokens: options.documentTokens,
		cost_limit_enforcement: "per-request reservation",
		cost_verification_sha256: sha256(costRaw),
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
		scoringBudgetGate: options.gate,
	};
}

describe("M02 end to end: the gate stands between the plans and the scoring calls", () => {
	it("records the check and lets a fitting run score", { timeout: 30_000 }, async () => {
		provider = await startMockProvider();
		const options = await pilotFixture({ runId: "gate-fits", documentTokens: 900_000, gate: true });
		await runExperiment(options);
		const check = JSON.parse(await readFile(join(options.runDir, "scoring-budget.json"), "utf-8")) as {
			precision: string; fits: boolean; pending_calls: number;
		};
		expect(check.precision).toBe("after_plan");
		expect(check.fits).toBe(true);
		expect(check.pending_calls).toBe(9);
		expect(provider.requests.length).toBe(12);
	});

	it("records an advisory overage and stops at the per-request ceiling", { timeout: 30_000 }, async () => {
		provider = await startMockProvider();
		// v2 (approved 2026-12-15): the whole-phase figure no longer stops the
		// run. 30,000 covers the plans (19,214 reserved) plus a few scoring
		// calls; the ledger refuses the one that would exceed it.
		const options = await pilotFixture({ runId: "gate-refuses", documentTokens: 30_000, gate: true });
		await expect(runExperiment(options)).rejects.toThrow(/free-quota token budget/u);
		const check = JSON.parse(await readFile(join(options.runDir, "scoring-budget.json"), "utf-8")) as {
			advisory: boolean; fits: boolean; required_tokens: number;
		};
		// The estimate is recorded, marked advisory, and says it does not fit.
		expect(check.advisory).toBe(true);
		expect(check.fits).toBe(false);
		expect(check.required_tokens).toBeGreaterThan(0);
		// It did score — until the per-request reservation no longer fit.
		expect(provider.requests.some((request) => request.kind !== "plan")).toBe(true);
		expect(provider.requests.length).toBeLessThan(12);
		// The stop is persisted, so a restart cannot quietly continue.
		const stopped = JSON.parse(await readFile(join(options.runDir, "stopped.json"), "utf-8")) as { reason: string };
		expect(stopped.reason).toMatch(/free-quota token budget/u);
	});
});

// ---------------------------------------------------------------------------
// M03: the preflight serves the formal Main stage
// ---------------------------------------------------------------------------
describe("M03: the preflight checks the formal Main annotations", () => {
	it("reports 48 human-confirmed records and does not use pilot labels", { timeout: 60_000 }, async () => {
		const out = join(dir, "preflight-main.json");
		const result = await runPreflight([
			"--stage", "main",
			"--dataset", GOLD,
			"--annotations", ANNOTATIONS,
			"--config", MAIN_CONFIG,
			"--authorization", join(MAIN, "authorization", "main-authorization.pending.json"),
			"--cost-verification", MAIN_COST,
			"--phase-zero", PHASE_ZERO,
			"--run-id", "main-formal",
			"--run-dir", join(dir, "runs", "main-formal"),
			"--ledger-dir", join(dir, "ledger", "main-formal"),
			"--out", out,
		]);
		expect(result.code).toBe(0);
		const report = JSON.parse(await readFile(out, "utf-8")) as {
			stage: string;
			ready_for_real_calls: boolean;
			gate_reasons: string[];
			checks: Array<{ condition: string; ok: boolean; detail: string }>;
		};
		expect(report.stage).toBe("main");
		const annotation = report.checks.find((check) => check.condition === "FORMAL_ANNOTATIONS_HUMAN_CONFIRMED");
		expect(annotation?.ok).toBe(true);
		expect(annotation?.detail).toMatch(/48\/48/u);
		expect(report.checks.find((check) => check.condition === "PILOT_REFERENCE_LABELS_REVIEWED")).toBeUndefined();
		// The pending authorization is not an approval: the gate must refuse, and
		// must not refuse because of the annotations.
		expect(report.ready_for_real_calls).toBe(false);
		expect(report.gate_reasons.join(" | ")).not.toMatch(/not human-sourced|no reviewer_id|PILOT_REFERENCE_LABEL/u);
	});
});

function runPreflight(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
	return new Promise((yes) => {
		const child = spawn(TSX, [PREFLIGHT, ...args], { cwd: ROOT, env: { ...process.env }, shell: process.platform === "win32" });
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk) => { stdout += String(chunk); });
		child.stderr.on("data", (chunk) => { stderr += String(chunk); });
		child.on("close", (code) => yes({ code: code ?? -1, stdout, stderr }));
	});
}

// ---------------------------------------------------------------------------
// M04: a settlement row lowers occupancy only when the ledger re-derives it
// ---------------------------------------------------------------------------
describe("M04: an unverifiable settlement does not lower the reservation", () => {
	async function ledgerWithOneCall(): Promise<{ ledger: CallLedger; entry: LedgerEntry }> {
		const ledger = await CallLedger.open({ dir: join(dir, "m04"), runId: "m04", maxCalls: 12, maxTokens: 1_000_000, settleTokens: true });
		const entry = await ledger.reserve({
			stage: "main", case_id: "C", question_id: "Q", target_id: "T", arm: "E0", call_type: "scoring",
			repeat_index: 0, retry_index: 0, request_sha256: "h", plan_sha256: null,
			provider_id: "mock", model_id: "mock-model", finish_reason: null,
			input_tokens: null, output_tokens: null, latency_ms: null,
			reserved_input_tokens: 1000, reserved_output_tokens: 3010,
		});
		await ledger.complete(entry.call_id, { status: "ok", finish_reason: "stop", input_tokens: 400, output_tokens: 200, latency_ms: 5 });
		return { ledger, entry };
	}

	async function writeSettlement(ledger: CallLedger, rows: unknown[]): Promise<void> {
		await writeFile(ledger.settlementPath, rows.map((row) => JSON.stringify(row)).join("\n") + "\n", "utf-8");
	}

	const base = (callId: string) => ({
		call_id: callId, run_id: "m04", reserved_tokens: 4010, settled_tokens: 600,
		basis: "actual_usage", reason: "test", actual_input_tokens: 400, actual_output_tokens: 200,
		at: "2026-12-14T00:00:00.000Z",
	});

	it("accepts the record it can re-derive from the ledger", async () => {
		const { ledger, entry } = await ledgerWithOneCall();
		await writeSettlement(ledger, [base(entry.call_id)]);
		expect(await ledger.occupiedTokens()).toBe(600);
	});

	it("ignores a record for a call the ledger does not hold", async () => {
		const { ledger } = await ledgerWithOneCall();
		await writeSettlement(ledger, [base("call_99999")]);
		expect(await ledger.occupiedTokens()).toBe(4010);
	});

	it("ignores a record whose usage disagrees with the ledger row", async () => {
		const { ledger, entry } = await ledgerWithOneCall();
		await writeSettlement(ledger, [{ ...base(entry.call_id), actual_input_tokens: 40, actual_output_tokens: 20, settled_tokens: 60 }]);
		expect(await ledger.occupiedTokens()).toBe(4010);
	});

	it("ignores negative, zero and fractional usage", async () => {
		const { ledger, entry } = await ledgerWithOneCall();
		for (const [input, output] of [[-400, 200], [0, 200], [400.5, 200]]) {
			await writeSettlement(ledger, [{ ...base(entry.call_id), actual_input_tokens: input, actual_output_tokens: output }]);
			expect(await ledger.occupiedTokens(), `${String(input)}/${String(output)}`).toBe(4010);
		}
	});

	it("ignores a settlement that would raise the occupancy it replaces", async () => {
		const { ledger, entry } = await ledgerWithOneCall();
		// Same call, but the ledger recorded a larger completion than the record
		// claims; a settlement may never charge more than the reservation.
		await writeSettlement(ledger, [{ ...base(entry.call_id), actual_input_tokens: 4000, actual_output_tokens: 200 }]);
		expect(await ledger.occupiedTokens()).toBe(4010);
	});

	it("ignores a record for a call that did not complete successfully", async () => {
		const ledger = await CallLedger.open({ dir: join(dir, "m04-fail"), runId: "m04", maxCalls: 12, maxTokens: 1_000_000, settleTokens: true });
		const entry = await ledger.reserve({
			stage: "main", case_id: "C", question_id: "Q", target_id: "T", arm: "E0", call_type: "scoring",
			repeat_index: 0, retry_index: 0, request_sha256: "h", plan_sha256: null,
			provider_id: "mock", model_id: "mock-model", finish_reason: null,
			input_tokens: null, output_tokens: null, latency_ms: null,
			reserved_input_tokens: 1000, reserved_output_tokens: 3010,
		});
		await ledger.complete(entry.call_id, { status: "error", finish_reason: "error", input_tokens: 400, output_tokens: 200, latency_ms: 5 });
		await writeSettlement(ledger, [base(entry.call_id)]);
		expect(await ledger.occupiedTokens()).toBe(4010);
	});

	it("keeps the historical ledger out of settlement", async () => {
		// P3/P3-R1 rows are read-only history with no settlement file; occupancy
		// must equal their reservations.
		const ledger = await CallLedger.open({
			dir: join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P3-R1", "assets", "call-ledger", "pilot-real-r1"),
			runId: "pilot-real-r1",
			maxCalls: 12,
			maxTokens: 900_000,
			settleTokens: true,
		});
		expect(await ledger.readSettlements()).toEqual([]);
		expect(await ledger.occupiedTokens()).toBe(await ledger.reservedTokens());
		expect(await ledger.reservedTokens()).toBe(63_537);
	});
});

// ---------------------------------------------------------------------------
// Main v2 (approved 2026-12-15): per-request policy, real usage over the bound
// ---------------------------------------------------------------------------
describe("Main v2: over-reservation is recorded at real usage and stops the run", () => {
	async function ledger(): Promise<{ ledger: CallLedger; callId: string }> {
		const ledger = await CallLedger.open({ dir: join(dir, "v2"), runId: "v2", maxCalls: 12, maxTokens: 796_621, settleTokens: true });
		const entry = await ledger.reserve({
			stage: "main", case_id: "C", question_id: "Q", target_id: "T", arm: "E2", call_type: "scoring",
			repeat_index: 0, retry_index: 0, request_sha256: "h", plan_sha256: null,
			provider_id: "mock", model_id: "mock-model", finish_reason: null,
			input_tokens: null, output_tokens: null, latency_ms: null,
			reserved_input_tokens: 1000, reserved_output_tokens: 3010,
		});
		return { ledger, callId: entry.call_id };
	}

	it("flags a settlement above the reservation and counts the real usage", async () => {
		const { ledger: l, callId } = await ledger();
		await l.complete(callId, { status: "ok", finish_reason: "stop", input_tokens: 4200, output_tokens: 900, latency_ms: 5 });
		const record = await l.settle({ callId, actualInputTokens: 4200, actualOutputTokens: 900, reason: "over" });
		expect(record?.over_reservation).toBe(true);
		expect(record?.settled_tokens).toBe(5100);
		// The ceiling reflects what was actually consumed, not the estimate.
		expect(await l.occupiedTokens()).toBe(5100);
	});

	it("does not trust an unflagged settlement above the reservation", async () => {
		const { ledger: l, callId } = await ledger();
		await l.complete(callId, { status: "ok", finish_reason: "stop", input_tokens: 4200, output_tokens: 900, latency_ms: 5 });
		await writeFile(l.settlementPath, JSON.stringify({
			call_id: callId, run_id: "v2", reserved_tokens: 4010, settled_tokens: 5100,
			basis: "actual_usage", reason: "hand-written", actual_input_tokens: 4200, actual_output_tokens: 900,
			at: "2026-12-15T00:00:00.000Z",
		}) + "\n", "utf-8");
		// No over_reservation flag: the record is not re-derivable, so the full
		// reservation stands rather than an unverified larger number.
		expect(await l.occupiedTokens()).toBe(4010);
	});

	it("does not count the historical 103,379 against the Main ceiling", async () => {
		// Main's own ledger starts empty: the approval's 796,621 already excludes
		// history, so adding it again would double-charge the quota.
		const l = await CallLedger.open({ dir: join(dir, "v2-fresh"), runId: "main-formal", maxCalls: 156, maxTokens: 796_621, settleTokens: true });
		expect(await l.occupiedTokens()).toBe(0);
		expect(await l.reservedTokens()).toBe(0);
		const reserved = await l.reserve({
			stage: "main", case_id: "C", question_id: "Q", target_id: "T", arm: "E0", call_type: "scoring",
			repeat_index: 0, retry_index: 0, request_sha256: "h", plan_sha256: null,
			provider_id: "mock", model_id: "mock-model", finish_reason: null,
			input_tokens: null, output_tokens: null, latency_ms: null,
			reserved_input_tokens: 5_000, reserved_output_tokens: 3_010,
		});
		expect(reserved.call_id).toBe("call_00001");
		expect(await l.occupiedTokens()).toBe(8_010);
	});
});

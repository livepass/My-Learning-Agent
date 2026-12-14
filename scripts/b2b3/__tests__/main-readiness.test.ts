import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { APPROVAL_CLOCK_SKEW_MS, checkExecutionGate, type ExecutionAuthorization, type GateInput } from "../authorization.js";
import { estimateCallBounds, estimateStage, e2WorstCaseInputBound, worstCasePlan } from "../budget-estimate.js";
import { loadExecutionConfig, type ExecutionConfig } from "../config.js";
import { armPrompt, type Sample } from "../runner.js";
import { computeMetrics, type Prediction } from "../metrics.js";

/**
 * E5.2-B2-B3-Main readiness — the three defects the P3-R1 pilot exposed.
 *
 * 1. The cost estimate priced E2 as "E0 + 3000" instead of rendering the plan.
 * 2. A refused reservation threw past the stop save, so `stopped.json` was
 *    never written and the task stayed `reserved` (read as "outcome unknown").
 * 3. The metrics CLI called an E2 case with no usable plan `not_executed`.
 *
 * Every test here is offline: no provider, no credential, no network.
 */

const ROOT = resolve(process.cwd());
const R1 = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P3-R1", "assets");
const PILOT = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "pilot-dataset", "pilot.jsonl");
const GOLD = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets", "dataset", "gold-v1.jsonl");
const CONFIG = join(R1, "configurations", "pilot-execution-config.json");
const RUN_DIR = join(R1, "runs", "pilot-real-r1");
const LEDGER = join(R1, "call-ledger", "pilot-real-r1", "ledger.jsonl");
const METRICS_CLI = join(ROOT, "scripts", "e52-b2b3-metrics.mts");
const TSX = join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");

let dir: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "b2b3main-"));
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

async function loadConfig(): Promise<ExecutionConfig> {
	const loaded = await loadExecutionConfig(CONFIG);
	if (!loaded.ok) throw new Error(JSON.stringify(loaded.problems));
	return loaded.config;
}

async function loadJsonl<T>(path: string): Promise<T[]> {
	return (await readFile(path, "utf-8")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as T);
}

async function frozenPlans(): Promise<Map<string, unknown>> {
	const plans = new Map<string, unknown>();
	for (const questionId of ["P_Q_PY_01", "P_Q_PR_01", "P_Q_EN_01"]) {
		const record = JSON.parse(await readFile(join(RUN_DIR, "plans", `${questionId}.json`), "utf-8")) as {
			question_id: string;
			status: string;
			frozen_plan: unknown;
		};
		expect(record.status).toBe("valid");
		plans.set(record.question_id, record.frozen_plan);
	}
	return plans;
}

interface LedgerRow {
	call_id: string;
	arm: string;
	case_id: string | null;
	question_id: string | null;
	status: string;
	reserved_input_tokens?: number;
}

async function recordedReservations(): Promise<Map<string, number>> {
	const rows = await loadJsonl<LedgerRow>(LEDGER);
	const map = new Map<string, number>();
	for (const row of rows) {
		if (row.status === "started") continue;
		const key = row.arm === "plan" ? `plan:${row.question_id}` : `${row.arm}:${row.case_id}`;
		map.set(key, row.reserved_input_tokens ?? -1);
	}
	return map;
}

// ---------------------------------------------------------------------------
// G01: the estimate is built from the real prompts
// ---------------------------------------------------------------------------
describe("G01: the budget estimate renders the same prompts the runner sends", () => {
	it("reproduces every reservation the R1 pilot's ledger holds", async () => {
		const config = await loadConfig();
		const samples = await loadJsonl<Sample>(PILOT);
		const plans = await frozenPlans();
		const bounds = estimateCallBounds({ samples, config, plans, stage: "pilot" });
		const recorded = await recordedReservations();

		// Ten calls were issued; the two refused ones have no ledger row.
		expect(recorded.size).toBe(10);
		const compared = bounds.filter((bound) => recorded.has(bound.key));
		expect(compared.length).toBe(10);
		for (const bound of compared) {
			expect(bound.input_tokens, `${bound.key} must match the ledger`).toBe(recorded.get(bound.key));
		}
	});

	it("prices E2 far above E0, which is what the old constant got wrong", async () => {
		const config = await loadConfig();
		const samples = await loadJsonl<Sample>(PILOT);
		const plans = await frozenPlans();
		const estimate = estimateStage({ samples, config, plans, stage: "pilot" });
		// The real plan block is 4–6× the E0 prompt; the old estimate added 3000.
		expect(estimate.by_arm.e2.input_tokens).toBeGreaterThan(estimate.by_arm.e0.input_tokens * 4);
		expect(estimate.precision).toBe("after_plan");
	});

	it("the before-plan bound is at least the after-plan bound for every call", async () => {
		const config = await loadConfig();
		const samples = await loadJsonl<Sample>(PILOT);
		const plans = await frozenPlans();
		const before = estimateStage({ samples, config, plans: null, stage: "pilot" });
		const after = estimateStage({ samples, config, plans, stage: "pilot" });
		// Before-plan is a conservative bound, never a lower number, so an
		// approval based on it cannot be undercut by the plans that follow.
		expect(before.precision).toBe("before_plan");
		expect(before.reserved_tokens).toBeGreaterThanOrEqual(after.reserved_tokens);
	});

	it("the worst-case plan is the largest the contract allows and stays valid-shaped", async () => {
		const plan = worstCasePlan();
		expect(plan.correct_understanding_indicators.length + plan.misconception_indicators.length).toBe(12);
		expect(plan.evidence_groups.length).toBe(8);
		for (const item of [...plan.correct_understanding_indicators, ...plan.misconception_indicators]) {
			expect(item.indicator_id.length).toBeLessThanOrEqual(48);
			expect(item.description.length).toBe(400);
		}
		// A real sample's E2 bound under the worst-case plan must exceed the
		// bound under its own real plan.
		const config = await loadConfig();
		const samples = await loadJsonl<Sample>(PILOT);
		const plans = await frozenPlans();
		for (const sample of samples) {
			const worst = e2WorstCaseInputBound(sample, config);
			const actual = armPrompt("E2", sample, plans.get(sample.question_id) as Parameters<typeof armPrompt>[2]);
			expect(actual).not.toBeNull();
			expect(worst).toBeGreaterThanOrEqual(Buffer.byteLength(actual!, "utf-8"));
		}
	});

	it("the main estimate covers 156 calls from the frozen gold dataset", async () => {
		const config = await loadConfig();
		const samples = await loadJsonl<Sample>(GOLD);
		const estimate = estimateStage({ samples, config, plans: null, stage: "main" });
		expect(estimate.calls).toEqual({ plan_generation: 12, e0: 48, e1: 48, e2: 48, total: 156 });
		// Pilot average input length must never stand in for the formal bound.
		expect(estimate.input_tokens).toBeGreaterThan(400_000);
		// And the total is honest about being above the 900k local budget.
		expect(estimate.reserved_tokens).toBeGreaterThan(900_000);
	});
});

// ---------------------------------------------------------------------------
// G02: the approval timestamp is checked
// ---------------------------------------------------------------------------
describe("G02: approved_at is a real, already-past instant", () => {
	const base: ExecutionAuthorization = {
		authorization_version: "v2",
		authorization_id: "main-test",
		experiment_id: "E52-B2B3-MAIN-TEST",
		authorization_status: "approved",
		approved_by: "test",
		approved_at: "2026-12-14T08:00:00.000Z",
		approved_stages: ["main"],
		run_id: "run",
		canonical_run_directory: "d:/run",
		canonical_ledger_directory: "d:/ledger",
		phase_zero_evidence_sha256: "pz",
		experiment_source_commit: "c",
		experiment_source_tree: "t",
		experiment_source_manifest_sha256: "m",
		dataset_sha256: "d",
		annotation_records_sha256: "a",
		experiment_config_sha256: "cfg",
		provider_id: "p",
		model_id: "m",
		approved_max_calls: 156,
		approved_cost_limit: 5,
		cost_limit_enforcement: "x",
		cost_verification_sha256: "cv",
		approved_max_tokens: 900_000,
	};

	const gate = (overrides: Partial<ExecutionAuthorization>, now: string): GateInput => ({
		request: { provider: "live", stage: "main" },
		authorization: { ...base, ...overrides },
		actual: {
			dataset_sha256: "d",
			annotation_records_sha256: "a",
			experiment_config_sha256: "cfg",
			phase_zero_evidence_sha256: "pz",
			cost_verification_sha256: "cv",
			cost_verification_max_cost: 5,
			cost_verification_max_tokens: 900_000,
			source_commit: "c",
			source_tree: "t",
			source_manifest_sha256: "m",
			source_dirty_files: [],
			run_id: "run",
			canonical_run_directory: "d:/run",
			canonical_ledger_directory: "d:/ledger",
		},
		now,
		samples: [],
		annotations: [],
		expected_sample_count: 0,
		configured: { provider_id: "p", model_id: "m", base_url: "https://example.invalid" },
		calls_used: 0,
		credentials_ready: true,
		planned_calls: 156,
		cost_limit_verified: true,
	});

	const timeReasons = (result: ReturnType<typeof checkExecutionGate>) => (
		result.ok ? [] : result.reasons.filter((reason) => reason.includes("approved_at"))
	);

	it("accepts an approval recorded before the run starts", () => {
		const result = checkExecutionGate(gate({}, "2026-12-14T09:00:00.000Z"));
		expect(timeReasons(result)).toEqual([]);
	});

	it("accepts a small clock skew", () => {
		const result = checkExecutionGate(gate({ approved_at: "2026-12-14T09:00:30.000Z" }, "2026-12-14T09:00:00.000Z"));
		expect(timeReasons(result)).toEqual([]);
	});

	it("refuses an approval recorded after the run started", () => {
		// This is the P3-R1 shape: approved_at 08:20, first request 08:05.
		const result = checkExecutionGate(gate({ approved_at: "2026-12-14T08:20:00.000Z" }, "2026-12-14T08:05:09.000Z"));
		expect(result.ok).toBe(false);
		const reasons = timeReasons(result);
		expect(reasons.length).toBe(1);
		expect(reasons[0]).toMatch(/later than the execution time/u);
	});

	it("refuses a timestamp that is not an ISO instant", () => {
		for (const value of ["2026-12-14", "14/12/2026 08:00", "yesterday", "2026-12-14T08:00:00+08:00"]) {
			const result = checkExecutionGate(gate({ approved_at: value }, "2026-12-14T09:00:00.000Z"));
			expect(result.ok, value).toBe(false);
			expect(timeReasons(result).length, value).toBe(1);
		}
	});

	it("keeps the skew allowance small", () => {
		expect(APPROVAL_CLOCK_SKEW_MS).toBeLessThanOrEqual(5 * 60_000);
	});
});

// ---------------------------------------------------------------------------
// G03: the metrics denominator tells the four "no verdict" reasons apart
// ---------------------------------------------------------------------------
describe("G03: metrics distinguish plan_unavailable from not_executed", () => {
	it("counts an E2 case with no usable plan as plan_unavailable, not not_executed", async () => {
		// The archived P3 run: three invalid plans, E2 never created.
		const out = join(dir, "p3");
		const result = await runMetrics("pilot-real", "docs/e5/E5.2-B2-B3-Pilot-P3/assets/runs/pilot-real", "docs/e5/E5.2-B2-B3-Pilot-P3/assets/call-ledger/pilot-real", out);
		expect(result.code).toBe(0);
		const report = JSON.parse(await readFile(join(out, "metrics", "pilot-real.json"), "utf-8")) as {
			arms: Record<string, { counts: Record<string, number> }>;
		};
		expect(report.arms.E2!.counts.plan_unavailable).toBe(3);
		expect(report.arms.E2!.counts.not_executed).toBe(0);
	});

	it("counts an E2 case the budget refused as not_executed", async () => {
		// The archived R1 run: three valid plans, P_EN_01's E0/E1 refused.
		const out = join(dir, "r1");
		const result = await runMetrics("pilot-real-r1", "docs/e5/E5.2-B2-B3-Pilot-P3-R1/assets/runs/pilot-real-r1", "docs/e5/E5.2-B2-B3-Pilot-P3-R1/assets/call-ledger/pilot-real-r1", out);
		expect(result.code).toBe(0);
		const report = JSON.parse(await readFile(join(out, "metrics", "pilot-real-r1.json"), "utf-8")) as {
			arms: Record<string, { counts: Record<string, number> }>;
		};
		expect(report.arms.E1!.counts.not_executed).toBe(1);
		expect(report.arms.E1!.counts.plan_unavailable).toBe(0);
		expect(report.arms.E2!.counts.plan_unavailable).toBe(0);
		expect(report.arms.E2!.counts.executed_valid).toBe(3);
	});

	it("a missing row is still a false negative for its class", () => {
		const predictions: Prediction[] = [
			{ case_id: "A", gold: "misconception_present", predicted: null, outcome: "plan_unavailable" },
			{ case_id: "B", gold: "misconception_present", predicted: null, outcome: "not_executed" },
		];
		const report = computeMetrics(predictions, [
			{ case_id: "A", gold: "misconception_present" },
			{ case_id: "B", gold: "misconception_present" },
			{ case_id: "C", gold: "misconception_present" },
		]);
		expect(report.counts.plan_unavailable).toBe(1);
		expect(report.counts.not_executed).toBe(1);
		expect(report.counts.result_missing).toBe(1);
		expect(report.per_class.misconception_present.support).toBe(3);
		expect(report.per_class.misconception_present.false_negative).toBe(3);
		expect(report.complete).toBe(false);
	});
});

function runMetrics(runId: string, runDir: string, ledgerDir: string, outDir: string): Promise<{ code: number; stdout: string; stderr: string }> {
	return new Promise((yes) => {
		const child = spawn(TSX, [
			METRICS_CLI,
			"--run-id", runId,
			"--dataset", "docs/e5/E5.2-B2-B3-R1/assets/pilot-dataset/pilot.jsonl",
			"--run-dir", runDir,
			"--ledger-dir", ledgerDir,
			"--out-dir", outDir,
		], { cwd: ROOT, env: { ...process.env }, shell: process.platform === "win32" });
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk) => { stdout += String(chunk); });
		child.stderr.on("data", (chunk) => { stderr += String(chunk); });
		child.on("close", (code) => yes({ code: code ?? -1, stdout, stderr }));
	});
}

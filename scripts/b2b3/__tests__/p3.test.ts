import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	buildRequestBody,
	loadExecutionConfig,
	sentParameters,
	validateExecutionConfig,
} from "../config.js";
import { changedBindingFields, type ExecutionAuthorization } from "../authorization.js";
import { CallLedger, CostLimitExceededError } from "../ledger.js";
import { isFreeTierExhausted, FREE_TIER_EXHAUSTED_CODE, type ProviderResponseRecord } from "../response.js";
import { runExperiment, type RunOptions } from "../runner.js";
import { computeSourceManifest } from "../source-manifest.js";
import { sha256 } from "../hash.js";
import { testConfig } from "./config-fixture.js";
import { startMockProvider, type MockProvider } from "./mock-provider.js";

/**
 * E5.2-B2-B3-Pilot-P3 — the thinking-budget and free-quota adaptations.
 *
 * Offline only: a local mock provider, no real endpoint, no credential.
 */

const ROOT = resolve(process.cwd());
const P3 = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P3", "assets");
const PILOT_DATASET = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "pilot-dataset", "pilot.jsonl");
const PILOT_ANNOTATIONS = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot", "assets", "annotations", "pilot-annotations.jsonl");
const PHASE_ZERO = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "semantic-isolation", "isolation.json");

let dir: string;
let provider: MockProvider | null = null;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "b2b3p3-"));
});

afterEach(async () => {
	await provider?.close();
	provider = null;
	await rm(dir, { recursive: true, force: true });
});

async function readJsonl<T>(path: string): Promise<T[]> {
	return (await readFile(path, "utf-8")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as T);
}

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
	const rows = await readJsonl<{ case_id: string; final_label: string }>(PILOT_ANNOTATIONS);
	const path = join(dir, `pilot-annotations-${Math.random().toString(36).slice(2)}.jsonl`);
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
	maxCalls?: number;
	costLimit?: number;
	maxTokens?: number;
	configOverrides?: Parameters<typeof testConfig>[0];
}

interface LiveFixture {
	options: RunOptions;
	configPath: string;
	authorizationPath: string;
	costPath: string;
}

async function liveFixture(options: FixtureOptions): Promise<LiveFixture> {
	process.env.B2B3_TEST_KEY = "test";
	const annotationsPath = await pilotAnnotations();
	const datasetRaw = await readFile(PILOT_DATASET, "utf-8");
	const annotationsRaw = await readFile(annotationsPath, "utf-8");
	const configPath = join(dir, `config-${options.runId}.json`);
	await writeFile(configPath, JSON.stringify(testConfig({ base_url: provider!.url, ...options.configOverrides })), "utf-8");
	const configRaw = await readFile(configPath, "utf-8");
	const costPath = join(dir, `cost-${options.runId}.json`);
	await writeFile(costPath, JSON.stringify({
		conservative_max_cost: options.costLimit ?? 5,
		conservative_max_tokens: options.maxTokens ?? 1_000_000,
		currency: "USD",
	}), "utf-8");
	const costRaw = await readFile(costPath, "utf-8");
	const manifest = await computeSourceManifest(ROOT);
	const runDir = join(dir, "runs", options.runId);
	const ledgerDir = join(dir, "ledger", options.runId);
	const authorizationPath = join(dir, `authorization-${options.runId}.json`);
	await writeFile(authorizationPath, JSON.stringify({
		authorization_version: "v2",
		authorization_id: `p3-${options.runId}`,
		experiment_id: "E52-B2B3-P3-TEST",
		authorization_status: "approved",
		approved_by: "p3-test",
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
		approved_max_calls: options.maxCalls ?? 12,
		approved_cost_limit: options.costLimit ?? 5,
		approved_max_tokens: options.maxTokens ?? 1_000_000,
		cost_limit_enforcement: "per-request token and cost reservation, checked before each request",
		cost_verification_sha256: sha256(costRaw),
	}), "utf-8");
	return {
		configPath,
		authorizationPath,
		costPath,
		options: {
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
		},
	};
}

// ---------------------------------------------------------------------------
// F01: thinking_budget is validated and sent
// ---------------------------------------------------------------------------
describe("F01: thinking_budget is sent as a top-level parameter", () => {
	// A full 12-call run takes ~1s alone and longer under the whole suite's
	// parallel load; the default 5s budget is too tight for it.
	it("sends thinking_budget alongside max_completion_tokens", { timeout: 30_000 }, async () => {
		provider = await startMockProvider();
		const fixture = await liveFixture({
			runId: "p3-f01",
			configOverrides: { max_completion_tokens: 3000, extra: { thinking_budget: 1024, parameter_status: {
				temperature: "not_sent", top_p: "not_sent", seed: "not_sent", thinking_budget: "sent",
			} } },
		});
		await runExperiment(fixture.options);
		expect(provider.requests.length).toBe(12);
		for (const request of provider.requests) {
			expect(request.body.thinking_budget).toBe(1024);
			expect(request.body.max_completion_tokens).toBe(3000);
			expect("reasoning_effort" in request.body).toBe(false);
			expect("max_tokens" in request.body).toBe(false);
		}
	});

	it("refuses thinking_budget that is not smaller than max_completion_tokens", () => {
		const equal = validateExecutionConfig(testConfig({ extra: { thinking_budget: 2000, parameter_status: { thinking_budget: "sent" } } }));
		expect(equal.ok).toBe(false);
		if (!equal.ok) expect(equal.problems.map((item) => item.field)).toContain("thinking_budget");

		const larger = validateExecutionConfig(testConfig({ max_completion_tokens: 1000, extra: { thinking_budget: 1024, parameter_status: { thinking_budget: "sent" } } }));
		expect(larger.ok).toBe(false);
	});

	it("refuses reasoning_effort, which the provider cannot combine with thinking_budget", () => {
		const result = validateExecutionConfig(testConfig({ extra: { reasoning_effort: "high" } }));
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.problems.map((item) => item.field)).toContain("reasoning_effort");
	});

	it("accepts thinking_budget = null only when declared not_sent", () => {
		const undeclared = validateExecutionConfig(testConfig({ extra: { thinking_budget: null, parameter_status: { temperature: "not_sent", top_p: "not_sent", seed: "not_sent" } } }));
		expect(undeclared.ok).toBe(false);
		if (!undeclared.ok) expect(undeclared.problems.map((item) => item.field)).toContain("parameter_status.thinking_budget");
	});

	it("records thinking_budget in the sent parameters", () => {
		const loaded = validateExecutionConfig(testConfig({ extra: { thinking_budget: 1024, parameter_status: { thinking_budget: "sent" } } }));
		expect(loaded.ok).toBe(true);
		if (!loaded.ok) return;
		expect(sentParameters(loaded.config).thinking_budget).toBe(1024);
		expect(buildRequestBody(loaded.config, "p").thinking_budget).toBe(1024);
	});
});

// ---------------------------------------------------------------------------
// F02: plan generation and all three arms share the same thinking parameters
// ---------------------------------------------------------------------------
describe("F02: one parameter set across plan, E0, E1 and E2", () => {
	it("sends the same thinking_budget everywhere", { timeout: 30_000 }, async () => {
		provider = await startMockProvider();
		const fixture = await liveFixture({
			runId: "p3-f02",
			configOverrides: { max_completion_tokens: 3000, extra: { thinking_budget: 1024, parameter_status: { thinking_budget: "sent" } } },
		});
		await runExperiment(fixture.options);
		const kinds = new Set(provider.requests.map((item) => item.kind));
		expect(kinds).toEqual(new Set(["plan", "e0", "e1", "e2"]));
		const signature = (body: Record<string, unknown>) => JSON.stringify({
			model: body.model,
			max_completion_tokens: body.max_completion_tokens,
			thinking_budget: body.thinking_budget,
			stream: body.stream,
		});
		expect(new Set(provider.requests.map((item) => signature(item.body))).size).toBe(1);
	});
});

// ---------------------------------------------------------------------------
// F03: free-tier exhaustion stops the run
// ---------------------------------------------------------------------------
describe("F03: AllocationQuota.FreeTierOnly stops the run", () => {
	const record = (status: number, body: string): ProviderResponseRecord => ({
		call_id: "call_00001", logical_task_id: "score:C:E0:0", requested_model_id: "qwen4-max",
		returned_model_id: null, model_version: null, status: "error", finish_reason: `http_${status}`,
		http_status: status, error_type: "http_error", raw_response_text: body,
		input_tokens: null, output_tokens: null, latency_ms: 10, request_parameters: {}, saved_at: "",
	});

	it("recognises the code only on a 403", () => {
		expect(isFreeTierExhausted(record(403, `{"code":"${FREE_TIER_EXHAUSTED_CODE}"}`))).toBe(true);
		expect(isFreeTierExhausted(record(429, `{"code":"${FREE_TIER_EXHAUSTED_CODE}"}`))).toBe(false);
		expect(isFreeTierExhausted(record(403, "{\"code\":\"Other\"}"))).toBe(false);
	});

	it("stops after the first 403 free-tier reply and sends no more requests", async () => {
		provider = await startMockProvider({ statusAt: new Map([[1, 403]]), errorBodyAt: new Map([[1, JSON.stringify({ code: FREE_TIER_EXHAUSTED_CODE, message: "free tier exhausted" })]]) });
		const fixture = await liveFixture({ runId: "p3-f03" });
		const summary = await runExperiment(fixture.options);
		expect(summary.stopped).toContain("free tier exhausted");
		expect(provider.requests.length).toBe(1);
	});
});

// ---------------------------------------------------------------------------
// F04: the token ceiling stops a request before it is sent
// ---------------------------------------------------------------------------
describe("F04: the free-quota token ceiling is enforced in the ledger", () => {
	it("refuses a reservation that would exceed the token ceiling", async () => {
		const loaded = validateExecutionConfig(testConfig());
		expect(loaded.ok).toBe(true);
		if (!loaded.ok) return;
		const ledger = await CallLedger.open({ dir: join(dir, "ledger-token"), runId: "f04", maxCalls: 12, maxTokens: 1000 });
		await expect(ledger.reserve({
			stage: "pilot", case_id: "C", question_id: "Q", target_id: "T", arm: "E0", call_type: "scoring",
			repeat_index: 0, retry_index: 0, request_sha256: "h", plan_sha256: null,
			provider_id: "mock", model_id: "mock-model", finish_reason: null,
			input_tokens: null, output_tokens: null, latency_ms: null,
			reserved_input_tokens: 600, reserved_output_tokens: 600,
		})).rejects.toThrow(CostLimitExceededError);
	});

	it("counts reservations cumulatively and never releases them", async () => {
		const ledger = await CallLedger.open({ dir: join(dir, "ledger-token-2"), runId: "f04b", maxCalls: 12, maxTokens: 3000 });
		const entry = {
			stage: "pilot", case_id: "C", question_id: "Q", target_id: "T", arm: "E0" as const, call_type: "scoring" as const,
			repeat_index: 0, retry_index: 0, request_sha256: "h", plan_sha256: null,
			provider_id: "mock", model_id: "mock-model", finish_reason: null,
			input_tokens: null, output_tokens: null, latency_ms: null,
			reserved_input_tokens: 1000, reserved_output_tokens: 1000,
		};
		await ledger.reserve(entry);
		expect(await ledger.reservedTokens()).toBe(2000);
		// A second reservation would exceed 3000; the ledger refuses it before
		// the row is written, and the first reservation is not released.
		await expect(ledger.reserve(entry)).rejects.toThrow(/free-quota token budget/u);
		expect(await ledger.reservedTokens()).toBe(2000);
	});

	it("stops a pilot run whose token ceiling is below one call, and persists the stop", async () => {
		provider = await startMockProvider();
		const fixture = await liveFixture({ runId: "p3-f04", maxTokens: 100 });
		// The refusal still throws (existing contract), but the stop is saved
		// first and the task is marked `not_issued` rather than `reserved`.
		await expect(runExperiment(fixture.options)).rejects.toThrow(/free-quota token budget/u);
		expect(provider.requests.length).toBe(0);
		const stop = JSON.parse(await readFile(join(fixture.options.runDir, "stopped.json"), "utf-8")) as {
			reason: string;
			task_id?: string | null;
		};
		expect(stop.reason).toMatch(/free-quota token budget/u);
		expect(stop.task_id).toBe("plan:P_Q_PY_01");
		const task = JSON.parse(await readFile(join(fixture.options.runDir, "tasks", "plan_P_Q_PY_01.json"), "utf-8")) as {
			state: string;
			call_id: string | null;
		};
		// Not issued, not charged: distinct from `outcome_unknown`.
		expect(task.state).toBe("not_issued");
		expect(task.call_id).toBeNull();
		expect((await readFile(join(fixture.options.ledgerDir, "ledger.jsonl"), "utf-8").catch(() => "")).trim()).toBe("");
	});

	it("refuses a run whose verified token reservation exceeds the approval", async () => {
		provider = await startMockProvider();
		const fixture = await liveFixture({ runId: "p3-f04-approval", maxTokens: 5000 });
		// The approval carries a smaller token ceiling than the document.
		const auth = JSON.parse(await readFile(fixture.authorizationPath, "utf-8")) as Record<string, unknown>;
		await writeFile(fixture.authorizationPath, JSON.stringify({ ...auth, approved_max_tokens: 100 }), "utf-8");
		await expect(runExperiment(fixture.options)).rejects.toThrow(/FREE_QUOTA_NOT_VERIFIED/u);
		expect(provider.requests.length).toBe(0);
	});

	it("treats a changed approved_max_tokens as a binding change", () => {
		const base = {
			authorization_version: "v2", authorization_id: "a", experiment_id: "e", authorization_status: "approved" as const,
			approved_by: "r", approved_at: "2026-12-14T00:00:00.000Z", approved_stages: ["pilot"], run_id: "run",
			canonical_run_directory: "d:/run", canonical_ledger_directory: "d:/ledger",
			phase_zero_evidence_sha256: "pz", experiment_source_commit: "c", experiment_source_tree: "t",
			experiment_source_manifest_sha256: "m", dataset_sha256: "d", annotation_records_sha256: "a",
			experiment_config_sha256: "cfg", provider_id: "p", model_id: "m", approved_max_calls: 12,
			approved_cost_limit: 5, cost_limit_enforcement: "x", cost_verification_sha256: "cv",
			approved_max_tokens: 900000,
		} satisfies ExecutionAuthorization;
		expect(changedBindingFields(base, { ...base, approved_max_tokens: 1_000_000 }).map((item) => item.field)).toEqual(["approved_max_tokens"]);
	});
});

// ---------------------------------------------------------------------------
// F05: the P3 config and estimate
// ---------------------------------------------------------------------------
describe("F05: the P3 config is valid and the free-quota budget holds", () => {
	it("loads the P3 config with thinking_budget 1024", async () => {
		const loaded = await loadExecutionConfig(join(P3, "configurations", "pilot-execution-config.json"));
		expect(loaded.ok).toBe(true);
		if (!loaded.ok) return;
		expect(loaded.config.model_id).toBe("qwen4-max");
		expect(loaded.config.max_completion_tokens).toBe(3000);
		expect(loaded.config.thinking_budget).toBe(1024);
		expect(loaded.config.pricing.currency).toBe("CNY");
		expect(loaded.config.pricing.input_price).toBe(10);
		expect(loaded.config.pricing.output_price).toBe(30);
	});

	it("the cost verification keeps pilot + main under 900k tokens", async () => {
		const document = JSON.parse(await readFile(join(P3, "authorization", "pilot-cost-verification.json"), "utf-8")) as {
			conservative_max_tokens: number;
			conservative_max_cost: number;
			free_quota: { combined_reserved_tokens: number; reserved_budget_tokens: number; safety_margin_tokens: number; within_budget: boolean };
		};
		expect(document.free_quota.within_budget).toBe(true);
		expect(document.free_quota.combined_reserved_tokens).toBeLessThanOrEqual(document.free_quota.reserved_budget_tokens);
		expect(document.free_quota.safety_margin_tokens).toBe(100_000);
		// The theoretical cost is not zero just because a free quota exists.
		expect(document.conservative_max_cost).toBeGreaterThan(0);
	});
});

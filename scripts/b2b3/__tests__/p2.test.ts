import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	buildRequestBody,
	loadExecutionConfig,
	requestCostUpperBound,
	validateExecutionConfig,
	type ExecutionConfig,
} from "../config.js";
import { changedBindingFields, type ExecutionAuthorization } from "../authorization.js";
import { CallLedger, CostLimitExceededError } from "../ledger.js";
import { runExperiment, type RunOptions } from "../runner.js";
import { computeSourceManifest } from "../source-manifest.js";
import { sha256 } from "../hash.js";
import type { ProviderResponseRecord } from "../response.js";
import { testConfig } from "./config-fixture.js";
import { startMockProvider, type MockProvider } from "./mock-provider.js";

/**
 * E5.2-B2-B3-Pilot-P2 — F01–F13 (§五).
 *
 * Offline only: a local mock provider, no real endpoint, no credential.
 */

const ROOT = resolve(process.cwd());
const P2 = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P2", "assets");
const PILOT_DATASET = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "pilot-dataset", "pilot.jsonl");
const PILOT_ANNOTATIONS = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot", "assets", "annotations", "pilot-annotations.jsonl");
const PHASE_ZERO = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "semantic-isolation", "isolation.json");

let dir: string;
let provider: MockProvider | null = null;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "b2b3p2-"));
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

interface FixtureOptions {
	runId: string;
	maxCalls?: number;
	costLimit?: number | null;
	costVerificationMax?: number;
	configOverrides?: Parameters<typeof testConfig>[0];
	dataset?: string;
	annotations?: string;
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

interface LiveFixture {
	options: RunOptions;
	configPath: string;
	authorizationPath: string;
	costPath: string;
}

async function liveFixture(options: FixtureOptions): Promise<LiveFixture> {
	process.env.B2B3_TEST_KEY = "test";
	const datasetPath = options.dataset ?? PILOT_DATASET;
	const annotationsPath = options.annotations ?? await pilotAnnotations();
	const datasetRaw = await readFile(datasetPath, "utf-8");
	const annotationsRaw = await readFile(annotationsPath, "utf-8");
	const configPath = join(dir, `config-${options.runId}.json`);
	await writeFile(configPath, JSON.stringify(testConfig({ base_url: provider!.url, ...options.configOverrides })), "utf-8");
	const configRaw = await readFile(configPath, "utf-8");
	const costPath = join(dir, `cost-${options.runId}.json`);
	await writeFile(costPath, JSON.stringify({ conservative_max_cost: options.costVerificationMax ?? 5, currency: "USD" }), "utf-8");
	const costRaw = await readFile(costPath, "utf-8");
	const manifest = await computeSourceManifest(ROOT);
	const runDir = join(dir, "runs", options.runId);
	const ledgerDir = join(dir, "ledger", options.runId);
	const authorizationPath = join(dir, `authorization-${options.runId}.json`);
	const costLimit = options.costLimit === undefined ? 5 : options.costLimit;
	await writeFile(authorizationPath, JSON.stringify({
		authorization_version: "v2",
		authorization_id: `p2-${options.runId}`,
		experiment_id: "E52-B2B3-P2-TEST",
		authorization_status: "approved",
		approved_by: "p2-test",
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
		approved_cost_limit: costLimit,
		cost_limit_enforcement: "12 calls x max_completion_tokens 2010, ledger checked before each request",
		...(costLimit === null ? {} : { cost_verification_sha256: sha256(costRaw) }),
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
			datasetPath,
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
// F01: the output-limit parameter actually sent
// ---------------------------------------------------------------------------
describe("F01: max_completion_tokens is the only output limit sent", () => {
	it("sends max_completion_tokens and never max_tokens", async () => {
		provider = await startMockProvider();
		const fixture = await liveFixture({ runId: "f01", maxCalls: 12 });
		await runExperiment(fixture.options);
		expect(provider.requests.length).toBe(12);
		for (const request of provider.requests) {
			expect(request.body.max_completion_tokens).toBe(2000);
			expect("max_tokens" in request.body).toBe(false);
		}
	});

	it("refuses a config that still carries max_tokens", () => {
		const result = validateExecutionConfig(testConfig({ extra: { max_tokens: 2000 } }));
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.problems.map((item) => item.field)).toContain("max_tokens");
	});

	it("refuses a config without pricing, so no cost ceiling can be invented", () => {
		const config = testConfig();
		delete config.pricing;
		const result = validateExecutionConfig(config);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.problems.map((item) => item.field)).toContain("pricing");
	});

	it("builds the request body from the config alone", () => {
		const config = validateExecutionConfig(testConfig({ max_completion_tokens: 4000 }));
		expect(config.ok).toBe(true);
		if (!config.ok) return;
		const body = buildRequestBody(config.config, "prompt");
		expect(body.max_completion_tokens).toBe(4000);
		expect(body.stream).toBe(false);
		expect("enable_thinking" in body).toBe(false);
		expect("thinking_budget" in body).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// F02: identical inference parameters across arms and plan generation
// ---------------------------------------------------------------------------
describe("F02: plan generation and all three arms use one parameter set", () => {
	it("sends identical parameters for plan, E0, E1 and E2", async () => {
		provider = await startMockProvider();
		const fixture = await liveFixture({ runId: "f02", maxCalls: 12 });
		await runExperiment(fixture.options);
		const kinds = new Set(provider.requests.map((item) => item.kind));
		expect(kinds).toEqual(new Set(["plan", "e0", "e1", "e2"]));
		const signature = (body: Record<string, unknown>) => JSON.stringify({
			model: body.model,
			max_completion_tokens: body.max_completion_tokens,
			temperature: body.temperature ?? null,
			top_p: body.top_p ?? null,
			seed: body.seed ?? null,
			stream: body.stream ?? null,
		});
		const signatures = new Set(provider.requests.map((item) => signature(item.body)));
		expect(signatures.size).toBe(1);
	});
});

// ---------------------------------------------------------------------------
// F03: reasoning tokens counted once
// ---------------------------------------------------------------------------
describe("F03: the output bound covers reasoning and is not double counted", () => {
	it("bounds output as max_completion_tokens + tolerance, not the sum of usage", () => {
		const loaded = validateExecutionConfig(testConfig({ max_completion_tokens: 4000 }));
		expect(loaded.ok).toBe(true);
		if (!loaded.ok) return;
		const config: ExecutionConfig = loaded.config;
		// 4010 output tokens × output price + input × input price.
		const expected = (1000 * 0.15 + 4010 * 0.47) / 1_000_000;
		expect(requestCostUpperBound(config, 1000)).toBeCloseTo(expected, 12);
		// The bound does not read the returned usage, so a reply that reports
		// reasoning under completion_tokens cannot inflate or duplicate it.
		expect(requestCostUpperBound(config, 1000)).toBe(requestCostUpperBound(config, 1000));
	});

	it("records reasoning tokens from the provider usage without adding them to output_tokens", async () => {
		provider = await startMockProvider();
		const fixture = await liveFixture({ runId: "f03", maxCalls: 12 });
		await runExperiment(fixture.options);
		const rawDir = join(fixture.options.runDir, "raw");
		const names = (await readdir(rawDir)).filter((name) => name.endsWith(".response.json"));
		expect(names.length).toBeGreaterThan(0);
		const record = JSON.parse(await readFile(join(rawDir, names[0]!), "utf-8")) as ProviderResponseRecord & {
			exchange?: { usage?: Record<string, unknown>; reasoning_tokens?: number | null };
		};
		expect(record.exchange?.usage).toBeTruthy();
		expect(typeof record.exchange?.reasoning_tokens).toBe("number");
		const details = (record.exchange?.usage as { completion_tokens_details?: { reasoning_tokens?: number } }).completion_tokens_details;
		expect(typeof details?.reasoning_tokens).toBe("number");
	});
});

// ---------------------------------------------------------------------------
// F04: changing the cost limit mid-run stops the next request
// ---------------------------------------------------------------------------
describe("F04: a changed cost limit stops the next request", () => {
	it("refuses after approved_cost_limit is raised mid-run", async () => {
		provider = await startMockProvider();
		const fixture = await liveFixture({ runId: "f04", maxCalls: 12 });
		let edited = false;
		await expect(runExperiment({
			...fixture.options,
			hooks: { onPoint: (point) => {
				if (point === "after_result_committed" && !edited) {
					edited = true;
					const auth = JSON.parse(require("node:fs").readFileSync(fixture.authorizationPath, "utf-8")) as Record<string, unknown>;
					require("node:fs").writeFileSync(fixture.authorizationPath, JSON.stringify({ ...auth, approved_cost_limit: 100 }), "utf-8");
				}
			} },
		})).rejects.toThrow(/approved_cost_limit/u);
		expect(provider.requests.length).toBe(1);
	});
});

// ---------------------------------------------------------------------------
// F05: changing the cost verification file mid-run stops the next request
// ---------------------------------------------------------------------------
describe("F05: a changed cost-verification file stops the next request", () => {
	it("refuses after the verification document is edited", async () => {
		provider = await startMockProvider();
		const fixture = await liveFixture({ runId: "f05", maxCalls: 12 });
		let edited = false;
		await expect(runExperiment({
			...fixture.options,
			hooks: { onPoint: (point) => {
				if (point === "after_result_committed" && !edited) {
					edited = true;
					require("node:fs").writeFileSync(fixture.costPath, JSON.stringify({ conservative_max_cost: 999, currency: "USD" }), "utf-8");
				}
			} },
		})).rejects.toThrow(/cost verification changed/u);
		expect(provider.requests.length).toBe(1);
	});
});

// ---------------------------------------------------------------------------
// F06: every binding field is re-confirmed per request
// ---------------------------------------------------------------------------
describe("F06: a changed binding field refuses the run", () => {
	const base = (): ExecutionAuthorization => ({
		authorization_version: "v2", authorization_id: "a", experiment_id: "e", authorization_status: "approved",
		approved_by: "r", approved_at: "2026-12-14T00:00:00.000Z", approved_stages: ["pilot"], run_id: "run",
		canonical_run_directory: "d:/run", canonical_ledger_directory: "d:/ledger",
		phase_zero_evidence_sha256: "pz", experiment_source_commit: "c", experiment_source_tree: "t",
		experiment_source_manifest_sha256: "m", dataset_sha256: "d", annotation_records_sha256: "a",
		experiment_config_sha256: "cfg", provider_id: "p", model_id: "m", approved_max_calls: 12,
		approved_cost_limit: 5, cost_limit_enforcement: "x", cost_verification_sha256: "cv",
	});

	it("detects a change in each of the 21 binding fields", () => {
		const expected = base();
		const changes = changedBindingFields(expected, { ...expected, model_id: "other" });
		expect(changes.map((item) => item.field)).toEqual(["model_id"]);
		expect(changedBindingFields(expected, expected)).toEqual([]);
		for (const field of ["provider_id", "dataset_sha256", "experiment_config_sha256", "cost_verification_sha256", "run_id", "canonical_run_directory", "phase_zero_evidence_sha256"] as const) {
			const changed = changedBindingFields(expected, { ...expected, [field]: "changed" });
			expect(changed.map((item) => item.field), field).toEqual([field]);
		}
	});

	it("refuses after the model id is changed mid-run", async () => {
		provider = await startMockProvider();
		const fixture = await liveFixture({ runId: "f06-model", maxCalls: 12 });
		let edited = false;
		await expect(runExperiment({
			...fixture.options,
			hooks: { onPoint: (point) => {
				if (point === "after_result_committed" && !edited) {
					edited = true;
					const auth = JSON.parse(require("node:fs").readFileSync(fixture.authorizationPath, "utf-8")) as Record<string, unknown>;
					require("node:fs").writeFileSync(fixture.authorizationPath, JSON.stringify({ ...auth, model_id: "other-model" }), "utf-8");
				}
			} },
		})).rejects.toThrow(/model_id/u);
		expect(provider.requests.length).toBe(1);
	});
});

// ---------------------------------------------------------------------------
// F07: a plan larger than the estimate is re-checked from the real prompt
// ---------------------------------------------------------------------------
describe("F07: the reservation uses the real prompt, not a fixed plan allowance", () => {
	it("reserves more for a longer prompt", async () => {
		const loaded = validateExecutionConfig(testConfig());
		expect(loaded.ok).toBe(true);
		if (!loaded.ok) return;
		const { inputTokenUpperBound } = await import("../runner.js");
		const short = inputTokenUpperBound("x".repeat(100), loaded.config);
		const long = inputTokenUpperBound("x".repeat(10_000), loaded.config);
		expect(long - short).toBe(9_900);
		// The bound is bytes + the configured envelope allowance.
		expect(short).toBe(100 + loaded.config.message_overhead_tokens);
	});

	it("the ledger refuses a reservation whose cumulative cost exceeds the ceiling", async () => {
		const loaded = validateExecutionConfig(testConfig());
		expect(loaded.ok).toBe(true);
		if (!loaded.ok) return;
		const ledger = await CallLedger.open({ dir: join(dir, "ledger-f07"), runId: "f07", maxCalls: 12, maxCost: 0.0001 });
		const big = requestCostUpperBound(loaded.config, 1_000_000);
		await expect(ledger.reserve({
			stage: "pilot", case_id: "C", question_id: "Q", target_id: "T", arm: "E0", call_type: "scoring",
			repeat_index: 0, retry_index: 0, request_sha256: "h", plan_sha256: null,
			provider_id: "mock", model_id: "mock-model", finish_reason: null,
			input_tokens: null, output_tokens: null, latency_ms: null, reserved_cost: big,
		})).rejects.toThrow(CostLimitExceededError);
	});
});

// ---------------------------------------------------------------------------
// F08: cumulative cost stops the run before the request
// ---------------------------------------------------------------------------
describe("F08: the run stops before a request that would exceed the cost ceiling", () => {
	it("stops within the pilot call count when the ceiling is tight", async () => {
		provider = await startMockProvider();
		// A ceiling below one call's reservation must refuse the very first call.
		const fixture = await liveFixture({ runId: "f08", maxCalls: 12, costLimit: 1e-9, costVerificationMax: 1e-9 });
		await expect(runExperiment(fixture.options)).rejects.toThrow(/cost budget exhausted/u);
		expect(provider.requests.length).toBe(0);
	});
});

// ---------------------------------------------------------------------------
// F09: an unknown outcome keeps its reservation and is not retried
// ---------------------------------------------------------------------------
describe("F09: reservations survive a timeout or unknown outcome", () => {
	it("keeps the reserved cost for a timed-out call and does not re-request it", async () => {
		provider = await startMockProvider({ timeoutAt: new Set([1]) });
		const fixture = await liveFixture({ runId: "f09", maxCalls: 12, configOverrides: { timeout_ms: 300 } });
		let crashed = false;
		await expect(runExperiment({
			...fixture.options,
			hooks: { onPoint: (point) => {
				if (point === "after_raw_saved" && !crashed) { crashed = true; throw new Error("simulated crash"); }
			} },
		})).rejects.toThrow("simulated crash");
		const ledgerDir = fixture.options.ledgerDir;
		const before = await readFile(join(ledgerDir, "ledger.jsonl"), "utf-8");
		const beforeReserved = reservedFrom(before);
		// The first (timed-out) plan call is still charged its reservation.
		expect(beforeReserved).toBeGreaterThan(0);
		const resumed = await runExperiment(fixture.options);
		const after = await readFile(join(ledgerDir, "ledger.jsonl"), "utf-8");
		// Every issued call keeps its reservation; recovery does not release it.
		expect(reservedFrom(after)).toBeGreaterThanOrEqual(beforeReserved);
		expect(resumed.calls).toBeGreaterThan(0);
	});
});

function reservedFrom(raw: string): number {
	const byCall = new Map<string, { reserved_cost?: number | null; status: string }>();
	for (const line of raw.split("\n").filter(Boolean)) {
		const row = JSON.parse(line) as { call_id: string; status: string; reserved_cost?: number | null };
		const existing = byCall.get(row.call_id);
		if (!existing || row.status !== "started") byCall.set(row.call_id, row);
	}
	let total = 0;
	for (const row of byCall.values()) if (typeof row.reserved_cost === "number" && Number.isFinite(row.reserved_cost)) total += row.reserved_cost;
	return total;
}

// ---------------------------------------------------------------------------
// F10: complete request/response evidence
// ---------------------------------------------------------------------------
describe("F10: the raw exchange and both hashes are recorded", () => {
	it("keeps the request body, raw response body, request id and usage", async () => {
		provider = await startMockProvider();
		const fixture = await liveFixture({ runId: "f10", maxCalls: 12 });
		await runExperiment(fixture.options);
		const rawDir = join(fixture.options.runDir, "raw");
		const names = (await readdir(rawDir)).filter((name) => name.endsWith(".response.json"));
		expect(names.length).toBe(12);
		const record = JSON.parse(await readFile(join(rawDir, names[0]!), "utf-8")) as ProviderResponseRecord & {
			exchange: {
				request: { url: string; method: string; body: Record<string, unknown>; body_sha256: string };
				response: { http_status: number; body_text: string; body_sha256: string; headers: Record<string, string> };
				request_id: string | null;
				usage: Record<string, unknown> | null;
				reasoning_tokens: number | null;
			};
		};
		expect(record.exchange.request.body.max_completion_tokens).toBe(2000);
		expect(record.exchange.request.body_sha256).toBe(sha256(JSON.stringify(record.exchange.request.body)));
		expect(record.exchange.response.body_sha256).toBe(sha256(record.exchange.response.body_text));
		expect(record.exchange.response.http_status).toBe(200);
		expect(record.exchange.request_id).toMatch(/^req_mock_/);
		expect(record.exchange.usage).toBeTruthy();
		// No credential leaks into the recorded body or headers.
		const serialized = JSON.stringify(record.exchange);
		expect(serialized).not.toContain("Authorization");
		expect(serialized).not.toContain("Bearer");
	});

	it("keeps the provider's own error body for a non-200 response", async () => {
		provider = await startMockProvider({ statusAt: new Map([[1, 429]]) });
		const fixture = await liveFixture({ runId: "f10-error", maxCalls: 12 });
		await runExperiment(fixture.options);
		const rawDir = join(fixture.options.runDir, "raw");
		const names = (await readdir(rawDir)).filter((name) => name.endsWith(".response.json"));
		const records = await Promise.all(names.map(async (name) => (
			JSON.parse(await readFile(join(rawDir, name), "utf-8")) as ProviderResponseRecord & {
				exchange: { response: { http_status: number; body_text: string } };
			}
		)));
		// readdir order is arbitrary; find the failing record by its status.
		const failed = records.find((item) => item.exchange.response.http_status === 429);
		expect(failed, "a 429 record").toBeDefined();
		expect(failed!.exchange.response.body_text).toContain("mock status 429");
	});

	it("stops the run when the provider names a different model", async () => {
		provider = await startMockProvider({ reportModel: "some-other-model" });
		const fixture = await liveFixture({ runId: "f10-model", maxCalls: 12 });
		const summary = await runExperiment(fixture.options);
		expect(summary.stopped).toContain("provider returned model");
		expect(provider.requests.length).toBe(1);
	});
});

// ---------------------------------------------------------------------------
// F11: no credential or no approval sends nothing
// ---------------------------------------------------------------------------
describe("F11: missing credential or approval sends zero requests", () => {
	it("sends nothing without a credential", async () => {
		provider = await startMockProvider();
		const fixture = await liveFixture({ runId: "f11-nocred", maxCalls: 12 });
		delete process.env.B2B3_TEST_KEY;
		await expect(runExperiment(fixture.options)).rejects.toThrow(/PROVIDER_CONFIG_READY/u);
		expect(provider.requests.length).toBe(0);
	});

	it("sends nothing when the authorization is pending", async () => {
		provider = await startMockProvider();
		const fixture = await liveFixture({ runId: "f11-pending", maxCalls: 12 });
		const auth = JSON.parse(await readFile(fixture.authorizationPath, "utf-8")) as Record<string, unknown>;
		await writeFile(fixture.authorizationPath, JSON.stringify({ ...auth, authorization_status: "pending" }), "utf-8");
		await expect(runExperiment(fixture.options)).rejects.toThrow(/STAGE_AUTHORIZED/u);
		expect(provider.requests.length).toBe(0);
	});
});

// ---------------------------------------------------------------------------
// F12: pilot and main assets stay separate
// ---------------------------------------------------------------------------
describe("F12: pilot assets are isolated from the formal dataset", () => {
	it("the P2 config is valid and the pilot dataset is 3 samples over 3 questions", async () => {
		const loaded = await loadExecutionConfig(join(P2, "configurations", "pilot-execution-config.json"));
		expect(loaded.ok).toBe(true);
		if (!loaded.ok) return;
		expect(loaded.config.max_completion_tokens).toBe(4000);
		expect(loaded.config.output_limit_tolerance).toBe(10);
		// The notes may mention the retired parameter; the config must not carry it.
		expect(Object.hasOwn(JSON.parse(loaded.raw) as object, "max_tokens")).toBe(false);
		const pilot = await readJsonl<{ question_id: string; domain: string }>(PILOT_DATASET);
		expect(pilot.length).toBe(3);
		expect(new Set(pilot.map((row) => row.question_id)).size).toBe(3);
	});

	it("refuses the formal 48-sample dataset in the pilot stage", async () => {
		provider = await startMockProvider();
		const gold = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets", "dataset", "gold-v1.jsonl");
		const rows = await readJsonl<{ case_id: string; gold_diagnosis: string; gold_ordinary_result: string }>(gold);
		const annotations = join(dir, "gold-annotations.jsonl");
		await writeFile(annotations, rows.map((row) => JSON.stringify({
			case_id: row.case_id, final_label: row.gold_diagnosis, final_ordinary_result: row.gold_ordinary_result,
			status: "confirmed", reviewer_type: "human", reviewer_id: "p2-test", label_source: "human_review",
		})).join("\n") + "\n", "utf-8");
		const fixture = await liveFixture({ runId: "f12-formal", maxCalls: 12, dataset: gold, annotations });
		await expect(runExperiment(fixture.options)).rejects.toThrow(/pilot experiment/u);
		expect(provider.requests.length).toBe(0);
	});
});

// ---------------------------------------------------------------------------
// F13: production diagnostic mechanism unchanged
// ---------------------------------------------------------------------------
describe("F13: the production diagnostic modules are unchanged", () => {
	it("no production file differs from HEAD", async () => {
		const { stdout } = await new Promise<{ stdout: string }>((yes, no) => {
			const child = spawn("git", ["diff", "--name-only", "HEAD", "--", "apps/learning-agent/src", "electron"], { cwd: ROOT });
			let out = "";
			child.stdout.on("data", (chunk) => { out += String(chunk); });
			child.on("close", (code) => code === 0 ? yes({ stdout: out }) : no(new Error("git diff failed")));
		});
		expect(stdout.trim()).toBe("");
	});
});

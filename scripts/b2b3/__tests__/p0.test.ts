import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { accountTasks } from "../accounting.js";
import { checkCoverage, parseRunRequest } from "../args.js";
import { runExperiment, type RunOptions } from "../runner.js";
import { computeSourceManifest } from "../source-manifest.js";
import { sha256 } from "../hash.js";
import { startMockProvider, type MockProvider, type MockProviderOptions } from "./mock-provider.js";

/**
 * E5.2-B2-B3-Pilot P0 — P01–P13.
 *
 * Every case runs the real runner over a local mock provider with a *strict*
 * 12-call budget, so a recovery path that quietly re-requests is visible as a
 * provider count, not just as a ledger number. P03 and P04 are separate
 * interruption windows: the provider answered but nothing was saved (P03), and
 * the reply was saved but the result was not committed (P04).
 */

const ROOT = resolve(process.cwd());
const DATASET = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "pilot-dataset", "pilot.jsonl");
const PILOT_ANNOTATIONS = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "pilot-dataset", "pilot-annotations.jsonl");

let dir: string;
let provider: MockProvider | null = null;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "b2b3pilot-p0-"));
});

afterEach(async () => {
	await provider?.close();
	provider = null;
	await rm(dir, { recursive: true, force: true });
});

async function startProvider(options: MockProviderOptions = {}): Promise<void> {
	provider = await startMockProvider(options);
}

function canonical(path: string): string {
	return resolve(path).replace(/\\/gu, "/").toLowerCase();
}

interface FixtureOptions {
	runId: string;
	maxCalls?: number;
	stage?: "test" | "pilot" | "main";
	dataset?: string;
	annotations?: string;
	timeoutMs?: number;
	authorizationStatus?: "approved" | "pending" | "revoked";
	costLimit?: number | null;
	costEnforcement?: string | null;
	pilotReferenceLabels?: boolean;
}

/** The R1 pilot set: 3 samples, 3 questions, research-side reference labels. */
async function pilotAnnotations(): Promise<string> {
	const raw = await readFile(PILOT_ANNOTATIONS, "utf-8");
	const lines = raw.trim().split("\n").map((line) => {
		const row = JSON.parse(line) as { case_id: string; final_label: string };
		return JSON.stringify({
			case_id: row.case_id,
			final_label: row.final_label,
			final_ordinary_result: null,
			status: "confirmed",
			label_source: "PILOT_REFERENCE_LABEL",
		});
	});
	const path = join(dir, "pilot-annotations.jsonl");
	await writeFile(path, lines.join("\n") + "\n", "utf-8");
	return path;
}

/** Human-style records for the pilot set, used when a test needs them. */
async function humanAnnotations(source: string): Promise<string> {
	const raw = await readFile(source, "utf-8");
	const lines = raw.trim().split("\n").map((line) => {
		const row = JSON.parse(line) as { case_id: string; gold_diagnosis: string; gold_ordinary_result: string };
		return JSON.stringify({
			case_id: row.case_id,
			final_label: row.gold_diagnosis,
			final_ordinary_result: row.gold_ordinary_result,
			status: "confirmed",
			reviewer_type: "human",
			reviewer_id: "pilot-reviewer",
			label_source: "human_review",
		});
	});
	const path = join(dir, `human-${Math.random().toString(36).slice(2)}.jsonl`);
	await writeFile(path, lines.join("\n") + "\n", "utf-8");
	return path;
}

async function writeFixture(options: FixtureOptions): Promise<{ authPath: string; configPath: string; costPath: string; datasetPath: string; annotationsPath: string; runDir: string; ledgerDir: string }> {
	const datasetPath = options.dataset ?? DATASET;
	const annotationsPath = options.annotations ?? await pilotAnnotations();
	const datasetRaw = await readFile(datasetPath, "utf-8");
	const annotationsRaw = await readFile(annotationsPath, "utf-8");
	const configPath = join(dir, "experiment.json");
	await writeFile(configPath, JSON.stringify({
		config_version: "p1-test",
		experiment_id: "E52-B2B3-PILOT-TEST",
		provider_id: "mock",
		model_id: "mock-model",
		base_url: provider!.url,
		api_key_env: "B2B3_TEST_KEY",
		temperature: null,
		top_p: null,
		seed: null,
		max_tokens: 2000,
		timeout_ms: options.timeoutMs ?? 5000,
		stream: false,
		parameter_status: { temperature: "not_sent", top_p: "not_sent", seed: "not_sent" },
	}), "utf-8");
	const configRaw = await readFile(configPath, "utf-8");
	// §14: the approval is bound to a cost-verification document.
	const costPath = join(dir, "cost.json");
	await writeFile(costPath, JSON.stringify({ conservative_max_cost: 5, currency: "USD" }), "utf-8");
	const costRaw = await readFile(costPath, "utf-8");
	const manifest = await computeSourceManifest(ROOT);
	const runDir = join(dir, "runs", options.runId);
	const ledgerDir = join(dir, "ledger", options.runId);
	const authPath = join(dir, "authorization.json");
	await writeFile(authPath, JSON.stringify({
		authorization_version: "v2",
		authorization_id: `pilot-${options.runId}`,
		experiment_id: "E52-B2B3-PILOT-TEST",
		authorization_status: options.authorizationStatus ?? "approved",
		approved_by: "p0-test",
		approved_at: "2026-12-11T00:00:00.000Z",
		approved_stages: [options.stage ?? "pilot"],
		run_id: options.runId,
		canonical_run_directory: canonical(runDir),
		canonical_ledger_directory: canonical(ledgerDir),
		phase_zero_evidence_sha256: sha256(await readFile(join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "semantic-isolation", "isolation.json"), "utf-8")),
		experiment_source_commit: await git(["rev-parse", "HEAD"]),
		experiment_source_tree: await git(["rev-parse", "HEAD^{tree}"]),
		experiment_source_manifest_sha256: manifest.manifest_sha256,
		dataset_sha256: sha256(datasetRaw),
		annotation_records_sha256: sha256(annotationsRaw),
		experiment_config_sha256: sha256(configRaw),
		provider_id: "mock",
		model_id: "mock-model",
		approved_max_calls: options.maxCalls ?? 12,
		approved_cost_limit: options.costLimit === undefined ? 5 : options.costLimit,
		cost_limit_enforcement: options.costEnforcement === undefined ? "12 calls x max_tokens 2000, checked before each request" : options.costEnforcement,
		cost_verification_sha256: sha256(costRaw),
	}), "utf-8");
	return { authPath, configPath, costPath, datasetPath, annotationsPath, runDir, ledgerDir };
}

async function git(args: string[]): Promise<string> {
	return new Promise((yes, no) => {
		const child = spawn("git", args, { cwd: ROOT });
		let out = "";
		child.stdout.on("data", (chunk) => { out += String(chunk); });
		child.on("close", (code) => code === 0 ? yes(out.trim()) : no(new Error(`git ${args.join(" ")} failed`)));
	});
}

async function optionsFor(fixture: FixtureOptions, extra: Partial<RunOptions> = {}): Promise<RunOptions> {
	process.env.B2B3_TEST_KEY = "test";
	const files = await writeFixture(fixture);
	return {
		root: ROOT,
		provider: "live",
		stage: fixture.stage ?? "pilot",
		runId: fixture.runId,
		runDir: files.runDir,
		ledgerDir: files.ledgerDir,
		datasetPath: files.datasetPath,
		annotationsPath: files.annotationsPath,
		configPath: files.configPath,
		authorizationPath: files.authPath,
		costVerificationPath: files.costPath,
		phaseZeroPath: join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "semantic-isolation", "isolation.json"),
		testSourceIdentity: true,
		pilotReferenceLabels: fixture.pilotReferenceLabels ?? true,
		costLimitVerified: true,
		...extra,
	};
}

const METRICS_CLI = join(ROOT, "scripts", "e52-b2b3-metrics.mts");
const TSX = join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");

function runMetricsCli(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
	return new Promise((yes) => {
		const child = spawn(TSX, [METRICS_CLI, ...args], { cwd: ROOT, env: { ...process.env }, shell: process.platform === "win32" });
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk) => { stdout += String(chunk); });
		child.stderr.on("data", (chunk) => { stderr += String(chunk); });
		child.on("close", (code) => yes({ code: code ?? -1, stdout, stderr }));
	});
}

async function ledgerCalls(ledgerDir: string): Promise<number> {
	const raw = await readFile(join(ledgerDir, "ledger.jsonl"), "utf-8").catch(() => "");
	return new Set(raw.trim().split("\n").filter(Boolean).map((line) => (JSON.parse(line) as { call_id: string }).call_id)).size;
}

describe("P0-01: strict 12-call budget and interruption recovery", () => {
	it("P01: a normal pilot run makes exactly 12 calls", async () => {
		await startProvider();
		const options = await optionsFor({ runId: "p01", maxCalls: 12 });
		const summary = await runExperiment(options);
		expect(summary.calls).toBe(12);
		expect(provider!.requests.length).toBe(12);
		expect(provider!.requests.filter((item) => item.kind === "plan").length).toBe(3);
		expect(summary.accounting.pending_external_calls).toBe(0);
	});

	it("P02: a run stopped after some tasks resumes without exceeding 12 calls", async () => {
		await startProvider();
		const options = await optionsFor({ runId: "p02", maxCalls: 12 });
		let committed = 0;
		await expect(runExperiment({
			...options,
			hooks: {
				onPoint: (point) => {
					if (point === "after_result_committed") {
						committed += 1;
						if (committed === 5) throw new Error("simulated stop");
					}
				},
			},
		})).rejects.toThrow("simulated stop");
		const afterStop = provider!.requests.length;
		expect(afterStop).toBe(5);
		const resumed = await runExperiment(options);
		expect(resumed.calls).toBe(12);
		expect(provider!.requests.length).toBe(12);
		expect(await ledgerCalls(options.ledgerDir)).toBe(12);
	});

	it("P03: a request the provider answered but nothing saved is not repeated", async () => {
		await startProvider();
		const options = await optionsFor({ runId: "p03", maxCalls: 12 });
		let crashed = false;
		await expect(runExperiment({
			...options,
			hooks: {
				onPoint: (point) => {
					if (point === "after_request_issued" && !crashed) {
						crashed = true;
						throw new Error("simulated crash");
					}
				},
			},
		})).rejects.toThrow("simulated crash");
		// The hook fires after the HTTP exchange: the provider really received it.
		expect(provider!.requests.length).toBe(1);
		const crashedPrompt = provider!.requests[0]!.prompt_sha256;
		const resumed = await runExperiment(options);
		// The plan is frozen as request_outcome_unknown, so its prompt is never
		// sent again; the run stays inside the 12-call budget.
		expect(provider!.requests.filter((item) => item.prompt_sha256 === crashedPrompt).length).toBe(1);
		expect(resumed.calls).toBeLessThanOrEqual(12);
		expect(provider!.requests.length).toBeLessThanOrEqual(12);
	});

	it("P04: a saved reply is recovered offline under the strict budget", async () => {
		await startProvider();
		const options = await optionsFor({ runId: "p04", maxCalls: 12 });
		let crashed = false;
		await expect(runExperiment({
			...options,
			hooks: {
				onPoint: (point, taskId) => {
					if (point === "after_raw_saved" && taskId.startsWith("score:") && !crashed) {
						crashed = true;
						throw new Error("simulated crash");
					}
				},
			},
		})).rejects.toThrow("simulated crash");
		const afterCrash = provider!.requests.length;
		const summary = await runExperiment(options);
		// Recovery finishes the saved task without a provider call: total stays 12.
		expect(provider!.requests.length).toBe(12);
		expect(summary.calls).toBe(12);
		expect(summary.accounting.pending_external_calls).toBe(0);
		expect(afterCrash).toBeLessThan(12);
	});

	it("P05: an invalid first plan is not regenerated and its E2 tasks are skipped", async () => {
		await startProvider({ garbageAt: new Set([1]) });
		const options = await optionsFor({ runId: "p05", maxCalls: 12 });
		const summary = await runExperiment(options);
		expect(summary.plans.find((item) => item.question_id === "P_Q_PY_01")?.status).toBe("invalid_plan");
		// 3 plan calls (one invalid) + 3 E0 + 3 E1 + 2 E2 (the invalid question's
		// E2 task is never called) = 11.
		expect(provider!.requests.length).toBe(11);
		expect(provider!.requests.filter((item) => item.kind === "plan").length).toBe(3);
		expect(summary.accounting.skipped_due_to_plan_failure).toBe(1);
		await runExperiment(options);
		expect(provider!.requests.filter((item) => item.kind === "plan").length).toBe(3);
		expect(provider!.requests.length).toBe(11);
	});

	it("P06: a completed run makes zero new requests", async () => {
		await startProvider();
		const options = await optionsFor({ runId: "p06", maxCalls: 12 });
		await runExperiment(options);
		const first = provider!.requests.length;
		const summary = await runExperiment(options);
		expect(provider!.requests.length).toBe(first);
		expect(summary.calls).toBe(first);
	});
});

describe("P0-02: response and result integrity", () => {
	it("keeps the original failure status when a saved timeout reply is recovered", async () => {
		await startProvider({ timeoutAt: new Set([1]) });
		const options = await optionsFor({ runId: "p02-timeout", maxCalls: 12, timeoutMs: 300 });
		let crashed = false;
		await expect(runExperiment({
			...options,
			hooks: {
				onPoint: (point, taskId) => {
					if (point === "after_raw_saved" && taskId === "plan:P_Q_PY_01" && !crashed) {
						crashed = true;
						throw new Error("simulated crash");
					}
				},
			},
		})).rejects.toThrow("simulated crash");
		const recordPath = join(options.runDir, "raw", "plan_P_Q_PY_01.response.json");
		const record = JSON.parse(await readFile(recordPath, "utf-8")) as { status: string; finish_reason: string | null };
		expect(record.status).toBe("timeout");
		const summary = await runExperiment(options);
		// Recovery parses the saved reply as it was recorded: still a failure, and
		// the question's E2 tasks are never called.
		expect(summary.plans.find((item) => item.question_id === "P_Q_PY_01")?.status).toBe("provider_failure");
		expect(provider!.requests.filter((item) => item.kind === "e2").length).toBe(2);
	});

	it("refuses to resume when a saved raw reply was modified", async () => {
		await startProvider();
		const options = await optionsFor({ runId: "tamper-raw", maxCalls: 12 });
		let crashed = false;
		await expect(runExperiment({
			...options,
			hooks: {
				onPoint: (point, taskId) => {
					if (point === "after_raw_saved" && taskId.startsWith("score:") && !crashed) {
						crashed = true;
						throw new Error("simulated crash");
					}
				},
			},
		})).rejects.toThrow("simulated crash");
		const rawDir = join(options.runDir, "raw");
		const name = (await readdir(rawDir)).find((item) => item.startsWith("score_") && item.endsWith(".txt"))!;
		await writeFile(join(rawDir, name), "{\"verdict\":\"misconception_present\"}", "utf-8");
		const before = provider!.requests.length;
		await expect(runExperiment(options)).rejects.toThrow(/integrity/u);
		expect(provider!.requests.length).toBe(before);
	});

	it("refuses to resume when a committed result was modified", async () => {
		await startProvider();
		const options = await optionsFor({ runId: "tamper-result", maxCalls: 12 });
		await runExperiment(options);
		const resultsDir = join(options.runDir, "results");
		const name = (await readdir(resultsDir))[0]!;
		const path = join(resultsDir, name);
		const value = JSON.parse(await readFile(path, "utf-8")) as Record<string, unknown>;
		await writeFile(path, JSON.stringify({ ...value, verdict: "misconception_present" }), "utf-8");
		const before = provider!.requests.length;
		await expect(runExperiment(options)).rejects.toThrow(/integrity/u);
		expect(provider!.requests.length).toBe(before);
	});

	it("refuses further calls when a frozen plan was modified", async () => {
		await startProvider();
		const options = await optionsFor({ runId: "tamper-plan", maxCalls: 12 });
		await runExperiment(options);
		const planPath = join(options.runDir, "plans", "P_Q_PY_01.json");
		const plan = JSON.parse(await readFile(planPath, "utf-8")) as Record<string, unknown>;
		await writeFile(planPath, JSON.stringify({ ...plan, reason: "edited" }), "utf-8");
		const before = provider!.requests.length;
		await expect(runExperiment(options)).rejects.toThrow(/integrity/u);
		expect(provider!.requests.length).toBe(before);
	});

	it("the metrics entry refuses to score a tampered result", async () => {
		await startProvider();
		const options = await optionsFor({ runId: "tamper-metrics", maxCalls: 12 });
		await runExperiment(options);
		const resultsDir = join(options.runDir, "results");
		// Tamper an E1 result: the E1/E2 reports carry `result_problems`, so the
		// report itself shows which arm refused the file.
		const name = (await readdir(resultsDir)).find((item) => item.includes(".E1."))!;
		const path = join(resultsDir, name);
		const value = JSON.parse(await readFile(path, "utf-8")) as Record<string, unknown>;
		await writeFile(path, JSON.stringify({ ...value, verdict: "misconception_present" }), "utf-8");
		const outDir = join(dir, "metrics-out");
		const result = await runMetricsCli([
			"--run-id", "tamper-metrics",
			"--dataset", options.datasetPath,
			"--run-dir", options.runDir,
			"--ledger-dir", options.ledgerDir,
			"--out-dir", outDir,
			"--approved-max-calls", "12",
		]);
		expect(result.code).toBe(0);
		const report = JSON.parse(await readFile(join(outDir, "metrics", "tamper-metrics.json"), "utf-8")) as {
			run_status: string;
			binding_issues: string[];
			arms: Record<string, { result_problems: string[] }>;
		};
		expect(report.run_status).toBe("INCOMPLETE");
		expect(report.binding_issues.join(" ")).toContain("modified after it was committed");
		expect(JSON.stringify(report.arms)).toContain("result_tampered");
	});

	it("does not pay again when a committed result file is deleted", async () => {
		await startProvider();
		const options = await optionsFor({ runId: "missing-result", maxCalls: 12 });
		await runExperiment(options);
		const resultsDir = join(options.runDir, "results");
		const name = (await readdir(resultsDir))[0]!;
		await rm(join(resultsDir, name), { force: true });
		const before = provider!.requests.length;
		// The task record still says result_committed, so the run refuses on
		// integrity rather than silently re-requesting a paid result.
		await expect(runExperiment(options)).rejects.toThrow(/integrity/u);
		expect(provider!.requests.length).toBe(before);
	});
});

describe("P0-03: authorization, stop and cost protection", () => {
	it("P07: a main run refuses annotation records without a human source", async () => {
		await startProvider();
		const annotations = await humanAnnotations(DATASET);
		const stripped = (await readFile(annotations, "utf-8")).trim().split("\n")
			.map((line) => JSON.stringify({ ...JSON.parse(line) as Record<string, unknown>, reviewer_type: null }))
			.join("\n") + "\n";
		const path = join(dir, "no-human.jsonl");
		await writeFile(path, stripped, "utf-8");
		const options = await optionsFor({ runId: "p07", maxCalls: 12, annotations: path, pilotReferenceLabels: false }, { stage: "pilot" });
		await expect(runExperiment(options)).rejects.toThrow(/HUMAN_ANNOTATION_CONFIRMED/u);
		expect(provider!.requests.length).toBe(0);
	});

	it("P08: a main run refuses annotation records without a final ordinary result", async () => {
		await startProvider();
		const annotations = await humanAnnotations(DATASET);
		const stripped = (await readFile(annotations, "utf-8")).trim().split("\n")
			.map((line) => JSON.stringify({ ...JSON.parse(line) as Record<string, unknown>, final_ordinary_result: null }))
			.join("\n") + "\n";
		const path = join(dir, "no-ordinary.jsonl");
		await writeFile(path, stripped, "utf-8");
		const options = await optionsFor({ runId: "p08", maxCalls: 12, annotations: path, pilotReferenceLabels: false });
		await expect(runExperiment(options)).rejects.toThrow(/final_ordinary_result/u);
		expect(provider!.requests.length).toBe(0);
	});

	it("P09: a pilot may use reference labels only when they are registered as such", async () => {
		await startProvider();
		const options = await optionsFor({ runId: "p09", maxCalls: 12, pilotReferenceLabels: true });
		const summary = await runExperiment(options);
		expect(summary.calls).toBe(12);
		const plan = JSON.parse(await readFile(join(options.runDir, "plans", "P_Q_PY_01.json"), "utf-8")) as Record<string, unknown>;
		expect(plan.status).toBe("valid");
	});

	it("P10: a pilot refuses the formal 48-sample dataset", async () => {
		await startProvider();
		const formal = join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset", "candidate-3.jsonl");
		const options = await optionsFor({ runId: "p10", maxCalls: 12, dataset: formal });
		await expect(runExperiment(options)).rejects.toThrow(/pilot experiment/u);
		expect(provider!.requests.length).toBe(0);
	});

	it("P11: revoking the authorization mid-run stops further requests", async () => {
		await startProvider();
		const options = await optionsFor({ runId: "p11", maxCalls: 12 });
		const authPath = options.authorizationPath;
		let revoked = false;
		await expect(runExperiment({
			...options,
			hooks: {
				onPoint: (point) => {
					if (point === "after_result_committed" && !revoked) {
						revoked = true;
						const auth = JSON.parse(require("node:fs").readFileSync(authPath, "utf-8")) as Record<string, unknown>;
						require("node:fs").writeFileSync(authPath, JSON.stringify({ ...auth, authorization_status: "revoked" }), "utf-8");
					}
				},
			},
		})).rejects.toThrow(/no longer approved/u);
		expect(provider!.requests.length).toBe(1);
	});

	it("P12: a stopped run does not continue after a restart without an explicit resume", async () => {
		await startProvider({ failAt: new Set([1, 2, 3, 4, 5]) });
		const options = await optionsFor({ runId: "p12", maxCalls: 12 });
		const summary = await runExperiment(options);
		expect(summary.stopped).toContain("five consecutive");
		expect(provider!.requests.length).toBe(5);
		await expect(runExperiment(options)).rejects.toThrow(/run is stopped/u);
		expect(provider!.requests.length).toBe(5);
		const resumed = await runExperiment({ ...options, resumeAfterStop: true });
		expect(resumed.stopped).toBeNull();
		expect(provider!.requests.length).toBeGreaterThan(5);
		expect(provider!.requests.length).toBeLessThanOrEqual(12);
	});

	it("P13: a real pilot without a verified cost limit is refused", async () => {
		await startProvider();
		const options = await optionsFor({ runId: "p13", maxCalls: 12, costLimit: null }, { costLimitVerified: false });
		await expect(runExperiment(options)).rejects.toThrow(/COST_LIMIT_NOT_VERIFIED/u);
		expect(provider!.requests.length).toBe(0);
	});

	it("P13b: an invalid credential stops at the first failure, not the fifth", async () => {
		await startProvider({ statusAt: new Map([[1, 401]]) });
		const options = await optionsFor({ runId: "p13b", maxCalls: 12 });
		const summary = await runExperiment(options);
		expect(summary.stopped).toContain("fatal provider configuration");
		expect(provider!.requests.length).toBe(1);
	});
});

describe("P0 accounting", () => {
	it("separates external calls, offline recovery, unknown and skipped tasks", () => {
		const tasks = [
			{ task_id: "plan:Q1", kind: "plan_generation" as const, question_id: "Q1", case_id: null, arm: null, repeat_index: 0, state: "result_committed" as const, call_id: "c1", prompt_sha256: null, raw_response_sha256: null, result_sha256: "r", updated_at: "", history: [] },
			{ task_id: "score:C1:E1:0", kind: "scoring" as const, question_id: "Q1", case_id: "C1", arm: "E1", repeat_index: 0, state: "raw_response_saved" as const, call_id: "c2", prompt_sha256: null, raw_response_sha256: "h", result_sha256: null, updated_at: "", history: [] },
			{ task_id: "score:C1:E2:0", kind: "scoring" as const, question_id: "Q1", case_id: "C1", arm: "E2", repeat_index: 0, state: "request_issued" as const, call_id: "c3", prompt_sha256: null, raw_response_sha256: null, result_sha256: null, updated_at: "", history: [] },
		];
		const accounting = accountTasks({
			samples: [{ case_id: "C1", question_id: "Q1" }],
			plannedQuestions: new Set(["Q1"]),
			usablePlans: new Map([["Q1", {}]]),
			tasks,
		});
		expect(accounting.pending_external_calls).toBe(1); // score:C1:E0:0
		expect(accounting.pending_offline_recovery).toBe(1);
		expect(accounting.unknown_outcome_tasks).toBe(1);
		expect(accounting.completed_tasks).toBe(1);
	});

	it("counts E2 tasks of a failed plan as skipped, not as remaining calls", () => {
		const accounting = accountTasks({
			samples: [{ case_id: "C1", question_id: "Q1" }],
			plannedQuestions: new Set(["Q1"]),
			usablePlans: new Map(),
			tasks: [],
		});
		expect(accounting.skipped_due_to_plan_failure).toBe(1);
		expect(accounting.pending_external_calls).toBe(2); // E0 and E1 only
	});
});

describe("P0 stage and coverage guards", () => {
	it("the pilot stage is exactly 3 samples over 3 questions", () => {
		const request = parseRunRequest("live", "pilot", undefined);
		expect(() => checkCoverage(request, { samples: 3, questions: 3 }, { samples: 48, questions: 12 })).not.toThrow();
		expect(() => checkCoverage(request, { samples: 4, questions: 3 }, { samples: 48, questions: 12 })).toThrow(/limited to 3/u);
		expect(() => checkCoverage(request, { samples: 48, questions: 12 }, { samples: 48, questions: 12 })).toThrow(/formal 48-sample/u);
	});

	it("the test stage refuses the formal dataset size", () => {
		const request = parseRunRequest("live", "test", undefined);
		expect(() => checkCoverage(request, { samples: 8, questions: 4 }, { samples: 48, questions: 12 })).not.toThrow();
		expect(() => checkCoverage(request, { samples: 48, questions: 12 }, { samples: 48, questions: 12 })).toThrow(/test stage/u);
	});
});

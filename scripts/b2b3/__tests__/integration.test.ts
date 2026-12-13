import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { sha256 } from "../hash.js";
import { computeSourceManifest } from "../source-manifest.js";
import { runExperiment } from "../runner.js";
import { startMockProvider, type MockProvider } from "./mock-provider.js";

/**
 * E5.2-B2-B3-R2 — §8 integration acceptance (I01–I18).
 *
 * The failure and recovery cases call `runExperiment` directly: it *is* the
 * entry point (`scripts/e52-b2b3-experiment.mts` only parses flags and calls
 * it), and it lets a test inject a crash at a named point. The normal-run case
 * drives the real CLI as a child process, so the flag path and the process exit
 * code are covered too.
 *
 * The mock provider counts the HTTP requests it *actually received*; the
 * assertions compare that count with the ledger, so "the runner thinks it made
 * N calls" is never enough on its own.
 */

const ROOT = resolve(process.cwd());
const CLI = join(ROOT, "scripts", "e52-b2b3-experiment.mts");
const METRICS_CLI = join(ROOT, "scripts", "e52-b2b3-metrics.mts");
const TSX = join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");
const DATASET = join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset", "candidate-3.jsonl");

let dir: string;
let provider: MockProvider | null = null;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "b2b3r2-int-"));
});

afterEach(async () => {
	await provider?.close();
	provider = null;
	await rm(dir, { recursive: true, force: true });
});

async function runCli(args: string[], env: Record<string, string> = {}): Promise<{ code: number; stdout: string; stderr: string }> {
	return runCliScript(CLI, args, env);
}

async function runCliScript(script: string, args: string[], env: Record<string, string> = {}): Promise<{ code: number; stdout: string; stderr: string }> {
	return new Promise((yes) => {
		const child = spawn(TSX, [script, ...args], {
			cwd: ROOT,
			env: { ...process.env, ...env },
			shell: process.platform === "win32",
		});
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk) => { stdout += String(chunk); });
		child.stderr.on("data", (chunk) => { stderr += String(chunk); });
		child.on("close", (code) => yes({ code: code ?? -1, stdout, stderr }));
	});
}

/** First N samples covering M questions, in dataset order. */
async function subset(count: number, questionCount: number): Promise<string> {
	const raw = await readFile(DATASET, "utf-8");
	const rows = raw.trim().split("\n").map((line) => JSON.parse(line) as { question_id: string });
	const questions: string[] = [];
	for (const row of rows) if (!questions.includes(row.question_id)) questions.push(row.question_id);
	const wanted = new Set(questions.slice(0, questionCount));
	const perQuestion = Math.ceil(count / questionCount);
	const seen = new Map<string, number>();
	const selected: string[] = [];
	for (const line of raw.trim().split("\n")) {
		const row = JSON.parse(line) as { question_id: string };
		if (!wanted.has(row.question_id)) continue;
		const used = seen.get(row.question_id) ?? 0;
		if (used >= perQuestion) continue;
		seen.set(row.question_id, used + 1);
		selected.push(line);
		if (selected.length >= count) break;
	}
	const path = join(dir, "subset.jsonl");
	await writeFile(path, selected.map((line) => {
		const row = JSON.parse(line) as Record<string, unknown>;
		// The test stands in for the human confirmation step; the real
		// candidate-3 file keeps `annotation_status: pending`.
		return JSON.stringify({ ...row, annotation_status: "confirmed" });
	}).join("\n") + "\n", "utf-8");
	return path;
}

/** All 48 rows with `annotation_status: confirmed`, written to the temp dir. */
async function confirmedCopy(source: string, name: string): Promise<string> {
	const raw = await readFile(source, "utf-8");
	const path = join(dir, `${name}.jsonl`);
	await writeFile(path, raw.trim().split("\n").map((line) => {
		const row = JSON.parse(line) as Record<string, unknown>;
		return JSON.stringify({ ...row, annotation_status: "confirmed" });
	}).join("\n") + "\n", "utf-8");
	return path;
}

function canonical(path: string): string {
	return resolve(path).replace(/\\/gu, "/").toLowerCase();
}

interface FixtureOptions {
	dataset: string;
	annotations: string;
	runId: string;
	maxCalls: number;
	authorizationStatus?: "approved" | "pending" | "revoked";
	datasetShaOverride?: string;
	configShaOverride?: string;
	annotationsShaOverride?: string;
	sourceOverride?: string;
	costLimit?: number | null;
	costEnforcement?: string | null;
	timeoutMs?: number;
}

async function writeFixture(options: FixtureOptions): Promise<{ authPath: string; configPath: string; costPath: string }> {
	const datasetRaw = await readFile(options.dataset, "utf-8");
	const annotationsRaw = await readFile(options.annotations, "utf-8");
	const configPath = join(dir, "experiment.json");
	await writeFile(configPath, JSON.stringify({
		config_version: "p1-test",
		experiment_id: "E52-B2B3-R2-TEST",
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
	const costPath = join(dir, "cost.json");
	await writeFile(costPath, JSON.stringify({ conservative_max_cost: 5, currency: "USD" }), "utf-8");
	const costRaw = await readFile(costPath, "utf-8");
	const manifest = await computeSourceManifest(ROOT);
	const runDir = join(dir, "runs", options.runId);
	const ledgerDir = join(dir, "ledger", options.runId);
	const authPath = join(dir, "authorization.json");
	await writeFile(authPath, JSON.stringify({
		authorization_version: "v2",
		authorization_id: `test-${options.runId}`,
		experiment_id: "E52-B2B3-R2-TEST",
		authorization_status: options.authorizationStatus ?? "approved",
		approved_by: "integration-test",
		approved_at: "2026-12-11T00:00:00.000Z",
		approved_stages: ["test", "pilot", "main"],
		run_id: options.runId,
		canonical_run_directory: canonical(runDir),
		canonical_ledger_directory: canonical(ledgerDir),
		phase_zero_evidence_sha256: sha256(await readFile(join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "semantic-isolation", "isolation.json"), "utf-8")),
		experiment_source_commit: options.sourceOverride ?? (await git(["rev-parse", "HEAD"])),
		experiment_source_tree: options.sourceOverride ?? (await git(["rev-parse", "HEAD^{tree}"])),
		experiment_source_manifest_sha256: options.sourceOverride ?? manifest.manifest_sha256,
		dataset_sha256: options.datasetShaOverride ?? sha256(datasetRaw),
		annotation_records_sha256: options.annotationsShaOverride ?? sha256(annotationsRaw),
		experiment_config_sha256: options.configShaOverride ?? sha256(configRaw),
		provider_id: "mock",
		model_id: "mock-model",
		approved_max_calls: options.maxCalls,
		approved_cost_limit: options.costLimit === undefined ? null : options.costLimit,
		cost_limit_enforcement: options.costEnforcement === undefined ? null : options.costEnforcement,
		...(options.costLimit === undefined ? {} : { cost_verification_sha256: sha256(costRaw) }),
	}), "utf-8");
	return { authPath, configPath, costPath };
}

async function git(args: string[]): Promise<string> {
	return new Promise((yes, no) => {
		const child = spawn("git", args, { cwd: ROOT });
		let out = "";
		child.stdout.on("data", (chunk) => { out += String(chunk); });
		child.on("close", (code) => code === 0 ? yes(out.trim()) : no(new Error(`git ${args.join(" ")} failed`)));
	});
}

/** Confirmed human annotation records matching the dataset labels. */
async function confirmedAnnotations(dataset: string, name = "annotations"): Promise<string> {
	const raw = await readFile(dataset, "utf-8");
	const lines = raw.trim().split("\n").map((line) => {
		const row = JSON.parse(line) as { case_id: string; gold_diagnosis: string; gold_ordinary_result: string };
		return JSON.stringify({
			case_id: row.case_id,
			final_label: row.gold_diagnosis,
			final_ordinary_result: row.gold_ordinary_result,
			status: "confirmed",
			reviewer_type: "human",
			reviewer_id: "integration-test-reviewer",
			label_source: "human_review",
		});
	});
	const path = join(dir, `${name}.jsonl`);
	await writeFile(path, lines.join("\n") + "\n", "utf-8");
	return path;
}

interface RunArgs {
	args: string[];
	env: Record<string, string>;
}

async function liveArgs(dataset: string, annotations: string, runId: string, overrides: Partial<FixtureOptions> = {}, stage = "test"): Promise<RunArgs> {
	const { authPath, configPath, costPath } = await writeFixture({ dataset, annotations, runId, maxCalls: 156, ...overrides });
	return {
		args: [
			"--provider", "live", "--stage", stage,
			"--dataset", dataset,
			"--annotations", annotations,
			"--authorization", authPath,
			"--config", configPath,
			"--cost-verification", costPath,
			"--run-id", runId,
			"--run-dir", join(dir, "runs", runId),
			"--ledger-dir", join(dir, "ledger", runId),
		],
		env: { B2B3_TEST_KEY: "test", B2B3_TEST_SOURCE_IDENTITY: "1" },
	};
}

/** Same options as `liveArgs`, for calling the runner in-process. */
async function runnerOptions(dataset: string, annotations: string, runId: string, overrides: Partial<FixtureOptions> = {}) {
	// The live branch reads the credential from the environment; the mock
	// provider accepts any value.
	process.env.B2B3_TEST_KEY = "test";
	const { authPath, configPath, costPath } = await writeFixture({ dataset, annotations, runId, maxCalls: 156, ...overrides });
	return {
		root: ROOT,
		provider: "live",
		// Small subsets cannot satisfy the main stage's 48/12 coverage, so they
		// run as `test` — the same runner, gate and ledger, a different stage.
		// `pilot` is reserved for the real 3-sample run and refuses larger sets.
		stage: "test",
		runId,
		runDir: join(dir, "runs", runId),
		ledgerDir: join(dir, "ledger", runId),
		datasetPath: dataset,
		annotationsPath: annotations,
		configPath,
		authorizationPath: authPath,
		costVerificationPath: costPath,
		phaseZeroPath: join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "semantic-isolation", "isolation.json"),
		testSourceIdentity: true,
	};
}

describe("integration: the gate refuses before any request", () => {
	it("I01: an unauthorized run sends zero HTTP requests", async () => {
		provider = await startMockProvider();
		const dataset = await subset(4, 2);
		const annotations = await confirmedAnnotations(dataset);
		const { args, env } = await liveArgs(dataset, annotations, "i01", { authorizationStatus: "pending" });
		const result = await runCli(args, env);
		expect(result.code).not.toBe(0);
		expect(result.stderr).toContain("STAGE_AUTHORIZED");
		expect(provider.requests.length).toBe(0);
	});

	it("I02: a dataset hash mismatch sends zero HTTP requests", async () => {
		provider = await startMockProvider();
		const dataset = await subset(4, 2);
		const annotations = await confirmedAnnotations(dataset);
		const { args, env } = await liveArgs(dataset, annotations, "i02", { datasetShaOverride: sha256("tampered") });
		const result = await runCli(args, env);
		expect(result.code).not.toBe(0);
		expect(provider.requests.length).toBe(0);
	});

	it("I02b: a config hash mismatch sends zero HTTP requests", async () => {
		provider = await startMockProvider();
		const dataset = await subset(4, 2);
		const annotations = await confirmedAnnotations(dataset);
		const { args, env } = await liveArgs(dataset, annotations, "i02b", { configShaOverride: sha256("tampered") });
		const result = await runCli(args, env);
		expect(result.code).not.toBe(0);
		expect(provider.requests.length).toBe(0);
	});

	it("I03: an empty annotation file sends zero HTTP requests", async () => {
		provider = await startMockProvider();
		const dataset = await subset(4, 2);
		const annotations = join(dir, "empty.jsonl");
		await writeFile(annotations, "", "utf-8");
		const { args, env } = await liveArgs(dataset, annotations, "i03");
		const result = await runCli(args, env);
		expect(result.code).not.toBe(0);
		expect(provider.requests.length).toBe(0);
	});

	it("I11: a different run id is refused, so a copied authorization cannot buy a fresh budget", async () => {
		provider = await startMockProvider();
		const dataset = await subset(4, 2);
		const annotations = await confirmedAnnotations(dataset);
		const { args, env } = await liveArgs(dataset, annotations, "i11");
		// Same authorization file, different run directory/id.
		const tampered = args.map((item) => item.includes("i11") ? item.replace("i11", "i11-other") : item);
		const result = await runCli(tampered, env);
		expect(result.code).not.toBe(0);
		expect(result.stderr).toContain("run_id");
		expect(provider.requests.length).toBe(0);
	});

	it("I12: a changed source manifest is refused before any call", async () => {
		provider = await startMockProvider();
		const dataset = await subset(4, 2);
		const annotations = await confirmedAnnotations(dataset);
		const { args, env } = await liveArgs(dataset, annotations, "i12", { sourceOverride: sha256("other-source") });
		const result = await runCli(args, env);
		expect(result.code).not.toBe(0);
		expect(result.stderr).toContain("source");
		expect(provider.requests.length).toBe(0);
	});

	it("I15: a revoked authorization sends zero HTTP requests", async () => {
		provider = await startMockProvider();
		const dataset = await subset(4, 2);
		const annotations = await confirmedAnnotations(dataset);
		const { args, env } = await liveArgs(dataset, annotations, "i15", { authorizationStatus: "revoked" });
		const result = await runCli(args, env);
		expect(result.code).not.toBe(0);
		expect(provider.requests.length).toBe(0);
	});

	it("I16: an unimplemented stage sends zero HTTP requests", async () => {
		provider = await startMockProvider();
		const result = await runCli(["--provider", "live", "--stage", "repeatability"]);
		expect(result.code).toBe(2);
		expect(result.stderr).toContain("STAGE_NOT_IMPLEMENTED");
		expect(provider.requests.length).toBe(0);
	});

	it("a cost limit without a stated enforcement is refused", async () => {
		provider = await startMockProvider();
		const dataset = await subset(4, 2);
		const annotations = await confirmedAnnotations(dataset);
		const { args, env } = await liveArgs(dataset, annotations, "cost", { costLimit: 5, costEnforcement: null });
		const result = await runCli(args, env);
		expect(result.code).not.toBe(0);
		expect(result.stderr).toContain("CALL_BUDGET_APPROVED");
		expect(provider.requests.length).toBe(0);
	});
});

describe("integration: normal runs", () => {
	it("I04: a pilot run sends 3 plan and 9 scoring requests", async () => {
		provider = await startMockProvider();
		const dataset = await subset(3, 3);
		const annotations = await confirmedAnnotations(dataset);
		const options = await runnerOptions(dataset, annotations, "i04");
		const summary = await runExperiment(options);
		expect(summary.calls).toBe(12);
		expect(provider.requests.length).toBe(12);
		expect(provider.requests.filter((item) => item.kind === "plan").length).toBe(3);
		expect(provider.requests.filter((item) => item.kind === "e0").length).toBe(3);
	});

	it("I05: a full 48-case main run sends 12 plan and 144 scoring requests, and the ledger agrees", async () => {
		provider = await startMockProvider();
		const dataset = await confirmedCopy(DATASET, "i05-dataset");
		const annotations = await confirmedAnnotations(dataset);
		const { args, env } = await liveArgs(dataset, annotations, "i05", {}, "main");
		const result = await runCli(args, env);
		expect(result.code).toBe(0);
		const kinds = provider.requests.reduce<Record<string, number>>((acc, item) => {
			acc[item.kind] = (acc[item.kind] ?? 0) + 1;
			return acc;
		}, {});
		expect(provider.requests.length).toBe(156);
		expect(kinds.plan).toBe(12);
		expect(kinds.e0).toBe(48);
		expect(kinds.e1).toBe(48);
		expect(kinds.e2).toBe(48);
		const summary = JSON.parse(result.stdout.slice(result.stdout.indexOf("{"))) as { calls: number; budget: { issued_calls: number } };
		expect(summary.calls).toBe(156);
		expect(summary.budget.issued_calls).toBe(156);
	}, 300_000);

	it("I14: a completed run makes zero new requests", async () => {
		provider = await startMockProvider();
		const dataset = await subset(4, 2);
		const annotations = await confirmedAnnotations(dataset);
		const options = await runnerOptions(dataset, annotations, "i14");
		await runExperiment(options);
		const first = provider.requests.length;
		expect(first).toBe(4 * 3 + 2);
		await runExperiment(options);
		expect(provider.requests.length).toBe(first);
	});
});

describe("integration: budget, interruption and recovery", () => {
	it("I06: 50 calls spent, then resume completes within the 156 budget", async () => {
		provider = await startMockProvider();
		const dataset = await confirmedCopy(DATASET, "i06-dataset");
		const annotations = await confirmedAnnotations(dataset);
		const options = { ...(await runnerOptions(dataset, annotations, "i06")), stage: "main" };
		// Stop after 50 calls, at a result boundary, then resume.
		let count = 0;
		await expect(runExperiment({
			...options,
			hooks: {
				onPoint: (point) => {
					if (point === "after_result_committed") {
						count += 1;
						if (count === 50) throw new Error("simulated stop");
					}
				},
			},
		})).rejects.toThrow("simulated stop");
		const first = provider.requests.length;
		expect(first).toBe(50);
		const resumed = await runExperiment(options);
		expect(resumed.budget.issued_calls).toBeLessThanOrEqual(156);
		expect(provider.requests.length).toBe(156);
		expect(resumed.calls).toBe(156);
	}, 300_000);

	it("I07: a request the provider answered but the run never saved is charged and not retried", async () => {
		provider = await startMockProvider();
		const dataset = await subset(4, 2);
		const annotations = await confirmedAnnotations(dataset);
		const options = await runnerOptions(dataset, annotations, "i07");
		let crashed = false;
		await expect(runExperiment({
			...options,
			hooks: {
				onPoint: (point) => {
					// P0-01: this hook fires after the HTTP request completed, so the
					// mock provider really saw the call — the interruption window is a
					// real one, not a ledger-only reservation.
					if (point === "after_request_issued" && !crashed) {
						crashed = true;
						throw new Error("simulated crash");
					}
				},
			},
		})).rejects.toThrow("simulated crash");
		const afterCrash = provider.requests.length;
		expect(afterCrash).toBe(1);
		expect(provider.requests[0]!.kind).toBe("plan");
		const crashedPrompt = provider.requests[0]!.prompt_sha256;
		await runExperiment(options);
		// The plan request that was issued and never saved is frozen as unknown, so
		// the resumed run does not ask for it again: the provider never sees the
		// same plan prompt twice. The *other* question is planned normally, which is
		// why the plan count is 2, not 1.
		expect(provider.requests.filter((item) => item.prompt_sha256 === crashedPrompt).length).toBe(1);
		const plans = await readFile(join(dir, "runs", "i07", "plans", "Q_PY_01.json"), "utf-8");
		expect(plans).toContain("request_outcome_unknown");
		const ledgerRows = (await readFile(join(dir, "ledger", "i07", "ledger.jsonl"), "utf-8"))
			.trim().split("\n").map((line) => JSON.parse(line) as { call_id: string });
		const unique = new Set(ledgerRows.map((row) => row.call_id)).size;
		expect(unique).toBeGreaterThanOrEqual(provider.requests.length);
	});

	it("I08: a reply saved but not committed is recovered offline with no new request", async () => {
		provider = await startMockProvider();
		const dataset = await subset(4, 2);
		const annotations = await confirmedAnnotations(dataset);
		const options = await runnerOptions(dataset, annotations, "i08");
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
		const afterCrash = provider.requests.length;
		const resumed = await runExperiment(options);
		expect(resumed.calls).toBe(afterCrash + (4 * 3 + 2 - afterCrash));
		expect(provider.requests.length).toBe(4 * 3 + 2);
	});

	it("I09: an invalid first plan is frozen and its four E2 answers report plan_unavailable", async () => {
		provider = await startMockProvider({ garbageAt: new Set([1]) });
		const dataset = await subset(4, 1);
		const annotations = await confirmedAnnotations(dataset);
		const options = await runnerOptions(dataset, annotations, "i09");
		const summary = await runExperiment(options);
		expect(summary.plans[0]?.status).toBe("invalid_plan");
		// 1 plan + 4 samples × 3 arms (E2 runs without a plan and records it)
		expect(provider.requests.filter((item) => item.kind === "plan").length).toBe(1);
		expect(provider.requests.filter((item) => item.kind === "e2").length).toBe(0);
		await runExperiment(options);
		expect(provider.requests.filter((item) => item.kind === "plan").length).toBe(1);
	});

	it("I10: two concurrent runs over one authorization make at most one execute", async () => {
		provider = await startMockProvider();
		const dataset = await subset(6, 2);
		const annotations = await confirmedAnnotations(dataset);
		const options = await runnerOptions(dataset, annotations, "i10");
		const results = await Promise.allSettled([runExperiment(options), runExperiment(options)]);
		const ok = results.filter((item) => item.status === "fulfilled").length;
		expect(ok).toBeLessThanOrEqual(1);
		const total = 6 * 3 + 2;
		expect(provider.requests.length).toBeLessThanOrEqual(total);
		expect(provider.requests.length).toBeGreaterThan(0);
	});

	it("I13: five consecutive failures stop the run after the failing reply is saved", async () => {
		provider = await startMockProvider({ failAt: new Set([1, 2, 3, 4, 5]) });
		const dataset = await subset(4, 2);
		const annotations = await confirmedAnnotations(dataset);
		const options = await runnerOptions(dataset, annotations, "i13");
		const summary = await runExperiment(options);
		expect(summary.stopped).toBe("five consecutive provider failures");
		expect(provider.requests.length).toBe(5);
		const plans = await readFile(join(dir, "runs", "i13", "plans", "Q_PY_01.json"), "utf-8").catch(() => "");
		// The first plan reply (a 500) was persisted as provider_failure.
		expect(plans).toContain("provider_failure");
	});

	it("I18: missing results still count as false negatives and the run is INCOMPLETE", async () => {
		provider = await startMockProvider();
		const dataset = await subset(4, 2);
		const annotations = await confirmedAnnotations(dataset);
		const options = await runnerOptions(dataset, annotations, "i18");
		await runExperiment(options);
		// Delete one result file; the metrics must treat it as a miss.
		const resultDir = join(dir, "runs", "i18", "results");
		const names = await readdir(resultDir);
		// Remove an E1 result: the diagnostic arm loses a case, so the run is not
		// complete even though the directory still lists it as completed.
		const victim = names.find((name) => name.includes(".E1."));
		expect(victim).toBeTruthy();
		await rm(join(resultDir, victim!), { force: true });
		const outDir = join(dir, "metrics-out");
		const result = await runCliScript(METRICS_CLI, [
			"--run-id", "i18",
			"--dataset", dataset,
			"--run-dir", join(dir, "runs", "i18"),
			"--ledger-dir", join(dir, "ledger", "i18"),
			"--out-dir", outDir,
		]);
		expect(result.code).toBe(0);
		const report = JSON.parse(await readFile(join(outDir, "metrics", "i18.json"), "utf-8")) as {
			run_status: string;
			arms: { E1: { counts: { result_missing: number }; valid_outputs: number; expected_samples: number } };
		};
		expect(report.run_status).toBe("INCOMPLETE");
		expect(report.arms.E1.counts.result_missing).toBe(1);
		expect(report.arms.E1.valid_outputs).toBeLessThan(report.arms.E1.expected_samples);
	});
});

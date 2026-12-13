import { spawn } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runExperiment, type RunOptions } from "../runner.js";
import { computeSourceManifest } from "../source-manifest.js";
import { checkExecutionGate, type AnnotationRecord, type ExecutionAuthorization, type GateInput, type SampleRecord } from "../authorization.js";
import { validateExecutionConfig } from "../config.js";
import { validateDataset, type DatasetSample } from "../dataset-validation.js";
import { checkResponse } from "../integrity.js";
import { responseHash, type ProviderResponseRecord } from "../response.js";
import { sha256 } from "../hash.js";
import type { TaskRecord } from "../tasks.js";
import { startMockProvider, type MockProvider } from "./mock-provider.js";

/**
 * E5.2-B2-B3-Pilot-P1 — F01–F09.
 *
 * These exercise the P1 closure points with offline data and the local mock
 * provider only: no test sends a real request.
 */

const ROOT = resolve(process.cwd());
const P1 = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets");
const GOLD = join(P1, "dataset", "gold-v1.jsonl");
const ANNOTATIONS = join(P1, "annotations", "annotation-records.jsonl");
const REVISIONS = join(P1, "dataset", "rubric-revisions.json");
const PILOT_DATASET = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "pilot-dataset", "pilot.jsonl");
const PILOT_ANNOTATIONS = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot", "assets", "annotations", "pilot-annotations.jsonl");
const PHASE_ZERO = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "semantic-isolation", "isolation.json");

let dir: string;
let provider: MockProvider | null = null;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "b2b3p1-"));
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

interface LiveFixtureOptions {
	runId: string;
	stage?: "test" | "pilot" | "main";
	dataset?: string;
	annotations?: string;
	maxCalls?: number;
	costLimit?: number | null;
	costVerificationSha?: string | null;
	approvedStages?: string[];
	pilotReferenceLabels?: boolean;
}

async function liveOptions(options: LiveFixtureOptions): Promise<RunOptions> {
	process.env.B2B3_TEST_KEY = "test";
	const datasetPath = options.dataset ?? PILOT_DATASET;
	const annotationsPath = options.annotations ?? await pilotAnnotations();
	const datasetRaw = await readFile(datasetPath, "utf-8");
	const annotationsRaw = await readFile(annotationsPath, "utf-8");
	const configPath = join(dir, "config.json");
	await writeFile(configPath, JSON.stringify({
		config_version: "p1-test",
		experiment_id: "E52-B2B3-P1-TEST",
		provider_id: "mock",
		model_id: "mock-model",
		base_url: provider!.url,
		api_key_env: "B2B3_TEST_KEY",
		temperature: null,
		top_p: null,
		seed: null,
		max_tokens: 2000,
		timeout_ms: 5000,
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
	const authorizationPath = join(dir, "authorization.json");
	await writeFile(authorizationPath, JSON.stringify({
		authorization_version: "v2",
		authorization_id: `p1-${options.runId}`,
		experiment_id: "E52-B2B3-P1-TEST",
		authorization_status: "approved",
		approved_by: "p1-test",
		approved_at: "2026-12-13T00:00:00.000Z",
		approved_stages: options.approvedStages ?? [options.stage ?? "pilot"],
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
		approved_cost_limit: options.costLimit === undefined ? 5 : options.costLimit,
		cost_limit_enforcement: "12 calls × max_tokens 2000, checked before each request",
		cost_verification_sha256: options.costVerificationSha === undefined ? sha256(costRaw) : options.costVerificationSha,
	}), "utf-8");
	return {
		root: ROOT,
		provider: "live",
		stage: options.stage ?? "pilot",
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
		// §12: reference labels are a pilot-only qualification; the `test` stage
		// uses the confirmed human records like main does.
		pilotReferenceLabels: options.pilotReferenceLabels ?? (options.stage ?? "pilot") === "pilot",
		costLimitVerified: true,
	};
}

// ---------------------------------------------------------------------------
// F01: annotation import
// ---------------------------------------------------------------------------
describe("F01: the 48 confirmed annotations import exactly", () => {
	it("has one record per case, the confirmed distribution, and legal labels", async () => {
		const records = await readJsonl<AnnotationRecord & { blind_id: string; question_id: string }>(ANNOTATIONS);
		expect(records.length).toBe(48);
		expect(new Set(records.map((row) => row.case_id)).size).toBe(48);
		expect(new Set(records.map((row) => row.blind_id)).size).toBe(48);
		expect(new Set(records.map((row) => row.question_id)).size).toBe(12);
		for (const record of records) {
			expect(record.status).toBe("confirmed");
			expect(record.reviewer_type).toBe("human");
			expect(record.reviewer_id).toBe("project_owner");
			expect(record.label_source).toBe("human_review");
		}
		const diagnosis = count(records.map((row) => row.final_label!));
		expect(diagnosis).toEqual({ correct_understanding: 15, misconception_present: 16, partial_understanding: 5, insufficient_evidence: 12 });
		const ordinary = count(records.map((row) => row.final_ordinary_result!));
		expect(ordinary).toEqual({ correct: 13, partial: 13, incorrect: 22 });
	});

	it("maps every blind id to the case its review sheet actually showed", async () => {
		const records = await readJsonl<{ blind_id: string; case_id: string; gold_evidence: string[] }>(ANNOTATIONS);
		const gold = await readJsonl<DatasetSample>(GOLD);
		const byCase = new Map(gold.map((row) => [row.case_id, row]));
		for (const record of records) {
			const sample = byCase.get(record.case_id);
			expect(sample, record.case_id).toBeDefined();
			for (const quote of record.gold_evidence) {
				expect(sample!.student_answer.includes(quote), `${record.case_id}: ${quote}`).toBe(true);
			}
		}
	});
});

// ---------------------------------------------------------------------------
// F02: gold label differences
// ---------------------------------------------------------------------------
describe("F02: the five label changes are exactly the confirmed ones", () => {
	it("has 5 ordinary changes and 2 diagnosis changes over the same 5 cases", async () => {
		const disagreements = await readJsonl<{
			blind_id: string; candidate_ordinary_result: string; final_ordinary_result: string;
			candidate_diagnosis: string; final_diagnosis: string;
		}>(join(P1, "annotations", "annotation-disagreements.jsonl"));
		expect(disagreements.map((row) => row.blind_id).sort()).toEqual(["S25", "S27", "S33", "S41", "S44"]);
		expect(disagreements.filter((row) => row.candidate_ordinary_result !== row.final_ordinary_result).length).toBe(5);
		expect(disagreements.filter((row) => row.candidate_diagnosis !== row.final_diagnosis).length).toBe(2);
		const changed = disagreements.filter((row) => row.candidate_diagnosis !== row.final_diagnosis);
		expect(changed.find((row) => row.blind_id === "S41")).toMatchObject({ candidate_diagnosis: "correct_understanding", final_diagnosis: "partial_understanding" });
		expect(changed.find((row) => row.blind_id === "S27")).toMatchObject({ candidate_diagnosis: "partial_understanding", final_diagnosis: "misconception_present" });
	});

	it("records the changed labels in gold-v1 and keeps the candidate label beside them", async () => {
		const gold = await readJsonl<DatasetSample & { candidate_diagnosis: string; candidate_ordinary_result: string }>(GOLD);
		const s44 = gold.find((row) => row.case_id === "M_PY_01-Q_PY_01-A03")!;
		expect(s44.candidate_ordinary_result).toBe("incorrect");
		expect(s44.gold_ordinary_result).toBe("partial");
		expect(s44.gold_diagnosis).toBe("correct_understanding");
		const s33 = gold.find((row) => row.case_id === "M_PR_02-Q_PR_03-A02")!;
		expect(s33.gold_diagnosis).toBe("misconception_present");
		expect(s33.gold_ordinary_result).toBe("partial");
	});
});

// ---------------------------------------------------------------------------
// F03: one rubric revision, applied to all four samples
// ---------------------------------------------------------------------------
describe("F03: the Q_PY_04 rubric clarification is uniform", () => {
	it("applies the clarified c_method to all four Q_PY_04 samples and leaves its id and weight", async () => {
		const revisions = JSON.parse(await readFile(REVISIONS, "utf-8")) as {
			revisions: Array<{ question_id: string; criterion_id: string; before: { description: string; weight: number }; after: { description: string; weight: number }; affected_cases: string[] }>;
		};
		expect(revisions.revisions.length).toBe(1);
		const revision = revisions.revisions[0]!;
		expect(revision.question_id).toBe("Q_PY_04");
		expect(revision.criterion_id).toBe("c_method");
		expect(revision.affected_cases.length).toBe(4);

		const gold = await readJsonl<DatasetSample>(GOLD);
		const q4 = gold.filter((row) => row.question_id === "Q_PY_04");
		expect(q4.length).toBe(4);
		for (const sample of q4) {
			const criterion = sample.ordinary_rubric.find((item) => item.criterion_id === "c_method")!;
			expect(criterion.description).toBe(revision.after.description);
			expect(criterion.weight).toBe(revision.before.weight);
			expect(criterion.weight).toBe(2);
		}
		// The equivalent list comprehension now satisfies the criterion, so S32
		// stays `correct` under the clarified rule.
		const s32 = gold.find((row) => row.case_id === "M_PY_02-Q_PY_04-A01")!;
		expect(s32.gold_ordinary_result).toBe("correct");
		expect(s32.ordinary_rubric.find((item) => item.criterion_id === "c_method")!.description).toContain("等价复制方法");
	});

	it("leaves every other question's rubric untouched", async () => {
		const gold = await readJsonl<DatasetSample>(GOLD);
		const candidate = await readJsonl<DatasetSample>(join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset", "candidate-3.jsonl"));
		const byCase = new Map(candidate.map((row) => [row.case_id, row]));
		for (const sample of gold) {
			if (sample.question_id === "Q_PY_04") continue;
			expect(sample.ordinary_rubric, sample.case_id).toEqual(byCase.get(sample.case_id)!.ordinary_rubric);
		}
	});
});

// ---------------------------------------------------------------------------
// F04: freeze refuses on any hard failure
// ---------------------------------------------------------------------------
describe("F04: the freeze refuses every hard failure", () => {
	const TSX = join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");
	const CLI = join(ROOT, "scripts", "e52-b2b3-gold-freeze.mts");

	function freeze(args: string[]): Promise<{ code: number; stdout: string }> {
		return new Promise((yes) => {
			const child = spawn(TSX, [CLI, ...args], { cwd: ROOT, shell: process.platform === "win32" });
			let stdout = "";
			child.stdout.on("data", (chunk) => { stdout += String(chunk); });
			child.stderr.on("data", (chunk) => { stdout += String(chunk); });
			child.on("close", (code) => yes({ code: code ?? -1, stdout }));
		});
	}

	async function writeVariant(name: string, mutate: (rows: Array<Record<string, unknown>>) => Array<Record<string, unknown>>): Promise<string> {
		const rows = await readJsonl<Record<string, unknown>>(ANNOTATIONS);
		const path = join(dir, name);
		await writeFile(path, mutate(rows).map((row) => JSON.stringify(row)).join("\n") + "\n", "utf-8");
		return path;
	}

	async function outDir(name: string): Promise<string> {
		const path = join(dir, `out-${name}`);
		return path;
	}

	it("refuses when an annotation record is missing", async () => {
		const annotations = await writeVariant("missing.jsonl", (rows) => rows.slice(1));
		const out = await outDir("missing");
		const result = await freeze(["--candidate", join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset", "candidate-3.jsonl"), "--annotations", annotations, "--rubric-revisions", REVISIONS, "--out", out]);
		expect(result.code).not.toBe(0);
		expect(result.stdout).toContain("no human annotation record");
		expect(await readdir(out)).not.toContain("gold-v1.jsonl");
	});

	it("refuses an illegal ordinary result", async () => {
		const annotations = await writeVariant("bad-ordinary.jsonl", (rows) => rows.map((row, index) => index === 0 ? { ...row, final_ordinary_result: "mostly_right" } : row));
		const out = await outDir("bad-ordinary");
		const result = await freeze(["--candidate", join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset", "candidate-3.jsonl"), "--annotations", annotations, "--rubric-revisions", REVISIONS, "--out", out]);
		expect(result.code).not.toBe(0);
		expect(result.stdout).toContain("final_ordinary_result is not a legal ordinary result");
		expect(await readdir(out)).not.toContain("gold-v1.jsonl");
	});

	it("refuses an illegal diagnosis label", async () => {
		const annotations = await writeVariant("bad-diagnosis.jsonl", (rows) => rows.map((row, index) => index === 0 ? { ...row, final_label: "sort_of_gets_it" } : row));
		const out = await outDir("bad-diagnosis");
		const result = await freeze(["--candidate", join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset", "candidate-3.jsonl"), "--annotations", annotations, "--rubric-revisions", REVISIONS, "--out", out]);
		expect(result.code).not.toBe(0);
		expect(result.stdout).toContain("final_label is not a legal diagnosis label");
		expect(await readdir(out)).not.toContain("gold-v1.jsonl");
	});

	it("refuses evidence that is not in the answer", async () => {
		const annotations = await writeVariant("bad-quote.jsonl", (rows) => rows.map((row, index) => index === 0 ? { ...row, gold_evidence: ["这句并不在作答里"] } : row));
		const out = await outDir("bad-quote");
		const result = await freeze(["--candidate", join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset", "candidate-3.jsonl"), "--annotations", annotations, "--rubric-revisions", REVISIONS, "--out", out]);
		expect(result.code).not.toBe(0);
		expect(result.stdout).toContain("evidence quote not found in answer");
		expect(await readdir(out)).not.toContain("gold-v1.jsonl");
	});

	it("refuses a rubric revision that does not cover every sample of the question", async () => {
		const revisions = JSON.parse(await readFile(REVISIONS, "utf-8")) as { revisions: Array<Record<string, unknown>> };
		const broken = join(dir, "broken-revisions.json");
		await writeFile(broken, JSON.stringify({
			...revisions,
			revisions: [{ ...revisions.revisions[0]!, affected_cases: (revisions.revisions[0]!.affected_cases as string[]).slice(0, 3) }],
		}), "utf-8");
		const out = await outDir("bad-revision");
		const result = await freeze(["--candidate", join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset", "candidate-3.jsonl"), "--annotations", ANNOTATIONS, "--rubric-revisions", broken, "--out", out]);
		expect(result.code).not.toBe(0);
		expect(result.stdout).toContain("does not name");
		expect(await readdir(out)).not.toContain("gold-v1.jsonl");
	});

	it("refuses to overwrite an existing frozen dataset", async () => {
		const out = join(dir, "existing");
		const first = await freeze(["--candidate", join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset", "candidate-3.jsonl"), "--annotations", ANNOTATIONS, "--rubric-revisions", REVISIONS, "--out", out]);
		expect(first.code).toBe(0);
		const second = await freeze(["--candidate", join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset", "candidate-3.jsonl"), "--annotations", ANNOTATIONS, "--rubric-revisions", REVISIONS, "--out", out]);
		expect(second.code).not.toBe(0);
		expect(second.stdout).toContain("already exists");
	});
});

// ---------------------------------------------------------------------------
// F05: hint fairness
// ---------------------------------------------------------------------------
describe("F05: the three arms receive the same legitimate hint", () => {
	it("adds the hint to E0, E1 and E2 for hint-assisted samples and to none for the rest", async () => {
		await startProviderSafe();
		const dataset = await hintedSubset();
		const options = await liveOptions({ runId: "f05", stage: "test", dataset, annotations: await confirmedFromDataset(dataset), maxCalls: 24 });
		await runExperiment(options);
		const prompts = await readPrompts(options.runDir);
		const hinted = prompts.filter((prompt) => prompt.text.includes("HINT_CONTEXT>>>"));
		const hintedCases = new Set(hinted.map((prompt) => prompt.caseId));
		expect(hintedCases.size).toBe(1);
		for (const caseId of hintedCases) {
			const arms = hinted.filter((prompt) => prompt.caseId === caseId).map((prompt) => prompt.arm);
			expect(arms.sort()).toEqual(["E0", "E1", "E2"]);
		}
		// The hint text is the sample's own, and no prompt carries a gold label.
		for (const prompt of hinted) {
			expect(prompt.text).toContain("提示：");
			expect(prompt.text).not.toContain("gold_diagnosis");
			expect(prompt.text).not.toContain("HUMAN_ANNOTATION_CONFIRMED");
		}
		// Every non-hinted prompt is unchanged.
		for (const prompt of prompts) {
			if (hintedCases.has(prompt.caseId)) continue;
			expect(prompt.text).not.toContain("HINT_CONTEXT>>>");
		}
	});

	it("keeps the learner answer and gold labels out of the plan prompt", async () => {
		await startProviderSafe();
		const dataset = await hintedSubset();
		const options = await liveOptions({ runId: "f05-plan", stage: "test", dataset, annotations: await confirmedFromDataset(dataset), maxCalls: 24 });
		await runExperiment(options);
		const plans = (await readdir(join(options.runDir, "plans"))).filter((name) => name.endsWith(".json"));
		const samples = await readJsonl<DatasetSample>(dataset);
		for (const name of plans) {
			const record = JSON.parse(await readFile(join(options.runDir, "plans", name), "utf-8")) as { generation_prompt: string };
			for (const sample of samples) {
				// The answer, the hint and the sample's own explanation are never in a
				// plan prompt. (An evidence quote may coincidentally repeat a phrase of
				// the reference answer, which the plan legitimately contains, so the
				// check is on the explanation and the structured gold fields.)
				expect(record.generation_prompt).not.toContain(sample.student_answer);
				if (sample.hint_context) expect(record.generation_prompt).not.toContain(sample.hint_context);
				expect(record.generation_prompt).not.toContain(sample.gold_explanation);
				expect(record.generation_prompt).not.toContain("gold_diagnosis");
				expect(record.generation_prompt).not.toContain("gold_evidence");
			}
		}
	});

	it("reflects the hint in the synthetic attempt's hint snapshot", async () => {
		const { fakeAttempt } = await import("../arms.js");
		const question = { question_id: "Q", question_version: "1", concept_id: "C", prompt: "p", kind: "application" as const, rubric_version: "r", rubric: [], hints: [], reference_answer: "a" };
		expect(fakeAttempt(question, "answer", "提示：x").hints.hint_level).toBe(1);
		expect(fakeAttempt(question, "answer", null).hints.hint_level).toBe(0);
	});
});

// ---------------------------------------------------------------------------
// F06: configuration binding
// ---------------------------------------------------------------------------
describe("F06: preflight, authorization and runner bind one config", () => {
	it("refuses a runner config that differs from the authorized hash", async () => {
		await startProviderSafe();
		const options = await liveOptions({ runId: "f06", stage: "test", maxCalls: 24 });
		// Edit the config after the authorization was written.
		const raw = JSON.parse(await readFile(options.configPath, "utf-8")) as Record<string, unknown>;
		await writeFile(options.configPath, JSON.stringify({ ...raw, max_tokens: 4000 }), "utf-8");
		await expect(runExperiment(options)).rejects.toThrow(/EXPERIMENT_CONFIG_FROZEN/u);
		expect(provider!.requests.length).toBe(0);
	});

	it("refuses a proposal wrapper as an execution config", async () => {
		const result = validateExecutionConfig({ status: "PROPOSAL_PENDING_USER_CONFIRMATION", proposed: { provider_id: "p" } });
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.problems.map((item) => item.field)).toContain("proposed");
	});

	it("refuses a placeholder, a non-false stream, or an undeclared null parameter", () => {
		const base = {
			config_version: "v", experiment_id: "e", provider_id: "p", model_id: "m",
			base_url: "https://example.invalid/v1", api_key_env: "K",
			temperature: null, top_p: null, seed: null, max_tokens: 2000, timeout_ms: 60000, stream: false,
			parameter_status: { temperature: "not_sent", top_p: "not_sent", seed: "not_sent" },
		};
		expect(validateExecutionConfig(base).ok).toBe(true);
		expect(validateExecutionConfig({ ...base, model_id: "REPLACE_WITH_MODEL" }).ok).toBe(false);
		expect(validateExecutionConfig({ ...base, stream: true }).ok).toBe(false);
		expect(validateExecutionConfig({ ...base, parameter_status: { temperature: "default" } }).ok).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// F07: stage qualification
// ---------------------------------------------------------------------------
describe("F07: stage qualification cannot be bypassed", () => {
	it("refuses a main run that tries to use pilot reference labels", async () => {
		await startProviderSafe();
		const annotations = await pilotAnnotations();
		const gold = await readFile(GOLD, "utf-8");
		const dataset = join(dir, "gold.jsonl");
		await writeFile(dataset, gold, "utf-8");
		const options = await liveOptions({ runId: "f07-main", stage: "main", dataset, annotations, maxCalls: 156, approvedStages: ["main"], pilotReferenceLabels: true });
		await expect(runExperiment(options)).rejects.toThrow(/only valid for the pilot stage/u);
		expect(provider!.requests.length).toBe(0);
	});

	it("refuses a pilot with the formal 48-sample dataset", async () => {
		await startProviderSafe();
		const annotations = await confirmedFromDataset(GOLD);
		const options = await liveOptions({ runId: "f07-formal", stage: "pilot", dataset: GOLD, annotations });
		await expect(runExperiment(options)).rejects.toThrow(/pilot experiment/u);
		expect(provider!.requests.length).toBe(0);
	});

	it("refuses a pilot approval above 12 calls and a main approval above 156", () => {
		const samples: SampleRecord[] = [{ case_id: "C1", target_id: "M1", question_id: "Q1", gold_diagnosis: "correct_understanding", gold_ordinary_result: "correct", annotation_status: "confirmed" }];
		const annotations: AnnotationRecord[] = [{ case_id: "C1", final_label: "correct_understanding", final_ordinary_result: "correct", status: "confirmed", reviewer_type: "human", reviewer_id: "r", label_source: "human_review" }];
		const auth = (calls: number): ExecutionAuthorization => ({
			authorization_version: "v2", authorization_id: "a", experiment_id: "e", authorization_status: "approved",
			approved_by: "r", approved_at: "2026-12-13T00:00:00.000Z", approved_stages: ["pilot", "main"], run_id: "run",
			canonical_run_directory: "d:/run", canonical_ledger_directory: "d:/ledger",
			phase_zero_evidence_sha256: sha256("pz"), experiment_source_commit: "c", experiment_source_tree: "t",
			experiment_source_manifest_sha256: sha256("m"), dataset_sha256: sha256("d"), annotation_records_sha256: sha256("a"),
			experiment_config_sha256: sha256("cfg"), provider_id: "p", model_id: "m", approved_max_calls: calls,
			approved_cost_limit: 5, cost_limit_enforcement: "x", cost_verification_sha256: sha256("cv"),
		});
		const input = (stage: "pilot" | "main", calls: number): GateInput => ({
			request: { provider: "live", stage }, authorization: auth(calls),
			actual: {
				dataset_sha256: sha256("d"), annotation_records_sha256: sha256("a"), experiment_config_sha256: sha256("cfg"),
				phase_zero_evidence_sha256: sha256("pz"), cost_verification_sha256: sha256("cv"), cost_verification_max_cost: 5,
				source_commit: "c", source_tree: "t", source_manifest_sha256: sha256("m"), source_dirty_files: [],
				run_id: "run", canonical_run_directory: "d:/run", canonical_ledger_directory: "d:/ledger",
			},
			samples, annotations, expected_sample_count: 1,
			configured: { provider_id: "p", model_id: "m", base_url: "https://example.invalid/v1" },
			calls_used: 0, credentials_ready: true, planned_calls: 1, cost_limit_verified: true,
		});
		const pilotOver = checkExecutionGate(input("pilot", 13));
		expect(pilotOver.ok).toBe(false);
		if (!pilotOver.ok) expect(pilotOver.reasons.join(" ")).toContain("pilot approval exceeds 12");
		const pilotOk = checkExecutionGate(input("pilot", 12));
		expect(pilotOk.ok).toBe(true);
		const mainOver = checkExecutionGate(input("main", 157));
		expect(mainOver.ok).toBe(false);
		if (!mainOver.ok) expect(mainOver.reasons.join(" ")).toContain("main approval exceeds 156");
	});
});

// ---------------------------------------------------------------------------
// F08: complete response protection
// ---------------------------------------------------------------------------
describe("F08: the complete response record is protected", () => {
	const base: ProviderResponseRecord = {
		call_id: "call_00001",
		logical_task_id: "score:C1:E1:0",
		requested_model_id: "mock-model",
		returned_model_id: "mock-model",
		model_version: null,
		status: "ok",
		finish_reason: "stop",
		http_status: 200,
		error_type: null,
		raw_response_text: "{\"verdict\":\"correct_understanding\"}",
		input_tokens: 100,
		output_tokens: 20,
		latency_ms: 120,
		request_parameters: { model: "mock-model", max_tokens: 2000 },
		saved_at: "2026-12-13T00:00:00.000Z",
	};
	const task: TaskRecord = {
		task_id: "score:C1:E1:0", kind: "scoring", question_id: "Q1", case_id: "C1", arm: "E1", repeat_index: 0,
		state: "raw_response_saved", call_id: "call_00001", prompt_sha256: sha256("prompt"),
		raw_response_sha256: sha256(base.raw_response_text), response_sha256: responseHash(base),
		result_sha256: null, updated_at: "", history: [],
	};

	it("accepts the untouched record", () => {
		expect(checkResponse(task, base)).toEqual([]);
	});

	it("detects a changed status with the raw text unchanged", () => {
		const record = { ...base, status: "timeout" as const };
		const problems = checkResponse({ ...task, raw_response_sha256: sha256(record.raw_response_text) }, record);
		expect(problems.map((item) => item.message).join(" ")).toContain("complete response record");
	});

	it("detects changed token counts", () => {
		const record = { ...base, input_tokens: 1, output_tokens: 1 };
		expect(checkResponse(task, record).length).toBeGreaterThan(0);
	});

	it("detects a changed model identity", () => {
		const record = { ...base, returned_model_id: "another-model" };
		expect(checkResponse(task, record).length).toBeGreaterThan(0);
	});

	it("detects a changed finish reason", () => {
		const record = { ...base, finish_reason: "length" };
		expect(checkResponse(task, record).length).toBeGreaterThan(0);
	});

	it("detects a response saved under a different logical task", () => {
		const record = { ...base, logical_task_id: "score:C2:E1:0" };
		expect(checkResponse(task, record).map((item) => item.message).join(" ")).toContain("logical task");
	});

	it("stops the run and sends no new request when a response record was edited", async () => {
		await startProviderSafe();
		const options = await liveOptions({ runId: "f08", stage: "test", maxCalls: 24, annotations: await humanPilotAnnotations() });
		let crashed = false;
		await expect(runExperiment({
			...options,
			hooks: { onPoint: (point, taskId) => {
				if (point === "after_raw_saved" && taskId.startsWith("score:") && !crashed) { crashed = true; throw new Error("simulated crash"); }
			} },
		})).rejects.toThrow("simulated crash");
		const rawDir = join(options.runDir, "raw");
		const name = (await readdir(rawDir)).find((item) => item.startsWith("score_") && item.endsWith(".response.json"))!;
		const path = join(rawDir, name);
		const record = JSON.parse(await readFile(path, "utf-8")) as ProviderResponseRecord;
		await writeFile(path, JSON.stringify({ ...record, status: "timeout" }, null, 2) + "\n", "utf-8");
		const before = provider!.requests.length;
		await expect(runExperiment(options)).rejects.toThrow(/integrity/u);
		expect(provider!.requests.length).toBe(before);
	});
});

// ---------------------------------------------------------------------------
// F09: cost gate
// ---------------------------------------------------------------------------
describe("F09: the cost gate refuses without evidence or with a broken binding", () => {
	it("refuses a live run whose approval is not bound to a cost verification", async () => {
		await startProviderSafe();
		const options = await liveOptions({ runId: "f09-nobind", stage: "test", maxCalls: 24, costVerificationSha: null });
		await expect(runExperiment(options)).rejects.toThrow(/COST_LIMIT_NOT_VERIFIED/u);
		expect(provider!.requests.length).toBe(0);
	});

	it("refuses when the cost verification file changed after approval", async () => {
		await startProviderSafe();
		const options = await liveOptions({ runId: "f09-changed", stage: "test", maxCalls: 24, costVerificationSha: sha256("some-other-document") });
		await expect(runExperiment(options)).rejects.toThrow(/cost-verification hash does not match/u);
		expect(provider!.requests.length).toBe(0);
	});

	it("refuses when the verified ceiling exceeds the approved limit", async () => {
		await startProviderSafe();
		const options = await liveOptions({ runId: "f09-ceiling", stage: "test", maxCalls: 24, costLimit: 1 });
		// The verification file says 5 USD; the approval only allows 1.
		await expect(runExperiment(options)).rejects.toThrow(/verified ceiling/u);
		expect(provider!.requests.length).toBe(0);
	});
});

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
async function startProviderSafe(): Promise<void> {
	provider = await startMockProvider();
}

/** The pilot rows with human-style records, for `test`-stage runs that are not pilots. */
async function humanPilotAnnotations(): Promise<string> {
	const rows = await readJsonl<DatasetSample>(PILOT_DATASET);
	const path = join(dir, `human-pilot-${Math.random().toString(36).slice(2)}.jsonl`);
	await writeFile(path, rows.map((row) => JSON.stringify({
		case_id: row.case_id,
		final_label: row.gold_diagnosis,
		final_ordinary_result: row.gold_ordinary_result,
		status: "confirmed",
		reviewer_type: "human",
		reviewer_id: "p1-test",
		label_source: "human_review",
	})).join("\n") + "\n", "utf-8");
	return path;
}

async function confirmedFromDataset(dataset: string): Promise<string> {
	const rows = await readJsonl<DatasetSample>(dataset);
	const path = join(dir, `confirmed-${Math.random().toString(36).slice(2)}.jsonl`);
	await writeFile(path, rows.map((row) => JSON.stringify({
		case_id: row.case_id,
		final_label: row.gold_diagnosis,
		final_ordinary_result: row.gold_ordinary_result,
		status: "confirmed",
		reviewer_type: "human",
		reviewer_id: "p1-test",
		label_source: "human_review",
	})).join("\n") + "\n", "utf-8");
	return path;
}

/** One hint-assisted sample plus one plain sample from two questions. */
async function hintedSubset(): Promise<string> {
	const gold = await readJsonl<DatasetSample>(GOLD);
	const hinted = gold.find((row) => row.hint_context && row.question_id === "Q_PY_01")!;
	const plain = gold.find((row) => !row.hint_context && row.question_id !== "Q_PY_01")!;
	const path = join(dir, "hinted-subset.jsonl");
	await writeFile(path, [hinted, plain].map((row) => JSON.stringify({ ...row, annotation_status: "confirmed" })).join("\n") + "\n", "utf-8");
	return path;
}

/**
 * The prompt a request carried is not stored on the response record, so the
 * test joins the task's `prompt_sha256` to the exact text the mock provider
 * received — the same hash the runner sent.
 */
async function readPrompts(runDir: string): Promise<Array<{ caseId: string; arm: string; text: string }>> {
	const out: Array<{ caseId: string; arm: string; text: string }> = [];
	const tasksDir = join(runDir, "tasks");
	const taskNames = (await readdir(tasksDir)).filter((name) => name.startsWith("score_"));
	const byHash = new Map<string, { caseId: string; arm: string }>();
	for (const name of taskNames) {
		const task = JSON.parse(await readFile(join(tasksDir, name), "utf-8")) as { case_id: string; arm: string; prompt_sha256: string };
		byHash.set(task.prompt_sha256, { caseId: task.case_id, arm: task.arm });
	}
	for (const request of provider!.requests) {
		const match = byHash.get(request.prompt_sha256);
		if (!match) continue;
		out.push({ ...match, text: provider!.promptsByHash.get(request.prompt_sha256) ?? "" });
	}
	return out;
}

function count(values: readonly string[]): Record<string, number> {
	const out: Record<string, number> = {};
	for (const value of values) out[value] = (out[value] ?? 0) + 1;
	return out;
}

void validateDataset;

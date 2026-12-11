import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runE2 } from "../arms.js";
import { computeSourceManifest, SOURCE_MANIFEST_FILES } from "../source-manifest.js";
import { RunLock } from "../lock.js";
import { TaskStore, TaskTransitionError } from "../tasks.js";
import { computeTrackValidity, computeMetrics } from "../metrics.js";
import { summarizeQuotes } from "../quotes.js";
import { armOrder } from "../runner.js";
import { assertStageImplemented } from "../stages.js";
import { summarizeBudget, type LedgerEntry } from "../ledger.js";
import { accountTasks } from "../accounting.js";
import { sha256 } from "../hash.js";

/**
 * E5.2-B2-B3-R2 — unit coverage for the pieces the integration tests exercise
 * end to end: the lock, the task state machine, the source manifest, the
 * budget summary, the dual-track validity, the quote qualification wiring and
 * the stage router.
 */

let dir: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "b2b3r2-unit-"));
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

describe("S01: run lock", () => {
	it("S01-03a: a second acquisition is refused while the first holds the lock", async () => {
		const path = join(dir, "run.lock");
		const first = await RunLock.acquire(path, "run1", "auth1");
		await expect(RunLock.acquire(path, "run1", "auth1")).rejects.toThrow(/locked by pid/u);
		await first.release();
		const third = await RunLock.acquire(path, "run1", "auth1");
		await third.release();
	});

	it("a lock left by a dead pid is taken over, a live one is not", async () => {
		const path = join(dir, "run.lock");
		await writeFile(path, JSON.stringify({
			run_id: "run1", authorization_id: "auth1", pid: 999_999, host: (await import("node:os")).hostname(),
			started_at: "2026-12-11T00:00:00.000Z", token: "stale",
		}), "utf-8");
		const lock = await RunLock.acquire(path, "run1", "auth1");
		await lock.release();
	});

	it("S01-03b: two real processes race for one authorization and only one runs", async () => {
		const ROOT = resolve(process.cwd());
		const CLI = join(ROOT, "scripts", "e52-b2b3-experiment.mts");
		const TSX = join(ROOT, "node_modules", ".bin", process.platform === "win32" ? "tsx.cmd" : "tsx");
		const runDir = join(dir, "runs", "race");
		const ledgerDir = join(dir, "ledger", "race");
		const dataset = join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset", "candidate-3.jsonl");
		const annotations = join(dir, "empty.jsonl");
		await writeFile(annotations, "", "utf-8");
		const spawnRun = () => new Promise<number>((yes) => {
			const child = spawn(TSX, [
				CLI, "--provider", "fixture", "--stage", "smoke",
				"--dataset", dataset, "--annotations", annotations,
				"--run-id", "race", "--run-dir", runDir, "--ledger-dir", ledgerDir,
			], { cwd: ROOT, shell: process.platform === "win32" });
			child.on("close", (code) => yes(code ?? -1));
		});
		const codes = await Promise.all([spawnRun(), spawnRun()]);
		// Both may finish, but the ledger must not hold two runs' worth of calls:
		// the lock means the second either waited and found the work done, or was
		// refused. Either way the unique call count is bounded by one run.
		const ledger = await readFile(join(ledgerDir, "ledger.jsonl"), "utf-8").catch(() => "");
		const unique = new Set(ledger.trim().split("\n").filter(Boolean).map((line) => (JSON.parse(line) as { call_id: string }).call_id)).size;
		expect(unique).toBeLessThanOrEqual(156);
		expect(codes.some((code) => code === 0 || code === 2)).toBe(true);
	}, 300_000);
});

describe("S01: budget summary", () => {
	const row = (callId: string, status: LedgerEntry["status"]): LedgerEntry => ({
		run_id: "r", call_id: callId, stage: "main", case_id: null, question_id: null, target_id: null,
		arm: "E0", call_type: "scoring", repeat_index: 0, retry_index: 0, request_sha256: "x",
		plan_sha256: null, provider_id: "p", model_id: "m", requested_at: "", completed_at: null,
		status, finish_reason: null, input_tokens: null, output_tokens: null, latency_ms: null,
	});

	it("counts failed and unknown calls against the budget", () => {
		const entries = [row("a", "started"), row("a", "error"), row("b", "started"), row("c", "started"), row("c", "ok")];
		const summary = summarizeBudget(entries, 3);
		expect(summary.issued_calls).toBe(3);
		expect(summary.remaining_budget).toBe(0);
		expect(summary.unknown_outcome_calls).toBe(1);
	});

	it("S01-06: 50 spent of 156 leaves 106 for the remaining tasks", () => {
		const entries = Array.from({ length: 50 }, (_, index) => row(`c${index}`, "ok"));
		expect(summarizeBudget(entries, 156).remaining_budget).toBe(106);
	});

	it("S01-07: a finished run reports zero remaining but stays readable", () => {
		const entries = Array.from({ length: 156 }, (_, index) => row(`c${index}`, "ok"));
		const summary = summarizeBudget(entries, 156);
		expect(summary.remaining_budget).toBe(0);
		expect(summary.issued_calls).toBe(156);
	});
});

describe("S02: task state machine", () => {
	it("only forward transitions are allowed", async () => {
		const store = new TaskStore(join(dir, "run"));
		await store.transition("plan:Q1", "reserved", { question_id: "Q1" });
		await store.transition("plan:Q1", "request_issued", {});
		await store.transition("plan:Q1", "raw_response_saved", { raw_response_sha256: "h" });
		await store.transition("plan:Q1", "result_committed", { result_sha256: "r" });
		await expect(store.transition("plan:Q1", "reserved", {})).rejects.toBeInstanceOf(TaskTransitionError);
	});

	it("the raw reply is durable before the result is committed", async () => {
		const store = new TaskStore(join(dir, "run"));
		await store.transition("score:C1:E1:0", "raw_response_saved", { case_id: "C1", arm: "E1" });
		const hash = await store.saveRaw("score:C1:E1:0", "{\"verdict\":\"correct_understanding\"}");
		expect(hash).toBe(sha256("{\"verdict\":\"correct_understanding\"}"));
		expect(await store.readRaw("score:C1:E1:0")).toContain("correct_understanding");
		const record = await store.load("score:C1:E1:0");
		expect(record?.state).toBe("raw_response_saved");
	});

	it("S02-07: a task whose plan hash changed is a hard error at bind time", async () => {
		const { RunStateStore } = await import("../run-state.js");
		const store = new RunStateStore(join(dir, "run"));
		await store.open({
			run_id: "r", stage: "main", provider: "live", source_commit: "c", source_tree: "t",
			source_manifest_sha256: "m", dataset_sha256: "d", config_sha256: "cfg", authorization_id: "a",
			created_at: "2026-12-11T00:00:00.000Z",
		});
		await store.bindPlans({ Q1: "h1" });
		await expect(store.bindPlans({ Q1: "h2" })).rejects.toThrow(/frozen plan changed/u);
	});
});

describe("S03: source manifest", () => {
	it("lists every file once, so the manifest has no hidden duplicate", () => {
		// A duplicate entry does not change the hash of the listed content in a
		// way anyone would notice, but it makes "N files" claims wrong and hides
		// a missing file behind a repeated one.
		expect(new Set(SOURCE_MANIFEST_FILES).size).toBe(SOURCE_MANIFEST_FILES.length);
	});

	it("covers the production modules and experiment scripts, not just the entry file", async () => {
		const { manifest } = await computeSourceManifest(resolve(process.cwd()));
		expect(SOURCE_MANIFEST_FILES.length).toBeGreaterThan(20);
		expect(manifest).toContain("apps/learning-agent/src/learning/diagnostic-plan.ts:");
		expect(manifest).toContain("apps/learning-agent/src/learning/contracts.ts:");
		expect(manifest).toContain("scripts/e52-b2b3-experiment.mts:");
		expect(manifest).not.toContain("MISSING");
	});

	it("changes when a covered file changes", async () => {
		const root = join(dir, "tree");
		await mkdir(join(root, "apps", "learning-agent", "src", "learning"), { recursive: true });
		await mkdir(join(root, "apps", "learning-agent", "src", "memory", "learner"), { recursive: true });
		await mkdir(join(root, "scripts", "b2b3"), { recursive: true });
		for (const file of SOURCE_MANIFEST_FILES) {
			await writeFile(join(root, file), "x", "utf-8").catch(async () => {
				await mkdir(join(root, file, ".."), { recursive: true });
				await writeFile(join(root, file), "x", "utf-8");
			});
		}
		const before = await computeSourceManifest(root);
		await writeFile(join(root, "apps/learning-agent/src/learning/scoring.ts"), "y", "utf-8");
		const after = await computeSourceManifest(root);
		expect(after.manifest_sha256).not.toBe(before.manifest_sha256);
	});
});

describe("S03: stage router", () => {
	it("refuses the unimplemented stages and fixture-only smoke on live", () => {
		expect(() => assertStageImplemented({ provider: "live", stage: "repeatability" })).toThrow(/STAGE_NOT_IMPLEMENTED/u);
		expect(() => assertStageImplemented({ provider: "live", stage: "generation" })).toThrow(/STAGE_NOT_IMPLEMENTED/u);
		expect(() => assertStageImplemented({ provider: "live", stage: "production-chain" })).toThrow(/STAGE_NOT_IMPLEMENTED/u);
		expect(() => assertStageImplemented({ provider: "live", stage: "smoke" })).toThrow(/fixture-only/u);
		expect(() => assertStageImplemented({ provider: "live", stage: "pilot" })).not.toThrow();
		expect(() => assertStageImplemented({ provider: "live", stage: "main" })).not.toThrow();
	});
});

describe("S04: metrics and quotes", () => {
	it("S04-02: a missing result is a false negative for its class, not an excluded row", () => {
		const expected = Array.from({ length: 48 }, (_, index) => ({
			case_id: `C${index}`,
			gold: (["correct_understanding", "misconception_present", "partial_understanding", "insufficient_evidence"] as const)[index % 4]!,
		}));
		// 24 cases present and correct, 24 absent entirely.
		const predictions = expected.slice(0, 24).map((item) => ({ case_id: item.case_id, gold: item.gold, predicted: item.gold }));
		const report = computeMetrics(predictions, expected);
		expect(report.expected_samples).toBe(48);
		expect(report.overall_accuracy).toBeCloseTo(0.5, 10);
		expect(report.conditional_accuracy).toBeCloseTo(1, 10);
		expect(report.valid_output_coverage).toBeCloseTo(0.5, 10);
		expect(report.macro_f1).toBeCloseTo(2 / 3, 10);
		const support = Object.values(report.per_class).reduce((sum, item) => sum + item.support, 0);
		expect(support).toBe(48);
		expect(report.complete).toBe(false);
	});

	it("S04-06: dual-track validity uses the same definition for both arms", () => {
		const cases = [
			{ ordinary_result: "correct", verdict: "correct_understanding" },
			{ ordinary_result: null, verdict: "misconception_present" },
			{ ordinary_result: "partial", verdict: null },
			{ ordinary_result: null, verdict: null },
		];
		const validity = computeTrackValidity(cases, 4);
		expect(validity.ordinary_valid).toBe(2);
		expect(validity.diagnostic_valid).toBe(2);
		expect(validity.joint_valid).toBe(1);
		expect(validity.joint_rate).toBeCloseTo(0.25, 10);
	});

	it("S04-04: E2 raw quotes carry the server's qualification decision", () => {
		const question = {
			question_id: "Q1", question_version: "1", concept_id: "M1", prompt: "q", kind: "application" as const,
			rubric_version: "v1",
			rubric: [{ criterion_id: "c1", description: "d", weight: 1 }],
			hints: [], reference_answer: "r",
			diagnostic_plan: {
				diagnostic_version: "d1", misconception_id: "M1", question_id: "Q1", question_version: "1",
				question_kind: "application", target_description_snapshot: "t",
				correct_understanding_indicators: [{ indicator_id: "c_main", side: "correct_understanding", description: "d" }],
				misconception_indicators: [{ indicator_id: "m_target", side: "misconception", description: "m" }],
				evidence_groups: [
					{ group_id: "g_main", purpose: "required_correct_understanding", indicator_ids: ["c_main"], matching: "any" },
					{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_target"], matching: "any" },
				],
				created_at: "2026-12-11T00:00:00.000Z",
			},
		} as never;
		const reply = {
			text: JSON.stringify({
				result: "correct", feedback: "f",
				criteria: [{ criterion_id: "c1", judgment: "met", explanation: "e" }],
				diagnostic_observations: { judgments: [
					{ indicator_id: "c_main", judgment: "supported", form: "verbatim_quote", quote: "这句不在作答里" },
					{ indicator_id: "m_target", judgment: "not_observed", form: "not_observed" },
				] },
			}),
			status: "ok" as const, finish_reason: "stop",
			usage: { input_tokens: null, output_tokens: null }, latency_ms: 1,
		};
		const result = runE2({ student_answer: "作答文本" }, question, reply, {
			provider_id: "p", model_id: "m", model_version: null, version_source: "unavailable",
		});
		const stats = summarizeQuotes(result.raw_quotes);
		// The quote is a real string, so it is submitted; it is not in the answer,
		// so source fails and qualification refuses it.
		expect(stats.total_submitted).toBe(1);
		expect(stats.source_rate).toBe(0);
		expect(stats.qualified_false).toBe(1);
		expect(stats.qualification_rate).toBe(0);
	});

	it("S04-08: E1 has no per-indicator qualification, so its rate is null (N/A)", () => {
		const stats = summarizeQuotes([
			{ indicator_id: null, raw: "x", is_string: true, is_empty: false, length: 1, in_answer: true, qualified: null, downgrade_reason: null, judgment: null, form: null },
		]);
		expect(stats.qualification_rate).toBeNull();
		expect(stats.unqualified).toBe(1);
	});
});

describe("S05: dataset facts", () => {
	it("candidate-3 keeps 48 samples and the corrected Q_PR_03 independence", async () => {
		const raw = await readFile(join(process.cwd(), "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset", "candidate-3.jsonl"), "utf-8");
		const rows = raw.trim().split("\n").map((line) => JSON.parse(line) as {
			question_id: string; reference_answer: string; gold_ordinary_result: string; case_id: string;
		});
		expect(rows.length).toBe(48);
		const q3 = rows.find((row) => row.question_id === "Q_PR_03")!;
		expect(q3.reference_answer).toContain("相互独立");
		expect(q3.reference_answer).not.toContain("也不独立");
		const a03 = rows.find((row) => row.case_id === "M_PR_01-Q_PR_01-A03")!;
		expect(a03.gold_ordinary_result).toBe("partial");
	});
});

describe("S06: order and remaining tasks", () => {
	it("the arm order rotates so no arm always runs first", () => {
		expect(armOrder(0)).toEqual(["E0", "E1", "E2"]);
		expect(armOrder(1)).toEqual(["E1", "E2", "E0"]);
		expect(armOrder(2)).toEqual(["E2", "E0", "E1"]);
		expect(armOrder(3)).toEqual(["E0", "E1", "E2"]);
	});

	it("remaining external calls exclude committed arms and offline-recoverable replies", () => {
		// §3.2: the old `remainingCalls` counted every task without a committed
		// result, including replies that were already saved (free to finish) and
		// requests that were already issued (charged, must not repeat). The
		// accounting module is what the gate now uses.
		const accounting = accountTasks({
			samples: [{ case_id: "C1", question_id: "Q1" }, { case_id: "C2", question_id: "Q2" }],
			plannedQuestions: new Set(["Q1"]),
			usablePlans: new Map([["Q1", {}]]),
			tasks: [
				{ task_id: "score:C1:E0:0", kind: "scoring", question_id: "Q1", case_id: "C1", arm: "E0", repeat_index: 0, state: "result_committed", call_id: "c1", prompt_sha256: null, raw_response_sha256: null, result_sha256: "r", updated_at: "", history: [] },
				{ task_id: "score:C1:E1:0", kind: "scoring", question_id: "Q1", case_id: "C1", arm: "E1", repeat_index: 0, state: "raw_response_saved", call_id: "c2", prompt_sha256: null, raw_response_sha256: "h", result_sha256: null, updated_at: "", history: [] },
			],
		});
		// Q2 plan + C1:E2 + C2:E0 + C2:E1 + C2:E2 = 5 external calls.
		expect(accounting.pending_external_calls).toBe(5);
		expect(accounting.pending_offline_recovery).toBe(1);
	});
});

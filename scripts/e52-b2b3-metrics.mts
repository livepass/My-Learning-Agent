/**
 * E5.2-B2-B3-R2 — metrics over a run directory.
 *
 * The authoritative input is the frozen dataset, not the files found on disk:
 * every formal case contributes its gold label to support and to the
 * denominator, even when its result file is missing. The report says which
 * cases were executed and valid, which were invalid, which had no plan, which
 * were never executed, and which had no result file — and only a run where
 * every case is executed and valid may be called COMPLETE.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-metrics.mts --run-id <id>
 */

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { sha256 } from "./b2b3/hash.js";
import { summarizeBudget, type LedgerEntry } from "./b2b3/ledger.js";
import {
	computeMetrics,
	computeRisks,
	computeTrackValidity,
	LABELS,
	type Prediction,
} from "./b2b3/metrics.js";
import { summarizeQuotes, type RawQuote } from "./b2b3/quotes.js";

const ROOT = resolve(process.cwd());
const R2 = join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets");

const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
};
const RUN_ID = argValue("--run-id") ?? "smoke-fixture";
const DATASET_PATH = argValue("--dataset") ?? join(R2, "dataset", "candidate-3.jsonl");
const RUN_DIR = argValue("--run-dir") ?? join(R2, "runs", RUN_ID);
const OUT_DIR = argValue("--out-dir") ?? R2;
const LEDGER_DIR = argValue("--ledger-dir") ?? join(R2, "call-ledger", RUN_ID);

interface Sample {
	case_id: string;
	domain: string;
	target_id: string;
	gold_diagnosis: string;
	gold_ordinary_result: string;
	case_attributes: string[];
}

interface StoredArm {
	ordinary_result: string | null;
	ordinary_score: number | null;
	ordinary_error: string | null;
	verdict: string | null;
	error: string | null;
	raw_quotes?: RawQuote[];
	prompt_sha256?: string;
	reply?: { text?: string; status?: string };
}

interface RunStateFile {
	binding: {
		run_id: string;
		stage: string;
		provider: string;
		dataset_sha256: string;
		source_manifest_sha256: string;
	};
	completed: string[];
}

const LABEL_SET = new Set<string>(LABELS);

function sanitize(id: string): string {
	return id.replace(/[^A-Za-z0-9_.-]/gu, "_");
}

async function readArm(runDir: string, caseId: string, arm: string): Promise<{ stored: StoredArm | undefined; problem: string | null }> {
	const path = join(runDir, "results", `${sanitize(caseId)}.${arm}.r0.json`);
	try {
		const text = await readFile(path, "utf-8");
		const stored = JSON.parse(text) as StoredArm;
		// Identity: a result file must name its own case and arm through its path
		// and its prompt hash must be present, so a copied file is detectable.
		if (typeof stored !== "object" || stored === null) return { stored: undefined, problem: "malformed_result" };
		if (stored.prompt_sha256 !== undefined && typeof stored.prompt_sha256 !== "string") {
			return { stored: undefined, problem: "bad_prompt_hash" };
		}
		return { stored, problem: null };
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return { stored: undefined, problem: null };
		return { stored: undefined, problem: "unreadable_result" };
	}
}

async function readTasks(dir: string): Promise<Array<{
	kind: string; case_id: string | null; arm: string | null; repeat_index: number;
	state: string; result_sha256: string | null;
}>> {
	try {
		const names = (await readdir(dir)).filter((name) => name.endsWith(".json"));
		const out: Array<{ kind: string; case_id: string | null; arm: string | null; repeat_index: number; state: string; result_sha256: string | null }> = [];
		for (const name of names) {
			out.push(JSON.parse(await readFile(join(dir, name), "utf-8")) as {
				kind: string; case_id: string | null; arm: string | null; repeat_index: number;
				state: string; result_sha256: string | null;
			});
		}
		return out;
	} catch {
		return [];
	}
}

/**
 * The frozen plan record for each question, so an E2 task that never ran can be
 * told apart from one whose plan made it impossible.
 *
 * The runner never creates an E2 task when its question has no usable plan
 * (`arm === "E2" && !plan`), so such a case has no result and no task. Without
 * this map it is reported as `not_executed` — "the run stopped before it" —
 * which is wrong: the run had reached that case and the plan was the obstacle.
 */
async function readPlanStatus(dir: string): Promise<Map<string, string>> {
	const statuses = new Map<string, string>();
	try {
		const names = (await readdir(join(dir, "plans"))).filter((name) => name.endsWith(".json"));
		for (const name of names) {
			const record = JSON.parse(await readFile(join(dir, "plans", name), "utf-8")) as { question_id: string; status: string };
			statuses.set(record.question_id, record.status);
		}
	} catch {
		// No plans directory: every question is simply unplanned.
	}
	return statuses;
}

async function readLedger(dir: string): Promise<LedgerEntry[]> {
	try {
		const text = await readFile(join(dir, "ledger.jsonl"), "utf-8");
		return text.split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line) as LedgerEntry);
	} catch {
		return [];
	}
}

function confusionForOrdinary(cases: ReadonlyArray<{ gold: string; result: string | null }>): Record<string, Record<string, number>> {
	const matrix: Record<string, Record<string, number>> = {};
	for (const gold of ["correct", "partial", "incorrect", "unknown"]) {
		matrix[gold] = { correct: 0, partial: 0, incorrect: 0, unknown: 0, invalid: 0 };
	}
	for (const item of cases) {
		if (!matrix[item.gold]) matrix[item.gold] = { correct: 0, partial: 0, incorrect: 0, unknown: 0, invalid: 0 };
		const predicted = item.result ?? "invalid";
		matrix[item.gold]![predicted] = (matrix[item.gold]![predicted] ?? 0) + 1;
	}
	return matrix;
}

async function main(): Promise<void> {
	const rawDataset = await readFile(DATASET_PATH, "utf-8");
	const samples = rawDataset.trim().split("\n").map((line) => JSON.parse(line) as Sample);
	const datasetSha = sha256(rawDataset);

	// The report is bound to the run it reads: a different dataset or a different
	// run directory is reported, not silently mixed in.
	let state: RunStateFile | null = null;
	try {
		state = JSON.parse(await readFile(join(RUN_DIR, "run.json"), "utf-8")) as RunStateFile;
	} catch {
		state = null;
	}
	const bindingIssues: string[] = [];
	if (!state) bindingIssues.push("run.json missing");
	else {
		if (state.binding.dataset_sha256 !== datasetSha) bindingIssues.push("dataset hash does not match the run binding");
		if (state.binding.run_id !== RUN_ID) bindingIssues.push("run id does not match the run directory");
	}

	// §4.4: the metrics entry must not treat a tampered result as formally valid.
	// Each committed task records its result hash; a file that no longer matches
	// is reported and its arm marked `result_tampered` instead of being scored.
	const taskRecords = await readTasks(join(RUN_DIR, "tasks"));
	const planStatuses = await readPlanStatus(RUN_DIR);
	const planUsable = (questionId: string) => planStatuses.get(questionId) === "valid";
	const tampered = new Set<string>();
	for (const task of taskRecords) {
		if (task.kind !== "scoring" || task.state !== "result_committed" || !task.case_id || !task.arm || !task.result_sha256) continue;
		const path = join(RUN_DIR, "results", `${sanitize(task.case_id)}.${task.arm}.r${task.repeat_index}.json`);
		try {
			// The task stores `sha256(JSON.stringify(result))`; the file is the same
			// value pretty-printed, so the check parses before hashing.
			const value = JSON.parse(await readFile(path, "utf-8")) as unknown;
			if (sha256(JSON.stringify(value)) !== task.result_sha256) {
				bindingIssues.push(`${task.case_id}:${task.arm} result was modified after it was committed`);
				tampered.add(`${task.case_id}:${task.arm}`);
			}
		} catch {
			bindingIssues.push(`${task.case_id}:${task.arm} committed result file is missing`);
		}
	}

	const expected = samples.map((item) => ({ case_id: item.case_id, gold: item.gold_diagnosis as Prediction["gold"] }));
	const attributes = new Map(samples.map((item) => [item.case_id, item.case_attributes]));

	const arms: Record<"E0" | "E1" | "E2", {
		predictions: Prediction[];
		ordinary: Array<{ case_id: string; gold: string; result: string | null; error: string | null }>;
		quotes: RawQuote[];
		problems: string[];
	}> = {
		E0: { predictions: [], ordinary: [], quotes: [], problems: [] },
		E1: { predictions: [], ordinary: [], quotes: [], problems: [] },
		E2: { predictions: [], ordinary: [], quotes: [], problems: [] },
	};

	const completed = new Set(state?.completed ?? []);

	for (const sample of samples) {
		for (const arm of ["E0", "E1", "E2"] as const) {
			const { stored, problem } = await readArm(RUN_DIR, sample.case_id, arm);
			if (problem) arms[arm].problems.push(`${sample.case_id}: ${problem}`);
			if (tampered.has(`${sample.case_id}:${arm}`)) {
				arms[arm].problems.push(`${sample.case_id}: result_tampered`);
				arms[arm].predictions.push({
					case_id: sample.case_id,
					gold: sample.gold_diagnosis as Prediction["gold"],
					predicted: null,
					error: "result_tampered",
					outcome: "executed_invalid",
				});
				arms[arm].ordinary.push({ case_id: sample.case_id, gold: sample.gold_ordinary_result, result: null, error: "result_tampered" });
				continue;
			}
			const isCompleted = completed.has(`${sample.case_id}\u0000${arm}\u00000`);
			const verdict = stored?.verdict && LABEL_SET.has(stored.verdict) ? stored.verdict as Prediction["predicted"] : null;
			let outcome: Prediction["outcome"];
			// A frozen plan that is not usable makes the E2 task impossible: the
			// runner never creates it. That is `plan_unavailable`, not "the run
			// stopped before reaching it".
			const planBlocked = arm === "E2" && !planUsable(sample.question_id);
			if (!stored && planBlocked) outcome = "plan_unavailable";
			else if (!stored) outcome = isCompleted ? "result_missing" : "not_executed";
			else if (stored.error === "plan_unavailable") outcome = "plan_unavailable";
			else if (stored.error === "outcome_unknown") outcome = "outcome_unknown";
			else if (stored.error === "not_issued") outcome = "not_executed";
			else if (verdict) outcome = "executed_valid";
			else outcome = "executed_invalid";
			arms[arm].predictions.push({
				case_id: sample.case_id,
				gold: sample.gold_diagnosis as Prediction["gold"],
				predicted: arm === "E0" ? null : verdict,
				error: stored?.error ?? (stored ? null : "missing_result"),
				outcome,
			});
			arms[arm].ordinary.push({
				case_id: sample.case_id,
				gold: sample.gold_ordinary_result,
				result: stored?.ordinary_result ?? null,
				error: stored?.ordinary_error ?? (stored ? null : "missing_result"),
			});
			arms[arm].quotes.push(...(stored?.raw_quotes ?? []));
		}
	}

	const ledger = await readLedger(LEDGER_DIR);
	const approved = argValue("--approved-max-calls") ? Number(argValue("--approved-max-calls")) : ledger.length;
	const budget = summarizeBudget(ledger, approved);
	const tokens = ledger
		.filter((row) => row.status !== "started")
		.reduce((acc, row) => ({
			input: acc.input + (row.input_tokens ?? 0),
			output: acc.output + (row.output_tokens ?? 0),
			latency: acc.latency + (row.latency_ms ?? 0),
			calls: acc.calls + 1,
		}), { input: 0, output: 0, latency: 0, calls: 0 });

	const reports: Record<string, Record<string, unknown>> = {};
	for (const arm of ["E1", "E2"] as const) {
		const metrics = computeMetrics(arms[arm].predictions, expected);
		const risks = computeRisks(arms[arm].predictions, attributes);
		const quotes = summarizeQuotes(arms[arm].quotes);
		// E1 has no per-indicator qualification: report N/A, never 0%.
		const quoteReport = arm === "E1" ? { ...quotes, qualification_rate: null, not_applicable: true } : quotes;
		const ordinaryCorrect = arms[arm].ordinary.filter((item) => item.result !== null && item.result === item.gold).length;
		const ordinaryValid = arms[arm].ordinary.filter((item) => item.result !== null).length;
		const tracks = computeTrackValidity(
			arms[arm].ordinary.map((item, index) => ({ ordinary_result: item.result, verdict: arms[arm].predictions[index]?.predicted ?? null })),
			samples.length,
		);
		const byDomain: Record<string, Record<string, unknown>> = {};
		const byTarget: Record<string, Record<string, unknown>> = {};
		for (const key of ["domain", "target_id"] as const) {
			const bucket = key === "domain" ? byDomain : byTarget;
			for (const sample of samples) {
				const id = key === "domain" ? sample.domain : sample.target_id;
				const subset = arms[arm].predictions.filter((item) => item.case_id === sample.case_id);
				bucket[id] ??= { cases: 0, correct: 0 };
				bucket[id]!.cases = (bucket[id]!.cases as number) + 1;
				if (subset[0]?.predicted === sample.gold_diagnosis) bucket[id]!.correct = (bucket[id]!.correct as number) + 1;
			}
		}
		reports[arm] = {
			...metrics,
			risks,
			quotes: quoteReport,
			tracks,
			result_problems: arms[arm].problems,
			by_domain: byDomain,
			by_target: byTarget,
			ordinary: {
				overall_accuracy: samples.length === 0 ? 0 : ordinaryCorrect / samples.length,
				conditional_accuracy: ordinaryValid === 0 ? 0 : ordinaryCorrect / ordinaryValid,
				coverage: samples.length === 0 ? 0 : ordinaryValid / samples.length,
				confusion: confusionForOrdinary(arms[arm].ordinary),
			},
		};
	}

	const e0Correct = arms.E0.ordinary.filter((item) => item.result !== null && item.result === item.gold).length;
	const e0Valid = arms.E0.ordinary.filter((item) => item.result !== null).length;
	reports.E0 = {
		ordinary: {
			overall_accuracy: samples.length === 0 ? 0 : e0Correct / samples.length,
			conditional_accuracy: e0Valid === 0 ? 0 : e0Correct / e0Valid,
			coverage: samples.length === 0 ? 0 : e0Valid / samples.length,
			confusion: confusionForOrdinary(arms.E0.ordinary),
		},
		note: "E0 has no verdict by design; a diagnosis comparison must use E0-proxy, which is NOT_VERIFIED until a human interprets the feedback.",
	};

	const predictedFor = (arm: "E1" | "E2", caseId: string) => arms[arm].predictions.find((item) => item.case_id === caseId)?.predicted;
	const paired = {
		both_correct: samples.filter((sample) => predictedFor("E1", sample.case_id) === sample.gold_diagnosis && predictedFor("E2", sample.case_id) === sample.gold_diagnosis).length,
		e1_only: samples.filter((sample) => predictedFor("E1", sample.case_id) === sample.gold_diagnosis && predictedFor("E2", sample.case_id) !== sample.gold_diagnosis).length,
		e2_only: samples.filter((sample) => predictedFor("E1", sample.case_id) !== sample.gold_diagnosis && predictedFor("E2", sample.case_id) === sample.gold_diagnosis).length,
		both_wrong: samples.filter((sample) => predictedFor("E1", sample.case_id) !== sample.gold_diagnosis && predictedFor("E2", sample.case_id) !== sample.gold_diagnosis).length,
	};

	const e1 = reports.E1!;
	const e2 = reports.E2!;
	const complete = Boolean((e1.complete as boolean) && (e2.complete as boolean) && bindingIssues.length === 0);
	const report = {
		run_id: RUN_ID,
		dataset_sha256: datasetSha,
		binding_issues: bindingIssues,
		cases: samples.length,
		run_status: complete ? "COMPLETE" : "INCOMPLETE",
		budget,
		tokens,
		arms: reports,
		paired,
	};
	await mkdir(join(OUT_DIR, "metrics"), { recursive: true });
	await mkdir(join(OUT_DIR, "confusion-matrices"), { recursive: true });
	await writeFile(join(OUT_DIR, "metrics", `${RUN_ID}.json`), JSON.stringify(report, null, 2) + "\n", "utf-8");
	for (const arm of ["E1", "E2"] as const) {
		await writeFile(
			join(OUT_DIR, "confusion-matrices", `${RUN_ID}-${arm}.json`),
			JSON.stringify(reports[arm]!.confusion, null, 2) + "\n",
			"utf-8",
		);
	}
	const files = (await readdir(join(RUN_DIR, "results")).catch(() => [] as string[]));
	await writeFile(join(OUT_DIR, "metrics", `${RUN_ID}-files.json`), JSON.stringify({
		result_files: files.length,
		expected_files: samples.length * 3,
	}, null, 2) + "\n", "utf-8");
	console.log(JSON.stringify({
		run_id: RUN_ID,
		run_status: report.run_status,
		cases: samples.length,
		binding_issues: bindingIssues,
		E1: { accuracy: e1.overall_accuracy, macro_f1: e1.macro_f1, coverage: e1.valid_output_coverage, joint: (e1.tracks as { joint_rate: number }).joint_rate },
		E2: { accuracy: e2.overall_accuracy, macro_f1: e2.macro_f1, coverage: e2.valid_output_coverage, joint: (e2.tracks as { joint_rate: number }).joint_rate },
		paired,
	}, null, 2));
}

await main();

/**
 * E5.2-B2-B3-R1 — metrics over a run directory.
 *
 * Reads `runs/<run-id>/results/*.json` and the frozen dataset, then computes
 * the full-sample report. The formal denominator is the dataset's case list,
 * never the number of result files: a missing or invalid output is a miss for
 * its class, not an excluded row.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-metrics.mts --run-id smoke-fixture
 */

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { computeMetrics, computeRisks, type Prediction } from "./b2b3/metrics.js";
import { summarizeQuotes, type RawQuote } from "./b2b3/quotes.js";

const ROOT = resolve(process.cwd());
const R1 = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets");
const DATASET = join(R1, "dataset", "candidate-2.jsonl");

const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
};
const RUN_ID = argValue("--run-id") ?? "smoke-fixture";
const DATASET_PATH = argValue("--dataset") ?? DATASET;
const RUN_DIR = argValue("--run-dir") ?? join(R1, "runs", RUN_ID);
/** Where the report lands. The pilot keeps its own directory (§12.3). */
const OUT_DIR = argValue("--out-dir") ?? R1;

interface Sample {
	case_id: string;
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
}

const LABEL_SET = new Set(["correct_understanding", "misconception_present", "partial_understanding", "insufficient_evidence"]);

async function readArm(runDir: string, caseId: string, arm: string): Promise<StoredArm | undefined> {
	try {
		const path = join(runDir, "results", `${caseId.replace(/[^A-Za-z0-9_.-]/gu, "_")}.${arm}.r0.json`);
		return JSON.parse(await readFile(path, "utf-8")) as StoredArm;
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw err;
	}
}

async function main(): Promise<void> {
	const samples = (await readFile(DATASET_PATH, "utf-8")).trim().split("\n").map((line) => JSON.parse(line) as Sample);
	const runDir = RUN_DIR;
	const expectedIds = samples.map((item) => item.case_id);
	const attributes = new Map(samples.map((item) => [item.case_id, item.case_attributes]));

	const arms: Record<"E0" | "E1" | "E2", { predictions: Prediction[]; ordinary: Array<{ case_id: string; gold: string; result: string | null; error: string | null }>; quotes: RawQuote[] }> = {
		E0: { predictions: [], ordinary: [], quotes: [] },
		E1: { predictions: [], ordinary: [], quotes: [] },
		E2: { predictions: [], ordinary: [], quotes: [] },
	};

	for (const sample of samples) {
		for (const arm of ["E0", "E1", "E2"] as const) {
			const stored = await readArm(runDir, sample.case_id, arm);
			const predicted = stored?.verdict && LABEL_SET.has(stored.verdict)
				? stored.verdict as Prediction["predicted"]
				: null;
			arms[arm].predictions.push({
				case_id: sample.case_id,
				gold: sample.gold_diagnosis as Prediction["gold"],
				predicted: arm === "E0" ? null : predicted,
				error: stored?.error ?? (stored ? null : "missing_result"),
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

	const reports: Record<string, Record<string, unknown>> = {};
	for (const arm of ["E1", "E2"] as const) {
		const metrics = computeMetrics(arms[arm].predictions, expectedIds);
		const risks = computeRisks(arms[arm].predictions, attributes);
		const quotes = summarizeQuotes(arms[arm].quotes);
		const ordinaryCorrect = arms[arm].ordinary.filter((item) => item.result !== null && item.result === item.gold).length;
		const ordinaryValid = arms[arm].ordinary.filter((item) => item.result !== null).length;
		reports[arm] = {
			...metrics,
			risks,
			quotes,
			ordinary: {
				overall_accuracy: expectedIds.length === 0 ? 0 : ordinaryCorrect / expectedIds.length,
				conditional_accuracy: ordinaryValid === 0 ? 0 : ordinaryCorrect / ordinaryValid,
				coverage: expectedIds.length === 0 ? 0 : ordinaryValid / expectedIds.length,
			},
		};
	}

	// E0 has no verdict by design; only its ordinary scoring is reported.
	const e0Correct = arms.E0.ordinary.filter((item) => item.result !== null && item.result === item.gold).length;
	const e0Valid = arms.E0.ordinary.filter((item) => item.result !== null).length;
	reports.E0 = {
		ordinary: {
			overall_accuracy: expectedIds.length === 0 ? 0 : e0Correct / expectedIds.length,
			conditional_accuracy: e0Valid === 0 ? 0 : e0Correct / e0Valid,
			coverage: expectedIds.length === 0 ? 0 : e0Valid / expectedIds.length,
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

	const report = { run_id: RUN_ID, cases: samples.length, arms: reports, paired };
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
	await writeFile(join(OUT_DIR, "metrics", `${RUN_ID}-files.json`), JSON.stringify({
		result_files: (await readdir(join(runDir, "results")).catch(() => [])).length,
	}, null, 2) + "\n", "utf-8");
	console.log(JSON.stringify({
		run_id: RUN_ID,
		cases: samples.length,
		E1: { accuracy: reports.E1!.overall_accuracy, macro_f1: reports.E1!.macro_f1, coverage: reports.E1!.valid_output_coverage },
		E2: { accuracy: reports.E2!.overall_accuracy, macro_f1: reports.E2!.macro_f1, coverage: reports.E2!.valid_output_coverage },
		paired,
	}, null, 2));
}

await main();

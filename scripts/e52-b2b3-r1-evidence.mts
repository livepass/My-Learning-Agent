/**
 * E5.2-B2-B3-R1 — collect the review material for one run (§17 assets).
 *
 * Everything here is derived from files the run already wrote; nothing is
 * recomputed from the model's prose. In particular the quote table is built
 * from the *raw provider reply*, so a quote that qualification downgraded is
 * still in the denominator (F06).
 *
 * Writes under `docs/e5/E5.2-B2-B3-R1/assets/`:
 *   plan-freeze/<run>/plans.jsonl      one row per frozen plan outcome
 *   quote-tests/<run>/quotes.jsonl     every submitted quote + source check
 *   quote-tests/<run>/summary.json     layer statistics
 *   metric-tests/<run>/predictions.jsonl   gold vs E1/E2, one row per case
 *   metric-tests/<run>/summary.json
 *   recovery/<run>/state.json          completed arms and their result hashes
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-r1-evidence.mts --run-id smoke-fixture-c2
 */

import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { summarizeQuotes, type RawQuote } from "./b2b3/quotes.js";

const ROOT = resolve(process.cwd());
const R1 = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets");

const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
};
const RUN_ID = argValue("--run-id") ?? "smoke-fixture-c2";
const DATASET_PATH = argValue("--dataset") ?? join(R1, "dataset", "candidate-2.jsonl");
const RUN_DIR = argValue("--run-dir") ?? join(R1, "runs", RUN_ID);

const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");

interface StoredArm {
	ordinary_result: string | null;
	ordinary_score: number | null;
	ordinary_error: string | null;
	verdict: string | null;
	error: string | null;
	raw_quotes?: RawQuote[];
	prompt_sha256?: string;
}

interface Sample {
	case_id: string;
	question_id: string;
	target_id: string;
	gold_diagnosis: string;
	gold_ordinary_result: string;
	case_attributes: string[];
}

async function readJson<T>(path: string): Promise<T | undefined> {
	try {
		return JSON.parse(await readFile(path, "utf-8")) as T;
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw err;
	}
}

async function main(): Promise<void> {
	const runDir = RUN_DIR;
	const samples = (await readFile(DATASET_PATH, "utf-8")).trim().split("\n").map((line) => JSON.parse(line) as Sample);

	// --- frozen plans ------------------------------------------------------
	const planDir = join(R1, "plan-freeze", RUN_ID);
	await mkdir(planDir, { recursive: true });
	const planFiles = (await readdir(join(runDir, "plans")).catch(() => [])).filter((name) => name.endsWith(".json")).sort();
	const planRows: Array<Record<string, unknown>> = [];
	for (const file of planFiles) {
		const record = await readJson<Record<string, unknown>>(join(runDir, "plans", file));
		if (!record) continue;
		planRows.push({
			question_id: record.question_id,
			target_id: record.target_id,
			status: record.status,
			generation_prompt_sha256: record.generation_prompt_sha256,
			frozen_plan_sha256: record.frozen_plan_sha256,
			reason: record.reason,
			model_identity: record.model_identity,
			indicator_count: Array.isArray((record.frozen_plan as Record<string, unknown> | null)?.correct_understanding_indicators)
				? (record.frozen_plan as { correct_understanding_indicators: unknown[] }).correct_understanding_indicators.length
				: 0,
		});
	}
	await writeFile(join(planDir, "plans.jsonl"), planRows.map((item) => JSON.stringify(item)).join("\n") + "\n", "utf-8");

	// --- quotes, from the raw replies --------------------------------------
	const quoteDir = join(R1, "quote-tests", RUN_ID);
	await mkdir(quoteDir, { recursive: true });
	const quoteRows: Array<Record<string, unknown>> = [];
	const predictionRows: Array<Record<string, unknown>> = [];
	const e1Stats: RawQuote[] = [];
	const e2Stats: RawQuote[] = [];

	for (const sample of samples) {
		const e0 = await readJson<StoredArm>(join(runDir, "results", `${sample.case_id}.E0.r0.json`));
		const e1 = await readJson<StoredArm>(join(runDir, "results", `${sample.case_id}.E1.r0.json`));
		const e2 = await readJson<StoredArm>(join(runDir, "results", `${sample.case_id}.E2.r0.json`));
		for (const [arm, stored] of [["E1", e1], ["E2", e2]] as const) {
			for (const quote of stored?.raw_quotes ?? []) {
				quoteRows.push({
					case_id: sample.case_id,
					arm,
					indicator_id: quote.indicator_id ?? null,
					raw: quote.raw,
					is_string: quote.is_string,
					is_empty: quote.is_empty,
					length: quote.length,
					in_answer: quote.in_answer,
				});
			}
			if (stored?.raw_quotes) {
				(arm === "E1" ? e1Stats : e2Stats).push(...stored.raw_quotes);
			}
		}
		predictionRows.push({
			case_id: sample.case_id,
			question_id: sample.question_id,
			target_id: sample.target_id,
			gold: sample.gold_diagnosis,
			gold_ordinary: sample.gold_ordinary_result,
			case_attributes: sample.case_attributes,
			E0: { ordinary_result: e0?.ordinary_result ?? null, error: e0?.error ?? null },
			E1: { verdict: e1?.verdict ?? null, ordinary_result: e1?.ordinary_result ?? null, error: e1?.error ?? null },
			E2: { verdict: e2?.verdict ?? null, ordinary_result: e2?.ordinary_result ?? null, error: e2?.error ?? null },
		});
	}
	await writeFile(join(quoteDir, "quotes.jsonl"), quoteRows.map((item) => JSON.stringify(item)).join("\n") + "\n", "utf-8");
	await writeFile(join(quoteDir, "summary.json"), JSON.stringify({
		run_id: RUN_ID,
		E1: summarizeQuotes(e1Stats),
		E2: summarizeQuotes(e2Stats),
		note: "来源率以原始模型输出的全部引文字段为分母；空字符串不计为来源。",
	}, null, 2) + "\n", "utf-8");

	// --- predictions -------------------------------------------------------
	const metricDir = join(R1, "metric-tests", RUN_ID);
	await mkdir(metricDir, { recursive: true });
	await writeFile(join(metricDir, "predictions.jsonl"), predictionRows.map((item) => JSON.stringify(item)).join("\n") + "\n", "utf-8");
	const invalid = (arm: "E1" | "E2") => predictionRows.filter((row) => (row[arm] as { verdict: string | null }).verdict === null).length;
	await writeFile(join(metricDir, "summary.json"), JSON.stringify({
		run_id: RUN_ID,
		cases: predictionRows.length,
		E1_invalid: invalid("E1"),
		E2_invalid: invalid("E2"),
		note: "无效输出进入正式分母：缺失与非法都按未命中计。",
	}, null, 2) + "\n", "utf-8");

	// --- recovery ----------------------------------------------------------
	const recoveryDir = join(R1, "recovery", RUN_ID);
	await mkdir(recoveryDir, { recursive: true });
	const state = await readJson<{ binding: Record<string, unknown>; completed: string[] }>(join(runDir, "run.json"));
	const resultFiles = (await readdir(join(runDir, "results")).catch(() => [])).sort();
	const resultHashes: Record<string, string> = {};
	for (const file of resultFiles) {
		const text = await readFile(join(runDir, "results", file), "utf-8");
		resultHashes[file] = sha256(text);
	}
	await writeFile(join(recoveryDir, "state.json"), JSON.stringify({
		run_id: RUN_ID,
		binding: state?.binding ?? null,
		completed_arms: state?.completed.length ?? 0,
		result_files: resultFiles.length,
		result_hashes: resultHashes,
		note: "结果文件写入后不再覆盖；恢复时以 run.json 的完成清单为准。",
	}, null, 2) + "\n", "utf-8");

	console.log(JSON.stringify({
		run: RUN_ID,
		plans: planRows.length,
		quotes: quoteRows.length,
		cases: predictionRows.length,
		completed_arms: state?.completed.length ?? 0,
	}, null, 2));
}

await main();

/**
 * E5.2-B2-B3 — metric recomputation and report tables.
 *
 * Reads the raw per-case execution logs (never the cached metrics file), so a
 * reviewer can rerun it against any stage and check every number. The same
 * functions are used for the main experiment, the repeatability subset and the
 * cost tables.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-metrics.mts --stage smoke --provider fixture
 */

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const ROOT = resolve(process.cwd());
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B3", "assets");
const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
};
const STAGE = argValue("--stage") ?? "smoke";
const PROVIDER = argValue("--provider") ?? "fixture";

const LABELS = ["correct_understanding", "misconception_present", "partial_understanding", "insufficient_evidence"] as const;
type Label = (typeof LABELS)[number];

interface CaseLog {
	case_id: string;
	case_attributes?: string[];
	gold: Label;
	gold_ordinary?: string;
	prompts: Record<string, { sha256: string; text: string } | null>;
	replies: Record<string, { status: string; usage: { input_tokens: number | null; output_tokens: number | null }; latency_ms: number }>;
	results: Record<string, { verdict: string | null; ordinary_result: string | null; error: string | null; quotes: Array<{ quote: string; in_answer: boolean }> }>;
}

async function main(): Promise<void> {
	const dir = join(OUT, "execution-logs", STAGE, PROVIDER);
	const files = (await readdir(dir)).filter((name) => name.endsWith(".json")).sort();
	const cases: CaseLog[] = [];
	for (const file of files) {
		cases.push(JSON.parse(await readFile(join(dir, file), "utf-8")) as CaseLog);
	}

	const metrics = {
		stage: STAGE,
		provider: PROVIDER,
		cases: cases.length,
		arms: {} as Record<string, unknown>,
	};

	for (const arm of ["E1", "E2"] as const) {
		const matrix: Record<string, Record<string, number>> = {};
		for (const gold of LABELS) {
			matrix[gold] = Object.fromEntries(LABELS.map((predicted) => [predicted, 0]));
		}
		let correct = 0;
		let classified = 0;
		const failures: Array<{ case_id: string; error: string | null }> = [];
		for (const item of cases) {
			const predicted = item.results[arm]?.verdict as Label | null;
			if (!predicted || !LABELS.includes(predicted)) {
				failures.push({ case_id: item.case_id, error: item.results[arm]?.error ?? null });
				continue;
			}
			classified += 1;
			matrix[item.gold]![predicted] = (matrix[item.gold]![predicted] ?? 0) + 1;
			if (predicted === item.gold) correct += 1;
		}
		const perClass: Record<string, { precision: number; recall: number; f1: number; support: number }> = {};
		let f1Sum = 0;
		for (const label of LABELS) {
			const tp = matrix[label]![label] ?? 0;
			const support = LABELS.reduce((sum, gold) => sum + (matrix[gold]![label] ?? 0), 0);
			const actual = LABELS.reduce((sum, predicted) => sum + (matrix[label]![predicted] ?? 0), 0);
			const precision = support === 0 ? 0 : tp / support;
			const recall = actual === 0 ? 0 : tp / actual;
			const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
			perClass[label] = { precision, recall, f1, support };
			f1Sum += f1;
		}
		const quotes = cases.flatMap((item) => (item.results[arm]?.quotes ?? []).map((quote) => ({ case_id: item.case_id, ...quote })));
		const latency = cases.map((item) => item.replies[arm]?.latency_ms ?? 0).filter((value) => value > 0);
		const usage = cases.reduce((sum, item) => {
			sum.input += item.replies[arm]?.usage.input_tokens ?? 0;
			sum.output += item.replies[arm]?.usage.output_tokens ?? 0;
			return sum;
		}, { input: 0, output: 0 });
		metrics.arms[arm] = {
			accuracy: classified === 0 ? 0 : correct / classified,
			macro_f1: f1Sum / LABELS.length,
			coverage: cases.length === 0 ? 0 : classified / cases.length,
			matrix,
			per_class: perClass,
			failures,
			quotes: {
				total: quotes.length,
				in_answer: quotes.filter((quote) => quote.in_answer).length,
				source_rate: quotes.length === 0 ? null : quotes.filter((quote) => quote.in_answer).length / quotes.length,
			},
			cost: {
				calls: cases.length,
				input_tokens: usage.input === 0 ? null : usage.input,
				output_tokens: usage.output === 0 ? null : usage.output,
				mean_latency_ms: latency.length === 0 ? null : latency.reduce((sum, value) => sum + value, 0) / latency.length,
			},
		};
	}

	const paired = {
		both_correct: cases.filter((item) => item.results.E1?.verdict === item.gold && item.results.E2?.verdict === item.gold).length,
		e1_only: cases.filter((item) => item.results.E1?.verdict === item.gold && item.results.E2?.verdict !== item.gold).length,
		e2_only: cases.filter((item) => item.results.E1?.verdict !== item.gold && item.results.E2?.verdict === item.gold).length,
		both_wrong: cases.filter((item) => item.results.E1?.verdict !== item.gold && item.results.E2?.verdict !== item.gold).length,
	};

	const e0Correct = cases.filter((item) => item.results.E0?.ordinary_result != null && item.results.E0.ordinary_result === item.gold_ordinary).length;
	// Ordinary gold labels are result-level; a direct comparison is only valid
	// where the dataset carries them, so report coverage alongside.

	// C: other-knowledge errors attributed to the target misconception.
	const otherError = cases.filter((item) => (item.case_attributes ?? []).includes("other_knowledge_error") && item.gold !== "misconception_present");
	const misattributed = (arm: "E1" | "E2") => ({
		numerator: otherError.filter((item) => item.results[arm]?.verdict === "misconception_present").length,
		denominator: otherError.length,
		cases: otherError.filter((item) => item.results[arm]?.verdict === "misconception_present").map((item) => item.case_id),
	});

	const report = {
		...metrics,
		other_error_attribution: { E1: misattributed("E1"), E2: misattributed("E2") },
		paired,
		e0: {
			ordinary_accuracy: cases.length === 0 ? 0 : e0Correct / cases.length,
			classified: cases.filter((item) => item.results.E0?.ordinary_result !== null).length,
			coverage: cases.length === 0 ? 0 : cases.filter((item) => item.results.E0?.ordinary_result !== null).length / cases.length,
			mentioned_gold_verdict: e0Correct,
		},
	};

	await mkdir(join(OUT, "metrics"), { recursive: true });
	await mkdir(join(OUT, "confusion-matrices"), { recursive: true });
	await mkdir(join(OUT, "cost"), { recursive: true });
	await writeFile(join(OUT, "metrics", `${STAGE}-${PROVIDER}-recomputed.json`), JSON.stringify(report, null, 2) + "\n", "utf-8");
	for (const arm of ["E1", "E2"] as const) {
		await writeFile(
			join(OUT, "confusion-matrices", `${STAGE}-${PROVIDER}-${arm}.json`),
			JSON.stringify((metrics.arms[arm] as { matrix: unknown }).matrix, null, 2) + "\n",
			"utf-8",
		);
	}
	await writeFile(
		join(OUT, "cost", `${STAGE}-${PROVIDER}.json`),
		JSON.stringify({ E1: (metrics.arms.E1 as { cost: unknown }).cost, E2: (metrics.arms.E2 as { cost: unknown }).cost }, null, 2) + "\n",
		"utf-8",
	);
	console.log(JSON.stringify({
		stage: STAGE,
		provider: PROVIDER,
		cases: cases.length,
		E1: { accuracy: (metrics.arms.E1 as any).accuracy, macro_f1: (metrics.arms.E1 as any).macro_f1 },
		E2: { accuracy: (metrics.arms.E2 as any).accuracy, macro_f1: (metrics.arms.E2 as any).macro_f1 },
		paired,
	}, null, 2));
}

await main();

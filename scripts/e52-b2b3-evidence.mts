/**
 * E5.2-B2-B3 — extract review material from a run's execution logs.
 *
 * Writes:
 *   assets/diagnostic-judgments/  — the E2 per-indicator observations per case
 *   assets/quote-review/          — every submitted quote and whether it is a
 *                                   real substring of the answer
 *   assets/assessments/           — the ordinary assessment per case
 *   assets/frozen-plans/          — the plan text per fixed question
 *
 * The semantic direction of each quote (does it really support the judgment)
 * cannot be checked by code; the review sheet is left for a human reviewer and
 * is marked `semantic_review: pending`.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-evidence.mts --stage smoke --provider fixture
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

interface CaseLog {
	case_id: string;
	gold: string;
	gold_ordinary?: string;
	replies: Record<string, { text: string; status: string }>;
	results: Record<string, { verdict: string | null; quotes: Array<{ indicator_id?: string; quote: string; in_answer: boolean }>; ordinary_result: string | null }>;
}

async function main(): Promise<void> {
	const dir = join(OUT, "execution-logs", STAGE, PROVIDER);
	const files = (await readdir(dir)).filter((name) => name.endsWith(".json")).sort();
	const cases: CaseLog[] = [];
	for (const file of files) cases.push(JSON.parse(await readFile(join(dir, file), "utf-8")) as CaseLog);

	for (const name of ["diagnostic-judgments", "quote-review", "assessments"]) {
		await mkdir(join(OUT, name), { recursive: true });
	}
	await mkdir(join(OUT, "frozen-plans"), { recursive: true });

	const quoteRows: Array<Record<string, unknown>> = [];
	const judgmentRows: Array<Record<string, unknown>> = [];
	const assessmentRows: Array<Record<string, unknown>> = [];

	for (const item of cases) {
		let observations: unknown = null;
		try {
			const parsed = JSON.parse(item.replies.E2?.text ?? "{}") as { diagnostic_observations?: unknown };
			observations = parsed.diagnostic_observations ?? null;
		} catch { /* not JSON */ }
		judgmentRows.push({
			case_id: item.case_id,
			gold: item.gold,
			verdict: item.results.E2?.verdict ?? null,
			observations,
		});
		for (const quote of item.results.E2?.quotes ?? []) {
			quoteRows.push({
				case_id: item.case_id,
				arm: "E2",
				indicator_id: quote.indicator_id ?? null,
				quote: quote.quote,
				in_answer: quote.in_answer,
				semantic_review: "pending",
			});
		}
		for (const quote of item.results.E1?.quotes ?? []) {
			quoteRows.push({
				case_id: item.case_id,
				arm: "E1",
				indicator_id: null,
				quote: quote.quote,
				in_answer: quote.in_answer,
				semantic_review: "pending",
			});
		}
		assessmentRows.push({
			case_id: item.case_id,
			gold: item.gold,
			gold_ordinary: item.gold_ordinary ?? null,
			E0_ordinary: item.results.E0?.ordinary_result ?? null,
			E1_ordinary: item.results.E1?.ordinary_result ?? null,
			E2_ordinary: item.results.E2?.ordinary_result ?? null,
			E2_verdict: item.results.E2?.verdict ?? null,
		});
	}

	await writeFile(join(OUT, "diagnostic-judgments", `${STAGE}-${PROVIDER}.jsonl`), judgmentRows.map((row) => JSON.stringify(row)).join("\n") + "\n", "utf-8");
	await writeFile(join(OUT, "quote-review", `${STAGE}-${PROVIDER}.jsonl`), quoteRows.map((row) => JSON.stringify(row)).join("\n") + "\n", "utf-8");
	await writeFile(join(OUT, "assessments", `${STAGE}-${PROVIDER}.jsonl`), assessmentRows.map((row) => JSON.stringify(row)).join("\n") + "\n", "utf-8");

	const planFile = join(OUT, "frozen-plans", `${STAGE}-${PROVIDER}.json`);
	const plans = JSON.parse(await readFile(planFile, "utf-8")) as Array<Record<string, unknown>>;
	await writeFile(
		join(OUT, "frozen-plans", `${STAGE}-${PROVIDER}-review.md`),
		[
			`# 计划审核表（${STAGE} / ${PROVIDER}）`,
			"",
			"对每份冻结计划按下列维度人工审核；结构验证通过不等于语义合格。",
			"",
			"| question_id | 目标一致性 | 指标正确性 | 区分度 | 可观察性 | 必要组 | 关键组 | 替代表达 | 可满足性 | 结论 |",
			"|---|---|---|---|---|---|---|---|---|---|",
			...plans.map((plan) => `| ${String(plan.question_id)} | 待审 | 待审 | 待审 | 待审 | 待审 | 待审 | 待审 | 待审 | pending |`),
			"",
		].join("\n"),
		"utf-8",
	);

	console.log(JSON.stringify({
		cases: cases.length,
		judgments: judgmentRows.length,
		quotes: quoteRows.length,
		quotes_in_answer: quoteRows.filter((row) => row.in_answer === true).length,
	}, null, 2));
}

await main();

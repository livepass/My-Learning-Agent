/**
 * E5.2-B2-B3-R2 — annotation review package for candidate-3.
 *
 * Same shape as R1's package, rebuilt against candidate-3 so the blind sheet
 * and the comparison file name the current dataset. `annotation-records.jsonl`
 * stays empty: no human has reviewed anything yet, and writing candidate labels
 * there would fabricate an annotation.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-r2-annotations.mts
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { sha256 } from "./b2b3/hash.js";
import type { DatasetSample } from "./b2b3/dataset-validation.js";

const ROOT = resolve(process.cwd());
const DATASET = join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset", "candidate-3.jsonl");
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "annotations");

function blindOrder(samples: readonly DatasetSample[]): DatasetSample[] {
	return [...samples].sort((left, right) => {
		const l = sha256(`E52-B2B3-R2-blind:${left.case_id}`);
		const r = sha256(`E52-B2B3-R2-blind:${right.case_id}`);
		return l < r ? -1 : l > r ? 1 : 0;
	});
}

async function main(): Promise<void> {
	await mkdir(OUT, { recursive: true });
	const raw = await readFile(DATASET, "utf-8");
	const samples = raw.trim().split("\n").map((line) => JSON.parse(line) as DatasetSample);
	const ordered = blindOrder(samples);

	const blindLines: string[] = [];
	const comparisonLines: string[] = [];
	const sheet: string[] = [];

	sheet.push("# E5.2-B2-B3-R2 人工盲审表（candidate-3）", "");
	sheet.push("> 本表不显示候选标签、候选解释与样本属性。请独立判断后再打开 `annotation-comparison.jsonl`。");
	sheet.push("> 每题的「普通评分」按 rubric 判断；「认知标签」只针对题头列出的目标误区。");
	sheet.push("> 填写结果写入 `annotation-records.jsonl`，`reviewer_type` 必须是 `human`。");
	sheet.push("");

	for (const [index, sample] of ordered.entries()) {
		const blindId = `S${String(index + 1).padStart(2, "0")}`;
		blindLines.push(JSON.stringify({
			blind_id: blindId,
			domain: sample.domain,
			concept: sample.concept,
			target_description: sample.target_description,
			question_id: sample.question_id,
			question: sample.question,
			reference_answer: sample.reference_answer,
			ordinary_rubric: sample.ordinary_rubric,
			student_answer: sample.student_answer,
		}));
		comparisonLines.push(JSON.stringify({
			blind_id: blindId,
			case_id: sample.case_id,
			candidate_diagnosis: sample.gold_diagnosis,
			candidate_ordinary_result: sample.gold_ordinary_result,
			candidate_attributes: sample.case_attributes,
			candidate_ambiguity: sample.ambiguity,
			candidate_explanation: sample.gold_explanation,
			human_diagnosis: null,
			human_ordinary_result: null,
			human_attributes: null,
			disagreement: null,
			final_diagnosis: null,
			final_ordinary_result: null,
			final_reason: null,
		}));

		sheet.push(`## ${blindId}`, "");
		sheet.push(`- 领域：${sample.domain}（${sample.concept}）`);
		sheet.push(`- 目标误区：${sample.target_description}`);
		sheet.push("");
		sheet.push(`**题目**：${sample.question}`);
		sheet.push("");
		sheet.push(`**参考答案**：${sample.reference_answer}`);
		sheet.push("");
		sheet.push("**普通 rubric**：");
		for (const item of sample.ordinary_rubric) {
			sheet.push(`- \`${item.criterion_id}\`（权重 ${item.weight}）：${item.description}`);
		}
		sheet.push("");
		sheet.push(`**学习者答案**：${sample.student_answer}`);
		sheet.push("");
		sheet.push("| 字段 | 填写 |");
		sheet.push("|---|---|");
		sheet.push("| ordinary_result（correct / partial / incorrect） | |");
		sheet.push("| diagnosis_label（correct_understanding / misconception_present / partial_understanding / insufficient_evidence） | |");
		sheet.push("| evidence_quotes（逐字摘自作答） | |");
		sheet.push("| case_attributes | |");
		sheet.push("| ambiguity（true / false） | |");
		sheet.push("| annotation_reason | |");
		sheet.push("");
	}

	await writeFile(join(OUT, "blind-review.jsonl"), blindLines.join("\n") + "\n", "utf-8");
	await writeFile(join(OUT, "annotation-comparison.jsonl"), comparisonLines.join("\n") + "\n", "utf-8");
	await writeFile(join(OUT, "review-sheet.md"), sheet.join("\n"), "utf-8");
	// Empty on purpose: this script cannot know a human's judgment.
	await writeFile(join(OUT, "annotation-records.jsonl"), "", "utf-8");
	await writeFile(join(OUT, "annotation-disagreements.jsonl"), "", "utf-8");

	console.log(JSON.stringify({
		blind_review: blindLines.length,
		comparison: comparisonLines.length,
		records: 0,
		blind_review_sha256: sha256(blindLines.join("\n") + "\n"),
	}, null, 2));
}

await main();

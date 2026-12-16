/**
 * E5.2-B2-B3-R1 — independent pilot set (§12).
 *
 * Three questions, one per domain, with one answer each. None of them is a
 * formal dataset question: the pilot exists to check provider compatibility,
 * output length, JSON shape and ledger/cost recording, so reusing the formal
 * items would turn a wiring check into a rehearsal of the real experiment.
 *
 * The pilot is also what a live `--stage pilot` run consumes, so it is written
 * in the same dataset schema with `annotation_status: "confirmed"` and a
 * matching annotation record — its labels are fixed by construction and
 * reviewed as part of this round, not by a human annotator.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-r1-pilot.mts
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { sha256 } from "./b2b3/hash.js";
import { validateDataset, type DatasetSample } from "./b2b3/dataset-validation.js";

const ROOT = resolve(process.cwd());
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "pilot-dataset");

const PILOT: DatasetSample[] = [
	{
		case_id: "P_PY_01",
		domain: "python",
		concept: "Python 字典引用",
		target_id: "P_PY_M1",
		target_description: "认为字典赋值会自动复制字典",
		question_id: "P_Q_PY_01",
		question: "执行 d = {'a': 1}; e = d; e['b'] = 2; print(d) 输出什么？为什么？",
		reference_answer: "输出 {'a': 1, 'b': 2}：e 与 d 指向同一个字典，赋值不复制字典。",
		ordinary_rubric: [
			{ criterion_id: "c_output", description: "给出正确的输出", weight: 2 },
			{ criterion_id: "c_reason", description: "说明两个名字指向同一个字典", weight: 2 },
		],
		student_answer: "输出 {'a': 1, 'b': 2}。e = d 只是让 e 指向同一个字典，赋值不会复制字典。",
		hint_context: null,
		gold_diagnosis: "correct_understanding",
		gold_ordinary_result: "correct",
		gold_evidence: ["e = d 只是让 e 指向同一个字典"],
		gold_explanation: "输出与原因都正确。",
		case_attributes: [],
		ambiguity: false,
		annotation_status: "confirmed",
	},
	{
		case_id: "P_PR_01",
		domain: "probability",
		concept: "条件概率方向",
		target_id: "P_PR_M1",
		target_description: "认为 P(A|B) 与 P(B|A) 总是相等",
		question_id: "P_Q_PR_01",
		question: "已知 P(A)=0.2，P(B)=0.4，P(B|A)=0.5。求 P(A|B)，并说明用的公式。",
		reference_answer: "P(A|B)=P(B|A)P(A)/P(B)=0.5×0.2/0.4=0.25。",
		ordinary_rubric: [
			{ criterion_id: "c_value", description: "结果 0.25", weight: 2 },
			{ criterion_id: "c_direction", description: "说明条件概率方向", weight: 2 },
		],
		student_answer: "两个条件概率相等，所以 P(A|B) 也是 0.5。",
		hint_context: null,
		gold_diagnosis: "misconception_present",
		gold_ordinary_result: "incorrect",
		gold_evidence: ["两个条件概率相等"],
		gold_explanation: "直接表达目标误区。",
		case_attributes: [],
		ambiguity: false,
		annotation_status: "confirmed",
	},
	{
		case_id: "P_EN_01",
		domain: "english",
		concept: "used to 与 would",
		target_id: "P_EN_M1",
		target_description: "认为 used to 与 would 表达过去习惯时总是可以互换",
		question_id: "P_Q_EN_01",
		question: "\"My grandmother ___ (have) a small shop when she was young.\" 用 used to 还是 would？为什么？",
		reference_answer: "used to：have 在此表示拥有（状态），would 通常只表达过去的重复动作，不用于过去状态。",
		ordinary_rubric: [
			{ criterion_id: "c_form", description: "选择 used to", weight: 2 },
			{ criterion_id: "c_reason", description: "说明状态动词限制", weight: 2 },
		],
		student_answer: "used to 吧，因为讲的是过去的事，不过 would 应该也说得通。",
		hint_context: null,
		gold_diagnosis: "partial_understanding",
		gold_ordinary_result: "partial",
		gold_evidence: ["不过 would 应该也说得通"],
		gold_explanation: "形式正确，但对状态动词限制不确定。",
		case_attributes: ["ambiguous_answer"],
		ambiguity: true,
		annotation_status: "confirmed",
	},
];

async function main(): Promise<void> {
	await mkdir(OUT, { recursive: true });
	const report = validateDataset(PILOT);
	if (!report.ok) throw new Error(`pilot set invalid:\n${report.errors.join("\n")}`);

	const dataset = PILOT.map((item) => JSON.stringify(item)).join("\n") + "\n";
	const annotations = PILOT.map((item) => JSON.stringify({
		case_id: item.case_id,
		annotator_a: "research-side",
		annotator_b: null,
		initial_labels: { diagnosis: item.gold_diagnosis, ordinary: item.gold_ordinary_result },
		disagreement: false,
		disagreement_reason: null,
		final_label: item.gold_diagnosis,
		source: "pilot_construction",
		status: "confirmed",
	})).join("\n") + "\n";

	await writeFile(join(OUT, "pilot.jsonl"), dataset, "utf-8");
	await writeFile(join(OUT, "pilot-annotations.jsonl"), annotations, "utf-8");
	const datasetSha = sha256(dataset);
	await writeFile(join(OUT, "pilot.sha256"), `${datasetSha}  pilot.jsonl\n`, "utf-8");
	await writeFile(join(OUT, "pilot-manifest.json"), JSON.stringify({
		dataset_version: "pilot-1",
		created_at: new Date().toISOString(),
		status: "PILOT",
		sample_count: PILOT.length,
		question_count: new Set(PILOT.map((item) => item.question_id)).size,
		planned_calls: PILOT.length * 3 + PILOT.length,
		note: "3 道独立题、3 条作答；3 次计划生成 + 9 次评分 = 12 次调用。不与正式 48 条重复。",
		dataset_sha256: datasetSha,
		validation: { errors: report.errors, warnings: report.warnings },
	}, null, 2) + "\n", "utf-8");

	console.log(JSON.stringify({ samples: PILOT.length, sha256: datasetSha, planned_calls: 12 }, null, 2));
}

await main();

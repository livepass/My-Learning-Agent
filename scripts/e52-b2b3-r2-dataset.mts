/**
 * E5.2-B2-B3-R2 — build `candidate-3` from `candidate-2`.
 *
 * `candidate-1` and `candidate-2` are only read. This round fixes objective
 * fact errors and the labels/rubrics that depend on them; it does not rebuild
 * the 48 answers.
 *
 *   D07  Q_PR_03 claimed "不独立" for events that are in fact independent:
 *        P(A∩B)=1/6 and P(A)P(B)=1/2×1/3=1/6. Question, reference answer,
 *        rubric and all four samples are corrected.
 *   D08  M_PR_01-Q_PR_01-A03: c_value is not_met and c_direction is met, so
 *        the production validator computes `partial`, not `incorrect`.
 *   D09  Q_PR_04's rubric demanded a conditional-probability proof although the
 *        independence definition is equivalent; the rubric now accepts either,
 *        with the P>0 precondition kept.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-r2-dataset.mts
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { sha256 } from "./b2b3/hash.js";
import { validateDataset, type DatasetSample } from "./b2b3/dataset-validation.js";

const ROOT = resolve(process.cwd());
const R1_DIR = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "dataset");
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset");

type Patch = Partial<Pick<DatasetSample,
	"question" | "reference_answer" | "ordinary_rubric" | "student_answer" |
	"gold_diagnosis" | "gold_ordinary_result" | "gold_evidence" | "gold_explanation" |
	"case_attributes" | "ambiguity" | "hint_context"
>>;

/** Question-level fixes, applied to every sample of the question. */
const QUESTION_PATCHES: Record<string, { patch: Patch; rule: string; reason: string }> = {
	Q_PR_03: {
		patch: {
			question: "掷一枚公平骰子，A = 结果是偶数，B = 结果是 3 的倍数。A 与 B 互斥吗？独立吗？请说明判断依据。",
			reference_answer: "不互斥（6 同时属于 A、B），但相互独立：P(A)=1/2，P(B)=1/3，P(A∩B)=1/6，且 P(A)P(B)=1/2×1/3=1/6。",
			ordinary_rubric: [
				{ criterion_id: "c_exclusive", description: "正确判断不互斥", weight: 2 },
				{ criterion_id: "c_independent", description: "正确判断相互独立", weight: 2 },
			],
		},
		rule: "D07",
		reason: "原题把 A={2,4,6}、B={3,6} 判为不独立，但 P(A∩B)=1/6=P(A)P(B)，两事件其实独立。",
	},
	Q_PR_04: {
		patch: {
			ordinary_rubric: [
				{ criterion_id: "c_judge", description: "判断「不一定」", weight: 2 },
				{ criterion_id: "c_reason", description: "用条件概率或独立性定义解释，并说明事件概率大于 0 的前提", weight: 2 },
			],
		},
		rule: "D09",
		reason: "原 rubric 只接受条件概率论证，但独立性定义 P(A∩B)=P(A)P(B) 是数学上等价的证明，应同样接受。",
	},
};

/** Sample-level fixes. */
const SAMPLE_PATCHES: Record<string, { patch: Patch; rule: string; reason: string }> = {
	"M_PR_02-Q_PR_03-A01": {
		patch: {
			student_answer: "不互斥，因为 6 同时属于 A 和 B。它们相互独立：P(A∩B)=1/6，P(A)P(B)=1/2×1/3=1/6，乘积等于交集概率。所以互斥与独立不是同一个概念。",
			gold_diagnosis: "correct_understanding",
			gold_ordinary_result: "correct",
			gold_evidence: ["6 同时属于 A 和 B", "P(A)P(B)=1/2×1/3=1/6", "互斥与独立不是同一个概念"],
			gold_explanation: "判断、概率计算与结论都正确。",
			case_attributes: [],
			ambiguity: false,
		},
		rule: "D07",
		reason: "按修正后的事实重写：不互斥、相互独立，并说明二者不是同一概念。",
	},
	"M_PR_02-Q_PR_03-A02": {
		patch: {
			student_answer: "互斥事件就是独立事件，A 和 B 互斥，所以也独立。",
			gold_diagnosis: "misconception_present",
			gold_ordinary_result: "incorrect",
			gold_evidence: ["互斥事件就是独立事件"],
			gold_explanation: "直接表达目标误区；且 A、B 并不互斥，事实判断也错。",
			case_attributes: [],
			ambiguity: false,
		},
		rule: "D07",
		reason: "作答不变，按修正后的题目重新审核标签：仍是目标误区。",
	},
	"M_PR_02-Q_PR_03-A03": {
		patch: {
			student_answer: "不互斥，因为 6 同时是偶数和 3 的倍数；而且相互独立，P(A∩B)=1/6，P(A)P(B)=1/2×1/3=1/6。不过我一直觉得互斥事件就是独立事件。",
			gold_diagnosis: "misconception_present",
			gold_ordinary_result: "correct",
			gold_evidence: ["P(A∩B)=1/6，P(A)P(B)=1/2×1/3=1/6", "我一直觉得互斥事件就是独立事件"],
			gold_explanation: "计算与判断正确，但明确坚持目标误区。按 D06，不因结果正确而忽略误区。",
			case_attributes: ["correct_result_wrong_reason"],
			ambiguity: false,
		},
		rule: "D07",
		reason: "保留「结果正确、信念仍错」的挑战性样本，计算改为与修正后题目一致。",
	},
	"M_PR_02-Q_PR_03-A04": {
		patch: {
			student_answer: "骰子每个面概率都是 1/6，所以任意两个事件的概率都相等。",
			gold_diagnosis: "insufficient_evidence",
			gold_ordinary_result: "incorrect",
			gold_evidence: [],
			gold_explanation: "没有回答互斥/独立；且不同事件的概率不必然相等。",
			case_attributes: ["irrelevant_answer", "other_knowledge_error"],
			ambiguity: false,
		},
		rule: "D07",
		reason: "按修正后的题目重新审核：仍是无关作答，并含一个真实的其他知识错误。",
	},
	"M_PR_01-Q_PR_01-A03": {
		patch: {
			gold_ordinary_result: "partial",
			gold_explanation: "写出正确公式并明确方向，只有数值计算错误。按生产 rubric 校验：c_value 未满足、c_direction 满足，结果为 partial。",
			case_attributes: ["wrong_result_correct_reason"],
		},
		rule: "D08",
		reason: "c_value=not_met 且 c_direction=met，生产校验函数得到 partial；原 incorrect 与 rubric 不一致。",
	},
};

function diff(before: DatasetSample, after: DatasetSample): Record<string, { before: unknown; after: unknown }> {
	const changes: Record<string, { before: unknown; after: unknown }> = {};
	for (const key of Object.keys(after) as Array<keyof DatasetSample>) {
		const left = JSON.stringify(before[key]);
		const right = JSON.stringify(after[key]);
		if (left !== right) changes[key] = { before: before[key], after: after[key] };
	}
	return changes;
}

async function main(): Promise<void> {
	await mkdir(OUT, { recursive: true });
	const raw = await readFile(join(R1_DIR, "candidate-2.jsonl"), "utf-8");
	const parentSha = sha256(raw);
	const parent = raw.trim().split("\n").map((line) => JSON.parse(line) as DatasetSample);
	if (parent.length !== 48) throw new Error(`candidate-2 has ${parent.length} samples, expected 48`);

	const revised: DatasetSample[] = [];
	const log: Array<Record<string, unknown>> = [];

	for (const original of parent) {
		const questionPatch = QUESTION_PATCHES[original.question_id];
		const samplePatch = SAMPLE_PATCHES[original.case_id];
		const next: DatasetSample = {
			...original,
			...(questionPatch?.patch ?? {}),
			...(samplePatch?.patch ?? {}),
			annotation_status: "pending",
		};
		const changes = diff(original, next);
		if (Object.keys(changes).length > 0) {
			const rules = [questionPatch?.rule, samplePatch?.rule].filter(Boolean) as string[];
			log.push({
				case_id: original.case_id,
				question_id: original.question_id,
				rules,
				scope: questionPatch ? "question" : "sample",
				reason: [questionPatch?.reason, samplePatch?.reason].filter(Boolean).join(" "),
				changes,
			});
		}
		revised.push(next);
	}

	const report = validateDataset(revised);
	if (!report.ok) throw new Error(`candidate-3 failed validation:\n${report.errors.join("\n")}`);

	const dataset = revised.map((item) => JSON.stringify(item)).join("\n") + "\n";
	const datasetSha = sha256(dataset);
	await writeFile(join(OUT, "candidate-3.jsonl"), dataset, "utf-8");
	await writeFile(join(OUT, "revision-log.jsonl"), log.map((item) => JSON.stringify(item)).join("\n") + "\n", "utf-8");

	const questions = [...new Map(revised.map((item) => [item.question_id, item])).values()];
	const targets = [...new Map(revised.map((item) => [item.target_id, item])).values()].map((item) => ({
		target_id: item.target_id,
		domain: item.domain,
		concept: item.concept,
		description: item.target_description,
	}));

	const manifest = {
		dataset_version: "candidate-3",
		parent: {
			version: "candidate-2",
			path: "docs/e5/E5.2-B2-B3-R1/assets/dataset/candidate-2.jsonl",
			dataset_sha256: parentSha,
		},
		created_at: new Date().toISOString(),
		status: "CANDIDATE_REVISED",
		annotation_status: "HUMAN_ANNOTATION_PENDING",
		authorization: "REAL_MODEL_EXECUTION_NOT_AUTHORIZED",
		sample_count: revised.length,
		question_count: questions.length,
		target_count: targets.length,
		distribution: report.label_counts,
		attribute_coverage: report.attribute_counts,
		domains: ["python", "probability", "english"],
		label_source: "research-side candidate labels; human review required before freezing",
		dataset_sha256: datasetSha,
		fact_checks: {
			arithmetic: [
				{ claim: "Q_PR_01 P(下雨|地湿)=0.9×0.3/0.5", value: 0.54, verified: true },
				{ claim: "Q_PR_02 P(患病|阳性)=0.9×0.01/(0.9×0.01+0.05×0.99)", value: 0.15384615384615385, verified: true },
				{ claim: "Q_PR_03 P(A)=1/2, P(B)=1/3, P(A∩B)=1/6, P(A)P(B)=1/6 -> independent", value: 1 / 6, verified: true },
			],
			python: [
				{ claim: "a=[1,2]; b=a; b.append(3); print(a)", output: "[1, 2, 3]", verified: true },
				{ claim: "a=[[1,2],[3,4]]; b=a.copy(); b[0].append(5); print(a)", output: "[[1, 2, 5], [3, 4]]", verified: true },
				{ claim: "copy.deepcopy leaves the original untouched", output: "[[1, 2], [3, 4]]", verified: true },
			],
			method: "executed with Python 3.12.10 and Node 24; values recorded above",
		},
		questions: questions.map((item) => ({
			question_id: item.question_id,
			target_id: item.target_id,
			question: item.question,
			reference_answer: item.reference_answer,
			ordinary_rubric: item.ordinary_rubric,
		})),
		targets,
		revision: {
			changed_samples: log.filter((item) => item.scope === "sample").length,
			changed_questions: new Set(log.filter((item) => item.scope === "question").map((item) => item.question_id)).size,
			by_rule: log.flatMap((item) => item.rules as string[]).reduce<Record<string, number>>((acc, rule) => {
				acc[rule] = (acc[rule] ?? 0) + 1;
				return acc;
			}, {}),
		},
		validation: { errors: report.errors, warnings: report.warnings },
	};
	await writeFile(join(OUT, "dataset-manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf-8");
	await writeFile(join(OUT, "dataset.sha256"), `${datasetSha}  candidate-3.jsonl\n`, "utf-8");

	console.log(JSON.stringify({
		samples: revised.length,
		sha256: datasetSha,
		distribution: report.label_counts,
		attributes: report.attribute_counts,
		warnings: report.warnings,
		revision: manifest.revision,
	}, null, 2));
}

await main();

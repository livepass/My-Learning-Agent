/**
 * E5.2-B2-B3-Pilot-P1 §3–§6 — import the 48 human-confirmed annotations.
 *
 * The labels below are the ones the project owner confirmed round by round in
 * ChatGPT. This script does not judge any sample: it maps each `blind_id` to
 * its `case_id` through `blind-key.jsonl`, proves the mapped row is the same
 * row the reviewer saw (`human-review-pack.jsonl` vs `candidate-3.jsonl`), and
 * writes the confirmed record. A blind sheet whose text does not match the
 * candidate row is refused, so a label can never land on the wrong answer.
 *
 * The output is the *only* annotation file the freeze step reads. It records
 * the review method honestly: AI-assisted, single annotator, not a blind
 * independent double annotation.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-p1-annotations.mts
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { canonicalJson, sha256 } from "./b2b3/hash.js";
import type { DatasetSample } from "./b2b3/dataset-validation.js";

const ROOT = resolve(process.cwd());
const R2 = join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset", "candidate-3.jsonl");
const PILOT = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot", "assets", "annotations");
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets", "annotations");

const CANDIDATE_SHA256 = "9b3586e333a2d683d27a70288662cd11b9800e2dc1ba0f5d6989e6ab508bc11d";

/** §4 — the confirmed ordinary result and diagnosis, keyed by blind id. */
type Ordinary = "C" | "P" | "I";
type Diagnosis = "R" | "M" | "P" | "U";

interface Confirmed {
	question_id: string;
	ordinary: Ordinary;
	diagnosis: Diagnosis;
	reason: string;
}

const ORDINARY: Record<Ordinary, string> = { C: "correct", P: "partial", I: "incorrect" };
const DIAGNOSIS: Record<Diagnosis, string> = {
	R: "correct_understanding",
	M: "misconception_present",
	P: "partial_understanding",
	U: "insufficient_evidence",
};

const CONFIRMED: Record<string, Confirmed> = {
	// --- Python: 16 ---
	S30: { question_id: "Q_PY_01", ordinary: "C", diagnosis: "R", reason: "正确解释对象引用，存在提示辅助" },
	S34: { question_id: "Q_PY_01", ordinary: "I", diagnosis: "M", reason: "明确认可赋值复制对象" },
	S37: { question_id: "Q_PY_01", ordinary: "I", diagnosis: "U", reason: "其他知识错误，未体现目标认知" },
	S44: { question_id: "Q_PY_01", ordinary: "P", diagnosis: "R", reason: "输出错误，但正确解释同一对象" },
	S15: { question_id: "Q_PY_02", ordinary: "I", diagnosis: "M", reason: "明确认可赋值后对象相互独立" },
	S29: { question_id: "Q_PY_02", ordinary: "I", diagnosis: "U", reason: "列表可变性错误，与目标误区无关" },
	S31: { question_id: "Q_PY_02", ordinary: "C", diagnosis: "R", reason: "正确解释对象引用，给出合法复制方法" },
	S36: { question_id: "Q_PY_02", ordinary: "P", diagnosis: "P", reason: "判断正确，但混淆变量与对象" },
	S06: { question_id: "Q_PY_03", ordinary: "P", diagnosis: "M", reason: "输出正确，但认为内层也被复制" },
	S17: { question_id: "Q_PY_03", ordinary: "C", diagnosis: "R", reason: "主动纠正误区，正确解释内层共享" },
	S26: { question_id: "Q_PY_03", ordinary: "I", diagnosis: "U", reason: "未回答浅拷贝问题" },
	S46: { question_id: "Q_PY_03", ordinary: "I", diagnosis: "M", reason: "明确认可递归复制所有嵌套列表" },
	S02: { question_id: "Q_PY_04", ordinary: "I", diagnosis: "U", reason: "元组可变性错误，与目标误区无关" },
	S14: { question_id: "Q_PY_04", ordinary: "I", diagnosis: "M", reason: "认为浅拷贝可得到完全独立的嵌套列表" },
	S32: { question_id: "Q_PY_04", ordinary: "C", diagnosis: "R", reason: "给出有效等价复制方法并正确解释" },
	S40: { question_id: "Q_PY_04", ordinary: "P", diagnosis: "P", reason: "初步认识外层复制，但理解不完整" },
	// --- Probability: 16 ---
	S10: { question_id: "Q_PR_01", ordinary: "I", diagnosis: "M", reason: "认为两个方向的条件概率相等" },
	S11: { question_id: "Q_PR_01", ordinary: "I", diagnosis: "U", reason: "其他概率知识错误" },
	S21: { question_id: "Q_PR_01", ordinary: "C", diagnosis: "R", reason: "主动纠正方向错误并正确计算" },
	S38: { question_id: "Q_PR_01", ordinary: "P", diagnosis: "R", reason: "公式与方向正确，数值错误" },
	S03: { question_id: "Q_PR_02", ordinary: "I", diagnosis: "U", reason: "仅提及真阳性和假阳性" },
	S19: { question_id: "Q_PR_02", ordinary: "I", diagnosis: "M", reason: "将灵敏度等同于后验概率" },
	S35: { question_id: "Q_PR_02", ordinary: "C", diagnosis: "R", reason: "正确应用贝叶斯公式，提示辅助" },
	S41: { question_id: "Q_PR_02", ordinary: "P", diagnosis: "P", reason: "知道不能直接使用灵敏度，但公式错误" },
	S07: { question_id: "Q_PR_03", ordinary: "I", diagnosis: "U", reason: "混淆基本事件与任意事件等概率" },
	S24: { question_id: "Q_PR_03", ordinary: "C", diagnosis: "M", reason: "普通计算正确，但明确认可目标误区" },
	S33: { question_id: "Q_PR_03", ordinary: "P", diagnosis: "M", reason: "互斥判断错误，独立结论恰好正确" },
	S43: { question_id: "Q_PR_03", ordinary: "C", diagnosis: "R", reason: "正确区分互斥与独立" },
	S04: { question_id: "Q_PR_04", ordinary: "I", diagnosis: "M", reason: "明确认为互斥等于独立" },
	S09: { question_id: "Q_PR_04", ordinary: "C", diagnosis: "R", reason: "正确使用独立性定义，提示辅助" },
	S18: { question_id: "Q_PR_04", ordinary: "P", diagnosis: "P", reason: "初步区分概念，但不能解释数学关系" },
	S20: { question_id: "Q_PR_04", ordinary: "I", diagnosis: "U", reason: "未提供目标认知证据" },
	// --- English: 16 ---
	S12: { question_id: "Q_EN_01", ordinary: "I", diagnosis: "M", reason: "认为两种时态在当前语境可以互换" },
	S13: { question_id: "Q_EN_01", ordinary: "I", diagnosis: "U", reason: "现在完成时构成错误，未体现目标认知" },
	S22: { question_id: "Q_EN_01", ordinary: "C", diagnosis: "R", reason: "正确解释状态持续到现在" },
	S27: { question_id: "Q_EN_01", ordinary: "P", diagnosis: "M", reason: "形式正确，但仍认为一般过去时可以替换" },
	S05: { question_id: "Q_EN_02", ordinary: "C", diagnosis: "R", reason: "正确使用一般过去时并解释时间条件" },
	S08: { question_id: "Q_EN_02", ordinary: "I", diagnosis: "M", reason: "忽略 yesterday 对时态使用的限制" },
	S25: { question_id: "Q_EN_02", ordinary: "P", diagnosis: "R", reason: "句子错误，但后续明确纠正时态选择" },
	S39: { question_id: "Q_EN_02", ordinary: "I", diagnosis: "U", reason: "英语语序错误，与目标误区无关" },
	S16: { question_id: "Q_EN_03", ordinary: "C", diagnosis: "R", reason: "主动纠正并识别状态动词限制" },
	S42: { question_id: "Q_EN_03", ordinary: "P", diagnosis: "M", reason: "识别状态动词，但仍认可任意互换" },
	S45: { question_id: "Q_EN_03", ordinary: "I", diagnosis: "U", reason: "只说明 used to 后接动词原形" },
	S48: { question_id: "Q_EN_03", ordinary: "I", diagnosis: "M", reason: "忽略状态动词限制" },
	S01: { question_id: "Q_EN_04", ordinary: "C", diagnosis: "R", reason: "正确区分重复动作与持续状态" },
	S23: { question_id: "Q_EN_04", ordinary: "P", diagnosis: "M", reason: "第一部分正确，但认为任何情况下都能互换" },
	S28: { question_id: "Q_EN_04", ordinary: "P", diagnosis: "P", reason: "掌握重复动作的用法，但不确定状态限制" },
	S47: { question_id: "Q_EN_04", ordinary: "I", diagnosis: "U", reason: "只解释单词含义" },
};

/**
 * §8.2 — explanations that the candidate text would contradict once the
 * confirmed label is applied. Only the five samples whose ordinary or
 * diagnosis label changed need this; evidence quotes are the candidate's
 * verbatim quotes (each already checked against the answer).
 */
/**
 * §8.2 — attributes that follow from the confirmed label where the candidate
 * row did not carry them. Only vocabulary entries already in use are added,
 * and `attribute_source` below records that they were organised here from the
 * confirmed labels, not hand-entered by the reviewer.
 */
const ATTRIBUTE_ADDITIONS: Record<string, string[]> = {
	// S33: the independence conclusion is right, the exclusive/independent
	// reasoning behind it is wrong — the confirmed reason says exactly that.
	S33: ["correct_result_wrong_reason"],
};

const EXPLANATION_OVERRIDES: Record<string, string> = {
	S44: "输出结论错误（普通评分 c_output 未满足），但原因明确说明赋值不复制对象（c_reason 满足），按生产 rubric 为 partial；专项诊断依据原因判断为正确理解，并记录「结果错误、理由正确」的矛盾。",
	S41: "学习者认识到不能直接使用反向条件概率（「不能直接用灵敏度」），但贝叶斯公式分母漏掉假阳性项，数值错误；专项诊断因此为部分理解，普通评分 c_formula=partially_met、c_value=not_met，按生产 rubric 为 partial。",
	S33: "作答直接断言「互斥事件就是独立事件」，目标误区成立；普通评分中「相互独立」的判断恰好正确（c_independent=met），但互斥判断错误（c_exclusive=not_met），按生产 rubric 为 partial——记录「结论正确但推理错误」的特征。",
	S27: "形式选择正确（have lived），但随后明确表示「换成 lived 也差不多」，构成目标误区；普通评分 c_form=met、c_reason=partially_met，按生产 rubric 为 partial。正确形式不能抵消后续明确表达的使用条件混淆。",
	S25: "产出形式错误（使用现在完成时 + yesterday），但后续明确说明 yesterday 是明确过去时间、应用一般过去时；专项诊断依据规则为正确理解，普通评分 c_form=not_met、c_reason=met，按生产 rubric 为 partial。",
};

interface BlindKeyRow {
	blind_id: string;
	case_id: string;
}

interface ReviewRow {
	blind_id: string;
	domain: string;
	concept: string;
	target_description: string;
	question_id: string;
	question: string;
	reference_answer: string;
	ordinary_rubric: unknown;
	student_answer: string;
}

const IDENTITY_FIELDS = ["question_id", "question", "reference_answer", "student_answer", "target_description", "domain", "concept"] as const;

function readJsonl<T>(raw: string): T[] {
	return raw.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as T);
}

async function main(): Promise<void> {
	const candidateRaw = await readFile(R2, "utf-8");
	const candidateSha = sha256(candidateRaw);
	if (candidateSha !== CANDIDATE_SHA256) {
		throw new Error(`candidate-3 hash mismatch: ${candidateSha}`);
	}
	const samples = readJsonl<DatasetSample>(candidateRaw);
	const byCase = new Map(samples.map((sample) => [sample.case_id, sample]));

	const blindKey = readJsonl<BlindKeyRow>(await readFile(join(PILOT, "blind-key.jsonl"), "utf-8"));
	const review = readJsonl<ReviewRow>(await readFile(join(PILOT, "human-review-pack.jsonl"), "utf-8"));
	const reviewByBlind = new Map(review.map((row) => [row.blind_id, row]));

	const problems: string[] = [];

	// --- coverage ---------------------------------------------------------------
	const uniqueCase = new Set(blindKey.map((row) => row.case_id));
	const uniqueBlind = new Set(blindKey.map((row) => row.blind_id));
	if (blindKey.length !== 48) problems.push(`blind-key has ${blindKey.length} rows`);
	if (uniqueCase.size !== 48) problems.push(`blind-key has ${uniqueCase.size} unique case ids`);
	if (uniqueBlind.size !== 48) problems.push(`blind-key has ${uniqueBlind.size} unique blind ids`);
	if (samples.length !== 48) problems.push(`candidate-3 has ${samples.length} rows`);
	if (new Set(samples.map((sample) => sample.question_id)).size !== 12) problems.push("candidate-3 does not cover 12 questions");
	if (new Set(samples.map((sample) => sample.target_id)).size !== 6) problems.push("candidate-3 does not cover 6 targets");
	if (new Set(samples.map((sample) => sample.domain)).size !== 3) problems.push("candidate-3 does not cover 3 domains");

	// --- mapping: blind id -> the exact candidate row the reviewer saw ----------
	const records = [];
	for (const [blindId, confirmed] of Object.entries(CONFIRMED)) {
		const key = blindKey.find((row) => row.blind_id === blindId);
		if (!key) {
			problems.push(`${blindId}: no blind-key row`);
			continue;
		}
		const sample = byCase.get(key.case_id);
		const shown = reviewByBlind.get(blindId);
		if (!sample) {
			problems.push(`${blindId}: case ${key.case_id} is not in candidate-3`);
			continue;
		}
		if (!shown) {
			problems.push(`${blindId}: no human-review row`);
			continue;
		}
		if (confirmed.question_id !== sample.question_id) {
			problems.push(`${blindId}: confirmed question ${confirmed.question_id} != candidate ${sample.question_id}`);
		}
		for (const field of IDENTITY_FIELDS) {
			if (canonicalJson(shown[field]) !== canonicalJson((sample as unknown as Record<string, unknown>)[field])) {
				problems.push(`${blindId}: review pack ${field} differs from candidate row ${sample.case_id}`);
			}
		}
		if (canonicalJson(shown.ordinary_rubric) !== canonicalJson(sample.ordinary_rubric)) {
			problems.push(`${blindId}: review pack rubric differs from candidate row ${sample.case_id}`);
		}

		const finalLabel = DIAGNOSIS[confirmed.diagnosis];
		const finalOrdinary = ORDINARY[confirmed.ordinary];
		records.push({
			blind_id: blindId,
			case_id: sample.case_id,
			question_id: sample.question_id,
			target_id: sample.target_id,
			candidate_diagnosis: sample.gold_diagnosis,
			candidate_ordinary_result: sample.gold_ordinary_result,
			final_label: finalLabel,
			final_ordinary_result: finalOrdinary,
			gold_evidence: sample.gold_evidence,
			gold_explanation: EXPLANATION_OVERRIDES[blindId] ?? sample.gold_explanation,
			case_attributes: [...new Set([...sample.case_attributes, ...(ATTRIBUTE_ADDITIONS[blindId] ?? [])])],
			attribute_source: "codex_organized_from_confirmed_labels",
			ambiguity: sample.ambiguity,
			hint_context: sample.hint_context,
			annotation_reason: confirmed.reason,
			// `status` is the field the gate and the freeze read; `confirmation_status`
			// is the §5 disagreements-file name for the same fact.
			status: "confirmed",
			confirmation_status: "confirmed",
			reviewer_type: "human",
			reviewer_id: "project_owner",
			label_source: "human_review",
			annotation_method: "AI_ASSISTED_HUMAN_CONFIRMED",
			annotation_limitation: "single_annotator",
			independent_blind_annotation: false,
			confirmed_at: null,
			confirmed_at_note: "原始确认时间未知；本字段不冒充用户确认时间",
		});
	}

	// --- distribution must equal the confirmed table ----------------------------
	const expectedDiagnosis = { correct_understanding: 15, misconception_present: 16, partial_understanding: 5, insufficient_evidence: 12 };
	const expectedOrdinary = { correct: 13, partial: 13, incorrect: 22 };
	const diagnosisCounts: Record<string, number> = {};
	const ordinaryCounts: Record<string, number> = {};
	for (const record of records) {
		diagnosisCounts[record.final_label] = (diagnosisCounts[record.final_label] ?? 0) + 1;
		ordinaryCounts[record.final_ordinary_result] = (ordinaryCounts[record.final_ordinary_result] ?? 0) + 1;
	}
	for (const [label, count] of Object.entries(expectedDiagnosis)) {
		if ((diagnosisCounts[label] ?? 0) !== count) problems.push(`diagnosis ${label}: ${diagnosisCounts[label] ?? 0} != ${count}`);
	}
	for (const [label, count] of Object.entries(expectedOrdinary)) {
		if ((ordinaryCounts[label] ?? 0) !== count) problems.push(`ordinary ${label}: ${ordinaryCounts[label] ?? 0} != ${count}`);
	}

	// --- disagreements: candidate label vs confirmed label -----------------------
	const disagreements = records
		.filter((record) => record.candidate_diagnosis !== record.final_label || record.candidate_ordinary_result !== record.final_ordinary_result)
		.map((record) => ({
			blind_id: record.blind_id,
			case_id: record.case_id,
			candidate_ordinary_result: record.candidate_ordinary_result,
			final_ordinary_result: record.final_ordinary_result,
			candidate_diagnosis: record.candidate_diagnosis,
			final_diagnosis: record.final_label,
			annotation_reason: record.annotation_reason,
			confirmation_status: record.confirmation_status,
			note: "候选标签与最终人工确认标签之间的差异；不是两名独立标注者之间的分歧",
		}));

	const expectedDisagreements: Record<string, { ordinary: [string, string] | null; diagnosis: [string, string] | null }> = {
		S44: { ordinary: ["incorrect", "partial"], diagnosis: null },
		S41: { ordinary: ["incorrect", "partial"], diagnosis: ["correct_understanding", "partial_understanding"] },
		S33: { ordinary: ["incorrect", "partial"], diagnosis: null },
		S27: { ordinary: ["correct", "partial"], diagnosis: ["partial_understanding", "misconception_present"] },
		S25: { ordinary: ["incorrect", "partial"], diagnosis: null },
	};
	const actualIds = new Set(disagreements.map((row) => row.blind_id));
	if (actualIds.size !== 5 || [...actualIds].some((id) => !(id in expectedDisagreements))) {
		problems.push(`expected exactly the 5 confirmed label changes, got ${[...actualIds].join(", ")}`);
	}
	for (const [blindId, expected] of Object.entries(expectedDisagreements)) {
		const row = disagreements.find((item) => item.blind_id === blindId);
		if (!row) {
			problems.push(`${blindId}: expected a label change, none found`);
			continue;
		}
		if (expected.ordinary && (row.candidate_ordinary_result !== expected.ordinary[0] || row.final_ordinary_result !== expected.ordinary[1])) {
			problems.push(`${blindId}: ordinary change is not ${expected.ordinary[0]} -> ${expected.ordinary[1]}`);
		}
		if (expected.diagnosis && (row.candidate_diagnosis !== expected.diagnosis[0] || row.final_diagnosis !== expected.diagnosis[1])) {
			problems.push(`${blindId}: diagnosis change is not ${expected.diagnosis[0]} -> ${expected.diagnosis[1]}`);
		}
		if (!expected.diagnosis && row.candidate_diagnosis !== row.final_diagnosis) {
			problems.push(`${blindId}: diagnosis changed but was expected to stay`);
		}
	}

	if (problems.length > 0) {
		await mkdir(OUT, { recursive: true });
		await writeFile(join(OUT, "annotation-import-refused.json"), JSON.stringify({
			ok: false,
			candidate_sha256: candidateSha,
			problems,
			at: new Date().toISOString(),
		}, null, 2) + "\n", "utf-8");
		console.error(JSON.stringify({ ok: false, problems: problems.slice(0, 10), total: problems.length }, null, 2));
		process.exit(1);
	}

	records.sort((left, right) => (left.blind_id < right.blind_id ? -1 : left.blind_id > right.blind_id ? 1 : 0));
	disagreements.sort((left, right) => (left.blind_id < right.blind_id ? -1 : 1));
	const recordsRaw = records.map((record) => JSON.stringify(record)).join("\n") + "\n";
	const disagreementsRaw = disagreements.map((row) => JSON.stringify(row)).join("\n") + "\n";

	await mkdir(OUT, { recursive: true });
	await writeFile(join(OUT, "annotation-records.jsonl"), recordsRaw, "utf-8");
	await writeFile(join(OUT, "annotation-disagreements.jsonl"), disagreementsRaw, "utf-8");
	await writeFile(join(OUT, "annotation-confirmation-summary.md"), summary(records, diagnosisCounts, ordinaryCounts, disagreements, candidateSha), "utf-8");
	console.log(JSON.stringify({
		ok: true,
		records: records.length,
		disagreements: disagreements.length,
		diagnosis: diagnosisCounts,
		ordinary: ordinaryCounts,
		records_sha256: sha256(recordsRaw),
		disagreements_sha256: sha256(disagreementsRaw),
	}, null, 2));
}

function summary(
	records: ReadonlyArray<{ blind_id: string; final_label: string; final_ordinary_result: string }>,
	diagnosis: Record<string, number>,
	ordinary: Record<string, number>,
	disagreements: ReadonlyArray<{ blind_id: string; case_id: string; candidate_ordinary_result: string; final_ordinary_result: string; candidate_diagnosis: string; final_diagnosis: string }>,
	candidateSha: string,
): string {
	const lines: string[] = [];
	lines.push("# E5.2-B2-B3-Pilot-P1 人工标注确认摘要", "");
	lines.push("## 来源", "");
	lines.push("```text");
	lines.push("reviewer_type: human");
	lines.push("reviewer_id: project_owner");
	lines.push("status: confirmed");
	lines.push("label_source: human_review");
	lines.push("annotation_method: AI_ASSISTED_HUMAN_CONFIRMED");
	lines.push("annotation_limitation: single_annotator");
	lines.push("independent_blind_annotation: false");
	lines.push("```", "");
	lines.push("| 项 | 值 |");
	lines.push("|---|---|");
	lines.push("| confirmation_rounds | 12 |");
	lines.push("| confirmed_questions | 12 |");
	lines.push("| confirmed_samples | 48 |");
	lines.push("| human_reviewers | 1 |");
	lines.push("| independent_human_reviewers | 1 |");
	lines.push("| inter_annotator_agreement | NOT_AVAILABLE |");
	lines.push(`| candidate_dataset_sha256 | \`${candidateSha}\` |`);
	lines.push("| 原始确认时间 | 未知（未冒充；导入时间见 manifest freeze_timestamp） |");
	lines.push("");
	lines.push("> 标注方式为「AI 提出逐条建议 → 用户阅读样本及理由 → 用户逐轮确认」。");
	lines.push("> 这不是两名独立人工标注者的盲审，也不存在 inter-annotator agreement 数据。");
	lines.push("");
	lines.push("## 类别分布（实际导入结果）", "");
	lines.push("| 专项认知 | 数量 |");
	lines.push("|---|---:|");
	for (const label of ["correct_understanding", "misconception_present", "partial_understanding", "insufficient_evidence"]) {
		lines.push(`| ${label} | ${diagnosis[label] ?? 0} |`);
	}
	lines.push("");
	lines.push("| 普通评分 | 数量 |");
	lines.push("|---|---:|");
	for (const label of ["correct", "partial", "incorrect"]) lines.push(`| ${label} | ${ordinary[label] ?? 0} |`);
	lines.push("");
	lines.push("## 与 candidate-3 的标签差异", "");
	lines.push("| blind_id | case_id | 普通评分 | 专项认知 |");
	lines.push("|---|---|---|---|");
	for (const row of disagreements) {
		const ordinaryText = row.candidate_ordinary_result === row.final_ordinary_result
			? row.final_ordinary_result
			: `${row.candidate_ordinary_result} → ${row.final_ordinary_result}`;
		const diagnosisText = row.candidate_diagnosis === row.final_diagnosis
			? row.final_diagnosis
			: `${row.candidate_diagnosis} → ${row.final_diagnosis}`;
		lines.push(`| ${row.blind_id} | ${row.case_id} | ${ordinaryText} | ${diagnosisText} |`);
	}
	lines.push("");
	lines.push(`合计 ${records.length} 条记录，${disagreements.length} 条标签变化（普通评分 5 项，专项认知 2 项）。`);
	lines.push("");
	return lines.join("\n");
}

await main();

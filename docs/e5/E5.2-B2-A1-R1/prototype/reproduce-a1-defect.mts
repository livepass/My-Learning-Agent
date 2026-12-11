/**
 * E5.2-B2-A1-R1 缺陷复现脚本。
 *
 * 目的：在**不修改 A1 代码**的前提下，用 A1 的 `diagnose` 跑 R01 的输入，
 * 证明 A1 的 `positive_progress` 会把“误区侧非关键指标 supported”算作正面进展，
 * 从而把一份**没有任何正确理解证据**的作答判成 `partial_understanding`。
 *
 * 运行：npx tsx docs/e5/E5.2-B2-A1-R1/prototype/reproduce-a1-defect.mts
 * 产物：docs/e5/E5.2-B2-A1-R1/assets/experiments/a1-defect-reproduction.json
 *
 * 全部输入为合成文本，不调用 Provider，不进入生产调用链。
 */

import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { diagnose as diagnoseA1 } from "../../E5.2-B2-A1/prototype/diagnostic-core.mts";
import { diagnose as diagnoseR1, validatePlan as validatePlanR1 } from "./diagnostic-core.mts";
import { M1_ID, PY_CONCEPT_ID, createMisconceptionId, attempt } from "./fixtures.mts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const OUT = join(ROOT, "assets", "experiments", "a1-defect-reproduction.json");

const M1_DESCRIPTION = "认为 Python 浅拷贝会递归复制所有嵌套对象";

// 与 run-experiments.mts 的 R_PLAN 保持一致：两个必要组、一个辅助组、一个关键组，
// m_aux 不属于任何组。
const PLAN = {
	diagnostic_version: "d1",
	misconception_id: M1_ID,
	question_id: "q_r01",
	question_version: "v1",
	question_kind: "application",
	correct_understanding_indicators: [
		{ indicator_id: "c_req_a", side: "correct_understanding", description: "必要正确理解 A（外层）" },
		{ indicator_id: "c_req_b", side: "correct_understanding", description: "必要正确理解 B（内层）" },
		{ indicator_id: "c_sup", side: "correct_understanding", description: "辅助正确理解" },
	],
	misconception_indicators: [
		{ indicator_id: "m_sig", side: "misconception", description: "关键误区表现" },
		{ indicator_id: "m_aux", side: "misconception", description: "非关键误区表现（不属于任何组）" },
	],
	evidence_groups: [
		{ group_id: "g_req_a", purpose: "required_correct_understanding", indicator_ids: ["c_req_a"], matching: "any" },
		{ group_id: "g_req_b", purpose: "required_correct_understanding", indicator_ids: ["c_req_b"], matching: "any" },
		{ group_id: "g_sup", purpose: "supporting_correct_understanding", indicator_ids: ["c_sup"], matching: "any" },
		{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_sig"], matching: "any" },
	],
} as const;

const QUESTION = { question_id: "q_r01", question_version: "v1", question_kind: "application" };
const ANSWER = "外层是新对象，内层是同一个对象。";

const R01_JUDGMENTS = [
	{ indicator_id: "c_req_a", judgment: "not_observed", form: "not_observed" },
	{ indicator_id: "c_req_b", judgment: "not_observed", form: "not_observed" },
	{ indicator_id: "c_sup", judgment: "not_observed", form: "not_observed" },
	{ indicator_id: "m_sig", judgment: "not_observed", form: "not_observed" },
	{ indicator_id: "m_aux", judgment: "supported", form: "verbatim_quote", quote: "内层是同一个对象" },
] as const;

const att = attempt("a_R01", ANSWER);
const model = { attempt_id: att.attempt_id, judgments: R01_JUDGMENTS };

// A1 的 diagnose 只做 TypeScript 类型约束，运行时不会拦下这份计划；
// 这里用 as never 绕过编译期检查，正是要证明“静态类型不构成运行时保证”。
const a1 = diagnoseA1({
	plan: PLAN as never,
	question: QUESTION,
	attempt: att,
	model: model as never,
	authoritative_misconception_id: M1_ID,
});

const r1 = diagnoseR1({
	plan: PLAN,
	question: QUESTION,
	attempt: att,
	model,
	authoritative_misconception_id: M1_ID,
});

const a1Verdict = a1.status === "diagnosed" ? a1.verdict : `REJECTED:${a1.code}`;
const r1Verdict = r1.status === "diagnosed" ? r1.verdict : `REJECTED:${r1.code}`;

const report = {
	note: "Synthetic answer only. A1 is not modified; this script imports it read-only.",
	misconception_id: M1_ID,
	misconception_id_recomputed: createMisconceptionId(PY_CONCEPT_ID, M1_DESCRIPTION),
	plan_validation_r1: validatePlanR1(PLAN),
	input: {
		answer: ANSWER,
		answer_sha256: att.answer_sha256,
		question: QUESTION,
		raw_model_output: model,
	},
	a1: {
		status: a1.status,
		verdict: a1Verdict,
		basis: a1.status === "diagnosed" ? a1.basis : null,
		path: a1.path,
	},
	r1: {
		status: r1.status,
		verdict: r1Verdict,
		basis: r1.status === "diagnosed" ? r1.basis : null,
		path: r1.path,
	},
	defect_confirmed:
		a1Verdict === "partial_understanding" && r1Verdict === "insufficient_evidence",
	explanation:
		"A1 的 positive_progress 由 qualified 中任意 judgment==='supported' 产生，未限定侧别；" +
		"m_aux 属于误区侧且不在任何组内，它的 supported 仍把 positive_progress 置为 true，" +
		"于是落到 R4 分支得到 partial_understanding。R1 把来源限定为正确理解侧且属于正确证据组的" +
		"qualified supported，因此同一输入得到 insufficient_evidence。",
};

await mkdir(dirname(OUT), { recursive: true });
await writeFile(OUT, JSON.stringify(report, null, 2), "utf8");

process.stdout.write(
	`A1: ${a1Verdict}\nR1: ${r1Verdict}\ndefect_confirmed: ${report.defect_confirmed}\n`,
);
if (!report.defect_confirmed) process.exitCode = 1;

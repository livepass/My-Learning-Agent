/**
 * E5.2-B2-B3-Pilot-P1 §17 — conservative cost estimation for the pilot (12
 * calls) and a preliminary estimate for main (156 calls).
 *
 * The inputs are the *actual* prompt strings the runner builds: plan prompts
 * from `buildPlanPrompt`, E0/E2 scoring prompts from `buildScoringPrompt`, and
 * E1's prompt from the experiment adapter. Token counts are estimated
 * conservatively from UTF-8 byte length (1 token ≤ 1 byte for these texts is a
 * safe over-estimate for mixed CJK/ASCII under Qwen's tokenizer — it is not a
 * measurement). Output is bounded by the config's `max_completion_tokens`
 * plus its documented tolerance (P2 field; P1 used `max_tokens`).
 *
 * Prices are the ones recorded in the execution config, with the highest
 * regional tier used as the ceiling. The result is a *bound*, never a bill.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-p1-cost.mts
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { buildPlanPrompt } from "./b2b3/plan-freeze.js";
import { buildScoringPrompt } from "./b2b3/arms.js";
import { sha256 } from "./b2b3/hash.js";
import type { DatasetSample } from "./b2b3/dataset-validation.js";
import type { LearningQuestion } from "../apps/learning-agent/src/memory/learner/types.js";
import { loadExecutionConfig } from "./b2b3/config.js";

const ROOT = resolve(process.cwd());
const P1 = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets");
const PILOT = join(P1, "..", "..", "E5.2-B2-B3-R1", "assets", "pilot-dataset", "pilot.jsonl");
const CONFIG = join(P1, "configurations", "pilot-execution-config.json");

/** Bytes → conservative token bound. ASCII-heavy English ≈ 0.25 tok/char; CJK ≈ 1 tok/char. 1 token per byte over-covers both. */
function tokenUpperBound(text: string): number {
	return Buffer.byteLength(text, "utf-8");
}

/** E1's prompt, mirrored from the runner so the estimate covers it. */
function e1PromptLength(sample: DatasetSample): number {
	const rubric = sample.ordinary_rubric.map((item) => `- ${item.criterion_id}：${item.description}（权重 ${item.weight}）`).join("\n");
	return tokenUpperBound([
		"你是一位严谨的评分与诊断助手。请同时完成普通评分和专项诊断。",
		"只输出一个 JSON 对象，不要输出代码块标记、解释或其他文字。",
		"顶层字段：",
		'- "ordinary_assessment"：对象，字段 "result"、"feedback"、"criteria"',
		'- "diagnosis"：对象，字段 "verdict"、"explanation"、"evidence_quotes"',
		"",
		"## 待验证的历史目标误区",
		"历史目标误区：", sample.target_description,
		"判定类别：", "correct_understanding / misconception_present / partial_understanding / insufficient_evidence",
		"",
		"<<<QUESTION", sample.question, "QUESTION>>>",
		"<<<RUBRIC", rubric, "RUBRIC>>>",
		"<<<REFERENCE_ANSWER", sample.reference_answer, "REFERENCE_ANSWER>>>",
		"<<<STUDENT_ANSWER", sample.student_answer, "STUDENT_ANSWER>>>",
	].join("\n"));
}

function questionOf(sample: DatasetSample): LearningQuestion {
	return {
		question_id: sample.question_id,
		question_version: "1",
		concept_id: sample.target_id,
		prompt: sample.question,
		kind: "application",
		rubric_version: "b2b3-v1",
		rubric: sample.ordinary_rubric,
		hints: [],
		reference_answer: sample.reference_answer,
	};
}

async function main(): Promise<void> {
	const loaded = await loadExecutionConfig(CONFIG);
	if (!loaded.ok) throw new Error(`execution config invalid: ${JSON.stringify(loaded.problems)}`);
	const config = loaded.config;
	const pricing = (config.pricing ?? {}) as { input_price?: number; output_price?: number; currency?: string };
	const inputPrice = pricing.input_price;
	const outputPrice = pricing.output_price;
	if (typeof inputPrice !== "number" || typeof outputPrice !== "number") {
		throw new Error("execution config has no pricing; cost cannot be bounded");
	}

	const raw = await readFile(PILOT, "utf-8");
	const samples = raw.trim().split("\n").map((line) => JSON.parse(line) as DatasetSample);
	if (samples.length !== 3) throw new Error(`pilot dataset has ${samples.length} samples`);

	// --- per-call prompt bounds -------------------------------------------------
	const questions = [...new Map(samples.map((sample) => [sample.question_id, sample])).values()];
	const planPrompts = questions.map((sample) => tokenUpperBound(buildPlanPrompt({
		target_description: sample.target_description,
		question: sample.question,
		reference_answer: sample.reference_answer,
		ordinary_rubric: sample.ordinary_rubric,
	})));
	const e0Prompts = samples.map((sample) => tokenUpperBound(buildScoringPrompt({ question: questionOf(sample), answer: sample.student_answer })));
	const e1Prompts = samples.map((sample) => e1PromptLength(sample));
	// E2's prompt is the E0 prompt plus the frozen plan section. No plan exists
	// yet, so bound it as the E0 prompt plus a 3,000-token allowance for the plan
	// block (well above the 12-indicator / 8-group ceiling).
	const E2_PLAN_ALLOWANCE = 3000;
	const e2Prompts = e0Prompts.map((length) => length + E2_PLAN_ALLOWANCE);
	// P2 replaced `max_tokens` with `max_completion_tokens` (which covers the
	// chain of thought). This historical P1 script reads the new field so it
	// keeps compiling; a P1-shaped config is refused by `loadExecutionConfig`.
	const outputPerCall = config.max_completion_tokens + config.output_limit_tolerance;

	const callBounds = {
		plan_generation: { calls: planPrompts.length, input: sum(planPrompts) },
		e0: { calls: e0Prompts.length, input: sum(e0Prompts) },
		e1: { calls: e1Prompts.length, input: sum(e1Prompts) },
		e2: { calls: e2Prompts.length, input: sum(e2Prompts) },
	};
	const totalCalls = Object.values(callBounds).reduce((acc, item) => acc + item.calls, 0);
	const totalInput = Object.values(callBounds).reduce((acc, item) => acc + item.input, 0);
	const totalOutput = totalCalls * outputPerCall;

	// Conservative: bill every input token and the full max_tokens on every call,
	// in USD, rounded up to cents.
	const cost = (totalInput / 1_000_000) * inputPrice + (totalOutput / 1_000_000) * outputPrice;
	const ceiling = Math.ceil(cost * 100) / 100;

	const pilot = {
		stage: "pilot",
		calls: { plan_generation: 3, e0: 3, e1: 3, e2: 3, total: totalCalls },
		input_tokens_upper_bound: totalInput,
		output_tokens_upper_bound: totalOutput,
		output_bound_basis: `max_completion_tokens + tolerance = ${outputPerCall} × ${totalCalls} calls`,
		token_method: "UTF-8 byte length as an upper bound (not a measurement)",
		pricing: { currency: pricing.currency ?? "USD", input_per_1m: inputPrice, output_per_1m: outputPrice },
		conservative_max_cost: ceiling,
		not_a_bill: true,
	};

	// --- main: 12 plan + 144 scoring --------------------------------------------
	const gold = await readFile(join(P1, "dataset", "gold-v1.jsonl"), "utf-8").catch(() => "");
	const goldSamples = gold ? gold.trim().split("\n").map((line) => JSON.parse(line) as DatasetSample) : [];
	const mainQuestions = [...new Map(goldSamples.map((sample) => [sample.question_id, sample])).values()];
	const mainPlan = mainQuestions.map((sample) => tokenUpperBound(buildPlanPrompt({
		target_description: sample.target_description,
		question: sample.question,
		reference_answer: sample.reference_answer,
		ordinary_rubric: sample.ordinary_rubric,
	})));
	const mainE0 = goldSamples.map((sample) => tokenUpperBound(buildScoringPrompt({ question: questionOf(sample), answer: sample.student_answer })));
	const mainE1 = goldSamples.map((sample) => e1PromptLength(sample));
	const mainE2 = mainE0.map((length) => length + E2_PLAN_ALLOWANCE);
	const mainCalls = mainPlan.length + mainE0.length + mainE1.length + mainE2.length;
	const mainInput = sum(mainPlan) + sum(mainE0) + sum(mainE1) + sum(mainE2);
	const mainOutput = mainCalls * outputPerCall;
	const mainCost = (mainInput / 1_000_000) * inputPrice + (mainOutput / 1_000_000) * outputPrice;

	const mainEstimate = goldSamples.length === 0 ? null : {
		stage: "main",
		calls: { plan_generation: mainPlan.length, e0: mainE0.length, e1: mainE1.length, e2: mainE2.length, total: mainCalls },
		input_tokens_upper_bound: mainInput,
		output_tokens_upper_bound: mainOutput,
		conservative_max_cost: Math.ceil(mainCost * 100) / 100,
		preliminary: true,
		note: "初步估算；获得 Pilot 实测 Token 后仍需更新，不得当作实际账单",
	};

	const document = {
		generated_at: new Date().toISOString(),
		execution_config_sha256: sha256(loaded.raw),
		currency: pricing.currency ?? "USD",
		// The pilot ceiling is the figure an approval is bound to; it is stated at
		// the top level so the preflight and the runner read one number.
		conservative_max_cost: ceiling,
		approved_stage: "pilot",
		approved_calls: totalCalls,
		pricing_source: "https://www.alibabacloud.com/help/en/model-studio/billing-for-model-studio (retrieved 2026-12-13)",
		pricing_note: "采用最高区域档（Singapore International / USD 0.15 输入、0.47 输出）作为保守上限；thinking 按普通输出 token 计费。",
		pilot,
		main: mainEstimate,
		main_pending_note: mainEstimate === null ? "gold-v1 尚不存在，main 估算待冻结后重算" : null,
		overall_pilot_plus_main_conservative_max: mainEstimate === null ? null : Math.ceil((ceiling + mainEstimate.conservative_max_cost) * 100) / 100,
		limits: [
			"这是上限估计，不是账单；真实费用取决于实际 Token 与 Provider 计价。",
			"未假定免费额度可用。",
			"未自动追加预算。",
		],
	};

	await mkdir(P1, { recursive: true });
	const text = JSON.stringify(document, null, 2) + "\n";
	await writeFile(join(P1, "authorization", "pilot-cost-verification.json"), text, "utf-8");
	console.log(JSON.stringify({ pilot_ceiling_usd: ceiling, pilot_calls: totalCalls, main_ceiling_usd: mainEstimate?.conservative_max_cost ?? null, main_calls: mainEstimate?.calls.total ?? null, sha256: sha256(text) }, null, 2));
}

function sum(values: readonly number[]): number {
	return values.reduce((acc, value) => acc + value, 0);
}

await main();

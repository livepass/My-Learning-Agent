/**
 * E5.2-B2-B3-Main — the 156-call budget, in two precisions.
 *
 * `before_plan` is what an approval for a run whose plans do not exist yet must
 * rest on: every E2 prompt is rendered with the largest plan the contract
 * allows, through the same builder the runner sends. It is a bound, not a
 * prediction.
 *
 * `after_plan` cannot be computed here: the formal plans are generated during
 * the run. The protocol requires it before any scoring request — once the 12
 * plans are frozen, the run re-renders every scoring prompt and compares the
 * total with the remaining quota. If it does not fit, the run stops.
 *
 * The settlement numbers use the P3-R1 observed usage *only* as an expectation
 * for what the quota would settle to if every completed call were charged at
 * its real usage. They are never used as a bound.
 *
 * Run:
 *   node_modules/.bin/tsx scripts/e52-b2b3-main-cost.mts [--config <path>] [--out <path>]
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { estimateStage } from "./b2b3/budget-estimate.js";
import { loadExecutionConfig } from "./b2b3/config.js";
import { sha256 } from "./b2b3/hash.js";
import type { Sample } from "./b2b3/runner.js";

const ROOT = resolve(process.cwd());
const MAIN = join(ROOT, "docs", "e5", "E5.2-B2-B3-Main", "assets");
const GOLD = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets", "dataset", "gold-v1.jsonl");
const PILOT_LEDGER = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P3-R1", "assets", "call-ledger", "pilot-real-r1", "ledger.jsonl");

const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
};
const CONFIG = resolve(argValue("--config") ?? join(MAIN, "configurations", "main-execution-config.json"));
const OUT = resolve(argValue("--out") ?? join(MAIN, "budget", "main-cost-verification.json"));

/** Reservations already committed by executed runs. Never released. */
const HISTORY = {
	p3: { calls: 9, reserved_tokens: 39_842, actual_tokens: 9_542, reserved_cost_cny: 0.94022 },
	p3r1: { calls: 10, reserved_tokens: 63_537, actual_tokens: 18_007, reserved_cost_cny: 1.23737 },
};

const LOCAL_BUDGET_TOKENS = 900_000;
const FREE_QUOTA_TOKENS = 1_000_000;

interface LedgerRow {
	arm: string;
	status: string;
	input_tokens: number | null;
	output_tokens: number | null;
}

async function observedUsage(): Promise<{ calls: number; input: number; output: number; by_arm: Record<string, { calls: number; input: number; output: number }> }> {
	const rows = (await readFile(PILOT_LEDGER, "utf-8")).trim().split("\n")
		.map((line) => JSON.parse(line) as LedgerRow)
		.filter((row) => row.status === "ok");
	const byArm: Record<string, { calls: number; input: number; output: number }> = {};
	for (const row of rows) {
		byArm[row.arm] ??= { calls: 0, input: 0, output: 0 };
		byArm[row.arm]!.calls += 1;
		byArm[row.arm]!.input += row.input_tokens ?? 0;
		byArm[row.arm]!.output += row.output_tokens ?? 0;
	}
	return {
		calls: rows.length,
		input: rows.reduce((sum, row) => sum + (row.input_tokens ?? 0), 0),
		output: rows.reduce((sum, row) => sum + (row.output_tokens ?? 0), 0),
		by_arm: byArm,
	};
}

async function main(): Promise<void> {
	const loaded = await loadExecutionConfig(CONFIG);
	if (!loaded.ok) throw new Error(`execution config invalid: ${JSON.stringify(loaded.problems)}`);
	const config = loaded.config;

	const goldRaw = await readFile(GOLD, "utf-8");
	const samples = goldRaw.trim().split("\n").map((line) => JSON.parse(line) as Sample);
	const questions = new Set(samples.map((sample) => sample.question_id));
	if (samples.length !== 48 || questions.size !== 12) {
		throw new Error(`gold dataset is ${samples.length} samples / ${questions.size} questions, expected 48 / 12`);
	}

	// The approval bound: plans do not exist, so E2 is the worst-case render.
	const bound = estimateStage({ samples, config, plans: null, stage: "main" });
	if (bound.calls.total !== 156) throw new Error(`estimate covers ${bound.calls.total} calls, expected 156`);

	const observed = await observedUsage();
	const historyTokens = HISTORY.p3.reserved_tokens + HISTORY.p3r1.reserved_tokens;
	const remaining = LOCAL_BUDGET_TOKENS - historyTokens;

	// Plan phase only: it must be executable on its own, before any scoring.
	const planPhaseReserved = bound.by_arm.plan.input_tokens + bound.calls.plan_generation * (config.max_completion_tokens + config.output_limit_tolerance);

	// What the quota would settle to if each completed call were charged at its
	// real usage, extrapolated from the pilot's per-arm averages. An expectation.
	const perArmAverage = (arm: string) => {
		const row = observed.by_arm[arm];
		if (!row) return null;
		return { input: row.input / row.calls, output: row.output / row.calls };
	};
	const expectedByArm = {
		plan: perArmAverage("plan"),
		e0: perArmAverage("E0"),
		e1: perArmAverage("E1"),
		e2: perArmAverage("E2"),
	};
	const expectedTokens =
		(expectedByArm.plan ? (expectedByArm.plan.input + expectedByArm.plan.output) * 12 : 0)
		+ (expectedByArm.e0 ? (expectedByArm.e0.input + expectedByArm.e0.output) * 48 : 0)
		+ (expectedByArm.e1 ? (expectedByArm.e1.input + expectedByArm.e1.output) * 48 : 0)
		+ (expectedByArm.e2 ? (expectedByArm.e2.input + expectedByArm.e2.output) * 48 : 0);

	// M01: the gate's loader (`loadCostVerification` in runner.ts) reads
	// `conservative_max_cost` / `conservative_max_tokens` at the document's top
	// level. P3-R1's document had them there; this one nested them under
	// `before_plan`, so a live Main run would have failed COST_LIMIT_NOT_VERIFIED
	// with a perfectly good document. Both numbers are emitted at the top level
	// and kept inside `before_plan` for readability.
	const conservativeMaxCost = Math.ceil(bound.reserved_cost * 100) / 100;
	const document = {
		generated_at: new Date().toISOString(),
		execution_config_sha256: sha256(loaded.raw),
		currency: config.pricing.currency,
		model_id: config.model_id,
		region: "cn-beijing",
		// The single-run full-reservation ceiling. It is larger than the approved
		// token ceiling by design: Main only fits because completed calls settle.
		conservative_max_cost: conservativeMaxCost,
		conservative_max_tokens: bound.reserved_tokens,
		dataset: {
			path: "docs/e5/E5.2-B2-B3-Pilot-P1/assets/dataset/gold-v1.jsonl",
			sha256: sha256(goldRaw),
			samples: samples.length,
			questions: questions.size,
			targets: new Set(samples.map((sample) => sample.target_id)).size,
			domains: [...new Set(samples.map((sample) => sample.domain))],
		},
		estimator: {
			source: "scripts/b2b3/budget-estimate.ts",
			prompts_built_by: ["scripts/b2b3/plan-freeze.ts buildPlanPrompt", "scripts/b2b3/runner.ts armPrompt"],
			note: "正式计划尚未生成，E2 按契约允许的最大计划（12 指标 × 400 字描述、8 组 × 全引用）渲染，不是按 Pilot 平均长度外推。",
		},
		before_plan: {
			precision: bound.precision,
			calls: bound.calls,
			input_tokens: bound.input_tokens,
			output_tokens: bound.output_tokens,
			reserved_tokens: bound.reserved_tokens,
			conservative_max_cost: Math.ceil(bound.reserved_cost * 100) / 100,
			by_arm: bound.by_arm,
			plan_phase_reserved_tokens: planPhaseReserved,
			note: "保守上界。输出按 156 × (3000 + 10) 全额预留；输入按每条 Prompt 的字节上界。",
		},
		after_plan: {
			available: false,
			why: "正式计划在本轮不生成。协议要求在 12 份计划冻结后、任何评分请求发出前，用真实计划渲染全部评分 Prompt 并重算；不满足即停止。",
		},
		quota: {
			free_quota_tokens: FREE_QUOTA_TOKENS,
			local_budget_tokens: LOCAL_BUDGET_TOKENS,
			history: HISTORY,
			history_reserved_tokens: historyTokens,
			remaining_after_history: remaining,
			main_approved_max_tokens: remaining,
			main_full_reservation_tokens: bound.reserved_tokens,
			full_reservation_fits: bound.reserved_tokens <= remaining,
			full_reservation_overage_tokens: Math.max(0, bound.reserved_tokens - remaining),
			note: "历史预留（P3 39,842 + P3-R1 63,537）不释放。Main 的批准上限 = 900,000 − 103,379 = 796,621，逐请求门禁只对照 Main 自己的账本，历史不重复计入。",
		},
		settlement: {
			proposal: "approved_2026-12-14_and_implemented",
			strategy: "actual_usage",
			budget_policy: "per_request_reservation",
			enabled_by: "authorization.quota_settlement + authorization.budget_policy",
			note_policy: "2026-12-15 批准方案 B：全量 after_plan 仅作风险评估；硬门禁为 occupiedTokens() + 本次预留 ≤ 796,621。",
			observed_pilot_usage: observed,
			per_arm_average: expectedByArm,
			expected_tokens_if_settled_at_actual: Math.round(expectedTokens),
			expected_with_history: Math.round(expectedTokens) + historyTokens,
			headroom_against_local_budget: LOCAL_BUDGET_TOKENS - historyTokens - Math.round(expectedTokens),
			note: "只是期望值，不是上界，不能用于宣布 Main 一定可以完成。",
		},
		limits: [
			"这是上限估计，不是账单。",
			"理论费用不因免费额度而计为 0。",
			"输入上界 = UTF-8 字节数 + 消息封装预留，不是 Provider 保证的严格 token 上界。",
			"免费额度耗尽时 Provider 返回 403 AllocationQuota.FreeTierOnly，运行停止。",
			"Pilot 平均输入长度不得作为正式样本的严格上界。",
		],
	};

	await mkdir(dirname(OUT), { recursive: true });
	const text = JSON.stringify(document, null, 2) + "\n";
	await writeFile(OUT, text, "utf-8");
	console.log(JSON.stringify({
		before_plan_tokens: bound.reserved_tokens,
		before_plan_cost: Math.ceil(bound.reserved_cost * 100) / 100,
		by_arm: bound.by_arm,
		plan_phase_reserved: planPhaseReserved,
		history_tokens: historyTokens,
		remaining_after_history: remaining,
		full_reservation_fits: bound.reserved_tokens <= remaining,
		full_reservation_overage: Math.max(0, bound.reserved_tokens - remaining),
		expected_settled_tokens: Math.round(expectedTokens),
		expected_headroom: LOCAL_BUDGET_TOKENS - historyTokens - Math.round(expectedTokens),
		sha256: sha256(text),
	}, null, 2));
}

await main();

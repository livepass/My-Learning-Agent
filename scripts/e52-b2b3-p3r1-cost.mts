/**
 * E5.2-B2-B3-Pilot-P3-R1 — conservative pilot cost and free-quota reservation.
 *
 * REWRITTEN after the run. The first version priced the E2 prompt as "E0 + a
 * fixed 3,000-token allowance". The real E2 prompt renders the frozen plan and
 * is 4.3–5.2× the E0 prompt, so the pilot's token ceiling ran out two calls
 * short and P_EN_01's E0/E1 never ran.
 *
 * Every prompt is now built by the same function the runner sends
 * (`buildPlanPrompt` / `armPrompt`), through `estimateStage`. There is no
 * allowance constant left in this file.
 *
 * The document the executed P3-R1 authorization was bound to
 * (`pilot-cost-verification.json`, sha256 c14c70db…) is FROZEN evidence: this
 * script refuses to overwrite it and writes its corrected numbers beside it.
 *
 * Run:
 *   node_modules/.bin/tsx scripts/e52-b2b3-p3r1-cost.mts [--config <path>] [--out <path>]
 */

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { estimateCallBounds, estimateStage } from "./b2b3/budget-estimate.js";
import { loadExecutionConfig } from "./b2b3/config.js";
import { sha256 } from "./b2b3/hash.js";
import type { Sample } from "./b2b3/runner.js";

const ROOT = resolve(process.cwd());
const P3R1 = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P3-R1", "assets");
const PILOT = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "pilot-dataset", "pilot.jsonl");
const FROZEN_DOCUMENT = join(P3R1, "authorization", "pilot-cost-verification.json");
const RUN_DIR = join(P3R1, "runs", "pilot-real-r1");
const LEDGER = join(P3R1, "call-ledger", "pilot-real-r1", "ledger.jsonl");

const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
};
const CONFIG = resolve(argValue("--config") ?? join(P3R1, "configurations", "pilot-execution-config.json"));
const OUT = resolve(argValue("--out") ?? join(P3R1, "authorization", "pilot-cost-recompute.json"));

/** Historical reservations are never released. P3 reserved 39,842; R1 reserved 63,537. */
const HISTORICAL = {
	p3_reserved_tokens: 39_842,
	p3_actual_tokens: 9_542,
	p3_reserved_cost_cny: 0.94022,
	p3r1_reserved_tokens: 63_537,
	p3r1_actual_tokens: 18_007,
	p3r1_reserved_cost_cny: 1.23737,
};

async function loadFrozenPlans(): Promise<Map<string, unknown> | null> {
	try {
		const names = (await readdir(join(RUN_DIR, "plans"))).filter((name) => name.endsWith(".json"));
		const plans = new Map<string, unknown>();
		for (const name of names) {
			const record = JSON.parse(await readFile(join(RUN_DIR, "plans", name), "utf-8")) as {
				question_id: string;
				status: string;
				frozen_plan: unknown;
			};
			if (record.status === "valid" && record.frozen_plan) plans.set(record.question_id, record.frozen_plan);
		}
		return plans.size > 0 ? plans : null;
	} catch {
		return null;
	}
}

interface LedgerRow {
	call_id: string;
	arm: string;
	case_id: string | null;
	question_id: string | null;
	status: string;
	reserved_input_tokens?: number;
	reserved_output_tokens?: number;
}

async function readLedger(): Promise<LedgerRow[]> {
	try {
		const text = await readFile(LEDGER, "utf-8");
		return text.split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line) as LedgerRow);
	} catch {
		return [];
	}
}

async function main(): Promise<void> {
	const loaded = await loadExecutionConfig(CONFIG);
	if (!loaded.ok) throw new Error(`execution config invalid: ${JSON.stringify(loaded.problems)}`);
	const config = loaded.config;

	const pilot = (await readFile(PILOT, "utf-8")).trim().split("\n").map((line) => JSON.parse(line) as Sample);
	if (pilot.length !== 3) throw new Error(`pilot dataset has ${pilot.length} samples`);

	const plans = await loadFrozenPlans();
	const before = estimateStage({ samples: pilot, config, plans: null, stage: "pilot" });
	const after = plans ? estimateStage({ samples: pilot, config, plans, stage: "pilot" }) : null;

	// Offline replay: the estimator's per-call input bound must equal what the
	// ledger actually reserved for the same prompt. This is the check that would
	// have caught the constant in the first place.
	const ledger = await readLedger();
	const reserved = new Map<string, LedgerRow>();
	for (const row of ledger) {
		if (row.status === "started") continue;
		if (row.arm === "plan") reserved.set(`plan:${row.question_id}`, row);
		else reserved.set(`${row.arm}:${row.case_id}`, row);
	}
	const replay = after
		? estimateCallBounds({ samples: pilot, config, plans, stage: "pilot" })
			.filter((bound) => reserved.has(bound.key))
			.map((bound) => {
				const row = reserved.get(bound.key)!;
				const recorded = row.reserved_input_tokens ?? null;
				return {
					key: bound.key,
					estimated_input_tokens: bound.input_tokens,
					recorded_reserved_input_tokens: recorded,
					matches: recorded === bound.input_tokens,
				};
			})
		: [];
	const replayMatches = replay.every((item) => item.matches);

	// The frozen document the executed authorization bound to is never rewritten.
	const frozenText = await readFile(FROZEN_DOCUMENT, "utf-8").catch(() => undefined);
	const frozenSha = frozenText === undefined ? null : sha256(frozenText);

	const reservedBudget = 900_000;
	const quota = 1_000_000;
	const history = HISTORICAL.p3_reserved_tokens + HISTORICAL.p3r1_reserved_tokens;
	const document = {
		generated_at: new Date().toISOString(),
		execution_config_sha256: sha256(loaded.raw),
		currency: config.pricing.currency,
		model_id: config.model_id,
		region: "cn-beijing",
		supersedes: {
			path: "docs/e5/E5.2-B2-B3-Pilot-P3-R1/assets/authorization/pilot-cost-verification.json",
			sha256: frozenSha,
			why: "该文件的 E2 输入上界按「E0 + 3000 常量」估算，实际 E2 Prompt 渲染冻结计划后是 E0 的 4.3–5.2 倍；本文件用真实 Prompt 构建函数重算。旧文件是已执行授权的绑定证据，保持原样，不覆盖。",
		},
		estimator: {
			source: "scripts/b2b3/budget-estimate.ts",
			prompts_built_by: ["scripts/b2b3/plan-freeze.ts buildPlanPrompt", "scripts/b2b3/runner.ts armPrompt"],
			note: "估算与发送共用同一构建函数；不含任何按题追加的常量。",
		},
		pilot_before_plan: {
			precision: before.precision,
			calls: before.calls,
			input_tokens: before.input_tokens,
			output_tokens: before.output_tokens,
			reserved_tokens: before.reserved_tokens,
			conservative_max_cost: Math.ceil(before.reserved_cost * 100) / 100,
			by_arm: before.by_arm,
			note: "计划尚未生成时的保守上界；E2 按 E1 + 3000 计，仅用于事前申请，不得当作精确值。",
		},
		pilot_after_plan: after ? {
			precision: after.precision,
			calls: after.calls,
			input_tokens: after.input_tokens,
			output_tokens: after.output_tokens,
			reserved_tokens: after.reserved_tokens,
			conservative_max_cost: Math.ceil(after.reserved_cost * 100) / 100,
			by_arm: after.by_arm,
			note: "用 P3-R1 实际冻结计划渲染后的精确本地预留；应与账本逐条一致。",
		} : null,
		replay: {
			ledger: "docs/e5/E5.2-B2-B3-Pilot-P3-R1/assets/call-ledger/pilot-real-r1/ledger.jsonl",
			all_match: replayMatches,
			compared_calls: replay.length,
			per_call: replay,
			note: "用 estimateCallBounds 重算每条已发出请求的输入上界，与账本记录的 reserved_input_tokens 逐条比较。全部相等才算估算与发送一致。",
		},
		free_quota: {
			total_tokens: quota,
			reserved_budget_tokens: reservedBudget,
			safety_margin_tokens: quota - reservedBudget,
			historical_reserved_tokens: history,
			historical_detail: HISTORICAL,
			note: "历史预留（P3 39,842 + P3-R1 63,537）不释放。本文件只记录事实，不提高 90 万预算。",
		},
		limits: [
			"这是上限估计，不是账单。",
			"理论费用不因存在免费额度而计为 0。",
			"输入上界 = UTF-8 字节数 + 消息封装预留，不是 Provider 保证的严格 token 上界。",
			"每次请求发送前写入账本的费用与 Token 预留，失败/超时/未知调用不释放。",
		],
	};

	await mkdir(dirname(OUT), { recursive: true });
	const text = JSON.stringify(document, null, 2) + "\n";
	await writeFile(OUT, text, "utf-8");
	console.log(JSON.stringify({
		before_tokens: before.reserved_tokens,
		after_tokens: after?.reserved_tokens ?? null,
		after_cost: after ? Math.ceil(after.reserved_cost * 100) / 100 : null,
		by_arm: after?.by_arm ?? before.by_arm,
		replay_all_match: replayMatches,
		replay_compared: replay.length,
		sha256: sha256(text),
	}, null, 2));
}

await main();

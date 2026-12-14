/**
 * E5.2-B2-B3-Pilot-P2 — the one execution configuration.
 *
 * P1 introduced a single flat config read by the preflight, the authorization
 * and the runner. P2 closes two gaps found by independent review:
 *
 * 1. **Output limit.** `max_tokens` on Qwen3.8-Flash limits only the *response*
 *    text and excludes the chain of thought, so `calls × max_tokens` was not a
 *    bound on billable output. The config now carries
 *    `max_completion_tokens`, which the provider documents as covering "the
 *    chain of thought and the model response", plus the documented 10-token
 *    deviation. `max_tokens` is refused alongside it so two conflicting limits
 *    can never be sent.
 * 2. **Cost inputs.** Pricing, the output-limit tolerance and the per-message
 *    wrapper allowance are part of the frozen config, so the runner and the
 *    cost verification compute the same ceiling from the same bytes.
 *
 * P3 adds one optional parameter: `thinking_budget`. qwen4-max is a thinking
 * model whose default budget is 131,072 tokens — far above a 3,000-token
 * output ceiling, so the chain of thought would consume the whole budget and
 * leave an empty answer. A config may now pin `thinking_budget` explicitly;
 * `null` still means "do not send". `reasoning_effort` is refused alongside it
 * because the provider errors when both are set.
 */

import { readFile } from "node:fs/promises";

/** The provider documents "a difference of up to 10 tokens" for max_completion_tokens. */
export const OUTPUT_LIMIT_TOLERANCE = 10;

export interface Pricing {
	currency: string;
	/** `per_1m_tokens` — the unit both prices are stated in. */
	unit: string;
	input_price: number;
	output_price: number;
	source_url?: string;
	retrieved_at?: string;
	other_billable_items?: string;
}

export interface ExecutionConfig {
	config_version: string;
	experiment_id: string;
	provider_id: string;
	model_id: string;
	base_url: string;
	api_key_env: string;
	temperature: number | null;
	top_p: number | null;
	seed: number | null;
	/** Output limit including the chain of thought; the only output limit sent. */
	max_completion_tokens: number;
	/**
	 * Maximum tokens for the thinking process, sent at the top level of the
	 * body. `null` = do not send (the model default applies). Must be smaller
	 * than `max_completion_tokens`, otherwise the answer can never be emitted.
	 */
	thinking_budget: number | null;
	/** Documented deviation added to every output bound. */
	output_limit_tolerance: number;
	timeout_ms: number;
	stream: false;
	/**
	 * Per-request wrapper allowance for the chat message envelope, in tokens.
	 * Added to the byte-based input bound; never described as a provider bound.
	 */
	message_overhead_tokens: number;
	/** Per-parameter status; a value of `null` must say "not_sent". */
	parameter_status?: Record<string, string>;
	pricing: Pricing;
}

export type ConfigProblem = { field: string; message: string };

const REQUIRED_STRINGS = ["config_version", "experiment_id", "provider_id", "model_id", "base_url", "api_key_env"] as const;

function positiveInteger(value: unknown): value is number {
	return Number.isInteger(value) && (value as number) > 0;
}

/**
 * Validate the frozen execution config. Anything that is not a single flat
 * config — a proposal wrapper, a placeholder, a non-false stream, a conflicting
 * output limit — is refused.
 */
export function validateExecutionConfig(value: unknown): { ok: true; config: ExecutionConfig } | { ok: false; problems: ConfigProblem[] } {
	const problems: ConfigProblem[] = [];
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return { ok: false, problems: [{ field: "*", message: "配置不是对象" }] };
	}
	const record = value as Record<string, unknown>;
	if ("proposed" in record) {
		problems.push({ field: "proposed", message: "执行配置不能是 proposal 包装；请使用扁平配置" });
	}
	for (const field of REQUIRED_STRINGS) {
		const text = record[field];
		if (typeof text !== "string" || text.trim().length === 0) problems.push({ field, message: "缺失或为空" });
		else if (text.startsWith("REPLACE_WITH")) problems.push({ field, message: "仍是占位符" });
	}
	for (const field of ["temperature", "top_p", "seed"] as const) {
		const text = record[field];
		if (text !== null && (typeof text !== "number" || !Number.isFinite(text))) {
			problems.push({ field, message: "必须是数字或 null（null 表示不发送）" });
		}
	}
	// The two output limits have different meanings; sending both is ambiguous.
	if ("max_tokens" in record) {
		problems.push({ field: "max_tokens", message: "不再使用 max_tokens；输出上限只允许 max_completion_tokens" });
	}
	if (!positiveInteger(record.max_completion_tokens)) {
		problems.push({ field: "max_completion_tokens", message: "必须是正整数" });
	}
	// Thinking budget: optional, but must leave room for an answer inside the
	// output ceiling, and may not be combined with reasoning_effort (the
	// provider rejects both together).
	if ("reasoning_effort" in record) {
		problems.push({ field: "reasoning_effort", message: "不与 thinking_budget 同时使用；本轮不发送" });
	}
	const thinkingBudget = record.thinking_budget;
	if (thinkingBudget !== undefined && thinkingBudget !== null) {
		if (!positiveInteger(thinkingBudget)) {
			problems.push({ field: "thinking_budget", message: "必须是正整数或 null（null 表示不发送）" });
		} else if (positiveInteger(record.max_completion_tokens) && thinkingBudget >= (record.max_completion_tokens as number)) {
			problems.push({ field: "thinking_budget", message: "必须小于 max_completion_tokens，否则回答无法输出" });
		}
	}
	if (!positiveInteger(record.output_limit_tolerance)) {
		problems.push({ field: "output_limit_tolerance", message: "必须是正整数（官方文档记录 10）" });
	}
	if (!positiveInteger(record.message_overhead_tokens)) {
		problems.push({ field: "message_overhead_tokens", message: "必须是正整数" });
	}
	if (!positiveInteger(record.timeout_ms)) {
		problems.push({ field: "timeout_ms", message: "必须是正整数" });
	}
	if (record.stream !== false) {
		problems.push({ field: "stream", message: "必须显式为 false（本轮不发送流式请求）" });
	}
	// A `null` parameter must be declared as not sent; otherwise the null reads
	// like a default that was never verified.
	const status = record.parameter_status;
	if (status !== undefined) {
		if (typeof status !== "object" || status === null || Array.isArray(status)) {
			problems.push({ field: "parameter_status", message: "必须是对象" });
		} else {
			for (const field of ["temperature", "top_p", "seed", "thinking_budget"] as const) {
				if (record[field] === null && (status as Record<string, unknown>)[field] !== "not_sent") {
					problems.push({ field: `parameter_status.${field}`, message: "null 参数必须登记为 not_sent" });
				}
			}
		}
	}
	// The cost ceiling cannot be computed without a complete, verified price.
	const pricing = record.pricing;
	if (!pricing || typeof pricing !== "object" || Array.isArray(pricing)) {
		problems.push({ field: "pricing", message: "缺失；费用上限无法计算" });
	} else {
		const price = pricing as Record<string, unknown>;
		if (typeof price.currency !== "string" || price.currency.trim().length === 0) problems.push({ field: "pricing.currency", message: "缺失" });
		if (price.unit !== "per_1m_tokens") problems.push({ field: "pricing.unit", message: "必须是 per_1m_tokens" });
		if (typeof price.input_price !== "number" || !(price.input_price > 0)) problems.push({ field: "pricing.input_price", message: "必须是正数" });
		if (typeof price.output_price !== "number" || !(price.output_price > 0)) problems.push({ field: "pricing.output_price", message: "必须是正数" });
	}
	if (problems.length > 0) return { ok: false, problems };
	return { ok: true, config: record as unknown as ExecutionConfig };
}

export async function loadExecutionConfig(path: string): Promise<{ ok: true; config: ExecutionConfig; raw: string } | { ok: false; problems: ConfigProblem[]; raw: string }> {
	const raw = await readFile(path, "utf-8").catch(() => "");
	if (!raw) return { ok: false, problems: [{ field: "*", message: "配置文件缺失或为空" }], raw };
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return { ok: false, problems: [{ field: "*", message: "配置文件不是合法 JSON" }], raw };
	}
	const result = validateExecutionConfig(parsed);
	return result.ok ? { ok: true, config: result.config, raw } : { ok: false, problems: result.problems, raw };
}

/**
 * The request body sent to the provider, built from the frozen config.
 *
 * `max_completion_tokens` is the only output limit; `max_tokens` is never
 * added. Thinking parameters are absent unless a config explicitly carries
 * them, which the current config does not.
 */
export function buildRequestBody(config: ExecutionConfig, prompt: string): Record<string, unknown> {
	return {
		model: config.model_id,
		messages: [{ role: "user", content: prompt }],
		max_completion_tokens: config.max_completion_tokens,
		...(config.thinking_budget === null || config.thinking_budget === undefined
			? {}
			: { thinking_budget: config.thinking_budget }),
		...(config.temperature === null ? {} : { temperature: config.temperature }),
		...(config.top_p === null ? {} : { top_p: config.top_p }),
		...(config.seed === null ? {} : { seed: config.seed }),
		stream: false,
	};
}

/** The parameters actually sent, for the response record. Never the credential. */
export function sentParameters(config: ExecutionConfig): Record<string, unknown> {
	return {
		model: config.model_id,
		max_completion_tokens: config.max_completion_tokens,
		thinking_budget: config.thinking_budget ?? null,
		timeout_ms: config.timeout_ms,
		temperature: config.temperature,
		top_p: config.top_p,
		seed: config.seed,
		stream: false,
	};
}

/**
 * Conservative cost of one request, in the config's currency.
 *
 * `inputTokens` is the caller's byte-based upper bound plus the configured
 * message overhead; `outputTokens` is `max_completion_tokens` plus the
 * documented tolerance. Both are *upper bounds*, not measurements.
 */
export function requestCostUpperBound(
	config: ExecutionConfig,
	inputTokens: number,
	outputTokens = config.max_completion_tokens + config.output_limit_tolerance,
): number {
	const { input_price: inputPrice, output_price: outputPrice } = config.pricing;
	return (inputTokens * inputPrice + outputTokens * outputPrice) / 1_000_000;
}

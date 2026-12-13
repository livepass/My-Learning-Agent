/**
 * E5.2-B2-B3-Pilot-P1 §11 — the one execution configuration.
 *
 * The pilot preflight read `provider-configuration-proposal.json`'s `proposed`
 * block while the runner read the same file's top level. A proposal could be
 * approved as "A" and a different top level run as "B". This module defines the
 * single shape both read: `pilot-execution-config.json`. The preflight, the
 * authorization and the runner all hash *this* file, so the approval and the
 * run cannot name different parameters.
 *
 * A parameter the model does not support is recorded as not sent, never filled
 * with an unverified default: `null` means "do not send", and `stream` must be
 * `false`.
 */

import { readFile } from "node:fs/promises";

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
	max_tokens: number;
	timeout_ms: number;
	stream: false;
	/** Per-parameter status; a value of `null` must say "not_sent". */
	parameter_status?: Record<string, string>;
	pricing?: Record<string, unknown>;
}

export type ConfigProblem = { field: string; message: string };

const REQUIRED_STRINGS = ["config_version", "experiment_id", "provider_id", "model_id", "base_url", "api_key_env"] as const;

/**
 * Validate the frozen execution config. Anything that is not a single flat
 * config — a proposal wrapper, a placeholder, a non-false stream — is refused.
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
	if (!Number.isInteger(record.max_tokens) || (record.max_tokens as number) <= 0) {
		problems.push({ field: "max_tokens", message: "必须是正整数" });
	}
	if (!Number.isInteger(record.timeout_ms) || (record.timeout_ms as number) <= 0) {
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
			for (const field of ["temperature", "top_p", "seed"] as const) {
				if (record[field] === null && (status as Record<string, unknown>)[field] !== "not_sent") {
					problems.push({ field: `parameter_status.${field}`, message: "null 参数必须登记为 not_sent" });
				}
			}
		}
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

/** The request parameters actually sent, from the frozen config. */
export function sentParameters(config: ExecutionConfig): Record<string, unknown> {
	return {
		model: config.model_id,
		max_tokens: config.max_tokens,
		timeout_ms: config.timeout_ms,
		temperature: config.temperature,
		top_p: config.top_p,
		seed: config.seed,
		stream: false,
	};
}

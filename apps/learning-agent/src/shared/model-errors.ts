/**
 * User-facing model error classification.
 *
 * Provider SDKs surface raw transport strings ("Connection error.", HTTP
 * bodies, stack fragments). None of those are safe or useful to show a learner
 * (they can carry keys, headers or internal paths) and conflating them makes
 * every failure look like a bad API key. This module maps an error to one of a
 * small set of stable categories and a fixed Chinese message. Raw error text
 * is only inspected here; it is never copied into the result.
 */

import { MODEL_NOT_CONFIGURED_CODE, MODEL_NOT_CONFIGURED_MESSAGE } from "./model-config.js";

export type ModelErrorCode =
	| "model_not_configured"
	| "invalid_api_key"
	| "network"
	| "timeout"
	| "rate_limit"
	| "model_unavailable"
	| "provider_error"
	| "unknown";

export interface ClassifiedModelError {
	code: ModelErrorCode;
	message: string;
	httpStatus: number;
}

export class ModelNotConfiguredError extends Error {
	readonly code = MODEL_NOT_CONFIGURED_CODE;
	constructor(message: string = MODEL_NOT_CONFIGURED_MESSAGE) {
		super(message);
		this.name = "ModelNotConfiguredError";
	}
}

export function isModelNotConfiguredError(error: unknown): error is ModelNotConfiguredError {
	return error instanceof ModelNotConfiguredError
		|| Boolean(error && typeof error === "object" && (error as { code?: unknown }).code === MODEL_NOT_CONFIGURED_CODE);
}

const MESSAGES: Record<ModelErrorCode, string> = {
	model_not_configured: MODEL_NOT_CONFIGURED_MESSAGE,
	invalid_api_key: "模型 API Key 无效或已过期，请在模型设置中检查密钥。",
	network: "无法连接模型服务，请检查网络连接或模型服务地址后重试。",
	timeout: "模型响应超时，请稍后重试。",
	rate_limit: "模型请求过于频繁或额度不足，请稍后重试。",
	model_unavailable: "当前模型暂不可用，请检查模型配置或稍后重试。",
	provider_error: "模型服务商暂时出错，请稍后重试。",
	unknown: "模型请求失败，请稍后重试。",
};

const HTTP_STATUS: Record<ModelErrorCode, number> = {
	model_not_configured: 409,
	invalid_api_key: 502,
	network: 503,
	timeout: 504,
	rate_limit: 429,
	model_unavailable: 502,
	provider_error: 502,
	unknown: 502,
};

interface ErrorSignals {
	text: string;
	statuses: number[];
}

function collectSignals(value: unknown, signals: ErrorSignals, seen: Set<unknown>, depth: number): void {
	if (depth > 4 || value === null || value === undefined) return;
	if (typeof value === "string") {
		signals.text += ` ${value}`;
		return;
	}
	if (typeof value === "number") {
		if (Number.isInteger(value) && value >= 100 && value <= 599) signals.statuses.push(value);
		signals.text += ` ${value}`;
		return;
	}
	if (typeof value !== "object") return;
	if (seen.has(value)) return;
	seen.add(value);
	const record = value as Record<string, unknown>;
	for (const key of ["name", "message", "code", "errorMessage", "type", "reason", "error", "cause", "details"]) {
		const entry = record[key];
		if (typeof entry === "string" || typeof entry === "number") collectSignals(entry, signals, seen, depth + 1);
		else if (entry && typeof entry === "object") collectSignals(entry, signals, seen, depth + 1);
	}
	for (const key of ["status", "statusCode"]) {
		const status = record[key];
		if (typeof status === "number") signals.statuses.push(status);
	}
	const response = record.response;
	if (response && typeof response === "object") {
		const status = (response as Record<string, unknown>).status;
		if (typeof status === "number") signals.statuses.push(status);
	}
}

function hasStatus(signals: ErrorSignals, statuses: number[]): boolean {
	return signals.statuses.some((status) => statuses.includes(status));
}

/**
 * Map an unknown failure to a stable category. Order matters: authentication
 * status codes beat generic 5xx/network words, and an explicit "not configured"
 * marker beats everything (it must never be reported as a key problem).
 */
export function classifyModelError(error: unknown): ClassifiedModelError {
	if (isModelNotConfiguredError(error)) return result("model_not_configured");
	const signals: ErrorSignals = { text: "", statuses: [] };
	collectSignals(error, signals, new Set(), 0);
	const text = signals.text.toLowerCase();
	const has = (pattern: RegExp) => pattern.test(text);

	if (has(/\bmodel_not_configured\b/) || has(/尚未配置\s*ai\s*模型/)) return result("model_not_configured");
	if (hasStatus(signals, [401, 403]) || has(/invalid[_\s-]*api[_\s-]*key|incorrect api key|api key.{0,20}(invalid|expired|missing)|authentication_error|unauthorized|invalid bearer|permission denied/)) {
		return result("invalid_api_key");
	}
	if (hasStatus(signals, [429]) || has(/rate[_\s-]*limit|too many requests|quota exceeded|insufficient_quota/)) {
		return result("rate_limit");
	}
	if (hasStatus(signals, [408, 504]) || has(/timeout|timed out|etimedout|abort|deadline exceeded|und_err_.*timeout/)) {
		return result("timeout");
	}
	if (has(/connection error|fetch failed|failed to fetch|econnrefused|econnreset|enotfound|eai_again|ehostunreach|enetunreach|socket hang up|network error|network request failed|connect ec/)) {
		return result("network");
	}
	if (hasStatus(signals, [404]) || has(/model_not_found|no such model|unknown model|model.{0,40}(not found|does not exist|not available|unsupported)/)) {
		return result("model_unavailable");
	}
	if (signals.statuses.some((status) => status >= 500 && status <= 599) || has(/internal server error|bad gateway|service unavailable|server_error|overloaded|upstream/)) {
		return result("provider_error");
	}
	return result("unknown");
}

function result(code: ModelErrorCode): ClassifiedModelError {
	return { code, message: MESSAGES[code], httpStatus: HTTP_STATUS[code] };
}

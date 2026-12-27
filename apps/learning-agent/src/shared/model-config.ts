/**
 * Model configuration status — the single owner of "is a real model selected?".
 *
 * First-run config contains a synthetic provider/model pair so the config
 * loader can start without credentials:
 *
 *   provider "local" -> http://127.0.0.1:9/v1 (discard port) + model "not-configured"
 *
 * That placeholder is not a configured model. Sending a prompt against it used
 * to wait for the provider retry budget and surface a raw "Connection error.".
 * Every caller (HTTP preflight, pi-runner guard, settings view) asks this module
 * instead of re-implementing the sentinel check. A real local model with an
 * empty API key is NOT a placeholder: only the exact synthetic pair is.
 */

export const MODEL_NOT_CONFIGURED_CODE = "model_not_configured";
export const MODEL_NOT_CONFIGURED_MESSAGE = "尚未配置 AI 模型，请先完成模型设置后再开始学习。";

export const PLACEHOLDER_PROVIDER_ID = "local";
export const PLACEHOLDER_MODEL_ID = "not-configured";
export const PLACEHOLDER_BASE_URL = "http://127.0.0.1:9/v1";

export interface ModelConfigStatus {
	configured: boolean;
	code: "ok" | typeof MODEL_NOT_CONFIGURED_CODE;
	message: string;
	provider: string;
	model: string;
}

export interface ModelConfigLike {
	defaultProvider?: string;
	defaultModel?: string;
	providers?: Record<string, {
		baseUrl?: string;
		models?: Array<{ id?: string; name?: string; baseUrl?: string }>;
	}>;
}

function normalizeBaseUrl(value: unknown): string {
	return typeof value === "string" ? value.trim().replace(/\/+$/, "").toLowerCase() : "";
}

/**
 * True only for the synthetic first-run placeholder. A legitimate local model
 * (Ollama/vLLM/LM Studio, or a keyless gateway) keeps a different model id or
 * base URL and must never be rejected here.
 */
export function isPlaceholderModel(
	providerId: string,
	providerBaseUrl: string | undefined,
	modelId: string,
	modelBaseUrl?: string,
): boolean {
	if (providerId !== PLACEHOLDER_PROVIDER_ID || modelId !== PLACEHOLDER_MODEL_ID) return false;
	return normalizeBaseUrl(modelBaseUrl ?? providerBaseUrl) === PLACEHOLDER_BASE_URL;
}

export function isPlaceholderModelConfig(
	providerId: string,
	provider: { baseUrl?: string; models?: Array<{ id?: string; baseUrl?: string }> } | undefined,
	modelId: string,
): boolean {
	const model = provider?.models?.find((entry) => entry.id === modelId);
	return isPlaceholderModel(providerId, provider?.baseUrl, modelId, model?.baseUrl);
}

export function getModelConfigStatus(config: ModelConfigLike): ModelConfigStatus {
	const provider = typeof config.defaultProvider === "string" ? config.defaultProvider.trim() : "";
	const model = typeof config.defaultModel === "string" ? config.defaultModel.trim() : "";
	const providerConfig = provider ? config.providers?.[provider] : undefined;
	const modelConfig = providerConfig?.models?.find((entry) => entry.id === model);
	if (!provider || !model || !providerConfig || !modelConfig
		|| isPlaceholderModel(provider, providerConfig.baseUrl, model, modelConfig.baseUrl)) {
		return {
			configured: false,
			code: MODEL_NOT_CONFIGURED_CODE,
			message: MODEL_NOT_CONFIGURED_MESSAGE,
			provider,
			model,
		};
	}
	return { configured: true, code: "ok", message: "", provider, model };
}

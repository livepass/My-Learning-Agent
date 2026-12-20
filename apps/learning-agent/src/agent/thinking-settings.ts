import type { Model, ModelThinkingLevel } from "@earendil-works/pi-ai";

export const THINKING_LEVELS = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;

export function parseThinkingLevel(value: unknown): ModelThinkingLevel | undefined {
	if (value === undefined) return undefined;
	if (!THINKING_LEVELS.includes(value as ModelThinkingLevel)) throw new Error("Invalid thinkingLevel");
	return value as ModelThinkingLevel;
}

// Like the agent's ConfigHolder, this resolver is process-local. The callback
// reads live config after provider edits; no keys or copied config are stored.
let resolvePreference: (model: Pick<Model<any>, "provider" | "id">) => ModelThinkingLevel | undefined = () => undefined;
export function setThinkingLevelResolver(resolver: typeof resolvePreference): void { resolvePreference = resolver; }
export function getConfiguredThinkingLevel(model: Pick<Model<any>, "provider" | "id">): ModelThinkingLevel | undefined { return resolvePreference(model); }

/** SDK hides extended levels on unknown custom models unless explicitly mapped.
 * A manual choice opts into that value; it is NOT capability detection. */
export function manualThinkingLevelMap(level?: ModelThinkingLevel) {
	return level === "xhigh" || level === "max" ? { [level]: level } : undefined;
}

/** DashScope's OpenAI-compatible endpoint, where Qwen models take `enable_thinking`. */
export function isDashscopeOpenAiCompatible(model: Pick<Model<any>, "api" | "baseUrl">): boolean {
	return model.api === "openai-completions"
		&& typeof model.baseUrl === "string"
		&& /dashscope\.aliyuncs\.com/i.test(model.baseUrl);
}

/**
 * How a side-channel call asks the provider not to think.
 *
 * The SDK offers two mechanisms and they are not interchangeable:
 *
 * - `completeSimple(..., { reasoning: undefined })` is provider-neutral. It
 *   takes effect only when the SDK knows the model can think (`reasoning`) and
 *   knows the provider's thinking format — Anthropic sends `thinking:
 *   disabled`, and qwen/zai/deepseek adapters send their own flag.
 * - DashScope's OpenAI-compatible endpoint is **not** detected as a qwen
 *   endpoint (`detectCompat` falls back to `"openai"`), and config.json
 *   declares `qwen4-max` with `"reasoning": false`. The neutral path therefore
 *   sends nothing and the model reasons anyway, spending the output budget
 *   until the JSON reply is truncated (observed 2026-12-19/20: `stopReason:
 *   "length"` with ~2 000 reasoning tokens at `maxTokens` 2 000). For a Qwen
 *   model on that endpoint `enable_thinking: false` is sent as a raw sampling
 *   parameter, which the OpenAI-completions adapter merges into the body
 *   verbatim (`resolveSamplingParams` → `Object.assign(params, ...)`).
 *
 * A non-Qwen model on the same endpoint is left alone: `enable_thinking` is a
 * Qwen parameter, and sending it to another vendor's model risks a 400.
 */
export function sideChannelThinking(
	model: Pick<Model<any>, "api" | "baseUrl" | "id" | "reasoning">,
	disableThinking: boolean | undefined,
): { useSimple: boolean; samplingParams?: Record<string, unknown> } {
	// `disableThinking: false` is the caller explicitly asking for thinking.
	if (disableThinking === false) return { useSimple: false };
	if (isDashscopeOpenAiCompatible(model) && /^qwen/i.test(model.id)) {
		return { useSimple: false, samplingParams: { enable_thinking: false } };
	}
	// Everything else relies on the provider-neutral path, which only exists
	// when the SDK was told this model reasons.
	return { useSimple: Boolean(model.reasoning) };
}

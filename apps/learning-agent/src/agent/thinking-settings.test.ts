import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { complete, completeSimple } from "@earendil-works/pi-ai/compat";
import type { Model } from "@earendil-works/pi-ai";
import { normalizeModelConfig } from "../config.js";
import { completeWikiLlm } from "../memory/l2/wiki-llm-compat.js";
import { getConfiguredThinkingLevel, isDashscopeOpenAiCompatible, manualThinkingLevelMap, parseThinkingLevel, setThinkingLevelResolver, sideChannelThinking, THINKING_LEVELS } from "./thinking-settings.js";

afterEach(() => setThinkingLevelResolver(() => undefined));
const config = { id: "gpt-6.1-sol", name: "GPT", reasoning: true, input: ["text"] as ["text"], contextWindow: 128000, maxTokens: 8192 };
const model = { ...config, api: "openai-responses", provider: "anthropic", baseUrl: "https://example.invalid/v1", cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } } as Model<any>;

function terminalResponsesFixture(): Response {
	return new Response('event: response.completed\ndata: '+JSON.stringify({ type: "response.completed", response: { id: "response-fixture", status: "completed", output: [], usage: { input_tokens: 1, output_tokens: 0, total_tokens: 1 } } })+'\n\n', { headers: { "Content-Type": "text/event-stream" } });
}

describe("optional manual thinking preference", () => {
	it("leaves legacy configs unchanged and roundtrips every explicit level", () => {
		expect(normalizeModelConfig(config)).not.toHaveProperty("thinkingLevel");
		for (const thinkingLevel of THINKING_LEVELS) expect(normalizeModelConfig({ ...config, thinkingLevel }).thinkingLevel).toBe(thinkingLevel);
	});
	it.each(["none", "automatic", 1, null, {}])("rejects invalid values %j", value => expect(() => parseThinkingLevel(value)).toThrow("Invalid thinkingLevel"));
	it("does not infer a preference from the model name or provider", () => expect(getConfiguredThinkingLevel(model)).toBeUndefined());
	it("reads live per-model preferences without borrowing another model's setting", () => {
		let level: "low" | "off" | undefined = "low";
		setThinkingLevelResolver(m => m.provider === model.provider && m.id === model.id ? level : undefined);
		expect(getConfiguredThinkingLevel(model)).toBe("low");
		expect(getConfiguredThinkingLevel({ ...model, id: "other" })).toBeUndefined();
		level = "off"; expect(getConfiguredThinkingLevel(model)).toBe("off");
		level = undefined; expect(getConfiguredThinkingLevel(model)).toBeUndefined();
	});
	it("only opts into extended SDK levels after explicit selection", () => {
		expect(manualThinkingLevelMap()).toBeUndefined();
		expect(manualThinkingLevelMap("low")).toBeUndefined();
		expect(manualThinkingLevelMap("max")).toEqual({ max: "max" });
	});

	/**
	 * 2026-12-20: the first attempt at disabling side-channel thinking gated on
	 * `model.reasoning`, which config.json declares `false` for qwen4-max. The
	 * provider-neutral `completeSimple` path then sent nothing and the model kept
	 * reasoning until its JSON reply was truncated. These cases pin the mechanism
	 * that actually reaches the provider.
	 */
	describe("side-channel thinking", () => {
		const qwen = { api: "openai-completions", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", id: "qwen4-max", reasoning: false } as const;

		it("recognises only the DashScope OpenAI-compatible endpoint", () => {
			expect(isDashscopeOpenAiCompatible(qwen)).toBe(true);
			expect(isDashscopeOpenAiCompatible({ ...qwen, baseUrl: "https://api.example.com/v1" })).toBe(false);
			expect(isDashscopeOpenAiCompatible({ ...qwen, api: "anthropic-messages" })).toBe(false);
		});

		it("sends enable_thinking:false for a Qwen model on DashScope even when reasoning is false", () => {
			expect(sideChannelThinking(qwen, undefined)).toEqual({ useSimple: false, samplingParams: { enable_thinking: false } });
			expect(sideChannelThinking({ ...qwen, reasoning: true }, undefined)).toEqual({ useSimple: false, samplingParams: { enable_thinking: false } });
		});

		it("leaves a non-Qwen model on the same endpoint alone", () => {
			// enable_thinking is a Qwen parameter; another vendor may reject it.
			expect(sideChannelThinking({ ...qwen, id: "MiniMax/MiniMax-M4" }, undefined)).toEqual({ useSimple: false });
		});

		it("honours an explicit request to keep thinking", () => {
			expect(sideChannelThinking(qwen, false)).toEqual({ useSimple: false });
			expect(sideChannelThinking({ ...qwen, id: "claude-x", baseUrl: "https://api.anthropic.com", reasoning: true }, false)).toEqual({ useSimple: false });
		});

		it("falls back to the provider-neutral path only for a model declared reasoning", () => {
			const anthropic = { api: "anthropic-messages", baseUrl: "https://api.anthropic.com", id: "claude-x", reasoning: true } as const;
			expect(sideChannelThinking(anthropic, undefined)).toEqual({ useSimple: true });
			expect(sideChannelThinking({ ...anthropic, reasoning: false }, undefined)).toEqual({ useSimple: false });
		});
	});
	describe("actual SDK chat and Wiki adapters", () => {
		beforeAll(async () => {
			// pi-ai 1.1 lazily imports the Responses adapter and OpenAI SDK on the
			// first completion (5.3 s under the full suite). Prepare that real path
			// here so each parameter test retains its normal five-second budget.
			let requests = 0;
			const prepared = await complete(model, { messages: [] }, {
				apiKey: "fixture",
				fetch: async () => { requests++; return terminalResponsesFixture(); },
			});
			expect(requests).toBe(1);
			expect(prepared.stopReason).toBe("stop");
		}, 60_000);

		it.each([undefined, "low", "high", "max", "off"] as const)("sends the selected effort %s through actual SDK chat and Wiki adapters", async level => {
			const payloads: any[] = [];
			const fetchStub = async (_input: any, init?: RequestInit) => {
				payloads.push(JSON.parse(String(init?.body)));
				// A valid terminal Responses event is enough to verify outbound parameters.
				return terminalResponsesFixture();
			};
			setThinkingLevelResolver(() => level);
			const selected = { ...model, thinkingLevelMap: manualThinkingLevelMap(level) };
			await completeWikiLlm(selected, { messages: [] }, { apiKey: "fixture", reasoning: "off", fetch: fetchStub });
			const expected = level === undefined || level === "off" ? "none" : level;
			expect(payloads[0]?.reasoning.effort).toBe(expected);
			await completeSimple(selected, { messages: [] }, { apiKey: "fixture", fetch: fetchStub, reasoning: level === "off" ? undefined : level });
			expect(payloads[1]?.reasoning.effort).toBe(expected);
			// Raw complete is intentionally not used for Wiki: it ignores provider-neutral reasoning.
			if (level === "low") {
				await complete(selected, { messages: [] }, { apiKey: "fixture", fetch: fetchStub, reasoning: "low" });
				expect(payloads[2]?.reasoning.effort).toBe("none");
			}
		});
	});
});

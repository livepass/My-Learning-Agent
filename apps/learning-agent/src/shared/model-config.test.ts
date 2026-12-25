import { describe, expect, it } from "vitest";
import {
	MODEL_NOT_CONFIGURED_CODE,
	MODEL_NOT_CONFIGURED_MESSAGE,
	getModelConfigStatus,
	isPlaceholderModel,
} from "./model-config.js";
import { classifyModelError, ModelNotConfiguredError } from "./model-errors.js";

const placeholderConfig = {
	defaultProvider: "local",
	defaultModel: "not-configured",
	providers: {
		local: {
			baseUrl: "http://127.0.0.1:9/v1",
			models: [{ id: "not-configured", name: "未配置模型" }],
		},
	},
};

describe("E5.3-A-R2.4 P2: model configuration status", () => {
	it("treats the first-run placeholder as not configured", () => {
		const status = getModelConfigStatus(placeholderConfig);
		expect(status).toMatchObject({
			configured: false,
			code: MODEL_NOT_CONFIGURED_CODE,
			message: MODEL_NOT_CONFIGURED_MESSAGE,
		});
		expect(isPlaceholderModel("local", "http://127.0.0.1:9/v1", "not-configured")).toBe(true);
		expect(isPlaceholderModel("local", "http://127.0.0.1:9/v1/", "not-configured")).toBe(true);
	});

	it("does not misclassify legitimate local, keyless or custom-auth models", () => {
		expect(getModelConfigStatus({
			defaultProvider: "local",
			defaultModel: "llama3",
			providers: { local: { baseUrl: "http://127.0.0.1:11434/v1", models: [{ id: "llama3" }] } },
		}).configured).toBe(true);
		expect(getModelConfigStatus({
			defaultProvider: "ollama",
			defaultModel: "qwen2.5",
			providers: { ollama: { baseUrl: "http://127.0.0.1:11434/v1", models: [{ id: "qwen2.5" }] } },
		}).configured).toBe(true);
		// Same provider id but a real endpoint: not the synthetic placeholder.
		expect(getModelConfigStatus({
			defaultProvider: "local",
			defaultModel: "not-configured",
			providers: { local: { baseUrl: "http://127.0.0.1:11434/v1", models: [{ id: "not-configured" }] } },
		}).configured).toBe(true);
		expect(isPlaceholderModel("openai", "https://api.example.com/v1", "not-configured")).toBe(false);
	});

	it("treats a missing default provider/model as not configured", () => {
		expect(getModelConfigStatus({ defaultProvider: "missing", defaultModel: "x", providers: {} }).configured).toBe(false);
		expect(getModelConfigStatus({ defaultProvider: "local", defaultModel: "missing", providers: { local: { baseUrl: "http://x", models: [{ id: "real" }] } } }).configured).toBe(false);
	});

	it("classifies unconfigured explicitly without treating it as an auth error", () => {
		const classified = classifyModelError(new ModelNotConfiguredError());
		expect(classified).toMatchObject({ code: "model_not_configured", httpStatus: 409 });
		expect(classified.message).toBe(MODEL_NOT_CONFIGURED_MESSAGE);
	});
});

describe("E5.3-A-R2.4 P2: model error categories", () => {
	it("B04: maps 401/403 and key errors to invalid_api_key without leaking raw details", () => {
		for (const error of [
			Object.assign(new Error("401 Incorrect API key provided: sk-secret-123456"), { status: 401 }),
			Object.assign(new Error("Forbidden"), { statusCode: 403 }),
			new Error("invalid_api_key: bad bearer"),
		]) {
			const classified = classifyModelError(error);
			expect(classified.code).toBe("invalid_api_key");
			expect(classified.message).toContain("API Key");
			expect(classified.message).not.toContain("sk-secret");
			expect(classified.message).not.toContain("401");
			expect(classified.message).not.toContain("Forbidden");
		}
	});

	it("B05: distinguishes network failures from timeouts and never returns raw 'Connection error.'", () => {
		const network = classifyModelError(new Error("Connection error."));
		expect(network.code).toBe("network");
		expect(network.message).not.toContain("Connection error");
		expect(network.message).toContain("无法连接");

		const refused = classifyModelError(Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:9"), { code: "ECONNREFUSED" }));
		expect(refused.code).toBe("network");

		const timeout = classifyModelError(Object.assign(new Error("Request timed out"), { code: "ETIMEDOUT" }));
		expect(timeout.code).toBe("timeout");
		expect(timeout.message).toContain("超时");
		expect(classifyModelError(Object.assign(new Error("The operation was aborted"), { name: "AbortError" })).code).toBe("timeout");
		expect(classifyModelError(Object.assign(new Error("upstream"), { status: 504 })).code).toBe("timeout");
	});

	it("B06: maps 429 and quota failures to rate_limit", () => {
		for (const error of [
			Object.assign(new Error("Too Many Requests"), { status: 429 }),
			new Error("rate limit reached for requests"),
			new Error("insufficient_quota: quota exceeded"),
		]) {
			const classified = classifyModelError(error);
			expect(classified.code).toBe("rate_limit");
			expect(classified.httpStatus).toBe(429);
			expect(classified.message).toContain("频繁");
		}
	});

	it("separates model_unavailable, provider_error and unknown without leaking stacks", () => {
		expect(classifyModelError(Object.assign(new Error("model not found"), { status: 404 })).code).toBe("model_unavailable");
		expect(classifyModelError(new Error("The model does not exist")).code).toBe("model_unavailable");
		const provider = classifyModelError(Object.assign(new Error("Internal server error"), { status: 500 }));
		expect(provider.code).toBe("provider_error");
		expect(provider.message).toContain("服务商");
		expect(provider.message).not.toContain("Internal server error");
		const unknown = classifyModelError(new Error("at Object.<anonymous> (/secret/path/file.js:1:1)\nstack"));
		expect(unknown.code).toBe("unknown");
		expect(unknown.message).not.toContain("/secret/path");
		expect(unknown.message).not.toContain("stack");
	});

	it("keeps error messages free of keys, headers and stacks even when nested", () => {
		const nested = Object.assign(new Error("request failed"), {
			status: 401,
			headers: { authorization: "Bearer sk-live-secret" },
			cause: new Error("response body: {\"error\":\"invalid api key sk-live-secret\"}"),
		});
		const classified = classifyModelError(nested);
		expect(classified.code).toBe("invalid_api_key");
		expect(classified.message).not.toContain("sk-live-secret");
		expect(classified.message).not.toContain("Bearer");
		expect(classified.message).not.toContain("response body");
	});
});

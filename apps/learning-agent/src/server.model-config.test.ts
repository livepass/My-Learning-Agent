import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * E5.3-A-R2.4 P2 — real HTTP server with the first-run placeholder model and a
 * local synthetic provider. No real provider is ever contacted.
 */

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

let home: string;
let port: number;
let child: ChildProcess;
let provider: Server;
let providerRequests = 0;

const request = (path: string, options?: RequestInit) =>
	fetch(`http://127.0.0.1:${port}${path}`, { ...options, signal: AbortSignal.timeout(60_000) });
const post = (path: string, body: unknown) =>
	request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

function sseReply(text: string): string {
	return [
		`data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", created: 0, model: "dummy", choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }] })}`,
		"",
		`data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", created: 0, model: "dummy", choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}`,
		"",
		"data: [DONE]",
		"",
		"",
	].join("\n");
}

async function startServer(): Promise<void> {
	child = spawn(process.execPath, ["--import", "tsx", resolve("apps/learning-agent/src/server.ts"),
		"--home", home, "--config-dir", join(home, "config"), "--data-dir", join(home, "data"),
		"--workspace", join(home, "workspace"), "--skills-dir", join(home, "skills"), "--port", String(port)],
	{ cwd: process.cwd(), stdio: "ignore" });
	const deadline = Date.now() + 90_000;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error("server exited before readiness");
		try { if ((await request("/health")).ok) return; } catch { /* lazy bootstrap */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("server readiness timeout");
}

async function stopServer(): Promise<void> {
	if (child && child.exitCode === null) {
		const exited = new Promise<void>((yes) => child.once("exit", () => yes()));
		child.kill();
		await exited;
	}
}

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "inno-model-config-"));
	provider = createServer((req, res) => {
		let raw = "";
		req.on("data", (chunk) => { raw += chunk.toString(); });
		req.on("end", () => {
			providerRequests += 1;
			let model = "";
			try { model = String((JSON.parse(raw) as { model?: unknown }).model ?? ""); } catch { /* not JSON */ }
			if (model === "bad-key") {
				res.writeHead(401, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: { message: "Incorrect API key provided: sk-secret-integration-123456", type: "invalid_request_error", code: "invalid_api_key" } }));
				return;
			}
			if (model === "rate-limit") {
				res.writeHead(429, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: { message: "Rate limit reached for requests", type: "rate_limit_error" } }));
				return;
			}
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			res.end(sseReply("Configured model reply"));
		});
	});
	await new Promise<void>((yes) => provider.listen(0, "127.0.0.1", yes));
	const providerPort = (provider.address() as { port: number }).port;
	const allocator = createServer();
	await new Promise<void>((yes) => allocator.listen(0, "127.0.0.1", yes));
	port = (allocator.address() as { port: number }).port;
	await new Promise<void>((yes) => allocator.close(() => yes()));
	await mkdir(join(home, "config"), { recursive: true });
	await writeFile(join(home, "config", "config.json"), JSON.stringify({
		defaultProvider: "local",
		defaultModel: "not-configured",
		providers: {
			local: {
				baseUrl: "http://127.0.0.1:9/v1",
				api: "openai-completions",
				apiKey: "",
				models: [{ id: "not-configured", name: "未配置模型", reasoning: false, input: ["text"], contextWindow: 32768, maxTokens: 4096 }],
			},
			fixture: {
				baseUrl: `http://127.0.0.1:${providerPort}/v1`,
				api: "openai-completions",
				apiKey: "test-key-not-real",
				models: [
					{ id: "dummy", name: "Dummy", reasoning: false, input: ["text"], contextWindow: 32768, maxTokens: 4096 },
					{ id: "bad-key", name: "Bad Key", reasoning: false, input: ["text"], contextWindow: 32768, maxTokens: 4096 },
					{ id: "rate-limit", name: "Rate Limit", reasoning: false, input: ["text"], contextWindow: 32768, maxTokens: 4096 },
				],
			},
		},
		memory: { l1Enabled: true, l2Enabled: false, l3Enabled: false },
	}));
	await startServer();
}, 120_000);

afterAll(async () => {
	await stopServer();
	if (provider) { provider.closeAllConnections(); await new Promise<void>((yes) => provider.close(() => yes())); }
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("inno-model-config-")) await rm(home, { recursive: true, force: true });
}, 20_000);

describe("E5.3-A-R2.4 P2: model configuration preflight", () => {
	let courseId = "";
	let sessionId = "";
	let baselineRequests = 0;

	it("reports the placeholder as unconfigured and keeps the placeholder out of selectable models", async () => {
		const status = await request("/api/settings/model-status");
		expect(status.status).toBe(200);
		expect(await status.json()).toMatchObject({
			configured: false,
			code: "model_not_configured",
			message: "尚未配置 AI 模型，请先完成模型设置后再开始学习。",
			defaultProvider: "local",
			defaultModel: "not-configured",
		});
		const settings = await (await request("/api/settings")).json() as {
			configuredModels: Array<{ provider: string; id: string }>;
			availableModels: Array<{ provider: string; id: string }>;
		};
		expect(settings.configuredModels.some((model) => model.provider === "local" && model.id === "not-configured")).toBe(false);
		expect(settings.configuredModels.some((model) => model.provider === "fixture" && model.id === "dummy")).toBe(true);
		expect(settings.availableModels.some((model) => model.provider === "local" && model.id === "not-configured")).toBe(false);
	});

	it("B08: courses, profile and history stay usable while no model is configured", async () => {
		const course = await post("/api/courses", { title: "未配置模型课程" });
		expect(course.status).toBe(201);
		courseId = ((await course.json()) as { course_id: string }).course_id;
		const started = await post(`/api/courses/${courseId}/learning/start`, {
			task_id: null,
			request_id: "req_unconfigured_start",
		});
		expect(started.status).toBe(201);
		sessionId = ((await started.json()) as { session: { session_id: string } }).session.session_id;
		expect(sessionId).toBeTruthy();

		expect((await request("/api/courses")).status).toBe(200);
		expect((await request("/api/learner/profile")).status).toBe(200);
		expect((await request("/api/sessions")).status).toBe(200);
		expect((await request(`/api/sessions/${sessionId}`)).status).toBe(200);
		expect(providerRequests).toBe(0);
	});

	it("B01/B02: an unconfigured chat turn is refused in under a second with zero provider requests and no fake reply", async () => {
		baselineRequests = providerRequests;
		const startedAt = Date.now();
		const stream = await post("/api/chat/stream", {
			sessionId,
			course_id: courseId,
			knowledge_mode: "model_knowledge",
			clientRequestId: "req-unconfigured-stream",
			prompt: "请简要解释 Python 变量，并给一个例子。",
		});
		const elapsed = Date.now() - startedAt;
		expect(stream.status).toBe(409);
		const body = await stream.json() as Record<string, unknown>;
		expect(body).toMatchObject({
			error: "model_not_configured",
			code: "model_not_configured",
			message: "尚未配置 AI 模型，请先完成模型设置后再开始学习。",
			action: "open_model_settings",
		});
		expect(elapsed).toBeLessThan(1000);

		const nonStreamStart = Date.now();
		const plain = await post("/api/chat", { sessionId, course_id: courseId, knowledge_mode: "model_knowledge", prompt: "请简要解释 Python 变量" });
		expect(plain.status).toBe(409);
		expect(Date.now() - nonStreamStart).toBeLessThan(1000);
		expect(await plain.json()).toMatchObject({ code: "model_not_configured" });

		expect(providerRequests).toBe(baselineRequests);
		expect(providerRequests).toBe(0);

		const session = await (await request(`/api/sessions/${sessionId}`)).json() as {
			messageCount: number;
			messages: unknown[];
		};
		expect(session.messageCount).toBe(0);
		expect(session.messages).toEqual([]);
		const learning = await (await request(`/api/sessions/${sessionId}/learning`)).json() as {
			checkpoint?: { step?: string; pending_attempt_id?: string | null };
			attempts?: unknown[];
		};
		expect(learning.attempts ?? []).toEqual([]);
		expect(learning.checkpoint?.step).toBe("conversation");
	});

	it("B03: switching to a real model takes effect without a restart and allows chat", async () => {
		const switched = await post("/api/settings/model", { provider: "fixture", model: "dummy" });
		expect(switched.status).toBe(200);
		const status = await request("/api/settings/model-status");
		expect(await status.json()).toMatchObject({ configured: true, code: "ok" });

		const stream = await post("/api/chat/stream", {
			sessionId,
			course_id: courseId,
			knowledge_mode: "model_knowledge",
			clientRequestId: "req-configured-stream",
			prompt: "请简要解释 Python 变量",
		});
		expect(stream.status).toBe(200);
		const text = await stream.text();
		expect(text).toContain("Configured model reply");
		expect(text).toContain("\"type\":\"done\"");
		expect(providerRequests).toBeGreaterThan(baselineRequests);

		const plain = await post("/api/chat", { sessionId, course_id: courseId, knowledge_mode: "model_knowledge", prompt: "再举一个例子" });
		expect(plain.status).toBe(200);
		expect(JSON.stringify(await plain.json())).toContain("Configured model reply");
	});

	it("B04: an invalid API key is classified without leaking the raw provider message or key", async () => {
		expect((await post("/api/settings/model", { provider: "fixture", model: "bad-key" })).status).toBe(200);
		const response = await post("/api/chat", { sessionId, course_id: courseId, knowledge_mode: "model_knowledge", prompt: "测试错误分类" });
		expect(response.status).toBe(502);
		const body = await response.json() as { error: string; code: string; message: string };
		expect(body.code).toBe("invalid_api_key");
		expect(body.message).toContain("API Key");
		const serialized = JSON.stringify(body);
		expect(serialized).not.toContain("sk-secret-integration");
		expect(serialized).not.toContain("Incorrect API key");
		expect(serialized).not.toContain("Internal server error");
		expect(serialized).not.toContain("stack");
	});

	it("B06: a rate limit response is reported as rate_limit, not a key or network error", async () => {
		expect((await post("/api/settings/model", { provider: "fixture", model: "rate-limit" })).status).toBe(200);
		const response = await post("/api/chat", { sessionId, course_id: courseId, knowledge_mode: "model_knowledge", prompt: "测试频率限制" });
		expect(response.status).toBe(429);
		const body = await response.json() as { code: string; message: string };
		expect(body.code).toBe("rate_limit");
		expect(body.message).toContain("频繁");
		expect(JSON.stringify(body)).not.toContain("Rate limit reached");
	});
});

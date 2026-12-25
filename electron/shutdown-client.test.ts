import { createServer, type ServerResponse } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { requestDesktopShutdown } from "./shutdown-client.js";

/**
 * E5.3-A-R2.1 (P0-01) — the production shutdown client against synthetic,
 * self-owned loopback servers only. No existing service, no real Electron, no
 * real user data.
 *
 * The original defect: the main process used global fetch; Node 24.14 Undici
 * adds `Sec-Fetch-Mode: cors` automatically, which the backend route rejects
 * (404), so the shell could reject its own request. These tests prove the
 * node:http client sends only parent headers and that the route's boundary
 * rules still reject browser-shaped requests.
 */

const PID = 4242;
const IDENTITY_TOKEN = "synthetic-identity-token";
const SHUTDOWN_TOKEN = "synthetic-shutdown-token";

interface RecordedRequest {
	method: string;
	url: string;
	headers: Record<string, string | string[] | undefined>;
}

const servers: Array<{ close: () => Promise<void> }> = [];

afterEach(async () => {
	for (const server of servers.splice(0)) await server.close();
});

async function startSynthetic(handler: (req: RecordedRequest, res: ServerResponse) => void | Promise<void>) {
	const requests: RecordedRequest[] = [];
	const sockets = new Set<import("node:net").Socket>();
	const server = createServer((req, res) => {
		const recorded: RecordedRequest = { method: req.method ?? "", url: req.url ?? "", headers: req.headers };
		requests.push(recorded);
		void Promise.resolve(handler(recorded, res)).catch(() => {
			try { res.destroy(); } catch { /* ignore */ }
		});
	});
	server.on("connection", (socket) => {
		sockets.add(socket);
		socket.on("close", () => sockets.delete(socket));
	});
	await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
	const address = server.address();
	const port = typeof address === "object" && address ? address.port : 0;
	servers.push({
		close: () => new Promise<void>((resolveClose) => {
			for (const socket of sockets) socket.destroy();
			server.close(() => resolveClose());
		}),
	});
	return { port, requests };
}

function sendJson(res: ServerResponse, status: number, body: unknown, extraHeaders: Record<string, string> = {}) {
	res.writeHead(status, { "content-type": "application/json", ...extraHeaders });
	res.end(typeof body === "string" ? body : JSON.stringify(body));
}

/** A synthetic backend that mirrors the real route's gate exactly. */
async function startHealthyBackend(options: {
	pid?: number;
	identityToken?: string;
	shutdownToken?: string;
} = {}) {
	const pid = options.pid ?? PID;
	const identityToken = options.identityToken ?? IDENTITY_TOKEN;
	const shutdownToken = options.shutdownToken ?? SHUTDOWN_TOKEN;
	let port = 0;
	const started = await startSynthetic((req, res) => {
		if (req.method === "GET" && req.url === "/health") {
			sendJson(res, 200, { status: "ok", pid, runtime_token: identityToken });
			return;
		}
		if (req.method === "POST" && req.url === "/api/desktop/shutdown") {
			const headers = req.headers;
			const provided = typeof headers["x-inno-shutdown-token"] === "string" ? headers["x-inno-shutdown-token"] : "";
			const tokenOk = provided.length > 0 && provided === shutdownToken;
			const hostOk = headers.host === `127.0.0.1:${port}`;
			const noOrigin = headers.origin === undefined;
			const noBrowserFetch = headers["sec-fetch-site"] === undefined && headers["sec-fetch-mode"] === undefined;
			if (!tokenOk || !hostOk || !noOrigin || !noBrowserFetch) {
				sendJson(res, 404, { error: "Not found" });
				return;
			}
			sendJson(res, 202, { ok: true, shuttingDown: true });
			return;
		}
		sendJson(res, 404, { error: "Not found" });
	});
	port = started.port;
	return started;
}

function client(port: number, overrides: Partial<Parameters<typeof requestDesktopShutdown>[0]> = {}) {
	return requestDesktopShutdown({
		port,
		expectedPid: PID,
		expectedIdentityToken: IDENTITY_TOKEN,
		shutdownToken: SHUTDOWN_TOKEN,
		timeoutMs: 2_000,
		...overrides,
	});
}

describe("production shutdown client (node:http)", () => {
	it("is accepted by a backend with the real route gate and sends no browser metadata", async () => {
		const { port, requests } = await startHealthyBackend();
		const result = await client(port);
		expect(result).toEqual({ ok: true, reason: "accepted", status: 202 });
		expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
			"GET /health",
			"POST /api/desktop/shutdown",
		]);
		for (const request of requests) {
			expect(request.url).not.toContain(SHUTDOWN_TOKEN);
			expect(request.url).not.toContain(IDENTITY_TOKEN);
			expect(request.url).not.toContain("?");
			expect(request.headers.origin).toBeUndefined();
			expect(request.headers["sec-fetch-mode"]).toBeUndefined();
			expect(request.headers["sec-fetch-site"]).toBeUndefined();
			expect(request.headers["sec-fetch-dest"]).toBeUndefined();
			expect(request.headers.authorization).toBeUndefined();
			expect(request.headers["proxy-authorization"]).toBeUndefined();
			expect(request.headers.host).toBe(`127.0.0.1:${port}`);
		}
		// The credential travels only in the POST header.
		expect(requests[0].headers["x-inno-shutdown-token"]).toBeUndefined();
		expect(requests[1].headers["x-inno-shutdown-token"]).toBe(SHUTDOWN_TOKEN);
	});

	it("still shows why global fetch was wrong: a fetch request carries Sec-Fetch-Mode and is rejected", async () => {
		const { port, requests } = await startHealthyBackend();
		const response = await fetch(`http://127.0.0.1:${port}/api/desktop/shutdown`, {
			method: "POST",
			headers: { "x-inno-shutdown-token": SHUTDOWN_TOKEN },
		});
		expect(response.status).toBe(404);
		expect(requests[0].headers["sec-fetch-mode"]).toBe("cors");
	});

	it("rejects invalid target parameters without any request", async () => {
		const { port, requests } = await startHealthyBackend();
		expect(await requestDesktopShutdown({ port: 0, expectedPid: PID, expectedIdentityToken: IDENTITY_TOKEN, shutdownToken: SHUTDOWN_TOKEN }))
			.toEqual({ ok: false, reason: "invalid_port" });
		expect(await requestDesktopShutdown({ port: 70000, expectedPid: PID, expectedIdentityToken: IDENTITY_TOKEN, shutdownToken: SHUTDOWN_TOKEN }))
			.toEqual({ ok: false, reason: "invalid_port" });
		expect(await requestDesktopShutdown({ port, expectedPid: 0, expectedIdentityToken: IDENTITY_TOKEN, shutdownToken: SHUTDOWN_TOKEN }))
			.toEqual({ ok: false, reason: "invalid_pid" });
		expect(await requestDesktopShutdown({ port, expectedPid: PID, expectedIdentityToken: "", shutdownToken: SHUTDOWN_TOKEN }))
			.toEqual({ ok: false, reason: "no_credentials" });
		expect(await requestDesktopShutdown({ port, expectedPid: PID, expectedIdentityToken: IDENTITY_TOKEN, shutdownToken: "" }))
			.toEqual({ ok: false, reason: "no_credentials" });
		expect(await requestDesktopShutdown({ port, expectedPid: PID, expectedIdentityToken: IDENTITY_TOKEN, shutdownToken: SHUTDOWN_TOKEN, timeoutMs: 0 }))
			.toEqual({ ok: false, reason: "invalid_timeout" });
		expect(requests).toHaveLength(0);
	});

	it("sends nothing when the target is already stale", async () => {
		const { port, requests } = await startHealthyBackend();
		const result = await client(port, { isStillCurrent: () => false });
		expect(result).toEqual({ ok: false, reason: "stale_target" });
		expect(requests).toHaveLength(0);
	});

	it("rejects a listener whose pid or identity token differs without sending the shutdown credential", async () => {
		const wrongPid = await startHealthyBackend({ pid: 9999 });
		expect(await client(wrongPid.port)).toEqual({ ok: false, reason: "identity_mismatch", status: 200 });
		expect(wrongPid.requests.map((r) => r.url)).toEqual(["/health"]);

		const wrongToken = await startHealthyBackend({ identityToken: "other-identity" });
		expect(await client(wrongToken.port)).toEqual({ ok: false, reason: "identity_mismatch", status: 200 });
		expect(wrongToken.requests.map((r) => r.url)).toEqual(["/health"]);
	});

	it("does not send the privileged request when the target changes after the health check", async () => {
		const { port, requests } = await startHealthyBackend();
		let checks = 0;
		const result = await client(port, { isStillCurrent: () => (++checks === 1) });
		expect(result).toEqual({ ok: false, reason: "stale_target" });
		expect(checks).toBe(2);
		expect(requests.map((r) => r.url)).toEqual(["/health"]);
		expect(requests.some((r) => r.headers["x-inno-shutdown-token"] !== undefined)).toBe(false);
	});

	it("rejects a wrong shutdown credential and unexpected status codes", async () => {
		const wrong = await startHealthyBackend();
		expect(await client(wrong.port, { shutdownToken: "wrong-shutdown-token" }))
			.toEqual({ ok: false, reason: "shutdown_404", status: 404 });
		expect(wrong.requests.map((r) => r.url)).toEqual(["/health", "/api/desktop/shutdown"]);

		const redirectTarget: RecordedRequest[] = [];
		let port = 0;
		const redirecting = await startSynthetic((req, res) => {
			if (req.url === "/health") { sendJson(res, 200, { status: "ok", pid: PID, runtime_token: IDENTITY_TOKEN }); return; }
			if (req.url === "/api/desktop/shutdown") { sendJson(res, 302, {}, { location: `http://127.0.0.1:${port}/elsewhere` }); return; }
			redirectTarget.push(req);
			sendJson(res, 202, { ok: true, shuttingDown: true });
		});
		port = redirecting.port;
		expect(await client(port)).toEqual({ ok: false, reason: "shutdown_302", status: 302 });
		expect(redirectTarget).toHaveLength(0);

		const ok200 = await startSynthetic((req, res) => {
			if (req.url === "/health") { sendJson(res, 200, { status: "ok", pid: PID, runtime_token: IDENTITY_TOKEN }); return; }
			sendJson(res, 200, { ok: true, shuttingDown: true });
		});
		expect(await client(ok200.port)).toEqual({ ok: false, reason: "shutdown_200", status: 200 });

		const unconfirmed = await startSynthetic((req, res) => {
			if (req.url === "/health") { sendJson(res, 200, { status: "ok", pid: PID, runtime_token: IDENTITY_TOKEN }); return; }
			sendJson(res, 202, { ok: true });
		});
		expect(await client(unconfirmed.port)).toEqual({ ok: false, reason: "shutdown_unconfirmed", status: 202 });

		const malformedConfirmation = await startSynthetic((req, res) => {
			if (req.url === "/health") { sendJson(res, 200, { status: "ok", pid: PID, runtime_token: IDENTITY_TOKEN }); return; }
			sendJson(res, 202, "not json");
		});
		expect(await client(malformedConfirmation.port)).toEqual({ ok: false, reason: "shutdown_unconfirmed", status: 202 });
	});

	it("reports non-200 or malformed health responses as failures", async () => {
		const busy = await startSynthetic((_req, res) => sendJson(res, 503, { status: "bootstrapping" }));
		expect(await client(busy.port)).toEqual({ ok: false, reason: "health_503", status: 503 });

		const malformed = await startSynthetic((_req, res) => sendJson(res, 200, "not json"));
		expect(await client(malformed.port)).toEqual({ ok: false, reason: "health_malformed", status: 200 });

		const arrayBody = await startSynthetic((_req, res) => sendJson(res, 200, [1, 2, 3]));
		expect(await client(arrayBody.port)).toEqual({ ok: false, reason: "health_malformed", status: 200 });
	});

	it("reports an unreachable port and timeouts without hanging", async () => {
		const closed = await startSynthetic((_req, res) => sendJson(res, 200, {}));
		const deadPort = closed.port;
		await servers.pop()!.close();
		expect(await client(deadPort, { timeoutMs: 500 })).toEqual({ ok: false, reason: "health_unreachable" });

		const hangingHealth = await startSynthetic(() => { /* never respond */ });
		expect(await client(hangingHealth.port, { timeoutMs: 80 })).toEqual({ ok: false, reason: "health_timeout" });

		const hangingShutdown = await startSynthetic((req, res) => {
			if (req.url === "/health") sendJson(res, 200, { status: "ok", pid: PID, runtime_token: IDENTITY_TOKEN });
			// never respond to the shutdown request
		});
		expect(await client(hangingShutdown.port, { timeoutMs: 80 })).toEqual({ ok: false, reason: "shutdown_timeout" });
	});

	it("never logs either token", async () => {
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		const { port } = await startHealthyBackend();
		const result = await client(port);
		expect(result.ok).toBe(true);
		const output = [...log.mock.calls, ...warn.mock.calls, ...error.mock.calls].map((args) => args.map(String).join(" ")).join("\n");
		expect(output).not.toContain(IDENTITY_TOKEN);
		expect(output).not.toContain(SHUTDOWN_TOKEN);
		expect(JSON.stringify(result)).not.toContain(SHUTDOWN_TOKEN);
		log.mockRestore();
		warn.mockRestore();
		error.mockRestore();
	});
});

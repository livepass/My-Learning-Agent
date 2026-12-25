import { spawn, type ChildProcess } from "node:child_process";
import { request as httpRequest } from "node:http";
import { createServer as createNetServer } from "node:net";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
// The same production client the Electron main process uses (node:http, no browser headers).
import { requestDesktopShutdown } from "../../../electron/shutdown-client.js";

/**
 * E5.3-A-R2 (P0-01 / P0-02) — desktop shutdown authorization and truthfulness.
 *
 * - /health carries only the non-privileged identity proof (runtime_token +
 *   pid); the private shutdown credential (INNO_SHUTDOWN_TOKEN) is never
 *   returned by any endpoint.
 * - POST /api/desktop/shutdown accepts only the private credential from the
 *   parent on the exact loopback listener: expected Host, no Origin, no
 *   Sec-Fetch-* browser metadata. Missing / wrong / identity / old-generation
 *   credentials are rejected with 404 and the process keeps running.
 * - The route exists only in explicit desktop mode (INNO_DESKTOP=1 with a
 *   shutdown credential); CLI / web deployments have no such route.
 * - A legitimate request makes the process exit 0 and release its port.
 *
 * Every server below is a synthetic child spawned by this test on a free port
 * with a temporary home and a minimal whitelist environment (never the full
 * process.env, never a real user directory, never an existing app service).
 */

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const IDENTITY_TOKEN = "desktop-identity-test-token";
const SHUTDOWN_TOKEN = "desktop-shutdown-test-token-current";
const OLD_SHUTDOWN_TOKEN = "desktop-shutdown-test-token-previous";

const children: ChildProcess[] = [];
const homes: string[] = [];

interface StartOptions {
	desktop?: boolean;
	identityToken?: string | null;
	shutdownToken?: string | null;
	/** Write a synthetic first-run-like config so data routes can bootstrap. */
	withConfig?: boolean;
}

async function freePort(): Promise<number> {
	return new Promise((resolvePort, reject) => {
		const probe = createNetServer();
		probe.once("error", reject);
		probe.listen(0, "127.0.0.1", () => {
			const address = probe.address();
			const port = typeof address === "object" && address ? address.port : 0;
			probe.close(() => resolvePort(port));
		});
	});
}

function minimalEnv(home: string, extra: Record<string, string> = {}): Record<string, string> {
	// Explicit whitelist: nothing else from the parent's process.env is inherited.
	return {
		PATH: process.env.PATH ?? "",
		SystemRoot: process.env.SystemRoot ?? "",
		SystemDrive: process.env.SystemDrive ?? "",
		windir: process.env.windir ?? "",
		COMSPEC: process.env.COMSPEC ?? "",
		PATHEXT: process.env.PATHEXT ?? "",
		TEMP: join(home, "temp"),
		TMP: join(home, "temp"),
		HOME: join(home, "home"),
		USERPROFILE: join(home, "home"),
		APPDATA: join(home, "appdata"),
		LOCALAPPDATA: join(home, "localappdata"),
		...extra,
	};
}

async function startServer(options: StartOptions = {}): Promise<{ child: ChildProcess; port: number; home: string }> {
	const { desktop = true, identityToken = IDENTITY_TOKEN, shutdownToken = SHUTDOWN_TOKEN, withConfig = false } = options;
	const home = await mkdtemp(join(tmpdir(), "e53-shutdown-"));
	homes.push(home);
	for (const dir of ["temp", "home", "appdata", "localappdata", "config", "data", "workspace", "skills"]) {
		await mkdir(join(home, dir), { recursive: true });
	}
	if (withConfig) {
		// Synthetic local placeholder only: no key, no upstream endpoint, never called.
		await writeFile(join(home, "config", "config.json"), JSON.stringify({
			defaultProvider: "fixture",
			defaultModel: "dummy",
			providers: {
				fixture: {
					baseUrl: "http://127.0.0.1:9/v1",
					api: "openai-completions",
					apiKey: "",
					models: [{ id: "dummy", name: "dummy", reasoning: false, input: ["text"], contextWindow: 32768, maxTokens: 4096 }],
				},
			},
			memory: { l1Enabled: true, l2Enabled: false, l3Enabled: false },
			ui: { closeBehavior: "ask" },
		}), "utf-8");
	}
	const port = await freePort();
	const extra: Record<string, string> = {};
	if (desktop) extra.INNO_DESKTOP = "1";
	if (identityToken) extra.INNO_RUNTIME_TOKEN = identityToken;
	if (shutdownToken) extra.INNO_SHUTDOWN_TOKEN = shutdownToken;
	const env = minimalEnv(home, extra);
	const allowedEnvKeys = [
		"APPDATA", "COMSPEC", "HOME", "INNO_DESKTOP", "INNO_RUNTIME_TOKEN", "INNO_SHUTDOWN_TOKEN",
		"LOCALAPPDATA", "PATH", "PATHEXT", "SystemDrive", "SystemRoot", "TEMP", "TMP", "USERPROFILE", "windir",
	];
	expect(Object.keys(env).filter((key) => !allowedEnvKeys.includes(key))).toEqual([]);
	const child = spawn(process.execPath, ["--import", "tsx", resolve("apps/learning-agent/src/server.ts"),
		"--home", home, "--config-dir", join(home, "config"), "--data-dir", join(home, "data"),
		"--workspace", join(home, "workspace"), "--skills-dir", join(home, "skills"), "--port", String(port)],
	{ cwd: process.cwd(), stdio: "ignore", env });
	children.push(child);
	const deadline = Date.now() + 80_000;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error("server exited before readiness");
		try {
			const health = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2_000) });
			if (health.ok) return { child, port, home };
		} catch { /* lazy bootstrap */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("server readiness timeout");
}

interface RawResponse { status: number; body: string }

function rawRequest(port: number, options: { method?: string; path?: string; headers?: Record<string, string> } = {}): Promise<RawResponse> {
	const { method = "POST", path = "/api/desktop/shutdown", headers = {} } = options;
	return new Promise((resolveRequest, reject) => {
		const req = httpRequest({
			host: "127.0.0.1",
			port,
			method,
			path,
			headers: { host: `127.0.0.1:${port}`, ...headers },
		}, (res) => {
			let body = "";
			res.setEncoding("utf-8");
			res.on("data", (chunk) => { body += chunk; });
			res.on("end", () => resolveRequest({ status: res.statusCode ?? 0, body }));
		});
		req.on("error", reject);
		req.end();
	});
}

function shutdownRequest(port: number, token: string | null, extraHeaders: Record<string, string> = {}): Promise<RawResponse> {
	return rawRequest(port, {
		headers: { ...(token === null ? {} : { "x-inno-shutdown-token": token }), ...extraHeaders },
	});
}


/** Calls the production shutdown client (the exact module main.js uses) against this synthetic child. */
function shutdownViaProductionClient(
	port: number,
	child: ChildProcess,
	options: { shutdownToken?: string; expectedIdentityToken?: string; expectedPid?: number; isStillCurrent?: () => boolean } = {},
) {
	return requestDesktopShutdown({
		port,
		expectedPid: options.expectedPid ?? child.pid ?? 0,
		expectedIdentityToken: options.expectedIdentityToken ?? IDENTITY_TOKEN,
		shutdownToken: options.shutdownToken ?? SHUTDOWN_TOKEN,
		isStillCurrent: options.isStillCurrent ?? (() => child.exitCode === null),
		timeoutMs: 2_000,
	});
}

async function waitForExit(child: ChildProcess, timeoutMs: number): Promise<number | null> {
	if (child.exitCode !== null) return child.exitCode;
	return new Promise((resolveExit) => {
		const timer = setTimeout(() => resolveExit(null), timeoutMs);
		child.once("exit", (code) => { clearTimeout(timer); resolveExit(code); });
	});
}

async function portIsFree(port: number): Promise<boolean> {
	return new Promise((resolveFree) => {
		const probe = createNetServer();
		probe.once("error", () => resolveFree(false));
		probe.listen(port, "127.0.0.1", () => probe.close(() => resolveFree(true)));
	});
}

afterEach(async () => {
	for (const child of children.splice(0)) {
		if (child.exitCode === null) {
			child.kill();
			await waitForExit(child, 5_000);
		}
	}
	for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true });
});

describe("desktop shutdown authorization", () => {
	it("health exposes only the identity proof and never the shutdown credential", async () => {
		const { port } = await startServer();
		for (const path of ["/health", "/api/health"]) {
			const response = await fetch(`http://127.0.0.1:${port}${path}`);
			const body = await response.json() as Record<string, unknown>;
			expect(response.status).toBe(200);
			expect(body.pid).toBeTypeOf("number");
			expect(body.runtime_token).toBe(IDENTITY_TOKEN);
			expect(body.shutdown_token).toBeUndefined();
			expect(JSON.stringify(body)).not.toContain(SHUTDOWN_TOKEN);
		}
	});

	it("rejects missing, wrong, identity-token and old-generation credentials, then accepts the production client", async () => {
		const { child, port } = await startServer();
		expect((await shutdownRequest(port, null)).status).toBe(404);
		expect((await shutdownRequest(port, "")).status).toBe(404);
		expect((await shutdownRequest(port, "not-the-token")).status).toBe(404);
		// The identity token from /health is NOT a shutdown credential.
		expect((await shutdownRequest(port, IDENTITY_TOKEN)).status).toBe(404);
		// A credential from a previous generation is rejected.
		expect((await shutdownRequest(port, OLD_SHUTDOWN_TOKEN)).status).toBe(404);
		// The production client with a wrong shutdown credential is rejected too.
		expect(await shutdownViaProductionClient(port, child, { shutdownToken: "not-the-token" }))
			.toEqual({ ok: false, reason: "shutdown_404", status: 404 });
		// A wrong expected identity token fails at the health proof (no POST).
		expect(await shutdownViaProductionClient(port, child, { expectedIdentityToken: "wrong-identity" }))
			.toEqual({ ok: false, reason: "identity_mismatch", status: 200 });
		// A stale target (child changed) sends nothing at all.
		expect(await shutdownViaProductionClient(port, child, { isStillCurrent: () => false }))
			.toEqual({ ok: false, reason: "stale_target" });
		expect(child.exitCode).toBeNull();

		// The real backend accepts the production client (no browser headers).
		expect(await shutdownViaProductionClient(port, child)).toEqual({ ok: true, reason: "accepted", status: 202 });
		expect(await waitForExit(child, 10_000)).toBe(0);
		expect(await portIsFree(port)).toBe(true);

		// Repeating after the process exited is idempotent at the transport level:
		// the port is gone and nothing restarted.
		await expect(shutdownRequest(port, SHUTDOWN_TOKEN)).rejects.toThrow();
		expect(child.exitCode).toBe(0);
	});

	it("rejects requests outside the parent loopback boundary (Host, Origin, Sec-Fetch-*)", async () => {
		const { child, port } = await startServer();
		const token = SHUTDOWN_TOKEN;
		expect((await shutdownRequest(port, token, { host: `localhost:${port}` })).status).toBe(404);
		expect((await shutdownRequest(port, token, { host: `evil.example:${port}` })).status).toBe(404);
		expect((await shutdownRequest(port, token, { origin: `http://127.0.0.1:${port}` })).status).toBe(404);
		expect((await shutdownRequest(port, token, { origin: "http://evil.example" })).status).toBe(404);
		expect((await shutdownRequest(port, token, { "sec-fetch-site": "same-origin" })).status).toBe(404);
		expect((await shutdownRequest(port, token, { "sec-fetch-mode": "cors" })).status).toBe(404);
		expect(child.exitCode).toBeNull();

		// The production client passes the same boundary the browser-shaped
		// requests above were rejected by.
		expect(await shutdownViaProductionClient(port, child)).toEqual({ ok: true, reason: "accepted", status: 202 });
		expect(await waitForExit(child, 10_000)).toBe(0);
	});

	it("a new generation's credential works while the old generation's does not", async () => {
		const first = await startServer({ shutdownToken: OLD_SHUTDOWN_TOKEN });
		const second = await startServer({ shutdownToken: SHUTDOWN_TOKEN });
		// Old generation token against the new child → rejected, still alive.
		expect((await shutdownRequest(second.port, OLD_SHUTDOWN_TOKEN)).status).toBe(404);
		expect(await shutdownViaProductionClient(second.port, second.child, { shutdownToken: OLD_SHUTDOWN_TOKEN }))
			.toEqual({ ok: false, reason: "shutdown_404", status: 404 });
		expect(second.child.exitCode).toBeNull();
		// New generation token → accepted and exits cleanly.
		expect(await shutdownViaProductionClient(second.port, second.child)).toEqual({ ok: true, reason: "accepted", status: 202 });
		expect(await waitForExit(second.child, 10_000)).toBe(0);
		// The first child is unaffected by the second child's token.
		expect(first.child.exitCode).toBeNull();
		expect((await shutdownRequest(first.port, SHUTDOWN_TOKEN)).status).toBe(404);
		expect(await shutdownViaProductionClient(first.port, first.child, { shutdownToken: SHUTDOWN_TOKEN }))
			.toEqual({ ok: false, reason: "shutdown_404", status: 404 });
		expect(await shutdownViaProductionClient(first.port, first.child, { shutdownToken: OLD_SHUTDOWN_TOKEN }))
			.toEqual({ ok: true, reason: "accepted", status: 202 });
		expect(await waitForExit(first.child, 10_000)).toBe(0);
	});

	it("does not exist in CLI/web mode (no desktop flag) or without a shutdown credential", async () => {
		const cli = await startServer({ desktop: false, identityToken: null, shutdownToken: null });
		const cliHealth = await (await fetch(`http://127.0.0.1:${cli.port}/health`)).json() as Record<string, unknown>;
		expect(cliHealth.runtime_token).toBeUndefined();
		expect(cliHealth.pid).toBeTypeOf("number");
		expect((await shutdownRequest(cli.port, SHUTDOWN_TOKEN)).status).toBe(404);
		expect((await shutdownRequest(cli.port, null)).status).toBe(404);
		// The production client cannot even prove identity: /health has no runtime_token.
		expect(await shutdownViaProductionClient(cli.port, cli.child))
			.toEqual({ ok: false, reason: "identity_mismatch", status: 200 });
		expect(cli.child.exitCode).toBeNull();

		const desktopWithoutCredential = await startServer({ desktop: true, shutdownToken: null });
		expect((await shutdownRequest(desktopWithoutCredential.port, SHUTDOWN_TOKEN)).status).toBe(404);
		expect((await shutdownRequest(desktopWithoutCredential.port, null)).status).toBe(404);
		expect(await shutdownViaProductionClient(desktopWithoutCredential.port, desktopWithoutCredential.child))
			.toEqual({ ok: false, reason: "shutdown_404", status: 404 });
		expect(desktopWithoutCredential.child.exitCode).toBeNull();
	});

	it("a synthetic course saved before the graceful request is on disk after exit (pending writes drained)", async () => {
		const { child, port, home } = await startServer({ withConfig: true });
		const created = await fetch(`http://127.0.0.1:${port}/api/courses`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ title: "合成课程 R2" }),
		});
		expect(created.status).toBe(201);
		const course = await created.json() as { course_id: string; title: string };
		expect(await shutdownViaProductionClient(port, child)).toEqual({ ok: true, reason: "accepted", status: 202 });
		expect(await waitForExit(child, 10_000)).toBe(0);
		expect(await portIsFree(port)).toBe(true);
		const state = await readFile(join(home, "data", "courses", "state.json"), "utf-8");
		expect(state).toContain(course.course_id);
		expect(state).toContain("合成课程 R2");
	});
});

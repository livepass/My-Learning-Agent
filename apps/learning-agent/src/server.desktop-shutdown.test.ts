import { spawn, type ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * E5.3-A-R1 (P3) — the desktop-only graceful shutdown route.
 *
 * On Windows child.kill() is a hard terminate, so the desktop shell asks the
 * backend to shut down over loopback with this launch's runtime token. The
 * route must not exist without the token (CLI / web deployments), must reject a
 * wrong token without touching the process, and a correct request must make
 * the process exit 0 and release its port.
 */

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const TOKEN = "desktop-shutdown-test-token";
const children: ChildProcess[] = [];
const homes: string[] = [];

async function freePort(): Promise<number> {
	return new Promise((resolvePort, reject) => {
		const probe = createServer();
		probe.once("error", reject);
		probe.listen(0, "127.0.0.1", () => {
			const address = probe.address();
			const port = typeof address === "object" && address ? address.port : 0;
			probe.close(() => resolvePort(port));
		});
	});
}

async function startServer(token: string | null): Promise<{ child: ChildProcess; port: number; home: string }> {
	const home = await mkdtemp(join(tmpdir(), "e53-shutdown-"));
	homes.push(home);
	const port = await freePort();
	const env: Record<string, string | undefined> = { ...process.env, INNO_DESKTOP: "1" };
	if (token) env.INNO_RUNTIME_TOKEN = token;
	else delete env.INNO_RUNTIME_TOKEN;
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

async function waitForExit(child: ChildProcess, timeoutMs: number): Promise<number | null> {
	if (child.exitCode !== null) return child.exitCode;
	return new Promise((resolveExit) => {
		const timer = setTimeout(() => resolveExit(null), timeoutMs);
		child.once("exit", (code) => { clearTimeout(timer); resolveExit(code); });
	});
}

async function portIsFree(port: number): Promise<boolean> {
	return new Promise((resolveFree) => {
		const probe = createServer();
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

describe("POST /api/desktop/shutdown", () => {
	it("requires the launch token, then exits 0 and releases the port", async () => {
		const { child, port } = await startServer(TOKEN);
		const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json() as { pid?: number; runtime_token?: string };
		expect(health.pid).toBe(child.pid);
		expect(health.runtime_token).toBe(TOKEN);

		const missing = await fetch(`http://127.0.0.1:${port}/api/desktop/shutdown`, { method: "POST" });
		expect(missing.status).toBe(404);
		const wrong = await fetch(`http://127.0.0.1:${port}/api/desktop/shutdown`, {
			method: "POST", headers: { "x-inno-runtime-token": "not-the-token" },
		});
		expect(wrong.status).toBe(404);
		expect(child.exitCode).toBeNull();

		const accepted = await fetch(`http://127.0.0.1:${port}/api/desktop/shutdown`, {
			method: "POST", headers: { "x-inno-runtime-token": TOKEN },
		});
		expect(accepted.status).toBe(202);
		expect(await accepted.json()).toEqual({ ok: true, shuttingDown: true });
		expect(await waitForExit(child, 10_000)).toBe(0);
		expect(await portIsFree(port)).toBe(true);
	});

	it("does not exist when the process was not launched by the desktop shell", async () => {
		const { child, port } = await startServer(null);
		const health = await (await fetch(`http://127.0.0.1:${port}/health`)).json() as { runtime_token?: string };
		expect(health.runtime_token).toBeUndefined();
		const response = await fetch(`http://127.0.0.1:${port}/api/desktop/shutdown`, {
			method: "POST", headers: { "x-inno-runtime-token": TOKEN },
		});
		expect(response.status).toBe(404);
		expect(child.exitCode).toBeNull();
	});
});

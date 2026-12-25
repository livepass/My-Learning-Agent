import { spawn, type ChildProcess } from "node:child_process";
import { createServer as createNetServer } from "node:net";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
// Production modules: the desktop workspace selector and the shutdown client main.js uses.
import { defaultWorkspaceIo, selectDesktopWorkspace } from "../../../electron/workspace-path.js";
import { requestDesktopShutdown } from "../../../electron/shutdown-client.js";

/**
 * E5.3-A-R2.2 (P0-01 / P0-02 / P0-03) — real backend routes and real stores
 * against synthetic isolated directories.
 *
 * Covers the reported failure chain: default Documents workspace fails with
 * EPERM → the production selector falls back to <userData>/workspace → the
 * backend bootstraps → settings/courses/profile/recommendations answer 200 →
 * course create/read/update → graceful shutdown → restart keeps the data.
 * Also covers workspace-only failure isolation, core storage failure (not a
 * fake empty success), corrupt registry/course data not being masked, and
 * bootstrap log/retry throttling.
 *
 * Every server is a synthetic child on a random loopback port with a minimal
 * whitelist environment and a temporary home. No real user data, no real
 * model call, no existing desktop service.
 */

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 });

const IDENTITY_TOKEN = "r22-identity-token";
const SHUTDOWN_TOKEN = "r22-shutdown-token";

const children: ChildProcess[] = [];
const homes: string[] = [];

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

function minimalEnv(home: string, extra: Record<string, string>): Record<string, string> {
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

async function makeHome(prefix: string): Promise<string> {
	const home = await mkdtemp(join(tmpdir(), prefix));
	homes.push(home);
	for (const dir of ["temp", "home", "appdata", "localappdata", "config", "data", "skills"]) {
		await mkdir(join(home, dir), { recursive: true });
	}
	// Synthetic local placeholder config: empty key, no upstream endpoint, never called.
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
	return home;
}

interface ServerHandle {
	child: ChildProcess;
	port: number;
	home: string;
}

async function startServer(options: {
	home: string;
	workspaceDir: string;
	workspaceSource: string;
	workspaceUnavailable?: boolean;
}): Promise<ServerHandle> {
	const port = await freePort();
	const env = minimalEnv(options.home, {
		INNO_DESKTOP: "1",
		INNO_RUNTIME_TOKEN: IDENTITY_TOKEN,
		INNO_SHUTDOWN_TOKEN: SHUTDOWN_TOKEN,
		INNO_WORKSPACE_DIR: options.workspaceDir,
		INNO_WORKSPACE_SOURCE: options.workspaceSource,
		INNO_WORKSPACE_UNAVAILABLE: options.workspaceUnavailable ? "1" : "0",
	});
	const child = spawn(process.execPath, ["--import", "tsx", resolve("apps/learning-agent/src/server.ts"),
		"--home", options.home, "--config-dir", join(options.home, "config"), "--data-dir", join(options.home, "data"),
		"--workspace", options.workspaceDir, "--skills-dir", join(options.home, "skills"), "--port", String(port)],
	{ cwd: process.cwd(), stdio: "ignore", env });
	children.push(child);
	const deadline = Date.now() + 80_000;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error("server exited before readiness");
		try {
			const health = await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2_000) });
			if (health.ok) return { child, port, home: options.home };
		} catch { /* lazy bootstrap */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("server readiness timeout");
}

async function stopServerGracefully(handle: ServerHandle): Promise<void> {
	const result = await requestDesktopShutdown({
		port: handle.port,
		expectedPid: handle.child.pid ?? 0,
		expectedIdentityToken: IDENTITY_TOKEN,
		shutdownToken: SHUTDOWN_TOKEN,
		isStillCurrent: () => handle.child.exitCode === null,
		timeoutMs: 2_000,
	});
	expect(result).toEqual({ ok: true, reason: "accepted", status: 202 });
	expect(await waitForExit(handle.child, 10_000)).toBe(0);
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<number | null> {
	if (child.exitCode !== null) return Promise.resolve(child.exitCode);
	return new Promise((resolveExit) => {
		const timer = setTimeout(() => resolveExit(null), timeoutMs);
		child.once("exit", (code) => { clearTimeout(timer); resolveExit(code); });
	});
}

async function readServerLog(home: string): Promise<string> {
	const { readdir } = await import("node:fs/promises");
	const logDir = join(home, "data", "log");
	const files = await readdir(logDir).catch(() => [] as string[]);
	let all = "";
	for (const file of files) all += await readFile(join(logDir, file), "utf-8");
	return all;
}

const json = (body: unknown, method = "GET") => ({
	method,
	headers: { "Content-Type": "application/json" },
	...(method === "GET" ? {} : { body: JSON.stringify(body) }),
});

afterEach(async () => {
	for (const child of children.splice(0)) {
		if (child.exitCode === null) {
			child.kill();
			await waitForExit(child, 5_000);
		}
	}
	for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true });
});

describe("default workspace EPERM → fallback → backend recovery (C group)", () => {
	it.each(["legacy", "missing", "file"])("protects %s historical workspace on fallback without breaking courses", async (scenario) => {
		const home = await makeHome("e53-r23-upgrade-");
		const oldRoot = join(home, "documents", "My Learning Agent");
		const fallback = join(home, "workspace");
		const registry = join(home, "data", "workspaces", "registry.json");
		const bindings = join(home, "data", "sessions", "workspaces.json");
		for (const dir of ["workspaces", "sessions"]) await mkdir(join(home, "data", dir));
		await mkdir(join(home, "documents"));
		await mkdir(join(fallback, ".tmp"), { recursive: true });
		if (scenario === "file") await writeFile(oldRoot, "blocked");
		if (scenario === "legacy") {
			await mkdir(join(oldRoot, ".tmp"), { recursive: true });
			await writeFile(join(oldRoot, ".tmp", "marker"), "historical");
		}
		const original = JSON.stringify({
			...(scenario === "legacy" ? {} : { workspaceRoot: oldRoot }),
			workspaces: [{ id: "tmp", name: "tmp", relPath: ".tmp", isTemp: true, createdAt: "a", updatedAt: "b" }],
		});
		const map = JSON.stringify({ "legacy.jsonl": "tmp" });
		await writeFile(registry, original);
		await writeFile(bindings, map);
		const server = await startServer({ home, workspaceDir: fallback, workspaceSource: "user_data_fallback" });
		const get = (path: string) => fetch(`http://127.0.0.1:${server.port}/api/${path}`);
		const responses = await Promise.all(["courses", "settings", "learner/profile", "learner/recommendations?limit=3"].map(get));
		expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200]);
		expect(await (await get("workspace/status")).json()).toMatchObject({
			available: false, fallbackActive: false,
			reason: scenario === "legacy" ? "legacy_root_unknown" : "workspace_root_changed",
		});
		expect((await get("commands")).status).toBe(503);
		await stopServerGracefully(server);
		expect(await readFile(registry, "utf8")).toBe(original);
		expect(await readFile(bindings, "utf8")).toBe(map);
		if (scenario === "legacy") expect(await readFile(join(oldRoot, ".tmp", "marker"), "utf8")).toBe("historical");
	});

	it("EPERM on the Documents workspace falls back, all core APIs answer 200, courses persist across restart", async () => {
		const home = await makeHome("e53-r22-fallback-");
		const documents = join(home, "documents");
		await mkdir(documents, { recursive: true });
		// Production selector with an injected EPERM when creating the Documents workspace.
		const io = {
			...defaultWorkspaceIo,
			mkdirSync: vi.fn((path: string, options?: unknown) => {
				if (String(path).includes(resolve(documents))) {
					throw Object.assign(new Error("injected EPERM"), { code: "EPERM" });
				}
				return defaultWorkspaceIo.mkdirSync(path, options as never);
			}),
		};
		const selection = selectDesktopWorkspace({
			userDataDir: home,
			documentsDir: documents,
			forbiddenRoots: [],
			io,
		});
		expect(selection.source).toBe("user_data_fallback");
		expect(selection.documentsErrorCode).toBe("EPERM");
		expect(selection.workspaceDir).toBe(join(home, "workspace"));

		let server = await startServer({
			home,
			workspaceDir: selection.workspaceDir!,
			workspaceSource: selection.source,
		});
		const base = () => `http://127.0.0.1:${server.port}`;

		// Core endpoints must all be 200 (not 500) with valid shapes.
		const settings = await fetch(`${base()}/api/settings`);
		expect(settings.status).toBe(200);
		const settingsBody = await settings.json() as Record<string, unknown>;
		expect(typeof settingsBody.defaultProvider).toBe("string");
		expect(typeof settingsBody.defaultModel).toBe("string");
		expect(typeof settingsBody.providers).toBe("object");

		const emptyCourses = await fetch(`${base()}/api/courses`);
		expect(emptyCourses.status).toBe(200);
		expect(await emptyCourses.json()).toEqual({ courses: [] });

		const profile = await fetch(`${base()}/api/learner/profile`);
		expect(profile.status).toBe(200);
		const profileBody = await profile.json() as Record<string, unknown>;
		expect(profileBody).toBeTruthy();
		expect(typeof profileBody).toBe("object");

		const recommendations = await fetch(`${base()}/api/learner/recommendations?limit=3`);
		expect(recommendations.status).toBe(200);
		const recBody = await recommendations.json() as Record<string, unknown>;
		expect(typeof recBody.status).toBe("string");

		const workspaceStatus = await fetch(`${base()}/api/workspace/status`);
		expect(workspaceStatus.status).toBe(200);
		expect(await workspaceStatus.json()).toMatchObject({ available: true, source: "user_data_fallback", fallbackActive: true });

		// Create → read → update → read.
		const created = await fetch(`${base()}/api/courses`, json({ title: "合成课程 Alpha2" }, "POST"));
		expect(created.status).toBe(201);
		const course = await created.json() as { course_id: string; title: string };
		expect(course.title).toBe("合成课程 Alpha2");
		const listed = await (await fetch(`${base()}/api/courses`)).json() as { courses: Array<{ course_id: string; title: string }> };
		expect(listed.courses.map((item) => item.course_id)).toContain(course.course_id);
		const patched = await fetch(`${base()}/api/courses/${encodeURIComponent(course.course_id)}`, json({ title: "合成课程 已更新" }, "PATCH"));
		expect(patched.status).toBe(200);
		const afterUpdate = await (await fetch(`${base()}/api/courses`)).json() as { courses: Array<{ course_id: string; title: string }> };
		expect(afterUpdate.courses.find((item) => item.course_id === course.course_id)?.title).toBe("合成课程 已更新");

		// Concurrent first-load style requests and repeated refreshes: no 500s.
		const concurrent = await Promise.all(Array.from({ length: 12 }, (_, index) => {
			const paths = ["/api/settings", "/api/courses", "/api/learner/profile", "/api/learner/recommendations?limit=3"];
			return fetch(`${base()}${paths[index % paths.length]}`);
		}));
		expect(concurrent.map((response) => response.status)).toEqual(Array(12).fill(200));
		for (let i = 0; i < 3; i += 1) {
			expect((await fetch(`${base()}/api/courses`)).status).toBe(200);
		}

		await stopServerGracefully(server);
		const firstLog = await readServerLog(home);
		expect(firstLog.match(/application bootstrap complete/g) ?? []).toHaveLength(1);
		expect(firstLog.match(/"msg":"workspace ready"/g) ?? []).toHaveLength(1);
		expect(firstLog.match(/"msg":"workspace_initialization_failed"/g)).toBeNull();

		// Restart with the same isolated data/workspace: the course is still there.
		server = await startServer({ home, workspaceDir: selection.workspaceDir!, workspaceSource: selection.source });
		const persisted = await (await fetch(`http://127.0.0.1:${server.port}/api/courses`)).json() as { courses: Array<{ course_id: string; title: string }> };
		expect(persisted.courses.find((item) => item.course_id === course.course_id)?.title).toBe("合成课程 已更新");
		expect((await fetch(`http://127.0.0.1:${server.port}/api/learner/profile`)).status).toBe(200);
		await stopServerGracefully(server);
	});

	it("workspace unavailable keeps core APIs 200 and reports workspace_unavailable for agent routes", async () => {
		const home = await makeHome("e53-r22-ws-unavailable-");
		// A regular file where the workspace directory should be → initialization fails.
		const blockedWorkspace = join(home, "blocked-workspace");
		await writeFile(blockedWorkspace, "not a directory");
		const server = await startServer({ home, workspaceDir: blockedWorkspace, workspaceSource: "documents" });
		const base = () => `http://127.0.0.1:${server.port}`;

		expect((await fetch(`${base()}/api/settings`)).status).toBe(200);
		expect((await fetch(`${base()}/api/courses`)).status).toBe(200);
		expect((await fetch(`${base()}/api/learner/profile`)).status).toBe(200);
		expect((await fetch(`${base()}/api/learner/recommendations?limit=3`)).status).toBe(200);
		expect((await fetch(`${base()}/api/courses`, json({ title: "工作区不可用时的课程" }, "POST"))).status).toBe(201);

		const status = await (await fetch(`${base()}/api/workspace/status`)).json();
		expect(status).toMatchObject({ available: false, reason: "initialization_failed" });

		// Agent/workspace dependent route reports a clear unavailable state, not a fake success.
		const commands = await fetch(`${base()}/api/commands`);
		expect(commands.status).toBe(503);
		expect(await commands.json()).toEqual({ error: "workspace_unavailable" });

		await stopServerGracefully(server);
		const log = await readServerLog(home);
		expect(log).toContain("workspace_initialization_failed");
		expect(log).toContain("\"stage\":\"workspace_init\"");
	});

	it("desktop-reported unavailable workspace (INNO_WORKSPACE_UNAVAILABLE=1) keeps core APIs available", async () => {
		const home = await makeHome("e53-r22-ws-flag-");
		const server = await startServer({
			home,
			workspaceDir: join(home, "workspace"),
			workspaceSource: "unavailable",
			workspaceUnavailable: true,
		});
		const base = () => `http://127.0.0.1:${server.port}`;
		expect((await fetch(`${base()}/api/settings`)).status).toBe(200);
		expect((await fetch(`${base()}/api/courses`)).status).toBe(200);
		const status = await (await fetch(`${base()}/api/workspace/status`)).json();
		expect(status).toMatchObject({ available: false, reason: "workspace_unavailable" });
		expect((await fetch(`${base()}/api/commands`)).status).toBe(503);
		await stopServerGracefully(server);
	});
});

describe("core storage failure and corruption are not masked (C13/C14)", () => {
	it("core storage failure returns a structured 500, logs once per cooldown, and recovers when fixed", async () => {
		const home = await makeHome("e53-r22-core-fail-");
		const workspace = join(home, "workspace");
		await mkdir(workspace, { recursive: true });
		// A regular file where the learner data directory should be → core ensureDir fails.
		await writeFile(join(home, "data", "learner"), "file blocking learner dir");
		const server = await startServer({ home, workspaceDir: workspace, workspaceSource: "documents" });
		const base = () => `http://127.0.0.1:${server.port}`;

		const settings = await fetch(`${base()}/api/settings`);
		expect(settings.status).toBe(500);
		expect(await settings.json()).toEqual({ error: "storage_unavailable" });
		const courses = await fetch(`${base()}/api/courses`);
		expect(courses.status).toBe(500);
		expect(await courses.json()).toEqual({ error: "storage_unavailable" });
		expect((await fetch(`${base()}/health`)).status).toBe(200);

		// Repeated immediate requests hit the cached failure without re-running/logging.
		for (let i = 0; i < 5; i += 1) {
			expect((await fetch(`${base()}/api/courses`)).status).toBe(500);
		}

		// Fix the underlying problem; after the cooldown the next request retries and recovers.
		await rm(join(home, "data", "learner"), { force: true });
		await new Promise((yes) => setTimeout(yes, 1_150));
		const recovered = await fetch(`${base()}/api/courses`);
		expect(recovered.status).toBe(200);
		expect(await recovered.json()).toEqual({ courses: [] });
		expect((await fetch(`${base()}/api/settings`)).status).toBe(200);

		await stopServerGracefully(server);
		const log = await readServerLog(home);
		expect(log.match(/application bootstrap failed/g) ?? []).toHaveLength(1);
	});

	it("a corrupt workspace registry is reported as unavailable and left untouched", async () => {
		const home = await makeHome("e53-r22-registry-corrupt-");
		const workspace = join(home, "workspace");
		await mkdir(workspace, { recursive: true });
		await mkdir(join(home, "data", "workspaces"), { recursive: true });
		await writeFile(join(home, "data", "workspaces", "registry.json"), "{ not valid json");
		const server = await startServer({ home, workspaceDir: workspace, workspaceSource: "documents" });
		const base = () => `http://127.0.0.1:${server.port}`;

		expect((await fetch(`${base()}/api/settings`)).status).toBe(200);
		expect((await fetch(`${base()}/api/courses`)).status).toBe(200);
		const status = await (await fetch(`${base()}/api/workspace/status`)).json();
		expect(status).toMatchObject({ available: false, reason: "initialization_failed" });
		expect(await readFile(join(home, "data", "workspaces", "registry.json"), "utf-8")).toBe("{ not valid json");
		await stopServerGracefully(server);
		const log = await readServerLog(home);
		expect(log).toContain("WORKSPACE_REGISTRY_CORRUPT");
	});

	it("corrupt course state is not turned into a fake empty list", async () => {
		const home = await makeHome("e53-r22-course-corrupt-");
		const workspace = join(home, "workspace");
		await mkdir(workspace, { recursive: true });
		await mkdir(join(home, "data", "courses"), { recursive: true });
		await writeFile(join(home, "data", "courses", "state.json"), "{ corrupt course state");
		const server = await startServer({ home, workspaceDir: workspace, workspaceSource: "documents" });
		const base = () => `http://127.0.0.1:${server.port}`;

		const courses = await fetch(`${base()}/api/courses`);
		expect(courses.status).not.toBe(200);
		const body = await courses.json() as { error?: string };
		expect(body.error).toBe("course_corrupt");
		expect(await readFile(join(home, "data", "courses", "state.json"), "utf-8")).toBe("{ corrupt course state");
		await stopServerGracefully(server);
	});
});

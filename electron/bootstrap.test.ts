import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createBackendFetch,
	doubles,
	exitChild,
	fireAppEvent,
	flushAsync,
	jsonResponse,
	resetDoubles,
} from "./desktop-test-doubles.js";

/**
 * E5.3-A-R1 (P2 / P3) — bootstrap → startServer → waitForReady → openMainWindow
 * and the shutdown path, driven through mocked Electron, a synthetic child
 * process, a fake net listener and a fake fetch backend.
 *
 * Nothing here starts a real process, opens a real socket or touches the real
 * profile; userData/Documents point at per-test temp directories.
 */

vi.mock("./open-with.js", async () => {
	const { doubles: d } = await import("./desktop-test-doubles.js");
	return {
		listFileApplications: (...args: any[]) => d.listApps(...args),
		openFileInApplication: (...args: any[]) => d.openWith(...args),
	};
});
vi.mock("node:child_process", async () => {
	const { spawnFakeChild } = await import("./desktop-test-doubles.js");
	return {
		spawn: (command: string, args: string[], options: any) => spawnFakeChild(command, args, options),
		execFile: (_cmd: string, _args: string[], _opts: any, cb?: any) => {
			const done = typeof _opts === "function" ? _opts : cb;
			if (typeof done === "function") done(null, "", "");
		},
	};
});
vi.mock("node:net", async () => {
	const { createFakeNetServer } = await import("./desktop-test-doubles.js");
	return { createServer: () => createFakeNetServer() };
});
vi.mock("electron", async () => (await import("./desktop-test-doubles.js")).electronModule());
// The production shutdown client (node:http) is mocked here so the unit tests
// never open a real socket; its real protocol is covered by
// electron/shutdown-client.test.ts and apps/learning-agent/src/server.desktop-shutdown.test.ts.
// main.js imports this exact module.
vi.mock("./shutdown-client.js", async () => {
	const d = await import("./desktop-test-doubles.js");
	const requestDesktopShutdown = async (options: any) => {
		d.doubles.shutdownClientCalls.push(options);
		if (typeof d.doubles.shutdownClientImpl === "function") return d.doubles.shutdownClientImpl(options);
		if (typeof options?.isStillCurrent === "function" && !options.isStillCurrent()) return { ok: false, reason: "stale_target" };
		if (d.doubles.fetchHandler) {
			const custom = await d.doubles.fetchHandler(new URL(`http://127.0.0.1:${options.port}/health`), undefined);
			if (custom !== undefined) {
				if (custom.status !== 200) return { ok: false, reason: `health_${custom.status}`, status: custom.status };
				let payload: any = null;
				try { payload = await custom.json(); } catch { payload = null; }
				if (!payload || typeof payload !== "object" || Array.isArray(payload)) return { ok: false, reason: "health_malformed", status: 200 };
				if (payload.pid !== options.expectedPid || payload.runtime_token !== options.expectedIdentityToken) {
					return { ok: false, reason: "identity_mismatch", status: 200 };
				}
			}
		}
		if (typeof options?.isStillCurrent === "function" && !options.isStillCurrent()) return { ok: false, reason: "stale_target" };
		const current = d.doubles.children.at(-1);
		if (!current?.shutdownToken || options.shutdownToken !== current.shutdownToken) return { ok: false, reason: "shutdown_404", status: 404 };
		d.doubles.shutdownClientAccepted += 1;
		if (current.autoExitOnShutdown) {
			queueMicrotask(() => {
				if (current.exitCode === null && current.signalCode === null) d.exitChild(current, current.shutdownExitCode, null);
			});
		}
		return { ok: true, reason: "accepted", status: 202 };
	};
	return { requestDesktopShutdown };
});

let tempBase = "";

beforeEach(() => {
	vi.resetModules();
	resetDoubles();
	tempBase = mkdtempSync(join(tmpdir(), "e53-boot-"));
	doubles.userDataDir = join(tempBase, "user-data");
	doubles.documentsDir = join(tempBase, "documents");
	mkdirSync(doubles.userDataDir, { recursive: true });
	mkdirSync(doubles.documentsDir, { recursive: true });
});

afterEach(() => {
	vi.doUnmock("./readiness.js");
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.useRealTimers();
	if (tempBase) {
		rmSync(tempBase, { recursive: true, force: true });
		tempBase = "";
	}
});

async function settle(turns = 30) {
	for (let i = 0; i < turns; i += 1) {
		await Promise.resolve();
		if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(0);
	}
}

async function bootMain() {
	const fetchMock = createBackendFetch();
	vi.stubGlobal("fetch", fetchMock);
	await import("./main.js");
	if (vi.isFakeTimers()) await settle();
	else await flushAsync();
	return fetchMock;
}

function deferred<T = any>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((r) => { resolve = r; });
	return { promise, resolve };
}

const mainWindows = () => doubles.windows;

describe("知屿 desktop profile identity", () => {
	it("retains the Beta.1 profile and its default browser session across a display rename", async () => {
		doubles.appPaths.set("appData", tempBase);
		doubles.appPaths.set("userData", join(tempBase, "知屿"));
		doubles.appPaths.set("sessionData", join(tempBase, "知屿"));
		await bootMain();
		expect(doubles.setPaths.get("userData")).toBe(join(tempBase, "LearnSpace"));
		expect(doubles.setPaths.get("sessionData")).toBe(join(tempBase, "LearnSpace"));
	});

	it("keeps explicitly configured paths", async () => {
		await bootMain();
		expect(doubles.setPaths.has("userData")).toBe(false);
		expect(doubles.setPaths.has("sessionData")).toBe(false);
	});
});

describe("bootstrap readiness gate (P2)", () => {
	it("normal startup: probes ownership, then opens the main window on the child's port", async () => {
		const fetchMock = await bootMain();
		expect(doubles.children).toHaveLength(1);
		const child = doubles.children[0];
		expect(child.spawnArgs.args).toEqual(expect.arrayContaining(["--server", "--port", "3000"]));
		expect(child.spawnArgs.options.env).toMatchObject({
			INNO_DESKTOP: "1",
			INNO_PORT: "3000",
			ELECTRON_RUN_AS_NODE: "1",
		});
		expect(child.spawnArgs.options.env.INNO_RUNTIME_TOKEN).toBe(child.identityToken);
		expect(child.spawnArgs.options.env.INNO_SHUTDOWN_TOKEN).toBe(child.shutdownToken);
		expect(child.shutdownToken).toBeTruthy();
		expect(child.shutdownToken).not.toBe(child.identityToken);
		// Credentials live only in the child's private environment — never in main's env.
		expect(process.env.INNO_RUNTIME_TOKEN ?? "").toBe("");
		expect(process.env.INNO_SHUTDOWN_TOKEN ?? "").toBe("");
		expect(mainWindows()).toHaveLength(1);
		expect(mainWindows()[0].loadURL).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:3000");
		const paths = fetchMock.mock.calls.map((call) => new URL(String(call[0])).pathname);
		expect(paths.slice(0, 3)).toEqual(["/health", "/api/settings", "/api/courses"]);
	});

	it("does not open the main window from tray, second-instance or activate before readiness", async () => {
		const health = deferred();
		let healthCalls = 0;
		doubles.fetchHandler = (url) => {
			if (url.pathname === "/health" && healthCalls++ === 0) return health.promise;
			return undefined;
		};
		await bootMain();
		expect(mainWindows()).toHaveLength(0);
		// Loading window only.
		expect(doubles.allWindows).toHaveLength(1);
		expect(doubles.allWindows[0].isLoadingWindow).toBe(true);

		// Tray click, tray menu item, second-instance and activate all hit the gate.
		doubles.tray.emit("click");
		const template = doubles.tray.setContextMenu.mock.calls[0][0].template;
		template[0].click();
		fireAppEvent("second-instance");
		fireAppEvent("activate");
		await flushAsync();
		expect(mainWindows()).toHaveLength(0);
		for (const window of doubles.allWindows) expect(window.loadURL).not.toHaveBeenCalled();

		// Once the probe answers, the same gate opens exactly one main window.
		health.resolve(undefined);
		await flushAsync();
		expect(mainWindows()).toHaveLength(1);
		expect(mainWindows()[0].loadURL).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:3000");
	});

	it("falls back to a free port when 3000 is busy and probes that port", async () => {
		doubles.busyPorts.add(3000);
		const fetchMock = await bootMain();
		const child = doubles.children[0];
		expect(child.spawnArgs.options.env.INNO_PORT).toBe("41000");
		expect(child.spawnArgs.args).toEqual(expect.arrayContaining(["--port", "41000"]));
		for (const call of fetchMock.mock.calls) {
			const url = new URL(String(call[0]));
			if (url.pathname.startsWith("/api") || url.pathname === "/health") expect(url.port).toBe("41000");
		}
		expect(mainWindows()).toHaveLength(1);
		expect(mainWindows()[0].loadURL).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:41000");
	});

	it("reports failure and opens no window when the child exits during the probe", async () => {
		const health = deferred();
		let healthCalls = 0;
		doubles.fetchHandler = (url) => {
			if (url.pathname === "/health" && healthCalls++ === 0) return health.promise;
			return undefined;
		};
		await bootMain();
		exitChild(doubles.children[0], 1, null);
		health.resolve(undefined);
		await flushAsync();
		expect(mainWindows()).toHaveLength(0);
		expect(doubles.dialogCalls.length).toBeGreaterThanOrEqual(1);
		expect(String(doubles.dialogCalls[0][0]?.title ?? "")).toContain("启动失败");
	});

	it("ignores a delayed probe answer once the generation was invalidated by quitting", async () => {
		const health = deferred();
		let healthCalls = 0;
		doubles.fetchHandler = (url) => {
			if (url.pathname === "/health" && healthCalls++ === 0) return health.promise;
			return undefined;
		};
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		await bootMain();
		const beforeQuit = { preventDefault: vi.fn() };
		fireAppEvent("before-quit", beforeQuit);
		await flushAsync();
		// The delayed answer of the first probe arrives after the quit invalidated it.
		health.resolve(undefined);
		await flushAsync();
		expect(mainWindows()).toHaveLength(0);
		expect(log.mock.calls.some((args) => String(args[0]).includes("[server] ready"))).toBe(false);
		expect(log.mock.calls.some((args) => String(args[0]).includes("outcome=clean"))).toBe(true);
	});

	it("restarts on a new port after an unexpected exit, keeping the window closed until ready", async () => {
		const fetchMock = await bootMain();
		expect(mainWindows()).toHaveLength(1);
		const firstWindow = mainWindows()[0];
		const firstChild = doubles.children[0];
		const secondProbe = deferred();
		let secondProbeHeld = false;
		doubles.fetchHandler = (url) => {
			const current = doubles.children.at(-1);
			if (url.pathname === "/health" && current !== firstChild && !secondProbeHeld) {
				secondProbeHeld = true;
				return secondProbe.promise;
			}
			return undefined;
		};
		// Port 3000 stays bound (another process grabbed it as the first backend
		// died), so the restarted backend must land on a different port.
		firstChild.releasePortOnExit = false;
		doubles.busyPorts.add(3000);
		doubles.dialogResponses.push({ response: 0 }); // 重试
		exitChild(firstChild, 1, null);
		await flushAsync();
		expect(firstWindow.destroy).toHaveBeenCalled();
		expect(doubles.children).toHaveLength(2);
		// While the second generation is still probing, no main window may exist.
		const secondChild = doubles.children[1];
		expect(secondChild.spawnArgs.options.env.INNO_PORT).toBe("41000");
		fireAppEvent("second-instance");
		fireAppEvent("activate");
		await flushAsync();
		expect(mainWindows()).toHaveLength(1);
		// Now let the second probe answer: a fresh window opens on the new port.
		secondProbe.resolve(undefined);
		await flushAsync();
		expect(mainWindows()).toHaveLength(2);
		expect(mainWindows()[1].loadURL).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:41000");
		expect(fetchMock.mock.calls.some((call) => String(call[0]).startsWith("http://127.0.0.1:41000/health"))).toBe(true);
	});

	it("refuses a listener whose pid is not the spawned child and never loads localhost", async () => {
		doubles.fetchHandler = (url) => {
			if (url.pathname === "/health") return jsonResponse(200, { status: "ok", pid: 999999, runtime_token: doubles.token });
			return undefined;
		};
		await bootMain();
		expect(mainWindows()).toHaveLength(0);
		const failure = doubles.dialogCalls.find((call) => String(call[0]?.title ?? "").includes("启动失败"));
		expect(failure).toBeTruthy();
		expect(String(failure[0].detail)).toContain("端口");
		// Our own child was stopped; nothing listens on the port afterwards.
		expect(doubles.children[0].kill).toHaveBeenCalled();
	});

	it("surfaces a throwing probe immediately instead of retrying for 60 seconds", async () => {
		vi.doMock("./readiness.js", async (importOriginal) => {
			const actual = await importOriginal<any>();
			return {
				...actual,
				probeOwnedBackend: vi.fn(async () => { throw new Error("boom"); }),
			};
		});
		const errors = vi.spyOn(console, "error").mockImplementation(() => {});
		const startedAt = Date.now();
		await bootMain();
		expect(Date.now() - startedAt).toBeLessThan(2000);
		expect(mainWindows()).toHaveLength(0);
		expect(doubles.dialogCalls.some((call) => String(call[0]?.title ?? "").includes("启动失败"))).toBe(true);
		expect(errors.mock.calls.some((args) => String(args[0]).includes("readiness probe failed"))).toBe(true);
	});
});

describe("graceful shutdown outcomes (P3)", () => {
	it("records a clean exit only after the graceful request, exit code 0 and port release", async () => {
		await bootMain();
		const child = doubles.children[0];
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		const beforeQuit = { preventDefault: vi.fn() };
		fireAppEvent("before-quit", beforeQuit);
		await flushAsync();
		expect(beforeQuit.preventDefault).toHaveBeenCalled();
		// main.js called the production shutdown client with the private credential
		// and the current child's identity/port, plus a still-current check.
		expect(doubles.shutdownClientCalls).toHaveLength(1);
		const call = doubles.shutdownClientCalls[0];
		expect(call).toMatchObject({
			port: 3000,
			expectedPid: child.pid,
			expectedIdentityToken: child.identityToken,
			shutdownToken: child.shutdownToken,
		});
		expect(typeof call.isStillCurrent).toBe("function");
		expect(call.isStillCurrent()).toBe(false); // the child has exited by now
		expect(doubles.shutdownClientAccepted).toBe(1);
		expect(child.kill).not.toHaveBeenCalled();
		expect(doubles.quit).toHaveBeenCalled();
		expect(log.mock.calls.some((args) => String(args[0]).includes("outcome=clean") && String(args[0]).includes("(clean)"))).toBe(true);
	});

	it("reports a non-zero exit after the graceful request as abnormal, not clean", async () => {
		await bootMain();
		const child = doubles.children[0];
		child.shutdownExitCode = 3;
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		await flushAsync();
		expect(doubles.shutdownClientAccepted).toBe(1);
		expect(log.mock.calls.some((args) => String(args[0]).includes("outcome=exited-abnormal"))).toBe(true);
		expect(log.mock.calls.some((args) => String(args[0]).includes("(clean)"))).toBe(false);
	});

	it("escalates to a forced kill after the grace bound and still waits for the real exit", async () => {
		vi.useFakeTimers();
		await bootMain();
		const child = doubles.children[0];
		child.autoExitOnShutdown = false;
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		await settle();
		expect(doubles.shutdownClientAccepted).toBe(1);
		expect(child.kill).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(4000);
		await settle();
		expect(child.kill).toHaveBeenCalledWith("SIGKILL");
		expect(log.mock.calls.some((args) => String(args[0]).includes("outcome=force-killed"))).toBe(true);
		expect(log.mock.calls.some((args) => String(args[0]).includes("outcome=clean"))).toBe(false);
	});

	it("reports kill-failed when a forced kill does not end the child, then the watchdog exits 1", async () => {
		vi.useFakeTimers();
		await bootMain();
		const child = doubles.children[0];
		child.autoExitOnShutdown = false;
		child.dieOnKill = false;
		const errors = vi.spyOn(console, "error").mockImplementation(() => {});
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		await settle();
		await vi.advanceTimersByTimeAsync(4000 + 2000);
		await settle();
		expect(log.mock.calls.some((args) => String(args[0]).includes("outcome=kill-failed"))).toBe(true);
		expect(doubles.quit).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(8000);
		expect(doubles.exit).toHaveBeenCalledWith(1);
		expect(errors.mock.calls.some((args) => String(args[0]).includes("WATCHDOG forced exit"))).toBe(true);
	});

	it("treats a port that stays bound after a zero exit as not clean", async () => {
		vi.useFakeTimers();
		await bootMain();
		const child = doubles.children[0];
		child.releasePortOnExit = false;
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		await settle();
		await vi.advanceTimersByTimeAsync(2000);
		await settle();
		expect(log.mock.calls.some((args) => String(args[0]).includes("outcome=port-still-listening"))).toBe(true);
		expect(log.mock.calls.some((args) => String(args[0]).includes("STILL LISTENING"))).toBe(true);
	});

	it("does not accept a shutdown response from a listener that cannot prove ownership", async () => {
		await bootMain();
		const child = doubles.children[0];
		doubles.fetchHandler = (url) => {
			if (url.pathname === "/health") return jsonResponse(200, { status: "ok", pid: 999999, runtime_token: doubles.token });
			return undefined;
		};
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		await flushAsync();
		expect(doubles.shutdownClientCalls).toHaveLength(1);
		expect(doubles.shutdownClientAccepted).toBe(0);
		expect(child.kill).toHaveBeenCalled();
		expect(log.mock.calls.some((args) => String(args[0]).includes("outcome=ownership-unknown") && String(args[0]).includes("(NOT clean)"))).toBe(true);
	});

	it("a shutdown request the child does not accept is not clean and falls back to escalation", async () => {
		await bootMain();
		const child = doubles.children[0];
		doubles.shutdownClientImpl = () => ({ ok: false, reason: "shutdown_404", status: 404 });
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		await flushAsync();
		expect(child.kill).toHaveBeenCalled();
		expect(log.mock.calls.some((args) => String(args[0]).includes("outcome=shutdown-not-accepted") && String(args[0]).includes("(NOT clean)"))).toBe(true);
		expect(log.mock.calls.some((args) => String(args[0]).includes("(clean)"))).toBe(false);
	});

	it("shares one stop attempt across repeated before-quit events", async () => {
		await bootMain();
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		await flushAsync();
		expect(doubles.shutdownClientCalls).toHaveLength(1);
		expect(doubles.shutdownClientAccepted).toBe(1);
		expect(log.mock.calls.filter((args) => String(args[0]).startsWith("[lifecycle] shutdown outcome=clean"))).toHaveLength(1);
	});
});

describe("shutdown truthfulness (P0-02)", () => {
	it.each([
		[70, "shutdown-timeout"],
		[71, "connections-force-closed"],
		[72, "close-failed"],
		[73, "drain-failed"],
		[74, "cleanup-failed"],
		[75, "duplicate-signal"],
	])("a backend exit code %i (%s) is never clean, even with the port released", async (exitCode, outcome) => {
		await bootMain();
		const child = doubles.children[0];
		child.shutdownExitCode = exitCode;
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		await flushAsync();
		expect(child.releasePortOnExit).toBe(true);
		expect(log.mock.calls.some((args) => String(args[0]).includes("outcome=" + outcome) && String(args[0]).includes("(NOT clean)"))).toBe(true);
		expect(log.mock.calls.some((args) => String(args[0]).includes("(clean)"))).toBe(false);
	});

	it("a late exit code 0 after the parent's grace timeout is still force-killed, not clean", async () => {
		vi.useFakeTimers();
		await bootMain();
		const child = doubles.children[0];
		child.autoExitOnShutdown = false;
		child.dieOnKill = false;
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		await settle();
		await vi.advanceTimersByTimeAsync(4000);
		await settle();
		expect(child.kill).toHaveBeenCalledWith("SIGKILL");
		// The child exits "cleanly" only after the parent already gave up.
		exitChild(child, 0, null);
		await settle();
		expect(log.mock.calls.some((args) => String(args[0]).includes("outcome=force-killed") && String(args[0]).includes("(NOT clean)"))).toBe(true);
		expect(log.mock.calls.some((args) => String(args[0]).includes("(clean)"))).toBe(false);
	});

	it("does not treat the identity token from /health as the shutdown credential", async () => {
		await bootMain();
		const child = doubles.children[0];
		// The fake backend only accepts the private shutdown credential; if main
		// sent the identity token instead, the request would be 404 and the child
		// would never exit on its own.
		expect(child.identityToken).not.toBe(child.shutdownToken);
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		await flushAsync();
		const call = doubles.shutdownClientCalls[0];
		expect(call.shutdownToken).toBe(child.shutdownToken);
		expect(call.shutdownToken).not.toBe(child.identityToken);
		expect(call.expectedIdentityToken).toBe(child.identityToken);
		expect(log.mock.calls.some((args) => String(args[0]).includes("outcome=clean") && String(args[0]).includes("(clean)"))).toBe(true);
	});

	it("logs never contain either token", async () => {
		await bootMain();
		const child = doubles.children[0];
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const error = vi.spyOn(console, "error").mockImplementation(() => {});
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		await flushAsync();
		const all = [...log.mock.calls, ...warn.mock.calls, ...error.mock.calls].map((args) => args.map(String).join(" ")).join("\n");
		expect(all).not.toContain(String(child.identityToken));
		expect(all).not.toContain(String(child.shutdownToken));
	});
});

describe("search window readiness and restart safety (P1-01)", () => {
	const openSearch = (main: any) => doubles.handlers.get("inno-open-search-window")!({ sender: main.webContents }, "light");

	it("closes the search window on unexpected exit and refuses to open or restore it while not ready", async () => {
		await bootMain();
		const main = mainWindows()[0];
		expect(openSearch(main)).toBe(true);
		const search = mainWindows()[1];
		expect(search.loadURL).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:3000/?window=search");
		doubles.dialogResponses.push({ response: 1 }); // open logs dir, stay alive
		exitChild(doubles.children[0], 1, null);
		await flushAsync();
		expect(search.isDestroyed()).toBe(true);
		expect(openSearch(main)).toBe(false);
		fireAppEvent("second-instance");
		fireAppEvent("activate");
		await flushAsync();
		expect(mainWindows()).toHaveLength(2);
		for (const window of mainWindows()) expect(window.loadURL.mock.calls.filter((c: any[]) => String(c[0]).includes("window=search"))).toHaveLength(window === search ? 1 : 0);
	});

	it("closes an existing search window on restart and only opens a new one on the new port after ready", async () => {
		await bootMain();
		const firstMain = mainWindows()[0];
		expect(openSearch(firstMain)).toBe(true);
		const firstSearch = mainWindows()[1];
		const firstChild = doubles.children[0];
		const secondProbe = deferred();
		let held = false;
		doubles.fetchHandler = (url) => {
			const current = doubles.children.at(-1);
			if (url.pathname === "/health" && current !== firstChild && !held) {
				held = true;
				return secondProbe.promise;
			}
			return undefined;
		};
		firstChild.releasePortOnExit = false;
		doubles.busyPorts.add(3000);
		doubles.dialogResponses.push({ response: 0 }); // retry
		exitChild(firstChild, 1, null);
		await flushAsync();
		expect(firstSearch.isDestroyed()).toBe(true);
		expect(firstMain.isDestroyed()).toBe(true);
		expect(doubles.children).toHaveLength(2);
		// While the new generation is probing, nothing may be restored or opened.
		expect(openSearch(firstMain)).toBe(false);
		fireAppEvent("second-instance");
		fireAppEvent("activate");
		await flushAsync();
		expect(mainWindows()).toHaveLength(2);
		// New generation ready: a new main window and a new search window on the new port.
		secondProbe.resolve(undefined);
		await flushAsync();
		expect(mainWindows()).toHaveLength(3);
		const secondMain = mainWindows()[2];
		expect(secondMain.loadURL).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:41000");
		expect(openSearch(secondMain)).toBe(true);
		expect(mainWindows()).toHaveLength(4);
		const secondSearch = mainWindows()[3];
		expect(secondSearch.loadURL).toHaveBeenCalledExactlyOnceWith("http://127.0.0.1:41000/?window=search");
		expect(firstSearch.loadURL).toHaveBeenCalledTimes(1);
	});

	it("drops a search result from the old generation and delivers the new generation's result", async () => {
		await bootMain();
		const firstMain = mainWindows()[0];
		expect(openSearch(firstMain)).toBe(true);
		const firstSearch = mainWindows()[1];
		const firstChild = doubles.children[0];
		const secondProbe = deferred();
		let held = false;
		doubles.fetchHandler = (url) => {
			const current = doubles.children.at(-1);
			if (url.pathname === "/health" && current !== firstChild && !held) {
				held = true;
				return secondProbe.promise;
			}
			return undefined;
		};
		doubles.dialogResponses.push({ response: 0 });
		exitChild(firstChild, 1, null);
		await flushAsync();
		secondProbe.resolve(undefined);
		await flushAsync();
		const secondMain = mainWindows()[2];
		const result = { id: "workspace:one", category: "workspace", title: "One", subtitle: "one", snippet: "match", workspaceId: "one" };
		// A result emitted by the old generation's search window is stale.
		doubles.listeners.get("inno-search-open-result")!({ sender: firstSearch.webContents }, result);
		expect(secondMain.webContents.send).not.toHaveBeenCalledWith("inno-search-navigate", result);
		expect(openSearch(secondMain)).toBe(true);
		const secondSearch = mainWindows()[3];
		doubles.listeners.get("inno-search-open-result")!({ sender: secondSearch.webContents }, result);
		expect(secondMain.webContents.send).toHaveBeenCalledExactlyOnceWith("inno-search-navigate", result);
	});

	it("aborts restart without starting a second backend when the old child cannot be confirmed gone", async () => {
		vi.useFakeTimers();
		doubles.spawnImpl = (child) => { child.dieOnKill = false; };
		doubles.fetchHandler = (url) => (
			url.pathname === "/health"
				? jsonResponse(200, { status: "ok", pid: 999999, runtime_token: doubles.token })
				: undefined
		);
		doubles.dialogResponses.push({ response: 0 }); // 重试 after the first failure
		doubles.dialogResponses.push({ response: 2 }); // 退出应用 after the aborted restart
		const errors = vi.spyOn(console, "error").mockImplementation(() => {});
		await bootMain();
		// First stop attempt (foreign listener) escalates to kill, which the fake
		// child ignores: outcome kill-failed after the kill wait.
		await vi.advanceTimersByTimeAsync(2000);
		await settle();
		// Dialog answered "retry" → restartServer → stop again → kill-failed again.
		await vi.advanceTimersByTimeAsync(2000);
		await settle();
		expect(doubles.children).toHaveLength(1);
		expect(mainWindows()).toHaveLength(0);
		expect(errors.mock.calls.some((args) => String(args[0]).includes("restart aborted"))).toBe(true);
		const lastDialog = doubles.dialogCalls.at(-1);
		expect(String(lastDialog?.[0]?.detail ?? "")).toContain("无法停止旧的本地服务进程");
	});
});

describe("workspace selection (R2.2 P0-01)", () => {
	it("does not pin a rejected fallback over a legacy Documents workspace", async () => {
		doubles.documentsDir = "D:\\";
		doubles.fetchHandler = (url) => url.pathname === "/api/workspace/status"
			? jsonResponse(200, { available: false, source: "user_data_fallback", reason: "legacy_root_unknown" })
			: undefined;
		await bootMain();
		const statePath = join(doubles.userDataDir, "ui-state.json");
		expect(existsSync(statePath) ? JSON.parse(readFileSync(statePath, "utf8")).workspace : undefined).toBeUndefined();
		const saved = doubles.userDataDir;
		vi.resetModules();
		resetDoubles();
		doubles.userDataDir = saved;
		doubles.documentsDir = join(tempBase, "restored-documents");
		mkdirSync(doubles.documentsDir, { recursive: true });
		await bootMain();
		expect(doubles.children[0].spawnArgs.options.env.INNO_WORKSPACE_SOURCE).toBe("documents");
	});

	it("normal launch: passes the Documents workspace to the backend and records the choice", async () => {
		await bootMain();
		const child = doubles.children[0];
		const expected = join(doubles.documentsDir, "My Learning Agent");
		expect(child.spawnArgs.options.env.INNO_WORKSPACE_DIR).toBe(expected);
		expect(child.spawnArgs.options.env.INNO_WORKSPACE_SOURCE).toBe("documents");
		expect(child.spawnArgs.options.env.INNO_WORKSPACE_UNAVAILABLE).toBe("0");
		expect(existsSync(join(expected, ".tmp"))).toBe(true);
		const uiState = JSON.parse(readFileSync(join(doubles.userDataDir, "ui-state.json"), "utf-8"));
		expect(uiState.workspace).toEqual({ kind: "documents", path: expected });
	});

	it("Documents returning a drive root falls back to <userData>/workspace without touching the root", async () => {
		doubles.documentsDir = "C:\\";
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		await bootMain();
		const child = doubles.children[0];
		const fallback = join(doubles.userDataDir, "workspace");
		expect(child.spawnArgs.options.env.INNO_WORKSPACE_DIR).toBe(fallback);
		expect(child.spawnArgs.options.env.INNO_WORKSPACE_SOURCE).toBe("user_data_fallback");
		expect(child.spawnArgs.options.env.INNO_WORKSPACE_UNAVAILABLE).toBe("0");
		expect(existsSync(join(fallback, ".tmp"))).toBe(true);
		const workspaceLogs = log.mock.calls.map((args) => String(args[0])).filter((line) => line.startsWith("[workspace]"));
		expect(workspaceLogs.some((line) => line.includes("source=user_data_fallback") && line.includes("fallback=true") && line.includes("reason=drive_root"))).toBe(true);
		// Diagnostics never contain the full user-data path.
		for (const line of workspaceLogs) expect(line).not.toContain(doubles.userDataDir);
	});

	it("keeps a previously recorded fallback choice on the next launch even when Documents is available", async () => {
		const validDocs = join(tempBase, "docs-valid");
		mkdirSync(validDocs, { recursive: true });
		doubles.documentsDir = "D:\\";
		await bootMain();
		expect(doubles.children[0].spawnArgs.options.env.INNO_WORKSPACE_SOURCE).toBe("user_data_fallback");
		const savedUserData = doubles.userDataDir;

		// Next launch: same user data, Documents now usable.
		vi.resetModules();
		resetDoubles();
		doubles.userDataDir = savedUserData;
		doubles.documentsDir = validDocs;
		await bootMain();
		const second = doubles.children[0];
		expect(second.spawnArgs.options.env.INNO_WORKSPACE_SOURCE).toBe("user_data_fallback");
		expect(second.spawnArgs.options.env.INNO_WORKSPACE_DIR).toBe(join(savedUserData, "workspace"));
		expect(existsSync(join(validDocs, "LearnSpace"))).toBe(false);
	});

	it("respects an explicit custom workspace from the environment", async () => {
		const custom = join(tempBase, "custom-ws");
		mkdirSync(custom, { recursive: true });
		process.env.INNO_DESKTOP_WORKSPACE_DIR = custom;
		try {
			await bootMain();
			const child = doubles.children[0];
			expect(child.spawnArgs.options.env.INNO_WORKSPACE_DIR).toBe(custom);
			expect(child.spawnArgs.options.env.INNO_WORKSPACE_SOURCE).toBe("custom");
			expect(existsSync(join(custom, ".tmp"))).toBe(true);
		} finally {
			delete process.env.INNO_DESKTOP_WORKSPACE_DIR;
		}
	});

	it("probes port 3000 explicitly on 127.0.0.1 to match server.ts bind host", async () => {
		const listenHosts: Array<string | undefined> = [];
		vi.doMock("node:net", async () => {
			const { createFakeNetServer } = await import("./desktop-test-doubles.js");
			return {
				createServer: () => {
					const srv = createFakeNetServer();
					const origListen = srv.listen.bind(srv);
					srv.listen = (port: number, hostOrCb?: any, maybeCb?: any) => {
						listenHosts.push(typeof hostOrCb === "string" ? hostOrCb : undefined);
						return origListen(port, hostOrCb, maybeCb);
					};
					return srv;
				},
			};
		});
		await bootMain();
		expect(listenHosts.length).toBeGreaterThanOrEqual(1);
		expect(listenHosts[0]).toBe("127.0.0.1");
	});
});

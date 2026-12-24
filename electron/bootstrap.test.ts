import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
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
	return { spawn: (command: string, args: string[], options: any) => spawnFakeChild(command, args, options) };
});
vi.mock("node:net", async () => {
	const { createFakeNetServer } = await import("./desktop-test-doubles.js");
	return { createServer: () => createFakeNetServer() };
});
vi.mock("electron", async () => (await import("./desktop-test-doubles.js")).electronModule());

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
		expect(child.spawnArgs.options.env.INNO_RUNTIME_TOKEN).toBe(doubles.token);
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
		const fetchMock = await bootMain();
		const child = doubles.children[0];
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		const beforeQuit = { preventDefault: vi.fn() };
		fireAppEvent("before-quit", beforeQuit);
		await flushAsync();
		expect(beforeQuit.preventDefault).toHaveBeenCalled();
		const shutdownCall = fetchMock.mock.calls.find((call) => new URL(String(call[0])).pathname === "/api/desktop/shutdown");
		expect(shutdownCall).toBeTruthy();
		expect(shutdownCall![1]).toMatchObject({ method: "POST", headers: { "x-inno-runtime-token": doubles.token } });
		expect(child.kill).not.toHaveBeenCalled();
		expect(doubles.quit).toHaveBeenCalled();
		expect(log.mock.calls.some((args) => String(args[0]).includes("outcome=clean") && String(args[0]).includes("(clean)"))).toBe(true);
	});

	it("reports a non-zero exit after the graceful request as abnormal, not clean", async () => {
		const fetchMock = await bootMain();
		const child = doubles.children[0];
		doubles.fetchHandler = (url, init) => {
			if (url.pathname === "/api/desktop/shutdown" && init?.method === "POST") {
				queueMicrotask(() => exitChild(child, 3, null));
				return jsonResponse(202, { ok: true, shuttingDown: true });
			}
			return undefined;
		};
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		await flushAsync();
		expect(fetchMock.mock.calls.some((call) => new URL(String(call[0])).pathname === "/api/desktop/shutdown")).toBe(true);
		expect(log.mock.calls.some((args) => String(args[0]).includes("outcome=exited-abnormal"))).toBe(true);
		expect(log.mock.calls.some((args) => String(args[0]).includes("(clean)"))).toBe(false);
	});

	it("escalates to a forced kill after the grace bound and still waits for the real exit", async () => {
		vi.useFakeTimers();
		const fetchMock = await bootMain();
		const child = doubles.children[0];
		child.autoExitOnShutdown = false;
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		await settle();
		expect(fetchMock.mock.calls.some((call) => new URL(String(call[0])).pathname === "/api/desktop/shutdown")).toBe(true);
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

	it("does not send a shutdown request to a listener that cannot prove ownership", async () => {
		const fetchMock = await bootMain();
		const child = doubles.children[0];
		doubles.fetchHandler = (url) => {
			if (url.pathname === "/health") return jsonResponse(200, { status: "ok", pid: 999999, runtime_token: doubles.token });
			return undefined;
		};
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		await flushAsync();
		expect(fetchMock.mock.calls.some((call) => new URL(String(call[0])).pathname === "/api/desktop/shutdown")).toBe(false);
		expect(child.kill).toHaveBeenCalled();
		expect(log.mock.calls.some((args) => String(args[0]).includes("outcome=ownership-unknown"))).toBe(true);
	});

	it("shares one stop attempt across repeated before-quit events", async () => {
		const fetchMock = await bootMain();
		const log = vi.spyOn(console, "log").mockImplementation(() => {});
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		fireAppEvent("before-quit", { preventDefault: vi.fn() });
		await flushAsync();
		const shutdownCalls = fetchMock.mock.calls.filter((call) => new URL(String(call[0])).pathname === "/api/desktop/shutdown");
		expect(shutdownCalls).toHaveLength(1);
		expect(log.mock.calls.filter((args) => String(args[0]).startsWith("[lifecycle] shutdown outcome=clean"))).toHaveLength(1);
	});
});

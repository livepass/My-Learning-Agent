/**
 * Shared fake Electron / child_process / net / fetch doubles for the desktop
 * main-process tests (main.test.ts, bootstrap.test.ts).
 *
 * Nothing here starts a real process, opens a real socket or touches the real
 * user profile: every window, tray, spawned child and port is synthetic, and
 * the userData/Documents paths point at per-test temp directories.
 */
import { EventEmitter } from "node:events";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export interface FakeChild extends EventEmitter {
	pid: number;
	exitCode: number | null;
	signalCode: NodeJS.Signals | null;
	stdout: EventEmitter;
	stderr: EventEmitter;
	kill: ReturnType<typeof vi.fn>;
	spawnArgs: { command: string; args: string[]; options: any };
	/** Identity token echoed by /health (INNO_RUNTIME_TOKEN). */
	identityToken: string | null;
	/** Private shutdown credential (INNO_SHUTDOWN_TOKEN) — never in /health. */
	shutdownToken: string | null;
	/** Exit code the fake backend reports when it exits on POST shutdown. */
	shutdownExitCode: number;
	/** Set false to simulate a child that ignores SIGKILL. */
	dieOnKill: boolean;
	/** Set false to keep the port bound after exit. */
	releasePortOnExit: boolean;
	/** Set false when the fake backend should not exit on POST shutdown. */
	autoExitOnShutdown: boolean;
}

export interface FakeWindow extends EventEmitter {
	options: any;
	loading: boolean;
	isLoadingWindow: boolean;
	webContents: EventEmitter & Record<string, any>;
	loadURL: ReturnType<typeof vi.fn>;
	loadFile: ReturnType<typeof vi.fn>;
	show: ReturnType<typeof vi.fn>;
	focus: ReturnType<typeof vi.fn>;
	hide: ReturnType<typeof vi.fn>;
	close: ReturnType<typeof vi.fn>;
	destroy: ReturnType<typeof vi.fn>;
	isDestroyed: () => boolean;
	isMinimized: () => boolean;
	restore: ReturnType<typeof vi.fn>;
	[key: string]: any;
}

function createInitialState() {
	return {
		systemDark: true,
		cursor: { x: 100, y: 100 },
		openPath: vi.fn(async () => ""),
		listApps: vi.fn(),
		fileIcon: vi.fn(),
		openWith: vi.fn(),
		reveal: vi.fn(),
		/** Non-loading windows in creation order (the main/search windows tests act on). */
		windows: [] as FakeWindow[],
		allWindows: [] as FakeWindow[],
		appHandlers: new Map<string, (...args: any[]) => void>(),
		appListeners: new Map<string, Array<(...args: any[]) => void>>(),
		handlers: new Map<string, (...args: any[]) => unknown>(),
		listeners: new Map<string, (...args: any[]) => void>(),
		ipcListeners: new Map<string, (...args: any[]) => void>(),
		children: [] as FakeChild[],
		busyPorts: new Set<number>(),
		nextPort: 41000,
		userDataDir: "",
		documentsDir: "",
		setPaths: new Map<string, string>(),
		appPaths: new Map<string, string>(),
		dialogResponses: [] as Array<{ response: number; checkboxChecked?: boolean }>,
		dialogCalls: [] as any[],
		tray: null as any,
		quit: vi.fn(),
		exit: vi.fn(),
		openExternal: vi.fn(),
		token: null as string | null,
		shutdownToken: null as string | null,
		/** Optional override: (url, init) => response-like object or undefined for the healthy default. */
		fetchHandler: null as null | ((url: URL, init?: any) => any),
		/** Options passed to the mocked production shutdown client (one entry per call). */
		shutdownClientCalls: [] as any[],
		/** Optional override for the mocked shutdown client result. */
		shutdownClientImpl: null as null | ((options: any) => Promise<{ ok: boolean; reason: string; status?: number }> | { ok: boolean; reason: string; status?: number }),
		/** Number of mocked shutdown requests the fake backend accepted. */
		shutdownClientAccepted: 0,
		spawnImpl: null as null | ((child: FakeChild) => void),
	};
}

export type DesktopDoubles = ReturnType<typeof createInitialState>;

// One shared state object per test worker, even after vi.resetModules(): the
// mock factories are re-evaluated with the fresh module instance while the
// test file keeps its own import, and both must see the same state.
const globalKey = "__e53DesktopDoublesState";
const holder = globalThis as Record<string, unknown>;
export const doubles: DesktopDoubles = (holder[globalKey] as DesktopDoubles | undefined)
	?? (holder[globalKey] = createInitialState()) as DesktopDoubles;

export function resetDoubles() {
	doubles.systemDark = true;
	doubles.cursor = { x: 100, y: 100 };
	doubles.openPath.mockReset().mockResolvedValue("");
	doubles.listApps.mockReset();
	doubles.fileIcon.mockReset().mockRejectedValue(new Error("No file icon"));
	doubles.openWith.mockReset().mockResolvedValue(undefined);
	doubles.reveal.mockReset();
	doubles.windows.length = 0;
	doubles.allWindows.length = 0;
	doubles.appHandlers.clear();
	doubles.appListeners.clear();
	doubles.handlers.clear();
	doubles.listeners.clear();
	doubles.ipcListeners.clear();
	doubles.children.length = 0;
	doubles.busyPorts.clear();
	doubles.nextPort = 41000;
	doubles.setPaths.clear();
	doubles.appPaths.clear();
	doubles.dialogResponses.length = 0;
	doubles.dialogCalls.length = 0;
	doubles.tray = null;
	doubles.quit = vi.fn();
	doubles.exit = vi.fn();
	doubles.openExternal = vi.fn();
	doubles.token = null;
	doubles.shutdownToken = null;
	doubles.fetchHandler = null;
	doubles.shutdownClientCalls.length = 0;
	doubles.shutdownClientImpl = null;
	doubles.shutdownClientAccepted = 0;
	doubles.spawnImpl = null;
}

export function jsonResponse(status: number, body: unknown) {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: async () => body,
	};
}

class FakeWindowImpl extends EventEmitter implements FakeWindow {
	options: any;
	loading = false;
	isLoadingWindow: boolean;
	webContents: EventEmitter & Record<string, any>;
	loadURL = vi.fn();
	loadFile = vi.fn();
	show = vi.fn();
	focus = vi.fn();
	hide = vi.fn();
	restore = vi.fn();
	setBackgroundColor = vi.fn();
	setBounds = vi.fn((bounds: any) => { this.bounds = bounds; });
	bounds = { x: 100, y: 80, width: 1200, height: 800 };
	isDestroyed = () => this.destroyed;
	isMinimized = () => false;
	isFullScreen = vi.fn(() => false);
	isMaximized = vi.fn(() => false);
	isResizable = vi.fn(() => true);
	getBounds = () => this.bounds;
	getNormalBounds = () => this.bounds;
	getMinimumSize = () => [612, 600];
	getMaximumSize = () => [0, 0];
	setZoomFactor = vi.fn();
	close = vi.fn(() => { this.destroyed = true; this.emit("closed"); });
	destroy = vi.fn(() => { this.destroyed = true; this.emit("closed"); });
	destroyed = false;
	isDestroyedImpl?: () => boolean;

	constructor(options: any) {
		super();
		this.options = options;
		this.isLoadingWindow = Boolean(options && options.frame === false);
		this.webContents = Object.assign(new EventEmitter(), {
			send: vi.fn(),
			isLoading: () => this.loading,
			setZoomFactor: vi.fn(),
			setWindowOpenHandler: vi.fn(),
			executeJavaScript: vi.fn(async () => "dark"),
		});
		doubles.allWindows.push(this);
		if (!this.isLoadingWindow) doubles.windows.push(this);
	}
}

function createWindow(options: any) {
	const window = new FakeWindowImpl(options);
	return window;
}

export function spawnFakeChild(command: string, args: string[], options: any): FakeChild {
	const pid = 4200 + doubles.children.length;
	const identityToken = options?.env?.INNO_RUNTIME_TOKEN ?? null;
	const shutdownToken = options?.env?.INNO_SHUTDOWN_TOKEN ?? null;
	if (identityToken) doubles.token = identityToken;
	if (shutdownToken) doubles.shutdownToken = shutdownToken;
	const port = Number.parseInt(options?.env?.INNO_PORT ?? "", 10);
	const child = new EventEmitter() as FakeChild;
	child.pid = pid;
	child.exitCode = null;
	child.signalCode = null;
	child.stdout = new EventEmitter();
	child.stderr = new EventEmitter();
	child.spawnArgs = { command, args, options };
	child.identityToken = identityToken;
	child.shutdownToken = shutdownToken;
	child.shutdownExitCode = 0;
	child.dieOnKill = true;
	child.releasePortOnExit = true;
	child.autoExitOnShutdown = true;
	child.kill = vi.fn((signal?: string) => {
		if (!child.dieOnKill) return true;
		queueMicrotask(() => {
			if (child.exitCode === null && child.signalCode === null) {
				exitChild(child, null, (signal ?? "SIGTERM") as NodeJS.Signals);
			}
		});
		return true;
	});
	if (Number.isInteger(port) && port > 0) doubles.busyPorts.add(port);
	doubles.children.push(child);
	if (doubles.spawnImpl) doubles.spawnImpl(child);
	return child;
}

/** Simulate the child process actually exiting. */
export function exitChild(child: FakeChild, code: number | null, signal: NodeJS.Signals | null = null) {
	child.exitCode = code;
	child.signalCode = signal;
	const port = Number.parseInt(child.spawnArgs?.options?.env?.INNO_PORT ?? "", 10);
	if (child.releasePortOnExit && Number.isInteger(port)) doubles.busyPorts.delete(port);
	child.emit("exit", code, signal);
}

export function createFakeNetServer() {
	const emitter = new EventEmitter();
	let boundPort: number | null = null;
	return {
		once: emitter.once.bind(emitter),
		on: emitter.on.bind(emitter),
		listen(port: number, hostOrCb?: any, maybeCb?: any) {
			const callback = typeof hostOrCb === "function" ? hostOrCb : maybeCb;
			if (port !== 0 && doubles.busyPorts.has(port)) {
				queueMicrotask(() => emitter.emit("error", Object.assign(new Error("listen EADDRINUSE"), { code: "EADDRINUSE" })));
				return;
			}
			boundPort = port === 0 ? doubles.nextPort++ : port;
			queueMicrotask(() => callback?.());
		},
		address: () => ({ port: boundPort }),
		close(cb?: () => void) {
			boundPort = null;
			queueMicrotask(() => cb?.());
		},
	};
}

/** Default healthy backend responses; tests override via doubles.fetchHandler. */
export function createBackendFetch() {
	return vi.fn(async (input: any, init?: any) => {
		const url = new URL(String(input));
		if (doubles.fetchHandler) {
			const custom = await doubles.fetchHandler(url, init);
			if (custom !== undefined) return custom;
		}
		const current = doubles.children.at(-1);
		if (url.pathname === "/health") {
			return jsonResponse(200, { status: "ok", pid: current?.pid, runtime_token: current?.identityToken });
		}
		if (url.pathname === "/api/settings" && (!init?.method || init.method === "GET")) {
			return jsonResponse(200, { defaultProvider: "local", defaultModel: "m", providers: {} });
		}
		if (url.pathname === "/api/courses") return jsonResponse(200, { courses: [] });
		if (url.pathname === "/api/workspace/status") {
			return jsonResponse(200, { available: true, source: current?.spawnArgs.options.env.INNO_WORKSPACE_SOURCE });
		}
		if (url.pathname === "/api/desktop/shutdown" && init?.method === "POST") {
			// Only the private per-generation shutdown credential is accepted; the
			// identity token echoed by /health must NOT authorize shutdown.
			const header = init?.headers?.["x-inno-shutdown-token"];
			if (!current?.shutdownToken || header !== current.shutdownToken) return jsonResponse(404, { error: "Not found" });
			if (current.autoExitOnShutdown) {
				queueMicrotask(() => {
					if (current.exitCode === null && current.signalCode === null) exitChild(current, current.shutdownExitCode, null);
				});
			}
			return jsonResponse(202, { ok: true, shuttingDown: true });
		}
		if (url.pathname === "/api/settings/close-behavior" && init?.method === "PUT") {
			return jsonResponse(200, { ui: { closeBehavior: "ask" } });
		}
		return jsonResponse(404, {});
	});
}

export function electronModule() {
	class Tray extends EventEmitter {
		icon: any;
		setToolTip = vi.fn();
		setContextMenu = vi.fn();
		isDestroyed = () => false;
		constructor(icon: any) { super(); this.icon = icon; doubles.tray = this; }
	}
	class BrowserWindow extends FakeWindowImpl {}
	const nativeTheme = Object.defineProperty(
		Object.assign(new EventEmitter(), { themeSource: "system" }),
		"shouldUseDarkColors",
		{ get() { return (this as any).themeSource === "dark" || ((this as any).themeSource === "system" && doubles.systemDark); } },
	);
	return {
		app: {
			getFileIcon: doubles.fileIcon,
			isPackaged: false,
			commandLine: { appendSwitch: vi.fn() },
			isReady: () => true,
			whenReady: () => Promise.resolve(),
			on: (name: string, fn: (...args: any[]) => void) => {
				const list = doubles.appListeners.get(name) ?? [];
				list.push(fn);
				doubles.appListeners.set(name, list);
				doubles.appHandlers.set(name, fn);
			},
			requestSingleInstanceLock: () => true,
			getAppPath: () => REPO_ROOT,
			getPath: (name: string) => {
				if (doubles.appPaths.has(name)) return doubles.appPaths.get(name);
				if (name === "userData" || name === "sessionData") return doubles.userDataDir;
				if (name === "documents") return doubles.documentsDir;
				if (name === "temp") return join(doubles.userDataDir, "temp");
				return join(doubles.userDataDir, name);
			},
			setPath: (name: string, value: string) => { doubles.setPaths.set(name, value); doubles.appPaths.set(name, value); },
			setAppUserModelId: vi.fn(),
			quit: (...args: any[]) => doubles.quit(...args),
			exit: (...args: any[]) => doubles.exit(...args),
		},
		nativeTheme,
		BrowserWindow: class extends BrowserWindow { constructor(options: any) { super(options); } },
		Tray,
		Menu: { buildFromTemplate: (template: any) => ({ template }) },
		shell: {
			openPath: (...args: any[]) => doubles.openPath(...args),
			showItemInFolder: (...args: any[]) => doubles.reveal(...args),
			openExternal: (...args: any[]) => doubles.openExternal(...args),
		},
		dialog: {
			showMessageBox: vi.fn(async (...args: any[]) => {
				doubles.dialogCalls.push(args);
				return doubles.dialogResponses.shift() ?? { response: 2 };
			}),
		},
		nativeImage: { createFromPath: vi.fn(() => ({ isEmpty: () => false })) },
		screen: {
			getCursorScreenPoint: () => ({ ...doubles.cursor }),
			getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }],
			getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }),
		},
		ipcMain: {
			handle: (name: string, fn: (...args: any[]) => unknown) => doubles.handlers.set(name, fn),
			on: (name: string, fn: (...args: any[]) => void) => doubles.listeners.set(name, fn),
		},
	};
}

/** Let queued microtasks and the bootstrap → spawn → probe → window chain finish. */
export async function flushAsync(turns = 12) {
	for (let i = 0; i < turns; i += 1) {
		await new Promise((resolveTurn) => setImmediate(resolveTurn));
	}
}

export function fireAppEvent(name: string, ...args: any[]) {
	for (const fn of doubles.appListeners.get(name) ?? []) fn(...args);
}

export function createPreventableEvent() {
	return { preventDefault: vi.fn(), defaultPrevented: false };
}

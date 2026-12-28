import { listFileApplications, openFileInApplication } from "./open-with.js";
import { getWindowResizeBounds, WINDOW_RESIZE_EDGES } from "./window-resize.js";
import {
  DESKTOP_HOME_DIR_NAME,
  LEGACY_ALPHA_HOME_DIR_NAME,
  clampWindowBounds,
  defaultFirstRunConfig,
  importLegacyHome,
  planLegacyImport,
  readCloseBehavior,
  resolveDesktopServerScript,
  resolveTrayIconPath,
} from "./desktop-runtime.js";
import {
  MIGRATION_MARKER_FILE,
  inspectAlphaMigration,
  recoverInterruptedMigration,
  runAlphaMigration,
} from "./learnspace-migration.js";
import {
  SHUTDOWN_TIMEOUT_MS,
  classifyBackendShutdown,
  describeReadinessFailure,
  probeOwnedBackend,
} from "./readiness.js";
import { requestDesktopShutdown } from "./shutdown-client.js";
import { selectDesktopWorkspace } from "./workspace-path.js";
import {
  applySandboxEnvironment,
  buildSandboxEnvironment,
  isSandboxRequested,
  prepareSandboxDirectories,
  resolveSandboxPaths,
} from "./sandbox.js";
import { app, BrowserWindow, Tray, Menu, shell, dialog, nativeImage, nativeTheme, ipcMain, screen } from "electron";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer as createNetServer } from "node:net";
import { join, dirname, isAbsolute, resolve } from "node:path";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";

// macOS 上避免未签名 app 触发钥匙串权限弹窗
app.commandLine.appendSwitch("use-mock-keychain");

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Startup timing (E5.3-A-R2.4 P4) ──────────────────────────────────────────
// Sanitized phase timings only: phase id, milliseconds since process start and
// a small non-identifying detail object (never paths, tokens or user content).
// The same base timestamp is passed to the backend child so T05–T10 line up on
// one clock.
const startupStartMs = Date.now() - Math.round(process.uptime() * 1000);
const startupPhases = new Map();
function markStartup(phase, detail) {
  const elapsedMs = Date.now() - startupStartMs;
  startupPhases.set(phase, elapsedMs);
  const payload = { phase, elapsedMs, ...(detail && typeof detail === "object" ? { detail } : {}) };
  console.log("[startup-timing] " + JSON.stringify(payload));
  return elapsedMs;
}
markStartup("T01");

function normalizePath(value) {
  const resolved = resolve(String(value));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/**
 * Read back an Electron path after `app.setPath` and refuse to continue when
 * the redirect did not take effect.
 * @param {Parameters<typeof app.getPath>[0]} name
 * @param {string} expected
 */
function assertSandboxPath(name, expected) {
  const applied = app.getPath(name);
  if (normalizePath(applied) !== normalizePath(expected)) {
    throw new Error(`sandbox ${name} did not take effect (${applied})`);
  }
}

// sandbox guard (see docs/e5/E5.3-A/test-isolation-incident.md)
// A packaged-app test must never read or write the operator's real profile.
// The variables are opt-in, the approved root is mandatory, and every path must
// resolve (after realpath) inside it. Anything else refuses to start.
let sandboxPlan = null;
(() => {
  if (!isSandboxRequested(process.env)) return;
  try {
    sandboxPlan = resolveSandboxPaths({
      env: process.env,
      appPath: app.getAppPath(),
      resourcesPath: process.resourcesPath,
      // The real profile, the source checkout and the install directory are
      // exactly what a sandbox must not be able to touch.
      forbiddenRoots: [homedir(), process.cwd(), dirname(process.execPath)],
    });
    if (!sandboxPlan) throw new Error("sandbox variables are set but no plan was produced");
    // Every derived directory is created under the proven root and re-checked
    // (a junction planted at e.g. <root>/temp must fail here, not later).
    prepareSandboxDirectories(sandboxPlan);
    // Replace this process's environment with the whitelist: the main process
    // must not keep operator credentials or paths either (auxiliary children
    // inherit from here).
    const sandboxEnv = applySandboxEnvironment(sandboxPlan, process.env);
    app.setPath("userData", sandboxPlan.userData);
    app.setPath("documents", sandboxPlan.documents);
    app.setPath("sessionData", sandboxPlan.sessionData);
    app.setPath("temp", sandboxPlan.temp);
    assertSandboxPath("userData", sandboxPlan.userData);
    assertSandboxPath("documents", sandboxPlan.documents);
    assertSandboxPath("sessionData", sandboxPlan.sessionData);
    assertSandboxPath("temp", sandboxPlan.temp);
    console.log("[sandbox] isolated userData=" + sandboxPlan.userData
      + " documents=" + sandboxPlan.documents
      + " temp=" + sandboxPlan.temp);
  } catch (error) {
    console.error("[sandbox] refusing to start: " + (error && error.message ? error.message : error));
    sandboxPlan = null;
    app.exit(1);
    throw error;
  }
})();

// ── 路径 ─────────────────────────────────────────────────────────────────────
// E5.3-A: the install directory and the user's data are separate by design.
// Everything writable lives under the per-user application data directory, so an
// install under Program Files (read-only for a standard user), a reinstall or an
// uninstall-with-data-retained all keep the learner's history intact.
const isDev = !app.isPackaged;

function userDataHome() {
  try {
    const value = app.getPath("userData");
    if (typeof value === "string" && value.trim()) return value;
  } catch {
    // Older Electron builds (and the unit-test stub) may not expose it yet.
  }
  return join(homedir(), DESKTOP_HOME_DIR_NAME);
}

// Electron derives both paths from productName. Keep the Beta.1 profile
// before requesting the single-instance lock, without touching sandbox or custom paths.
if (!sandboxPlan && app.getPath("userData") === join(app.getPath("appData"), "知屿")) {
  const stableHome = join(app.getPath("appData"), DESKTOP_HOME_DIR_NAME);
  const defaultSession = app.getPath("sessionData") === app.getPath("userData");
  mkdirSync(stableHome, { recursive: true });
  app.setPath("userData", stableHome);
  if (defaultSession) app.setPath("sessionData", stableHome);
}
const innoHome = userDataHome();
const configDir = join(innoHome, "config");
const configPath = join(configDir, "config.json");
const dataDir = join(innoHome, "data");
const skillsDir = join(innoHome, "skills");
const logsDir = join(dataDir, "log");
// Main-process UI state (window bounds, close preference) is written here, never
// into config.json: the backend owns that file once it exists, and two writers
// of one config file is exactly the hazard the single-owner rule forbids.
const uiStatePath = join(innoHome, "ui-state.json");
const legacyHome = join(homedir(), ".inno-agent");
// E5.3-A-R2 (P0-01): two per-generation secrets, both held only by this parent
// and the child it spawns (passed in the child's private environment):
//   - identity token (INNO_RUNTIME_TOKEN): echoed by /health so the parent can
//     prove the listener is its own child. NOT privileged — it authorizes nothing.
//   - shutdown token (INNO_SHUTDOWN_TOKEN): authorizes POST /api/desktop/shutdown.
//     Never returned by /health, never logged, never put in a URL or file.
// Generation changes (restart / exit) replace both; an old generation's tokens
// are rejected by the new child.
const childCredentials = new WeakMap();
const READY_TIMEOUT_MS = 60_000;
const DEFAULT_PORT = Number.parseInt(process.env.INNO_DESKTOP_PORT ?? "", 10) > 0
  ? Number.parseInt(process.env.INNO_DESKTOP_PORT, 10)
  : 3000;
let serverPort = DEFAULT_PORT;

// ── 首次启动创建默认配置（不要求 API Key） ────────────────────────────────────
function ensureConfig() {
  if (existsSync(configPath)) return false;
  mkdirSync(configDir, { recursive: true });
  writeFileSync(configPath, `${JSON.stringify(defaultFirstRunConfig(), null, 2)}\n`, { mode: 0o600 });
  return true;
}

function readConfigSafe() {
  try {
    return JSON.parse(readFileSync(configPath, "utf-8"));
  } catch {
    return {};
  }
}

function readUiState() {
  try {
    return JSON.parse(readFileSync(uiStatePath, "utf-8"));
  } catch {
    return {};
  }
}

function writeUiState(patch) {
  try {
    const next = { ...readUiState(), ...patch };
    mkdirSync(innoHome, { recursive: true });
    writeFileSync(uiStatePath, `${JSON.stringify(next, null, 2)}\n`, "utf-8");
  } catch (error) {
    console.warn("[window] failed to persist ui state", error);
  }
}

// ── 全局状态 ──────────────────────────────────────────────────────────────────
let mainWindow = null;
let searchWindow = null;
let loadingWindow = null;
let serverProcess = null;
let tray = null;
let isQuitting = false;
let isCloseDialogOpen = false;
let pendingSearchNavigation = null;
let windowResize = null;
let startupFailureVisible = false;
// E5.3-A: a main window exists only after the backend is ready. Until then the
// only window is the loading screen, and closing it (e.g. to show a failure
// dialog) must not be read as "the learner closed the app".
let hasOpenedMainWindow = false;
let readyInFlight = false;
/** Pid the readiness probe confirmed; diagnostics only, never trusted later. */
let ownedBackendPid = null;
// E5.3-A-R1 (P2): readiness is an explicit, generation-scoped fact. Every
// spawn, exit, restart and stop bumps or replaces it, and the window gate
// re-checks it synchronously right before any localhost URL is loaded.
let backendGeneration = 0;
/**
 * @type {{ state: "idle" | "starting" | "ready" | "failed", generation: number, port: number, pid: number | null, reason: string }}
 */
let readiness = { state: "idle", generation: 0, port: DEFAULT_PORT, pid: null, reason: "idle" };
// Set while the main window is being torn down for a backend restart, so its
// `close` handler does not read that as the learner quitting the app.
let tearingDownForRestart = false;
// Generation of the search window currently open (null when none). A search
// window from a previous generation is never restored or reused.
let searchWindowGeneration = null;

function childHasExited(child) {
  return !child || child.exitCode !== null || child.signalCode !== null;
}

/** Is the backend this shell spawned ready *right now* (same generation, child, pid and port)? */
function isBackendReadyNow() {
  const child = serverProcess;
  return readiness.state === "ready"
    && readiness.generation === backendGeneration
    && readiness.port === serverPort
    && Boolean(child)
    && child.pid === readiness.pid
    && !childHasExited(child);
}

/**
 * Tear down every window/selection that belongs to a service generation which
 * is no longer valid. Called on restart, quit and unexpected backend exit.
 */
function closeSearchWindowForInvalidation() {
  pendingSearchNavigation = null;
  searchWindowGeneration = null;
  const window = searchWindow;
  searchWindow = null;
  if (window && !window.isDestroyed()) {
    try { window.close(); } catch { /* already gone */ }
  }
}

/** Readiness of a previous start can never open a window again. */
function invalidateReadiness(reason) {
  backendGeneration += 1;
  readiness = { state: "failed", generation: backendGeneration, port: serverPort, pid: null, reason };
  // An old search window (and any pending navigation from it) must not survive
  // the generation change.
  closeSearchWindowForInvalidation();
}

// Native resize borders are very narrow. The renderer's transparent inner
// hit strip forwards gestures here; it never owns or supplies window bounds.
// Read the real screen cursor so resizing left/top is stable as the content
// origin moves, and CSS zoom/display scaling cannot compound the delta.
ipcMain.on("inno-resize-window", (event, request) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents
    || !request || !["start", "update", "end", "cancel"].includes(request.action)) return;
  if (request.action === "cancel") { windowResize = null; return; }
  if (mainWindow.isFullScreen() || mainWindow.isMaximized() || !mainWindow.isResizable()) {
    windowResize = null;
    return;
  }
  if (request.action === "start") {
    if (!WINDOW_RESIZE_EDGES.includes(request.edge)) return;
    windowResize = { bounds: mainWindow.getBounds(), point: screen.getCursorScreenPoint(), edge: request.edge };
    return;
  }
  if (!windowResize) return;
  const point = screen.getCursorScreenPoint();
  mainWindow.setBounds(getWindowResizeBounds(
    windowResize.bounds, windowResize.edge,
    { x: point.x - windowResize.point.x, y: point.y - windowResize.point.y },
    mainWindow.getMinimumSize(), mainWindow.getMaximumSize(),
  ), false);
  if (request.action === "end") windowResize = null;
});
// The renderer's default is light. Leaving nativeTheme on its system default
// gave a light app macOS's dark window outline when the OS was dark.
// The existing renderer preference owner updates this through the bridge.
nativeTheme.themeSource = "light";

function syncWindowBackgrounds() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setBackgroundColor(nativeTheme.shouldUseDarkColors ? "#202020" : "#f8fafd");
  if (searchWindow && !searchWindow.isDestroyed()) searchWindow.setBackgroundColor(nativeTheme.shouldUseDarkColors ? "#171717" : "#f5f7fa");
}
nativeTheme.on("updated", syncWindowBackgrounds);

ipcMain.handle("inno-set-theme-preference", (event, preference) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents
    || !["light", "dark", "system"].includes(preference)) return null;
  nativeTheme.themeSource = preference;
  syncWindowBackgrounds();
  return nativeTheme.shouldUseDarkColors ? "dark" : "light";
});

let closeDialogCopy = {
  title: "关闭知屿",
  message: "要如何关闭知屿？",
  detail: "选择“关闭窗口”会让应用继续在后台运行；选择“退出应用”会停止后台服务。勾选“记住我的选择”后，下次将直接使用该选择，也可以在设置 > 通用中修改。",
  buttons: {
    hide: "关闭窗口",
    quit: "退出应用",
    cancel: "取消",
  },
  remember: "记住我的选择",
};

function isCloseDialogCopy(value) {
  if (!value || typeof value !== "object") return false;
  const copy = value;
  const buttons = copy.buttons;
  return typeof copy.title === "string"
    && typeof copy.message === "string"
    && typeof copy.detail === "string"
    && typeof copy.remember === "string"
    && buttons
    && typeof buttons === "object"
    && typeof buttons.hide === "string"
    && typeof buttons.quit === "string"
    && typeof buttons.cancel === "string";
}

ipcMain.handle("inno-open-path", (event, path) => {
  if (typeof path !== "string"
    || path.length === 0
    || !mainWindow
    || mainWindow.isDestroyed()
    || event.sender !== mainWindow.webContents) {
    return "";
  }
  return shell.openPath(path);
});

// All native actions resolve the original file in its owning workspace.
function isWorkspaceFileRequest(event, request) {
  return !!mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents
    && !!request && typeof request.path === "string" && !!request.path
    && (request.workspaceId == null || typeof request.workspaceId === "string");
}
async function resolveWorkspaceFile(request) {
  const params = new URLSearchParams({ path: request.path });
  if (request.workspaceId) params.set("workspaceId", request.workspaceId);
  const response = await fetch(`http://127.0.0.1:${serverPort}/api/workspace/file-location?${params}`, {
    signal: AbortSignal.timeout(10_000), redirect: "error",
  });
  if (!response.ok) throw new Error("File unavailable");
  const result = await response.json();
  if (typeof result.absolutePath !== "string" || !isAbsolute(result.absolutePath)) throw new Error("Invalid file location");
  return result.absolutePath;
}

ipcMain.handle("inno-workspace-file-applications", async (event, request) => {
  if (!isWorkspaceFileRequest(event, request)) return null;
  try {
    const path = await resolveWorkspaceFile(request);
    let apps;
    let unavailable = false;
    try { apps = await listFileApplications(path); }
    catch { apps = [{ id: "system-default", name: "", isDefault: true }]; unavailable = true; }
    const applications = await Promise.all(apps.map(async (entry) => {
      if (entry.icon) return entry;
      try { return { ...entry, icon: (await app.getFileIcon(entry.id === "system-default" ? path : entry.id, { size: "small" })).toDataURL() }; }
      catch { return entry; }
    }));
    return { applications, unavailable, fileManager: process.platform === "darwin" ? "finder" : process.platform === "win32" ? "explorer" : "files" };
  } catch { return null; }
});

ipcMain.handle("inno-open-workspace-file", async (event, request) => {
  if (!isWorkspaceFileRequest(event, request) || (request.applicationId != null && typeof request.applicationId !== "string")) return false;
  try {
    const path = await resolveWorkspaceFile(request);
    if (!request.applicationId || request.applicationId === "system-default") return (await shell.openPath(path)) === "";
    // A renderer cannot substitute an executable: only current system-registered
    // applications for this particular file are accepted.
    const apps = await listFileApplications(path);
    if (!apps.some((entry) => entry.id === request.applicationId)) return false;
    await openFileInApplication(path, request.applicationId);
    return true;
  } catch { return false; }
});

ipcMain.handle("inno-reveal-workspace-file", async (event, request) => {
  if (!isWorkspaceFileRequest(event, request)) return false;
  try { shell.showItemInFolder(await resolveWorkspaceFile(request)); return true; }
  catch { return false; }
});

ipcMain.handle("inno-is-full-screen", (event) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false;
  return mainWindow.isFullScreen();
});

ipcMain.on("inno-close-dialog-copy", (_event, copy) => {
  if (!isCloseDialogCopy(copy)) return;
  closeDialogCopy = {
    title: copy.title,
    message: copy.message,
    detail: copy.detail,
    buttons: {
      hide: copy.buttons.hide,
      quit: copy.buttons.quit,
      cancel: copy.buttons.cancel,
    },
    remember: copy.remember,
  };
});

// Renderer-owned phases: T12 first screen painted, T13 initial page interactive.
// Only the main window may report, and only the two fixed phase names.
ipcMain.on("inno-startup-phase", (event, phase) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return;
  if (phase === "T12" || phase === "T13") markStartup(phase);
});

function isSearchResult(value) {
  if (!value || typeof value !== "object") return false;
  if (typeof value.id !== "string" || typeof value.title !== "string"
    || typeof value.subtitle !== "string" || typeof value.snippet !== "string") return false;
  if (!["conversation", "workspace", "file", "knowledge"].includes(value.category)) return false;
  if (value.category === "conversation") return typeof value.sessionId === "string";
  if (value.category === "workspace") return typeof value.workspaceId === "string";
  if (value.category === "file") return typeof value.workspaceId === "string" && typeof value.path === "string";
  return typeof value.path === "string";
}

function sendPendingSearchNavigation() {
  if (!pendingSearchNavigation || !isBackendReadyNow()) return;
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isLoading()) return;
  const result = pendingSearchNavigation;
  pendingSearchNavigation = null;
  mainWindow.webContents.send("inno-search-navigate", result);
}

function bindSearchShortcut(window) {
  window.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || input.key?.toLowerCase() !== "k") return;
    if (!(input.meta || input.control) || input.alt || input.shift) return;
    event.preventDefault();
    void window.webContents.executeJavaScript("document.documentElement.dataset.theme")
      .then((theme) => openSearchWindow(theme === "dark" ? "dark" : "light"))
      .catch(() => openSearchWindow());
  });
}

/**
 * E5.3-A-R2 (P1-01): the search window is a window onto the same localhost
 * backend as the main window and obeys the same readiness gate. It is never
 * restored, created or pointed at a port unless the current generation is
 * ready; an existing search window from an older generation is closed.
 * Returns whether a search window is shown/created for the ready generation.
 */
function openSearchWindow(theme = "light") {
  if (!isBackendReadyNow()) {
    // Not ready (starting, exiting, restarting, failed or ownership lost):
    // never restore or create a window against an unready backend.
    closeSearchWindowForInvalidation();
    openLoadingWindow();
    return false;
  }
  const expected = { generation: backendGeneration, port: serverPort, child: serverProcess };
  const backgroundColor = theme === "dark" ? "#171717" : "#f5f7fa";
  if (searchWindow && !searchWindow.isDestroyed()) {
    if (searchWindowGeneration === expected.generation) {
      searchWindow.setBackgroundColor(backgroundColor);
      if (searchWindow.isMinimized()) searchWindow.restore();
      searchWindow.show();
      searchWindow.focus();
      return true;
    }
    // A search window from an older generation must not be reused.
    closeSearchWindowForInvalidation();
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    // No main window yet: only the unified readiness gate may create it. If the
    // backend is not ready the loading screen stays up instead.
    if (!showMainWindow()) return false;
  }

  const window = new BrowserWindow({
    icon: resolveTrayIconPath({ isDev, resourcesPath: process.resourcesPath, moduleDir: __dirname }),
    width: 800,
    height: 640,
    center: true,
    minWidth: 560,
    minHeight: 420,
    title: "知屿 · 搜索",
    modal: false,
    titleBarStyle: process.platform === "darwin" ? "hidden" : undefined,
    trafficLightPosition: process.platform === "darwin" ? { x: 16, y: 12 } : undefined,
    backgroundColor,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(__dirname, "preload.cjs"),
      zoomFactor: 1,
    },
  });
  searchWindow = window;
  searchWindowGeneration = expected.generation;
  // Final synchronous gate right before the localhost load: the generation,
  // child reference and port captured above must still be current.
  if (!isBackendReadyNow() || backendGeneration !== expected.generation
    || serverPort !== expected.port || serverProcess !== expected.child) {
    closeSearchWindowForInvalidation();
    openLoadingWindow();
    return false;
  }
  const searchWindowUrl = new URL(`http://127.0.0.1:${expected.port}/`);
  searchWindowUrl.searchParams.set("window", "search");
  if (process.platform === "darwin") searchWindowUrl.searchParams.set("macTitlebar", "1");
  window.loadURL(searchWindowUrl.toString());
  window.webContents.on("did-finish-load", () => {
    if (searchWindow === window && !window.isDestroyed()) window.webContents.setZoomFactor(1);
  });
  bindSearchShortcut(window);
  window.on("closed", () => {
    if (searchWindow === window) {
      searchWindow = null;
      searchWindowGeneration = null;
    }
  });
  window.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const protocol = new URL(url).protocol;
      if (protocol === "https:" || protocol === "http:") shell.openExternal(url);
    } catch { /* deny unparseable URL */ }
    return { action: "deny" };
  });
  window.show();
  window.focus();
  return true;
}

ipcMain.handle("inno-open-search-window", (event, theme) => {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return false;
  if (!isBackendReadyNow()) return false;
  return openSearchWindow(theme === "dark" ? "dark" : "light");
});

ipcMain.on("inno-close-search-window", (event) => {
  if (searchWindow && event.sender === searchWindow.webContents) searchWindow.close();
});

ipcMain.on("inno-search-open-result", (event, result) => {
  if (!searchWindow || searchWindow.isDestroyed() || event.sender !== searchWindow.webContents || !isSearchResult(result)) return;
  // A result from a search window of an older generation (or after the backend
  // stopped being ready) is stale: drop it instead of navigating a new window.
  if (!isBackendReadyNow() || searchWindowGeneration !== backendGeneration) return;
  pendingSearchNavigation = result;
  if (!showMainWindow()) {
    pendingSearchNavigation = null;
    return;
  }
  sendPendingSearchNavigation();
  searchWindow?.close();
});

const MAX_WINDOW_EXPANSION = 1200;

function isWindowExpansionSide(value) {
  return value === "left" || value === "right";
}

function isWindowExpansionRequest(value) {
  return value
    && typeof value === "object"
    && isWindowExpansionSide(value.side)
    && Number.isFinite(value.additionalWidth)
    && value.additionalWidth >= 0;
}

ipcMain.handle("inno-expand-window-width", (event, request) => {
  if (!isWindowExpansionRequest(request)
    || windowResize
    || !mainWindow
    || mainWindow.isDestroyed()
    || event.sender !== mainWindow.webContents) {
    return false;
  }

  const additionalWidth = Math.min(Math.round(request.additionalWidth), MAX_WINDOW_EXPANSION);
  if (additionalWidth === 0) return true;

  const currentBounds = mainWindow.getBounds();
  const display = screen.getDisplayMatching(currentBounds);
  const workArea = display.workArea;
  const nextWidth = currentBounds.width + additionalWidth;

  // Never expand beyond the usable display area. In that case the renderer
  // keeps the panel collapsed instead of squeezing the chat into the gap.
  if (nextWidth > workArea.width) return false;

  const requestedX = request.side === "left"
    ? currentBounds.x - additionalWidth
    : currentBounds.x;
  const minX = workArea.x;
  const maxX = workArea.x + workArea.width - nextWidth;
  const nextX = Math.max(minX, Math.min(requestedX, maxX));

  mainWindow.setBounds({
    ...currentBounds,
    x: nextX,
    width: nextWidth,
  }, true);
  return true;
});

ipcMain.handle("inno-window-width-capacity", (event, side) => {
  if (!isWindowExpansionSide(side)
    || !mainWindow
    || mainWindow.isDestroyed()
    || event.sender !== mainWindow.webContents) {
    return 0;
  }

  const currentBounds = mainWindow.getBounds();
  const display = screen.getDisplayMatching(currentBounds);
  const workArea = display.workArea;
  const capacity = side === "left"
    ? currentBounds.x - workArea.x
    : workArea.x + workArea.width - (currentBounds.x + currentBounds.width);
  return Math.max(0, Math.min(MAX_WINDOW_EXPANSION, Math.floor(capacity)));
});

// ── Loading 窗口（服务启动期间显示） ────────────────────────────────────────
function openLoadingWindow() {
  if (loadingWindow && !loadingWindow.isDestroyed()) return;
  loadingWindow = new BrowserWindow({
    icon: resolveTrayIconPath({ isDev, resourcesPath: process.resourcesPath, moduleDir: __dirname }),
    width: 400,
    height: 280,
    resizable: false,
    frame: false,
    backgroundColor: "#0b1029",
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  loadingWindow.loadFile(join(__dirname, "loading.html"));
  loadingWindow.on("closed", () => { loadingWindow = null; });
}

function closeLoadingWindow() {
  if (loadingWindow && !loadingWindow.isDestroyed()) loadingWindow.close();
  loadingWindow = null;
}

// ── 主窗口 ────────────────────────────────────────────────────────────────────
function getConfiguredCloseBehavior() {
  return readCloseBehavior({ config: readConfigSafe(), uiState: readUiState() });
}

async function rememberCloseBehavior(closeBehavior) {
  try {
    const response = await fetch("http://127.0.0.1:" + serverPort + "/api/settings/close-behavior", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ closeBehavior }),
    });
    if (!response.ok) throw new Error("settings request failed with status " + response.status);
    // The backend owns config.json, so the stored value is the proof. A 200 that
    // did not persist the preference would make the next close ask again.
    const saved = readConfigSafe()?.ui?.closeBehavior;
    if (saved === closeBehavior) {
      // The backend persisted it; a fallback override from an earlier failed
      // save must not mask it any more.
      writeUiState({ closeBehavior: undefined, closeBehaviorBase: undefined });
      return;
    }
    throw new Error("settings response did not persist the preference");
  } catch (error) {
    // When the backend is already stopping, the preference is kept in the
    // main-owned ui-state file instead of reopening the config file for a
    // second writer. `closeBehaviorBase` records the config value this override
    // replaces, so a later settings-page change in config.json still wins.
    const current = readConfigSafe()?.ui?.closeBehavior;
    writeUiState({
      closeBehavior,
      closeBehaviorBase: current === "hide" || current === "quit" || current === "ask" ? current : "ask",
    });
    console.warn("[window] close preference kept in ui-state", error?.message ?? error);
  }
}

function quitApplication() {
  if (isQuitting) return;
  isQuitting = true;
  console.log("[lifecycle] quit requested");
  // If called from the window's `close` event, wait until the current event
  // finishes before asking Electron to close the window again.
  setImmediate(() => app.quit());
}

/**
 * Probe a port on 127.0.0.1 to match apps/learning-agent/src/server.ts and
 * portIsFree(). Probing without a host binds [::] on Windows, which misses an
 * IPv4-only listener on 127.0.0.1 and causes server.js to collide on startup.
 */
function probePort(port) {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(port, "127.0.0.1", () => {
      const address = probe.address();
      const selectedPort = address && typeof address === "object" ? address.port : port;
      probe.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(selectedPort);
      });
    });
  });
}

/**
 * Keep the conventional port when possible, but let the desktop app coexist
 * with a separately started dev server, Docker container, or another install.
 */
async function selectServerPort() {
  try {
    return await probePort(DEFAULT_PORT);
  } catch (error) {
    if (error?.code !== "EADDRINUSE") throw error;
    const fallbackPort = await probePort(0);
    console.warn(`[server] port ${DEFAULT_PORT} is busy; using port ${fallbackPort}`);
    return fallbackPort;
  }
}

async function askCloseBehavior() {
  if (isCloseDialogOpen || !mainWindow || mainWindow.isDestroyed()) return;
  isCloseDialogOpen = true;

  try {
    const result = await dialog.showMessageBox(mainWindow, {
      type: "question",
      title: closeDialogCopy.title,
      message: closeDialogCopy.message,
      detail: closeDialogCopy.detail,
      buttons: [closeDialogCopy.buttons.hide, closeDialogCopy.buttons.quit, closeDialogCopy.buttons.cancel],
      defaultId: 0,
      cancelId: 2,
      checkboxLabel: closeDialogCopy.remember,
      noLink: true,
    });

    if (!mainWindow || mainWindow.isDestroyed()) return;
    const selectedBehavior = result.response === 0 ? "hide" : result.response === 1 ? "quit" : null;
    if (!selectedBehavior) return;
    if (result.checkboxChecked) await rememberCloseBehavior(selectedBehavior);

    if (selectedBehavior === "hide") {
      mainWindow.hide();
    } else {
      quitApplication();
    }
  } catch (error) {
    console.warn("[window] close confirmation failed", error);
  } finally {
    isCloseDialogOpen = false;
  }
}

/** Restore the last window rectangle, pulled back onto a visible display. */
function restoredWindowBounds() {
  const fallback = { width: 1200, height: 800 };
  const stored = readUiState().windowBounds;
  let workAreas = [{ x: 0, y: 0, ...fallback }];
  try {
    workAreas = screen.getAllDisplays().map((display) => display.workArea);
  } catch { /* no display information: the fallback is enough */ }
  return clampWindowBounds(stored ?? {}, workAreas, fallback);
}

function showMainWindow() {
  if (!isBackendReadyNow()) {
    // E5.3-A-R1 (P2) / E5.3-A-R2 (P1-01): every entry point (tray,
    // second-instance, activate, search) goes through here. Before the backend
    // is ready, or after the backend exited / is restarting / lost ownership,
    // the only window allowed is the loading screen — an existing main window
    // from an invalid generation is not restored or focused.
    openLoadingWindow();
    return false;
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return true;
  }
  return openMainWindow();
}

function openMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) { mainWindow.focus(); return true; }
  if (!isBackendReadyNow()) {
    // A stale caller from an earlier generation must not load the localhost URL.
    openLoadingWindow();
    return false;
  }
  const expected = {
    generation: backendGeneration,
    port: serverPort,
    child: serverProcess,
    pid: serverProcess.pid,
  };
  hasOpenedMainWindow = true;

  const bounds = restoredWindowBounds();

  mainWindow = new BrowserWindow({
    icon: resolveTrayIconPath({ isDev, resourcesPath: process.resourcesPath, moduleDir: __dirname }),
    ...bounds,
    // Match the 560px chat minimum plus the persistent 52px desktop rail.
    // The old native 800px floor blocked shrinking before renderer layout ran.
    minWidth: 612,
    minHeight: 600,
    title: "知屿",
    // Keep the macOS traffic lights, but let the renderer own the area below
    // them so the app no longer gets the separate native title-bar strip.
    titleBarStyle: process.platform === "darwin" ? "hidden" : undefined,
    trafficLightPosition: process.platform === "darwin" ? { x: 16, y: 18 } : undefined,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#202020" : "#f8fafd",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: join(__dirname, "preload.cjs"),
      zoomFactor: 1,
    },
  });

  mainWindow.on("enter-full-screen", () => {
    windowResize = null;
    if (!mainWindow?.isDestroyed()) mainWindow?.webContents.send("inno-full-screen-change", true);
  });
  mainWindow.on("blur", () => { windowResize = null; });
  mainWindow.on("maximize", () => { windowResize = null; });
  mainWindow.webContents.on("render-process-gone", () => { windowResize = null; });
  mainWindow.webContents.on("did-start-loading", () => { windowResize = null; });
  mainWindow.on("leave-full-screen", () => {
    if (!mainWindow?.isDestroyed()) mainWindow?.webContents.send("inno-full-screen-change", false);
  });

  // Final synchronous gate right before the only localhost load in this file:
  // the same generation, child reference, pid and port must still be current.
  if (backendGeneration !== expected.generation || serverPort !== expected.port
    || serverProcess !== expected.child || serverProcess.pid !== expected.pid
    || childHasExited(serverProcess) || !isBackendReadyNow()) {
    try {
      if (typeof mainWindow.destroy === "function") mainWindow.destroy();
      else mainWindow.close();
    } catch { /* already gone */ }
    mainWindow = null;
    hasOpenedMainWindow = false;
    openLoadingWindow();
    return false;
  }
  mainWindow.loadURL(`http://127.0.0.1:${expected.port}`);
  markStartup("T11");

  // Chromium remembers per-origin page zoom. Reset it for the local app so a
  // previous Ctrl +/- does not compound Windows display scaling on restart.
  mainWindow.webContents.on("did-finish-load", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.setZoomFactor(1);
    }
    sendPendingSearchNavigation();
  });
  bindSearchShortcut(mainWindow);

  // 原生右键菜单：Electron 默认不弹出系统菜单，这里补上文本编辑的基础项。
  mainWindow.webContents.on("context-menu", (event, params) => {
    /** @type {import("electron").MenuItemConstructorOptions[]} */
    const items = [];
    if (params.selectionText) {
      items.push({ role: "cut", label: "剪切", enabled: params.isEditable });
      items.push({ role: "copy", label: "复制" });
    }
    if (params.isEditable) {
      items.push({ role: "paste", label: "粘贴" });
      items.push({ role: "selectAll", label: "全选" });
    }
    if (items.length === 0) return;
    const menu = Menu.buildFromTemplate(items);
    menu.popup({ window: mainWindow });
  });

  // 关闭 loading 窗口
  closeLoadingWindow();

  // 关闭按钮的行为由跨平台设置决定：询问、隐藏窗口或退出应用。
  mainWindow.on("close", (event) => {
    if (isQuitting || tearingDownForRestart) return;

    const behavior = getConfiguredCloseBehavior();
    if (behavior === "hide") {
      event.preventDefault();
      mainWindow.hide();
    } else if (behavior === "ask") {
      event.preventDefault();
      void askCloseBehavior();
    } else {
      event.preventDefault();
      quitApplication();
    }
  });
  mainWindow.on("close", () => {
    // Persist the rectangle before the window object goes away, so the next
    // launch reopens where the learner left it (clamped to the displays then).
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) return;
    try { writeUiState({ windowBounds: mainWindow.getNormalBounds?.() ?? mainWindow.getBounds() }); }
    catch { /* bounds are a convenience, never a hard failure */ }
  });
  mainWindow.on("closed", () => { windowResize = null; mainWindow = null; });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // Only http(s) may leave the app — file://, smb:// and custom schemes
    // handed to shell.openExternal can trigger OS-level handlers.
    try {
      const protocol = new URL(url).protocol;
      if (protocol === "https:" || protocol === "http:") {
        shell.openExternal(url);
      }
    } catch {
      // unparseable URL — deny
    }
    return { action: "deny" };
  });
}

// ── 启动后端服务器 ────────────────────────────────────────────────────────────
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Resolve the workspace for this launch via the single owner module.
 * Diagnostics log categories and error codes only — never full paths or user
 * names.
 */
function resolveWorkspaceForLaunch() {
  if (sandboxPlan) {
    console.log("[workspace] source=sandbox fallback=false");
    return { workspaceDir: sandboxPlan.workspace, source: "sandbox", unavailable: false };
  }
  let documentsDir = null;
  let documentsError = null;
  try {
    documentsDir = app.getPath("documents");
  } catch (error) {
    documentsError = error instanceof Error ? error.message : String(error);
  }
  const uiState = readUiState();
  const previousChoice = uiState && typeof uiState.workspace === "object" && uiState.workspace !== null
    ? uiState.workspace
    : null;
  const customDir = (process.env.INNO_DESKTOP_WORKSPACE_DIR ?? process.env.INNO_WORKSPACE_DIR ?? "").trim() || null;
  // A writable candidate can still conflict with the existing session registry.
  // Pin it only after this generation's backend has accepted the same root.
  let pendingChoice = null;
  const result = selectDesktopWorkspace({
    userDataDir: innoHome,
    documentsDir,
    documentsError,
    customDir,
    previousChoice,
    forbiddenRoots: [app.getAppPath(), process.resourcesPath, dirname(process.execPath), process.cwd()],
    homeDir: homedir(),
    persist: (choice) => { pendingChoice = choice; },
  });
  const fallback = result.source === "user_data_fallback";
  console.log("[workspace] source=" + result.source
    + " fallback=" + (fallback ? "true" : "false")
    + (result.documentsRejectedReason ? " reason=" + result.documentsRejectedReason : "")
    + (result.documentsErrorCode ? " documents_error_code=" + result.documentsErrorCode : "")
    + (result.errorCode ? " error_code=" + result.errorCode : "")
    + (result.stage ? " stage=" + result.stage : ""));
  return {
    workspaceDir: result.workspaceDir,
    pendingChoice,
    source: result.source,
    unavailable: !result.workspaceDir,
  };
}

/**
 * Is the backend *this shell spawned* ready?
 *
 * Ownership is decided by the health payload: it must carry this launch's token
 * and the pid of our own child. Business readiness then needs a 200 with a real
 * shape from /api/settings *and* from the course list, which is the smallest
 * read that exercises the on-disk store rather than just the in-memory config.
 */
function childIsAlive(child = serverProcess) {
  return Boolean(child) && serverProcess === child && !childHasExited(child);
}

/**
 * Probe the child of one specific startup generation.
 *
 * The probe is bound to (generation, child, port) and re-checked by the caller
 * before and after it resolves, so a delayed answer about a previous child or
 * a previous port can never mark the current generation ready.
 */
async function probeBackend(generation, child, port, identityToken) {
  return probeOwnedBackend({
    port,
    expectedToken: identityToken,
    expectedPid: child?.pid,
    // Name the function explicitly (the old shorthand `isChildAlive` was an
    // undefined binding, TS18004): a ReferenceError here used to be swallowed
    // by the readiness catch and turned into a silent 60-second hang.
    isChildAlive: () => childIsAlive(child) && backendGeneration === generation && serverPort === port,
    onStage: (stage) => {
      if (stage === "health") markStartup("T07");
      else if (stage === "settings") markStartup("T09");
      else if (stage === "courses") markStartup("T10");
    },
  });
}

async function waitForReady(generation, child, port, identityToken) {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  // A previous generation or a previous port invalidates the loop; an exit of
  // this child is reported as such (a restart also bumps the generation).
  const stale = () => backendGeneration !== generation || serverPort !== port;
  while (Date.now() < deadline) {
    if (isQuitting || stale()) return { ok: false, reason: "aborted" };
    if (childHasExited(child)) {
      return { ok: false, reason: "exited", code: child.exitCode, signal: child.signalCode };
    }
    if (serverProcess !== child) return { ok: false, reason: "aborted" };
    let result;
    try {
      result = await probeBackend(generation, child, port, identityToken);
    } catch (error) {
      // A thrown probe is a defect in this process, not a slow backend. Retrying
      // it for 60s is exactly how a ReferenceError used to hide: surface it.
      console.error("[server] readiness probe failed: " + (error && error.stack ? error.stack : error));
      return { ok: false, reason: "unusable", detail: "probe_threw" };
    }
    // The probe awaited I/O: re-check identity before trusting its answer.
    if (stale()) return { ok: false, reason: "aborted" };
    if (isQuitting) return { ok: false, reason: "aborted" };
    if (childHasExited(child)) {
      return { ok: false, reason: "exited", code: child.exitCode, signal: child.signalCode };
    }
    if (serverProcess !== child) return { ok: false, reason: "aborted" };
    if (result.state === "ready") {
      if (result.backendPid !== child.pid) {
        return { ok: false, reason: "foreign", detail: "pid_mismatch" };
      }
      ownedBackendPid = result.backendPid;
      readiness = { state: "ready", generation, port, pid: child.pid, reason: "ready" };
      console.log("[server] ready pid=" + ownedBackendPid + " port=" + port + " generation=" + generation);
      return { ok: true };
    }
    if (result.state === "foreign" || result.state === "failed") {
      return {
        ok: false,
        reason: result.state === "foreign" ? "foreign" : "unusable",
        detail: result.reason,
      };
    }
    await sleep(300);
  }
  return { ok: false, reason: "timeout" };
}

async function reportStartupFailure(message) {
  if (isQuitting || startupFailureVisible) return;
  startupFailureVisible = true;
  closeLoadingWindow();
  let response = 2;
  try {
    const result = await dialog.showMessageBox({
      type: "error",
      title: "知屿启动失败",
      message: "本地学习服务未能启动",
      detail: `${message}\n\n日志目录：${logsDir}`,
      buttons: ["重试", "打开日志目录", "退出应用"],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    response = result.response;
  } catch (error) {
    console.warn("[server] failure dialog unavailable", error);
  }
  startupFailureVisible = false;
  if (response === 0) {
    restartServer();
    return;
  }
  if (response === 1) {
    mkdirSync(logsDir, { recursive: true });
    void shell.openPath(logsDir);
    return;
  }
  quitApplication();
}

function portIsFree(port) {
  return new Promise((free) => {
    const probe = createNetServer();
    probe.once("error", () => free(false));
    try {
      probe.listen(port, "127.0.0.1", () => probe.close(() => free(true)));
    } catch {
      free(false);
    }
  });
}

async function waitForPortRelease(port, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await portIsFree(port)) return true;
    await sleep(100);
  }
  return false;
}

// E5.3-A-R1 (P3): a stop has to be *graceful* to count as clean. On Windows
// child.kill() terminates the process immediately (no signal handler runs), so
// the shell asks the child to shut down through its own graceful path — a
// token-authenticated loopback request, sent only after /health proved the
// listener is this exact child — and waits for the real `exit` event. A forced
// kill is only an escalation, is reported as its own outcome, and is itself
// followed by waiting for the exit and checking the port.
const SHUTDOWN_ASK_TIMEOUT_MS = 1500;
const SHUTDOWN_GRACE_TIMEOUT_MS = 4000;
const SHUTDOWN_KILL_WAIT_MS = 2000;
const PORT_RELEASE_WAIT_MS = 1500;
// Last-resort bound for the whole quit path; reaching it is a defect, not clean.
const SHUTDOWN_WATCHDOG_MS = SHUTDOWN_TIMEOUT_MS + 6000;

function waitForChildExit(child, timeoutMs) {
  if (childHasExited(child)) return Promise.resolve(true);
  return new Promise((resolveExit) => {
    let done = false;
    let timer = null;
    const finish = (exited) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      try { child.removeListener?.("exit", onExit); } catch { /* ignore */ }
      resolveExit(exited);
    };
    const onExit = () => finish(true);
    timer = setTimeout(() => finish(childHasExited(child)), timeoutMs);
    if (typeof timer.unref === "function") timer.unref();
    child.once("exit", onExit);
  });
}

/**
 * Ask the child to run its own graceful shutdown (stop accepting new work,
 * close connections, drain tracked writes, release resources, exit 0).
 *
 * Delegates to the single production client `requestDesktopShutdown`
 * (electron/shutdown-client.js, node:http — never global fetch, whose Undici
 * adds `Sec-Fetch-Mode: cors` that the backend deliberately rejects). The
 * client re-checks the target identity before /health and again right before
 * the privileged POST: the same child reference, pid, port and credential
 * generation must still be current.
 */
async function askBackendToShutDown(port, childPid, credentials) {
  if (!credentials || credentials.port !== port || !credentials.identityToken || !credentials.shutdownToken) {
    return { ok: false, reason: "no_credentials" };
  }
  const child = serverProcess;
  return requestDesktopShutdown({
    port,
    expectedPid: childPid,
    expectedIdentityToken: credentials.identityToken,
    shutdownToken: credentials.shutdownToken,
    timeoutMs: SHUTDOWN_ASK_TIMEOUT_MS,
    isStillCurrent: () => Boolean(child)
      && serverProcess === child
      && child.pid === childPid
      && serverPort === port
      && childCredentials.get(child) === credentials
      && !childHasExited(child),
  });
}

/**
 * Which non-clean outcome a failed shutdown request maps to:
 * - identity / reachability / target-change failures mean ownership could not
 *   be proven or the child changed underneath us → `ownership-unknown`;
 * - the child was proven ours but did not accept/confirm the request
 *   (404, unconfirmed 202, timeout, redirect, dropped connection) →
 *   `shutdown-not-accepted`.
 */
function stopFailureOutcome(reason) {
  if (reason === "stale_target" || reason === "identity_mismatch" || reason === "no_credentials"
    || reason === "invalid_port" || reason === "invalid_pid" || reason === "invalid_timeout"
    || reason.startsWith("health_")) {
    return "ownership-unknown";
  }
  return "shutdown-not-accepted";
}

async function doStopServerProcess(child, port) {
  const startedAt = Date.now();
  const pid = child.pid;
  const credentials = childCredentials.get(child) ?? null;
  const finish = (outcome, extra = {}) => {
    // Identity is kept until exit is confirmed; only then is the reference
    // released, so a failed kill never pretends the child is gone.
    if (childHasExited(child)) {
      serverProcess = null;
      ownedBackendPid = null;
    }
    const elapsedMs = Date.now() - startedAt;
    const portReleasedText = extra.portReleased === undefined ? "" : (extra.portReleased ? " port=released" : " port=STILL LISTENING");
    const clean = outcome === "clean" ? " (clean)" : " (NOT clean)";
    console.log(`[lifecycle] backend stop outcome=${outcome}${clean} elapsed=${elapsedMs}ms${extra.reason ? " reason=" + extra.reason : ""}${portReleasedText}`);
    return { outcome, elapsedMs, pid, ...extra };
  };

  if (childHasExited(child)) {
    const portReleased = await waitForPortRelease(port, PORT_RELEASE_WAIT_MS);
    return finish("not-running", { portReleased, exitCode: child.exitCode, signal: child.signalCode });
  }

  const asked = await askBackendToShutDown(port, pid, credentials);
  if (!asked.ok) {
    // The listener could not be proven to be this child (or did not accept the
    // request), so a graceful stop is impossible. Never signal a listener that
    // is not ours — the handle we hold is our own child, so only it is killed.
    try { child.kill(); } catch { /* already gone */ }
    const exited = await waitForChildExit(child, SHUTDOWN_KILL_WAIT_MS);
    if (!exited) return finish("kill-failed", { reason: asked.reason, forced: true, portReleased: false });
    const portReleased = await waitForPortRelease(port, PORT_RELEASE_WAIT_MS);
    return finish(stopFailureOutcome(asked.reason), {
      reason: asked.reason, forced: true, portReleased,
      exitCode: child.exitCode, signal: child.signalCode,
    });
  }

  // Graceful request accepted: wait for the real exit event.
  const exited = await waitForChildExit(child, SHUTDOWN_GRACE_TIMEOUT_MS);
  if (exited) {
    const portReleased = await waitForPortRelease(port, PORT_RELEASE_WAIT_MS);
    // The backend's exit code is part of the contract: 0 only when its own
    // graceful shutdown completed (listener closed without error, no forced
    // connection cut, cleanup ok, tracked writes drained). Any other code —
    // even with the port released — is a distinct non-clean outcome.
    const verdict = classifyBackendShutdown({
      exitCode: child.exitCode,
      signalCode: child.signalCode,
      portReleased,
    });
    return finish(verdict.outcome, {
      reason: verdict.reason, clean: verdict.clean,
      exitCode: child.exitCode, signal: child.signalCode, portReleased, forced: false,
    });
  }

  // No exit within the parent's grace bound: escalate, then still wait for the
  // real exit. Even if the child then exits with code 0, the parent's own
  // timeout means this is NOT a clean shutdown.
  try { child.kill("SIGKILL"); } catch { /* already gone */ }
  const killed = await waitForChildExit(child, SHUTDOWN_KILL_WAIT_MS);
  if (!killed) return finish("kill-failed", { reason: "timeout", forced: true, portReleased: false });
  const portReleased = await waitForPortRelease(port, PORT_RELEASE_WAIT_MS);
  return finish(portReleased ? "force-killed" : "port-still-listening", {
    reason: "grace_timeout", forced: true, portReleased,
    exitCode: child.exitCode, signal: child.signalCode,
  });
}

let stopInFlight = null;

/** Idempotent: concurrent callers share the one stop attempt. */
function stopServerProcess() {
  if (stopInFlight) return stopInFlight;
  const child = serverProcess;
  if (!child) return Promise.resolve({ outcome: "not-running", elapsedMs: 0, pid: null });
  const port = serverPort;
  stopInFlight = doStopServerProcess(child, port)
    .catch((error) => {
      console.error("[lifecycle] stop failed: " + (error && error.stack ? error.stack : error));
      return { outcome: "stop-error", elapsedMs: 0, pid: child.pid, error: error instanceof Error ? error.message : String(error) };
    })
    .finally(() => { stopInFlight = null; });
  return stopInFlight;
}

let serverOutput = "";

async function startServer() {
  if (readyInFlight || isQuitting) return;
  // E5.3-A-R2 (P0-02): never start a second backend while the previous child
  // is still alive (e.g. kill-failed / stop-error). Two backends against one
  // data directory is exactly what the single-writer rule forbids.
  if (serverProcess && !childHasExited(serverProcess)) {
    console.error("[server] refusing to start: previous backend child is still running (outcome not confirmed)");
    return;
  }
  readyInFlight = true;
  const generation = backendGeneration + 1;
  backendGeneration = generation;
  readiness = { state: "starting", generation, port: serverPort, pid: null, reason: "starting" };

  const appendServerOutput = (chunk) => {
    serverOutput = `${serverOutput}${chunk.toString()}`.slice(-8000);
  };

  let port;
  try {
    port = await selectServerPort();
  } catch (error) {
    readyInFlight = false;
    if (backendGeneration === generation) readiness = { state: "failed", generation, port: serverPort, pid: null, reason: "port" };
    await reportStartupFailure(`无法为本地服务分配端口：${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  if (isQuitting || backendGeneration !== generation) { readyInFlight = false; return; }
  serverPort = port;
  readiness = { state: "starting", generation, port, pid: null, reason: "starting" };

  let script;
  try {
    script = resolveDesktopServerScript({ isDev, appPath: app.getAppPath(), moduleDir: __dirname });
  } catch (error) {
    readyInFlight = false;
    if (backendGeneration === generation) readiness = { state: "failed", generation, port, pid: null, reason: "script" };
    await reportStartupFailure(error instanceof Error ? error.message : String(error));
    return;
  }

  // E5.3-A-R2.2 (P0-01): the desktop workspace is chosen once here by the
  // single owner `selectDesktopWorkspace` — Documents only when it is a safe,
  // real, writable parent (never a drive root/relative/UNC/link), otherwise
  // `<userData>/workspace`. The chosen path is handed to the backend through
  // INNO_WORKSPACE_DIR; the backend does not choose a second path.
  const workspaceChoice = resolveWorkspaceForLaunch();
  markStartup("T03", { source: workspaceChoice.source, unavailable: Boolean(workspaceChoice.unavailable) });
  const workspaceDir = workspaceChoice.workspaceDir ?? join(innoHome, "workspace");

  // Fresh secrets for this generation only: the identity token is echoed by
  // /health (non-privileged), the shutdown token authorizes the graceful
  // shutdown request and is never exposed anywhere.
  const identityToken = randomBytes(16).toString("hex");
  const shutdownToken = randomBytes(24).toString("hex");

  // A sandbox run gives the child a strict whitelist: no API keys, no proxy
  // credentials and no model configuration inherited from the operator's shell,
  // and every writable location (TEMP/TMP/HOME/USERPROFILE/APPDATA/LOCALAPPDATA)
  // is redirected under the approved root.
  const backendEnv = sandboxPlan
    ? buildSandboxEnvironment(sandboxPlan, process.env)
    : { ...process.env };

  let child;
  try {
    child = spawn(process.execPath, [script, "--server", "--port", String(port)], {
      cwd: innoHome,
      // No console window on Windows: the child is a background service.
      windowsHide: true,
      // INNO_DESKTOP marks the desktop (Electron) runtime: gates desktop-only
      // capabilities like computer-use and the shutdown route. INNO_RUNTIME_TOKEN
      // is the identity proof; INNO_SHUTDOWN_TOKEN is the private shutdown
      // credential (never in /health, logs, URLs or files).
      env: {
        ...backendEnv,
        ELECTRON_RUN_AS_NODE: "1",
        INNO_DESKTOP: "1",
        INNO_HOME: innoHome,
        INNO_CONFIG_DIR: configDir,
        INNO_CONFIG_FILE: configPath,
        INNO_DATA_DIR: dataDir,
        INNO_SKILLS_DIR: skillsDir,
        INNO_WORKSPACE_DIR: workspaceDir,
        INNO_WORKSPACE_SOURCE: workspaceChoice.source,
        INNO_WORKSPACE_UNAVAILABLE: workspaceChoice.unavailable ? "1" : "0",
        INNO_PORT: String(port),
        INNO_DESKTOP_START_MS: String(startupStartMs),
        INNO_DESKTOP_SHUTDOWN_TIMEOUT_MS: String(SHUTDOWN_GRACE_TIMEOUT_MS),
        INNO_RUNTIME_TOKEN: identityToken,
        INNO_SHUTDOWN_TOKEN: shutdownToken,
        ...(app.isPackaged ? { INNO_BUNDLED_TOOLS_DIR: process.resourcesPath } : {}),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    readyInFlight = false;
    if (backendGeneration === generation) readiness = { state: "failed", generation, port, pid: null, reason: "spawn" };
    await reportStartupFailure(`无法启动本地服务进程：${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  serverProcess = child;
  childCredentials.set(child, { generation, port, identityToken, shutdownToken });
  markStartup("T04");

  if (child.stdout) {
    child.stdout.on("data", (d) => {
      appendServerOutput(d);
      console.log("[server]", d.toString());
    });
  }
  if (child.stderr) {
    child.stderr.on("data", (d) => {
      appendServerOutput(d);
      console.error("[server]", d.toString());
    });
  }
  child.on("error", (error) => {
    appendServerOutput(error.stack || error.message);
    const errorCode = /** @type {NodeJS.ErrnoException} */ (error)?.code ?? "unknown";
    console.error("[server] child process error code=" + errorCode);
  });
  child.on("exit", (code, signal) => {
    // Any exit invalidates readiness for this generation immediately; a stale
    // probe answer must never mark it ready again. Windows opened against this
    // generation (search window, pending navigation) are dropped too.
    if (readiness.generation === generation && readiness.state !== "failed") {
      readiness = { state: "failed", generation, port, pid: null, reason: "exited" };
    }
    if (searchWindowGeneration === generation) closeSearchWindowForInvalidation();
    childCredentials.delete(child);
    if (isQuitting) return;
    if (serverProcess === child) { serverProcess = null; ownedBackendPid = null; }
    // The readiness loop reports the failure with the accurate reason; an exit
    // after the window is open is reported here exactly once. An exit caused by
    // our own stop attempt (e.g. after a foreign listener was detected) must
    // not replace the specific reason with a generic "terminated" dialog.
    if (!readyInFlight && !stopInFlight) {
      void reportStartupFailure(
        code !== null && code !== 0
          ? `本地服务进程以代码 ${code} 退出。`
          : signal
            ? `本地服务进程被信号 ${signal} 终止。`
            : "本地服务进程已停止。",
      );
    }
  });

  const ready = await waitForReady(generation, child, port, identityToken);
  readyInFlight = false;
  if (isQuitting || backendGeneration !== generation) return;
  if (ready.ok) {
    openMainWindow();
    if (workspaceChoice.pendingChoice) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/api/workspace/status`, {
          signal: AbortSignal.timeout(2000), redirect: "error",
        });
        const status = response.ok ? await response.json() : null;
        if (status?.available === true && !status.reason && status.source === workspaceChoice.source
            && !isQuitting && backendGeneration === generation && serverPort === port && childIsAlive(child)) {
          writeUiState({ workspace: workspaceChoice.pendingChoice });
        }
      } catch { /* Status is optional. Keep the previous choice on failure. */ }
    }
    return;
  }
  if (ready.reason === "aborted") return;
  if (ready.reason === "foreign" || ready.reason === "unusable") {
    // The port belongs to another process, or our own child answered wrongly.
    // Stop our child (if any) so nothing keeps the data directory, and never
    // open a window onto a service that cannot serve the app.
    console.error("[server] not usable: " + (ready.detail ?? ready.reason));
    await stopServerProcess();
    await reportStartupFailure(describeReadinessFailure(ready.detail ?? ""));
    return;
  }
  const tail = serverOutput.trim();
  console.error("[server] startup failed reason=" + (ready.reason ?? "unknown") + (ready.detail ? " detail=" + ready.detail : "") + (ready.code !== undefined ? " code=" + ready.code : ""));
  await reportStartupFailure(
    ready.reason === "timeout"
      ? "本地服务在 60 秒内未能就绪。"
      : "本地服务启动后立即退出（代码 " + (ready.code ?? "未知") + "）。" + (tail ? "\n\n" + tail.slice(-1500) : ""),
  );
}

function restartServer() {
  if (isQuitting) return;
  // The old readiness is void from this instant: a second-instance / tray click
  // while restarting must not reopen a window on the old backend or port.
  invalidateReadiness("restart");
  openLoadingWindow();
  if (mainWindow && !mainWindow.isDestroyed()) {
    tearingDownForRestart = true;
    try {
      if (typeof mainWindow.destroy === "function") mainWindow.destroy();
      else mainWindow.close();
    } catch { /* already gone */ }
    tearingDownForRestart = false;
    mainWindow = null;
  }
  void stopServerProcess().then((result) => {
    // E5.3-A-R2 (P1-01/P0-02): only a confirmed exit may be followed by a new
    // backend. kill-failed / stop-error / unknown ownership keep the old child
    // (if any) alive and must never start a second backend on the same data.
    const confirmedGone = result.outcome !== "kill-failed" && result.outcome !== "stop-error";
    if (!confirmedGone) {
      console.error("[lifecycle] restart aborted: previous backend was not confirmed stopped (outcome=" + result.outcome + ")");
      void reportStartupFailure("无法停止旧的本地服务进程，已取消重启，避免两个后端同时访问同一数据目录。");
      return;
    }
    if (isQuitting) return;
    startServer();
  });
}

// ── 托盘 ──────────────────────────────────────────────────────────────────────
function createTray() {
  if (tray && typeof tray.isDestroyed === "function" && !tray.isDestroyed()) return;
  const iconPath = resolveTrayIconPath({ isDev, resourcesPath: process.resourcesPath, moduleDir: __dirname });
  const image = nativeImage.createFromPath(iconPath);
  if (!image || (typeof image.isEmpty === "function" && image.isEmpty())) {
    // An empty tray icon is worse than none: it is a blank square nobody can
    // identify. The window and start-menu shortcuts still work.
    console.warn(`[tray] icon not found at ${iconPath}; tray is disabled`);
    return;
  }
  tray = new Tray(image);
  tray.setToolTip("知屿");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "打开知屿", click: showMainWindow },
      { type: "separator" },
      { label: "退出知屿", click: () => quitApplication() },
    ]),
  );
  tray.on("click", showMainWindow);
}

// ── Alpha (My Learning Agent) → LearnSpace 一次性校验迁移 ──────────────────
async function offerAlphaMigration() {
  // Recover any interrupted migration journal before classifying or booting.
  try {
    const recovery = await recoverInterruptedMigration({ targetHome: innoHome });
    if (recovery.action !== "none") {
      console.log("[migration] recovery=" + recovery.action);
    }
    if (recovery.action === "already_migrated" || recovery.action === "recovered_commit") {
      return true;
    }
  } catch (error) {
    console.warn("[migration] recovery failed", error?.code ?? "unknown");
    return false;
  }

  // In sandbox mode never probe real %APPDATA%\My Learning Agent.
  const sourceHome = sandboxPlan
    ? sandboxPlan.legacyUserData
    : app.isPackaged
      ? join(dirname(innoHome), LEGACY_ALPHA_HOME_DIR_NAME)
      : null;
  if (!sourceHome) return false;

  let inspection;
  try {
    inspection = await inspectAlphaMigration({ sourceHome, targetHome: innoHome });
  } catch (error) {
    console.warn("[migration] inspect failed", error?.code ?? "unknown");
    return false;
  }

  if (inspection.state === "already_migrated") return true;
  if (inspection.state !== "ready_to_offer") {
    if (inspection.state === "conflict" || inspection.state === "unsafe_path") {
      console.warn("[migration] skipped state=" + inspection.state + (inspection.reason ? " reason=" + inspection.reason : ""));
    }
    return false;
  }

  let choice = 1;
  try {
    const result = await dialog.showMessageBox({
      type: "question",
      title: "发现旧版 My Learning Agent 数据",
      message: "检测到旧版 My Learning Agent 的学习数据",
      detail: "知屿可以将课程、教材资料、学习记录、技能与模型配置只读复制到新目录，原目录保持完全不动。\n\n说明：\n• 浏览器本地主题与语言偏好需在新版重新设置；\n• 若存在系统加密凭据，可能需要重新输入；\n• 迁移校验通过并在知屿确认课程完整后，您可手动卸载旧版“My Learning Agent”。",
      buttons: ["迁移旧版数据", "全新开始（暂不迁移）"],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    choice = result.response;
  } catch {
    return false;
  }
  if (choice !== 0) return false;

  while (true) {
    try {
      const outcome = await runAlphaMigration({ sourceHome, targetHome: innoHome });
      if (outcome.migrated) {
        console.log("[migration] completed files=" + outcome.marker.fileCount + " courses=" + outcome.marker.summary.courses);
        return true;
      }
      if (outcome.reason === "locked") {
        let retry = 1;
        try {
          const res = await dialog.showMessageBox({
            type: "warning",
            title: "旧版应用仍在运行或文件被锁定",
            message: "请先退出旧版 My Learning Agent 后重试",
            detail: "检测到旧版进程仍在运行或数据目录存在锁文件。为确保数据一致，迁移已暂停，未修改任何文件。",
            buttons: ["重试", "取消（退出）"],
            defaultId: 0,
            cancelId: 1,
            noLink: true,
          });
          retry = res.response;
        } catch {
          quitApplication();
          return false;
        }
        if (retry === 0) continue;
        quitApplication();
        return false;
      }
      console.warn("[migration] not completed reason=" + outcome.reason);
      return false;
    } catch (error) {
      console.error("[migration] failed code=" + (error?.code ?? "unknown"));
      try {
        await dialog.showMessageBox({
          type: "error",
          title: "数据迁移失败",
          message: "无法完成从旧版 My Learning Agent 的数据迁移",
          detail: "原目录未受任何影响。请检查磁盘空间与目录权限后重试。\n错误代码：" + (error?.code ?? "unknown"),
          buttons: ["确定"],
          noLink: true,
        });
      } catch { /* ignore */ }
      return false;
    }
  }
}

// ── 旧数据导入（复制，不移动、不覆盖） ────────────────────────────────────────
async function offerLegacyImport() {
  if (!app.isPackaged) return;
  // A sandbox run must not even look at the real legacy home.
  if (sandboxPlan) return;
  // Mutually exclusive with Alpha → LearnSpace migration.
  if (existsSync(join(innoHome, MIGRATION_MARKER_FILE))) return;
  let plan;
  try {
    plan = await planLegacyImport({ legacyDir: legacyHome, home: innoHome });
  } catch (error) {
    console.warn("[legacy] import check failed", error);
    return;
  }
  if (!plan.available) return;
  let response = 1;
  try {
    const result = await dialog.showMessageBox({
      type: "question",
      title: "发现旧版本数据",
      message: "检测到旧版应用的学习数据",
      detail: `来源：${legacyHome}\n目标：${innoHome}\n\n导入会复制配置、学习记录与资料，原数据保持不动；同名文件不会被覆盖。是否导入？`,
      buttons: ["导入", "暂不导入"],
      defaultId: 1,
      cancelId: 1,
      noLink: true,
    });
    response = result.response;
  } catch {
    return;
  }
  if (response !== 0) return;
  try {
    await importLegacyHome({ legacyDir: legacyHome, home: innoHome });
  } catch (error) {
    console.warn("[legacy] import failed", error);
  }
}

// ── 应用生命周期 ──────────────────────────────────────────────────────────────
async function bootstrap() {
  if (typeof app.setAppUserModelId === "function") app.setAppUserModelId("com.learnspace.desktop");

  // Order matters three ways:
  //   1. the tray and loading window exist before any modal, so a first launch
  //      never sits on a blank screen while a question waits for an answer;
  //   2. Alpha → LearnSpace migration and legacy .inno-agent import run *before*
  //      ensureConfig() creates config.json (which would mark target non-empty);
  //   3. the backend starts last, because copying files underneath a live
  //      backend would race it.
  createTray();
  openLoadingWindow();

  const alphaMigrated = await offerAlphaMigration();
  if (isQuitting) return;
  if (!alphaMigrated) {
    await offerLegacyImport();
  }
  // Complete deferred sandbox setup after migration or an explicit decline.
  if (sandboxPlan?.legacyUserData) prepareSandboxDirectories(sandboxPlan, { profile: true });
  ensureConfig();
  void startServer();
}

// Single instance: a second launch must focus the existing window, not start a
// second backend against the same data directory.
const hasSingleInstanceLock = typeof app.requestSingleInstanceLock === "function"
  ? app.requestSingleInstanceLock()
  : true;

if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => { showMainWindow(); });
  app.whenReady().then(() => {
    markStartup("T02");
    return bootstrap();
  }).catch((error) => {
    console.error("[app] bootstrap failed", error);
    void reportStartupFailure(error instanceof Error ? error.message : String(error));
  });
}

app.on("window-all-closed", () => {
  // macOS 上关闭所有窗口不退出，保持在托盘运行
  if (process.platform === "darwin") return;
  // E5.3-A: during startup, or while a startup-failure dialog is open, there is
  // no main window yet. Quitting then killed the process before the learner
  // could see why it failed; only a real window close may quit.
  if (!hasOpenedMainWindow || readyInFlight || startupFailureVisible || tearingDownForRestart) return;
  app.quit();
});

app.on("activate", () => {
  if (!app.isReady()) return;
  // Gated: before the backend is ready only the loading screen may be shown.
  showMainWindow();
});

let quitShutdown = null;

app.on("before-quit", (event) => {
  if (isQuitting && !serverProcess) return;
  isQuitting = true;
  if (!serverProcess) return;
  // Hold the quit until the child is gone so no orphaned backend keeps the data
  // directory (and its locks) after the window disappears. Repeated before-quit
  // events (window close, tray quit, a second app.quit) share one attempt.
  event.preventDefault();
  if (quitShutdown) return;
  // From this instant the old readiness is void.
  invalidateReadiness("quitting");
  const port = serverPort;
  // Last-resort bound. Reaching it is a defect, not a clean exit: it is logged
  // distinctly so a passing run can never be confused with it.
  const watchdog = setTimeout(() => {
    console.error("[lifecycle] WATCHDOG forced exit: shutdown exceeded its bound (NOT a clean exit)");
    app.exit(1);
  }, SHUTDOWN_WATCHDOG_MS);
  if (typeof watchdog.unref === "function") watchdog.unref();
  quitShutdown = stopServerProcess().then(async (result) => {
    const childGone = result.outcome !== "kill-failed" && result.outcome !== "stop-error";
    const released = result.portReleased ?? await waitForPortRelease(port, PORT_RELEASE_WAIT_MS);
    console.log("[lifecycle] shutdown outcome=" + result.outcome + (result.outcome === "clean" ? " (clean)" : " (NOT clean)")
      + " elapsed=" + result.elapsedMs + "ms port=" + port + (released ? " released" : " STILL LISTENING"));
    if (!childGone) {
      // The child could not be confirmed gone: do not pretend the quit finished.
      // The watchdog above stays armed and exits non-zero (NOT a clean exit).
      console.error("[lifecycle] backend child is still alive after the stop attempt; waiting for the watchdog");
      return;
    }
    clearTimeout(watchdog);
    setImmediate(() => app.quit());
  });
});

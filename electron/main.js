import { listFileApplications, openFileInApplication } from "./open-with.js";
import { getWindowResizeBounds, WINDOW_RESIZE_EDGES } from "./window-resize.js";
import {
  DESKTOP_HOME_DIR_NAME,
  clampWindowBounds,
  defaultFirstRunConfig,
  importLegacyHome,
  planLegacyImport,
  readCloseBehavior,
  resolveDesktopServerScript,
  resolveTrayIconPath,
} from "./desktop-runtime.js";
import {
  SHUTDOWN_TIMEOUT_MS,
  describeReadinessFailure,
  probeOwnedBackend,
} from "./readiness.js";
import {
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
    const sandboxEnv = buildSandboxEnvironment(sandboxPlan, process.env);
    app.setPath("userData", sandboxPlan.userData);
    app.setPath("documents", sandboxPlan.documents);
    app.setPath("sessionData", sandboxPlan.sessionData);
    app.setPath("temp", sandboxPlan.temp);
    assertSandboxPath("userData", sandboxPlan.userData);
    assertSandboxPath("documents", sandboxPlan.documents);
    assertSandboxPath("sessionData", sandboxPlan.sessionData);
    assertSandboxPath("temp", sandboxPlan.temp);
    // The main process itself must not see the operator's writable locations.
    Object.assign(process.env, sandboxEnv);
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
// Per-launch proof that the window talks to *our* backend. Without it, a
// different process that happened to grab the port first could serve the app.
const runtimeToken = randomBytes(16).toString("hex");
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

/** Readiness of a previous start can never open a window again. */
function invalidateReadiness(reason) {
  backendGeneration += 1;
  readiness = { state: "failed", generation: backendGeneration, port: serverPort, pid: null, reason };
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
  title: "关闭 My Learning Agent",
  message: "要如何关闭 My Learning Agent？",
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
  if (!pendingSearchNavigation || !mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isLoading()) return;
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

function openSearchWindow(theme = "light") {
  const backgroundColor = theme === "dark" ? "#171717" : "#f5f7fa";
  if (searchWindow && !searchWindow.isDestroyed()) {
    searchWindow.setBackgroundColor(backgroundColor);
    if (searchWindow.isMinimized()) searchWindow.restore();
    searchWindow.show();
    searchWindow.focus();
    return;
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    // No main window yet: only the unified readiness gate may create it. If the
    // backend is not ready the loading screen stays up instead.
    if (!showMainWindow()) return;
  }

  searchWindow = new BrowserWindow({
    width: 800,
    height: 640,
    center: true,
    minWidth: 560,
    minHeight: 420,
    title: "My Learning Agent Search",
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
  const searchWindowUrl = new URL(`http://127.0.0.1:${serverPort}/`);
  searchWindowUrl.searchParams.set("window", "search");
  if (process.platform === "darwin") searchWindowUrl.searchParams.set("macTitlebar", "1");
  searchWindow.loadURL(searchWindowUrl.toString());
  searchWindow.webContents.on("did-finish-load", () => {
    if (searchWindow && !searchWindow.isDestroyed()) searchWindow.webContents.setZoomFactor(1);
  });
  bindSearchShortcut(searchWindow);
  searchWindow.on("closed", () => { searchWindow = null; });
  searchWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const protocol = new URL(url).protocol;
      if (protocol === "https:" || protocol === "http:") shell.openExternal(url);
    } catch { /* deny unparseable URL */ }
    return { action: "deny" };
  });
  searchWindow.show();
  searchWindow.focus();
}

ipcMain.handle("inno-open-search-window", (event, theme) => {
  if (!mainWindow || event.sender !== mainWindow.webContents) return false;
  openSearchWindow(theme === "dark" ? "dark" : "light");
  return true;
});

ipcMain.on("inno-close-search-window", (event) => {
  if (searchWindow && event.sender === searchWindow.webContents) searchWindow.close();
});

ipcMain.on("inno-search-open-result", (event, result) => {
  if (!searchWindow || event.sender !== searchWindow.webContents || !isSearchResult(result)) return;
  pendingSearchNavigation = result;
  showMainWindow();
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
    width: 400,
    height: 280,
    resizable: false,
    frame: false,
    backgroundColor: "#0f1117",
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
 * Probe a port using the same wildcard bind as the HTTP server. The probe is
 * closed before returning; the server child receives the selected port and
 * owns the real listener.
 */
function probePort(port) {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once("error", reject);
    probe.listen(port, () => {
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
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return true;
  }
  if (!isBackendReadyNow()) {
    // E5.3-A-R1 (P2): every entry point (tray, second-instance, activate,
    // search) goes through here. Before the backend is ready the only window
    // allowed is the loading screen — never a window pointed at localhost.
    openLoadingWindow();
    return false;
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
    ...bounds,
    // Match the 560px chat minimum plus the persistent 52px desktop rail.
    // The old native 800px floor blocked shrinking before renderer layout ran.
    minWidth: 612,
    minHeight: 600,
    title: "My Learning Agent",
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
async function probeBackend(generation, child, port) {
  return probeOwnedBackend({
    port,
    expectedToken: runtimeToken,
    expectedPid: child?.pid,
    // Name the function explicitly (the old shorthand `isChildAlive` was an
    // undefined binding, TS18004): a ReferenceError here used to be swallowed
    // by the readiness catch and turned into a silent 60-second hang.
    isChildAlive: () => childIsAlive(child) && backendGeneration === generation && serverPort === port,
  });
}

async function waitForReady(generation, child, port) {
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
      result = await probeBackend(generation, child, port);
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
      title: "My Learning Agent 启动失败",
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
 * close connections, release resources, exit 0). Refuses unless the listener
 * proves it is this child: matching pid and this launch's runtime token.
 */
async function askBackendToShutDown(port, childPid) {
  const base = `http://127.0.0.1:${port}`;
  let payload;
  try {
    const health = await fetch(`${base}/health`, {
      signal: AbortSignal.timeout(SHUTDOWN_ASK_TIMEOUT_MS),
      redirect: "error",
    });
    if (!health.ok) return { ok: false, reason: `health_${health.status}` };
    payload = await health.json();
  } catch {
    return { ok: false, reason: "health_unreachable" };
  }
  if (!payload || payload.pid !== childPid || payload.runtime_token !== runtimeToken) {
    return { ok: false, reason: "identity_mismatch" };
  }
  try {
    const response = await fetch(`${base}/api/desktop/shutdown`, {
      method: "POST",
      headers: { "x-inno-runtime-token": runtimeToken },
      signal: AbortSignal.timeout(SHUTDOWN_ASK_TIMEOUT_MS),
      redirect: "error",
    });
    return response.ok
      ? { ok: true, reason: "accepted" }
      : { ok: false, reason: `shutdown_${response.status}` };
  } catch {
    return { ok: false, reason: "shutdown_unreachable" };
  }
}

async function doStopServerProcess(child, port) {
  const startedAt = Date.now();
  const pid = child.pid;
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

  const asked = await askBackendToShutDown(port, pid);
  if (!asked.ok) {
    // The listener could not be proven to be this child (or did not accept the
    // request), so a graceful stop is impossible. Never signal a listener that
    // is not ours — the handle we hold is our own child, so only it is killed.
    try { child.kill(); } catch { /* already gone */ }
    const exited = await waitForChildExit(child, SHUTDOWN_KILL_WAIT_MS);
    if (!exited) return finish("kill-failed", { reason: asked.reason, forced: true, portReleased: false });
    const portReleased = await waitForPortRelease(port, PORT_RELEASE_WAIT_MS);
    return finish("ownership-unknown", {
      reason: asked.reason, forced: true, portReleased,
      exitCode: child.exitCode, signal: child.signalCode,
    });
  }

  // Graceful request accepted: wait for the real exit event.
  const exited = await waitForChildExit(child, SHUTDOWN_GRACE_TIMEOUT_MS);
  if (exited) {
    const portReleased = await waitForPortRelease(port, PORT_RELEASE_WAIT_MS);
    const clean = child.exitCode === 0 && child.signalCode === null && portReleased;
    const outcome = clean ? "clean" : (!portReleased ? "port-still-listening" : "exited-abnormal");
    return finish(outcome, {
      exitCode: child.exitCode, signal: child.signalCode, portReleased, forced: false,
    });
  }

  // No exit within the grace bound: escalate, then still wait for the exit.
  try { child.kill("SIGKILL"); } catch { /* already gone */ }
  const killed = await waitForChildExit(child, SHUTDOWN_KILL_WAIT_MS);
  if (!killed) return finish("kill-failed", { reason: "timeout", forced: true, portReleased: false });
  const portReleased = await waitForPortRelease(port, PORT_RELEASE_WAIT_MS);
  return finish(portReleased ? "force-killed" : "port-still-listening", {
    reason: "timeout", forced: true, portReleased,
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

  // A sandbox run must not fall back to the operator real Documents folder.
  let workspaceDir = sandboxPlan ? sandboxPlan.workspace : innoHome;
  if (!sandboxPlan) {
    try { workspaceDir = join(app.getPath("documents"), "My Learning Agent"); } catch { /* keep the data home */ }
  }
  process.env.INNO_RUNTIME_TOKEN = runtimeToken;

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
      // capabilities like computer-use. INNO_RUNTIME_TOKEN authorises the
      // desktop-only graceful shutdown request.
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
        INNO_PORT: String(port),
        INNO_DESKTOP_SHUTDOWN_TIMEOUT_MS: String(SHUTDOWN_GRACE_TIMEOUT_MS),
        INNO_RUNTIME_TOKEN: runtimeToken,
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
  });
  child.on("exit", (code, signal) => {
    // Any exit invalidates readiness for this generation immediately; a stale
    // probe answer must never mark it ready again.
    if (readiness.generation === generation && readiness.state !== "failed") {
      readiness = { state: "failed", generation, port, pid: null, reason: "exited" };
    }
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

  const ready = await waitForReady(generation, child, port);
  readyInFlight = false;
  if (isQuitting || backendGeneration !== generation) return;
  if (ready.ok) {
    openMainWindow();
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
  void stopServerProcess().then(() => startServer());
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
  tray.setToolTip("My Learning Agent");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "打开 My Learning Agent", click: showMainWindow },
      { type: "separator" },
      { label: "退出", click: () => quitApplication() },
    ]),
  );
  tray.on("click", showMainWindow);
}

// ── 旧数据导入（复制，不移动、不覆盖） ────────────────────────────────────────
async function offerLegacyImport() {
  if (!app.isPackaged) return;
  // A sandbox run must not even look at the real legacy home.
  if (sandboxPlan) return;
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
      message: "检测到旧版 Inno Agent 的学习数据",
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
  if (typeof app.setAppUserModelId === "function") app.setAppUserModelId("com.mylearningagent.desktop");

  // Order matters three ways:
  //   1. the tray and loading window exist before any modal, so a first launch
  //      never sits on a blank screen while a question waits for an answer;
  //   2. the old-data question runs *before* the first-run config is written:
  //      ensureConfig() creates config.json, which makes the new home look
  //      already configured and would silently cancel the import forever;
  //   3. the backend starts last, because copying files underneath a live
  //      backend would race it.
  createTray();
  openLoadingWindow();

  await offerLegacyImport();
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
  app.whenReady().then(bootstrap).catch((error) => {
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

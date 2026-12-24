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
import { resolveSandboxPaths } from "./sandbox.js";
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

// sandbox guard (see docs/e5/E5.3-A/test-isolation-incident.md)
// A packaged-app test must never read or write the operator's real profile.
// The variables are opt-in, the approved root is mandatory, and every path must
// resolve (after realpath) inside it. Anything else refuses to start.
let sandboxPlan = null;
(() => {
  const anySandboxEnv = [
    "INNO_DESKTOP_SANDBOX_ROOT",
    "INNO_DESKTOP_SANDBOX_USERDATA",
    "INNO_DESKTOP_SANDBOX_DOCUMENTS",
  ].some((name) => (process.env[name] ?? "").trim());
  if (!anySandboxEnv) return;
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
    app.setPath("userData", sandboxPlan.userData);
    if (sandboxPlan.documents) app.setPath("documents", sandboxPlan.documents);
    const applied = app.getPath("userData");
    if (normalizePath(applied) !== normalizePath(sandboxPlan.userData)) {
      throw new Error("sandbox userData did not take effect (" + applied + ")");
    }
    console.log("[sandbox] isolated userData=" + sandboxPlan.userData
      + (sandboxPlan.documents ? " documents=" + sandboxPlan.documents : ""));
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
  if (!mainWindow || mainWindow.isDestroyed()) openMainWindow();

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
    if (saved === closeBehavior) return;
    throw new Error("settings response did not persist the preference");
  } catch (error) {
    // When the backend is already stopping, the preference is kept in the
    // main-owned ui-state file instead of reopening the config file for a
    // second writer.
    writeUiState({ closeBehavior });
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

function openMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) { mainWindow.focus(); return; }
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

  mainWindow.loadURL(`http://127.0.0.1:${serverPort}`);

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
    if (isQuitting) return;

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

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    openMainWindow();
    return;
  }

  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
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
function childIsAlive() {
  return Boolean(serverProcess) && serverProcess.exitCode === null;
}

async function probeBackend() {
  const result = await probeOwnedBackend({
    port: serverPort,
    expectedToken: runtimeToken,
    expectedPid: serverProcess?.pid,
    // The shorthand `isChildAlive` referenced a binding that does not exist here
    // (the function is `childIsAlive`), so every probe threw a ReferenceError and
    // `waitForReady`'s catch turned it into a silent 60-second hang. Name the
    // value explicitly and let the caller surface real defects.
    isChildAlive: childIsAlive,
  });
  if (result.state === "ready" && Number.isInteger(result.backendPid)) {
    ownedBackendPid = result.backendPid;
  }
  return result;
}

async function waitForReady() {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (isQuitting) return { ok: false, reason: "aborted" };
    if (serverProcess && serverProcess.exitCode !== null) {
      return { ok: false, reason: "exited", code: serverProcess.exitCode };
    }
    let result;
    try {
      result = await probeBackend();
    } catch (error) {
      // A thrown probe is a defect in this process, not a slow backend. Retrying
      // it for 60s is exactly how a ReferenceError used to hide: surface it.
      console.error("[server] readiness probe failed: " + (error && error.stack ? error.stack : error));
      return { ok: false, reason: "unusable", detail: "probe_threw" };
    }
    if (result.state === "ready") {
      console.log("[server] ready pid=" + ownedBackendPid + " port=" + serverPort);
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

/**
 * Stop the child this shell spawned.
 *
 * Identity is kept until the exit is confirmed, so a caller can still name the
 * process it stopped. The bound only exists for a wedged child: reaching it is
 * reported as force-killed, never as a clean exit, and the timer is always
 * cleared so it cannot fire after the fact.
 */
function stopServerProcess() {
  const child = serverProcess;
  if (!child || child.exitCode !== null) {
    serverProcess = null;
    ownedBackendPid = null;
    return Promise.resolve({ outcome: "not-running", elapsedMs: 0 });
  }
  const startedAt = Date.now();
  return new Promise((stop) => {
    let settled = false;
    let timer = null;
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      serverProcess = null;
      ownedBackendPid = null;
      const elapsedMs = Date.now() - startedAt;
      console.log("[lifecycle] backend " + outcome + " in " + elapsedMs + "ms");
      stop({ outcome, elapsedMs });
    };
    child.once("exit", () => finish("exited"));
    try {
      // A graceful stop lets the child flush its stores and release file locks.
      child.kill();
    } catch { /* already gone */ }
    timer = setTimeout(() => {
      try { child.kill("SIGKILL"); } catch { /* already gone */ }
      finish("force-killed");
    }, SHUTDOWN_TIMEOUT_MS);
    if (typeof timer.unref === "function") timer.unref();
  });
}

let serverOutput = "";

async function startServer() {
  if (readyInFlight || isQuitting) return;
  readyInFlight = true;

  const appendServerOutput = (chunk) => {
    serverOutput = `${serverOutput}${chunk.toString()}`.slice(-8000);
  };

  try {
    serverPort = await selectServerPort();
  } catch (error) {
    readyInFlight = false;
    await reportStartupFailure(`无法为本地服务分配端口：${error instanceof Error ? error.message : String(error)}`);
    return;
  }
  if (isQuitting) { readyInFlight = false; return; }

  let script;
  try {
    script = resolveDesktopServerScript({ isDev, appPath: app.getAppPath(), moduleDir: __dirname });
  } catch (error) {
    readyInFlight = false;
    await reportStartupFailure(error instanceof Error ? error.message : String(error));
    return;
  }

  // A sandbox run must not fall back to the operator real Documents folder.
  let workspaceDir = sandboxPlan ? join(sandboxPlan.userData, "workspace") : innoHome;
  if (!sandboxPlan) {
    try { workspaceDir = join(app.getPath("documents"), "My Learning Agent"); } catch { /* keep the data home */ }
  }
  process.env.INNO_RUNTIME_TOKEN = runtimeToken;

  // A sandbox run gives the child a strict whitelist: no API keys, no proxy
  // credentials and no model configuration inherited from the operator's shell.
  const backendEnv = sandboxPlan
    ? {
        PATH: process.env.PATH ?? "",
        SystemRoot: process.env.SystemRoot ?? "",
        SystemDrive: process.env.SystemDrive ?? "",
        windir: process.env.windir ?? "",
        TEMP: process.env.TEMP ?? "",
        TMP: process.env.TMP ?? "",
        COMSPEC: process.env.COMSPEC ?? "",
        PATHEXT: process.env.PATHEXT ?? "",
      }
    : { ...process.env };

  try {
    serverProcess = spawn(process.execPath, [script, "--server", "--port", String(serverPort)], {
      cwd: innoHome,
      // No console window on Windows: the child is a background service.
      windowsHide: true,
      // INNO_DESKTOP marks the desktop (Electron) runtime: gates desktop-only
      // capabilities like computer-use.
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
        INNO_PORT: String(serverPort),
        INNO_RUNTIME_TOKEN: runtimeToken,
        ...(app.isPackaged ? { INNO_BUNDLED_TOOLS_DIR: process.resourcesPath } : {}),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    readyInFlight = false;
    await reportStartupFailure(`无法启动本地服务进程：${error instanceof Error ? error.message : String(error)}`);
    return;
  }

  serverProcess.stdout.on("data", (d) => {
    appendServerOutput(d);
    console.log("[server]", d.toString());
  });
  serverProcess.stderr.on("data", (d) => {
    appendServerOutput(d);
    console.error("[server]", d.toString());
  });
  serverProcess.on("error", (error) => {
    appendServerOutput(error.stack || error.message);
  });
  serverProcess.on("exit", (code, signal) => {
    if (isQuitting) return;
    // The readiness loop reports the failure with the accurate reason; an exit
    // after the window is open is reported here exactly once.
    if (!readyInFlight) {
      void reportStartupFailure(
        code !== null && code !== 0
          ? `本地服务进程以代码 ${code} 退出。`
          : signal
            ? `本地服务进程被信号 ${signal} 终止。`
            : "本地服务进程已停止。",
      );
    }
  });

  const ready = await waitForReady();
  readyInFlight = false;
  if (isQuitting) return;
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
  openLoadingWindow();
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
  if (!hasOpenedMainWindow || readyInFlight || startupFailureVisible) return;
  app.quit();
});

app.on("activate", () => {
  if (!app.isReady()) return;
  showMainWindow();
});

app.on("before-quit", (event) => {
  if (isQuitting && !serverProcess) return;
  isQuitting = true;
  if (!serverProcess) return;
  // Hold the quit until the child is gone so no orphaned backend keeps the data
  // directory (and its locks) after the window disappears.
  event.preventDefault();
  const port = serverPort;
  // Last-resort bound. Reaching it is a defect, not a clean exit: it is logged
  // distinctly so a passing run can never be confused with it.
  const watchdog = setTimeout(() => {
    console.error("[lifecycle] WATCHDOG forced exit: shutdown exceeded its bound (NOT a clean exit)");
    app.exit(1);
  }, SHUTDOWN_TIMEOUT_MS + 4000);
  if (typeof watchdog.unref === "function") watchdog.unref();
  void stopServerProcess().then(async (result) => {
    const released = await waitForPortRelease(port, 3000);
    console.log("[lifecycle] shutdown " + result.outcome + " in " + result.elapsedMs
      + "ms; port " + port + (released ? " released" : " STILL LISTENING"));
    clearTimeout(watchdog);
    setImmediate(() => app.quit());
  });
});

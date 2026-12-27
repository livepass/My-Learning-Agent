import { existsSync } from "node:fs";
import { copyFile, mkdir, lstat, readdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/**
 * E5.3-A — the pure parts of the desktop runtime.
 *
 * `main.js` owns Electron objects and therefore cannot be unit tested without a
 * full Electron process. Everything in this module is plain Node: path layout,
 * first-run configuration, window-bounds clamping, and the legacy import plan.
 * Keeping these here means the packaged-vs-dev decision, the "never write next
 * to the executable" rule and the non-destructive import can be asserted in
 * vitest, while `main.js` only wires them to Electron.
 */

/** Per-user data directory name. Install directory and user data stay apart. */
export const DESKTOP_HOME_DIR_NAME = "LearnSpace";

/** Previous Alpha per-user data directory name (read-only migration source). */
export const LEGACY_ALPHA_HOME_DIR_NAME = "My Learning Agent";

/**
 * First-run configuration.
 *
 * Deliberately contains **no** upstream vendor endpoint, no key and no model the
 * product claims to have verified. `Config must define at least one provider`
 * is a hard rule of the config loader, so the placeholder exists to let the app
 * boot; the settings page is where a real provider is added. A generation
 * attempt against the placeholder fails locally with a connection error, which
 * is the intended "not configured yet" behaviour — never a silent request to
 * somebody else's service.
 */
export function defaultFirstRunConfig() {
  return {
    defaultProvider: "local",
    defaultModel: "not-configured",
    providers: {
      local: {
        // Port 9 (discard) on loopback: nothing listens there, so an accidental
        // request fails immediately without leaving the machine.
        baseUrl: "http://127.0.0.1:9/v1",
        api: "openai-completions",
        apiKey: "",
        models: [
          {
            id: "not-configured",
            name: "未配置模型",
            reasoning: false,
            input: ["text"],
            contextWindow: 32768,
            maxTokens: 4096,
          },
        ],
      },
    },
    server: { port: 3000 },
    channels: {
      feishu: { enabled: false },
      qq: { enabled: false, mode: "bridge", sidecarBaseUrl: "http://127.0.0.1:4318" },
      wechat: { enabled: false, mode: "bridge", sidecarBaseUrl: "http://127.0.0.1:4319" },
    },
    bridge: { token: "" },
    subagents: { enabled: false },
    ui: { theme: "light", closeBehavior: "ask" },
  };
}

/** The backend entry point for this run mode, or a clear error when it is absent. */
export function resolveDesktopServerScript({ isDev, appPath, moduleDir }) {
  const script = isDev
    ? join(moduleDir, "..", "apps", "learning-agent", "dist", "server.js")
    : join(appPath, "apps", "learning-agent", "dist", "server.js");
  if (!existsSync(script)) {
    throw new Error(
      isDev
        ? "后端构建产物缺失：请先运行 npm run build（apps/learning-agent/dist/server.js）。"
        : "安装包内缺少后端程序（apps/learning-agent/dist/server.js），请重新安装应用。",
    );
  }
  return script;
}

/**
 * The tray/window icon.
 *
 * The packaged icon is copied to `resources/icon.png` by electron-builder's
 * `extraResources`, so it is readable even when the app itself is not.
 */
export function resolveTrayIconPath({ isDev, resourcesPath, moduleDir }) {
  const candidates = isDev
    ? [join(moduleDir, "..", "build", "icon.png")]
    : [join(resourcesPath, "icon.png"), join(resourcesPath, "app", "build", "icon.png")];
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0];
}

/**
 * Pull a stored window rectangle back onto a visible display.
 *
 * A monitor that was unplugged (or a resolution change) must not leave the
 * window off-screen with no way to reach it. The rule: the window keeps its
 * size, and at least `MIN_VISIBLE` pixels of its title area stay inside some
 * work area, otherwise it is centred on the primary display.
 */
export const MIN_VISIBLE = 120;

export function clampWindowBounds(bounds, workAreas, fallback) {
  const width = Math.max(320, Math.round(bounds?.width ?? fallback.width));
  const height = Math.max(240, Math.round(bounds?.height ?? fallback.height));
  const x = Number.isFinite(bounds?.x) ? Math.round(bounds.x) : undefined;
  const y = Number.isFinite(bounds?.y) ? Math.round(bounds.y) : undefined;
  if (x === undefined || y === undefined) {
    return { ...centredOn(workAreas[0] ?? fallback, width, height) };
  }
  const visible = workAreas.some((area) => (
    x + width - MIN_VISIBLE >= area.x
    && x + MIN_VISIBLE <= area.x + area.width
    && y + MIN_VISIBLE >= area.y
    && y + MIN_VISIBLE <= area.y + area.height
  ));
  if (visible) return { x, y, width, height };
  return { ...centredOn(workAreas[0] ?? fallback, width, height) };
}

function centredOn(area, width, height) {
  return {
    x: Math.round(area.x + Math.max(0, (area.width - width) / 2)),
    y: Math.round(area.y + Math.max(0, (area.height - height) / 2)),
    width,
    height,
  };
}

/**
 * Close behaviour, in precedence order.
 *
 * `config.json` is owned by the backend once it exists, so the main process
 * only reads its `ui.closeBehavior`. A preference the learner chooses while the
 * server is already stopping lands in `ui-state.json` (main-owned) instead of
 * reopening the config file for a second writer.
 *
 * That fallback must actually win: the first-run config always contains
 * `closeBehavior: "ask"`, so preferring config unconditionally masked a saved
 * "quit"/"hide" from ui-state and asked again on the next close. The ui-state
 * entry therefore records the config value it replaced (`closeBehaviorBase`);
 * it overrides config only while config still holds that same value. A later
 * change made from the settings page (written to config by the backend) wins
 * immediately, and an older ui-state entry can never pin a stale preference.
 */
/**
 * @param {{
 *   config?: { ui?: { closeBehavior?: unknown } },
 *   uiState?: { closeBehavior?: unknown, closeBehaviorBase?: unknown }
 * }} [input]
 * @returns {"ask" | "hide" | "quit"}
 */
export function readCloseBehavior({ config = {}, uiState = {} } = {}) {
  /** @param {unknown} value */
  const valid = (value) => (value === "hide" || value === "quit" || value === "ask" ? value : null);
  const fromConfig = valid(config?.ui?.closeBehavior);
  const fromState = valid(uiState?.closeBehavior);
  const base = valid(uiState?.closeBehaviorBase) ?? "ask";
  if (fromState && base === (fromConfig ?? "ask")) return fromState;
  if (fromConfig) return fromConfig;
  return "ask";
}

/** Whether the pre-E5.3 data home exists and actually holds something. */
export async function inspectLegacyHome(legacyDir) {
  const stats = { present: false, hasConfig: false, hasData: false, hasSkills: false };
  if (!legacyDir || !existsSync(legacyDir)) return stats;
  stats.present = true;
  stats.hasConfig = existsSync(join(legacyDir, "config", "config.json"));
  stats.hasData = existsSync(join(legacyDir, "data"));
  stats.hasSkills = existsSync(join(legacyDir, "skills"));
  return stats;
}

/**
 * What an import would touch.
 *
 * `targetEmpty` is the guard that keeps the new home from being merged into: if
 * the learner already configured this install, the old data is left alone and
 * the dialog is not even offered.
 */
export async function planLegacyImport({ legacyDir, home }) {
  const legacy = await inspectLegacyHome(legacyDir);
  const targetEmpty = !existsSync(join(home, "config", "config.json")) && !existsSync(join(home, "data"));
  const hasAnything = legacy.hasConfig || legacy.hasData || legacy.hasSkills;
  return {
    present: legacy.present,
    hasAnything,
    targetEmpty,
    available: legacy.present && hasAnything && targetEmpty,
    // Importing while a previous import already ran would duplicate files.
    alreadyImported: existsSync(join(home, "legacy-import.json")),
  };
}

/**
 * Copy an old data home into the new one, without overwriting anything.
 *
 * Copy only: the source is never moved, renamed or deleted, so a failed or
 * repeated import cannot lose the learner's history. Files that already exist
 * in the destination win (the new install may have written fresher state), and
 * every skipped path is counted so the outcome can be reported honestly.
 */
export async function importLegacyHome({ legacyDir, home, now = () => new Date() }) {
  const plan = await planLegacyImport({ legacyDir, home });
  if (!plan.available) return { imported: false, reason: plan.alreadyImported ? "already-imported" : "not-applicable", copied: 0, skipped: 0 };
  const at = now().toISOString();
  const stats = { copied: 0, skipped: 0 };

  // A copy of the old config is kept next to the marker, so the exact values
  // the import started from can be re-read later.
  const backupDir = join(home, "legacy-import", "backup");
  await mkdir(backupDir, { recursive: true });
  if (existsSync(join(legacyDir, "config", "config.json"))) {
    await copyFile(join(legacyDir, "config", "config.json"), join(backupDir, "config.json"));
  }
  for (const part of ["config", "data", "skills"]) {
    const source = join(legacyDir, part);
    if (!existsSync(source)) continue;
    await copyTree(source, join(home, part), stats);
  }
  await writeFile(
    join(home, "legacy-import.json"),
    `${JSON.stringify({ at, source: legacyDir, copied: stats.copied, skipped: stats.skipped }, null, 2)}\n`,
    "utf-8",
  );
  return { imported: true, reason: "imported", ...stats };
}

/** Recursive copy that never replaces an existing destination file. */
async function copyTree(source, destination, stats) {
  const entry = await lstat(source).catch(() => null);
  if (!entry) return;
  if (entry.isDirectory()) {
    await mkdir(destination, { recursive: true });
    for (const name of await readdir(source)) {
      await copyTree(join(source, name), join(destination, name), stats);
    }
    return;
  }
  if (!entry.isFile()) return;
  if (existsSync(destination)) {
    stats.skipped += 1;
    return;
  }
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(source, destination);
  stats.copied += 1;
}

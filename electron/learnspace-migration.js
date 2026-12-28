import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const MIGRATION_MARKER_FILE = "learnspace-migration.json";
export const MIGRATION_JOURNAL_FILE = "migration-journal.json";
export const MIGRATION_STAGING_DIR = ".migration-staging";
export const MIGRATION_SCHEMA_VERSION = 1;

const ALLOWED_UI_STATE_KEYS = ["windowBounds", "closeBehavior", "closeBehaviorBase", "workspace"];
const TOP_LEVEL_COPY_DIRS = ["config", "data", "skills"];
const RECOGNIZABLE_DATA_SUBDIRS = ["courses", "sessions", "learner", "learning", "l2", "l3", "workspaces"];
const SKIP_DIR_NAMES = new Set(["log"]); // relative to data/ only
const LOCK_OR_TEMP_PATTERN = /(\.lock|\.writer\.lock|\.tmp|\.bak(\..*)?)$/i;

function normalizePath(value) {
  const resolved = resolve(String(value));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isInsideOrEqual(child, parent) {
  const a = normalizePath(child);
  const b = normalizePath(parent);
  if (a === b) return true;
  return a.startsWith(b.endsWith(sep) ? b : b + sep);
}

function pathsOverlap(a, b) {
  return isInsideOrEqual(a, b) || isInsideOrEqual(b, a);
}

async function sha256File(filePath, readFileImpl = readFile) {
  const bytes = await readFileImpl(filePath);
  return { hash: createHash("sha256").update(bytes).digest("hex"), size: bytes.length };
}

/**
 * Verify that `dir` (and its nearest existing ancestor if absent) does not go
 * through any symlink, junction or reparse point. Returns resolved path or
 * throws with a descriptive code.
 */
async function assertNoLinkPath(dir, label, { mustExist = false } = {}) {
  if (!dir || typeof dir !== "string" || !isAbsolute(dir)) {
    throw Object.assign(new Error(`${label} must be an absolute path`), { code: "UNSAFE_PATH" });
  }
  const resolved = resolve(dir);
  let probe = resolved;
  while (true) {
    let info = null;
    try {
      info = await lstat(probe);
    } catch (error) {
      if (error?.code === "ENOENT") {
        if (probe === resolved && mustExist) {
          throw Object.assign(new Error(`${label} does not exist`), { code: "ENOENT" });
        }
        const parent = dirname(probe);
        if (parent === probe) break;
        probe = parent;
        continue;
      }
      throw error;
    }
    if (info.isSymbolicLink()) {
      throw Object.assign(new Error(`${label} must not be a symlink, junction or reparse point`), { code: "UNSAFE_LINK" });
    }
    if (probe === resolved && !info.isDirectory()) {
      throw Object.assign(new Error(`${label} must be a directory`), { code: "NOT_DIRECTORY" });
    }
    const real = await realpath(probe);
    if (normalizePath(real) !== normalizePath(probe)) {
      throw Object.assign(new Error(`${label} resolved through a link or reparse point`), { code: "UNSAFE_LINK" });
    }
    break;
  }
  return resolved;
}

/** Read JSON safely, returning null when missing or invalid. */
async function readJsonSafe(filePath, readFileImpl = readFile) {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(await readFileImpl(filePath, "utf-8"));
  } catch {
    return null;
  }
}

/** True if `targetHome` already contains user configuration, data or markers. */
export async function isTargetHomeNonEmpty(targetHome) {
  if (!existsSync(targetHome)) return false;
  if (existsSync(join(targetHome, "config", "config.json"))) return true;
  if (existsSync(join(targetHome, "legacy-import.json"))) return true;
  if (existsSync(join(targetHome, "skills"))) {
    const entries = await readdir(join(targetHome, "skills")).catch(() => []);
    if (entries.length > 0) return true;
  }
  if (existsSync(join(targetHome, "data"))) {
    const entries = await readdir(join(targetHome, "data")).catch(() => []);
    if (entries.some((name) => name !== "log")) return true;
  }
  return false;
}

/** True if `sourceHome` looks like a genuine pre-rebrand Alpha data directory. */
export async function isRecognizableAlphaHome(sourceHome) {
  const cfg = await readJsonSafe(join(sourceHome, "config", "config.json"));
  if (cfg && typeof cfg === "object" && !Array.isArray(cfg) && cfg.providers && typeof cfg.providers === "object") {
    return true;
  }
  const dataDir = join(sourceHome, "data");
  if (!existsSync(dataDir)) return false;
  const entries = await readdir(dataDir).catch(() => []);
  return entries.some((name) => RECOGNIZABLE_DATA_SUBDIRS.includes(name));
}

/**
 * Recover from an interrupted migration before classifying state or opening
 * the backend. Only commits whose journal reached `phase === "committing"` are
 * completed forward; incomplete staging artifacts are safely discarded so a
 * clean retry can proceed. Source directory is never touched.
 */
export async function recoverInterruptedMigration({ targetHome }) {
  const markerPath = join(targetHome, MIGRATION_MARKER_FILE);
  const journalPath = join(targetHome, MIGRATION_JOURNAL_FILE);
  const stagingDir = join(targetHome, MIGRATION_STAGING_DIR);

  const marker = await readJsonSafe(markerPath);
  if (marker?.status === "completed") {
    if (existsSync(stagingDir)) await rm(stagingDir, { recursive: true, force: true });
    if (existsSync(journalPath)) await rm(journalPath, { force: true });
    return { action: "already_migrated", marker };
  }

  const journal = await readJsonSafe(journalPath);
  if (journal?.phase === "committing" && Array.isArray(journal.topLevelItems) && Array.isArray(journal.files)) {
    for (const item of journal.topLevelItems) {
      const stagedPath = join(stagingDir, item);
      const destPath = join(targetHome, item);
      if (existsSync(stagedPath) && !existsSync(destPath)) {
        await rename(stagedPath, destPath);
      }
    }
    // Verify committed files match journal hashes before writing final marker.
    for (const entry of journal.files) {
      const destFile = join(targetHome, entry.relativePath);
      if (!existsSync(destFile)) {
        throw Object.assign(
          new Error(`Recovered migration missing committed file: ${entry.relativePath}`),
          { code: "RECOVERY_VERIFY_FAILED" },
        );
      }
      const { hash, size } = await sha256File(destFile);
      if (hash !== entry.sha256 || size !== entry.size) {
        throw Object.assign(
          new Error(`Recovered migration hash mismatch: ${entry.relativePath}`),
          { code: "RECOVERY_VERIFY_FAILED" },
        );
      }
    }
    const finalMarker = buildRedactedMarker({
      at: journal.at ?? new Date().toISOString(),
      fileCount: journal.files.length,
      totalBytes: journal.totalBytes ?? 0,
      summary: journal.summary ?? {},
    });
    await writeFile(markerPath, `${JSON.stringify(finalMarker, null, 2)}\n`, "utf-8");
    await rm(journalPath, { force: true });
    if (existsSync(stagingDir)) await rm(stagingDir, { recursive: true, force: true });
    return { action: "recovered_commit", marker: finalMarker };
  }

  let cleaned = false;
  if (existsSync(stagingDir)) {
    await rm(stagingDir, { recursive: true, force: true });
    cleaned = true;
  }
  if (existsSync(journalPath)) {
    await rm(journalPath, { force: true });
    cleaned = true;
  }
  return { action: cleaned ? "cleaned_incomplete" : "none" };
}

/**
 * Classify whether Alpha -> LearnSpace migration should be offered.
 * Does not modify source or target.
 */
export async function inspectAlphaMigration({ sourceHome, targetHome }) {
  if (!targetHome) return { state: "unsafe_path", reason: "missing_target" };
  try {
    await assertNoLinkPath(targetHome, "targetHome", { mustExist: false });
  } catch (error) {
    return { state: "unsafe_path", reason: error?.code ?? "unsafe_target" };
  }

  const marker = await readJsonSafe(join(targetHome, MIGRATION_MARKER_FILE));
  if (marker?.status === "completed") {
    return { state: "already_migrated", marker };
  }

  if (!sourceHome) return { state: "no_source" };

  let sourceResolved;
  let targetResolved;
  try {
    sourceResolved = await assertNoLinkPath(sourceHome, "sourceHome", { mustExist: true });
    targetResolved = resolve(targetHome);
  } catch (error) {
    if (error?.code === "ENOENT") return { state: "no_source" };
    return { state: "unsafe_path", reason: error?.code ?? "unsafe_source" };
  }

  if (pathsOverlap(sourceResolved, targetResolved)) {
    return { state: "unsafe_path", reason: "overlap" };
  }

  const sourceValid = await isRecognizableAlphaHome(sourceResolved);
  if (!sourceValid) return { state: "no_source" };

  const targetNonEmpty = await isTargetHomeNonEmpty(targetResolved);
  if (targetNonEmpty) return { state: "conflict" };

  return { state: "ready_to_offer" };
}

async function detectRunningAlphaProcess() {
  if (process.platform !== "win32") return false;
  try {
    const { stdout } = await execFileAsync(
      "tasklist.exe",
      ["/FI", "IMAGENAME eq My Learning Agent.exe", "/FO", "CSV", "/NH"],
      { windowsHide: true, timeout: 8000 },
    );
    return stdout.toLowerCase().includes('"my learning agent.exe"');
  } catch {
    return false;
  }
}

async function findLockFiles(dir, depth = 0) {
  if (depth > 4 || !existsSync(dir)) return [];
  const found = [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      found.push(...(await findLockFiles(full, depth + 1)));
    } else if (entry.isFile() && /\.(writer\.)?lock$/i.test(entry.name)) {
      found.push(full);
    }
  }
  return found;
}

/**
 * Strictly read-only quiescence check: never opens any file in `sourceHome`
 * with write access. Checks running Alpha process plus `*.lock` /
 * `*.writer.lock` files under `config/` and `data/`.
 * @param {{ sourceHome: string, isSourceProcessRunning?: (sourceHome: string) => Promise<boolean> }} options
 */
export async function checkSourceQuiescence({ sourceHome, isSourceProcessRunning = detectRunningAlphaProcess }) {
  if (await isSourceProcessRunning(sourceHome)) {
    return { quiescent: false, reason: "source_process_running", lockCount: 0 };
  }
  const configLocks = await findLockFiles(join(sourceHome, "config"));
  const dataLocks = await findLockFiles(join(sourceHome, "data"));
  const total = configLocks.length + dataLocks.length;
  if (total > 0) {
    return { quiescent: false, reason: "lock_files_present", lockCount: total };
  }
  return { quiescent: true, reason: "ok", lockCount: 0 };
}

function shouldSkipRelative(topDir, relPath) {
  const parts = relPath.split(/[\\/]/).filter(Boolean);
  if (parts.length === 0) return false;
  if (topDir === "data" && SKIP_DIR_NAMES.has(parts[0].toLowerCase())) return true;
  const fileName = parts[parts.length - 1];
  if (LOCK_OR_TEMP_PATTERN.test(fileName)) return true;
  return false;
}

async function collectCopyList(sourceRoot, topDir) {
  const base = join(sourceRoot, topDir);
  if (!existsSync(base)) return [];
  const items = [];
  const walk = async (current) => {
    const info = await lstat(current);
    if (info.isSymbolicLink()) {
      throw Object.assign(new Error("Refusing symlink/junction inside migration source"), { code: "UNSAFE_LINK" });
    }
    const real = await realpath(current);
    if (!isInsideOrEqual(real, sourceRoot)) {
      throw Object.assign(new Error("Migration source entry escapes source root"), { code: "UNSAFE_LINK" });
    }
    if (info.isDirectory()) {
      const entries = await readdir(current);
      for (const name of entries) {
        const next = join(current, name);
        const rel = relative(base, next);
        if (shouldSkipRelative(topDir, rel)) continue;
        await walk(next);
      }
      return;
    }
    if (info.isFile()) {
      const rel = relative(sourceRoot, current).replaceAll("\\", "/");
      items.push({ source: current, relativePath: rel });
    }
  };
  await walk(base);
  return items;
}

function sanitizeUiState(rawState, sourceHome, targetHome) {
  if (!rawState || typeof rawState !== "object" || Array.isArray(rawState)) return null;
  const next = {};
  for (const key of ALLOWED_UI_STATE_KEYS) {
    if (!Object.hasOwn(rawState, key)) continue;
    if (key === "workspace" && rawState.workspace && typeof rawState.workspace === "object") {
      const ws = { ...rawState.workspace };
      const sourceDefaultWs = join(sourceHome, "workspace");
      if (typeof ws.path === "string" && isInsideOrEqual(ws.path, sourceDefaultWs)) {
        ws.path = join(targetHome, "workspace", relative(sourceDefaultWs, ws.path));
      }
      next.workspace = ws;
    } else {
      next[key] = rawState[key];
    }
  }
  return Object.keys(next).length > 0 ? next : null;
}

function shouldCopyInternalWorkspace(rawUiState, sourceHome) {
  const sourceDefaultWs = join(sourceHome, "workspace");
  if (!existsSync(sourceDefaultWs)) return false;
  const customWsPath = rawUiState?.workspace?.path;
  if (typeof customWsPath === "string" && customWsPath.trim()) {
    return isInsideOrEqual(customWsPath, sourceDefaultWs);
  }
  return true;
}

async function readDomainSummary(rootDir) {
  const summary = {
    providerIds: [],
    courseIds: [],
    activePlanIds: [],
    sessionBindingKeys: [],
    sourceBindingKeys: [],
    l2SourceIds: [],
    l2RawHashes: {},
    learnerFiles: [],
    sessionFileCount: 0,
    skillsFileCount: 0,
  };
  const cfg = await readJsonSafe(join(rootDir, "config", "config.json"));
  if (cfg?.providers && typeof cfg.providers === "object") {
    summary.providerIds = Object.keys(cfg.providers).sort();
  }
  const courseState = await readJsonSafe(join(rootDir, "data", "courses", "state.json"));
  if (courseState && typeof courseState === "object") {
    if (Array.isArray(courseState.courses)) {
      summary.courseIds = courseState.courses.map((c) => c?.course_id || c?.id).filter(Boolean).sort();
    }
    if (Array.isArray(courseState.plans)) {
      summary.activePlanIds = courseState.plans
        .filter((p) => p?.status === "active")
        .map((p) => `${p.course_id}:${p.plan_id}`)
        .sort();
    }
    if (Array.isArray(courseState.session_bindings)) {
      summary.sessionBindingKeys = courseState.session_bindings
        .map((b) => `${b.course_id}:${b.session_id}`)
        .sort();
    }
    if (Array.isArray(courseState.source_bindings)) {
      summary.sourceBindingKeys = courseState.source_bindings
        .map((b) => `${b.course_id}:${b.source_id}`)
        .sort();
    }
  }
  const manifestPath = join(rootDir, "data", "l2", "manifest.jsonl");
  if (existsSync(manifestPath)) {
    const rawText = await readFile(manifestPath, "utf-8");
    for (const line of rawText.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let entry;
      try { entry = JSON.parse(trimmed); } catch { continue; }
      const id = entry.id || entry.source_id;
      if (id) summary.l2SourceIds.push(id);
      if (typeof entry.rawPath === "string" && entry.rawPath.trim()) {
        const rawFull = join(rootDir, "data", "l2", entry.rawPath);
        if (existsSync(rawFull)) {
          const { hash } = await sha256File(rawFull);
          summary.l2RawHashes[entry.rawPath.replaceAll("\\", "/")] = hash;
        }
      }
    }
    summary.l2SourceIds.sort();
  }
  const learnerDir = join(rootDir, "data", "learner");
  if (existsSync(learnerDir)) {
    const entries = await readdir(learnerDir);
    summary.learnerFiles = entries.filter((n) => !LOCK_OR_TEMP_PATTERN.test(n)).sort();
  }
  const sessionsDir = join(rootDir, "data", "sessions");
  if (existsSync(sessionsDir)) {
    const entries = await readdir(sessionsDir);
    summary.sessionFileCount = entries.filter((n) => n.endsWith(".jsonl")).length;
  }
  const skillsDir = join(rootDir, "skills");
  if (existsSync(skillsDir)) {
    const entries = await readdir(skillsDir);
    summary.skillsFileCount = entries.filter((n) => !LOCK_OR_TEMP_PATTERN.test(n)).length;
  }
  return summary;
}

function assertDomainMatch(sourceSummary, stagedSummary) {
  const compare = (label, a, b) => {
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      throw Object.assign(new Error(`Domain readback mismatch for ${label}`), { code: "DOMAIN_VERIFY_FAILED" });
    }
  };
  compare("providerIds", sourceSummary.providerIds, stagedSummary.providerIds);
  compare("courseIds", sourceSummary.courseIds, stagedSummary.courseIds);
  compare("activePlanIds", sourceSummary.activePlanIds, stagedSummary.activePlanIds);
  compare("sessionBindingKeys", sourceSummary.sessionBindingKeys, stagedSummary.sessionBindingKeys);
  compare("sourceBindingKeys", sourceSummary.sourceBindingKeys, stagedSummary.sourceBindingKeys);
  compare("l2SourceIds", sourceSummary.l2SourceIds, stagedSummary.l2SourceIds);
  compare("l2RawHashes", sourceSummary.l2RawHashes, stagedSummary.l2RawHashes);
  compare("learnerFiles", sourceSummary.learnerFiles, stagedSummary.learnerFiles);
  compare("sessionFileCount", sourceSummary.sessionFileCount, stagedSummary.sessionFileCount);
}

function buildRedactedMarker({ at, fileCount, totalBytes, summary }) {
  return {
    schemaVersion: MIGRATION_SCHEMA_VERSION,
    status: "completed",
    at,
    fileCount,
    totalBytes,
    summary: {
      courses: summary.courses ?? 0,
      sessions: summary.sessions ?? 0,
      l2Sources: summary.l2Sources ?? 0,
      skills: summary.skills ?? 0,
    },
  };
}

/**
 * Execute a strictly read-only, whitelist-copied, SHA-256 + domain verified,
 * journal-committed migration from Alpha (`My Learning Agent`) to LearnSpace.
 * @param {{ sourceHome: string, targetHome: string, now?: () => Date,
 *   isSourceProcessRunning?: (sourceHome: string) => Promise<boolean>,
 *   fsOps?: { copyFile?: typeof copyFile, rename?: typeof rename, writeFile?: typeof writeFile }
 * }} options
 */
export async function runAlphaMigration({
  sourceHome,
  targetHome,
  isSourceProcessRunning = detectRunningAlphaProcess,
  fsOps = {},
  now = () => new Date(),
}) {
  const copyFileImpl = fsOps.copyFile ?? copyFile;
  const renameImpl = fsOps.rename ?? rename;
  const writeFileImpl = fsOps.writeFile ?? writeFile;

  const state = await inspectAlphaMigration({ sourceHome, targetHome });
  if (state.state === "already_migrated") return { migrated: false, reason: "already_migrated", marker: state.marker };
  if (state.state !== "ready_to_offer") return { migrated: false, reason: state.state, detail: state.reason };

  const quiescence = await checkSourceQuiescence({ sourceHome, isSourceProcessRunning });
  if (!quiescence.quiescent) {
    return { migrated: false, reason: "locked", detail: quiescence.reason, lockCount: quiescence.lockCount };
  }

  const stagingDir = join(targetHome, MIGRATION_STAGING_DIR);
  const journalPath = join(targetHome, MIGRATION_JOURNAL_FILE);
  const markerPath = join(targetHome, MIGRATION_MARKER_FILE);
  await mkdir(targetHome, { recursive: true });
  if (existsSync(stagingDir)) await rm(stagingDir, { recursive: true, force: true });
  await mkdir(stagingDir, { recursive: true });

  try {
    const rawUiState = await readJsonSafe(join(sourceHome, "ui-state.json"));
    const copyDirs = [...TOP_LEVEL_COPY_DIRS];
    if (shouldCopyInternalWorkspace(rawUiState, sourceHome)) {
      copyDirs.push("workspace");
    }

    const planFiles = [];
    for (const dir of copyDirs) {
      planFiles.push(...(await collectCopyList(sourceHome, dir)));
    }

    const fileRecords = [];
    let totalBytes = 0;
    const topLevelItems = new Set();

    for (const entry of planFiles) {
      const destFile = join(stagingDir, entry.relativePath);
      await mkdir(dirname(destFile), { recursive: true });
      const before = await sha256File(entry.source);
      await copyFileImpl(entry.source, destFile);
      const after = await sha256File(destFile);
      if (after.hash !== before.hash || after.size !== before.size) {
        throw Object.assign(new Error(`SHA-256 verification failed for ${entry.relativePath}`), { code: "HASH_MISMATCH" });
      }
      fileRecords.push({ relativePath: entry.relativePath, sha256: after.hash, size: after.size });
      totalBytes += after.size;
      topLevelItems.add(entry.relativePath.split("/")[0]);
    }

    const sanitizedUiState = sanitizeUiState(rawUiState, sourceHome, targetHome);
    if (sanitizedUiState) {
      const uiDest = join(stagingDir, "ui-state.json");
      const content = `${JSON.stringify(sanitizedUiState, null, 2)}\n`;
      await writeFileImpl(uiDest, content, "utf-8");
      const { hash, size } = await sha256File(uiDest);
      fileRecords.push({ relativePath: "ui-state.json", sha256: hash, size });
      totalBytes += size;
      topLevelItems.add("ui-state.json");
    }

    const sourceSummary = await readDomainSummary(sourceHome);
    const stagedSummary = await readDomainSummary(stagingDir);
    assertDomainMatch(sourceSummary, stagedSummary);

    const summaryCounts = {
      courses: stagedSummary.courseIds.length,
      sessions: stagedSummary.sessionFileCount,
      l2Sources: stagedSummary.l2SourceIds.length,
      skills: stagedSummary.skillsFileCount,
    };
    const at = now().toISOString();
    const sortedTopLevel = [...topLevelItems].sort();
    const journal = {
      schemaVersion: MIGRATION_SCHEMA_VERSION,
      phase: "committing",
      at,
      topLevelItems: sortedTopLevel,
      totalBytes,
      summary: summaryCounts,
      files: fileRecords,
    };
    await writeFileImpl(journalPath, `${JSON.stringify(journal, null, 2)}\n`, "utf-8");

    for (const item of sortedTopLevel) {
      await renameImpl(join(stagingDir, item), join(targetHome, item));
    }

    const marker = buildRedactedMarker({
      at,
      fileCount: fileRecords.length,
      totalBytes,
      summary: summaryCounts,
    });
    await writeFileImpl(markerPath, `${JSON.stringify(marker, null, 2)}\n`, "utf-8");
    await rm(journalPath, { force: true });
    if (existsSync(stagingDir)) await rm(stagingDir, { recursive: true, force: true });

    return { migrated: true, reason: "completed", marker };
  } catch (error) {
    // Only discard staging before the journal enters `committing`; once
    // committing starts, keep the journal so the next boot recovers forward.
    const journal = await readJsonSafe(journalPath);
    if (journal?.phase !== "committing") {
      await rm(stagingDir, { recursive: true, force: true }).catch(() => {});
      await rm(journalPath, { force: true }).catch(() => {});
    }
    throw error;
  }
}

import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { prepareSandboxDirectories, resolveSandboxPaths } from "./sandbox.js";
import { CourseStore } from "../apps/learning-agent/src/courses/course-store.js";
import {
  MIGRATION_JOURNAL_FILE,
  MIGRATION_MARKER_FILE,
  MIGRATION_STAGING_DIR,
  inspectAlphaMigration,
  recoverInterruptedMigration,
  runAlphaMigration,
} from "./learnspace-migration.js";

const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex");

let tempBase = "";
let sourceHome = "";
let targetHome = "";

beforeEach(async () => {
  tempBase = await mkdtemp(join(tmpdir(), "ls-mig-"));
  sourceHome = join(tempBase, "My Learning Agent");
  targetHome = join(tempBase, "LearnSpace");
});

afterEach(async () => {
  if (tempBase) await rm(tempBase, { recursive: true, force: true });
});

async function writeJson(filePath: string, data: unknown) {
  await mkdir(join(filePath, ".."), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf-8");
}

/** Seed a realistic Alpha home with two contradictory `变量.md` courses, plans, bindings, learner records, L2 manifest, skills & Chromium junk. */
async function seedAlphaHome(base = sourceHome) {
  const mathMd = "# 代数\n\n变量表示未知数。\n";
  const pyMd = "# Python\n\n变量是指向对象的名字标签。\n";
  const mathHash = sha256(mathMd);
  const pyHash = sha256(pyMd);

  await writeJson(join(base, "config", "config.json"), {
    defaultProvider: "demo",
    defaultModel: "demo-model",
    providers: { demo: { baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", apiKey: "secret-should-not-leak-in-marker", models: [] } },
  });
  await writeFile(join(base, "config", "stale.tmp"), "tmp");
  await writeJson(join(base, "data", "courses", "state.json"), {
    courses: [
      { course_id: "c_math", title: "初中数学" },
      { course_id: "c_py", title: "Python 编程" },
    ],
    plans: [
      { course_id: "c_math", plan_id: "p_math", status: "active" },
      { course_id: "c_py", plan_id: "p_py", status: "active" },
    ],
    session_bindings: [{ course_id: "c_math", session_id: "s1.jsonl" }],
    source_bindings: [
      { course_id: "c_math", source_id: "src_math" },
      { course_id: "c_py", source_id: "src_py" },
    ],
    goal_bindings: [],
    tasks: [],
  });
  await mkdir(join(base, "data", "sessions"), { recursive: true });
  await writeFile(join(base, "data", "sessions", "s1.jsonl"), '{"type":"session"}\n');
  await writeJson(join(base, "data", "learner", "profile.json"), { level: "beginner" });
  await writeFile(join(base, "data", "learner", "events.jsonl"), '{"id":"e1","type":"misconception"}\n');
  await writeJson(join(base, "data", "learner", "store-state.json"), { ledgerCount: 1 });
  await mkdir(join(base, "data", "l2", "raw", "uploads"), { recursive: true });
  await writeFile(join(base, "data", "l2", "raw", "uploads", "math-var.md"), mathMd);
  await writeFile(join(base, "data", "l2", "raw", "uploads", "py-var.md"), pyMd);
  await writeFile(
    join(base, "data", "l2", "manifest.jsonl"),
    [
      JSON.stringify({ id: "src_math", rawPath: "raw/uploads/math-var.md", sha256: mathHash }),
      JSON.stringify({ id: "src_py", rawPath: "raw/uploads/py-var.md", sha256: pyHash }),
    ].join("\n") + "\n",
  );
  await writeFile(join(base, "data", "l2", "index.db"), "sqlite-bytes");
  await writeFile(join(base, "data", "l2", "index.db-wal"), "wal-bytes");
  await writeFile(join(base, "data", "l2", "index.db-shm"), "shm-bytes");
  await mkdir(join(base, "data", "log"), { recursive: true });
  await writeFile(join(base, "data", "log", "server-2026-12-27.log"), "old-log");
  await mkdir(join(base, "skills"), { recursive: true });
  await writeFile(join(base, "skills", "study.md"), "# skill\n");
  await mkdir(join(base, "workspace"), { recursive: true });
  await writeFile(join(base, "workspace", "notes.md"), "my notes");
  await writeJson(join(base, "ui-state.json"), {
    windowBounds: { x: 10, y: 20, width: 1200, height: 800 },
    closeBehavior: "quit",
    closeBehaviorBase: "ask",
    workspace: { path: join(base, "workspace") },
    unknownDebugKey: "strip-me",
  });
  // Chromium artifacts that must NEVER be copied
  await mkdir(join(base, "Cache"), { recursive: true });
  await writeFile(join(base, "Cache", "data_0"), "cache");
  await mkdir(join(base, "Local Storage"), { recursive: true });
  await writeFile(join(base, "Local Storage", "leveldb"), "ls");
  await writeFile(join(base, "lockfile"), "chromium-lock");

  return { mathHash, pyHash };
}

describe("learnspace-migration", () => {
  it("leaves the target available for an explicit migration after sandbox startup", async () => {
    await seedAlphaHome();
    const documents = join(tempBase, "Documents");
    await mkdir(targetHome);
    await mkdir(documents);
    const plan = resolveSandboxPaths({ env: {
      INNO_DESKTOP_SANDBOX_ROOT: tempBase,
      INNO_DESKTOP_SANDBOX_DOCUMENTS: documents,
      INNO_DESKTOP_SANDBOX_USERDATA: targetHome,
      INNO_DESKTOP_SANDBOX_LEGACY_USERDATA: sourceHome,
    } })!;
    prepareSandboxDirectories(plan);
    expect((await inspectAlphaMigration({ sourceHome, targetHome })).state).toBe("ready_to_offer");
    expect(existsSync(plan.sessionData)).toBe(true);
    const result = await runAlphaMigration({ sourceHome, targetHome, isSourceProcessRunning: async () => false });
    expect(result.migrated).toBe(true);
    prepareSandboxDirectories(plan, { profile: true });
    expect(existsSync(plan.logs)).toBe(true);
    expect((await inspectAlphaMigration({ sourceHome, targetHome })).state).toBe("already_migrated");
  });

  it("preserves a real target conflict when a sandbox supplies an Alpha source", async () => {
    await seedAlphaHome();
    const documents = join(tempBase, "Documents");
    await mkdir(documents);
    await writeJson(join(targetHome, "data", "learner", "existing.json"), { test: true });
    const plan = resolveSandboxPaths({ env: {
      INNO_DESKTOP_SANDBOX_ROOT: tempBase,
      INNO_DESKTOP_SANDBOX_DOCUMENTS: documents,
      INNO_DESKTOP_SANDBOX_USERDATA: targetHome,
      INNO_DESKTOP_SANDBOX_LEGACY_USERDATA: sourceHome,
    } })!;
    prepareSandboxDirectories(plan);
    expect((await inspectAlphaMigration({ sourceHome, targetHome })).state).toBe("conflict");
  });

  it("reports no_source on a fresh install", async () => {
    const res = await inspectAlphaMigration({ sourceHome, targetHome });
    expect(res.state).toBe("no_source");
  });

  it("migrates double-course contradictory materials, SQLite WAL/SHM, skills, remaps internal workspace, strips unknown UI keys, excludes Chromium/logs, and writes redacted marker", async () => {
    const { mathHash, pyHash } = await seedAlphaHome();
    const out = await runAlphaMigration({
      sourceHome,
      targetHome,
      isSourceProcessRunning: async () => false,
    });
    expect(out.migrated).toBe(true);
    expect(out.marker?.summary).toEqual({ courses: 2, sessions: 1, l2Sources: 2, skills: 1 });

    // Contradictory raw files preserved byte-for-byte
    expect(sha256(readFileSync(join(targetHome, "data", "l2", "raw", "uploads", "math-var.md")))).toBe(mathHash);
    expect(sha256(readFileSync(join(targetHome, "data", "l2", "raw", "uploads", "py-var.md")))).toBe(pyHash);
    // SQLite + WAL/SHM copied
    expect(existsSync(join(targetHome, "data", "l2", "index.db-wal"))).toBe(true);
    expect(existsSync(join(targetHome, "data", "l2", "index.db-shm"))).toBe(true);
    // Logs, tmp, Chromium dirs excluded
    expect(existsSync(join(targetHome, "data", "log"))).toBe(false);
    expect(existsSync(join(targetHome, "config", "stale.tmp"))).toBe(false);
    expect(existsSync(join(targetHome, "Cache"))).toBe(false);
    expect(existsSync(join(targetHome, "Local Storage"))).toBe(false);
    expect(existsSync(join(targetHome, "lockfile"))).toBe(false);
    // ui-state allowlisted & internal workspace remapped
    const ui = JSON.parse(await readFile(join(targetHome, "ui-state.json"), "utf-8"));
    expect(ui.unknownDebugKey).toBeUndefined();
    expect(ui.closeBehavior).toBe("quit");
    expect(ui.workspace.path).toBe(join(targetHome, "workspace"));
    // Redacted marker leaks no key, path or course title
    const markerText = await readFile(join(targetHome, MIGRATION_MARKER_FILE), "utf-8");
    expect(markerText).not.toContain("secret-should-not-leak");
    expect(markerText).not.toContain("My Learning Agent");
    expect(markerText).not.toContain("初中数学");
    // Source left untouched
    expect(existsSync(join(sourceHome, "data", "log", "server-2026-12-27.log"))).toBe(true);
    expect(existsSync(join(targetHome, MIGRATION_JOURNAL_FILE))).toBe(false);
    expect(existsSync(join(targetHome, MIGRATION_STAGING_DIR))).toBe(false);
  });

  it("keeps external custom workspace reference without copying the external directory", async () => {
    await seedAlphaHome();
    const externalWs = join(tempBase, "ExternalDocs");
    await mkdir(externalWs, { recursive: true });
    await writeFile(join(externalWs, "big.bin"), "external");
    await writeJson(join(sourceHome, "ui-state.json"), { workspace: { path: externalWs } });
    const out = await runAlphaMigration({ sourceHome, targetHome, isSourceProcessRunning: async () => false });
    expect(out.migrated).toBe(true);
    expect(existsSync(join(targetHome, "workspace"))).toBe(false);
    const ui = JSON.parse(await readFile(join(targetHome, "ui-state.json"), "utf-8"));
    expect(ui.workspace.path).toBe(externalWs);
  });

  it("is idempotent on second launch (already_migrated)", async () => {
    await seedAlphaHome();
    const first = await runAlphaMigration({ sourceHome, targetHome, isSourceProcessRunning: async () => false });
    expect(first.migrated).toBe(true);
    const second = await runAlphaMigration({ sourceHome, targetHome, isSourceProcessRunning: async () => false });
    expect(second.migrated).toBe(false);
    expect(second.reason).toBe("already_migrated");
  });

  it("refuses to merge when both source and target are non-empty (conflict)", async () => {
    await seedAlphaHome();
    await writeJson(join(targetHome, "config", "config.json"), { defaultProvider: "local", providers: { local: {} } });
    const inspect = await inspectAlphaMigration({ sourceHome, targetHome });
    expect(inspect.state).toBe("conflict");
    const run = await runAlphaMigration({ sourceHome, targetHome, isSourceProcessRunning: async () => false });
    expect(run.migrated).toBe(false);
    expect(run.reason).toBe("conflict");
    expect(existsSync(join(targetHome, "data", "courses", "state.json"))).toBe(false);
  });

  it("refuses overlapping source and target paths", async () => {
    await seedAlphaHome();
    const nestedTarget = join(sourceHome, "nested-target");
    const inspect = await inspectAlphaMigration({ sourceHome, targetHome: nestedTarget });
    expect(inspect.state).toBe("unsafe_path");
    expect(inspect.reason).toBe("overlap");
  });

  it("refuses symlink/junction source or target", async () => {
    await seedAlphaHome();
    const linkSource = join(tempBase, "linked-source");
    let created = true;
    try {
      await symlink(sourceHome, linkSource, process.platform === "win32" ? "junction" : "dir");
    } catch {
      created = false;
    }
    if (!created) return;
    const inspect = await inspectAlphaMigration({ sourceHome: linkSource, targetHome });
    expect(inspect.state).toBe("unsafe_path");
    expect(inspect.reason).toBe("UNSAFE_LINK");
  });

  it("refuses migration when lock file is present or Alpha process is running", async () => {
    await seedAlphaHome();
    const procLocked = await runAlphaMigration({ sourceHome, targetHome, isSourceProcessRunning: async () => true });
    expect(procLocked.migrated).toBe(false);
    expect(procLocked.reason).toBe("locked");
    expect(procLocked.detail).toBe("source_process_running");

    await writeFile(join(sourceHome, "data", "courses.writer.lock"), "pid=123");
    const fileLocked = await runAlphaMigration({ sourceHome, targetHome, isSourceProcessRunning: async () => false });
    expect(fileLocked.migrated).toBe(false);
    expect(fileLocked.reason).toBe("locked");
    expect(fileLocked.detail).toBe("lock_files_present");
    expect(fileLocked.lockCount).toBe(1);
  });

  it("cleans staging on injected copy failure (including ENOSPC) and succeeds cleanly on retry", async () => {
    await seedAlphaHome();
    await expect(
      runAlphaMigration({
        sourceHome,
        targetHome,
        isSourceProcessRunning: async () => false,
        fsOps: {
          copyFile: async () => {
            throw Object.assign(new Error("no space left"), { code: "ENOSPC" });
          },
        },
      }),
    ).rejects.toThrow(/no space left/);
    expect(existsSync(join(targetHome, MIGRATION_STAGING_DIR))).toBe(false);
    expect(existsSync(join(targetHome, MIGRATION_JOURNAL_FILE))).toBe(false);
    expect(existsSync(join(targetHome, MIGRATION_MARKER_FILE))).toBe(false);

    const retry = await runAlphaMigration({ sourceHome, targetHome, isSourceProcessRunning: async () => false });
    expect(retry.migrated).toBe(true);
  });

  it("recovers forward from an injected mid-commit rename failure via migration-journal.json", async () => {
    await seedAlphaHome();
    let renames = 0;
    const realRename = (await import("node:fs/promises")).rename;
    await expect(
      runAlphaMigration({
        sourceHome,
        targetHome,
        isSourceProcessRunning: async () => false,
        fsOps: {
          rename: async (from: string, to: string) => {
            renames += 1;
            if (renames === 2) throw new Error("simulated crash mid-commit");
            return realRename(from, to);
          },
        },
      }),
    ).rejects.toThrow(/simulated crash/);

    // Journal remains present so recovery completes forward deterministically.
    expect(existsSync(join(targetHome, MIGRATION_JOURNAL_FILE))).toBe(true);
    const rec = await recoverInterruptedMigration({ targetHome });
    expect(rec.action).toBe("recovered_commit");
    expect(existsSync(join(targetHome, MIGRATION_MARKER_FILE))).toBe(true);
    expect(existsSync(join(targetHome, MIGRATION_JOURNAL_FILE))).toBe(false);
    expect(existsSync(join(targetHome, MIGRATION_STAGING_DIR))).toBe(false);
    expect(existsSync(join(targetHome, "data", "courses", "state.json"))).toBe(true);
  });

  it("marks target non-empty when legacy .inno-agent import marker exists (mutual exclusion)", async () => {
    await seedAlphaHome();
    await writeJson(join(targetHome, "legacy-import.json"), { imported: true });
    const inspect = await inspectAlphaMigration({ sourceHome, targetHome });
    expect(inspect.state).toBe("conflict");
  });

  it("refuses migration while real CourseStore holds writer lock, then migrates cleanly after close()", async () => {
    const srcStore = new CourseStore({ dataDir: join(sourceHome, "data") });
    const math = await srcStore.createCourse({ title: "初中数学" });
    const py = await srcStore.createCourse({ title: "Python 编程" });
    expect(math.course_id).not.toBe(py.course_id);

    // While CourseStore is open, its real writer lock must block migration.
    const locked = await runAlphaMigration({
      sourceHome,
      targetHome,
      isSourceProcessRunning: async () => false,
    });
    expect(locked.migrated).toBe(false);
    expect(locked.reason).toBe("locked");
    expect(locked.detail).toBe("lock_files_present");

    await srcStore.close();

    const out = await runAlphaMigration({
      sourceHome,
      targetHome,
      isSourceProcessRunning: async () => false,
    });
    expect(out.migrated).toBe(true);
    expect(out.marker?.summary.courses).toBe(2);

    const dstStore = new CourseStore({ dataDir: join(targetHome, "data") });
    try {
      const migrated = await dstStore.listCourses();
      expect(migrated.map((c) => c.course_id).sort()).toEqual([math.course_id, py.course_id].sort());
    } finally {
      await dstStore.close();
    }
  });
});

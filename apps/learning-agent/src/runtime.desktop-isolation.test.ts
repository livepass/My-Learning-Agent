import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolveRuntimePaths } from "./runtime.js";

const ENV_KEYS = [
  "INNO_DESKTOP",
  "INNO_HOME",
  "INNO_CONFIG_DIR",
  "INNO_CONFIG_FILE",
  "INNO_DATA_DIR",
  "INNO_SKILLS_DIR",
  "INNO_WORKSPACE_DIR",
  "INIT_CWD",
] as const;

let tempBase = "";
const savedEnv = new Map<string, string | undefined>();

function setEnv(overrides: Partial<Record<(typeof ENV_KEYS)[number], string>>) {
  for (const key of ENV_KEYS) {
    if (!savedEnv.has(key)) savedEnv.set(key, process.env[key]);
    if (overrides[key] === undefined) delete process.env[key];
    else process.env[key] = overrides[key];
  }
}

afterEach(() => {
  for (const [key, value] of savedEnv.entries()) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  savedEnv.clear();
  if (tempBase) {
    rmSync(tempBase, { recursive: true, force: true });
    tempBase = "";
  }
});

describe("desktop runtime path isolation", () => {
  it("never falls back to cwd/.inno, cwd/data, or ~/.inno-agent when desktop env vars are explicit", () => {
    tempBase = mkdtempSync(join(tmpdir(), "ls-rt-iso-"));
    const fakeCwd = join(tempBase, "fake-cwd");
    const appHome = join(tempBase, "LearnSpace");
    // Plant legacy traps in fakeCwd
    mkdirSync(join(fakeCwd, ".inno", "skills"), { recursive: true });
    mkdirSync(join(fakeCwd, "data"), { recursive: true });
    writeFileSync(join(fakeCwd, ".inno", "config.json"), "{}");

    setEnv({
      INNO_DESKTOP: "1",
      INIT_CWD: fakeCwd,
      INNO_HOME: appHome,
      INNO_CONFIG_DIR: join(appHome, "config"),
      INNO_CONFIG_FILE: join(appHome, "config", "config.json"),
      INNO_DATA_DIR: join(appHome, "data"),
      INNO_SKILLS_DIR: join(appHome, "skills"),
      INNO_WORKSPACE_DIR: join(appHome, "workspace"),
    });

    const paths = resolveRuntimePaths();
    const dotInno = join(homedir(), ".inno-agent");

    expect(paths.configDir).toBe(join(appHome, "config"));
    expect(paths.configPath).toBe(join(appHome, "config", "config.json"));
    expect(paths.dataDir).toBe(join(appHome, "data"));
    expect(paths.skillsDir).toBe(join(appHome, "skills"));
    expect(paths.workspaceDir).toBe(join(appHome, "workspace"));
    expect(paths.learnerDataDir).toBe(join(appHome, "data", "learner"));
    expect(paths.l2DataDir).toBe(join(appHome, "data", "l2"));
    expect(paths.l3DataDir).toBe(join(appHome, "data", "l3"));

    for (const p of [paths.configDir, paths.configPath, paths.dataDir, paths.skillsDir, paths.workspaceDir]) {
      expect(p.startsWith(fakeCwd)).toBe(false);
      expect(p.startsWith(dotInno)).toBe(false);
    }
  });
});

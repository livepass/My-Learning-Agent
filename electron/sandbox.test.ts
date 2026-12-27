import { existsSync, realpathSync, statSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	applySandboxEnvironment,
	buildSandboxEnvironment,
	isInside,
	prepareSandboxDirectories,
	resolveSandboxPaths,
	verifySandboxLayout,
} from "./sandbox.js";

/**
 * E5.3-A-R1 (P1) — the sandbox guard that exists because a harness once deleted
 * a real profile directory.
 *
 * Every case here is a way a "redirect" could silently fail to redirect. The
 * rule the module enforces: a sandbox run needs an approved root, an explicit
 * userData *and* Documents root, every path must resolve inside the root, and
 * nothing may overlap the real profile, the source checkout or the install
 * directory. All directories below are synthetic temp fixtures.
 */

let root: string;
let outside: string;

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "e53-sandbox-"));
	outside = await mkdtemp(join(tmpdir(), "e53-outside-"));
});

afterEach(async () => {
	await rm(root, { recursive: true, force: true });
	await rm(outside, { recursive: true, force: true });
});

async function makeDir(base: string, ...segments: string[]): Promise<string> {
	const dir = join(base, ...segments);
	await mkdir(dir, { recursive: true });
	return dir;
}

async function validEnv() {
	const userData = await makeDir(root, "profile");
	const documents = await makeDir(root, "docs");
	return {
		INNO_DESKTOP_SANDBOX_ROOT: root,
		INNO_DESKTOP_SANDBOX_USERDATA: userData,
		INNO_DESKTOP_SANDBOX_DOCUMENTS: documents,
	};
}


type LinkResult = { ok: true } | { ok: false; reason: string };

/**
 * Create a real directory junction (Windows) / directory symlink (POSIX) without
 * any elevation. If the environment refuses, the caller records an explicit
 * SKIP with this reason — it never turns into a silent pass.
 */
async function createDirLink(target: string, linkPath: string): Promise<LinkResult> {
	try {
		await symlink(target, linkPath, process.platform === "win32" ? "junction" : "dir");
		return { ok: true };
	} catch (error) {
		return { ok: false, reason: error instanceof Error ? error.message : String(error) };
	}
}

describe("resolveSandboxPaths", () => {
	it("is a no-op when no sandbox variable is set (normal user launch)", () => {
		expect(resolveSandboxPaths({ env: {} })).toBeNull();
		expect(resolveSandboxPaths({ env: { INNO_DESKTOP_SANDBOX_ROOT: "   " } })).toBeNull();
	});

	it("refuses a userData path without an approved root", async () => {
		const userData = await makeDir(root, "profile");
		expect(() => resolveSandboxPaths({
			env: { INNO_DESKTOP_SANDBOX_USERDATA: userData },
		})).toThrow(/ROOT/i);
	});

	it("requires an explicit Documents root (no silent fallback to the real one)", async () => {
		const userData = await makeDir(root, "profile");
		expect(() => resolveSandboxPaths({
			env: { INNO_DESKTOP_SANDBOX_ROOT: root, INNO_DESKTOP_SANDBOX_USERDATA: userData },
		})).toThrow(/DOCUMENTS/i);
	});

	it("accepts a valid plan and derives every writable location inside the root", async () => {
		const env = await validEnv();
		const result = resolveSandboxPaths({ env })!;
		expect(result.root).toBe(resolve(root));
		expect(result.userData).toBe(resolve(env.INNO_DESKTOP_SANDBOX_USERDATA));
		expect(result.documents).toBe(resolve(env.INNO_DESKTOP_SANDBOX_DOCUMENTS));
		for (const key of [
			"sessionData", "temp", "home", "appData", "localAppData",
			"config", "data", "learner", "l2", "l3", "logs", "sessions", "skills", "workspace",
		] as const) {
			expect(isInside(result[key], result.root)).toBe(true);
		}
		expect(result.sessionData).not.toBe(result.userData);
		expect(result.logs).toBe(join(result.data, "log"));
	});

	it("refuses a userData outside the approved root", async () => {
		const userData = await makeDir(outside, "profile");
		const documents = await makeDir(root, "docs");
		expect(() => resolveSandboxPaths({
			env: {
				INNO_DESKTOP_SANDBOX_ROOT: root,
				INNO_DESKTOP_SANDBOX_USERDATA: userData,
				INNO_DESKTOP_SANDBOX_DOCUMENTS: documents,
			},
		})).toThrow(/inside/i);
	});

	it("refuses a relative path", async () => {
		await makeDir(root, "profile");
		const documents = await makeDir(root, "docs");
		expect(() => resolveSandboxPaths({
			env: {
				INNO_DESKTOP_SANDBOX_ROOT: root,
				INNO_DESKTOP_SANDBOX_USERDATA: "relative/dir",
				INNO_DESKTOP_SANDBOX_DOCUMENTS: documents,
			},
		})).toThrow(/absolute/i);
	});

	it("refuses a directory that does not exist yet", async () => {
		const documents = await makeDir(root, "docs");
		expect(() => resolveSandboxPaths({
			env: {
				INNO_DESKTOP_SANDBOX_ROOT: root,
				INNO_DESKTOP_SANDBOX_USERDATA: join(root, "missing"),
				INNO_DESKTOP_SANDBOX_DOCUMENTS: documents,
			},
		})).toThrow(/exist/i);
	});

	it("refuses a regular file masquerading as a directory", async () => {
		const documents = await makeDir(root, "docs");
		const file = join(root, "profile");
		await writeFile(file, "not a directory");
		expect(() => resolveSandboxPaths({
			env: {
				INNO_DESKTOP_SANDBOX_ROOT: root,
				INNO_DESKTOP_SANDBOX_USERDATA: file,
				INNO_DESKTOP_SANDBOX_DOCUMENTS: documents,
			},
		})).toThrow(/directory/i);
	});

	it("refuses a UNC or device path", async () => {
		const documents = await makeDir(root, "docs");
		expect(() => resolveSandboxPaths({
			env: {
				INNO_DESKTOP_SANDBOX_ROOT: root,
				INNO_DESKTOP_SANDBOX_USERDATA: "\\\\server\\share\\profile",
				INNO_DESKTOP_SANDBOX_DOCUMENTS: documents,
			},
		})).toThrow(/UNC|device/i);
		expect(() => resolveSandboxPaths({
			env: {
				INNO_DESKTOP_SANDBOX_ROOT: root,
				INNO_DESKTOP_SANDBOX_USERDATA: "\\\\?\\C:\\profile",
				INNO_DESKTOP_SANDBOX_DOCUMENTS: documents,
			},
		})).toThrow(/UNC|device/i);
	});

	it("refuses a drive root, a drive-relative path and a '..' segment", async () => {
		const documents = await makeDir(root, "docs");
		const userData = await makeDir(root, "profile");
		const env = (value: string) => ({
			INNO_DESKTOP_SANDBOX_ROOT: root,
			INNO_DESKTOP_SANDBOX_USERDATA: value,
			INNO_DESKTOP_SANDBOX_DOCUMENTS: documents,
		});
		expect(() => resolveSandboxPaths({ env: env(`${root}\\..\\outside`) })).toThrow(/\.\./);
		if (process.platform === "win32") {
			expect(() => resolveSandboxPaths({ env: env("C:") })).toThrow(/drive-relative|absolute/i);
			expect(() => resolveSandboxPaths({ env: env("C:profile") })).toThrow(/drive-relative/i);
			expect(() => resolveSandboxPaths({ env: env("C:\\") })).toThrow(/drive root/i);
			expect(() => resolveSandboxPaths({ env: env("/profile") })).toThrow(/drive letter/i);
		}
		expect(() => resolveSandboxPaths({ env: env(userData) })).not.toThrow();
	});

	it("refuses a sandbox that overlaps a forbidden root", async () => {
		const env = await validEnv();
		expect(() => resolveSandboxPaths({ env, forbiddenRoots: [root] })).toThrow(/overlap/i);
		expect(() => resolveSandboxPaths({ env, appPath: root })).toThrow(/overlap/i);
		expect(() => resolveSandboxPaths({ env, forbiddenRoots: [join(root, "profile")] })).toThrow(/overlap/i);
	});

	it("treats paths case-insensitively on Windows when checking containment", async () => {
		const env = await validEnv();
		if (process.platform !== "win32") return;
		const upper = {
			...env,
			INNO_DESKTOP_SANDBOX_ROOT: root.toUpperCase(),
		};
		const result = resolveSandboxPaths({ env: upper });
		expect(result).not.toBeNull();
		expect(isInside(join(root, "profile"), root.toUpperCase())).toBe(true);
		expect(isInside(`${root}x`, root)).toBe(false);
	});

	it("refuses Documents equal to or overlapping userData", async () => {
		const userData = await makeDir(root, "profile");
		expect(() => resolveSandboxPaths({
			env: {
				INNO_DESKTOP_SANDBOX_ROOT: root,
				INNO_DESKTOP_SANDBOX_USERDATA: userData,
				INNO_DESKTOP_SANDBOX_DOCUMENTS: userData,
			},
		})).toThrow(/differ/i);
		const nested = await makeDir(root, "profile", "docs");
		expect(() => resolveSandboxPaths({
			env: {
				INNO_DESKTOP_SANDBOX_ROOT: root,
				INNO_DESKTOP_SANDBOX_USERDATA: userData,
				INNO_DESKTOP_SANDBOX_DOCUMENTS: nested,
			},
		})).toThrow(/overlap/i);
	});

	it("refuses Documents outside the approved root", async () => {
		const userData = await makeDir(root, "profile");
		expect(() => resolveSandboxPaths({
			env: {
				INNO_DESKTOP_SANDBOX_ROOT: root,
				INNO_DESKTOP_SANDBOX_USERDATA: userData,
				INNO_DESKTOP_SANDBOX_DOCUMENTS: outside,
			},
		})).toThrow(/inside/i);
	});

	it("refuses a path that goes through a junction/symlink pointing outside the root", async (ctx) => {
		const env = await validEnv();
		const link = join(root, "link-out");
		const created = await createDirLink(outside, link);
		if (!created.ok) {
			ctx.skip(`directory junction/symlink could not be created in this environment: ${created.reason}`);
			return;
		}
		// Creation succeeded, so the guard MUST reject it (no silent pass).
		expect(existsSync(link)).toBe(true);
		const inside = await makeDir(outside, "profile");
		expect(() => resolveSandboxPaths({
			env: {
				INNO_DESKTOP_SANDBOX_ROOT: root,
				INNO_DESKTOP_SANDBOX_USERDATA: link,
				INNO_DESKTOP_SANDBOX_DOCUMENTS: env.INNO_DESKTOP_SANDBOX_DOCUMENTS,
			},
		})).toThrow(/symlink|junction|reparse/i);
		expect(() => resolveSandboxPaths({
			env: {
				INNO_DESKTOP_SANDBOX_ROOT: root,
				INNO_DESKTOP_SANDBOX_USERDATA: inside,
				INNO_DESKTOP_SANDBOX_DOCUMENTS: env.INNO_DESKTOP_SANDBOX_DOCUMENTS,
			},
		})).toThrow(/inside/i);
	});
});

describe("layout preparation and environment", () => {
	it("creates the real write directories (courses, records, sessions, memory, logs, config, skills, workspace) inside the root", async () => {
		const env = await validEnv();
		const plan = resolveSandboxPaths({ env })!;
		prepareSandboxDirectories(plan);
		for (const key of [
			"data", "learner", "l2", "l3", "logs", "sessions", "config", "skills", "workspace",
			"sessionData", "temp", "home", "appData", "localAppData",
		] as const) {
			const dir = plan[key];
			expect(existsSync(dir), `${key} should exist`).toBe(true);
			expect(statSync(dir).isDirectory(), `${key} should be a directory`).toBe(true);
			expect(isInside(realpathSync(dir), realpathSync(plan.root)), `${key} should stay inside the root`).toBe(true);
		}
		expect(plan.logs).toBe(join(plan.data, "log"));
		expect(plan.sessions).toBe(join(plan.data, "sessions"));
		expect(plan.learner).toBe(join(plan.data, "learner"));
		expect(plan.l2).toBe(join(plan.data, "l2"));
		expect(plan.l3).toBe(join(plan.data, "l3"));
		expect(verifySandboxLayout(plan)).toBe(plan);
	});

	it("creates derived directories inside the root and re-verifies them", async () => {
		const env = await validEnv();
		const plan = resolveSandboxPaths({ env })!;
		prepareSandboxDirectories(plan);
		expect(verifySandboxLayout(plan)).toBe(plan);
		const withEnv = buildSandboxEnvironment(plan, {
			PATH: "C:\\Windows",
			APPDATA: "C:\\Users\\operator\\AppData\\Roaming",
			OPENAI_API_KEY: "must-not-leak",
			TEMP: "C:\\Users\\operator\\AppData\\Local\\Temp",
		});
		expect(withEnv.TEMP).toBe(plan.temp);
		expect(withEnv.TMP).toBe(plan.temp);
		expect(withEnv.HOME).toBe(plan.home);
		expect(withEnv.USERPROFILE).toBe(plan.home);
		expect(withEnv.APPDATA).toBe(plan.appData);
		expect(withEnv.LOCALAPPDATA).toBe(plan.localAppData);
		expect(withEnv.INIT_CWD).toBe(plan.home);
		expect(withEnv.PATH).toBe("C:\\Windows");
		expect(Object.keys(withEnv).some((key) => /KEY|TOKEN|SECRET/i.test(key))).toBe(false);
	});

	it("replaces a process environment object with the whitelist (no operator credentials kept)", async () => {
		const env = await validEnv();
		const plan = resolveSandboxPaths({ env })!;
		const target: Record<string, string | undefined> = {
			PATH: "C:\\Windows",
			TEMP: "C:\\Users\\operator\\Temp",
			APPDATA: "C:\\Users\\operator\\AppData\\Roaming",
			OPENAI_API_KEY: "sk-operator-secret",
			ANTHROPIC_API_KEY: "operator-secret-2",
			HTTP_PROXY: "http://operator-proxy",
		};
		applySandboxEnvironment(plan, target);
		expect(target.TEMP).toBe(plan.temp);
		expect(target.TMP).toBe(plan.temp);
		expect(target.HOME).toBe(plan.home);
		expect(target.APPDATA).toBe(plan.appData);
		expect(target.LOCALAPPDATA).toBe(plan.localAppData);
		expect(target.INIT_CWD).toBe(plan.home);
		expect(target.OPENAI_API_KEY).toBeUndefined();
		expect(target.ANTHROPIC_API_KEY).toBeUndefined();
		expect(target.HTTP_PROXY).toBeUndefined();
		expect(target.PATH).toBe("C:\\Windows");
	});

	it("refuses a key file path (config.json) that is a directory", async () => {
		const env = await validEnv();
		const plan = resolveSandboxPaths({ env })!;
		await mkdir(plan.configFile, { recursive: true });
		expect(() => verifySandboxLayout(plan)).toThrow(/regular file/i);
	});

	it("detects a derived directory that was replaced by a link out of the root", async (ctx) => {
		const env = await validEnv();
		const plan = resolveSandboxPaths({ env })!;
		const created = await createDirLink(outside, plan.temp);
		if (!created.ok) {
			ctx.skip(`directory junction/symlink could not be created in this environment: ${created.reason}`);
			return;
		}
		expect(() => verifySandboxLayout(plan)).toThrow(/symlink|junction|reparse/i);
	});

	it("detects a real data subdirectory (data/learner) replaced by a link out of the root", async (ctx) => {
		const env = await validEnv();
		const plan = resolveSandboxPaths({ env })!;
		prepareSandboxDirectories(plan);
		await rm(plan.learner, { recursive: true, force: true });
		const created = await createDirLink(outside, plan.learner);
		if (!created.ok) {
			ctx.skip(`directory junction/symlink could not be created in this environment: ${created.reason}`);
			return;
		}
		expect(() => verifySandboxLayout(plan)).toThrow(/symlink|junction|reparse/i);
	});

	it("detects a key file (ui-state.json) replaced by a link out of the root", async (ctx) => {
		const env = await validEnv();
		const plan = resolveSandboxPaths({ env })!;
		prepareSandboxDirectories(plan);
		const created = await createDirLink(outside, plan.uiState);
		if (!created.ok) {
			ctx.skip(`directory junction/symlink could not be created in this environment: ${created.reason}`);
			return;
		}
		expect(() => verifySandboxLayout(plan)).toThrow(/symlink|junction|reparse/i);
	});
	it("accepts a valid INNO_DESKTOP_SANDBOX_LEGACY_USERDATA inside root and rejects outside or overlapping paths", async () => {
		const env = await validEnv();
		const legacy = await makeDir(root, "legacy-alpha");
		const plan = resolveSandboxPaths({
			env: { ...env, INNO_DESKTOP_SANDBOX_LEGACY_USERDATA: legacy },
		})!;
		expect(plan.legacyUserData).toBe(resolve(legacy));
		expect(() => verifySandboxLayout(plan)).not.toThrow();

		const outsideLegacy = await makeDir(outside, "legacy-alpha");
		expect(() => resolveSandboxPaths({
			env: { ...env, INNO_DESKTOP_SANDBOX_LEGACY_USERDATA: outsideLegacy },
		})).toThrow(/inside/i);

		const overlappingLegacy = await makeDir(env.INNO_DESKTOP_SANDBOX_USERDATA, "nested-legacy");
		expect(() => resolveSandboxPaths({
			env: { ...env, INNO_DESKTOP_SANDBOX_LEGACY_USERDATA: overlappingLegacy },
		})).toThrow(/overlap/i);

		expect(() => resolveSandboxPaths({
			env: { ...env, INNO_DESKTOP_SANDBOX_LEGACY_USERDATA: env.INNO_DESKTOP_SANDBOX_DOCUMENTS },
		})).toThrow(/overlap/i);
	});
});

describe("isInside", () => {
	it("matches a child path and the path itself, but not a sibling prefix", () => {
		expect(isInside(join(root, "a", "b"), join(root, "a"))).toBe(true);
		expect(isInside(join(root, "a"), join(root, "a"))).toBe(true);
		expect(isInside(join(root, "ab"), join(root, "a"))).toBe(false);
	});
});

import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isInside, resolveSandboxPaths } from "./sandbox.js";

/**
 * E5.3-A-R1 (P1) — the sandbox guard that exists because a harness once deleted
 * a real profile directory.
 *
 * Every case here is a way a "redirect" could silently fail to redirect. The
 * rule the module enforces: a sandbox run needs an approved root, every path
 * must resolve inside it, and nothing may overlap the real profile, the source
 * checkout or the install directory.
 */

let root: string;

beforeEach(async () => {
	root = await mkdtemp(join(tmpdir(), "e53-sandbox-"));
});

afterEach(async () => {
	await rm(root, { recursive: true, force: true });
});

async function makeDir(...segments: string[]): Promise<string> {
	const dir = join(root, ...segments);
	await mkdir(dir, { recursive: true });
	return dir;
}

describe("resolveSandboxPaths", () => {
	it("is a no-op when no sandbox variable is set (normal user launch)", () => {
		expect(resolveSandboxPaths({ env: {} })).toBeNull();
		expect(resolveSandboxPaths({ env: { INNO_DESKTOP_SANDBOX_ROOT: "   " } })).toBeNull();
	});

	it("refuses a userData path without an approved root", async () => {
		const userData = await makeDir("profile");
		expect(() => resolveSandboxPaths({
			env: { INNO_DESKTOP_SANDBOX_USERDATA: userData },
		})).toThrow(/ROOT/i);
	});

	it("accepts a userData inside the approved root", async () => {
		const userData = await makeDir("profile");
		const result = resolveSandboxPaths({
			env: { INNO_DESKTOP_SANDBOX_ROOT: root, INNO_DESKTOP_SANDBOX_USERDATA: userData },
		});
		expect(result).toEqual({ root: resolve(root), userData: resolve(userData), documents: null });
	});

	it("refuses a userData outside the approved root", async () => {
		const outside = await mkdtemp(join(tmpdir(), "e53-outside-"));
		try {
			const userData = join(outside, "profile");
			await mkdir(userData);
			expect(() => resolveSandboxPaths({
				env: { INNO_DESKTOP_SANDBOX_ROOT: root, INNO_DESKTOP_SANDBOX_USERDATA: userData },
			})).toThrow(/inside/i);
		} finally {
			await rm(outside, { recursive: true, force: true });
		}
	});

	it("refuses a relative path", async () => {
		await makeDir("profile");
		expect(() => resolveSandboxPaths({
			env: { INNO_DESKTOP_SANDBOX_ROOT: root, INNO_DESKTOP_SANDBOX_USERDATA: "relative/dir" },
		})).toThrow(/absolute/i);
	});

	it("refuses a directory that does not exist yet", () => {
		expect(() => resolveSandboxPaths({
			env: {
				INNO_DESKTOP_SANDBOX_ROOT: root,
				INNO_DESKTOP_SANDBOX_USERDATA: join(root, "missing"),
			},
		})).toThrow(/exist/i);
	});

	it("refuses a UNC or device path", () => {
		expect(() => resolveSandboxPaths({
			env: {
				INNO_DESKTOP_SANDBOX_ROOT: root,
				INNO_DESKTOP_SANDBOX_USERDATA: "\\\\server\\share\\profile",
			},
		})).toThrow(/UNC|device/i);
	});

	it("refuses a sandbox that overlaps a forbidden root", async () => {
		const userData = await makeDir("profile");
		expect(() => resolveSandboxPaths({
			env: { INNO_DESKTOP_SANDBOX_ROOT: root, INNO_DESKTOP_SANDBOX_USERDATA: userData },
			forbiddenRoots: [root],
		})).toThrow(/overlap/i);
	});

	it("refuses Documents equal to userData", async () => {
		const userData = await makeDir("profile");
		expect(() => resolveSandboxPaths({
			env: {
				INNO_DESKTOP_SANDBOX_ROOT: root,
				INNO_DESKTOP_SANDBOX_USERDATA: userData,
				INNO_DESKTOP_SANDBOX_DOCUMENTS: userData,
			},
		})).toThrow(/differ/i);
	});

	it("carries a separate Documents root inside the approved root", async () => {
		const userData = await makeDir("profile");
		const documents = await makeDir("docs");
		const result = resolveSandboxPaths({
			env: {
				INNO_DESKTOP_SANDBOX_ROOT: root,
				INNO_DESKTOP_SANDBOX_USERDATA: userData,
				INNO_DESKTOP_SANDBOX_DOCUMENTS: documents,
			},
		});
		expect(result).toEqual({
			root: resolve(root),
			userData: resolve(userData),
			documents: resolve(documents),
		});
	});

	it("refuses a Documents root outside the approved root", async () => {
		const userData = await makeDir("profile");
		const outside = await mkdtemp(join(tmpdir(), "e53-docs-"));
		try {
			expect(() => resolveSandboxPaths({
				env: {
					INNO_DESKTOP_SANDBOX_ROOT: root,
					INNO_DESKTOP_SANDBOX_USERDATA: userData,
					INNO_DESKTOP_SANDBOX_DOCUMENTS: outside,
				},
			})).toThrow(/inside/i);
		} finally {
			await rm(outside, { recursive: true, force: true });
		}
	});
});

describe("isInside", () => {
	it("matches a child path and the path itself, but not a sibling prefix", () => {
		expect(isInside(join(root, "a", "b"), join(root, "a"))).toBe(true);
		expect(isInside(join(root, "a"), join(root, "a"))).toBe(true);
		expect(isInside(join(root, "ab"), join(root, "a"))).toBe(false);
	});
});

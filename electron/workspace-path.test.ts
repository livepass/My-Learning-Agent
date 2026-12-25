import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	defaultWorkspaceIo,
	pathShapeRejection,
	selectDesktopWorkspace,
	WORKSPACE_DIR_NAME,
	WORKSPACE_SOURCES,
} from "./workspace-path.js";

/**
 * E5.3-A-R2.2 (P0-01) — default workspace selection and safe fallback.
 * Every directory is a synthetic temp fixture; filesystem failures are injected
 * through the module's injectable io — no real ACL, no real disk root writes.
 */

let root: string;
let userData: string;
let documents: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "e53-workspace-"));
	userData = join(root, "user-data");
	documents = join(root, "documents");
	mkdirSync(userData, { recursive: true });
	mkdirSync(documents, { recursive: true });
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function failingIo(shouldFail: (path: string) => { code: string } | null) {
	return {
		...defaultWorkspaceIo,
		mkdirSync: vi.fn((path: string, options?: unknown) => {
			const failure = shouldFail(String(path));
			if (failure) throw Object.assign(new Error("injected " + failure.code), { code: failure.code });
			return defaultWorkspaceIo.mkdirSync(path, options as never);
		}),
	};
}

function select(overrides: Record<string, unknown> = {}) {
	return selectDesktopWorkspace({
		userDataDir: userData,
		documentsDir: documents,
		forbiddenRoots: [join(root, "install")],
		homeDir: join(root, "home"),
		...overrides,
	} as Parameters<typeof selectDesktopWorkspace>[0]);
}

describe("pathShapeRejection", () => {
	it("rejects unsafe path shapes and accepts normal absolute paths", () => {
		expect(pathShapeRejection("")).toBe("empty");
		expect(pathShapeRejection("   ")).toBe("empty");
		expect(pathShapeRejection("relative/dir")).toBe("relative_path");
		if (process.platform === "win32") {
			expect(pathShapeRejection("C:\\")).toBe("drive_root");
			expect(pathShapeRejection("D:\\")).toBe("drive_root");
			expect(pathShapeRejection("E:")).toBe("drive_relative_path");
			expect(pathShapeRejection("D:docs")).toBe("drive_relative_path");
			expect(pathShapeRejection("\\rooted")).toBe("root_relative_path");
			expect(pathShapeRejection("\\\\server\\share\\docs")).toBe("unc_or_device_path");
			expect(pathShapeRejection("\\\\?\\C:\\docs")).toBe("unc_or_device_path");
			expect(pathShapeRejection("C:\\Users\\name\\文档 目录")).toBeNull();
		}
		expect(pathShapeRejection(`${root}/a/../b`)).toBe("parent_reference");
	});
});

describe("A group: default workspace path selection", () => {
	it("A01 keeps the normal writable Documents workspace", () => {
		const result = select();
		expect(result.source).toBe(WORKSPACE_SOURCES.documents);
		expect(result.workspaceDir).toBe(join(resolve(documents), WORKSPACE_DIR_NAME));
		expect(existsSync(join(result.workspaceDir!, ".tmp"))).toBe(true);
		// Probe files are cleaned up after a successful verification.
		expect(readdirSync(result.workspaceDir!).filter((name) => name.includes(".inno-workspace-probe-"))).toEqual([]);
		expect(readdirSync(join(result.workspaceDir!, ".tmp")).filter((name) => name.includes(".inno-workspace-probe-"))).toEqual([]);
	});

	it.each(["C:\\", "D:\\", "E:\\"])("A02/A03 rejects drive root %s without creating anything there and falls back", (driveRoot) => {
		const mkdirSpy = vi.fn((path: string, options?: unknown) => defaultWorkspaceIo.mkdirSync(path, options as never));
		const result = select({ documentsDir: driveRoot, io: { ...defaultWorkspaceIo, mkdirSync: mkdirSpy } });
		expect(result.documentsRejectedReason).toBe("drive_root");
		expect(result.source).toBe(WORKSPACE_SOURCES.fallback);
		expect(result.workspaceDir).toBe(join(resolve(userData), "workspace"));
		expect(result.fallbackAttempted).toBe(true);
		expect(result.fallbackSucceeded).toBe(true);
		// Nothing was ever created under the drive root.
		for (const call of mkdirSpy.mock.calls) expect(String(call[0])).not.toMatch(/^[A-Za-z]:\\$/);
	});

	it("A04 falls back when Documents is empty or resolution throws", () => {
		expect(select({ documentsDir: "" }).source).toBe(WORKSPACE_SOURCES.fallback);
		const threw = select({ documentsDir: null, documentsError: "documents path unavailable" });
		expect(threw.documentsRejectedReason).toBe("documents_unavailable");
		expect(threw.source).toBe(WORKSPACE_SOURCES.fallback);
	});

	it("A05 accepts a Documents path with Chinese characters and spaces", () => {
		const chineseDocs = join(root, "文档 目录 张三");
		mkdirSync(chineseDocs, { recursive: true });
		const result = select({ documentsDir: chineseDocs });
		expect(result.source).toBe(WORKSPACE_SOURCES.documents);
		expect(result.workspaceDir).toBe(join(resolve(chineseDocs), WORKSPACE_DIR_NAME));
	});

	it("A06 accepts a legitimate subdirectory on another drive", () => {
		const memory = memoryIo([resolve("D:\\Docs"), resolve("D:\\Docs\\My Learning Agent")]);
		const result = select({ documentsDir: "D:\\Docs", io: memory });
		expect(result.source).toBe(WORKSPACE_SOURCES.documents);
		expect(result.workspaceDir).toBe(resolve("D:\\Docs\\My Learning Agent"));
	});

	it.each(["docs", "D:docs", "\\\\server\\share\\docs", "\\\\?\\D:\\docs", "/relative"])("A07 rejects unsafe Documents shapes (%s)", (bad) => {
		const result = select({ documentsDir: bad });
		expect(result.source).toBe(WORKSPACE_SOURCES.fallback);
		expect(result.documentsRejectedReason).toBe(pathShapeRejection(bad));
	});

	it("A08 falls back when Documents or the workspace target is a regular file", () => {
		const filePath = join(root, "documents-file");
		writeFileSync(filePath, "not a directory");
		const asFile = select({ documentsDir: filePath });
		expect(asFile.documentsRejectedReason).toBe("documents_not_directory");
		expect(asFile.source).toBe(WORKSPACE_SOURCES.fallback);

		writeFileSync(join(documents, WORKSPACE_DIR_NAME), "file occupying the workspace path");
		const targetFile = select();
		expect(targetFile.documentsRejectedReason).toBe("workspace_target_is_file");
		expect(targetFile.source).toBe(WORKSPACE_SOURCES.fallback);
	});

	it.each(["EPERM", "EACCES"])("A09/A10 falls back when creating the Documents workspace fails with %s", (code) => {
		const io = failingIo((path) => (path.includes(resolve(documents)) ? { code } : null));
		const result = select({ io });
		expect(result.source).toBe(WORKSPACE_SOURCES.fallback);
		expect(result.documentsRejectedReason).toBe("workspace_create_failed");
		expect(result.documentsErrorCode).toBe(code);
		expect(result.fallbackSucceeded).toBe(true);
		expect(existsSync(join(resolve(userData), "workspace", ".tmp"))).toBe(true);
	});

	it("A11 reports unavailable (or falls back) on EROFS and never pretends success", () => {
		const docsOnly = failingIo((path) => (path.includes(resolve(documents)) ? { code: "EROFS" } : null));
		expect(select({ io: docsOnly }).source).toBe(WORKSPACE_SOURCES.fallback);

		const everywhere = failingIo(() => ({ code: "EROFS" }));
		const result = select({ io: everywhere });
		expect(result.workspaceDir).toBeNull();
		expect(result.source).toBe(WORKSPACE_SOURCES.unavailable);
		expect(result.fallbackAttempted).toBe(true);
		expect(result.fallbackSucceeded).toBe(false);
		expect(result.errorCode).toBe("EROFS");
	});

	it("A12 falls back when the workspace exists but its .tmp directory cannot be created", () => {
		mkdirSync(join(documents, WORKSPACE_DIR_NAME), { recursive: true });
		const io = failingIo((path) => (path === join(resolve(documents), WORKSPACE_DIR_NAME, ".tmp") ? { code: "EPERM" } : null));
		const result = select({ io });
		expect(result.documentsRejectedReason).toBe("workspace_tmp_failed");
		expect(result.documentsErrorCode).toBe("EPERM");
		expect(result.source).toBe(WORKSPACE_SOURCES.fallback);
		expect(result.fallbackSucceeded).toBe(true);
	});

	it("A13 rejects a workspace that is a junction/symlink out of Documents", (ctx) => {
		const outside = join(root, "outside-target");
		mkdirSync(outside, { recursive: true });
		const link = join(documents, WORKSPACE_DIR_NAME);
		try {
			symlinkSync(outside, link, process.platform === "win32" ? "junction" : "dir");
		} catch (error) {
			ctx.skip(`directory junction/symlink could not be created: ${error instanceof Error ? error.message : String(error)}`);
			return;
		}
		const result = select();
		expect(result.documentsRejectedReason).toBe("workspace_target_unsafe");
		expect(result.documentsErrorCode).toBe("UNSAFE_LINK");
		expect(result.source).toBe(WORKSPACE_SOURCES.fallback);
	});

	it("A13b rejects a .tmp directory that is a junction inside an otherwise valid workspace", (ctx) => {
		const workspace = join(documents, WORKSPACE_DIR_NAME);
		mkdirSync(workspace, { recursive: true });
		const outside = join(root, "outside-tmp");
		mkdirSync(outside, { recursive: true });
		try {
			symlinkSync(outside, join(workspace, ".tmp"), process.platform === "win32" ? "junction" : "dir");
		} catch (error) {
			ctx.skip(`directory junction/symlink could not be created: ${error instanceof Error ? error.message : String(error)}`);
			return;
		}
		const result = select();
		expect(result.documentsRejectedReason).toBe("workspace_target_unsafe");
		expect(result.documentsErrorCode).toBe("UNSAFE_LINK");
		expect(result.source).toBe(WORKSPACE_SOURCES.fallback);
	});

	it("A14 distinguishes an unavailable fallback from an unavailable Documents", () => {
		const io = failingIo((path) => {
			if (path.includes(resolve(documents))) return { code: "EPERM" };
			if (path.includes(join(resolve(userData), "workspace"))) return { code: "EACCES" };
			return null;
		});
		const result = select({ io });
		expect(result.source).toBe(WORKSPACE_SOURCES.unavailable);
		expect(result.workspaceDir).toBeNull();
		expect(result.documentsRejectedReason).toBe("workspace_create_failed");
		expect(result.documentsErrorCode).toBe("EPERM");
		expect(result.errorCode).toBe("EACCES");
		expect(result.fallbackAttempted).toBe(true);
		expect(result.fallbackSucceeded).toBe(false);
	});

	it("A15 refuses a fallback that overlaps the install directory", () => {
		const installDir = join(root, "install");
		mkdirSync(installDir, { recursive: true });
		const result = select({
			documentsDir: "C:\\",
			userDataDir: installDir,
			forbiddenRoots: [installDir],
		});
		expect(result.source).toBe(WORKSPACE_SOURCES.unavailable);
		expect(result.workspaceDir).toBeNull();
		expect(result.errorCode).toBe("FORBIDDEN_LOCATION");
	});
});

describe("B group: history compatibility and stickiness", () => {
	it("B06 keeps a previous fallback choice even after Documents becomes available again", () => {
		const fallbackPath = join(resolve(userData), "workspace");
		mkdirSync(fallbackPath, { recursive: true });
		const result = select({ previousChoice: { kind: "user_data_fallback", path: fallbackPath } });
		expect(result.source).toBe(WORKSPACE_SOURCES.fallback);
		expect(result.workspaceDir).toBe(fallbackPath);
		expect(result.fallbackSucceeded).toBe(true);
	});

	it("B06b persists the fallback once and does not bounce back on the next launch", () => {
		const persisted: Array<{ kind: string; path: string }> = [];
		const first = select({
			documentsDir: "C:\\",
			persist: (choice: { kind: string; path: string }) => persisted.push(choice),
		});
		expect(first.source).toBe(WORKSPACE_SOURCES.fallback);
		expect(persisted).toEqual([{ kind: "user_data_fallback", path: join(resolve(userData), "workspace") }]);

		const second = select({
			documentsDir: documents, // Documents is available again
			previousChoice: persisted[0],
			persist: (choice: { kind: string; path: string }) => persisted.push(choice),
		});
		expect(second.source).toBe(WORKSPACE_SOURCES.fallback);
		expect(persisted).toHaveLength(1);
	});

	it("B07 respects an explicit custom workspace and never silently overrides it", () => {
		const custom = join(root, "custom-workspace");
		mkdirSync(custom, { recursive: true });
		const persist = vi.fn();
		const chosen = select({ customDir: custom, persist });
		expect(chosen.source).toBe(WORKSPACE_SOURCES.custom);
		expect(chosen.workspaceDir).toBe(resolve(custom));
		expect(persist).not.toHaveBeenCalled();

		const invalid = select({ customDir: "C:\\", documentsDir: documents });
		expect(invalid.source).toBe(WORKSPACE_SOURCES.unavailable);
		expect(invalid.workspaceDir).toBeNull();
	});

	it("B08 does not copy, move or delete existing Documents content when falling back", () => {
		writeFileSync(join(documents, "existing-note.md"), "keep me");
		const before = readdirSync(documents).sort();
		const result = select({ documentsDir: "D:\\" });
		expect(result.source).toBe(WORKSPACE_SOURCES.fallback);
		expect(readdirSync(documents).sort()).toEqual(before);
		expect(existsSync(join(resolve(userData), "workspace", "existing-note.md"))).toBe(false);
	});

	it("never logs or returns full paths in diagnostics (only categories/codes)", () => {
		const result = select({ documentsDir: "C:\\" });
		const serialized = JSON.stringify({
			source: result.source,
			reason: result.reason,
			stage: result.stage,
			errorCode: result.errorCode,
			documentsRejectedReason: result.documentsRejectedReason,
			documentsErrorCode: result.documentsErrorCode,
		});
		expect(serialized).not.toContain(root);
		expect(serialized).not.toContain("C:\\");
	});
});

/** Minimal in-memory io for non-system drive shapes without touching real disks. */
function memoryIo(directories: string[]) {
	const dirs = new Set(directories.map((dir) => dir.toLowerCase()));
	const files = new Set<string>();
	const statsFor = (path: string) => ({
		isSymbolicLink: () => false,
		isDirectory: () => dirs.has(path.toLowerCase()),
		isFile: () => files.has(path.toLowerCase()),
	});
	return {
		existsSync: (path: string) => dirs.has(resolve(path).toLowerCase()) || files.has(resolve(path).toLowerCase()),
		lstatSync: (path: string) => {
			const resolved = resolve(path);
			if (!dirs.has(resolved.toLowerCase()) && !files.has(resolved.toLowerCase())) {
				throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
			}
			return statsFor(resolved);
		},
		mkdirSync: (path: string) => { dirs.add(resolve(path).toLowerCase()); },
		openSync: () => 1,
		writeFileSync: () => undefined,
		closeSync: () => undefined,
		unlinkSync: () => undefined,
		realpathSync: (path: string) => resolve(path),
	};
}

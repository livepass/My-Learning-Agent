import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TEMP_WORKSPACE_ID, WorkspaceRegistry, WorkspaceRegistryError } from "./workspace-registry.js";

/**
 * E5.3-A-R2.2 (P0-02) — workspace registry history compatibility.
 * Synthetic temp directories only.
 */

let root: string;
let dataDir: string;
let workspaceDir: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "e53-workspace-registry-"));
	dataDir = join(root, "data");
	workspaceDir = join(root, "workspace");
	mkdirSync(dataDir, { recursive: true });
});

afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function registryPath() {
	return join(dataDir, "workspaces", "registry.json");
}
function sessionMapPath() {
	return join(dataDir, "sessions", "workspaces.json");
}

describe("WorkspaceRegistry", () => {
	it("fresh bootstrap records the root and creates the shared tmp workspace", async () => {
		const registry = new WorkspaceRegistry(workspaceDir, dataDir);
		await registry.ensureBootstrapped();
		expect(existsSync(join(workspaceDir, ".tmp"))).toBe(true);
		const stored = JSON.parse(readFileSync(registryPath(), "utf-8"));
		expect(stored.workspaceRoot).toBe(workspaceDir);
		expect(stored.workspaces.map((w: { id: string }) => w.id)).toContain(TEMP_WORKSPACE_ID);
		expect(registry.resolveWorkspaceDir(TEMP_WORKSPACE_ID)).toBe(join(workspaceDir, ".tmp"));
	});

	it("second bootstrap is idempotent and does not touch the filesystem again", async () => {
		const registry = new WorkspaceRegistry(workspaceDir, dataDir);
		await registry.ensureBootstrapped();
		const before = readFileSync(registryPath(), "utf-8");
		rmSync(workspaceDir, { recursive: true, force: true });
		// A second call must return without re-running mkdir or rewriting files.
		await expect(registry.ensureBootstrapped()).resolves.toBeUndefined();
		expect(existsSync(workspaceDir)).toBe(false);
		expect(readFileSync(registryPath(), "utf-8")).toBe(before);
	});

	it("preserves existing registry entries and session bindings", async () => {
		mkdirSync(join(dataDir, "workspaces"), { recursive: true });
		mkdirSync(join(dataDir, "sessions"), { recursive: true });
		const legacy = {
			workspaceRoot: workspaceDir,
			workspaces: [
				{ id: "tmp", name: "临时工作区", relPath: ".tmp", createdAt: "2025-01-01T00:00:00.000Z", updatedAt: "2025-01-01T00:00:00.000Z", isTemp: true },
				{ id: "default", name: "公共空间", relPath: ".pub", createdAt: "2025-01-01T00:00:00.000Z", updatedAt: "2025-01-01T00:00:00.000Z", isTemp: false },
			],
		};
		writeFileSync(registryPath(), JSON.stringify(legacy, null, 2));
		const bindings = { "session-a": "tmp", "session-b": "default" };
		writeFileSync(sessionMapPath(), JSON.stringify(bindings));

		const registry = new WorkspaceRegistry(workspaceDir, dataDir);
		await registry.ensureBootstrapped();

		const stored = JSON.parse(readFileSync(registryPath(), "utf-8"));
		expect(stored.workspaces.map((w: { id: string }) => w.id)).toEqual(["tmp", "default"]);
		expect(stored.workspaces).toHaveLength(2); // no duplicate tmp entry
		expect(JSON.parse(readFileSync(sessionMapPath(), "utf-8"))).toEqual(bindings);
		expect(registry.getSessionWorkspaceId("session-a")).toBe("tmp");
		expect(registry.getSessionWorkspaceId("session-b")).toBe("default");
		expect(registry.resolveWorkspaceDir("default")).toBe(join(workspaceDir, ".pub"));
	});

	it("keeps resolving against the recorded root when the workspace root changes (no silent reinterpretation)", async () => {
		const oldRoot = join(root, "old-workspace");
		mkdirSync(join(oldRoot, ".tmp"), { recursive: true });
		mkdirSync(join(dataDir, "workspaces"), { recursive: true });
		const stored = {
			workspaceRoot: oldRoot,
			workspaces: [{ id: "tmp", name: "临时工作区", relPath: ".tmp", createdAt: "x", updatedAt: "x", isTemp: true }],
		};
		writeFileSync(registryPath(), JSON.stringify(stored, null, 2));
		const before = readFileSync(registryPath(), "utf-8");

		const newRoot = join(root, "new-fallback-workspace");
		mkdirSync(newRoot, { recursive: true });
		const registry = new WorkspaceRegistry(newRoot, dataDir);
		await registry.ensureBootstrapped();

		expect(registry.isRootMismatch()).toBe(true);
		expect(readFileSync(registryPath(), "utf-8")).toBe(before);
		// Old bindings keep pointing at the historical physical directory.
		expect(registry.resolveWorkspaceDir("tmp")).toBe(join(oldRoot, ".tmp"));
		expect(existsSync(join(newRoot, ".tmp"))).toBe(false);
	});

	it("records the root for a legacy registry without one while preserving its entries", async () => {
		mkdirSync(join(dataDir, "workspaces"), { recursive: true });
		writeFileSync(registryPath(), JSON.stringify({
			workspaces: [{ id: "tmp", name: "临时工作区", relPath: ".tmp", createdAt: "x", updatedAt: "x", isTemp: true }],
		}));
		const registry = new WorkspaceRegistry(workspaceDir, dataDir);
		await registry.ensureBootstrapped();
		const stored = JSON.parse(readFileSync(registryPath(), "utf-8"));
		expect(stored.workspaceRoot).toBe(workspaceDir);
		expect(stored.workspaces).toHaveLength(1);
	});

	it.each([true, false])("never rebinds legacy sessions to fallback (registry present: %s)", async (withRegistry) => {
		mkdirSync(join(dataDir, "sessions"), { recursive: true });
		const bindings = JSON.stringify({ previous: "tmp" });
		writeFileSync(sessionMapPath(), bindings);
		const legacy = JSON.stringify({ workspaces: [{ id: "tmp", relPath: ".tmp" }] });
		if (withRegistry) {
			mkdirSync(join(dataDir, "workspaces"), { recursive: true });
			writeFileSync(registryPath(), legacy);
		}
		const fallback = new WorkspaceRegistry(workspaceDir, dataDir);
		await expect(fallback.ensureBootstrapped("user_data_fallback")).rejects.toThrow("LEGACY_ROOT_UNKNOWN");
		expect(fallback.resolveWorkspaceDir("tmp")).toBeNull();
		expect(fallback.bindSession("new", "tmp")).toBe(false);
		fallback.unbindSession("previous");
		expect(readFileSync(sessionMapPath(), "utf8")).toBe(bindings);
		if (withRegistry) expect(readFileSync(registryPath(), "utf8")).toBe(legacy);
		else expect(existsSync(registryPath())).toBe(false);

		const restoredRoot = join(root, "Documents", "My Learning Agent");
		mkdirSync(join(restoredRoot, ".tmp"), { recursive: true });
		const restored = new WorkspaceRegistry(restoredRoot, dataDir);
		await restored.ensureBootstrapped("documents");
		expect(restored.resolveWorkspaceDir(restored.getSessionWorkspaceId("previous"))).toBe(join(restoredRoot, ".tmp"));
		expect(readFileSync(sessionMapPath(), "utf8")).toBe(bindings);
	});

	it("rejects a missing historical .tmp without recreating it or changing the root", async () => {
		const first = new WorkspaceRegistry(workspaceDir, dataDir);
		await first.ensureBootstrapped();
		const original = readFileSync(registryPath(), "utf8");
		rmSync(join(workspaceDir, ".tmp"), { recursive: true });
		const changed = new WorkspaceRegistry(join(root, "different"), dataDir);
		await expect(changed.ensureBootstrapped()).rejects.toThrow("WORKSPACE_ROOT_CHANGED");
		expect(changed.isUnavailable()).toBe(true);
		expect(changed.resolveWorkspaceDir("tmp")).toBeNull();
		expect(existsSync(join(workspaceDir, ".tmp"))).toBe(false);
		expect(readFileSync(registryPath(), "utf8")).toBe(original);
	});

	it("does not mask a corrupt registry or session map as an empty default", async () => {
		mkdirSync(join(dataDir, "workspaces"), { recursive: true });
		writeFileSync(registryPath(), "{ not valid json");
		const registry = new WorkspaceRegistry(workspaceDir, dataDir);
		await expect(registry.ensureBootstrapped()).rejects.toThrowError(WorkspaceRegistryError);
		expect(readFileSync(registryPath(), "utf-8")).toBe("{ not valid json");

		rmSync(join(dataDir, "workspaces"), { recursive: true, force: true });
		const healthy = new WorkspaceRegistry(workspaceDir, dataDir);
		await healthy.ensureBootstrapped();
		mkdirSync(join(dataDir, "sessions"), { recursive: true });
		writeFileSync(sessionMapPath(), "not json at all");
		expect(() => healthy.getSessionWorkspaceId("s1")).toThrowError(/WORKSPACE_SESSION_MAP_CORRUPT/);
		expect(() => healthy.bindSession("s1", "tmp")).toThrowError(/WORKSPACE_SESSION_MAP_CORRUPT/);
		expect(readFileSync(sessionMapPath(), "utf-8")).toBe("not json at all");
	});

	it("reports an initialization failure (path is a file) and recovers on retry without duplicates", async () => {
		const blocked = join(root, "blocked-workspace");
		writeFileSync(blocked, "a file where the workspace directory should be");
		const failing = new WorkspaceRegistry(blocked, dataDir);
		await expect(failing.ensureBootstrapped()).rejects.toThrowError(WorkspaceRegistryError);

		const healthy = new WorkspaceRegistry(workspaceDir, dataDir);
		await healthy.ensureBootstrapped();
		expect(healthy.resolveWorkspaceDir("tmp")).toBe(join(workspaceDir, ".tmp"));
		const stored = JSON.parse(readFileSync(registryPath(), "utf-8"));
		expect(stored.workspaces.filter((w: { id: string }) => w.id === "tmp")).toHaveLength(1);
	});

	it("marks the workspace unavailable: no resolution or binding, bootstrap refuses", async () => {
		const registry = new WorkspaceRegistry(workspaceDir, dataDir);
		await registry.ensureBootstrapped();
		registry.bindSession("session-a", "tmp");
		registry.markUnavailable("WORKSPACE_INIT_FAILED");
		expect(registry.isUnavailable()).toBe(true);
		expect(registry.resolveWorkspaceDir("tmp")).toBeNull();
		expect(registry.bindSession("session-b", "tmp")).toBe(false);
		await expect(registry.ensureBootstrapped()).rejects.toThrowError(/WORKSPACE_UNAVAILABLE/);
		expect(registry.getSessionWorkspaceId("session-a")).toBe("tmp");
	});
});

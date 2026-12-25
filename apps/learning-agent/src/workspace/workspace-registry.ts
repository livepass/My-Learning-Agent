import { access, constants, lstat, mkdir, realpath } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { readJsonStrict, readJsonStrictSync, writeJson, writeJsonDurable } from "../storage/file-store.js";
import { isWithin, resolveContainedPathAsync } from "../utils/path-safety.js";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface WorkspaceMeta {
	id: string;
	name: string;
	relPath: string;       // relative to the workspace root
	createdAt: string;
	updatedAt: string;
	isTemp: boolean;
}

interface RegistryFile {
	/** Absolute root the relative `relPath`s were created under (E5.3-A-R2.2). */
	workspaceRoot?: string;
	workspaces: WorkspaceMeta[];
}

type SessionWorkspaceMap = Record<string, string>;

export const DEFAULT_WORKSPACE_ID = "default";
export const TEMP_WORKSPACE_ID = "tmp";
const DEFAULT_WORKSPACE_REL_PATH = ".pub";
const TEMP_WORKSPACE_REL_PATH = ".tmp";

export type WorkspaceRegistryErrorCode =
	| "WORKSPACE_UNAVAILABLE"
	| "WORKSPACE_INIT_FAILED"
	| "LEGACY_ROOT_UNKNOWN"
	| "WORKSPACE_ROOT_CHANGED"
	| "WORKSPACE_REGISTRY_CORRUPT"
	| "WORKSPACE_SESSION_MAP_CORRUPT";

export class WorkspaceRegistryError extends Error {
	readonly code: WorkspaceRegistryErrorCode;
	/** Underlying filesystem error code (e.g. EPERM/EACCES) when available; never a path. */
	readonly errorCode: string | null;

	constructor(code: WorkspaceRegistryErrorCode, errorCode: string | null = null) {
		super(code);
		this.name = "WorkspaceRegistryError";
		this.code = code;
		this.errorCode = errorCode;
	}
}

function normalizeRoot(value: string): string {
	const resolved = resolve(value);
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function sameRoot(a: string, b: string): boolean {
	return normalizeRoot(a) === normalizeRoot(b);
}

function errorCodeOf(error: unknown): string | null {
	const code = (error as { code?: unknown } | undefined)?.code;
	return typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? code : null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

/**
 * Minimal workspace registry for a single shared run directory.
 *
 * The learning product has no file browsing, no per-task or per-channel
 * workspace and no workspace management API, so the registry only keeps what
 * session cwd resolution needs: the shared temp workspace plus the
 * session → workspace binding. Workspaces are never created, renamed or
 * deleted at runtime; the legacy default entry is preserved when an older
 * install still has one so existing sessions keep resolving to their
 * original directory.
 *
 * E5.3-A-R2.2: relative workspace paths are only meaningful together with the
 * root they were created under. `registry.json` records `workspaceRoot`; when
 * a later launch presents a different workspace root (for example the desktop
 * fell back to `<userData>/workspace` because Documents became unavailable),
 * the registry keeps resolving the historical bindings against the recorded
 * root instead of silently reinterpreting them inside the new, empty
 * directory. Existing entries and session bindings are never rewritten to
 * make that mismatch disappear.
 */
export class WorkspaceRegistry {
	private initialized = false;
	private unavailableReason: string | null = null;
	private effectiveRoot: string | null = null;
	private rootMismatch = false;

	constructor(
		private readonly workspaceDir: string,
		private readonly dataDir: string,
	) {}

	private registryPath(): string {
		return join(this.dataDir, "workspaces", "registry.json");
	}

	private sessionMapPath(): string {
		return join(this.dataDir, "sessions", "workspaces.json");
	}

	private parseRegistry(read: ReturnType<typeof readJsonStrictSync<unknown>>): RegistryFile | null {
		if (!read.found) return null;
		const value = read.value;
		if (!isPlainObject(value) || !Array.isArray(value.workspaces)) {
			throw new WorkspaceRegistryError("WORKSPACE_REGISTRY_CORRUPT", "INVALID_SHAPE");
		}
		const workspaces: WorkspaceMeta[] = [];
		for (const item of value.workspaces) {
			if (!isPlainObject(item) || typeof item.id !== "string" || typeof item.relPath !== "string") {
				throw new WorkspaceRegistryError("WORKSPACE_REGISTRY_CORRUPT", "INVALID_ENTRY");
			}
			workspaces.push(item as unknown as WorkspaceMeta);
		}
		const root = value.workspaceRoot;
		if (root !== undefined && (typeof root !== "string" || !isAbsolute(root))) {
			throw new WorkspaceRegistryError("WORKSPACE_REGISTRY_CORRUPT", "INVALID_ROOT");
		}
		return root ? { workspaceRoot: root, workspaces } : { workspaces };
	}

	private loadRegistry(): RegistryFile {
		try {
			return this.parseRegistry(readJsonStrictSync(this.registryPath())) ?? { workspaces: [] };
		} catch (err) {
			if (err instanceof WorkspaceRegistryError) throw err;
			throw new WorkspaceRegistryError("WORKSPACE_REGISTRY_CORRUPT", errorCodeOf(err));
		}
	}

	private loadSessionMap(): SessionWorkspaceMap {
		let read: ReturnType<typeof readJsonStrictSync<unknown>>;
		try {
			read = readJsonStrictSync<unknown>(this.sessionMapPath());
		} catch (err) {
			throw new WorkspaceRegistryError("WORKSPACE_SESSION_MAP_CORRUPT", errorCodeOf(err));
		}
		if (!read.found) return {};
		const value = read.value;
		if (!isPlainObject(value)) {
			throw new WorkspaceRegistryError("WORKSPACE_SESSION_MAP_CORRUPT", "INVALID_SHAPE");
		}
		const map: SessionWorkspaceMap = {};
		for (const [key, entry] of Object.entries(value)) {
			if (typeof entry !== "string") {
				throw new WorkspaceRegistryError("WORKSPACE_SESSION_MAP_CORRUPT", "INVALID_ENTRY");
			}
			map[key] = entry;
		}
		return map;
	}

	private saveSessionMap(map: SessionWorkspaceMap): void {
		writeJson(this.sessionMapPath(), map);
	}

	/**
	 * Mark the workspace unusable (initialization failed or the desktop
	 * reported no usable workspace). Workspace-dependent resolution/binding then
	 * reports unavailable instead of using a path that was never verified.
	 */
	markUnavailable(reason: string): void {
		this.unavailableReason = reason;
		this.initialized = false;
	}

	isUnavailable(): boolean {
		return this.unavailableReason !== null;
	}

	isRootMismatch(): boolean {
		return this.rootMismatch;
	}

	/** The workspace root used to resolve relative paths (recorded root on mismatch). */
	getEffectiveRoot(): string {
		return this.effectiveRoot ?? this.workspaceDir;
	}

	/**
	 * Ensure the shared tmp workspace exists; preserve a legacy default if present.
	 * Idempotent: a second call after a successful bootstrap does not touch the
	 * filesystem again (a transient failure cannot be re-triggered by callers).
	 */
	async ensureBootstrapped(desktopSource?: string): Promise<void> {
		if (this.unavailableReason) throw new WorkspaceRegistryError("WORKSPACE_UNAVAILABLE");
		if (this.initialized) return;

		const existing = this.parseRegistry(await readJsonStrict(this.registryPath()).catch((err) => {
			throw new WorkspaceRegistryError("WORKSPACE_REGISTRY_CORRUPT", errorCodeOf(err));
		}));
		const reg: RegistryFile = existing ?? { workspaces: [] };
		const recordedRoot = reg.workspaceRoot ?? null;

		// Alpha.1 did not record a root. An automatic fallback cannot establish
		// where existing relative paths belong, even if its new .tmp is writable.
		if (!recordedRoot && desktopSource === "user_data_fallback") {
			const bindings = await readJsonStrict<unknown>(this.sessionMapPath());
			if (existing || (bindings.found && (!isPlainObject(bindings.value) || Object.keys(bindings.value).length))) {
				this.markUnavailable("LEGACY_ROOT_UNKNOWN");
				throw new WorkspaceRegistryError("LEGACY_ROOT_UNKNOWN");
			}
		}

		if (recordedRoot && !sameRoot(recordedRoot, this.workspaceDir)) {
			this.effectiveRoot = recordedRoot;
			this.rootMismatch = true;
			// Only the selected desktop root passed the shell's link and write
			// probes. Never bypass a failed probe via a path read from the registry.
			// Non-desktop launches can retain an existing usable historical root.
			if (desktopSource !== undefined || !await this.historicalRootAvailable(recordedRoot, reg)) {
				this.markUnavailable("WORKSPACE_ROOT_CHANGED");
				throw new WorkspaceRegistryError("WORKSPACE_ROOT_CHANGED");
			}
			this.initialized = true;
			return;
		}

		try {
			await mkdir(this.workspaceDir, { recursive: true });
			await this.ensureDirectory(TEMP_WORKSPACE_REL_PATH);
		} catch (err) {
			throw new WorkspaceRegistryError("WORKSPACE_INIT_FAILED", errorCodeOf(err));
		}

		let changed = false;
		if (!recordedRoot) {
			reg.workspaceRoot = this.workspaceDir;
			changed = true;
		}

		// Only normalize a default workspace that a legacy install already has
		// bound to existing sessions; it is never recreated once removed.
		const def = reg.workspaces.find((w) => w.id === DEFAULT_WORKSPACE_ID);
		if (def) {
			try {
				await this.ensureDirectory(DEFAULT_WORKSPACE_REL_PATH);
			} catch (err) {
				throw new WorkspaceRegistryError("WORKSPACE_INIT_FAILED", errorCodeOf(err));
			}
			// Legacy installs labelled this the shared "公共空间"; it is now an
			// ordinary workspace with no special fallback role.
			if (def.name === "公共空间") { def.name = "默认工作区"; changed = true; }
			if (def.relPath !== DEFAULT_WORKSPACE_REL_PATH) {
				def.relPath = DEFAULT_WORKSPACE_REL_PATH;
				changed = true;
			}
		}

		if (!reg.workspaces.some((w) => w.id === TEMP_WORKSPACE_ID)) {
			const now = new Date().toISOString();
			reg.workspaces.push({
				id: TEMP_WORKSPACE_ID,
				name: "临时工作区",
				relPath: TEMP_WORKSPACE_REL_PATH,
				createdAt: now,
				updatedAt: now,
				isTemp: true,
			});
			changed = true;
		}

		if (changed) await writeJsonDurable(this.registryPath(), reg);
		this.effectiveRoot = this.workspaceDir;
		this.initialized = true;
	}

	private async ensureDirectory(relativePath: string): Promise<void> {
		const dir = await resolveContainedPathAsync(this.workspaceDir, relativePath);
		if (!dir) throw new WorkspaceRegistryError("WORKSPACE_INIT_FAILED");
		await mkdir(dir, { recursive: true });
	}

	private async historicalRootAvailable(root: string, registry: RegistryFile): Promise<boolean> {
		try {
			if (!sameRoot(await realpath(root), root) || !registry.workspaces.some((w) => w.id === TEMP_WORKSPACE_ID)) return false;
			for (const entry of registry.workspaces) {
				const dir = await resolveContainedPathAsync(root, entry.relPath);
				if (!dir || !(await lstat(dir)).isDirectory() || !sameRoot(await realpath(dir), dir)) return false;
				await access(dir, constants.R_OK | constants.W_OK | constants.X_OK);
			}
			return true;
		} catch {
			return false;
		}
	}

	private getWorkspace(id: string): WorkspaceMeta | null {
		return this.loadRegistry().workspaces.find((w) => w.id === id) ?? null;
	}

	/** Resolve a workspace id to its absolute directory. Returns null if invalid, unavailable or escapes the root. */
	resolveWorkspaceDir(id: string | null | undefined): string | null {
		if (this.unavailableReason) return null;
		const ws = this.getWorkspace(id || TEMP_WORKSPACE_ID);
		if (!ws) return null;
		const root = this.getEffectiveRoot();
		const resolved = resolve(root, ws.relPath);
		if (!isWithin(root, resolved)) return null;
		return resolved;
	}

	// ---- Session ↔ Workspace mapping ----

	/** Unbound sessions fall back to the shared temp workspace. */
	getSessionWorkspaceId(sessionId: string): string {
		return this.loadSessionMap()[sessionId] ?? TEMP_WORKSPACE_ID;
	}

	bindSession(sessionId: string, workspaceId: string): boolean {
		if (this.unavailableReason) return false;
		if (!this.getWorkspace(workspaceId)) return false;
		const map = this.loadSessionMap();
		map[sessionId] = workspaceId;
		this.saveSessionMap(map);
		return true;
	}

	unbindSession(sessionId: string): void {
		if (this.unavailableReason) return;
		const map = this.loadSessionMap();
		if (sessionId in map) {
			delete map[sessionId];
			this.saveSessionMap(map);
		}
	}
}

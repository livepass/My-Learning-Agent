import { randomBytes } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";

/**
 * E5.3-A-R2.2 (P0-01) — the single owner of the desktop default workspace
 * decision.
 *
 * Real failure this exists for: `app.getPath("documents")` can return a drive
 * root (e.g. `D:\`). The old code blindly joined "My Learning Agent" onto it
 * and the backend's `mkdir` failed with EPERM, which aborted the whole
 * bootstrap and made every learning API return HTTP 500.
 *
 * Rules:
 *   - A Documents-based workspace is used only when Documents itself is a safe,
 *     real parent directory (not empty/relative/drive-relative/UNC/device/drive
 *     root/regular file/link or a protected location) AND the target workspace
 *     can actually be created and written (verified with exclusive probe files
 *     inside our own directory only — never in the Documents root or a drive
 *     root, never overwriting existing files, never recursive delete).
 *   - Otherwise fall back to `<userData>/workspace`, which is validated the same
 *     way (absolute, real directory, no links, inside userData, not overlapping
 *     the install/source directories).
 *   - The chosen workspace is sticky: a previous fallback choice is kept even
 *     if Documents becomes available again (no bouncing between two physical
 *     directories). An explicit custom override (environment variable) is
 *     respected and never silently replaced; if unusable the result is
 *     "unavailable" rather than overriding the learner's explicit choice.
 *
 * Pure-ish: all filesystem access goes through the injectable `io` object so
 * tests can inject EPERM/EACCES/EROFS/ENOTDIR failures without touching real
 * permissions or real disk roots. Diagnostics returned never contain full
 * paths or user names — only categories and error codes.
 */

export const WORKSPACE_DIR_NAME = "My Learning Agent";
export const WORKSPACE_TEMP_DIR_NAME = ".tmp";

export const WORKSPACE_SOURCES = Object.freeze({
	sandbox: "sandbox",
	custom: "custom",
	documents: "documents",
	fallback: "user_data_fallback",
	unavailable: "unavailable",
});

export const defaultWorkspaceIo = Object.freeze({
	existsSync,
	lstatSync,
	mkdirSync,
	openSync,
	writeFileSync,
	closeSync,
	unlinkSync,
	realpathSync,
});

function normalize(value) {
	const resolved = resolve(String(value));
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isInside(child, parent) {
	const a = normalize(child);
	const b = normalize(parent);
	if (a === b) return true;
	return a.startsWith(b.endsWith(sep) ? b : b + sep);
}

function samePath(a, b) {
	return normalize(a) === normalize(b);
}

/**
 * Reject path shapes that are unsafe as an application workspace.
 * Returns a stable reason code or null when the shape is acceptable.
 */
export function pathShapeRejection(value) {
	if (typeof value !== "string") return "empty";
	const raw = value.trim();
	if (!raw) return "empty";
	if (raw.includes("\0")) return "invalid_path";
	if (raw.startsWith("\\\\") || raw.startsWith("//")) return "unc_or_device_path";
	if (process.platform === "win32") {
		if (/^[\\/]/.test(raw)) return "root_relative_path";
		if (/^[a-zA-Z]:/.test(raw)) {
			if (!/^[a-zA-Z]:[\\/]/.test(raw)) return "drive_relative_path";
			const withoutDrive = raw.slice(2);
			const trimmed = withoutDrive.replace(/[\\/]+$/, "");
			if (trimmed === "") return "drive_root";
			if (/[<>:"|?*]/.test(withoutDrive)) return "invalid_path";
		}
	}
	if (!isAbsolute(raw)) return "relative_path";
	if (raw.split(/[\\/]/).some((segment) => segment === "..")) return "parent_reference";
	const resolved = resolve(raw);
	if (resolved === dirname(resolved)) return "drive_root";
	return null;
}

function errorCodeOf(error) {
	const code = error && typeof error === "object" ? error.code : undefined;
	return typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? code : "UNKNOWN";
}

/** Must exist, be a real directory (not a link/junction) and resolve to itself. */
function verifyRealDirectory(path, io, stage) {
	let stats;
	try {
		stats = io.lstatSync(path);
	} catch (error) {
		return { ok: false, stage, errorCode: errorCodeOf(error) };
	}
	if (stats.isSymbolicLink()) return { ok: false, stage, errorCode: "UNSAFE_LINK" };
	if (!stats.isDirectory()) return { ok: false, stage, errorCode: "NOT_DIRECTORY" };
	let real;
	try {
		real = io.realpathSync(path);
	} catch (error) {
		return { ok: false, stage, errorCode: errorCodeOf(error) };
	}
	if (!samePath(real, path)) return { ok: false, stage, errorCode: "UNSAFE_LINK" };
	return { ok: true };
}

/**
 * Nearest existing ancestor of `target` must be a real directory reached
 * without links (so a junction inside the candidate chain is rejected).
 */
function verifyExistingAncestor(target, io, stage) {
	let probe = resolve(target);
	while (!io.existsSync(probe)) {
		const parent = dirname(probe);
		if (parent === probe) return { ok: false, stage, errorCode: "NO_EXISTING_ANCESTOR" };
		probe = parent;
	}
	return verifyRealDirectory(probe, io, stage);
}

/** Create `target` (and its `.tmp`) if needed, then prove we can write there. */
function probeAndCreateWorkspace(target, io) {
	try {
		io.mkdirSync(target, { recursive: true });
	} catch (error) {
		return { ok: false, stage: "create_workspace", errorCode: errorCodeOf(error) };
	}
	const dirCheck = verifyRealDirectory(target, io, "verify_workspace");
	if (!dirCheck.ok) return dirCheck;

	const tempDir = join(target, WORKSPACE_TEMP_DIR_NAME);
	try {
		io.mkdirSync(tempDir, { recursive: true });
	} catch (error) {
		return { ok: false, stage: "create_tmp_dir", errorCode: errorCodeOf(error) };
	}
	const tempCheck = verifyRealDirectory(tempDir, io, "verify_tmp_dir");
	if (!tempCheck.ok) return tempCheck;

	// Exclusive probe files inside our own workspace directory only.
	for (const [dir, stage] of [[target, "probe_workspace"], [tempDir, "probe_tmp"]]) {
		const probePath = join(dir, `.inno-workspace-probe-${process.pid}-${randomBytes(8).toString("hex")}.tmp`);
		let fd;
		try {
			fd = io.openSync(probePath, "wx", 0o600);
		} catch (error) {
			return { ok: false, stage, errorCode: errorCodeOf(error) };
		}
		try {
			io.writeFileSync(fd, "probe\n");
		} catch (error) {
			try { io.closeSync(fd); } catch { /* already closed */ }
			try { io.unlinkSync(probePath); } catch { /* best effort, our own file */ }
			return { ok: false, stage, errorCode: errorCodeOf(error) };
		}
		try {
			io.closeSync(fd);
		} catch (error) {
			try { io.unlinkSync(probePath); } catch { /* best effort */ }
			return { ok: false, stage, errorCode: errorCodeOf(error) };
		}
		try {
			io.unlinkSync(probePath);
		} catch {
			// Leaving our own probe file behind does not make a writable
			// workspace unusable; we never delete anything else.
		}
	}
	return { ok: true };
}

function overlaps(root, candidate, io) {
	if (!root || typeof root !== "string") return false;
	let real = resolve(root);
	try { real = io.realpathSync(real); } catch { /* root may not exist */ }
	return isInside(candidate, real) || isInside(real, candidate);
}

function overlapsAny(forbiddenRoots, candidate, io) {
	for (const root of forbiddenRoots ?? []) {
		if (overlaps(root, candidate, io)) return true;
	}
	return false;
}

function evaluateDocuments({ documentsDir, documentsError, previousPath, forbiddenRoots, homeDir, io }) {
	if (documentsError) return { candidate: null, reason: "documents_unavailable", stage: "resolve_documents", errorCode: null };
	const shape = pathShapeRejection(documentsDir);
	if (shape) return { candidate: null, reason: shape, stage: "validate_documents", errorCode: null };
	const parentCheck = verifyRealDirectory(documentsDir, io, "verify_documents");
	if (!parentCheck.ok) {
		const reason = parentCheck.errorCode === "UNSAFE_LINK" ? "documents_unsafe_link"
			: parentCheck.errorCode === "NOT_DIRECTORY" ? "documents_not_directory"
				: "documents_unavailable";
		return { candidate: null, reason, stage: parentCheck.stage, errorCode: parentCheck.errorCode };
	}
	const resolvedDocs = resolve(documentsDir);
	if (homeDir && samePath(resolvedDocs, homeDir)) {
		return { candidate: null, reason: "documents_is_home", stage: "validate_documents", errorCode: null };
	}
	if (overlapsAny(forbiddenRoots, resolvedDocs, io)) {
		return { candidate: null, reason: "documents_forbidden_location", stage: "validate_documents", errorCode: "FORBIDDEN_LOCATION" };
	}

	const candidates = [];
	if (typeof previousPath === "string" && previousPath.trim()) candidates.push(previousPath);
	candidates.push(join(resolvedDocs, WORKSPACE_DIR_NAME));

	let lastFailure = { reason: "workspace_unavailable", stage: "validate_workspace", errorCode: null };
	for (const rawCandidate of candidates) {
		const candidateShape = pathShapeRejection(rawCandidate);
		if (candidateShape) {
			lastFailure = { reason: "workspace_path_unsafe", stage: "validate_workspace", errorCode: candidateShape };
			continue;
		}
		const target = resolve(rawCandidate);
		if (!isInside(target, resolvedDocs) || samePath(target, resolvedDocs)) {
			lastFailure = { reason: "workspace_outside_documents", stage: "validate_workspace", errorCode: "OUTSIDE_PARENT" };
			continue;
		}
		if (overlapsAny(forbiddenRoots, target, io) || (homeDir && samePath(target, homeDir))) {
			lastFailure = { reason: "workspace_forbidden_location", stage: "validate_workspace", errorCode: "FORBIDDEN_LOCATION" };
			continue;
		}
		if (io.existsSync(target)) {
			const existing = verifyRealDirectory(target, io, "verify_workspace");
			if (!existing.ok) {
				lastFailure = {
					reason: existing.errorCode === "NOT_DIRECTORY" ? "workspace_target_is_file" : "workspace_target_unsafe",
					stage: existing.stage,
					errorCode: existing.errorCode,
				};
				continue;
			}
		} else {
			const ancestor = verifyExistingAncestor(target, io, "verify_workspace");
			if (!ancestor.ok) {
				lastFailure = { reason: "workspace_target_unsafe", stage: "verify_workspace", errorCode: ancestor.errorCode };
				continue;
			}
		}
		const probe = probeAndCreateWorkspace(target, io);
		if (probe.ok) return { candidate: target, reason: null, stage: null, errorCode: null };
		lastFailure = {
			reason: probe.stage === "create_workspace" ? "workspace_create_failed"
				: probe.stage === "create_tmp_dir" ? "workspace_tmp_failed"
					: probe.stage.startsWith("verify") ? "workspace_target_unsafe" : "workspace_probe_failed",
			stage: probe.stage,
			errorCode: probe.errorCode,
		};
	}
	return { candidate: null, ...lastFailure };
}

function evaluateFallback({ userDataDir, forbiddenRoots, homeDir, io }) {
	const userDataShape = pathShapeRejection(userDataDir);
	if (userDataShape) {
		return { candidate: null, reason: "user_data_path_unsafe", stage: "validate_fallback", errorCode: userDataShape };
	}
	const userData = resolve(userDataDir);
	if (homeDir && samePath(userData, homeDir)) {
		return { candidate: null, reason: "fallback_forbidden_location", stage: "validate_fallback", errorCode: "FORBIDDEN_LOCATION" };
	}
	let userDataStats;
	try {
		userDataStats = io.lstatSync(userData);
	} catch (error) {
		return { candidate: null, reason: "fallback_unavailable", stage: "verify_fallback", errorCode: errorCodeOf(error) };
	}
	if (userDataStats.isSymbolicLink() || !userDataStats.isDirectory()) {
		return { candidate: null, reason: "fallback_unavailable", stage: "verify_fallback", errorCode: userDataStats.isSymbolicLink() ? "UNSAFE_LINK" : "NOT_DIRECTORY" };
	}
	let realUserData;
	try {
		realUserData = io.realpathSync(userData);
	} catch (error) {
		return { candidate: null, reason: "fallback_unavailable", stage: "verify_fallback", errorCode: errorCodeOf(error) };
	}
	if (!samePath(realUserData, userData)) {
		return { candidate: null, reason: "fallback_unavailable", stage: "verify_fallback", errorCode: "UNSAFE_LINK" };
	}
	const target = join(userData, "workspace");
	if (overlapsAny(forbiddenRoots, target, io)) {
		return { candidate: null, reason: "fallback_forbidden_location", stage: "validate_fallback", errorCode: "FORBIDDEN_LOCATION" };
	}
	if (io.existsSync(target)) {
		const existing = verifyRealDirectory(target, io, "verify_fallback");
		if (!existing.ok) {
			return { candidate: null, reason: "fallback_unavailable", stage: "verify_fallback", errorCode: existing.errorCode };
		}
	}
	const probe = probeAndCreateWorkspace(target, io);
	if (probe.ok) return { candidate: target, reason: null, stage: null, errorCode: null };
	return {
		candidate: null,
		reason: probe.stage === "create_workspace" ? "fallback_create_failed"
			: probe.stage === "create_tmp_dir" ? "fallback_tmp_failed"
				: "fallback_probe_failed",
		stage: probe.stage,
		errorCode: probe.errorCode,
	};
}

/**
 * Choose the desktop workspace directory.
 *
 * @param {{
 *   sandboxWorkspace?: string | null,
 *   userDataDir: string,
 *   documentsDir?: string | null,
 *   documentsError?: string | null,
 *   customDir?: string | null,
 *   previousChoice?: { kind?: string, path?: string } | null,
 *   forbiddenRoots?: Array<string | undefined | null>,
 *   homeDir?: string | null,
 *   io?: typeof defaultWorkspaceIo,
 *   persist?: ((choice: { kind: "documents" | "user_data_fallback", path: string }) => void) | null
 * }} options
 */
export function selectDesktopWorkspace(options) {
	const io = options.io ?? defaultWorkspaceIo;
	const forbiddenRoots = options.forbiddenRoots ?? [];
	const homeDir = options.homeDir ?? null;
	const previous = options.previousChoice && typeof options.previousChoice === "object" ? options.previousChoice : null;

	const base = {
		workspaceDir: null,
		source: WORKSPACE_SOURCES.unavailable,
		documentsRejectedReason: null,
		documentsErrorCode: null,
		fallbackAttempted: false,
		fallbackSucceeded: false,
		reason: null,
		stage: null,
		errorCode: null,
		choice: null,
	};

	// Sandbox: the sandbox layout already validated and owns the workspace path.
	if (options.sandboxWorkspace) {
		return { ...base, workspaceDir: options.sandboxWorkspace, source: WORKSPACE_SOURCES.sandbox, reason: null };
	}

	const persistChoice = (kind, path) => {
		const changed = !previous || previous.kind !== kind || previous.path !== path;
		if (!changed) return;
		try {
			options.persist?.({ kind, path });
		} catch { /* persistence is best-effort; the chosen path is still used */ }
	};

	// Explicit custom workspace: respect the learner's choice, never silently override it.
	if (typeof options.customDir === "string" && options.customDir.trim()) {
		const custom = options.customDir.trim();
		const shape = pathShapeRejection(custom);
		if (shape) {
			return { ...base, source: WORKSPACE_SOURCES.unavailable, reason: "custom_workspace_unsafe", stage: "validate_custom", errorCode: shape };
		}
		const target = resolve(custom);
		if (overlapsAny(forbiddenRoots, target, io) || (homeDir && samePath(target, homeDir))) {
			return { ...base, source: WORKSPACE_SOURCES.unavailable, reason: "custom_workspace_forbidden", stage: "validate_custom", errorCode: "FORBIDDEN_LOCATION" };
		}
		const probe = probeAndCreateWorkspace(target, io);
		if (probe.ok) {
			return { ...base, workspaceDir: target, source: WORKSPACE_SOURCES.custom, reason: null };
		}
		return { ...base, source: WORKSPACE_SOURCES.unavailable, reason: "custom_workspace_unavailable", stage: probe.stage, errorCode: probe.errorCode };
	}

	const previousKind = previous?.kind === "user_data_fallback" ? "user_data_fallback"
		: previous?.kind === "documents" ? "documents" : null;
	const previousPath = typeof previous?.path === "string" ? previous.path : null;

	// Documents is evaluated lazily: a sticky fallback choice must not probe or
	// create anything under Documents on later launches.
	let documentsCache = null;
	const documentsResult = () => {
		if (!documentsCache) {
			documentsCache = evaluateDocuments({
				documentsDir: options.documentsDir,
				documentsError: options.documentsError ?? null,
				previousPath: previousKind === "documents" ? previousPath : null,
				forbiddenRoots,
				homeDir,
				io,
			});
		}
		return documentsCache;
	};

	let fallback = null;
	const attemptFallback = () => {
		if (fallback) return fallback;
		fallback = evaluateFallback({ userDataDir: options.userDataDir, forbiddenRoots, homeDir, io });
		return fallback;
	};

	// A previous fallback choice is sticky: keep using it even if Documents is
	// available again, so work and session bindings never bounce between two
	// physical directories.
	if (previousKind === "user_data_fallback") {
		const first = attemptFallback();
		if (first.candidate) {
			persistChoice("user_data_fallback", first.candidate);
			return {
				...base,
				workspaceDir: first.candidate,
				source: WORKSPACE_SOURCES.fallback,
				fallbackAttempted: true,
				fallbackSucceeded: true,
				reason: null,
			};
		}
		const documents = documentsResult();
		if (documents.candidate) {
			persistChoice("documents", documents.candidate);
			return {
				...base,
				workspaceDir: documents.candidate,
				source: WORKSPACE_SOURCES.documents,
				reason: null,
			};
		}
		return {
			...base,
			source: WORKSPACE_SOURCES.unavailable,
			documentsRejectedReason: documents.reason,
			documentsErrorCode: documents.errorCode,
			fallbackAttempted: true,
			fallbackSucceeded: false,
			reason: first.reason,
			stage: first.stage,
			errorCode: first.errorCode,
		};
	}

	const documents = documentsResult();
	const rejectDocs = documents.candidate ? null : { reason: documents.reason, errorCode: documents.errorCode };

	if (documents.candidate) {
		persistChoice("documents", documents.candidate);
		return {
			...base,
			workspaceDir: documents.candidate,
			source: WORKSPACE_SOURCES.documents,
			reason: null,
		};
	}

	const second = attemptFallback();
	if (second.candidate) {
		persistChoice("user_data_fallback", second.candidate);
		return {
			...base,
			workspaceDir: second.candidate,
			source: WORKSPACE_SOURCES.fallback,
			documentsRejectedReason: rejectDocs?.reason ?? null,
			documentsErrorCode: rejectDocs?.errorCode ?? null,
			fallbackAttempted: true,
			fallbackSucceeded: true,
			reason: "documents_unavailable_using_fallback",
		};
	}

	return {
		...base,
		source: WORKSPACE_SOURCES.unavailable,
		documentsRejectedReason: rejectDocs?.reason ?? null,
		documentsErrorCode: rejectDocs?.errorCode ?? null,
		fallbackAttempted: true,
		fallbackSucceeded: false,
		reason: second.reason,
		stage: second.stage,
		errorCode: second.errorCode,
	};
}

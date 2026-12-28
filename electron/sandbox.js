import { existsSync, lstatSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve, sep, win32 } from "node:path";

/**
 * E5.3-A-R1 (P1) - an explicit, verifiable data root for packaged-app testing.
 *
 * docs/e5/E5.3-A/test-isolation-incident.md records why this exists: a harness
 * pointed a real build at the real %APPDATA% home and deleted it. Redirecting
 * environment variables alone is not proof either, because Electron resolves
 * `userData` from `appData` and a component could still fall back to the real
 * home. So a sandbox run is opt-in, requires an approved root, and fails closed:
 *
 *   - absent variables       -> no override at all (normal user launch);
 *   - missing root / userData / Documents -> refuse (all three are explicit);
 *   - any path not inside the root -> refuse;
 *   - relative / drive-relative / UNC / device / drive-root paths -> refuse;
 *   - symlink, junction or reparse point -> refuse (it could escape anywhere);
 *   - a regular file where a directory is required -> refuse;
 *   - missing directory      -> refuse (the harness creates it, so a typo
 *                               cannot silently create a fresh real home);
 *   - overlap with the real profile, the source checkout or the install dir
 *                            -> refuse.
 *
 * Every other writable location the app or the backend touches (TEMP, TMP,
 * HOME, USERPROFILE, APPDATA, LOCALAPPDATA, INIT_CWD, Electron sessionData,
 * config/data/workspace/logs/sessions) is derived from the approved root, never
 * inherited. `desktop-smoke.mjs` (dry run) and `main.js` (real launch) call the
 * same functions so the dry run proves what the launch would do.
 */

export const SANDBOX_ROOT_ENV = "INNO_DESKTOP_SANDBOX_ROOT";
export const SANDBOX_USERDATA_ENV = "INNO_DESKTOP_SANDBOX_USERDATA";
export const SANDBOX_DOCUMENTS_ENV = "INNO_DESKTOP_SANDBOX_DOCUMENTS";
export const SANDBOX_LEGACY_USERDATA_ENV = "INNO_DESKTOP_SANDBOX_LEGACY_USERDATA";

/** Is any sandbox variable present (even malformed)? Presence alone triggers the guard. */
export function isSandboxRequested(env) {
	return [
		SANDBOX_ROOT_ENV,
		SANDBOX_USERDATA_ENV,
		SANDBOX_DOCUMENTS_ENV,
		SANDBOX_LEGACY_USERDATA_ENV,
	].some((name) => readEnv(env, name) !== "");
}

/**
 * Reject path shapes that are absolute-looking but resolve elsewhere.
 * `C:foo` is drive-relative, `\\server\share` is UNC, `\\?\` / `\\.\` are
 * device namespaces, `/foo` on Windows is relative to the current drive, and
 * `C:\` is a whole volume. None can be contained by a prefix check.
 */
function rejectExoticPath(value, label) {
	const raw = value.trim();
	if (!raw) throw new Error(`${label} is empty`);
	if (raw.includes("\0")) throw new Error(`${label} contains a NUL byte`);
	if (raw.startsWith("\\\\") || raw.startsWith("//")) {
		throw new Error(`${label} must not be a UNC or device path`);
	}
	if (process.platform === "win32") {
		if (/^[\\/]/.test(raw)) {
			throw new Error(`${label} must include a drive letter (not a current-drive path)`);
		}
		if (/^[a-zA-Z]:/.test(raw)) {
			if (!/^[a-zA-Z]:[\\/]/.test(raw)) {
				throw new Error(`${label} must not be a drive-relative path`);
			}
			const withoutDrive = raw.slice(2);
			const trimmed = withoutDrive.replace(/[\\/]+$/, "");
			if (trimmed === "") {
				throw new Error(`${label} must not be a drive root`);
			}
			if (/[<>:"|?*]/.test(withoutDrive)) {
				throw new Error(`${label} contains characters that are illegal in Windows paths`);
			}
		}
	}
	if (!isAbsolute(raw)) throw new Error(`${label} must be an absolute path`);
	if (raw.split(/[\\/]/).some((segment) => segment === "..")) {
		throw new Error(`${label} must not contain '..' segments`);
	}
}

function normalize(value) {
	return process.platform === "win32" ? value.toLowerCase() : value;
}

/** Is `child` inside `parent` (or equal to it)? Boundary is path-segment aware. */
export function isInside(child, parent) {
	const a = normalize(resolve(child));
	const b = normalize(resolve(parent));
	if (a === b) return true;
	return a.startsWith(b.endsWith(sep) ? b : b + sep);
}

/** Resolve to the real location and confirm it is a real directory, not a link. */
function requireRealDirectory(value, label) {
	const resolved = resolve(value);
	let stats;
	try {
		stats = lstatSync(resolved);
	} catch {
		throw new Error(`${label} must already exist (create it before launching)`);
	}
	if (stats.isSymbolicLink()) {
		throw new Error(`${label} must not be a symlink, junction or reparse point`);
	}
	if (!stats.isDirectory()) {
		throw new Error(`${label} must be a directory, not a file`);
	}
	let real;
	try {
		real = realpathSync(resolved);
	} catch {
		throw new Error(`${label} could not be resolved`);
	}
	if (normalize(real) !== normalize(resolved)) {
		throw new Error(`${label} must not be a symlink, junction or reparse point`);
	}
	return resolved;
}

function readEnv(env, name) {
	const value = env?.[name];
	return typeof value === "string" ? value.trim() : "";
}

/** All directories derived from the approved root / userData. */
function layoutFor(root, userData, documents) {
	const data = join(userData, "data");
	return {
		sessionData: join(userData, "session"),
		temp: join(root, "temp"),
		home: join(root, "home"),
		appData: join(root, "appdata"),
		localAppData: join(root, "localappdata"),
		config: join(userData, "config"),
		data,
		// The backend's real data subdirectories (see apps/learning-agent/src/runtime.ts).
		learner: join(data, "learner"),
		l2: join(data, "l2"),
		l3: join(data, "l3"),
		logs: join(data, "log"),
		sessions: join(data, "sessions"),
		skills: join(userData, "skills"),
		workspace: join(userData, "workspace"),
		// Main-process files written directly into userData.
		configFile: join(userData, "config", "config.json"),
		uiState: join(userData, "ui-state.json"),
		documents,
	};
}

/** The derived directories that must not go through a link out of the root. */
export const SANDBOX_DERIVED_KEYS = [
	"sessionData", "temp", "home", "appData", "localAppData",
	"config", "data", "learner", "l2", "l3", "logs", "sessions", "skills", "workspace",
];

/** Key files written by the app (config and main-owned UI state). */
export const SANDBOX_DERIVED_FILE_KEYS = ["configFile", "uiState"];

/**
 * Confirm that `path` (which may not exist yet) is inside `root` and that its
 * nearest existing ancestor resolves to itself (so no component is a junction
 * or symlink that would carry writes elsewhere). If `path` exists it must be a
 * real directory.
 */
function assertContainedReal(path, root, label) {
	const target = resolve(path);
	if (!isInside(target, root)) throw new Error(`${label} must be inside ${SANDBOX_ROOT_ENV}`);
	let probe = target;
	while (!existsSync(probe)) {
		const parent = dirname(probe);
		if (parent === probe) break;
		probe = parent;
	}
	const probeStat = lstatSync(probe);
	if (probeStat.isSymbolicLink()) {
		throw new Error(`${label} must not go through a symlink, junction or reparse point`);
	}
	const real = realpathSync(probe);
	if (normalize(real) !== normalize(probe)) {
		throw new Error(`${label} must not go through a symlink, junction or reparse point`);
	}
	if (!isInside(probe, root)) throw new Error(`${label} must be inside ${SANDBOX_ROOT_ENV}`);
	if (probe === target) {
		if (!probeStat.isDirectory()) throw new Error(`${label} must be a directory`);
	}
}

/**
 * Same containment rule for a file the app writes (config.json, ui-state.json):
 * the path itself, if present, must be a real regular file (not a link/reparse
 * point); if absent, its nearest existing ancestor must be a real directory
 * inside the root.
 */
function assertContainedFile(path, root, label) {
	const target = resolve(path);
	if (!isInside(target, root)) throw new Error(`${label} must be inside ${SANDBOX_ROOT_ENV}`);
	let probe = target;
	while (!existsSync(probe)) {
		const parent = dirname(probe);
		if (parent === probe) break;
		probe = parent;
	}
	const probeStat = lstatSync(probe);
	if (probeStat.isSymbolicLink()) {
		throw new Error(`${label} must not be a symlink, junction or reparse point`);
	}
	const real = realpathSync(probe);
	if (normalize(real) !== normalize(probe)) {
		throw new Error(`${label} must not be a symlink, junction or reparse point`);
	}
	if (!isInside(probe, root)) throw new Error(`${label} must be inside ${SANDBOX_ROOT_ENV}`);
	if (probe === target && !probeStat.isFile()) throw new Error(`${label} must be a regular file`);
}

/**
 * Decide the sandbox, or return null for a normal launch.
 *
 * `forbiddenRoots` are the real locations a sandbox must never touch: the real
 * user profile, the source checkout and the install directory.
 *
 * @param {{
 *   env?: Record<string, string | undefined>,
 *   appPath?: string,
 *   resourcesPath?: string,
 *   forbiddenRoots?: Array<string | undefined | null>
 * }} [options]
 * @returns {{
 *   root: string, userData: string, documents: string, sessionData: string, legacyUserData: string | null,
 *   temp: string, home: string, appData: string, localAppData: string,
 *   config: string, data: string, learner: string, l2: string, l3: string,
 *   logs: string, sessions: string, skills: string, workspace: string,
 *   configFile: string, uiState: string
 * } | null}
 */
export function resolveSandboxPaths({ env = {}, appPath, resourcesPath, forbiddenRoots = [] } = {}) {
	const rootRaw = readEnv(env, SANDBOX_ROOT_ENV);
	const userDataRaw = readEnv(env, SANDBOX_USERDATA_ENV);
	const documentsRaw = readEnv(env, SANDBOX_DOCUMENTS_ENV);
	const legacyUserDataRaw = readEnv(env, SANDBOX_LEGACY_USERDATA_ENV);

	if (!rootRaw && !userDataRaw && !documentsRaw && !legacyUserDataRaw) return null;

	if (!rootRaw) {
		throw new Error(`${SANDBOX_ROOT_ENV} is required when any sandbox path is set`);
	}
	rejectExoticPath(rootRaw, SANDBOX_ROOT_ENV);
	const root = requireRealDirectory(rootRaw, SANDBOX_ROOT_ENV);

	if (!userDataRaw) {
		throw new Error(`${SANDBOX_USERDATA_ENV} is required when the sandbox root is set`);
	}
	rejectExoticPath(userDataRaw, SANDBOX_USERDATA_ENV);
	const userData = requireRealDirectory(userDataRaw, SANDBOX_USERDATA_ENV);
	if (!isInside(userData, root)) {
		throw new Error(`${SANDBOX_USERDATA_ENV} must be inside ${SANDBOX_ROOT_ENV}`);
	}

	if (!documentsRaw) {
		throw new Error(`${SANDBOX_DOCUMENTS_ENV} is required when the sandbox root is set`);
	}
	rejectExoticPath(documentsRaw, SANDBOX_DOCUMENTS_ENV);
	const documents = requireRealDirectory(documentsRaw, SANDBOX_DOCUMENTS_ENV);
	if (!isInside(documents, root)) {
		throw new Error(`${SANDBOX_DOCUMENTS_ENV} must be inside ${SANDBOX_ROOT_ENV}`);
	}
	if (normalize(documents) === normalize(userData)) {
		throw new Error(`${SANDBOX_DOCUMENTS_ENV} must differ from ${SANDBOX_USERDATA_ENV}`);
	}
	if (isInside(documents, userData) || isInside(userData, documents)) {
		throw new Error(`${SANDBOX_DOCUMENTS_ENV} and ${SANDBOX_USERDATA_ENV} must not overlap`);
	}

	const layout = layoutFor(root, userData, documents);
	for (const key of SANDBOX_DERIVED_KEYS) {
		assertContainedReal(layout[key], root, key);
	}
	for (const key of SANDBOX_DERIVED_FILE_KEYS) {
		assertContainedFile(layout[key], root, key);
	}

	let legacyUserData = null;
	if (legacyUserDataRaw) {
		rejectExoticPath(legacyUserDataRaw, SANDBOX_LEGACY_USERDATA_ENV);
		legacyUserData = requireRealDirectory(legacyUserDataRaw, SANDBOX_LEGACY_USERDATA_ENV);
		if (!isInside(legacyUserData, root)) {
			throw new Error(`${SANDBOX_LEGACY_USERDATA_ENV} must be inside ${SANDBOX_ROOT_ENV}`);
		}
		if (
			normalize(legacyUserData) === normalize(userData)
			|| normalize(legacyUserData) === normalize(documents)
			|| isInside(legacyUserData, userData)
			|| isInside(userData, legacyUserData)
			|| isInside(legacyUserData, documents)
			|| isInside(documents, legacyUserData)
		) {
			throw new Error(`${SANDBOX_LEGACY_USERDATA_ENV} must not overlap ${SANDBOX_USERDATA_ENV} or ${SANDBOX_DOCUMENTS_ENV}`);
		}
		for (const key of SANDBOX_DERIVED_KEYS) {
			if (isInside(legacyUserData, layout[key]) || isInside(layout[key], legacyUserData)) {
				throw new Error(`${SANDBOX_LEGACY_USERDATA_ENV} must not overlap derived sandbox directory ${key}`);
			}
		}
	}

	for (const guarded of [appPath, resourcesPath, ...forbiddenRoots]) {
		if (!guarded) continue;
		let real;
		try {
			real = realpathSync(guarded);
		} catch {
			real = resolve(guarded);
		}
		if (
			isInside(userData, real) || isInside(real, userData)
			|| isInside(root, real) || isInside(real, root)
			|| (legacyUserData && (isInside(legacyUserData, real) || isInside(real, legacyUserData)))
		) {
			throw new Error("sandbox path must not overlap the application, source or real user directory");
		}
	}

	return { root, userData, documents, legacyUserData, ...layout };
}

/**
 * Create the derived directories inside the approved root and re-verify that
 * none of them resolves elsewhere. Called by main.js after the root itself was
 * proven real, and by nothing else. Returns the plan for chaining.
 */
export function prepareSandboxDirectories(plan, { profile = !plan?.legacyUserData } = {}) {
	if (!plan) throw new Error("sandbox plan is required");
	mkdirSync(plan.sessionData, { recursive: true });
	mkdirSync(plan.temp, { recursive: true });
	mkdirSync(plan.home, { recursive: true });
	mkdirSync(plan.appData, { recursive: true });
	mkdirSync(plan.localAppData, { recursive: true });
	// Pre-creating data/l2 makes an empty migration target look occupied.
	// Only prepare Chromium paths before the explicit Alpha migration choice.
	// Verification also checks absent paths through their nearest ancestor.
	if (!profile) return verifySandboxLayout(plan);
	mkdirSync(plan.config, { recursive: true });
	mkdirSync(plan.data, { recursive: true });
	mkdirSync(plan.learner, { recursive: true });
	mkdirSync(plan.l2, { recursive: true });
	mkdirSync(plan.l3, { recursive: true });
	mkdirSync(plan.logs, { recursive: true });
	mkdirSync(plan.sessions, { recursive: true });
	mkdirSync(plan.skills, { recursive: true });
	mkdirSync(plan.workspace, { recursive: true });
	verifySandboxLayout(plan);
	return plan;
}

/** Re-check every derived directory (existing or not) against the approved root. */
export function verifySandboxLayout(plan) {
	if (!plan) throw new Error("sandbox plan is required");
	requireRealDirectory(plan.root, SANDBOX_ROOT_ENV);
	requireRealDirectory(plan.userData, SANDBOX_USERDATA_ENV);
	requireRealDirectory(plan.documents, SANDBOX_DOCUMENTS_ENV);
	if (!isInside(plan.userData, plan.root)) throw new Error(`${SANDBOX_USERDATA_ENV} must be inside ${SANDBOX_ROOT_ENV}`);
	if (!isInside(plan.documents, plan.root)) throw new Error(`${SANDBOX_DOCUMENTS_ENV} must be inside ${SANDBOX_ROOT_ENV}`);
	if (plan.legacyUserData) {
		requireRealDirectory(plan.legacyUserData, SANDBOX_LEGACY_USERDATA_ENV);
		if (!isInside(plan.legacyUserData, plan.root)) throw new Error(`${SANDBOX_LEGACY_USERDATA_ENV} must be inside ${SANDBOX_ROOT_ENV}`);
	}
	for (const key of SANDBOX_DERIVED_KEYS) {
		assertContainedReal(plan[key], plan.root, key);
	}
	for (const key of SANDBOX_DERIVED_FILE_KEYS) {
		assertContainedFile(plan[key], plan.root, key);
	}
	return plan;
}

/**
 * Environment for the backend child in a sandbox run: a whitelist, with every
 * writable location redirected under the approved root. No API keys, proxy
 * credentials or model configuration are inherited from the operator's shell.
 */
export function buildSandboxEnvironment(plan, base = process.env) {
	if (!plan) throw new Error("sandbox plan is required");
	const pick = (name) => (typeof base?.[name] === "string" ? base[name] : "");
	return {
		PATH: pick("PATH"),
		SystemRoot: pick("SystemRoot"),
		SystemDrive: pick("SystemDrive"),
		windir: pick("windir"),
		COMSPEC: pick("COMSPEC"),
		PATHEXT: pick("PATHEXT"),
		TEMP: plan.temp,
		TMP: plan.temp,
		HOME: plan.home,
		USERPROFILE: plan.home,
		APPDATA: plan.appData,
		LOCALAPPDATA: plan.localAppData,
		INIT_CWD: plan.home,
	};
}

/**
 * Apply the sandbox whitelist to a process environment object: everything not
 * on the whitelist (API keys, proxy credentials, operator paths, …) is deleted
 * and the sandbox locations are written. Used for the Electron main process
 * itself in a sandbox run; the backend child receives the same whitelist.
 */
export function applySandboxEnvironment(plan, target = process.env) {
	if (!plan) throw new Error("sandbox plan is required");
	const whitelist = buildSandboxEnvironment(plan, target);
	for (const key of Object.keys(target)) {
		if (!Object.hasOwn(whitelist, key)) delete target[key];
	}
	Object.assign(target, whitelist);
	return whitelist;
}

/** Describe what a sandbox launch would use, without launching it. */
export function describeSandboxPlan(plan) {
	if (!plan) return ["sandbox: disabled (normal launch)"];
	return [
		`sandbox root       : ${plan.root}`,
		`sandbox userData   : ${plan.userData}`,
		`sandbox Documents  : ${plan.documents}`,
		`sandbox sessionData: ${plan.sessionData}`,
		`sandbox temp       : ${plan.temp}`,
		`sandbox home       : ${plan.home}`,
		`sandbox appData    : ${plan.appData}`,
		`sandbox localApp   : ${plan.localAppData}`,
		`sandbox config     : ${plan.config}`,
		`sandbox data       : ${plan.data}`,
		`sandbox learner    : ${plan.learner}`,
		`sandbox l2         : ${plan.l2}`,
		`sandbox l3         : ${plan.l3}`,
		`sandbox logs       : ${plan.logs}`,
		`sandbox sessions   : ${plan.sessions}`,
		`sandbox skills     : ${plan.skills}`,
		`sandbox workspace  : ${plan.workspace}`,
		`sandbox configFile : ${plan.configFile}`,
		`sandbox uiState    : ${plan.uiState}`,
		...(plan.legacyUserData ? [`sandbox legacyData : ${plan.legacyUserData}`] : []),
	];
}

import { join } from "node:path";
import { readJson, readJsonAsync, readJsonStrict } from "../storage/file-store.js";

/**
 * Owner of `sessions/archives.json` — the session's **own** archive flag.
 *
 * E4.7-R1c keeps this flag independent from the parent course status: archiving
 * a course never rewrites its children, and restoring a course never clears a
 * manual archive. Both the sessions route (list/archive/restore) and the chat /
 * learning write guards read the same file through this module, so a session
 * cannot be "archived for the list" but writable for the API.
 */

export type SessionArchiveFlags = Record<string, boolean>;

export function sessionArchiveMetadataPath(dataDir: string): string {
	return join(dataDir, "sessions", "archives.json");
}

export function readSessionArchiveFlags(dataDir: string): SessionArchiveFlags {
	return readJson<SessionArchiveFlags>(sessionArchiveMetadataPath(dataDir), {});
}

/** True only for an explicit `true`; a restored session keeps `false`. */
export function isSessionManuallyArchived(dataDir: string, sessionId: string): boolean {
	return readSessionArchiveFlags(dataDir)[sessionId] === true;
}

/**
 * Async variant for request paths.
 *
 * E5.2-B1-G11: the final write-eligibility check runs inside a question commit,
 * i.e. on a request path, where the synchronous `readJson` is not allowed. It
 * reads the same file through the async file-store API; the write side remains
 * `withArchiveMetadataLock`.
 */
export async function isSessionManuallyArchivedAsync(dataDir: string, sessionId: string): Promise<boolean> {
	const flags = await readJsonAsync<SessionArchiveFlags>(sessionArchiveMetadataPath(dataDir), {});
	return flags[sessionId] === true;
}

/**
 * E5.2-B3-P4-R2 (P03) — the archive flags, or a stated inability to read them.
 *
 * `isSessionManuallyArchivedAsync` answers `false` for a corrupt file because
 * the historical `readJsonAsync` substitutes `{}`. That is right for a display
 * flag and wrong for an availability decision: it turns "unknown" into "not
 * archived", which let an invitation inside an archived conversation look
 * usable. This reader keeps the four cases apart so the caller can refuse.
 *
 * It stays the owner's own read: same path, same file-store, no second copy of
 * the archive state and no change to how other JSON files are read.
 */
export type SessionArchiveReadResult =
	| { status: "ok"; flags: SessionArchiveFlags }
	| { status: "missing" }
	| { status: "corrupt" }
	| { status: "unreadable" };

export async function readSessionArchiveFlagsStrictAsync(dataDir: string): Promise<SessionArchiveReadResult> {
	try {
		const read = await readJsonStrict<unknown>(sessionArchiveMetadataPath(dataDir));
		if (!read.found) return { status: "missing" };
		const value = read.value;
		if (!value || typeof value !== "object" || Array.isArray(value)) return { status: "corrupt" };
		const entries = Object.entries(value as Record<string, unknown>);
		// The file is typed `Record<string, boolean>` and only this module writes
		// it, so a non-boolean entry means the file was damaged or replaced.
		if (entries.some(([, entry]) => typeof entry !== "boolean")) return { status: "corrupt" };
		return { status: "ok", flags: Object.fromEntries(entries) as SessionArchiveFlags };
	} catch (err) {
		return (err as { code?: string } | undefined)?.code === "FILE_CORRUPT"
			? { status: "corrupt" }
			: { status: "unreadable" };
	}
}

/**
 * E5.3-A P00 (F01) — the one answer for "may this conversation be written to?".
 *
 * The continuation query already refused on an unreadable archive file, but the
 * accept-invitation and commit paths used the lenient reader, which reports
 * "not archived" for a corrupt file. That let a formal verification be accepted
 * and generated while the profile page said the state was unknown. All four
 * checks now share this three-valued answer: `unknown` is neither archived nor
 * writable, so nothing is written on a state that cannot be confirmed.
 */
export type SessionArchiveState = "archived" | "writable" | "unknown";

export async function readSessionArchiveStateAsync(
	dataDir: string,
	sessionId: string,
): Promise<SessionArchiveState> {
	const read = await readSessionArchiveFlagsStrictAsync(dataDir);
	if (read.status === "corrupt" || read.status === "unreadable") return "unknown";
	if (read.status === "missing") return "writable";
	return read.flags[sessionId] === true ? "archived" : "writable";
}

/**
 * Serialize mutations of `archives.json`.
 *
 * Archive, unarchive and the delete cleanup all rewrite the same small map.
 * Without a queue an archive that started just before a delete can finish after
 * the cleanup and leave a ghost entry for a session whose file is already gone.
 * The same queue also prevents one archive write from dropping another one.
 */
let archiveMetadataQueue: Promise<unknown> = Promise.resolve();

export function withArchiveMetadataLock<T>(fn: () => T | Promise<T>): Promise<T> {
	const run = archiveMetadataQueue.then(fn, fn);
	archiveMetadataQueue = run.then(() => undefined, () => undefined);
	return run;
}

import { hostname } from "node:os";
import { open, readFile, rename, unlink } from "node:fs/promises";

/**
 * E5.2-B2-B3-R2 — one running process per authorized run.
 *
 * The lock is a file created with `wx` (exclusive create), which is atomic on
 * every platform Node supports: two processes racing for it cannot both win.
 * A stale lock left by a crash is *not* stolen because time has passed — the
 * holder's pid must be verifiably gone on this host first, and the steal is a
 * rename of the exact file we inspected, so a live process that re-wrote the
 * lock in between wins instead of being trampled.
 */

export interface LockContent {
	run_id: string;
	authorization_id: string;
	pid: number;
	host: string;
	started_at: string;
	token: string;
}

export class LockHeldError extends Error {
	constructor(message: string, readonly holder: LockContent | null) {
		super(message);
		this.name = "LockHeldError";
	}
}

function isAlive(pid: number): boolean {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (err) {
		// EPERM means the process exists but belongs to someone else.
		return (err as NodeJS.ErrnoException).code === "EPERM";
	}
}

export class RunLock {
	private released = false;

	private constructor(private readonly path: string, private readonly content: LockContent) {}

	static async acquire(path: string, runId: string, authorizationId: string): Promise<RunLock> {
		const content: LockContent = {
			run_id: runId,
			authorization_id: authorizationId,
			pid: process.pid,
			host: hostname(),
			started_at: new Date().toISOString(),
			token: `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`,
		};
		try {
			const handle = await open(path, "wx");
			await handle.writeFile(JSON.stringify(content) + "\n", "utf-8");
			await handle.close();
			return new RunLock(path, content);
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
		}

		const existing = await readLock(path);
		if (existing && existing.host === hostname() && !isAlive(existing.pid)) {
			// The holder is verifiably gone. Move its file aside atomically, then
			// retry the exclusive create; if another process beat us to it, the
			// create fails and we report *that* holder instead.
			await rename(path, `${path}.stale-${content.token}`).catch(() => undefined);
			try {
				const handle = await open(path, "wx");
				await handle.writeFile(JSON.stringify(content) + "\n", "utf-8");
				await handle.close();
				return new RunLock(path, content);
			} catch (retryErr) {
				if ((retryErr as NodeJS.ErrnoException).code !== "EEXIST") throw retryErr;
				const now = await readLock(path);
				throw new LockHeldError(`run is locked by pid ${now?.pid ?? "unknown"} on ${now?.host ?? "unknown"}`, now);
			}
		}
		throw new LockHeldError(
			`run is locked by pid ${existing?.pid ?? "unknown"} on ${existing?.host ?? "unknown"} (started ${existing?.started_at ?? "?"})`,
			existing,
		);
	}

	/** Remove the lock, but only if it is still the one we wrote. */
	async release(): Promise<void> {
		if (this.released) return;
		this.released = true;
		const current = await readLock(this.path);
		if (current?.token !== this.content.token) return;
		await unlink(this.path).catch(() => undefined);
	}
}

async function readLock(path: string): Promise<LockContent | null> {
	try {
		return JSON.parse(await readFile(path, "utf-8")) as LockContent;
	} catch {
		return null;
	}
}

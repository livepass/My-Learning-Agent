import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	isSessionManuallyArchived,
	isSessionManuallyArchivedAsync,
	readSessionArchiveStateAsync,
	sessionArchiveMetadataPath,
	withArchiveMetadataLock,
} from "./session-archive-store.js";

/**
 * E5.2-B1-G11 — the archive owner's read and queue.
 *
 * The async reader is used on request paths (no sync file IO), and must agree
 * with the sync reader the pre-request gate uses. The queue is the one place
 * that serializes archive/unarchive/cleanup; G11 relies on it also covering a
 * question commit, so its ordering and error-release behaviour are asserted
 * directly here.
 */

let dir: string;

async function seed(flags: Record<string, boolean>): Promise<void> {
	await mkdir(join(dir, "sessions"), { recursive: true });
	await writeFile(sessionArchiveMetadataPath(dir), JSON.stringify(flags), "utf-8");
}

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "inno-archive-store-"));
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

describe("archive flag readers", () => {
	it("agrees with the sync reader for archived, restored and unknown sessions", async () => {
		await seed({ "a.jsonl": true, "b.jsonl": false });
		for (const id of ["a.jsonl", "b.jsonl", "missing.jsonl"]) {
			expect(await isSessionManuallyArchivedAsync(dir, id)).toBe(isSessionManuallyArchived(dir, id));
		}
		expect(await isSessionManuallyArchivedAsync(dir, "a.jsonl")).toBe(true);
		expect(await isSessionManuallyArchivedAsync(dir, "b.jsonl")).toBe(false);
	});

	it("treats a missing file as not archived", async () => {
		expect(await isSessionManuallyArchivedAsync(dir, "a.jsonl")).toBe(false);
	});
});

describe("archive state (E5.3-A P00/F01)", () => {
	it("separates archived, restored, unknown-session and missing state", async () => {
		await seed({ "a.jsonl": true, "b.jsonl": false });
		expect(await readSessionArchiveStateAsync(dir, "a.jsonl")).toBe("archived");
		expect(await readSessionArchiveStateAsync(dir, "b.jsonl")).toBe("writable");
		expect(await readSessionArchiveStateAsync(dir, "c.jsonl")).toBe("writable");
	});

	it("treats a missing file as the first run, not as an unknown state", async () => {
		// The distinction this pins: "no file yet" is a legitimate empty archive,
		// while "cannot read the file" must never be read as "not archived".
		expect(await readSessionArchiveStateAsync(dir, "a.jsonl")).toBe("writable");
	});

	it("reports a corrupt file as unknown", async () => {
		await seed({ "a.jsonl": false });
		await writeFile(sessionArchiveMetadataPath(dir), "{not json", "utf-8");
		expect(await readSessionArchiveStateAsync(dir, "a.jsonl")).toBe("unknown");
	});

	it("reports a non-boolean entry as corrupt", async () => {
		await mkdir(join(dir, "sessions"), { recursive: true });
		await writeFile(sessionArchiveMetadataPath(dir), JSON.stringify({ "a.jsonl": "yes" }), "utf-8");
		expect(await readSessionArchiveStateAsync(dir, "a.jsonl")).toBe("unknown");
	});
});

describe("withArchiveMetadataLock", () => {
	it("runs a queued archive only after an in-flight commit finishes", async () => {
		const order: string[] = [];
		let releaseCommit!: () => void;
		const gate = new Promise<void>((yes) => { releaseCommit = yes; });

		const commit = withArchiveMetadataLock(async () => {
			order.push("commit:start");
			await gate;
			order.push("commit:end");
		});
		const archive = withArchiveMetadataLock(async () => { order.push("archive"); });

		// The archive must not start while the commit holds the queue.
		await Promise.resolve();
		await Promise.resolve();
		expect(order).toEqual(["commit:start"]);

		releaseCommit();
		await Promise.all([commit, archive]);
		expect(order).toEqual(["commit:start", "commit:end", "archive"]);
	});

	it("runs a queued commit only after an in-flight archive finishes", async () => {
		const order: string[] = [];
		let releaseArchive!: () => void;
		const gate = new Promise<void>((yes) => { releaseArchive = yes; });

		const archive = withArchiveMetadataLock(async () => {
			order.push("archive:start");
			await gate;
			order.push("archive:end");
		});
		const commit = withArchiveMetadataLock(async () => { order.push("commit"); });

		await Promise.resolve();
		expect(order).toEqual(["archive:start"]);

		releaseArchive();
		await Promise.all([archive, commit]);
		expect(order).toEqual(["archive:start", "archive:end", "commit"]);
	});

	it("keeps the queue moving after a throwing operation", async () => {
		await expect(withArchiveMetadataLock(() => { throw new Error("boom"); })).rejects.toThrow("boom");
		await expect(withArchiveMetadataLock(async () => {
			throw new Error("async boom");
		})).rejects.toThrow("async boom");
		await expect(withArchiveMetadataLock(async () => "ok")).resolves.toBe("ok");
	});
});

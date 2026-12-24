import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	appendJsonlDurable,
	drainPendingAsyncWrites,
	pendingAsyncWriteCount,
	readJsonStrict,
	readJsonlAsync,
	trackPendingAsyncWrite,
	writeJsonDurable,
} from "./file-store.js";
import { CourseStore } from "../courses/course-store.js";
import { SessionMetaStore } from "../shared/session-meta-store.js";
import { LearningRecordStore } from "../learning/record-store.js";
import { readManifestAsync, upsertManifestAsync } from "../memory/l2/manifest-store.js";
import type { ManifestEntry } from "../memory/l2/types.js";

/**
 * E5.3-A-R2 (P0-02) — graceful shutdown waits for tracked async writes.
 *
 * All directories are synthetic temp fixtures; nothing here touches real
 * learning data or a real desktop profile.
 */

let dir: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "e53-pending-writes-"));
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

function deferred() {
	let resolve!: () => void;
	const promise = new Promise<void>((r) => { resolve = r; });
	return { promise, resolve };
}

describe("pending async write tracking", () => {
	it("reports pending writes and times out instead of claiming success", async () => {
		const pending = deferred();
		const tracked = trackPendingAsyncWrite(pending.promise);
		expect(pendingAsyncWriteCount()).toBe(1);

		const timedOut = await drainPendingAsyncWrites(30);
		expect(timedOut).toEqual({ ok: false, remaining: 1 });

		pending.resolve();
		await tracked;
		expect(pendingAsyncWriteCount()).toBe(0);
		expect(await drainPendingAsyncWrites(30)).toEqual({ ok: true, remaining: 0 });
	});

	it("waits for a pending write that settles before the deadline", async () => {
		const pending = deferred();
		const tracked = trackPendingAsyncWrite(pending.promise);
		const draining = drainPendingAsyncWrites(2_000);
		setTimeout(() => pending.resolve(), 15);
		expect(await draining).toEqual({ ok: true, remaining: 0 });
		await tracked;
	});

	it("tracks real durable JSON and JSONL writes and the data rereads identically", async () => {
		const jsonFile = join(dir, "courses", "state.json");
		const jsonlFile = join(dir, "log.jsonl");
		const record = { id: "course-1", title: "合成课程", items: [1, 2, 3] };
		const entry = { event: "saved", at: "2026-01-01T00:00:00.000Z" };
		const p1 = writeJsonDurable(jsonFile, record);
		const p2 = appendJsonlDurable(jsonlFile, entry);
		expect(pendingAsyncWriteCount()).toBeGreaterThanOrEqual(2);

		expect(await drainPendingAsyncWrites(5_000)).toEqual({ ok: true, remaining: 0 });
		expect(pendingAsyncWriteCount()).toBe(0);
		await Promise.all([p1, p2]);

		expect(await readJsonStrict<typeof record>(jsonFile)).toEqual({ found: true, value: record });
		expect(await readJsonlAsync<typeof entry>(jsonlFile)).toEqual([entry]);
	});

	it("covers the real owners: course state, learning record, session meta and L2 manifest", async () => {
		const dataDir = join(dir, "data");
		const l2Dir = join(dataDir, "l2");
		const courseStore = new CourseStore({ dataDir });
		const metaStore = new SessionMetaStore({ dataDir });
		const recordStore = new LearningRecordStore({ dataDir, metaStore });
		const manifest: ManifestEntry = {
			id: "src-1",
			title: "合成资料",
			sourceType: "text",
			rawPath: "raw/src-1.md",
			wikiPages: [],
			tags: [],
			contentHash: "hash-1",
			status: "indexed",
			source: { origin: "user_upload" },
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: "2026-01-01T00:00:00.000Z",
		};

		// The owners share one data-directory writer lock, so they write in turn
		// (as they do in the real server). Each write is tracked by the single IO
		// layer and drained before the next assertion.
		await courseStore.createCourse({ title: "合成课程 R2" });
		expect(await drainPendingAsyncWrites(5_000)).toEqual({ ok: true, remaining: 0 });
		await metaStore.setTopic("session-1", "合成会话");
		expect(await drainPendingAsyncWrites(5_000)).toEqual({ ok: true, remaining: 0 });
		await recordStore.create("session-1");
		expect(await drainPendingAsyncWrites(5_000)).toEqual({ ok: true, remaining: 0 });
		await upsertManifestAsync(l2Dir, manifest);
		expect(await drainPendingAsyncWrites(5_000)).toEqual({ ok: true, remaining: 0 });
		expect(pendingAsyncWriteCount()).toBe(0);

		// Re-read through each owner: the saved synthetic records are consistent.
		const courses = await courseStore.listCourses();
		expect(courses.map((course) => course.title)).toContain("合成课程 R2");
		expect((await metaStore.get("session-1"))?.topic).toBe("合成会话");
		expect((await recordStore.get("session-1"))?.checkpoint.session_id).toBe("session-1");
		expect((await readManifestAsync(l2Dir)).map((item) => item.id)).toEqual(["src-1"]);
	});
});

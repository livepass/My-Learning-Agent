import { mkdir, mkdtemp, rm } from "node:fs/promises";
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
 * E5.3-A-R2 (P0-02) / R2.1 — graceful shutdown waits for tracked async writes
 * AND fails when any tracked write fails during the drain window.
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

function deferredRejectable() {
	let resolve!: () => void;
	let reject!: (error: Error) => void;
	const promise = new Promise<void>((res, rej) => { resolve = res; reject = rej; });
	return { promise, resolve, reject };
}

const DRAINED_OK = { ok: true, remaining: 0, failures: 0, timedOut: false };

describe("pending async write tracking", () => {
	it("reports pending writes and times out instead of claiming success", async () => {
		const pending = deferred();
		const tracked = trackPendingAsyncWrite(pending.promise);
		expect(pendingAsyncWriteCount()).toBe(1);

		const timedOut = await drainPendingAsyncWrites(30);
		expect(timedOut).toEqual({ ok: false, remaining: 1, failures: 0, timedOut: true });

		pending.resolve();
		await tracked;
		expect(pendingAsyncWriteCount()).toBe(0);
		expect(await drainPendingAsyncWrites(30)).toEqual(DRAINED_OK);
	});

	it("waits for a pending write that settles before the deadline", async () => {
		const pending = deferred();
		const tracked = trackPendingAsyncWrite(pending.promise);
		const draining = drainPendingAsyncWrites(2_000);
		setTimeout(() => pending.resolve(), 15);
		expect(await draining).toEqual(DRAINED_OK);
		await tracked;
	});

	it("a tracked write that rejects during the drain makes it fail (ok false, failures > 0)", async () => {
		const pending = deferredRejectable();
		const tracked = trackPendingAsyncWrite(pending.promise);
		const handled = tracked.catch((error: Error) => error);
		const draining = drainPendingAsyncWrites(2_000);
		await new Promise((resolveTick) => setImmediate(resolveTick));
		pending.reject(new Error("synthetic disk failure"));
		const result = await draining;
		expect(result).toEqual({ ok: false, remaining: 0, failures: 1, timedOut: false });
		// The original promise still rejects to its caller as usual.
		expect(await handled).toBeInstanceOf(Error);
		expect(pendingAsyncWriteCount()).toBe(0);
	});

	it("with several writes in flight, one failure fails the whole drain", async () => {
		const okWrite = deferred();
		const badWrite = deferredRejectable();
		const trackedOk = trackPendingAsyncWrite(okWrite.promise);
		const trackedBad = trackPendingAsyncWrite(badWrite.promise);
		const handledBad = trackedBad.catch((error: Error) => error);
		const draining = drainPendingAsyncWrites(2_000);
		await new Promise((resolveTick) => setImmediate(resolveTick));
		badWrite.reject(new Error("synthetic failure among many"));
		okWrite.resolve();
		expect(await draining).toEqual({ ok: false, remaining: 0, failures: 1, timedOut: false });
		await trackedOk;
		expect(await handledBad).toBeInstanceOf(Error);
		expect(pendingAsyncWriteCount()).toBe(0);
	});

	it("a write started and failed after the drain began also fails that drain", async () => {
		const first = deferred();
		const trackedFirst = trackPendingAsyncWrite(first.promise);
		const draining = drainPendingAsyncWrites(2_000);
		await new Promise((resolveTick) => setImmediate(resolveTick));
		// New write arrives after the drain snapshot was taken.
		const late = trackPendingAsyncWrite(Promise.reject(new Error("late synthetic failure")));
		const handledLate = late.catch((error: Error) => error);
		first.resolve();
		await trackedFirst;
		expect(await handledLate).toBeInstanceOf(Error);
		expect(await draining).toEqual({ ok: false, remaining: 0, failures: 1, timedOut: false });
	});

	it("a failure that was already handled before the drain does not poison a later drain", async () => {
		const failed = trackPendingAsyncWrite(Promise.reject(new Error("historical synthetic failure")));
		await expect(failed).rejects.toThrow("historical synthetic failure");
		await new Promise((resolveTick) => setImmediate(resolveTick));
		expect(pendingAsyncWriteCount()).toBe(0);
		expect(await drainPendingAsyncWrites(1_000)).toEqual(DRAINED_OK);
	});

	it("times out once; a later settlement does not re-settle or change the result", async () => {
		const pending = deferred();
		const tracked = trackPendingAsyncWrite(pending.promise);
		const first = await drainPendingAsyncWrites(30);
		expect(first).toEqual({ ok: false, remaining: 1, failures: 0, timedOut: true });
		pending.resolve();
		await tracked;
		expect(pendingAsyncWriteCount()).toBe(0);
		// The timed-out drain is not retroactively rewritten; a new drain after
		// everything settled is clean.
		expect(first.ok).toBe(false);
		expect(await drainPendingAsyncWrites(30)).toEqual(DRAINED_OK);
	});

	it("tracks real durable JSON and JSONL writes and the data rereads identically", async () => {
		const jsonFile = join(dir, "courses", "state.json");
		const jsonlFile = join(dir, "log.jsonl");
		const record = { id: "course-1", title: "合成课程", items: [1, 2, 3] };
		const entry = { event: "saved", at: "2026-01-01T00:00:00.000Z" };
		const p1 = writeJsonDurable(jsonFile, record);
		const p2 = appendJsonlDurable(jsonlFile, entry);
		expect(pendingAsyncWriteCount()).toBeGreaterThanOrEqual(2);

		expect(await drainPendingAsyncWrites(5_000)).toEqual(DRAINED_OK);
		expect(pendingAsyncWriteCount()).toBe(0);
		await Promise.all([p1, p2]);

		expect(await readJsonStrict<typeof record>(jsonFile)).toEqual({ found: true, value: record });
		expect(await readJsonlAsync<typeof entry>(jsonlFile)).toEqual([entry]);
	});

	it("a real failed write during the drain fails it; the caller sees the error and a retry succeeds", async () => {
		const blockedDir = join(dir, "blocked");
		const target = join(blockedDir, "state.json");
		// A directory occupies the target path so the atomic rename fails (real IO error).
		await mkdir(target, { recursive: true });
		const failedWrite = writeJsonDurable(target, { version: 1 });
		const handled = failedWrite.catch((error: unknown) => error);
		const draining = drainPendingAsyncWrites(5_000);
		const result = await draining;
		expect(result.ok).toBe(false);
		expect(result.failures).toBeGreaterThanOrEqual(1);
		expect(result.timedOut).toBe(false);
		expect(pendingAsyncWriteCount()).toBe(0);
		expect(await handled).toBeInstanceOf(Error);

		// Recovery: remove the blocker and retry through the same single writer.
		await rm(target, { recursive: true, force: true });
		await writeJsonDurable(target, { version: 2 });
		expect(await drainPendingAsyncWrites(5_000)).toEqual(DRAINED_OK);
		expect(await readJsonStrict<{ version: number }>(target)).toEqual({ found: true, value: { version: 2 } });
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
		expect(await drainPendingAsyncWrites(5_000)).toEqual(DRAINED_OK);
		await metaStore.setTopic("session-1", "合成会话");
		expect(await drainPendingAsyncWrites(5_000)).toEqual(DRAINED_OK);
		await recordStore.create("session-1");
		expect(await drainPendingAsyncWrites(5_000)).toEqual(DRAINED_OK);
		await upsertManifestAsync(l2Dir, manifest);
		expect(await drainPendingAsyncWrites(5_000)).toEqual(DRAINED_OK);
		expect(pendingAsyncWriteCount()).toBe(0);

		// Re-read through each owner: the saved synthetic records are consistent.
		const courses = await courseStore.listCourses();
		expect(courses.map((course) => course.title)).toContain("合成课程 R2");
		expect((await metaStore.get("session-1"))?.topic).toBe("合成会话");
		expect((await recordStore.get("session-1"))?.checkpoint.session_id).toBe("session-1");
		expect((await readManifestAsync(l2Dir)).map((item) => item.id)).toEqual(["src-1"]);
	});

	it("a real owner write still in flight when the drain starts is awaited and reads back", async () => {
		const dataDir = join(dir, "data-concurrent");
		const courseStore = new CourseStore({ dataDir });
		// Pre-warm so the writer lock is already held: the next mutate's only
		// tracked async operation is its durable state write.
		await courseStore.createCourse({ title: "预热课程" });
		expect(await drainPendingAsyncWrites(5_000)).toEqual(DRAINED_OK);

		let writeSettled = false;
		const writePromise = courseStore.createCourse({ title: "并发合成课程" });
		writePromise.then(() => { writeSettled = true; }, () => { writeSettled = true; });
		const deadline = Date.now() + 3_000;
		while (!writeSettled && pendingAsyncWriteCount() === 0 && Date.now() < deadline) {
			await new Promise((resolveTick) => setImmediate(resolveTick));
		}
		// The owner's write is genuinely in flight when the drain is triggered.
		expect(writeSettled).toBe(false);
		expect(pendingAsyncWriteCount()).toBeGreaterThan(0);
		const result = await drainPendingAsyncWrites(5_000);
		expect(result).toEqual(DRAINED_OK);
		// The tracked durable write has settled (pending is 0); the owner's own
		// promise then completes on its next microtask.
		expect(pendingAsyncWriteCount()).toBe(0);
		await writePromise;
		expect(writeSettled).toBe(true);
		const courses = await courseStore.listCourses();
		expect(courses.map((course) => course.title)).toContain("并发合成课程");
	});
});

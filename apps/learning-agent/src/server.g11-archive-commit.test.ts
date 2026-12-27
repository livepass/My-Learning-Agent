import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

/**
 * E5.2-B1-G11 — real HTTP: archiving a session while a question is generating
 * must refuse the stale commit, and must not corrupt the two legal orderings.
 *
 * The defect this file locks down: `sessionExists` treated file existence as
 * write eligibility. An archived session keeps its file, so a generation that
 * was already in flight when the learner archived appended one more question
 * (200), while a fresh request in the same state correctly returned 409.
 *
 * Contract under test:
 * - archive-then-commit → 409 `session_archived`, zero questions, record untouched;
 * - commit-then-archive → the committed question is legal history and stays readable;
 * - a fresh request on an archived session still returns 409 (unchanged guard);
 * - restoring the session makes it writable again.
 *
 * The provider barrier parks the completion so the archive lands *inside* the
 * generation window deterministically — no sleeps, no random scheduling.
 */

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

let home: string;
let port: number;
let child: ChildProcess;
let provider: Server;

/** Provider barrier: when set, the next completion is held until released. */
let holdNextCompletion = false;
let releaseHeld: (() => void) | null = null;
let heldSignal: Promise<void> | null = null;
let signalHeld: (() => void) | null = null;

const QUESTION = {
	prompt: "请用自己的话解释 Python 闭包为什么会持有外层变量。",
	kind: "free_recall",
	reference_answer: "闭包捕获的是变量绑定而不是值的副本。",
	rubric: [{ criterion_id: "c1", description: "指出捕获的是变量本身", weight: 2 }],
	hints: ["先想想变量存在哪里"],
};

const request = (path: string, options?: RequestInit) =>
	fetch(`http://127.0.0.1:${port}${path}`, { ...options, signal: AbortSignal.timeout(60_000) });
const post = (path: string, body?: unknown) =>
	request(path, {
		method: "POST",
		...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
	});
const get = (path: string) => request(path);

function sseChunk(content: string, finish: string | null): string {
	return JSON.stringify({
		id: "fixture", object: "chat.completion.chunk", created: 0, model: "dummy",
		choices: [{ index: 0, delta: content ? { role: "assistant", content } : {}, finish_reason: finish }],
	});
}

async function startServer(): Promise<void> {
	child = spawn(process.execPath, [
		"--import", "tsx", resolve("apps/learning-agent/src/server.ts"),
		"--home", home,
		"--config-dir", join(home, "config"),
		"--data-dir", join(home, "data"),
		"--workspace", join(home, "workspace"),
		"--skills-dir", join(home, "skills"),
		"--port", String(port),
	], { cwd: process.cwd(), stdio: "ignore" });
	const deadline = Date.now() + 80_000;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error("G11 server exited before readiness");
		try {
			if ((await request("/health")).ok) return;
		} catch { /* Startup is deliberately lazy. */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("G11 server readiness timeout");
}

async function stopServer(): Promise<void> {
	if (!child || child.exitCode !== null) return;
	const exited = new Promise<void>((yes) => child.once("exit", () => yes()));
	child.kill();
	await exited;
}

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "inno-g11-http-"));
	provider = createServer((req, res) => {
		req.resume();
		const write = () => {
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			const answer = JSON.stringify(QUESTION);
			res.write(`data: ${sseChunk(answer.slice(0, 60), null)}\n\n`);
			res.write(`data: ${sseChunk(answer.slice(60), null)}\n\n`);
			res.write(`data: ${sseChunk("", "stop")}\n\n`);
			res.end("data: [DONE]\n\n");
		};
		if (holdNextCompletion) {
			holdNextCompletion = false;
			releaseHeld = write;
			signalHeld?.();
			return;
		}
		write();
	});
	await new Promise<void>((yes) => provider.listen(0, "127.0.0.1", yes));
	const providerPort = (provider.address() as { port: number }).port;

	const allocator = createServer();
	await new Promise<void>((yes) => allocator.listen(0, "127.0.0.1", yes));
	port = (allocator.address() as { port: number }).port;
	await new Promise<void>((yes) => allocator.close(() => yes()));

	await mkdir(join(home, "config"), { recursive: true });
	await writeFile(join(home, "config", "config.json"), JSON.stringify({
		providers: { fixture: { baseUrl: `http://127.0.0.1:${providerPort}`, apiKey: "fixture", models: [{ id: "dummy" }] } },
		memory: { l1Enabled: true, l2Enabled: false, l3Enabled: false },
	}));
	await startServer();
}, 120_000);

afterAll(async () => {
	await stopServer();
	if (provider) {
		provider.closeAllConnections();
		await new Promise<void>((yes) => provider.close(() => yes()));
	}
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("inno-g11-http-")) {
		await rm(home, { recursive: true, force: true });
	}
}, 20_000);

async function createSession(): Promise<string> {
	const created = await post("/api/sessions");
	expect(created.status).toBe(201);
	const id = ((await created.json()) as { id: string }).id;
	const course = await post("/api/courses", { title: "归档并发测试课程" });
	const courseId = ((await course.json()) as { course_id: string }).course_id;
	expect((await post(`/api/courses/${courseId}/sessions`, { session_id: id, task_id: null })).status).toBe(201);
	return id;
}

/** Create a session and initialise its B2 record at revision 1. */
async function createLearningSession(): Promise<string> {
	const id = await createSession();
	expect((await post(`/api/sessions/${encodeURIComponent(id)}/learning`)).status).toBe(200);
	return id;
}

function recordPath(sessionId: string): string {
	return join(home, "data", "learning", `${sessionId}.json`);
}

async function readRecord(sessionId: string): Promise<Record<string, unknown>> {
	return JSON.parse(await readFile(recordPath(sessionId), "utf-8")) as Record<string, unknown>;
}

async function questionCount(sessionId: string): Promise<number> {
	if (!existsSync(recordPath(sessionId))) return 0;
	return ((await readRecord(sessionId)).questions as unknown[]).length;
}

/** Park the next provider completion and resolve once the server has reached it. */
function holdNext(): Promise<void> {
	heldSignal = new Promise<void>((yes) => { signalHeld = yes; });
	holdNextCompletion = true;
	return heldSignal;
}

function release(): void {
	releaseHeld?.();
	releaseHeld = null;
	heldSignal = null;
	signalHeld = null;
}

function generate(sessionId: string, requestId: string, expectedRevision = 1): Promise<Response> {
	return post(`/api/sessions/${encodeURIComponent(sessionId)}/learning/questions/generate`, {
		concept: "Python 闭包",
		request_id: requestId,
		expected_revision: expectedRevision,
		allow_model_fallback: true,
	});
}

it("C03: archive during generation refuses the stale commit with 409 session_archived", async () => {
	const id = await createLearningSession();
	const before = await readRecord(id);
	const beforeBytes = await readFile(recordPath(id), "utf-8");
	const held = holdNext();

	const pending = generate(id, "req_g11_race");
	await held;
	// The archive lands while the model is still generating.
	expect((await post(`/api/sessions/${encodeURIComponent(id)}/archive`)).status).toBe(200);
	release();

	const result = await pending;
	expect(result.status).toBe(409);
	expect(await result.json()).toMatchObject({ error: "session_archived" });

	// No new question, no checkpoint advance, no exposure/attempt; the record
	// the learner archived is byte-identical to the one before the request.
	expect(await questionCount(id)).toBe(0);
	const after = await readRecord(id);
	expect(after.checkpoint).toEqual(before.checkpoint);
	expect(after.questions).toEqual([]);
	expect(after.exposures).toEqual([]);
	expect(after.attempts).toEqual([]);
	expect(await readFile(recordPath(id), "utf-8")).toBe(beforeBytes);
}, 120_000);

it("C03-control: a fresh request on the archived session is 409 and writes nothing", async () => {
	const id = await createLearningSession();
	expect((await post(`/api/sessions/${encodeURIComponent(id)}/archive`)).status).toBe(200);
	const beforeBytes = await readFile(recordPath(id), "utf-8");

	const fresh = await generate(id, "req_g11_fresh");
	expect(fresh.status).toBe(409);
	expect(await fresh.json()).toMatchObject({ error: "session_archived" });
	expect(await readFile(recordPath(id), "utf-8")).toBe(beforeBytes);
	expect(await questionCount(id)).toBe(0);
}, 120_000);

it("C03-legal: commit then archive keeps the question as readable history", async () => {
	const id = await createLearningSession();

	const committed = await generate(id, "req_g11_commit");
	expect(committed.status).toBe(200);
	const body = await committed.json() as { created: boolean; question: { question_id: string } };
	expect(body.created).toBe(true);

	expect((await post(`/api/sessions/${encodeURIComponent(id)}/archive`)).status).toBe(200);

	const state = await get(`/api/sessions/${encodeURIComponent(id)}/learning`);
	expect(state.status).toBe(200);
	const stateBody = await state.json() as { checkpoint: { step: string }; questions?: Array<{ question_id: string }> };
	expect(stateBody.checkpoint.step).toBe("awaiting_answer");
	expect(stateBody.questions?.[0]?.question_id).toBe(body.question.question_id);
	expect(await questionCount(id)).toBe(1);
}, 120_000);

it("C03-restore: restoring the session makes it writable again", async () => {
	const id = await createLearningSession();
	expect((await post(`/api/sessions/${encodeURIComponent(id)}/archive`)).status).toBe(200);
	expect((await post(`/api/sessions/${encodeURIComponent(id)}/unarchive`)).status).toBe(200);

	const generated = await generate(id, "req_g11_restored");
	expect(generated.status).toBe(200);
	expect(((await generated.json()) as { created: boolean }).created).toBe(true);
	expect(await questionCount(id)).toBe(1);
}, 120_000);

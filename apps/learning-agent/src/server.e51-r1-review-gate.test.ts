import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { LearnerProfile, KnowledgeState } from "./memory/learner/types.js";

/**
 * E5.1-R1 — the formal-review eligibility gate, through the real HTTP surface.
 *
 * Historical contract: `intent:"review"` was only provenance, and the client
 * re-read the recommendation before generating. A direct request could
 * therefore claim a review without any evidence, due date or derived origin.
 * This file drives the real route, real B2 record and a countable model stub.
 *
 * Every scenario gets its own free session so one awaiting_answer checkpoint
 * cannot mask the next case.
 */

vi.setConfig({ testTimeout: 240_000, hookTimeout: 180_000 });

let home: string;
let port: number;
let child: ChildProcess;
let provider: Server;
let providerCalls = 0;
let courseA: string;
let courseB: string;

const request = (path: string, options?: RequestInit) =>
	fetch(`http://127.0.0.1:${port}${path}`, { ...options, signal: AbortSignal.timeout(60_000) });
const post = (path: string, body?: unknown) =>
	request(path, {
		method: "POST",
		...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
	});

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
		if (child.exitCode !== null) throw new Error("R1 review-gate server exited before readiness");
		try { if ((await request("/health")).ok) return; } catch { /* lazy bootstrap */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("R1 review-gate server readiness timeout");
}

async function stopServer(): Promise<void> {
	if (!child || child.exitCode !== null) return;
	const exited = new Promise<void>((yes) => child.once("exit", () => yes()));
	child.kill();
	await exited;
}

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "inno-e51-r1-review-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			providerCalls += 1;
			const question = {
				prompt: "请说明这个知识点。",
				kind: "free_recall",
				reference_answer: "参考答案",
				rubric: [{ criterion_id: "c1", description: "说明", weight: 1 }],
				hints: [],
			};
			void body;
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			const json = JSON.stringify(question);
			res.write(`data: ${sseChunk(json.slice(0, 60), null)}\n\n`);
			res.write(`data: ${sseChunk(json.slice(60), null)}\n\n`);
			res.write(`data: ${sseChunk("", "stop")}\n\n`);
			res.end("data: [DONE]\n\n");
		});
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
	// The profile file must exist before any state can be seeded.
	expect((await request("/api/learner/profile")).status).toBe(200);
	const a = await post("/api/courses", { title: "复习资格课程 A" });
	courseA = (await a.json() as { course_id: string }).course_id;
	const b = await post("/api/courses", { title: "复习资格课程 B" });
	courseB = (await b.json() as { course_id: string }).course_id;
}, 240_000);

afterAll(async () => {
	await stopServer();
	if (provider) {
		provider.closeAllConnections();
		await new Promise<void>((yes) => provider.close(() => yes()));
	}
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("inno-e51-r1-review-")) {
		await rm(home, { recursive: true, force: true });
	}
}, 30_000);

function baseState(overrides: Partial<KnowledgeState> = {}): KnowledgeState {
	return {
		concept_id: "concept_review_case",
		concept_name: "测试知识点",
		domain: "test",
		course_id: courseA,
		mastery: 0.5,
		confidence: 0.5,
		stability: 0.5,
		evidence_ids: ["ev_1"],
		diagnosis: "",
		next_actions: [],
		origin: "derived",
		state_label: "review_due",
		review_due_at: "2026-01-01T00:00:00.000Z",
		...overrides,
	};
}

async function seedProfile(states: KnowledgeState[]): Promise<void> {
	const path = join(home, "data", "learner", "profile.json");
	const current = JSON.parse(await readFile(path, "utf-8")) as LearnerProfile;
	current.knowledge_states = states;
	current.misconceptions = [];
	await writeFile(path, `${JSON.stringify(current, null, 2)}\n`, "utf-8");
}

async function newSession(courseId: string): Promise<string> {
	const response = await post(`/api/courses/${courseId}/learning/start`, {
		request_id: `req_${Math.random().toString(36).slice(2, 10)}`,
	});
	expect(response.status).toBe(201);
	return (await response.json() as { session: { session_id: string } }).session.session_id;
}

async function generateReview(sessionId: string, conceptId: string, requestId: string) {
	return post(`/api/sessions/${sessionId}/learning/questions/generate`, {
		concept: "测试知识点",
		concept_id: conceptId,
		kind: "free_recall",
		request_id: requestId,
		expected_revision: 1,
		allow_model_fallback: true,
		intent: "review",
	});
}

it("R301/R308: rejects a review with no evidence, even with a due date", async () => {
	await seedProfile([baseState({
		concept_id: "concept_no_evidence",
		evidence_ids: [],
		review_due_at: "2026-01-01T00:00:00.000Z",
	})]);
	const session = await newSession(courseA);
	const callsBefore = providerCalls;
	const response = await generateReview(session, "concept_no_evidence", "r301");
	expect(response.status).toBe(409);
	expect(await response.json()).toMatchObject({ error: "review_not_eligible" });
	expect(providerCalls).toBe(callsBefore);
});

it("R302/R303: rejects a manual state and a provenance-unknown state", async () => {
	await seedProfile([
		baseState({ concept_id: "concept_manual", origin: "manual" }),
		baseState({ concept_id: "concept_unknown", provenance_unknown: true }),
	]);
	for (const [concept, requestId] of [["concept_manual", "r302"], ["concept_unknown", "r303"]] as const) {
		const session = await newSession(courseA);
		const response = await generateReview(session, concept, requestId);
		expect(response.status, concept).toBe(409);
		expect(await response.json()).toMatchObject({ error: "review_not_eligible" });
	}
});

it("R304: rejects a missing, invalid or future due date", async () => {
	await seedProfile([
		baseState({ concept_id: "concept_no_due", review_due_at: undefined }),
		baseState({ concept_id: "concept_bad_due", review_due_at: "not-a-date" }),
		baseState({ concept_id: "concept_future", review_due_at: "2099-01-01T00:00:00.000Z" }),
	]);
	for (const [concept, requestId] of [
		["concept_no_due", "r304a"],
		["concept_bad_due", "r304b"],
		["concept_future", "r304c"],
	] as const) {
		const session = await newSession(courseA);
		const response = await generateReview(session, concept, requestId);
		expect(response.status, concept).toBe(409);
		expect(await response.json(), concept).toMatchObject({ error: "review_not_eligible" });
	}
});

it("R305/R306/R307: allows derived evidence that is due, whatever the label", async () => {
	await seedProfile([
		baseState({ concept_id: "concept_due_review", state_label: "review_due" }),
		baseState({ concept_id: "concept_due_learning", state_label: "learning" }),
		baseState({ concept_id: "concept_due_stable", state_label: "stable" }),
	]);
	for (const [concept, requestId] of [
		["concept_due_review", "r305"],
		["concept_due_learning", "r306"],
		["concept_due_stable", "r307"],
	] as const) {
		const session = await newSession(courseA);
		const response = await generateReview(session, concept, requestId);
		expect(response.status, concept).toBe(200);
		const body = await response.json() as { question: { review?: true } };
		expect(body.question.review, concept).toBe(true);
	}
});

it("R309: an active misconception does not block a due review", async () => {
	await seedProfile([baseState({ concept_id: "concept_misconception", state_label: "misconception" })]);
	const path = join(home, "data", "learner", "profile.json");
	const profile = JSON.parse(await readFile(path, "utf-8")) as LearnerProfile;
	profile.misconceptions = [{
		misconception_id: "m1",
		concept_id: "concept_misconception",
		description: "测试误区",
		status: "active",
		severity: 0.7,
		confidence: 0.5,
		first_seen_at: "2026-01-01T00:00:00.000Z",
		last_seen_at: "2026-01-02T00:00:00.000Z",
		evidence_ids: [],
		repair_strategy: "",
	}];
	await writeFile(path, `${JSON.stringify(profile, null, 2)}\n`, "utf-8");

	const session = await newSession(courseA);
	const response = await generateReview(session, "concept_misconception", "r309");
	expect(response.status).toBe(200);
	expect((await response.json() as { question: { review?: true } }).question.review).toBe(true);
});

it("R310: a course-B concept cannot be reviewed in a course-A session", async () => {
	await seedProfile([baseState({ concept_id: "concept_other_course", course_id: courseB })]);
	const session = await newSession(courseA);
	const response = await generateReview(session, "concept_other_course", "r310");
	expect(response.status).toBe(409);
	expect(await response.json()).toMatchObject({ error: "concept_course_mismatch" });
});

it("R312: a rejected review writes no question and calls no model", async () => {
	await seedProfile([baseState({ concept_id: "concept_rejected", evidence_ids: [] })]);
	const session = await newSession(courseA);
	const callsBefore = providerCalls;
	const response = await generateReview(session, "concept_rejected", "r312");
	expect(response.status).toBe(409);
	expect(providerCalls).toBe(callsBefore);
	const state = await (await request(`/api/sessions/${session}/learning`)).json() as { questions: unknown[] };
	expect(state.questions).toHaveLength(0);
});

it("R314: replaying an already generated review returns the original question", async () => {
	await seedProfile([baseState({ concept_id: "concept_replay" })]);
	const session = await newSession(courseA);
	const first = await generateReview(session, "concept_replay", "r314");
	expect(first.status).toBe(200);
	const firstBody = await first.json() as { question: { question_id: string } };

	// The learner's state changes after generation: the replay must still find
	// its own question, because it is a retry, not a new review.
	await seedProfile([baseState({ concept_id: "concept_replay", evidence_ids: [], review_due_at: undefined })]);
	const callsBefore = providerCalls;
	const replay = await generateReview(session, "concept_replay", "r314");
	expect(replay.status).toBe(200);
	const replayBody = await replay.json() as { created: boolean; question: { question_id: string } };
	expect(replayBody.created).toBe(false);
	expect(replayBody.question.question_id).toBe(firstBody.question.question_id);
	expect(providerCalls).toBe(callsBefore);
});

it("R313: ordinary practice for the same concept is still allowed", async () => {
	await seedProfile([baseState({ concept_id: "concept_ordinary", evidence_ids: [] })]);
	const session = await newSession(courseA);
	const response = await post(`/api/sessions/${session}/learning/questions/generate`, {
		concept: "测试知识点",
		concept_id: "concept_ordinary",
		request_id: "r313",
		expected_revision: 1,
		allow_model_fallback: true,
	});
	expect(response.status).toBe(200);
	expect((await response.json() as { question: { review?: true } }).question.review).toBeUndefined();
});

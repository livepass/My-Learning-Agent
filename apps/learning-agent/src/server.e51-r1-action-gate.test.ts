import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { calculateRetrievability } from "./memory/learner/state-engine.js";
import { readEventsWithoutRepair } from "./memory/learner/event-log.js";
import type { LearnerProfile, KnowledgeState } from "./memory/learner/types.js";

/**
 * E5.1-R1 — the server-side execution gate for a recommendation-driven practice.
 *
 * The client may declare which action it is executing. The declaration is
 * checked **after** an idempotent replay and before any state check or model
 * call, so:
 * - an expired/changed recommendation cannot generate a question;
 * - a mismatched kind cannot masquerade as the recommended one;
 * - a retry of a question that was already committed still returns it;
 * - ordinary practice (no declaration) is untouched.
 */

vi.setConfig({ testTimeout: 240_000, hookTimeout: 180_000 });

let home: string;
let port: number;
let child: ChildProcess;
let provider: Server;
let providerCalls = 0;
let lastProviderBody = "";
let courseA: string;
let courseC: string;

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
		if (child.exitCode !== null) throw new Error("R1 action-gate server exited before readiness");
		try {
			const health = await request("/health");
			if (health.ok && (await health.json() as { pid: number }).pid === child.pid) return;
		} catch { /* lazy bootstrap */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("R1 action-gate server readiness timeout");
}

async function stopServer(): Promise<void> {
	if (!child || child.exitCode !== null) return;
	const exited = new Promise<void>((yes) => child.once("exit", () => yes()));
	child.kill();
	await exited;
}

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "inno-e51-r1-action-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			providerCalls += 1;
			lastProviderBody = body;
			const kind = body.includes("题目类型必须是 application")
				? "application"
				: body.includes("题目类型必须是 transfer") ? "transfer" : "free_recall";
			const question = {
				prompt: "推荐练习题目",
				kind,
				reference_answer: "参考答案",
				rubric: [{ criterion_id: "c1", description: "说明", weight: 1 }],
				hints: [],
			};
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			// The fixture grades the submitted answer, never a course name or a guessed turn order.
			const incorrect = body.includes("answer_wrong_fixture");
			const json = JSON.stringify(body.includes("judgment") ? {
				result: incorrect ? "incorrect" : "correct",
				feedback: incorrect ? "未满足标准" : "满足标准",
				criteria: [{ criterion_id: "c1", judgment: incorrect ? "not_met" : "met", explanation: "说明" }],
			} : question);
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
	expect((await request("/api/learner/profile")).status).toBe(200);
	courseA = (await (await post("/api/courses", { title: "行动门禁 A" })).json() as { course_id: string }).course_id;
	courseC = (await (await post("/api/courses", { title: "行动门禁 C" })).json() as { course_id: string }).course_id;
}, 240_000);

afterAll(async () => {
	await stopServer();
	if (provider) {
		provider.closeAllConnections();
		await new Promise<void>((yes) => provider.close(() => yes()));
	}
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("inno-e51-r1-action-")) {
		await rm(home, { recursive: true, force: true });
	}
}, 30_000);

function state(overrides: Partial<KnowledgeState> = {}): KnowledgeState {
	return {
		concept_id: "concept_action",
		concept_name: "英语同义替换",
		domain: "english",
		course_id: courseA,
		mastery: 0.4,
		confidence: 0.5,
		stability: 0.2,
		evidence_ids: ["ev_1"],
		diagnosis: "",
		next_actions: [],
		origin: "derived",
		state_label: "fragile",
		...overrides,
	};
}

async function seed(states: KnowledgeState[]): Promise<void> {
	const path = join(home, "data", "learner", "profile.json");
	const profile = JSON.parse(await readFile(path, "utf-8")) as LearnerProfile;
	profile.knowledge_states = states;
	profile.misconceptions = [];
	await writeFile(path, `${JSON.stringify(profile, null, 2)}\n`, "utf-8");
}

async function newSession(courseId: string): Promise<string> {
	const response = await post(`/api/courses/${courseId}/learning/start`, {
		request_id: `req_${Math.random().toString(36).slice(2, 10)}`,
	});
	expect(response.status).toBe(201);
	return (await response.json() as { session: { session_id: string } }).session.session_id;
}

function action(overrides: Record<string, unknown> = {}) {
	return {
		concept_id: "concept_action",
		action: "practice",
		reason_code: "fragile_evidence",
		course_id: courseA,
		...overrides,
	};
}

async function generate(
	sessionId: string,
	payload: Record<string, unknown>,
	requestId: string,
) {
	return post(`/api/sessions/${sessionId}/learning/questions/generate`, {
		concept: "英语同义替换",
		concept_id: "concept_action",
		kind: "application",
		request_id: requestId,
		expected_revision: 1,
		allow_model_fallback: true,
		...payload,
	});
}

it("Alpha.5: grading a wrong Python answer leaves the math namesake intact across backend restart", async () => {
	const profile = async () => {
		const response = await request("/api/learner/profile");
		expect(response.status).toBe(200);
		return await response.json() as LearnerProfile;
	};
	const attempt = async (title: string, other: string, wrong: boolean) => {
		const course = await post("/api/courses", { title });
		expect(course.status).toBe(201);
		const { course_id } = await course.json() as { course_id: string };
		const sid = await newSession(course_id);
		const generated = await generate(sid, { concept: "变量", concept_id: undefined }, "a5_same_label");
		expect(generated.status).toBe(200);
		expect(lastProviderBody).toContain(title);
		expect(lastProviderBody).not.toContain(other);
		expect(lastProviderBody).toContain("知识点：变量");
		const { question, checkpoint } = await generated.json() as {
			question: { question_id: string; question_version: string; concept_id: string };
			checkpoint: { revision: number };
		};
		const base = `/api/sessions/${sid}/learning/attempts`;
		const attemptId = wrong ? "a5_python" : "a5_math";
		const saved = await post(base, {
			attempt_id: attemptId, question_id: question.question_id, question_version: question.question_version,
			answer: wrong ? "answer_wrong_fixture" : "answer_right_fixture", expected_revision: checkpoint.revision,
		});
		expect(saved.status).toBe(200);
		const savedBody = await saved.json() as { checkpoint: { revision: number } };
		const evaluated = await post(`${base}/${attemptId}/evaluate`, { revision: savedBody.checkpoint.revision });
		expect(evaluated.status).toBe(200);
		const graded = await evaluated.json() as { assessment: { result: string }; checkpoint: { revision: number } };
		const result = wrong ? "incorrect" : "correct";
		expect(graded.assessment.result).toBe(result);
		const finalized = await post(`${base}/${attemptId}/finalize`, { revision: graded.checkpoint.revision });
		expect(finalized.status).toBe(200);
		return { course_id, concept_id: question.concept_id, session_id: sid, result };
	};
	const math = await attempt("初中数学", "Python 编程", false);
	const before = (await profile()).knowledge_states.find(k => k.concept_id === math.concept_id);
	expect(before?.course_id).toBe(math.course_id);
	expect(before?.evidence_ids.length).toBeGreaterThan(0);
	const python = await attempt("Python 编程", "初中数学", true);
	expect(python.concept_id).not.toBe(math.concept_id);
	const check = async () => {
		const { knowledge_states, projection } = await profile();
		// projectKnowledge advances the global clock for every course. Only the
		// clock-derived recall estimate may differ from the original math state.
		expect(projection?.as_of).toBeTruthy();
		const retrievability = calculateRetrievability(
			before!.last_successful_retrieval_at, before!.stability_days!, new Date(projection!.as_of!),
		);
		expect(retrievability).toBeDefined();
		expect(knowledge_states.find(k => k.concept_id === math.concept_id)).toEqual({ ...before, retrievability });
		const py = knowledge_states.find(k => k.concept_id === python.concept_id);
		expect(py?.course_id).toBe(python.course_id);
		expect(py?.evidence_ids.length).toBeGreaterThan(0);
		expect(py?.evidence_ids.some(id => before!.evidence_ids.includes(id))).toBe(false);
		const ledger = await readEventsWithoutRepair(join(home, "data", "learner"));
		expect(ledger.complete).toBe(true);
		for (const expected of [math, python]) {
			const rows = ledger.events.filter(e => e.evidence?.session_id === expected.session_id);
			expect(rows).toHaveLength(1);
			expect(rows[0].evidence).toMatchObject(expected);
		}
	};
	await check();
	await stopServer();
	await startServer();
	await check();
});

it("R101/R108: allows the matching action and refuses a stale action or kind", async () => {
	await seed([state()]);
	const session = await newSession(courseA);

	const ok = await generate(session, { learning_action: action() }, "a101");
	expect(ok.status).toBe(200);
	expect(await ok.json()).toMatchObject({ question: { kind: "application" } });

	// A new session for the stale case: one checkpoint holds one question.
	const staleSession = await newSession(courseA);
	const callsBefore = providerCalls;
	const stale = await generate(staleSession, {
		learning_action: action({ action: "transfer", reason_code: "stable_transfer" }),
	}, "a102");
	expect(stale.status).toBe(409);
	expect(await stale.json()).toMatchObject({ error: "learning_action_invalid" });
	expect(providerCalls).toBe(callsBefore);

	const kindSession = await newSession(courseA);
	const kind = await generate(kindSession, {
		learning_action: action(),
		kind: "free_recall",
	}, "a108");
	expect(kind.status).toBe(409);
	expect(await kind.json()).toMatchObject({ error: "learning_action_kind_mismatch" });
	expect(providerCalls).toBe(callsBefore);
});

it("R108: a declared action for another concept is a client error", async () => {
	await seed([state()]);
	const session = await newSession(courseA);
	const callsBefore = providerCalls;
	const response = await generate(session, {
		learning_action: action({ concept_id: "concept_other" }),
	}, "a108b");
	expect(response.status).toBe(400);
	expect(await response.json()).toMatchObject({ error: "invalid_request" });
	expect(providerCalls).toBe(callsBefore);
});

it("grounds the same topic in the bound course, and refuses a foreign id before generation", async () => {
	const create = async (title: string) => (await (await post("/api/courses", { title })).json() as { course_id: string }).course_id;
	const python = await create("Python 编程");
	const math = await create("基础数学");
	await seed([state({ course_id: math, concept_name: "变量", concept_id: "math.variable" })]);
	const session = await newSession(python);
	const calls = providerCalls;
	const wrong = await generate(session, { concept: "变量", concept_id: "math.variable" }, "wrong_course");
	expect(wrong.status).toBe(409);
	expect(await wrong.json()).toMatchObject({ error: "concept_course_mismatch" });
	expect(providerCalls).toBe(calls);
	const ids = new Set<string>();
	for (const [sid, title, other] of [[session, "Python 编程", "基础数学"], [await newSession(math), "基础数学", "Python 编程"]]) {
		const res = await generate(sid, { concept: "变量", concept_id: undefined }, "same_topic");
		expect(res.status).toBe(200);
		const response = await res.json() as { question: { concept_id: string } };
		ids.add(response.question.concept_id);
		expect(lastProviderBody).toContain("知识点：变量");
		expect(lastProviderBody).toContain(title);
		expect(lastProviderBody).not.toContain(other);
	}
	expect(ids.size).toBe(2);
});

it("R109: ordinary practice without a declaration is still allowed", async () => {
	await seed([state({ concept_id: "concept_plain", evidence_ids: [] })]);
	const session = await newSession(courseA);
	const response = await post(`/api/sessions/${session}/learning/questions/generate`, {
		concept: "英语同义替换",
		concept_id: "concept_plain",
		request_id: "a109",
		expected_revision: 1,
		allow_model_fallback: true,
	});
	expect(response.status).toBe(200);
	expect((await response.json() as { question: { review?: true } }).question.review).toBeUndefined();
});

it("R110: replaying a committed action request returns the original question", async () => {
	await seed([state({ concept_id: "concept_replay" })]);
	const session = await newSession(courseA);
	const payload = {
		concept_id: "concept_replay",
		kind: "application",
		learning_action: action({ concept_id: "concept_replay" }),
	};
	const first = await generate(session, payload, "a110");
	expect(first.status).toBe(200);
	const firstBody = await first.json() as { question: { question_id: string } };

	// The recommendation moved on after the question was committed. The replay
	// is a retry of that question, not a new action, so it must still succeed.
	await seed([state({ concept_id: "concept_replay", state_label: "stable", successful_transfer_count: 2 })]);
	const callsBefore = providerCalls;
	const replay = await generate(session, payload, "a110");
	expect(replay.status).toBe(200);
	const replayBody = await replay.json() as { created: boolean; question: { question_id: string } };
	expect(replayBody.created).toBe(false);
	expect(replayBody.question.question_id).toBe(firstBody.question.question_id);
	expect(providerCalls).toBe(callsBefore);
});

it("refuses an action from a different course than the session", async () => {
	// A legacy, unclassified concept is usable in any course; the action names
	// course A, so a course-C session must not receive it.
	await seed([state({ concept_id: "concept_legacy", course_id: undefined })]);
	const sessionC = await newSession(courseC);
	const response = await generate(sessionC, {
		concept_id: "concept_legacy",
		learning_action: action({ concept_id: "concept_legacy", course_id: courseA }),
	}, "a_course");
	expect(response.status).toBe(409);
	expect(await response.json()).toMatchObject({ error: "learning_action_course_mismatch" });
});

/**
 * E5.1-R2 / F-08 — the recommendation names `application`. A declaration
 * without a kind used to skip the kind comparison entirely, so the model was
 * free to answer `free_recall`. The gate must refuse the omission, not guess.
 */
it("R2-403: a recommended action without a kind is refused before the model", async () => {
	await seed([state({ concept_id: "concept_no_kind" })]);
	const session = await newSession(courseA);
	const callsBefore = providerCalls;
	const response = await generate(session, {
		concept_id: "concept_no_kind",
		kind: undefined,
		learning_action: action({ concept_id: "concept_no_kind" }),
	}, "r2_no_kind");
	expect(response.status).toBe(409);
	expect(await response.json()).toMatchObject({ error: "learning_action_kind_required" });
	expect(providerCalls).toBe(callsBefore);
});

/** R2-405: ordinary practice keeps its freedom to omit `kind`. */
it("R2-405: ordinary practice may still omit the kind", async () => {
	await seed([state({ concept_id: "concept_plain_kind", evidence_ids: [] })]);
	const session = await newSession(courseA);
	const response = await post(`/api/sessions/${session}/learning/questions/generate`, {
		concept: "英语同义替换",
		concept_id: "concept_plain_kind",
		request_id: "r2_plain_no_kind",
		expected_revision: 1,
		allow_model_fallback: true,
	});
	expect(response.status).toBe(200);
	expect((await response.json() as { question: { kind: string } }).question.kind).toBe("free_recall");
});

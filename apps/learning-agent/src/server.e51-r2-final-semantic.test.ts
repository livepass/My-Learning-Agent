import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { LearnerProfile, KnowledgeState } from "./memory/learner/types.js";

/**
 * E5.1-R2-Final / Final-05 — does a trusted concept name survive a client that
 * keeps the legal identity but swaps the topic text?
 *
 * The question, its checkpoint and its evidence are identified by `concept_id`.
 * The label, however, is what the model is asked to write about. If a client can
 * pair `concept_id=english` with `concept="Python threading"`, the evidence is
 * filed under English while the learner practised Python — semantic pollution.
 *
 * This suite records the exact prompt the provider receives and asserts the
 * business identity, not just the HTTP status.
 */

vi.setConfig({ testTimeout: 240_000, hookTimeout: 180_000 });

let home: string;
let port: number;
let child: ChildProcess;
let provider: Server;
let providerCalls = 0;
let courseA: string;
let courseB: string;
const questionBodies: string[] = [];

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
		if (child.exitCode !== null) throw new Error("semantic gate server exited before readiness");
		try { if ((await request("/health")).ok) return; } catch { /* lazy bootstrap */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("semantic gate server readiness timeout");
}

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "inno-e51-r2-semantic-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			providerCalls += 1;
			if (body.includes("reference_answer")) questionBodies.push(body);
			const kind = body.includes("题目类型必须是 application")
				? "application"
				: body.includes("题目类型必须是 transfer") ? "transfer" : "free_recall";
			const question = {
				prompt: "fixture question",
				kind,
				reference_answer: "参考答案",
				rubric: [{ criterion_id: "c1", description: "说明", weight: 1 }],
				hints: [],
			};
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
	expect((await request("/api/learner/profile")).status).toBe(200);
	courseA = (await (await post("/api/courses", { title: "语义身份 A" })).json() as { course_id: string }).course_id;
	courseB = (await (await post("/api/courses", { title: "语义身份 B" })).json() as { course_id: string }).course_id;
}, 240_000);

afterAll(async () => {
	if (child && child.exitCode === null) {
		const exited = new Promise<void>((yes) => child.once("exit", () => yes()));
		child.kill();
		await exited;
	}
	if (provider) {
		provider.closeAllConnections();
		await new Promise<void>((yes) => provider.close(() => yes()));
	}
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("inno-e51-r2-semantic-")) {
		await rm(home, { recursive: true, force: true });
	}
}, 30_000);

function state(overrides: Partial<KnowledgeState> = {}): KnowledgeState {
	return {
		concept_id: "concept_semantic",
		concept_name: "significant 与 important 的语境区别",
		domain: "english",
		course_id: courseA,
		mastery: 0.4,
		confidence: 0.5,
		stability: 0.2,
		evidence_ids: ["ev_semantic"],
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
		concept_id: "concept_semantic",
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
		concept: "significant 与 important 的语境区别",
		concept_id: "concept_semantic",
		kind: "application",
		request_id: requestId,
		expected_revision: 1,
		allow_model_fallback: true,
		...payload,
	});
}

function lastQuestionBody(): string {
	expect(questionBodies.length).toBeGreaterThan(0);
	return questionBodies[questionBodies.length - 1]!;
}

it("FN01: a matching trusted name generates from that name", async () => {
	await seed([state()]);
	const session = await newSession(courseA);
	const response = await generate(session, {
		learning_action: action(),
	}, "fn01");
	expect(response.status).toBe(200);
	expect(lastQuestionBody()).toContain("significant 与 important 的语境区别");
	expect((await response.json() as { question: { concept_id: string } }).question.concept_id).toBe("concept_semantic");
});

it("FN02: a trusted name cannot be replaced by an unrelated client topic", async () => {
	await seed([state({ concept_id: "concept_identity" })]);
	const session = await newSession(courseA);
	const response = await generate(session, {
		concept_id: "concept_identity",
		concept: "Python 多线程编程",
		learning_action: action({ concept_id: "concept_identity" }),
	}, "fn02");
	expect(response.status).toBe(200);

	const body = lastQuestionBody();
	// The model must be asked about the trusted concept, not the client's topic.
	expect(body).toContain("significant 与 important 的语境区别");
	expect(body).not.toContain("Python");
	// Identity stays the same either way.
	expect((await response.json() as { question: { concept_id: string } }).question.concept_id).toBe("concept_identity");
});

it("FN03: harmless whitespace/case differences normalize to the trusted name", async () => {
	await seed([state({ concept_id: "concept_space" })]);
	const session = await newSession(courseA);
	const response = await generate(session, {
		concept_id: "concept_space",
		concept: "  significant 与 important 的语境区别  ",
		learning_action: action({ concept_id: "concept_space" }),
	}, "fn03");
	expect(response.status).toBe(200);
	expect(lastQuestionBody()).toContain("significant 与 important 的语境区别");
});

it("FN04: without a trusted name, the learner-confirmed label is used", async () => {
	await seed([state({ concept_id: "concept_custom", concept_name: "" })]);
	const session = await newSession(courseA);
	const response = await generate(session, {
		concept_id: "concept_custom",
		concept: "我确认的自定义主题",
		learning_action: action({ concept_id: "concept_custom" }),
	}, "fn04");
	expect(response.status).toBe(200);
	expect(lastQuestionBody()).toContain("我确认的自定义主题");
});

it("FN05: ordinary practice keeps its free topic", async () => {
	await seed([state({ concept_id: "concept_free", evidence_ids: [] })]);
	const session = await newSession(courseA);
	const response = await generate(session, {
		concept_id: "concept_free",
		concept: "Python 多线程编程",
		kind: undefined,
	}, "fn05");
	expect(response.status).toBe(200);
	expect(lastQuestionBody()).toContain("Python 多线程编程");
});

it("FN06: a committed recommendation request replays without a new generation", async () => {
	await seed([state({ concept_id: "concept_replay_sem" })]);
	const session = await newSession(courseA);
	const payload = {
		concept_id: "concept_replay_sem",
		concept: "Python 多线程编程",
		learning_action: action({ concept_id: "concept_replay_sem" }),
	};
	const first = await generate(session, payload, "fn06");
	expect(first.status).toBe(200);
	const firstBody = await first.json() as { question: { question_id: string } };
	const callsBefore = providerCalls;

	const later = await seed([state({ concept_id: "concept_replay_sem", state_label: "stable", successful_transfer_count: 2 })]);
	void later;
	const replay = await generate(session, payload, "fn06");
	expect(replay.status).toBe(200);
	const replayBody = await replay.json() as { created: boolean; question: { question_id: string } };
	expect(replayBody.created).toBe(false);
	expect(replayBody.question.question_id).toBe(firstBody.question.question_id);
	expect(providerCalls).toBe(callsBefore);
});

it("FN07: a concept id that disagrees with the action is refused", async () => {
	await seed([state({ concept_id: "concept_semantic" })]);
	const session = await newSession(courseA);
	const response = await generate(session, {
		concept_id: "concept_semantic",
		concept: "Python 多线程编程",
		learning_action: action({ concept_id: "concept_other" }),
	}, "fn07");
	expect(response.status).toBe(400);
});

it("FN08: a concept from another course is refused", async () => {
	await seed([state({ concept_id: "concept_course_sem", course_id: courseA })]);
	const session = await newSession(courseB);
	const response = await generate(session, {
		concept_id: "concept_course_sem",
		learning_action: action({ concept_id: "concept_course_sem", course_id: courseA }),
	}, "fn08");
	expect(response.status).toBe(409);
});

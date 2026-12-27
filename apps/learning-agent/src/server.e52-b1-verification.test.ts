import { spawn, execFile, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DIAGNOSTIC_PLAN_PROPOSAL } from "./learning/diagnostic-fixture.js";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

/**
 * E5.2-B1 — real HTTP: confirmed repair target → formal verification question →
 * frozen target → answer that cannot replace it.
 *
 * The learner store is seeded before the verification server starts, through a
 * short-lived child process that calls the real L1 write path (`mutateProfile` +
 * `recordEventAndUpdateProfile`), so the trust qualification is genuine rather
 * than a hand-written profile object.
 */

const execFileAsync = promisify(execFile);

let home: string;
let port: number;
let child: ChildProcess;
let provider: Server;
let courseA: string;
let courseB: string;
let sessionA: string;
let miscA: string;
let miscB: string;
let offerId: string;
let questionId: string;
let questionVersion: string;
/** Provider barrier: when set, the next completion is held until released. */
let holdNextCompletion = false;
let releaseHeld: (() => void) | null = null;
let heldSignal: Promise<void> | null = null;
let signalHeld: (() => void) | null = null;

const CONCEPT_A = "concept_a";
const CONCEPT_B = "concept_b";
const D_A = "混淆两个概念的适用条件";
const D_B = "把对象复制当作变量赋值";

const ANSWER = {
	prompt: "请解释 Python 中变量赋值与对象复制的区别。",
	kind: "application",
	reference_answer: "赋值绑定名字到对象，复制创建新的对象。",
	rubric: [
		{ criterion_id: "c1", description: "指出赋值不复制对象", weight: 2 },
		{ criterion_id: "c2", description: "说明复制创建新对象", weight: 1 },
	],
	hints: ["先想想两个名字指向什么"],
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
		if (child.exitCode !== null) throw new Error("B1 server exited before readiness");
		try {
			if ((await request("/health")).ok) return;
		} catch { /* lazy bootstrap */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("B1 server readiness timeout");
}

async function stopServer(): Promise<void> {
	if (!child || child.exitCode !== null) return;
	const exited = new Promise<void>((yes) => child.once("exit", () => yes()));
	child.kill();
	await exited;
}

/**
 * Seed one trusted misconception per concept through the production L1 path.
 * The child process exits, so the verification server can take the store over.
 */
async function seedLearnerStore(): Promise<{ a: string; b: string }> {
	const store = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/profile-store.ts")).href;
	const types = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/types.ts")).href;
	const script = `
import { mutateProfile, recordEventAndUpdateProfile, loadProfile } from ${JSON.stringify(store)};
import { createLearningEvent } from ${JSON.stringify(types)};
const dir = process.env.SEED_DIR;
const courseA = process.env.SEED_COURSE_A;
const courseB = process.env.SEED_COURSE_B;
const state = (conceptId, courseId, label) => ({
	concept_id: conceptId, concept_name: label, domain: "python", course_id: courseId,
	mastery: 0.4, confidence: 0.5, stability: 0.2, evidence_ids: [],
	diagnosis: "", next_actions: [], origin: "derived", state_label: "misconception",
});
await mutateProfile(dir, (profile) => {
	profile.knowledge_states = [
		state(${JSON.stringify(CONCEPT_A)}, courseA, "Python 变量赋值与复制"),
		state(${JSON.stringify(CONCEPT_B)}, courseB, "Python 对象模型"),
	];
	profile.misconceptions = [];
});
const candidate = (conceptId, description) => createLearningEvent(
	"default", "concept_explained",
	{ concept_ids: [conceptId], session_id: "s_" + conceptId },
	{ concept: conceptId },
	{ misconception_candidates: [description] },
);
await recordEventAndUpdateProfile(dir, candidate(${JSON.stringify(CONCEPT_A)}, ${JSON.stringify(D_A)}));
await recordEventAndUpdateProfile(dir, candidate(${JSON.stringify(CONCEPT_B)}, ${JSON.stringify(D_B)}));
const profile = await loadProfile(dir);
process.stdout.write(JSON.stringify(profile.misconceptions.map((item) => ({ id: item.misconception_id, concept: item.concept_id }))));
`;
	const { stdout } = await execFileAsync(process.execPath, [
		"--import", "tsx", "--input-type=module", "-e", script,
	], {
		cwd: process.cwd(),
		timeout: 90_000,
		env: { ...process.env, SEED_DIR: join(home, "data", "learner"), SEED_COURSE_A: courseA, SEED_COURSE_B: courseB },
	});
	const seeded = JSON.parse(stdout) as Array<{ id: string; concept: string }>;
	return {
		a: seeded.find((item) => item.concept === CONCEPT_A)!.id,
		b: seeded.find((item) => item.concept === CONCEPT_B)!.id,
	};
}

let sessionCounter = 0;

async function createCourse(title: string): Promise<string> {
	const course = await post("/api/courses", { title });
	expect(course.status).toBe(201);
	return ((await course.json()) as { course_id: string }).course_id;
}

/** Start one more learning session inside an existing course. */
async function startSession(courseId: string, label: string): Promise<string> {
	sessionCounter += 1;
	const plan = await post(`/api/courses/${courseId}/plans`, {
		title: `${label} 计划`,
		status: "active",
		stages: [{ title: "基础", tasks: [{ title: `读一段材料 ${sessionCounter}` }] }],
	});
	expect([200, 201]).toContain(plan.status);
	const taskId = ((await plan.json()) as { tasks: Array<{ task_id: string }> }).tasks[0]!.task_id;
	const started = await post(`/api/courses/${courseId}/learning/start`, {
		task_id: taskId,
		request_id: `req_start_${sessionCounter}`,
	});
	expect([200, 201]).toContain(started.status);
	return ((await started.json()) as { session: { session_id: string } }).session.session_id;
}

function recordPath(sessionId: string): string {
	return join(home, "data", "learning", `${sessionId}.json`);
}

async function readRecord(sessionId: string): Promise<Record<string, unknown>> {
	return JSON.parse(await readFile(recordPath(sessionId), "utf-8")) as Record<string, unknown>;
}

/**
 * E5.2-B1-Final F02: a formal invitation only exists after a completed teaching
 * turn. Every test that needs one runs the real chat endpoint first.
 */
async function teach(sessionId: string, conceptId: string, courseId: string, misconceptionId: string, tag: string): Promise<void> {
	const response = await post("/api/chat/stream", {
		prompt: "请针对这条误区做一次针对性讲解。",
		sessionId,
		course_id: courseId,
		knowledge_mode: "model_knowledge",
		clientRequestId: `req_teach_${tag}`,
		learning_action: {
			concept_id: conceptId,
			action: "learn",
			reason_code: "active_misconception",
			course_id: courseId,
			misconception_id: misconceptionId,
		},
	});
	expect(response.status).toBe(200);
	const text = await response.text();
	expect(text).toContain('"type":"done"');
}

async function teachingOffer(sessionId: string): Promise<{ offer_id: string; misconception_id: string; description: string } | null> {
	const response = await get(`/api/sessions/${sessionId}/learning/repair-target`);
	expect(response.status).toBe(200);
	return ((await response.json()) as { offer: { offer_id: string; misconception_id: string; description: string } | null }).offer;
}

async function acceptOffer(sessionId: string, teachingOfferId: string): Promise<string> {
	const response = await post(`/api/sessions/${sessionId}/learning/repair-target`, {
		teaching_offer_id: teachingOfferId,
	});
	expect(response.status).toBe(200);
	return ((await response.json()) as { offer: { offer_id: string } }).offer.offer_id;
}

/** Teach → read the server invitation → accept it as the practice target. */
async function prepareTarget(
	sessionId: string,
	conceptId: string,
	courseId: string,
	misconceptionId: string,
	tag: string,
): Promise<string> {
	await teach(sessionId, conceptId, courseId, misconceptionId, tag);
	const offer = await teachingOffer(sessionId);
	expect(offer).not.toBeNull();
	expect(offer!.misconception_id).toBe(misconceptionId);
	return acceptOffer(sessionId, offer!.offer_id);
}

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "inno-b1-http-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			// E5.2-B2-B1: only a formal verification generation may return a plan
			// proposal. An ordinary question that returned one would be refused,
			// which is exactly the contract being tested elsewhere.
			const isVerification = body.includes("本次针对性验证");
			const payload = isVerification
				? { ...ANSWER, diagnostic_plan_proposal: DIAGNOSTIC_PLAN_PROPOSAL }
				: ANSWER;
			const write = () => {
				res.writeHead(200, { "Content-Type": "text/event-stream" });
				const text = JSON.stringify(payload);
				res.write(`data: ${sseChunk(text.slice(0, 120), null)}\n\n`);
				res.write(`data: ${sseChunk(text.slice(120), null)}\n\n`);
				res.write(`data: ${sseChunk("", "stop")}\n\n`);
				res.end("data: [DONE]\n\n");
			};
			if (holdNextCompletion) {
				// Deterministic async window: the caller releases this after it has
				// invalidated the target, so no sleep or random scheduling is involved.
				holdNextCompletion = false;
				releaseHeld = write;
				signalHeld?.();
				return;
			}
			write();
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
	courseA = await createCourse("Python 基础");
	sessionA = await startSession(courseA, "变量赋值");
	courseB = await createCourse("Python 进阶");

	await stopServer();
	const seeded = await seedLearnerStore();
	miscA = seeded.a;
	miscB = seeded.b;
	await startServer();
}, 240_000);

afterAll(async () => {
	await stopServer();
	if (provider) {
		provider.closeAllConnections();
		await new Promise<void>((yes) => provider.close(() => yes()));
	}
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("inno-b1-http-")) {
		await rm(home, { recursive: true, force: true });
	}
}, 30_000);

describe("E5.2-B1 real HTTP: offer → frozen question → answer", () => {
	it("E01/Q01/V02: a confirmed target becomes a formal verification question", async () => {
		const init = await post(`/api/sessions/${sessionA}/learning`, {});
		expect(init.status).toBe(200);

		offerId = await prepareTarget(sessionA, CONCEPT_A, courseA, miscA, "e01");
		expect(offerId).toMatch(/^rto_[0-9a-f]{24}$/);
		const confirmed = await teachingOffer(sessionA);
		expect(confirmed?.description).toBe(D_A);
		expect(confirmed?.misconception_id).toBe(miscA);

		const generated = await post(`/api/sessions/${sessionA}/learning/questions/generate`, {
			concept: "Python 变量赋值与复制",
			concept_id: CONCEPT_A,
			request_id: "req_b1_1",
			expected_revision: 1,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: offerId,
		});
		expect(generated.status).toBe(200);
		const body = await generated.json() as {
			created: boolean;
			question: { question_id: string; question_version: string; verification?: { description: string } };
			checkpoint: { revision: number; step: string };
		};
		questionId = body.question.question_id;
		questionVersion = body.question.question_version;
		expect(body.created).toBe(true);
		expect(body.checkpoint.revision).toBe(2);
		expect(body.checkpoint.step).toBe("awaiting_answer");
		// The learner sees what this verifies; ids and trust vocabulary stay private.
		expect(body.question.verification).toEqual({ description: D_A });
		expect(JSON.stringify(body.question)).not.toContain(miscA);

		const record = await readRecord(sessionA);
		const questions = record.questions as Array<Record<string, unknown>>;
		expect(questions).toHaveLength(1);
		expect(questions[0]?.repair_target).toMatchObject({
			target_version: 1,
			misconception_id: miscA,
			concept_id: CONCEPT_A,
			course_id: courseA,
			description: D_A,
			source: "learner_selected",
		});
		expect((record.pending_repair_target as { offer_id: string }).offer_id).toBe(offerId);
	});

	it("Q11: replaying the same generation returns the same frozen question", async () => {
		const replay = await post(`/api/sessions/${sessionA}/learning/questions/generate`, {
			concept: "Python 变量赋值与复制",
			concept_id: CONCEPT_A,
			request_id: "req_b1_1",
			expected_revision: 1,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: offerId,
		});
		expect(replay.status).toBe(200);
		const body = await replay.json() as { created: boolean; question: { question_id: string } };
		expect(body.created).toBe(false);
		expect(body.question.question_id).toBe(questionId);
		const record = await readRecord(sessionA);
		expect((record.questions as unknown[]).length).toBe(1);
	});

	it("Q04/V03/V05: a request cannot name its own target or forge the verification type", async () => {
		// An id in the body is an unknown field: the strict parser refuses it.
		const smuggled = await post(`/api/sessions/${sessionA}/learning/questions/generate`, {
			concept: "Python 变量赋值与复制",
			concept_id: CONCEPT_A,
			request_id: "req_b1_smuggle",
			expected_revision: 2,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: offerId,
			misconception_id: miscB,
		});
		expect(smuggled.status).toBe(400);
		expect(await smuggled.json()).toMatchObject({ error: "invalid_request" });

		// A verification type without an offer handle is not accepted either.
		const forged = await post(`/api/sessions/${sessionA}/learning/questions/generate`, {
			concept: "Python 变量赋值与复制",
			concept_id: CONCEPT_A,
			request_id: "req_b1_forged",
			expected_revision: 2,
			allow_model_fallback: true,
			intent: "misconception_verification",
		});
		expect(forged.status).toBe(400);

		// A guessed handle does not match the stored offer.
		const swapped = await post(`/api/sessions/${sessionA}/learning/questions/generate`, {
			concept: "Python 变量赋值与复制",
			concept_id: CONCEPT_A,
			request_id: "req_b1_swapped",
			expected_revision: 2,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: "rto_000000000000000000000000",
		});
		expect(swapped.status).toBe(409);
		expect(await swapped.json()).toMatchObject({ error: "repair_target_changed" });

		// A different concept cannot borrow the confirmed target either.
		const otherConcept = await post(`/api/sessions/${sessionA}/learning/questions/generate`, {
			concept: "Python 对象模型",
			concept_id: CONCEPT_B,
			request_id: "req_b1_concept",
			expected_revision: 2,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: offerId,
		});
		expect(otherConcept.status).toBe(409);
	});

	it("A01–A05/A08: the answer cannot replace the frozen target", async () => {
		const answer = {
			attempt_id: "att_b1_1",
			question_id: questionId,
			question_version: questionVersion,
			expected_revision: 2,
			answer: "赋值只是让另一个名字指向同一个对象。",
		};
		for (const forged of [
			{ ...answer, misconception_id: miscB },
			{ ...answer, concept_id: CONCEPT_B },
			{ ...answer, course_id: courseB },
		]) {
			const response = await post(`/api/sessions/${sessionA}/learning/attempts`, forged);
			expect(response.status).toBe(400);
			expect(await response.json()).toMatchObject({ error: "invalid_request" });
		}
		const wrongVersion = await post(`/api/sessions/${sessionA}/learning/attempts`, {
			...answer,
			question_version: "v_other",
		});
		expect(wrongVersion.status).toBe(409);

		const accepted = await post(`/api/sessions/${sessionA}/learning/attempts`, answer);
		expect(accepted.status).toBe(200);

		// A08: the answer did not add a misconception link to the L1 ledger.
		const profile = await (await get("/api/learner/profile")).json() as {
			misconceptions: Array<{ misconception_id: string; evidence_ids: string[] }>;
		};
		const target = profile.misconceptions.find((item) => item.misconception_id === miscA)!;
		expect(target.evidence_ids).toHaveLength(1);
		const record = await readRecord(sessionA);
		expect((record.attempts as Array<Record<string, unknown>>)[0]?.question_id).toBe(questionId);
	});

	it("E02/V06: switching the confirmed target is detected, not silently applied", async () => {
		// A second session on the same concept confirms the *other* target.
		const secondSession = await startSession(courseB, "对象模型");
		await post(`/api/sessions/${secondSession}/learning`, {});
		const offerB = await prepareTarget(secondSession, CONCEPT_B, courseB, miscB, "e02");

		// The first session's offer is still tied to its own target.
		const stale = await post(`/api/sessions/${secondSession}/learning/questions/generate`, {
			concept: "Python 对象模型",
			concept_id: CONCEPT_B,
			request_id: "req_b1_second",
			expected_revision: 1,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: offerId,
		});
		expect(stale.status).toBe(409);
		expect(await stale.json()).toMatchObject({ error: "repair_target_changed" });

		const ok = await post(`/api/sessions/${secondSession}/learning/questions/generate`, {
			concept: "Python 对象模型",
			concept_id: CONCEPT_B,
			request_id: "req_b1_second",
			expected_revision: 1,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: offerB,
		});
		expect(ok.status).toBe(200);
		const record = await readRecord(secondSession);
		const frozen = (record.questions as Array<{ repair_target?: { misconception_id: string } }>)[0]?.repair_target;
		expect(frozen?.misconception_id).toBe(miscB);
		expect(frozen?.misconception_id).not.toBe(miscA);
	}, 120_000);

	it("E03/Q07: a teaching turn cannot reach another course's concept", async () => {
		const thirdSession = await startSession(courseA, "跨课程隔离");
		await post(`/api/sessions/${thirdSession}/learning`, {});
		// The session lives in course A; this concept belongs to course B, so the
		// action gate refuses before any teaching or offer exists.
		const refused = await post("/api/chat/stream", {
			prompt: "请讲一下 Python 对象模型。",
			sessionId: thirdSession,
			course_id: courseA,
			knowledge_mode: "model_knowledge",
			clientRequestId: "req_teach_cross_course",
			learning_action: {
				concept_id: CONCEPT_B,
				action: "learn",
				reason_code: "active_misconception",
				course_id: courseA,
				misconception_id: miscB,
			},
		});
		expect(refused.status).toBe(409);
		expect(await teachingOffer(thirdSession)).toBeNull();
	}, 120_000);

	it("E05/Q05: a target invalidated after the offer is refused before generation", async () => {
		const fourthSession = await startSession(courseA, "目标失效");
		await post(`/api/sessions/${fourthSession}/learning`, {});
		const offeredId = await prepareTarget(fourthSession, CONCEPT_A, courseA, miscA, "e05");

		// A legal invalidation outside this request: the record disappears from the
		// learner profile while the session keeps its confirmed offer.
		const profileFile = join(home, "data", "learner", "profile.json");
		const raw = JSON.parse(await readFile(profileFile, "utf-8")) as { misconceptions: Array<{ misconception_id: string }> };
		const kept = raw.misconceptions.filter((item) => item.misconception_id !== miscA);
		await writeFile(profileFile, `${JSON.stringify({ ...raw, misconceptions: kept }, null, 2)}\n`, "utf-8");

		const refused = await post(`/api/sessions/${fourthSession}/learning/questions/generate`, {
			concept: "Python 变量赋值与复制",
			concept_id: CONCEPT_A,
			request_id: "req_b1_gone",
			expected_revision: 1,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: offeredId,
		});
		expect(refused.status).toBe(409);
		expect(await refused.json()).toMatchObject({ error: "not_found" });
		const record = await readRecord(fourthSession);
		expect(record.questions).toEqual([]);

		// Restore the record so later assertions keep the original state.
		await writeFile(profileFile, `${JSON.stringify(raw, null, 2)}\n`, "utf-8");
	}, 120_000);

	it("Q06: a target invalidated while the model generates is not frozen", async () => {
		const session = await startSession(courseA, "生成期间失效");
		await post(`/api/sessions/${session}/learning`, {});
		const offeredId = await prepareTarget(session, CONCEPT_A, courseA, miscA, "q06");

		heldSignal = new Promise<void>((yes) => { signalHeld = yes; });
		holdNextCompletion = true;
		const pending = post(`/api/sessions/${session}/learning/questions/generate`, {
			concept: "Python 变量赋值与复制",
			concept_id: CONCEPT_A,
			request_id: "req_b1_race",
			expected_revision: 1,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: offeredId,
		});
		// The model call is now parked; the target is invalidated before it returns.
		await heldSignal;
		const profileFile = join(home, "data", "learner", "profile.json");
		const raw = JSON.parse(await readFile(profileFile, "utf-8")) as { misconceptions: Array<{ misconception_id: string }> };
		await writeFile(profileFile, `${JSON.stringify({
			...raw,
			misconceptions: raw.misconceptions.filter((item) => item.misconception_id !== miscA),
		}, null, 2)}\n`, "utf-8");
		releaseHeld!();

		const result = await pending;
		expect(result.status).toBe(409);
		expect(await result.json()).toMatchObject({ error: "not_found" });
		const record = await readRecord(session);
		expect(record.questions).toEqual([]);

		await writeFile(profileFile, `${JSON.stringify(raw, null, 2)}\n`, "utf-8");
		heldSignal = null;
		signalHeld = null;
		releaseHeld = null;
	}, 120_000);

	it("Q12/A06: a frozen target survives restart and later invalidation", async () => {
		// The E01 question keeps its snapshot even after the live record is gone.
		const profileFile = join(home, "data", "learner", "profile.json");
		const raw = JSON.parse(await readFile(profileFile, "utf-8")) as { misconceptions: Array<{ misconception_id: string }> };
		await writeFile(profileFile, `${JSON.stringify({
			...raw,
			misconceptions: raw.misconceptions.filter((item) => item.misconception_id !== miscA),
		}, null, 2)}\n`, "utf-8");

		await stopServer();
		await startServer();
		const state = await get(`/api/sessions/${sessionA}/learning`);
		expect(state.status).toBe(200);
		const body = await state.json() as {
			checkpoint: { step: string; question?: { question_id: string } };
			questions?: Array<{ question_id: string; verification?: { description: string } }>;
		};
		expect(body.checkpoint.question?.question_id).toBe(questionId);
		expect(body.questions?.[0]?.verification).toEqual({ description: D_A });
		const record = await readRecord(sessionA);
		const frozen = (record.questions as Array<{ repair_target?: { misconception_id: string; description: string } }>)[0]?.repair_target;
		expect(frozen).toMatchObject({ misconception_id: miscA, description: D_A });

		await writeFile(profileFile, `${JSON.stringify(raw, null, 2)}\n`, "utf-8");
	}, 120_000);

	it("Q08/A07: an ordinary question carries no target and answers normally", async () => {
		const fifthSession = await startSession(courseA, "普通练习");
		await post(`/api/sessions/${fifthSession}/learning`, {});
		const generated = await post(`/api/sessions/${fifthSession}/learning/questions/generate`, {
			concept: "Python 变量赋值与复制",
			concept_id: CONCEPT_A,
			request_id: "req_b1_plain",
			expected_revision: 1,
			allow_model_fallback: true,
		});
		expect(generated.status).toBe(200);
		const body = await generated.json() as {
			question: { question_id: string; question_version: string; verification?: unknown };
		};
		expect(body.question.verification).toBeUndefined();
		const record = await readRecord(fifthSession);
		expect((record.questions as Array<{ repair_target?: unknown }>)[0]?.repair_target).toBeUndefined();

		const answered = await post(`/api/sessions/${fifthSession}/learning/attempts`, {
			attempt_id: "att_plain",
			question_id: body.question.question_id,
			question_version: body.question.question_version,
			expected_revision: 2,
			answer: "普通作答。",
		});
		expect(answered.status).toBe(200);
	}, 120_000);
});

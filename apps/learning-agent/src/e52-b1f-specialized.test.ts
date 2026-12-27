import { spawn, execFile, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DIAGNOSTIC_PLAN_PROPOSAL } from "./learning/diagnostic-fixture.js";

vi.setConfig({ testTimeout: 240_000, hookTimeout: 240_000 });

/**
 * E5.2-B1-Final — specialized assertions for F02/F03/F04 (V/C/Q/E).
 *
 * Unlike `e52-b1f-repro.test.ts` (observation-only before/after reproduction),
 * every case here asserts the contract through the real HTTP surface, a real
 * session record and a deterministic Mock Provider. Provider request bodies are
 * captured at the actual generation boundary, so Q02–Q04/Q08 do not merely
 * check that a function received an object.
 */

const execFileAsync = promisify(execFile);

let home: string;
let port: number;
let child: ChildProcess;
let provider: Server;
let courseA: string;
let courseB: string;
let m1: string;
let m2: string;
let histId: string;

const CONCEPT_A = "concept_a";
const CONCEPT_H = "concept_hist";
const D1 = "把浅拷贝当成深拷贝";
const D2 = "认为赋值会复制对象";
const D_HIST = "历史遗留：把引用相等当成值相等";
const D_FAKE = "客户端伪造的误区描述：所有变量都是指针";
const LABEL = "Python 变量赋值与复制";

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

const providerBodies: string[] = [];
let holdGeneration = false;
let chatFailure = false;
let modelExtraId: string | undefined;
let modelMentionId: string | undefined;
let releaseHeld: (() => void) | null = null;
let heldSignal: Promise<void> | null = null;
let signalHeld: (() => void) | null = null;

const request = (path: string, options?: RequestInit) =>
	fetch(`http://127.0.0.1:${port}${path}`, { ...options, signal: AbortSignal.timeout(90_000) });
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

function log(label: string, value: unknown): void {
	process.stdout.write(`\n[${label}] ${JSON.stringify(value)}\n`);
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
	const deadline = Date.now() + 90_000;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error("specialized server exited before readiness");
		try {
			if ((await request("/health")).ok) return;
		} catch { /* lazy bootstrap */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("specialized server readiness timeout");
}

async function stopServer(): Promise<void> {
	if (!child || child.exitCode !== null) return;
	const exited = new Promise<void>((yes) => child.once("exit", () => yes()));
	child.kill();
	await exited;
}

/** Two legal misconceptions under ONE concept/course, plus a history-only row. */
async function seedLearnerStore(): Promise<{ m1: string; m2: string; hist: string }> {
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
		state(${JSON.stringify(CONCEPT_A)}, courseA, ${JSON.stringify(LABEL)}),
		state(${JSON.stringify(CONCEPT_H)}, courseA, "Python 历史知识点"),
		state("concept_b", courseB, "Python 对象模型"),
	];
	profile.misconceptions = [];
});
const candidate = (conceptId, description) => createLearningEvent(
	"default", "concept_explained",
	{ concept_ids: [conceptId], session_id: "s_" + conceptId },
	{ concept: conceptId },
	{ misconception_candidates: [description] },
);
await recordEventAndUpdateProfile(dir, candidate(${JSON.stringify(CONCEPT_A)}, ${JSON.stringify(D1)}));
await recordEventAndUpdateProfile(dir, candidate(${JSON.stringify(CONCEPT_A)}, ${JSON.stringify(D2)}));
await recordEventAndUpdateProfile(dir, candidate(${JSON.stringify(CONCEPT_H)}, ${JSON.stringify(D_HIST)}));
// Pre-B1 on-disk shape: no server creation marker, only the first reference.
await mutateProfile(dir, (profile) => {
	for (const item of profile.misconceptions) {
		if (item.description === ${JSON.stringify(D_HIST)}) delete item.origin_event_id;
	}
});
const profile = await loadProfile(dir);
const id = (description) => profile.misconceptions.find((item) => item.description === description).misconception_id;
process.stdout.write(JSON.stringify({
	m1: id(${JSON.stringify(D1)}), m2: id(${JSON.stringify(D2)}), hist: id(${JSON.stringify(D_HIST)}),
}));
`;
	const { stdout } = await execFileAsync(process.execPath, [
		"--import", "tsx", "--input-type=module", "-e", script,
	], {
		cwd: process.cwd(),
		timeout: 120_000,
		env: { ...process.env, SEED_DIR: join(home, "data", "learner"), SEED_COURSE_A: courseA, SEED_COURSE_B: courseB },
	});
	return JSON.parse(stdout) as { m1: string; m2: string; hist: string };
}

let sessionCounter = 0;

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
	const sessionId = ((await started.json()) as { session: { session_id: string } }).session.session_id;
	const init = await post(`/api/sessions/${sessionId}/learning`, {});
	expect(init.status).toBe(200);
	return sessionId;
}

function recordPath(sessionId: string): string {
	return join(home, "data", "learning", `${sessionId}.json`);
}

async function readRecord(sessionId: string): Promise<Record<string, any>> {
	return JSON.parse(await readFile(recordPath(sessionId), "utf-8")) as Record<string, any>;
}

interface Offer {
	offer_id: string;
	misconception_id: string;
	concept_id: string;
	course_id: string;
	description: string;
	teaching_completed_at?: string;
}

async function getOffer(sessionId: string): Promise<Offer | null> {
	const response = await get(`/api/sessions/${sessionId}/learning/repair-target`);
	expect(response.status).toBe(200);
	return ((await response.json()) as { offer: Offer | null }).offer;
}

async function acceptOffer(sessionId: string, id: string, extra: Record<string, unknown> = {}): Promise<{ status: number; body: Record<string, any> }> {
	const response = await post(`/api/sessions/${sessionId}/learning/repair-target`, {
		teaching_offer_id: id,
		...extra,
	});
	return { status: response.status, body: await response.json() as Record<string, any> };
}

async function teach(sessionId: string, conceptId: string, courseId: string, misconceptionId: string | undefined, tag: string): Promise<{ status: number; done: boolean }> {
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
			...(misconceptionId ? { misconception_id: misconceptionId } : {}),
		},
	});
	const text = await response.text();
	return { status: response.status, done: text.includes('"type":"done"') };
}

async function generate(sessionId: string, conceptId: string, requestId: string, revision: number, offerId?: string, extra: Record<string, unknown> = {}): Promise<{ status: number; body: Record<string, any> }> {
	const response = await post(`/api/sessions/${sessionId}/learning/questions/generate`, {
		concept: LABEL,
		concept_id: conceptId,
		request_id: requestId,
		expected_revision: revision,
		allow_model_fallback: true,
		...(offerId ? { intent: "misconception_verification", repair_offer_id: offerId } : {}),
		...extra,
	});
	return { status: response.status, body: await response.json() as Record<string, any> };
}

/** Bodies of real generation prompts (not teaching turns). */
function generationBodiesSince(start: number): string[] {
	return providerBodies.slice(start).filter((body) => body.includes("出题助手"));
}

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "inno-b1f-special-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			providerBodies.push(body);
			const generation = body.includes("出题助手");
			if (!generation && chatFailure) {
				res.writeHead(500, { "Content-Type": "text/plain" });
				res.end("fixture chat failure");
				return;
			}
			const answer = {
				...ANSWER,
				...(modelExtraId ? { misconception_id: modelExtraId } : {}),
				...(modelMentionId ? { reference_answer: `${ANSWER.reference_answer} 模型误称误区为 ${modelMentionId}。` } : {}),
				// E5.2-B2-B1: a formal verification generation must return a plan
				// proposal; ordinary generations must not (the server refuses one).
				...(body.includes("本次针对性验证") ? { diagnostic_plan_proposal: DIAGNOSTIC_PLAN_PROPOSAL } : {}),
			};
			const payload = generation ? JSON.stringify(answer) : "针对这条误区做一次针对性讲解：请对比引用与值的区别。";
			const write = () => {
				res.writeHead(200, { "Content-Type": "text/event-stream" });
				res.write(`data: ${sseChunk(payload.slice(0, 120), null)}\n\n`);
				res.write(`data: ${sseChunk(payload.slice(120), null)}\n\n`);
				res.write(`data: ${sseChunk("", "stop")}\n\n`);
				res.end("data: [DONE]\n\n");
			};
			if (generation && holdGeneration) {
				holdGeneration = false;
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
	const createdA = await post("/api/courses", { title: "Python 基础" });
	expect(createdA.status).toBe(201);
	courseA = ((await createdA.json()) as { course_id: string }).course_id;
	const createdB = await post("/api/courses", { title: "Python 进阶" });
	expect(createdB.status).toBe(201);
	courseB = ((await createdB.json()) as { course_id: string }).course_id;

	await stopServer();
	const seeded = await seedLearnerStore();
	m1 = seeded.m1;
	m2 = seeded.m2;
	histId = seeded.hist;
	await startServer();
}, 300_000);

afterAll(async () => {
	await stopServer();
	if (provider) {
		provider.closeAllConnections();
		await new Promise<void>((yes) => provider.close(() => yes()));
	}
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("inno-b1f-special-")) {
		await rm(home, { recursive: true, force: true });
	}
}, 30_000);

describe("E5.2-B1-Final V: authoritative teaching invitation", () => {
	it("V01/V10/V11: only a completed targeted teaching turn creates a persisted invitation", async () => {
		const plain = await startSession(courseA, "普通教学");
		const ordinary = await teach(plain, CONCEPT_A, courseA, undefined, "v10");
		expect(ordinary.done).toBe(true);
		expect(await getOffer(plain)).toBeNull();

		const session = await startSession(courseA, "M1教学");
		const teaching = await teach(session, CONCEPT_A, courseA, m1, "v01");
		expect(teaching.done).toBe(true);
		const offer = await getOffer(session);
		expect(offer).not.toBeNull();
		expect(offer!.misconception_id).toBe(m1);
		expect(offer!.description).toBe(D1);
		expect(typeof offer!.teaching_completed_at).toBe("string");
		const record = await readRecord(session);
		expect(record.teaching_offer.offer_id).toBe(offer!.offer_id);
		expect(record.teaching_offer.teaching_session_id).toBe(record.checkpoint.session_id);
		expect(record.pending_teaching_target).toBeUndefined();

		// V11: a restart re-reads the persisted fact; a hand-made URL value is
		// still refused because no client state can create an invitation.
		await stopServer();
		await startServer();
		expect((await getOffer(session))?.offer_id).toBe(offer!.offer_id);
		const forged = await acceptOffer(session, "rto_000000000000000000000000");
		expect(forged.status).toBe(409);
		log("HTTP", { case: "V01/V10/V11", ordinary_offer: null, offer_id: offer!.offer_id, restart_offer_same: true, forged_status: forged.status });
	});

	it("V02/V03/V07: no teaching, failed teaching and unknown handles never invite", async () => {
		const cold = await startSession(courseA, "未教学");
		expect(await getOffer(cold)).toBeNull();
		const missing = await acceptOffer(cold, "rto_000000000000000000000000");
		expect(missing.status).toBe(409);
		expect(missing.body.error).toBe("teaching_offer_missing");

		const failed = await startSession(courseA, "失败教学");
		chatFailure = true;
		try {
			const result = await teach(failed, CONCEPT_A, courseA, m1, "v03");
			expect(result.done).toBe(false);
		} finally {
			chatFailure = false;
		}
		expect(await getOffer(failed)).toBeNull();
		const failedRecord = await readRecord(failed);
		expect(failedRecord.pending_teaching_target).toBeUndefined();
		expect(failedRecord.teaching_offer).toBeUndefined();

		const session = await startSession(courseA, "存在邀请");
		await teach(session, CONCEPT_A, courseA, m1, "v07");
		const unknown = await acceptOffer(session, "rto_111111111111111111111111");
		expect(unknown.status).toBe(409);
		expect(unknown.body.error).toBe("teaching_offer_mismatch");
		log("HTTP", { case: "V02/V03/V07", missing: missing.body.error, failed_offer: null, unknown: unknown.body.error });
	});

	it("V04/V05/V06/V08/V09: same-concept M1/M2 cannot be swapped, and each lesson gets its own invitation", async () => {
		const session = await startSession(courseA, "M1M2隔离");
		await teach(session, CONCEPT_A, courseA, m1, "v09-m1");
		const offer1 = await getOffer(session);
		expect(offer1!.misconception_id).toBe(m1);

		const swappedId = await acceptOffer(session, offer1!.offer_id, { misconception_id: m2 });
		expect(swappedId.status).toBe(409);
		expect(swappedId.body.error).toBe("teaching_offer_target_mismatch");
		const swappedConcept = await acceptOffer(session, offer1!.offer_id, { concept_id: "concept_b" });
		expect(swappedConcept.status).toBe(409);
		expect(swappedConcept.body.error).toBe("teaching_offer_target_mismatch");
		const swappedCourse = await acceptOffer(session, offer1!.offer_id, { course_id: courseB });
		expect(swappedCourse.status).toBe(409);
		expect(swappedCourse.body.error).toBe("teaching_offer_target_mismatch");

		const other = await startSession(courseA, "别的会话");
		await teach(other, CONCEPT_A, courseA, m2, "v08-other");
		const foreignOffer = await getOffer(other);
		const foreign = await acceptOffer(session, foreignOffer!.offer_id);
		expect(foreign.status).toBe(409);
		expect(foreign.body.error).toBe("teaching_offer_mismatch");

		// A legal new lesson for M2 replaces the current invitation, but never
		// rewrites M1's history.
		await teach(session, CONCEPT_A, courseA, m2, "v09-m2");
		const offer2 = await getOffer(session);
		expect(offer2!.offer_id).not.toBe(offer1!.offer_id);
		expect(offer2!.misconception_id).toBe(m2);
		expect(offer2!.description).toBe(D2);
		const stale = await acceptOffer(session, offer1!.offer_id);
		expect(stale.status).toBe(409);
		expect(stale.body.error).toBe("teaching_offer_mismatch");
		const accepted2 = await acceptOffer(session, offer2!.offer_id);
		expect(accepted2.status).toBe(200);
		expect(accepted2.body.offer.misconception_id).toBe(m2);
		log("HTTP", {
			case: "V04/V05/V06/V08/V09",
			offer1: offer1!.offer_id, offer2: offer2!.offer_id,
			swapped: swappedId.body.error, concept: swappedConcept.body.error,
			course: swappedCourse.body.error, foreign: foreign.body.error, stale: stale.body.error,
		});
	});
});

describe("E5.2-B1-Final Q/E: generator target and the full chain", () => {
	it("Q01/Q02/Q03/Q04/Q08: real Provider input carries exactly the server target", async () => {
		const capture = async (miscId: string, tag: string): Promise<{ body: string; frozen: Record<string, any>; question: Record<string, any> }> => {
			const session = await startSession(courseA, `验证-${tag}`);
			await teach(session, CONCEPT_A, courseA, miscId, `q-${tag}`);
			const offer = await getOffer(session);
			const accepted = await acceptOffer(session, offer!.offer_id);
			expect(accepted.status).toBe(200);
			const start = providerBodies.length;
			const result = await generate(session, CONCEPT_A, `req_q_${tag}`, 1, offer!.offer_id);
			expect(result.status).toBe(200);
			const bodies = generationBodiesSince(start);
			expect(bodies).toHaveLength(1);
			const record = await readRecord(session);
			return { body: bodies[0]!, frozen: record.questions[0].repair_target, question: record.questions[0] };
		};

		const ordinarySession = await startSession(courseA, "普通出题");
		const plainStart = providerBodies.length;
		const plain = await generate(ordinarySession, CONCEPT_A, "req_q_plain", 1);
		expect(plain.status).toBe(200);
		const plainBody = generationBodiesSince(plainStart).join("\n");
		const m1Capture = await capture(m1, "m1");
		const m2Capture = await capture(m2, "m2");

		expect(plainBody).not.toContain("本次针对性验证");
		expect(plainBody).not.toContain(D1);
		expect(plainBody).not.toContain(D2);
		expect(m1Capture.body).toContain("本次针对性验证");
		expect(m1Capture.body).toContain(D1);
		expect(m1Capture.body).not.toContain(D2);
		expect(m2Capture.body).toContain(D2);
		expect(m2Capture.body).not.toContain(D1);
		expect(m1Capture.body).not.toBe(m2Capture.body);
		expect(m1Capture.frozen.misconception_id).toBe(m1);
		expect(m1Capture.frozen.description).toBe(D1);
		expect(m2Capture.frozen.misconception_id).toBe(m2);
		expect(m2Capture.frozen.description).toBe(D2);
		expect(m1Capture.frozen.description).toBe(
			(m1Capture.question.repair_target as { description: string }).description,
		);
		log("PROVIDER-INPUT", {
			case: "Q01-Q04/Q08",
			ordinary_has_verification: plainBody.includes("本次针对性验证"),
			ordinary_has_m1: plainBody.includes(D1),
			ordinary_has_m2: plainBody.includes(D2),
			m1_has_m1: m1Capture.body.includes(D1), m1_has_m2: m1Capture.body.includes(D2),
			m2_has_m1: m2Capture.body.includes(D1), m2_has_m2: m2Capture.body.includes(D2),
			m1_differs_from_m2: m1Capture.body !== m2Capture.body,
			m1_frozen: m1Capture.frozen.misconception_id, m2_frozen: m2Capture.frozen.misconception_id,
			prompt_excerpt_m1: m1Capture.body.slice(m1Capture.body.indexOf("## 本次针对性验证"), m1Capture.body.indexOf("## 本次针对性验证") + 260),
		});
	}, 180_000);

	it("Q05/Q06: a forged client description and a model-supplied id cannot enter or replace the target", async () => {
		const session = await startSession(courseA, "伪造与模型输出");
		await teach(session, CONCEPT_A, courseA, m1, "q05");
		const offer = await getOffer(session);
		await acceptOffer(session, offer!.offer_id);

		// Unknown fields are refused by the strict request parser.
		const smuggled = await generate(session, CONCEPT_A, "req_q_smuggle", 1, offer!.offer_id, {
			misconception_description: D_FAKE,
		});
		expect(smuggled.status).toBe(400);

		// Q07: a model that injects its own misconception id as a top-level
		// field is rejected by the generator contract; no question is committed.
		modelExtraId = m2;
		try {
			const injected = await post(`/api/sessions/${session}/learning/questions/generate`, {
				concept: LABEL,
				concept_id: CONCEPT_A,
				request_id: "req_q_injected",
				expected_revision: 1,
				allow_model_fallback: true,
				intent: "misconception_verification",
				repair_offer_id: offer!.offer_id,
			});
			expect(injected.status).toBe(422);
		} finally {
			modelExtraId = undefined;
		}
		expect((await readRecord(session)).questions).toHaveLength(0);

		// Q05/Q06: a free-text concept carrying a forged description is replaced
		// by the server's trusted label; a model that merely *mentions* M2 in its
		// answer still produces a question, but the frozen target stays M1.
		modelMentionId = m2;
		const start = providerBodies.length;
		try {
			const result = await post(`/api/sessions/${session}/learning/questions/generate`, {
				concept: D_FAKE,
				concept_id: CONCEPT_A,
				request_id: "req_q_forged_label",
				expected_revision: 1,
				allow_model_fallback: true,
				intent: "misconception_verification",
				repair_offer_id: offer!.offer_id,
			});
			expect(result.status).toBe(200);
		} finally {
			modelMentionId = undefined;
		}
		const body = generationBodiesSince(start).join("\n");
		expect(body).not.toContain(D_FAKE);
		expect(body).toContain(D1);
		const record = await readRecord(session);
		expect(record.questions).toHaveLength(1);
		expect(record.questions[0].repair_target.misconception_id).toBe(m1);
		expect(record.questions[0].repair_target.description).toBe(D1);
		log("PROVIDER-INPUT", {
			case: "Q05/Q06/Q07", smuggled_status: smuggled.status, injected_status: 422,
			fake_not_in_prompt: !body.includes(D_FAKE),
			model_output_mentioned_m2: true, generated_status: 200, frozen_target: m1,
		});
	}, 120_000);

	it("E01/V13/V14/C08/C09: teaching → offer → frozen question → answer, with replay compatibility", async () => {
		const session = await startSession(courseA, "完整链路");
		const teaching = await teach(session, CONCEPT_A, courseA, m1, "e01");
		expect(teaching.done).toBe(true);
		const offer = await getOffer(session);
		expect(offer!.misconception_id).toBe(m1);
		const accepted = await acceptOffer(session, offer!.offer_id);
		expect(accepted.status).toBe(200);

		const start = providerBodies.length;
		const generated = await generate(session, CONCEPT_A, "req_e01", 1, offer!.offer_id);
		expect(generated.status).toBe(200);
		expect(generated.body.created).toBe(true);
		expect(generated.body.question.verification.description).toBe(D1);
		const body = generationBodiesSince(start).join("\n");
		expect(body).toContain(D1);
		const question = generated.body.question;

		const replay = await generate(session, CONCEPT_A, "req_e01", 1, offer!.offer_id);
		expect(replay.status).toBe(200);
		expect(replay.body.created).toBe(false);
		expect(replay.body.question.question_id).toBe(question.question_id);
		const conflicting = await generate(session, CONCEPT_A, "req_e01", 1, offer!.offer_id, {
			concept: `${LABEL}（另一个主题）`,
		});
		expect(conflicting.status).toBe(409);
		expect(conflicting.body.error).toBe("request_conflict");

		const record = await readRecord(session);
		expect(record.questions).toHaveLength(1);
		expect(record.questions[0].repair_target.misconception_id).toBe(m1);
		expect(record.questions[0].repair_target.description).toBe(D1);
		const answered = await post(`/api/sessions/${session}/learning/attempts`, {
			attempt_id: "att_e01",
			question_id: question.question_id,
			question_version: question.question_version,
			expected_revision: 2,
			answer: "赋值只绑定名字，复制会创建新对象。",
		});
		expect(answered.status).toBe(200);
		const after = await readRecord(session);
		expect(after.attempts[0].question_id).toBe(question.question_id);

		// No B3 misconception-repair evidence was produced by answering.
		const profile = await (await get("/api/learner/profile")).json() as {
			misconceptions: Array<{ misconception_id: string; evidence_ids: string[] }>;
		};
		const target = profile.misconceptions.find((item) => item.misconception_id === m1)!;
		expect(target.evidence_ids).toHaveLength(1);

		const ordinarySession = await startSession(courseA, "普通兼容");
		const plain = await generate(ordinarySession, CONCEPT_A, "req_e01_plain", 1);
		expect(plain.status).toBe(200);
		expect(plain.body.question.verification).toBeUndefined();
		const plainRecord = await readRecord(ordinarySession);
		expect(plainRecord.questions[0].repair_target).toBeUndefined();
		const plainAnswer = await post(`/api/sessions/${ordinarySession}/learning/attempts`, {
			attempt_id: "att_e01_plain",
			question_id: plain.body.question.question_id,
			question_version: plain.body.question.question_version,
			expected_revision: 2,
			answer: "普通作答。",
		});
		expect(plainAnswer.status).toBe(200);

		log("HTTP", {
			case: "E01/V13/V14/C08/C09", offer_id: offer!.offer_id,
			question_id: question.question_id, frozen: m1,
			replay_created: replay.body.created, conflict: conflicting.body.error,
			answer_status: answered.status, b3_evidence_refs: target.evidence_ids.length,
			ordinary_answer_status: plainAnswer.status,
		});
	}, 180_000);

	it("E03: a history-only misconception stays readable but can never produce a formal invitation", async () => {
		const profile = await (await get("/api/learner/profile")).json() as {
			misconceptions: Array<{ misconception_id: string; description: string; origin_event_id?: string | null }>;
		};
		const row = profile.misconceptions.find((item) => item.misconception_id === histId)!;
		expect(row.description).toBe(D_HIST);
		expect(row.origin_event_id ?? null).toBeNull();

		const session = await startSession(courseA, "历史来源降级");
		const teaching = await teach(session, CONCEPT_H, courseA, histId, "e03");
		// Ordinary learning is still allowed (the action degrades to a normal
		// teaching turn), but no formal teaching invitation is created.
		expect(teaching.status).toBe(200);
		expect(await getOffer(session)).toBeNull();
		const refused = await acceptOffer(session, "rto_000000000000000000000000");
		expect(refused.status).toBe(409);
		expect(refused.body.error).toBe("teaching_offer_missing");
		log("HTTP", { case: "E03", history_readable: true, teaching_status: teaching.status, offer: null, error: refused.body.error });
	});
});

describe("E5.2-B1-Final C: generation → commit consistency", () => {
	it("C04/C12: an offer switched while the model generates prevents the stale commit", async () => {
		const session = await startSession(courseA, "并发切换");
		await teach(session, CONCEPT_A, courseA, m1, "c04-m1");
		const offer1 = await getOffer(session);
		await acceptOffer(session, offer1!.offer_id);

		heldSignal = new Promise<void>((yes) => { signalHeld = yes; });
		holdGeneration = true;
		const pending = generate(session, CONCEPT_A, "req_c04", 1, offer1!.offer_id);
		await heldSignal;
		const secondTeaching = await teach(session, CONCEPT_A, courseA, m2, "c04-m2");
		expect(secondTeaching.done).toBe(true);
		const offer2 = await getOffer(session);
		const accepted2 = await acceptOffer(session, offer2!.offer_id);
		expect(accepted2.status).toBe(200);
		const before = await readRecord(session);
		releaseHeld!();
		const result = await pending;
		const after = await readRecord(session);
		expect(result.status).toBe(409);
		expect(after.questions).toHaveLength(0);
		expect(after.pending_repair_target.offer_id).toBe(offer2!.offer_id);
		expect(after.teaching_offer.offer_id).toBe(offer2!.offer_id);
		log("CONCURRENCY", {
			case: "C04/C12", initial_offer: offer1!.offer_id, current_offer: offer2!.offer_id,
			changed: offer1!.offer_id !== offer2!.offer_id,
			revision_before: before.checkpoint.revision, revision_after: after.checkpoint.revision,
			response_status: result.status, error: result.body.error,
			questions: after.questions.length, frozen: null,
		});
		heldSignal = null; signalHeld = null; releaseHeld = null;
	}, 120_000);

	it("C05: a course archived while the model generates prevents the commit", async () => {
		const session = await startSession(courseA, "并发归档");
		await teach(session, CONCEPT_A, courseA, m1, "c05");
		const offer = await getOffer(session);
		await acceptOffer(session, offer!.offer_id);

		heldSignal = new Promise<void>((yes) => { signalHeld = yes; });
		holdGeneration = true;
		const pending = generate(session, CONCEPT_A, "req_c05", 1, offer!.offer_id);
		await heldSignal;
		const archived = await post(`/api/courses/${courseA}/archive`);
		expect(archived.status).toBe(200);
		releaseHeld!();
		const result = await pending;
		const after = await readRecord(session);
		expect(result.status).toBe(409);
		expect(after.questions).toHaveLength(0);
		await post(`/api/courses/${courseA}/restore`);
		log("CONCURRENCY", {
			case: "C05", archive_status: archived.status, response_status: result.status,
			error: result.body.error, questions: after.questions.length, frozen: null,
		});
		heldSignal = null; signalHeld = null; releaseHeld = null;
	}, 120_000);
});

import { spawn, execFile, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DIAGNOSTIC_PLAN_PROPOSAL } from "./learning/diagnostic-fixture.js";

vi.setConfig({ testTimeout: 300_000, hookTimeout: 300_000 });

/**
 * E5.2-B3-P2-R1 — the review of a closed misconception, over real HTTP.
 *
 * The defect this suite pins: a legal review offer was created by the server,
 * passed the generation gate, and then failed the final commit with 409 because
 * the record write required a teaching invitation that a review can never have.
 * Every case below runs the production routes, the production record store and a
 * deterministic local provider; nothing is stubbed at the commit boundary.
 *
 * The cases follow the acceptance list G01–G16 of the task.
 */

const execFileAsync = promisify(execFile);

const CONCEPT_RESOLVED = "concept_resolved";
const CONCEPT_STALE = "concept_stale";
const CONCEPT_ACTIVE = "concept_active";
const CONCEPT_REPAIRING = "concept_repairing";
const CONCEPT_CROSS = "concept_cross";
const CONCEPT_REPAIR = "concept_repair";

const L_RESOLVED = "Python 变量赋值与复制";
const L_STALE = "Python 复制语义";
const L_ACTIVE = "Python 浅拷贝与深拷贝";
const L_REPAIRING = "Python 可变与不可变";
const L_CROSS = "Python 字符串不可变";
const L_REPAIR = "Python 列表切片";

const D_RESOLVED = "把赋值当作创建独立副本";
const D_STALE = "认为复制与赋值完全等价";
const D_ACTIVE = "认为浅拷贝会递归复制嵌套对象";
const D_REPAIRING = "认为不可变对象也可以原地修改";
const D_CROSS = "认为字符串拼接会修改原字符串";
const D_REPAIR = "认为列表切片返回的是同一个列表";

const QUESTION_REPLY = {
	prompt: "请解释 Python 中赋值与复制的区别。",
	kind: "application",
	reference_answer: "赋值绑定名字到同一对象，复制创建新对象。",
	rubric: [{ criterion_id: "c1", description: "指出赋值不复制对象", weight: 1 }],
	hints: ["想想两个名字指向什么"],
};

const CORRECT_ANSWER = "赋值只是让另一个名字指向同一个对象。复制会创建新的对象。";
const NEGATIVE_ANSWER = "赋值会复制出一份新对象，所以修改其中一个不会影响另一个。";

let home: string;
let port: number;
let child: ChildProcess;
let provider: Server;
let courseA: string;
let courseB: string;

const misc: Record<string, string> = {};
const sessions: Record<string, string> = {};

let sessionCounter = 0;
/** Provider barrier: the next verification completion waits for `releaseHeld`. */
let holdNextVerification = false;
let releaseHeld: (() => void) | null = null;
let heldSignal: Promise<void> | null = null;
let signalHeld: (() => void) | null = null;
let scoringMode: "correct" | "negative" = "correct";

let reviewQuestionId = "";
let reviewQuestionVersion = "";
let reviewOfferId = "";

const request = (path: string, options?: RequestInit) =>
	fetch(`http://127.0.0.1:${port}${path}`, { ...options, signal: AbortSignal.timeout(60_000) });
const post = (path: string, body?: unknown) =>
	request(path, {
		method: "POST",
		...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
	});
const patch = (path: string, body: unknown) =>
	request(path, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const get = (path: string) => request(path);

function sseChunk(content: string, finish: string | null): string {
	return JSON.stringify({
		id: "fixture", object: "chat.completion.chunk", created: 0, model: "dummy",
		choices: [{ index: 0, delta: content ? { role: "assistant", content } : {}, finish_reason: finish }],
	});
}

function observations(): Array<Record<string, unknown>> {
	if (scoringMode === "negative") {
		return [
			{ indicator_id: "c_assign", judgment: "not_observed", form: "not_observed" },
			{ indicator_id: "c_copy", judgment: "not_observed", form: "not_observed" },
			{ indicator_id: "c_alias", judgment: "not_observed", form: "not_observed" },
			{ indicator_id: "m_independent", judgment: "supported", form: "verbatim_quote", quote: "修改其中一个不会影响另一个" },
		];
	}
	return [
		{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
		{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制会创建新的对象" },
		{ indicator_id: "c_alias", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed" },
	];
}

function assessmentPayload(hasPlan: boolean): Record<string, unknown> {
	const bad = scoringMode === "negative";
	return {
		result: bad ? "incorrect" : "correct",
		feedback: bad ? "回答体现了目标误区。" : "回答正确。",
		criteria: [{ criterion_id: "c1", judgment: bad ? "not_met" : "met", explanation: "说明" }],
		...(hasPlan ? { diagnostic_observations: { judgments: observations() } } : {}),
	};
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
		if (child.exitCode !== null) throw new Error("B3-P2-R1 server exited before readiness");
		try {
			if ((await request("/health")).ok) return;
		} catch { /* lazy bootstrap */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("B3-P2-R1 server readiness timeout");
}

async function stopServer(): Promise<void> {
	if (!child || child.exitCode !== null) return;
	const exited = new Promise<void>((yes) => child.once("exit", () => yes()));
	child.kill();
	await exited;
}

async function writeConfig(diagnosisState?: "reactivate"): Promise<void> {
	await mkdir(join(home, "config"), { recursive: true });
	const providerPort = (provider.address() as { port: number }).port;
	await writeFile(join(home, "config", "config.json"), JSON.stringify({
		providers: { fixture: { baseUrl: `http://127.0.0.1:${providerPort}`, apiKey: "fixture", models: [{ id: "dummy" }] } },
		memory: {
			l1Enabled: true, l2Enabled: false, l3Enabled: false,
			...(diagnosisState ? { diagnosisState } : {}),
		},
	}));
}

/** Seed six trusted records through the production L1 write path. */
async function seedLearnerStore(): Promise<void> {
	const store = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/profile-store.ts")).href;
	const types = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/types.ts")).href;
	const spec = [
		{ concept: CONCEPT_RESOLVED, label: L_RESOLVED, description: D_RESOLVED, status: "resolved", course: courseA },
		{ concept: CONCEPT_STALE, label: L_STALE, description: D_STALE, status: "stale", course: courseA },
		{ concept: CONCEPT_ACTIVE, label: L_ACTIVE, description: D_ACTIVE, status: "active", course: courseA },
		{ concept: CONCEPT_REPAIRING, label: L_REPAIRING, description: D_REPAIRING, status: "repairing", course: courseA },
		{ concept: CONCEPT_CROSS, label: L_CROSS, description: D_CROSS, status: "active", course: courseB },
		{ concept: CONCEPT_REPAIR, label: L_REPAIR, description: D_REPAIR, status: "active", course: courseA },
	];
	const script = `
import { mutateProfile, recordEventAndUpdateProfile, loadProfile } from ${JSON.stringify(store)};
import { createLearningEvent } from ${JSON.stringify(types)};
const dir = process.env.SEED_DIR;
const spec = JSON.parse(process.env.SEED_SPEC);
const state = (item) => ({
	concept_id: item.concept, concept_name: item.label, domain: "python", course_id: item.course,
	mastery: 0.4, confidence: 0.5, stability: 0.2, evidence_ids: [],
	diagnosis: "", next_actions: [], origin: "derived", state_label: "misconception",
});
await mutateProfile(dir, (profile) => {
	profile.knowledge_states = spec.map(state);
	profile.misconceptions = [];
});
for (const item of spec) {
	await recordEventAndUpdateProfile(dir, createLearningEvent(
		"default", "concept_explained",
		{ concept_ids: [item.concept], session_id: "s_" + item.concept },
		{ concept: item.concept },
		{ misconception_candidates: [item.description] },
	));
}
await mutateProfile(dir, (profile) => {
	for (const item of spec) {
		const record = profile.misconceptions.find((entry) => entry.concept_id === item.concept && entry.description === item.description);
		if (record) record.status = item.status;
	}
});
const profile = await loadProfile(dir);
process.stdout.write(JSON.stringify(profile.misconceptions.map((item) => ({ concept: item.concept_id, id: item.misconception_id, status: item.status }))));
`;
	const { stdout } = await execFileAsync(process.execPath, [
		"--import", "tsx", "--input-type=module", "-e", script,
	], {
		cwd: process.cwd(),
		timeout: 120_000,
		env: { ...process.env, SEED_DIR: join(home, "data", "learner"), SEED_SPEC: JSON.stringify(spec) },
	});
	const seeded = JSON.parse(stdout) as Array<{ concept: string; id: string; status: string }>;
	for (const item of seeded) misc[item.concept] = item.id;
}

async function createCourse(title: string): Promise<string> {
	const response = await post("/api/courses", { title });
	expect(response.status).toBe(201);
	return ((await response.json()) as { course_id: string }).course_id;
}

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
	sessions[label] = sessionId;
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

async function readProfile(): Promise<Record<string, any>> {
	return JSON.parse(await readFile(join(home, "data", "learner", "profile.json"), "utf-8")) as Record<string, any>;
}

/** id → status, the whole record set at one instant. */
function statusMap(profile: Record<string, any>): Record<string, string> {
	return Object.fromEntries(
		(profile.misconceptions as Array<{ misconception_id: string; status: string }>)
			.map((item) => [item.misconception_id, item.status]),
	);
}

async function reviewTarget(sessionId: string, misconceptionId: string, conceptId: string): Promise<string> {
	const response = await post(`/api/sessions/${sessionId}/learning/review-target`, {
		misconception_id: misconceptionId,
		concept_id: conceptId,
	});
	expect(response.status).toBe(200);
	const body = (await response.json()) as { offer: { offer_id: string; purpose: string; misconception_id: string } };
	expect(body.offer.purpose).toBe("review");
	expect(body.offer.misconception_id).toBe(misconceptionId);
	return body.offer.offer_id;
}

function generateBody(requestId: string, conceptId: string, label: string, offerId?: string, revision = 1): Record<string, unknown> {
	return {
		concept: label,
		concept_id: conceptId,
		request_id: requestId,
		expected_revision: revision,
		allow_model_fallback: true,
		...(offerId ? { intent: "misconception_verification", repair_offer_id: offerId } : {}),
	};
}

function generate(sessionId: string, body: Record<string, unknown>) {
	return post(`/api/sessions/${sessionId}/learning/questions/generate`, body);
}

async function readState(sessionId: string): Promise<{ checkpoint: { revision: number; step: string }; questions: Array<Record<string, unknown>> }> {
	const response = await get(`/api/sessions/${sessionId}/learning`);
	expect(response.status).toBe(200);
	return (await response.json()) as { checkpoint: { revision: number; step: string }; questions: Array<Record<string, unknown>> };
}

/** Answer → evaluate → finalize one committed question. */
async function completeQuestion(
	sessionId: string,
	attemptId: string,
	questionId: string,
	questionVersion: string,
	answer: string,
	mode: "correct" | "negative",
): Promise<{ result: string; verdict?: string }> {
	const state = await readState(sessionId);
	const saved = await post(`/api/sessions/${sessionId}/learning/attempts`, {
		attempt_id: attemptId,
		question_id: questionId,
		question_version: questionVersion,
		expected_revision: state.checkpoint.revision,
		answer,
	});
	expect(saved.status).toBe(200);
	const afterSave = await readState(sessionId);
	scoringMode = mode;
	const evaluated = await post(`/api/sessions/${sessionId}/learning/attempts/${attemptId}/evaluate`, {
		revision: afterSave.checkpoint.revision,
	});
	expect(evaluated.status).toBe(200);
	const evaluatedBody = (await evaluated.json()) as {
		assessment: { result: string };
		diagnosis?: { verdict: string };
	};
	const afterEvaluate = await readState(sessionId);
	const finalized = await post(`/api/sessions/${sessionId}/learning/attempts/${attemptId}/finalize`, {
		revision: afterEvaluate.checkpoint.revision,
	});
	expect(finalized.status).toBe(200);
	return { result: evaluatedBody.assessment.result, verdict: evaluatedBody.diagnosis?.verdict };
}

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "inno-b3p2r1-http-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			const isVerification = body.includes("本次针对性验证");
			const isScoring = body.includes("评分助手");
			const payload = isScoring
				? assessmentPayload(body.includes("<<<DIAGNOSTIC_PLAN"))
				: isVerification
					? { ...QUESTION_REPLY, diagnostic_plan_proposal: DIAGNOSTIC_PLAN_PROPOSAL }
					: QUESTION_REPLY;
			const write = () => {
				res.writeHead(200, { "Content-Type": "text/event-stream" });
				const text = JSON.stringify(payload);
				res.write(`data: ${sseChunk(text.slice(0, 120), null)}\n\n`);
				res.write(`data: ${sseChunk(text.slice(120), null)}\n\n`);
				res.write(`data: ${sseChunk("", "stop")}\n\n`);
				res.end("data: [DONE]\n\n");
			};
			if (isVerification && holdNextVerification) {
				holdNextVerification = false;
				releaseHeld = write;
				signalHeld?.();
				return;
			}
			write();
		});
	});
	await new Promise<void>((yes) => provider.listen(0, "127.0.0.1", yes));
	const allocator = createServer();
	await new Promise<void>((yes) => allocator.listen(0, "127.0.0.1", yes));
	port = (allocator.address() as { port: number }).port;
	await new Promise<void>((yes) => allocator.close(() => yes()));

	await writeConfig();
	await startServer();
	courseA = await createCourse("Python 基础");
	courseB = await createCourse("Python 进阶");
	await startSession(courseA, "变量赋值");
	await startSession(courseB, "跨课程会话");

	await stopServer();
	await seedLearnerStore();
	await startServer();
}, 300_000);

afterAll(async () => {
	await stopServer();
	if (provider) {
		provider.closeAllConnections();
		await new Promise<void>((yes) => provider.close(() => yes()));
	}
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("inno-b3p2r1-http-")) {
		await rm(home, { recursive: true, force: true });
	}
});

describe("E5.2-B3-P2-R1 review verification", { timeout: 240_000 }, () => {
	it("G03/G04: a live record cannot be reviewed", async () => {
		for (const [concept, description] of [[CONCEPT_ACTIVE, D_ACTIVE], [CONCEPT_REPAIRING, D_REPAIRING]] as const) {
			const response = await post(`/api/sessions/${sessions["变量赋值"]}/learning/review-target`, {
				misconception_id: misc[concept],
				concept_id: concept,
			});
			expect(response.status, description).toBe(409);
			expect(((await response.json()) as { error: string }).error).toBe("not_reviewable");
		}
	});

	it("G07: a review cannot cross into another course", async () => {
		const response = await post(`/api/sessions/${sessions["跨课程会话"]}/learning/review-target`, {
			misconception_id: misc[CONCEPT_RESOLVED],
			concept_id: CONCEPT_RESOLVED,
		});
		expect(response.status).toBe(409);
		expect(((await response.json()) as { error: string }).error).toBe("course_mismatch");
	});

	it("G01: a resolved record produces a persisted review question", async () => {
		const session = sessions["变量赋值"];
		reviewOfferId = await reviewTarget(session, misc[CONCEPT_RESOLVED], CONCEPT_RESOLVED);
		const recordBefore = await readRecord(session);
		expect(recordBefore.teaching_offer).toBeUndefined();

		const response = await generate(session, generateBody("req_g01", CONCEPT_RESOLVED, L_RESOLVED, reviewOfferId));
		expect(response.status).toBe(200);
		const body = (await response.json()) as {
			created: boolean;
			question: { question_id: string; question_version: string; verification?: { description: string } };
			checkpoint: { revision: number; step: string };
		};
		expect(body.created).toBe(true);
		expect(body.checkpoint.revision).toBe(2);
		expect(body.checkpoint.step).toBe("awaiting_answer");
		expect(body.question.verification).toEqual({ description: D_RESOLVED });
		reviewQuestionId = body.question.question_id;
		reviewQuestionVersion = body.question.question_version;

		const record = await readRecord(session);
		expect(record.questions).toHaveLength(1);
		expect(record.questions[0].repair_target).toMatchObject({
			misconception_id: misc[CONCEPT_RESOLVED],
			concept_id: CONCEPT_RESOLVED,
			course_id: courseA,
			description: D_RESOLVED,
			purpose: "review",
		});
		expect(record.pending_repair_target.offer_id).toBe(reviewOfferId);
		expect(record.checkpoint.revision).toBe(2);
	});

	it("G11: replaying the review request writes nothing new", async () => {
		const session = sessions["变量赋值"];
		const response = await generate(session, generateBody("req_g01", CONCEPT_RESOLVED, L_RESOLVED, reviewOfferId));
		expect(response.status).toBe(200);
		const body = (await response.json()) as { created: boolean; question: { question_id: string } };
		expect(body.created).toBe(false);
		expect(body.question.question_id).toBe(reviewQuestionId);
		const record = await readRecord(session);
		expect(record.questions).toHaveLength(1);
		expect(record.checkpoint.revision).toBe(2);
	});

	it("G02: a stale record produces a persisted review question", async () => {
		const session = await startSession(courseA, "陈旧误区");
		const offerId = await reviewTarget(session, misc[CONCEPT_STALE], CONCEPT_STALE);
		const response = await generate(session, generateBody("req_g02", CONCEPT_STALE, L_STALE, offerId));
		expect(response.status).toBe(200);
		const body = (await response.json()) as { created: boolean; question: { verification?: { description: string } } };
		expect(body.created).toBe(true);
		expect(body.question.verification).toEqual({ description: D_STALE });
		const record = await readRecord(session);
		expect(record.questions[0].repair_target).toMatchObject({
			misconception_id: misc[CONCEPT_STALE],
			description: D_STALE,
			purpose: "review",
		});
	});

	it("G12: an ordinary question never inherits the review target", async () => {
		const session = await startSession(courseA, "普通练习");
		await reviewTarget(session, misc[CONCEPT_RESOLVED], CONCEPT_RESOLVED);
		const response = await generate(session, generateBody("req_g12", CONCEPT_RESOLVED, L_RESOLVED));
		expect(response.status).toBe(200);
		const body = (await response.json()) as { question: { verification?: unknown } };
		expect(body.question.verification).toBeUndefined();
		const record = await readRecord(session);
		expect(record.questions[0].repair_target).toBeUndefined();
	});

	it("G08: forged, mismatched and expired review targets are refused", async () => {
		const session = await startSession(courseA, "非法目标");
		const offerId = await reviewTarget(session, misc[CONCEPT_RESOLVED], CONCEPT_RESOLVED);

		const forged = await generate(session, generateBody("req_g08_forged", CONCEPT_RESOLVED, L_RESOLVED, "rto_000000000000000000000000"));
		expect(forged.status).toBe(409);
		expect(((await forged.json()) as { error: string }).error).toBe("repair_target_changed");

		const otherConcept = await generate(session, generateBody("req_g08_concept", CONCEPT_STALE, L_STALE, offerId));
		expect(otherConcept.status).toBe(409);
		expect(((await otherConcept.json()) as { error: string }).error).toBe("repair_target_concept_mismatch");

		// The record reopens after the offer: the review target is no longer legal.
		const reopened = await patch(
			`/api/learner/profile/misconceptions/${encodeURIComponent(misc[CONCEPT_RESOLVED])}?concept_id=${encodeURIComponent(CONCEPT_RESOLVED)}`,
			{ status: "active" },
		);
		expect(reopened.status).toBe(200);
		const expired = await generate(session, generateBody("req_g08_expired", CONCEPT_RESOLVED, L_RESOLVED, offerId));
		expect(expired.status).toBe(409);
		expect(((await expired.json()) as { error: string }).error).toBe("not_reviewable");
		expect((await readRecord(session)).questions).toEqual([]);

		const restored = await patch(
			`/api/learner/profile/misconceptions/${encodeURIComponent(misc[CONCEPT_RESOLVED])}?concept_id=${encodeURIComponent(CONCEPT_RESOLVED)}`,
			{ status: "resolved" },
		);
		expect(restored.status).toBe(200);
	});

	it("G09: switching the target while the model writes publishes nothing", async () => {
		const session = await startSession(courseA, "切换目标");
		const offerId = await reviewTarget(session, misc[CONCEPT_RESOLVED], CONCEPT_RESOLVED);

		heldSignal = new Promise<void>((yes) => { signalHeld = yes; });
		holdNextVerification = true;
		const pending = generate(session, generateBody("req_g09", CONCEPT_RESOLVED, L_RESOLVED, offerId));
		await heldSignal;
		// A second review target replaces the pending one before the model returns.
		await reviewTarget(session, misc[CONCEPT_STALE], CONCEPT_STALE);
		releaseHeld!();

		const result = await pending;
		expect(result.status).toBe(409);
		expect(((await result.json()) as { error: string }).error).toBe("repair_target_changed");
		expect((await readRecord(session)).questions).toEqual([]);
		heldSignal = null;
		signalHeld = null;
		releaseHeld = null;
	});

	it("G10: archiving during generation keeps the history intact", async () => {
		const session = await startSession(courseA, "归档生成");
		const offerId = await reviewTarget(session, misc[CONCEPT_RESOLVED], CONCEPT_RESOLVED);

		heldSignal = new Promise<void>((yes) => { signalHeld = yes; });
		holdNextVerification = true;
		const pending = generate(session, generateBody("req_g10", CONCEPT_RESOLVED, L_RESOLVED, offerId));
		await heldSignal;
		const archived = await post(`/api/sessions/${session}/archive`);
		expect(archived.status).toBe(200);
		releaseHeld!();

		const result = await pending;
		expect(result.status).toBe(409);
		expect(((await result.json()) as { error: string }).error).toBe("session_archived");
		const record = await readRecord(session);
		expect(record.questions).toEqual([]);
		expect(record.pending_repair_target.offer_id).toBe(offerId);
		heldSignal = null;
		signalHeld = null;
		releaseHeld = null;
	});

	it("G13: a persisted review target survives a restart", async () => {
		const session = await startSession(courseA, "重启复核");
		const offerId = await reviewTarget(session, misc[CONCEPT_RESOLVED], CONCEPT_RESOLVED);

		await stopServer();
		await startServer();

		const response = await generate(session, generateBody("req_g13", CONCEPT_RESOLVED, L_RESOLVED, offerId));
		expect(response.status).toBe(200);
		const body = (await response.json()) as { created: boolean };
		expect(body.created).toBe(true);
		const record = await readRecord(session);
		expect(record.questions[0].repair_target.purpose).toBe("review");
	});

	it("G05: teaching still yields a legal repair verification question", async () => {
		const session = await startSession(courseA, "教学验证");
		const taught = await post("/api/chat/stream", {
			prompt: "请针对这条误区做一次针对性讲解。",
			sessionId: session,
			course_id: courseA,
			knowledge_mode: "model_knowledge",
			clientRequestId: "req_g05_teach",
			learning_action: {
				concept_id: CONCEPT_ACTIVE,
				action: "learn",
				reason_code: "active_misconception",
				course_id: courseA,
				misconception_id: misc[CONCEPT_ACTIVE],
			},
		});
		expect(taught.status).toBe(200);
		expect(await taught.text()).toContain('"type":"done"');

		const offerResponse = await get(`/api/sessions/${session}/learning/repair-target`);
		expect(offerResponse.status).toBe(200);
		const offer = ((await offerResponse.json()) as {
			offer: { offer_id: string; misconception_id: string } | null;
		}).offer;
		expect(offer?.misconception_id).toBe(misc[CONCEPT_ACTIVE]);

		const accepted = await post(`/api/sessions/${session}/learning/repair-target`, { teaching_offer_id: offer!.offer_id });
		expect(accepted.status).toBe(200);

		const response = await generate(session, generateBody("req_g05", CONCEPT_ACTIVE, L_ACTIVE, offer!.offer_id));
		expect(response.status).toBe(200);
		const record = await readRecord(session);
		expect(record.questions[0].repair_target.misconception_id).toBe(misc[CONCEPT_ACTIVE]);
		expect(record.pending_repair_target.offer_id).toBe(offer!.offer_id);
	});

	it("G06: a repair verification without a teaching invitation is refused", async () => {
		const session = await startSession(courseA, "缺少邀请");
		const missing = await post(`/api/sessions/${session}/learning/repair-target`, {});
		expect(missing.status).toBe(400);
		expect(((await missing.json()) as { error: string }).error).toBe("invalid_request");

		const forged = await post(`/api/sessions/${session}/learning/repair-target`, {
			teaching_offer_id: "rto_000000000000000000000000",
		});
		expect(forged.status).toBe(409);
		expect(((await forged.json()) as { error: string }).error).toBe("teaching_offer_missing");

		const generated = await generate(session, generateBody("req_g06", CONCEPT_ACTIVE, L_ACTIVE, "rto_000000000000000000000000"));
		expect(generated.status).toBe(409);
		expect(((await generated.json()) as { error: string }).error).toBe("repair_target_missing");
	});

	it("G14/G15: a review question can be answered, scored and recorded without moving the status", async () => {
		const completed = await completeQuestion(
			sessions["变量赋值"], "att_g14", reviewQuestionId, reviewQuestionVersion, CORRECT_ANSWER, "correct",
		);
		expect(completed.result).toBe("correct");
		expect(completed.verdict).toBe("correct_understanding");

		const record = await readRecord(sessions["变量赋值"]);
		expect(record.attempts[0].progress.stage).toBe("completed");
		expect(record.attempts[0].progress.assessment.diagnosis.misconception_id).toBe(misc[CONCEPT_RESOLVED]);

		// The ledger row carries the target identity and the diagnosis summary.
		const lines = (await readFile(join(home, "data", "learner", "events.jsonl"), "utf-8"))
			.split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, any>);
		const row = lines.find((event) => event.evidence?.diagnosis?.misconception_id === misc[CONCEPT_RESOLVED]);
		expect(row).toBeDefined();
		expect(row!.evidence.diagnosis).toMatchObject({
			verdict: "correct_understanding",
			plan_misconception_id: misc[CONCEPT_RESOLVED],
			question_id: reviewQuestionId,
		});

		const profile = await readProfile();
		const target = profile.misconceptions.find((item: any) => item.misconception_id === misc[CONCEPT_RESOLVED]);
		expect(target.status).toBe("resolved");
	});

	it("G16: reactivate reopens only from a qualified target negative", async () => {
		// The shipped default is `off`; the switch is a deliberate config change.
		await stopServer();
		await writeConfig("reactivate");
		await startServer();

		// A correct review corroborates the closure and must not reopen it.
		const corroborating = await startSession(courseA, "复核正例");
		const offerA = await reviewTarget(corroborating, misc[CONCEPT_RESOLVED], CONCEPT_RESOLVED);
		const generatedA = await generate(corroborating, generateBody("req_g16_pos", CONCEPT_RESOLVED, L_RESOLVED, offerA));
		expect(generatedA.status).toBe(200);
		const questionA = (await generatedA.json()) as { question: { question_id: string; question_version: string } };
		const positive = await completeQuestion(
			corroborating, "att_g16_pos", questionA.question.question_id, questionA.question.question_version, CORRECT_ANSWER, "correct",
		);
		expect(positive.verdict).toBe("correct_understanding");
		expect((await readProfile()).misconceptions.find((item: any) => item.misconception_id === misc[CONCEPT_RESOLVED]).status).toBe("resolved");

		// A target negative reopens the closed record under `reactivate`.
		const reopening = await startSession(courseA, "复核负例");
		const offerB = await reviewTarget(reopening, misc[CONCEPT_RESOLVED], CONCEPT_RESOLVED);
		const generatedB = await generate(reopening, generateBody("req_g16_neg", CONCEPT_RESOLVED, L_RESOLVED, offerB));
		expect(generatedB.status).toBe(200);
		const questionB = (await generatedB.json()) as { question: { question_id: string; question_version: string } };
		const negative = await completeQuestion(
			reopening, "att_g16_neg", questionB.question.question_id, questionB.question.question_version, NEGATIVE_ANSWER, "negative",
		);
		expect(negative.verdict).toBe("misconception_present");
		expect((await readProfile()).misconceptions.find((item: any) => item.misconception_id === misc[CONCEPT_RESOLVED]).status).toBe("active");

		// An unrelated wrong answer never links itself to a record: the ordinary
		// question carries no frozen plan, so it produces no diagnosis and the
		// whole record set must be exactly the same status afterwards.
		const before = statusMap(await readProfile());
		const unrelated = await startSession(courseA, "无关错误");
		const generatedC = await generate(unrelated, generateBody("req_g16_plain", CONCEPT_REPAIRING, L_REPAIRING));
		expect(generatedC.status).toBe(200);
		scoringMode = "negative";
		const plain = (await generatedC.json()) as { question: { question_id: string; question_version: string } };
		const saved = await post(`/api/sessions/${unrelated}/learning/attempts`, {
			attempt_id: "att_g16_plain",
			question_id: plain.question.question_id,
			question_version: plain.question.question_version,
			expected_revision: 2,
			answer: "我认为不可变对象也能原地修改。",
		});
		expect(saved.status).toBe(200);
		const afterSave = await readState(unrelated);
		const evaluated = await post(`/api/sessions/${unrelated}/learning/attempts/att_g16_plain/evaluate`, {
			revision: afterSave.checkpoint.revision,
		});
		expect(evaluated.status).toBe(200);
		expect(((await evaluated.json()) as { diagnosis?: unknown }).diagnosis).toBeUndefined();
		const afterEvaluate = await readState(unrelated);
		const finalized = await post(`/api/sessions/${unrelated}/learning/attempts/att_g16_plain/finalize`, {
			revision: afterEvaluate.checkpoint.revision,
		});
		expect(finalized.status).toBe(200);
		scoringMode = "correct";

		const attempted = await readRecord(unrelated);
		expect(attempted.attempts[0].progress.assessment.diagnosis).toBeUndefined();
		expect(statusMap(await readProfile())).toEqual(before);
	});
});

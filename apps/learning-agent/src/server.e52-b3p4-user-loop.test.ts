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
 * E5.2-B3-P4 — the learner-facing closed loop, over real HTTP.
 *
 * Everything below runs the production routes, the production record store and
 * a deterministic local provider. The cases follow the task's U01–U13 list and
 * pin the product rules the frontend relies on:
 *
 *   - the evidence view reports the fold's counts (never a re-derivation);
 *   - a closure is confirmed only while the server's own proposal stands, and
 *     a stale page cannot close a record the evidence no longer supports;
 *   - a closed record can be reviewed through the real target/generate chain,
 *     and the resulting evidence lands on the same record;
 *   - a review cannot borrow a due-review intent, and an ordinary question
 *     never becomes a verification.
 *
 * All data is isolated in a temp home; no real user directory is touched.
 */

const execFileAsync = promisify(execFile);

const CONCEPT_CLOSED = "concept_closed";
const CONCEPT_LIVE = "concept_live";
const CONCEPT_ONE = "concept_one";
const CONCEPT_CROSS = "concept_cross";
const CONCEPT_PROPOSAL = "concept_proposal";
const CONCEPT_HINT = "concept_hint";

const L_CLOSED = "Python 赋值与复制";
const L_LIVE = "Python 浅拷贝与深拷贝";
const L_ONE = "Python 可变与不可变";
const L_CROSS = "Python 字符串不可变";
const L_PROPOSAL = "Python 默认参数求值时机";
const L_HINT = "Python 列表推导式";

const D_CLOSED = "把赋值当作创建独立副本";
const D_LIVE = "认为浅拷贝会递归复制嵌套对象";
const D_ONE = "认为不可变对象也可以原地修改";
const D_CROSS = "认为字符串拼接会修改原字符串";
const D_PROPOSAL = "认为函数参数默认值每次调用都会重新创建";
const D_HINT = "认为列表推导式会修改原列表";

let verificationCounter = 0;
/** Distinct prompt per verification call: two reviews must be two distinct items. */
function questionReply(): Record<string, unknown> {
	return { ...QUESTION_REPLY, prompt: `${QUESTION_REPLY.prompt}（第 ${verificationCounter} 次验证）` };
}

const QUESTION_REPLY = {
	prompt: "请解释 Python 中赋值与复制的区别。",
	kind: "application",
	reference_answer: "赋值绑定名字到同一对象，复制创建新对象。",
	rubric: [{ criterion_id: "c1", description: "指出赋值不复制对象", weight: 1 }],
	hints: ["想想两个名字指向什么"],
};

const CORRECT_ANSWER = "赋值只是让另一个名字指向同一个对象。复制会创建新的对象。";

let home: string;
let port: number;
let child: ChildProcess;
let provider: Server;
let courseA: string;
let courseB: string;

const misc: Record<string, string> = {};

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

let scoringMode: "correct" | "negative" = "correct";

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
		if (child.exitCode !== null) throw new Error("B3-P4 server exited before readiness");
		try {
			if ((await request("/health")).ok) return;
		} catch { /* lazy bootstrap */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("B3-P4 server readiness timeout");
}

async function stopServer(): Promise<void> {
	if (!child || child.exitCode !== null) return;
	const exited = new Promise<void>((yes) => child.once("exit", () => yes()));
	child.kill();
	await exited;
}

async function writeConfig(): Promise<void> {
	await mkdir(join(home, "config"), { recursive: true });
	const providerPort = (provider.address() as { port: number }).port;
	await writeFile(join(home, "config", "config.json"), JSON.stringify({
		providers: { fixture: { baseUrl: `http://127.0.0.1:${providerPort}`, apiKey: "fixture", models: [{ id: "dummy" }] } },
		memory: {
			l1Enabled: true, l2Enabled: false, l3Enabled: false,
			// `suggest` is what makes a closure *proposal* possible; the shipped
			// default is `off`, and a separate case asserts that difference.
			diagnosisState: "suggest",
		},
	}));
}

/** Seed the four records through the production L1 write path. */
async function seedLearnerStore(): Promise<void> {
	const store = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/profile-store.ts")).href;
	const types = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/types.ts")).href;
	const spec = [
		{ concept: CONCEPT_CLOSED, label: L_CLOSED, description: D_CLOSED, status: "resolved", course: courseA },
		{ concept: CONCEPT_LIVE, label: L_LIVE, description: D_LIVE, status: "active", course: courseA },
		{ concept: CONCEPT_ONE, label: L_ONE, description: D_ONE, status: "active", course: courseA },
		{ concept: CONCEPT_CROSS, label: L_CROSS, description: D_CROSS, status: "resolved", course: courseB },
		{ concept: CONCEPT_PROPOSAL, label: L_PROPOSAL, description: D_PROPOSAL, status: "resolved", course: courseA },
		{ concept: CONCEPT_HINT, label: L_HINT, description: D_HINT, status: "resolved", course: courseA },
	];
	const script = `
import { mutateProfile, recordEventAndUpdateProfile, loadProfile } from ${JSON.stringify(store)};
import { createLearningEvent } from ${JSON.stringify(types)};
const dir = process.env.SEED_DIR;
const spec = JSON.parse(process.env.SEED_SPEC);
await mutateProfile(dir, (profile) => {
	profile.knowledge_states = spec.map((item) => ({
		concept_id: item.concept, concept_name: item.label, domain: "python", course_id: item.course,
		mastery: 0.4, confidence: 0.5, stability: 0.2, evidence_ids: [],
		diagnosis: "", next_actions: [], origin: "derived", state_label: "misconception",
	}));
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
		if (!record) continue;
		record.status = item.status;
		// A closed record is a human conclusion. Without the ownership stamp the
		// server's policy rebuild (boot applies \`suggest\`) would reset every
		// non-manual status to \`active\`, which is exactly the migration hazard
		// B3-P3 fixed — the fixture must model real data, not bypass the rule.
		if (item.status === "resolved" || item.status === "stale") {
			record.manual = { ...(record.manual ?? {}), status: { at_seq: 0, edit: 1 } };
		}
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

async function readRecord(sessionId: string): Promise<Record<string, any>> {
	return JSON.parse(await readFile(join(home, "data", "learning", `${sessionId}.json`), "utf-8")) as Record<string, any>;
}

async function readProfile(): Promise<Record<string, any>> {
	return JSON.parse(await readFile(join(home, "data", "learner", "profile.json"), "utf-8")) as Record<string, any>;
}

async function readState(sessionId: string): Promise<{ checkpoint: { revision: number; step: string }; questions: Array<Record<string, unknown>> }> {
	const response = await get(`/api/sessions/${sessionId}/learning`);
	expect(response.status).toBe(200);
	return (await response.json()) as { checkpoint: { revision: number; step: string }; questions: Array<Record<string, unknown>> };
}

async function reviewTarget(sessionId: string, concept: string): Promise<string> {
	const response = await post(`/api/sessions/${sessionId}/learning/review-target`, {
		misconception_id: misc[concept],
		concept_id: concept,
	});
	expect(response.status).toBe(200);
	const body = (await response.json()) as { offer: { offer_id: string; purpose: string } };
	expect(body.offer.purpose).toBe("review");
	return body.offer.offer_id;
}

function generateBody(requestId: string, concept: string, label: string, offerId?: string, revision = 1): Record<string, unknown> {
	return {
		concept: label,
		concept_id: concept,
		request_id: requestId,
		expected_revision: revision,
		allow_model_fallback: true,
		...(offerId ? { intent: "misconception_verification", repair_offer_id: offerId } : {}),
	};
}

async function generate(sessionId: string, body: Record<string, unknown>) {
	return post(`/api/sessions/${sessionId}/learning/questions/generate`, body);
}

async function completeQuestion(
	sessionId: string,
	attemptId: string,
	questionId: string,
	questionVersion: string,
	answer: string,
	mode: "correct" | "negative",
): Promise<{ result: string; verdict?: string; evidence?: unknown; exposure?: unknown }> {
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
	const evaluatedBody = (await evaluated.json()) as { assessment: { result: string }; diagnosis?: { verdict: string } };
	const afterEvaluate = await readState(sessionId);
	const finalized = await post(`/api/sessions/${sessionId}/learning/attempts/${attemptId}/finalize`, {
		revision: afterEvaluate.checkpoint.revision,
	});
	expect(finalized.status).toBe(200);
	// The public attempt view after finalize carries the exposure and the
	// evidence classification the feedback block renders.
	const afterFinalize = (await (await get(`/api/sessions/${sessionId}/learning`)).json()) as {
		attempts: Array<{ attempt_id: string; evidence?: unknown; exposure?: unknown }>;
	};
	const view = afterFinalize.attempts.find((item) => item.attempt_id === attemptId);
	return {
		result: evaluatedBody.assessment.result,
		...(evaluatedBody.diagnosis ? { verdict: evaluatedBody.diagnosis.verdict } : {}),
		...(view?.evidence ? { evidence: view.evidence } : {}),
		...(view?.exposure ? { exposure: view.exposure } : {}),
	};
}

/** One verification question answered correctly, returning the new revision. */
async function answerVerification(
	sessionId: string,
	concept: string,
	label: string,
	requestId: string,
): Promise<{ questionId: string; questionVersion: string }> {
	const state = await readState(sessionId);
	const revision = state.checkpoint.revision;
	const offerId = await reviewTarget(sessionId, concept);
	const generated = await generate(sessionId, generateBody(requestId, concept, label, offerId, revision));
	expect(generated.status).toBe(200);
	const body = (await generated.json()) as { question: { question_id: string; question_version: string } };
	await completeQuestion(
		sessionId,
		`att_${requestId}`,
		body.question.question_id,
		body.question.question_version,
		CORRECT_ANSWER,
		"correct",
	);
	return { questionId: body.question.question_id, questionVersion: body.question.question_version };
}

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "inno-b3p4-http-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			const isVerification = body.includes("本次针对性验证");
			const isScoring = body.includes("评分助手");
			const payload = isScoring
				? assessmentPayload(body.includes("<<<DIAGNOSTIC_PLAN"))
				: isVerification
					? (verificationCounter += 1, { ...questionReply(), diagnostic_plan_proposal: DIAGNOSTIC_PLAN_PROPOSAL })
					: QUESTION_REPLY;
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			const text = JSON.stringify(payload);
			res.write(`data: ${sseChunk(text.slice(0, 120), null)}\n\n`);
			res.write(`data: ${sseChunk(text.slice(120), null)}\n\n`);
			res.write(`data: ${sseChunk("", "stop")}\n\n`);
			res.end("data: [DONE]\n\n");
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
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("inno-b3p4-http-")) {
		await rm(home, { recursive: true, force: true });
	}
});

describe("E5.2-B3-P4 learner loop", { timeout: 240_000 }, () => {
	it("U01: the profile section reads status, evidence and policy without a re-derivation", async () => {
		const summary = await get("/api/learner/misconceptions/evidence");
		expect(summary.status).toBe(200);
		const body = (await summary.json()) as {
			policy: string;
			items: Array<{ misconception_id: string; concept_id: string; description: string; status: string; independent_item_count: number }>;
		};
		expect(body.policy).toBe("suggest");
		expect(body.items).toHaveLength(6);
		const closed = body.items.find((item) => item.concept_id === CONCEPT_CLOSED)!;
		expect(closed.status).toBe("resolved");
		expect(closed.description).toBe(D_CLOSED);
		expect(closed.independent_item_count).toBe(0);

		const detail = await get(
			`/api/learner/profile/misconceptions/${encodeURIComponent(misc[CONCEPT_CLOSED])}/evidence?concept_id=${CONCEPT_CLOSED}`,
		);
		expect(detail.status).toBe(200);
		expect((await detail.json()) as { status: string }).toMatchObject({ status: "resolved", policy: "suggest" });
	});

	it("U02/U03: a live record cannot be reviewed, and a cross-course review is refused", async () => {
		const session = await startSession(courseA, "活记录复核");
		const live = await post(`/api/sessions/${session}/learning/review-target`, {
			misconception_id: misc[CONCEPT_LIVE],
			concept_id: CONCEPT_LIVE,
		});
		expect(live.status).toBe(409);
		expect(((await live.json()) as { error: string }).error).toBe("not_reviewable");

		const cross = await post(`/api/sessions/${session}/learning/review-target`, {
			misconception_id: misc[CONCEPT_CROSS],
			concept_id: CONCEPT_CROSS,
		});
		expect(cross.status).toBe(409);
		expect(((await cross.json()) as { error: string }).error).toBe("course_mismatch");
	});

	it("U04/U05/U06: a review question is generated, answered, and lands on the same record", async () => {
		const session = await startSession(courseA, "复核闭环");
		const { questionId } = await answerVerification(session, CONCEPT_CLOSED, L_CLOSED, "req_u04");

		const record = await readRecord(session);
		expect(record.questions).toHaveLength(1);
		expect(record.questions[0].question_id).toBe(questionId);
		expect(record.questions[0].repair_target).toMatchObject({
			misconception_id: misc[CONCEPT_CLOSED],
			description: D_CLOSED,
			purpose: "review",
		});

		// The evidence is on the closed record, and a review does not reopen it:
		// the fold only moves a resolved record on a target negative or a manual
		// status (the `suggest` policy, not `reactivate`).
		const profile = await readProfile();
		const stored = (profile.misconceptions as Array<{ misconception_id: string; status: string; evidence_ids: string[] }>)
			.find((item) => item.misconception_id === misc[CONCEPT_CLOSED])!;
		expect(stored.status).toBe("resolved");
		expect(stored.evidence_ids.length).toBeGreaterThan(0);
	});

	it("U07: the recorded answer's evidence and exposure are public", async () => {
		const session = await startSession(courseA, "证据口径");
		const state = await readState(session);
		const offerId = await reviewTarget(session, CONCEPT_CLOSED);
		const generated = await generate(session, generateBody("req_u07", CONCEPT_CLOSED, L_CLOSED, offerId, state.checkpoint.revision));
		expect(generated.status).toBe(200);
		const body = (await generated.json()) as { question: { question_id: string; question_version: string } };
		const result = await completeQuestion(
			session,
			"att_req_u07",
			body.question.question_id,
			body.question.question_version,
			CORRECT_ANSWER,
			"correct",
		);
		expect(result.exposure).toEqual({ hint_used: false, answer_revealed: false });
		expect(result.evidence).toEqual({ qualification: "independent_positive", can_count_as_independent: true });
	});

	it("U08: reviewing a closed record adds evidence but never reopens it or proposes closure", async () => {
		// A review re-examines a conclusion; it is not a repair. Under `suggest`
		// the fold only ever *proposes* closure for a live `repairing` record, and
		// a `resolved` one is corroborated rather than reopened (that is what
		// `reactivate` is for, and it is off here). Pinning this keeps the UI from
		// offering "确认已修复" after a review, which would be a false prompt.
		const first = await startSession(courseA, "复核提案一");
		await answerVerification(first, CONCEPT_PROPOSAL, L_PROPOSAL, "req_u08_a");
		const second = await startSession(courseA, "复核提案二");
		await answerVerification(second, CONCEPT_PROPOSAL, L_PROPOSAL, "req_u08_b");

		const evidence = await get(
			`/api/learner/profile/misconceptions/${encodeURIComponent(misc[CONCEPT_PROPOSAL])}/evidence?concept_id=${CONCEPT_PROPOSAL}`,
		);
		const body = (await evidence.json()) as {
			status: string;
			proposed_resolved: boolean;
			rows: Array<{ item_key: string | null; qualification: string }>;
		};
		expect(body.rows).toHaveLength(2);
		// Two *distinct* items: the fixture varies the prompt per verification, so
		// the content fingerprint differs and the fold counts both.
		expect(new Set(body.rows.map((row) => row.item_key)).size).toBe(2);
		expect(body.rows.every((row) => row.qualification === "independent_positive")).toBe(true);
		expect(body.status).toBe("resolved");
		expect(body.proposed_resolved).toBe(false);
	});

	it("U08b: confirming an already resolved record reports no change and writes nothing", async () => {
		const before = await readProfile();
		// E5.2-B3-P4-R1: the request names a proposal. On an already-resolved
		// record the answer is idempotent — no second stamp — regardless of which
		// proposal the page still had on screen.
		const again = await post(
			`/api/learner/profile/misconceptions/${encodeURIComponent(misc[CONCEPT_PROPOSAL])}/confirm-closure`,
			{ concept_id: CONCEPT_PROPOSAL, description: D_PROPOSAL, proposal_id: "mcp_already_closed" },
		);
		expect(again.status).toBe(200);
		expect(((await again.json()) as { changed: boolean }).changed).toBe(false);
		const after = await readProfile();
		expect(after.version).toBe(before.version);
	});

	it("U09: a confirmation without a live proposal is refused and writes nothing", async () => {
		const before = await readProfile();
		// A forged handle is the shape a stale page would send; there is no live
		// proposal to match it against.
		const refused = await post(
			`/api/learner/profile/misconceptions/${encodeURIComponent(misc[CONCEPT_LIVE])}/confirm-closure`,
			{ concept_id: CONCEPT_LIVE, description: D_LIVE, proposal_id: "mcp_000000000000000000000000" },
		);
		expect(refused.status).toBe(409);
		expect(((await refused.json()) as { error: string }).error).toBe("closure_not_supported");
		const after = await readProfile();
		expect(after.misconceptions).toEqual(before.misconceptions);
	});

	it("U10: a review cannot use the due-review intent, and an ordinary question is not a verification", async () => {
		const session = await startSession(courseA, "意图隔离");
		const state = await readState(session);
		const offerId = await reviewTarget(session, CONCEPT_CLOSED);

		// A due-review intent with a repair handle is a contract error.
		const mixed = await generate(session, {
			...generateBody("req_u10_mixed", CONCEPT_CLOSED, L_CLOSED, offerId, state.checkpoint.revision),
			intent: "review",
		});
		expect(mixed.status).toBe(400);

		// An ordinary question in the same session never inherits the target.
		const ordinary = await generate(session, generateBody("req_u10_plain", CONCEPT_CLOSED, L_CLOSED, undefined, state.checkpoint.revision));
		expect(ordinary.status).toBe(200);
		const ordinaryBody = (await ordinary.json()) as { question: { verification?: unknown } };
		expect(ordinaryBody.question.verification).toBeUndefined();
	});

	it("U11: switching the session while a target is requested keeps the old session's state", async () => {
		const first = await startSession(courseA, "会话切换一");
		const second = await startSession(courseA, "会话切换二");
		const offerId = await reviewTarget(first, CONCEPT_CLOSED);
		// The target belongs to `first`; generating it in `second` must not work.
		const wrongSession = await generate(
			second,
			generateBody("req_u11", CONCEPT_CLOSED, L_CLOSED, offerId, (await readState(second)).checkpoint.revision),
		);
		expect(wrongSession.status).toBe(409);
		expect((await readRecord(second)).questions).toEqual([]);
	});

	it("U12: an archived session refuses a review without losing its history", async () => {
		const session = await startSession(courseA, "归档复核");
		const offerId = await reviewTarget(session, CONCEPT_CLOSED);
		const archived = await post(`/api/sessions/${session}/archive`);
		expect(archived.status).toBe(200);
		const refused = await generate(
			session,
			generateBody("req_u12", CONCEPT_CLOSED, L_CLOSED, offerId, (await readState(session)).checkpoint.revision),
		);
		expect(refused.status).toBe(409);
		const record = await readRecord(session);
		expect(record.questions).toEqual([]);
		expect(record.pending_repair_target.offer_id).toBe(offerId);
	});

	it("U13: the evidence view reports the fold's own independence facts", async () => {
		// No public hint endpoint exists yet, so over HTTP every answer has
		// `hint_level: 0`. What this case pins is that the *view* reports the
		// snapshot the fold read (`hint_known`, level) instead of assuming "no
		// hint" or "counted" — the hinted/exposure branches are covered at unit
		// level by the fold and diagnosis-evidence suites.
		const session = await startSession(courseA, "证据口径二");
		await answerVerification(session, CONCEPT_HINT, L_HINT, "req_u13");
		const evidence = await get(
			`/api/learner/profile/misconceptions/${encodeURIComponent(misc[CONCEPT_HINT])}/evidence?concept_id=${CONCEPT_HINT}`,
		);
		const body = (await evidence.json()) as {
			independent_item_count: number;
			rows: Array<{ hint_known: boolean; hint_level: number; answer_revealed: boolean; qualification: string }>;
		};
		expect(body.rows).toHaveLength(1);
		expect(body.rows[0]!.hint_known).toBe(true);
		expect(body.rows[0]!.hint_level).toBe(0);
		expect(body.rows[0]!.answer_revealed).toBe(false);
		expect(body.rows[0]!.qualification).toBe("independent_positive");
		// A resolved record keeps its status, and the fold still records the item
		// in its cycle: the count describes observations, not a claim that the
		// conclusion changed. That is why the card must not read the count alone.
		expect(body.independent_item_count).toBe(1);
	});
});

import { spawn, execFile, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 180_000, hookTimeout: 180_000 });

/**
 * E5.2-B2-B2 — the full production chain over real HTTP:
 *
 *   trusted misconception → teaching turn → offer → accept → verification
 *   question with a frozen plan → answer → one scoring call → dual-track
 *   assessment → finalize → public projection → B3 isolation.
 *
 * The provider is deterministic, but every step runs the production code path.
 */

const execFileAsync = promisify(execFile);

let home: string;
let port: number;
let child: ChildProcess;
let provider: Server;
let courseId: string;
let sessionId: string;
let misconceptionId: string;
let offerId: string;
let questionId: string;
let questionVersion: string;
let profileBefore: Record<string, any>;

const CONCEPT = "concept_assign";
const DESCRIPTION = "认为赋值会创建与原对象完全独立的副本";

const QUESTION_REPLY = {
	prompt: "请解释 Python 中赋值与复制的区别。",
	kind: "application",
	reference_answer: "赋值绑定名字到同一对象，复制创建新对象。",
	rubric: [{ criterion_id: "c1", description: "指出赋值不复制对象", weight: 1 }],
	hints: ["想想两个名字指向什么"],
};

const PLAN_PROPOSAL = {
	correct_understanding_indicators: [
		{ indicator_id: "c_assign", side: "correct_understanding", description: "说明赋值只是把名字绑定到同一个对象" },
		{ indicator_id: "c_copy", side: "correct_understanding", description: "说明复制会创建新的对象" },
	],
	misconception_indicators: [
		{ indicator_id: "m_independent", side: "misconception", description: "认为赋值后两个变量互不影响" },
		{ indicator_id: "m_no_effect", side: "misconception", description: "认为修改原对象不会影响副本" },
	],
	evidence_groups: [
		{ group_id: "g_assign", purpose: "required_correct_understanding", indicator_ids: ["c_assign"], matching: "any" },
		{ group_id: "g_copy", purpose: "required_correct_understanding", indicator_ids: ["c_copy"], matching: "any" },
		{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_independent", "m_no_effect"], matching: "all" },
	],
};

const ANSWER_TEXT = "赋值只是让另一个名字指向同一个对象，修改其中一个会影响另一个；复制会创建新的对象。";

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

let scoringMode: "correct" | "misconception" = "correct";

function observations(): Array<Record<string, unknown>> {
	if (scoringMode === "misconception") {
		return [
			{ indicator_id: "c_assign", judgment: "not_observed", form: "not_observed" },
			{ indicator_id: "c_copy", judgment: "not_observed", form: "not_observed" },
			{ indicator_id: "m_independent", judgment: "supported", form: "verbatim_quote", quote: "赋值会复制出一份新对象" },
			{ indicator_id: "m_no_effect", judgment: "supported", form: "verbatim_quote", quote: "修改其中一个不会影响另一个" },
		];
	}
	return [
		{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
		{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制会创建新的对象" },
		{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_no_effect", judgment: "not_observed", form: "not_observed" },
	];
}

function assessmentPayload(hasPlan: boolean): Record<string, unknown> {
	const bad = scoringMode === "misconception";
	return {
		result: bad ? "incorrect" : "correct",
		feedback: bad ? "回答与目标概念相反。" : "回答正确。",
		criteria: [{ criterion_id: "c1", judgment: bad ? "not_met" : "met", explanation: "说明" }],
		// Only a question with a frozen plan accepts this field.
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
		if (child.exitCode !== null) throw new Error("server exited before readiness");
		try {
			if ((await request("/health")).ok) return;
		} catch { /* lazy */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("server readiness timeout");
}

async function stopServer(): Promise<void> {
	if (!child || child.exitCode !== null) return;
	const exited = new Promise<void>((yes) => child.once("exit", () => yes()));
	child.kill();
	await exited;
}

async function seedLearner(): Promise<string> {
	const store = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/profile-store.ts")).href;
	const types = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/types.ts")).href;
	const script = `
import { mutateProfile, recordEventAndUpdateProfile, loadProfile } from ${JSON.stringify(store)};
import { createLearningEvent } from ${JSON.stringify(types)};
const dir = process.env.SEED_DIR;
const conceptId = ${JSON.stringify(CONCEPT)};
await mutateProfile(dir, (profile) => {
	profile.knowledge_states = [{
		concept_id: conceptId, concept_name: "Python 变量赋值与复制", domain: "python",
		course_id: process.env.SEED_COURSE, mastery: 0.4, confidence: 0.5, stability: 0.2,
		evidence_ids: [], diagnosis: "", next_actions: [], origin: "derived", state_label: "misconception",
	}];
	profile.misconceptions = [];
});
await recordEventAndUpdateProfile(dir, createLearningEvent(
	"default", "concept_explained",
	{ concept_ids: [conceptId], session_id: "seed_b2b2" },
	{ concept: conceptId },
	{ misconception_candidates: [${JSON.stringify(DESCRIPTION)}] },
));
const profile = await loadProfile(dir);
process.stdout.write(JSON.stringify(profile.misconceptions.map((item) => item.misconception_id)));
`;
	const { stdout } = await execFileAsync(process.execPath, [
		"--import", "tsx", "--input-type=module", "-e", script,
	], {
		cwd: process.cwd(),
		timeout: 90_000,
		env: { ...process.env, SEED_DIR: join(home, "data", "learner"), SEED_COURSE: courseId },
	});
	return (JSON.parse(stdout) as string[])[0]!;
}

function recordPath(): string {
	return join(home, "data", "learning", `${sessionId}.json`);
}

async function readRecord(): Promise<Record<string, any>> {
	return JSON.parse(await readFile(recordPath(), "utf-8")) as Record<string, any>;
}

async function readProfile(): Promise<Record<string, any>> {
	return JSON.parse(await readFile(join(home, "data", "learner", "profile.json"), "utf-8")) as Record<string, any>;
}

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "inno-b2b2-e2e-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			const isVerification = body.includes("本次针对性验证");
			const isScoring = body.includes("评分助手");
			const payload = isScoring
				? assessmentPayload(body.includes("<<<DIAGNOSTIC_PLAN"))
				: isVerification
					? { ...QUESTION_REPLY, diagnostic_plan_proposal: PLAN_PROPOSAL }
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
	const course = await post("/api/courses", { title: "E5.2-B2-B2" });
	expect(course.status).toBe(201);
	courseId = ((await course.json()) as { course_id: string }).course_id;
	const plan = await post(`/api/courses/${courseId}/plans`, {
		title: "B2-B2 计划",
		status: "active",
		stages: [{ title: "基础", tasks: [{ title: "读材料" }] }],
	});
	expect([200, 201]).toContain(plan.status);
	const taskId = ((await plan.json()) as { tasks: Array<{ task_id: string }> }).tasks[0]!.task_id;
	const started = await post(`/api/courses/${courseId}/learning/start`, { task_id: taskId, request_id: "req_b2b2_start" });
	expect([200, 201]).toContain(started.status);
	sessionId = ((await started.json()) as { session: { session_id: string } }).session.session_id;

	await stopServer();
	misconceptionId = await seedLearner();
	await startServer();
}, 240_000);

afterAll(async () => {
	await stopServer();
	if (provider) {
		provider.closeAllConnections();
		await new Promise<void>((yes) => provider.close(() => yes()));
	}
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("inno-b2b2-e2e-")) {
		await rm(home, { recursive: true, force: true });
	}
}, 30_000);

describe("E5.2-B2-B2 full production chain", () => {
	it("teaching → offer → verification question with a frozen plan", async () => {
		const init = await post(`/api/sessions/${sessionId}/learning`, {});
		expect(init.status).toBe(200);
		profileBefore = await readProfile();

		const taught = await post("/api/chat/stream", {
			prompt: "请针对这条误区做一次针对性讲解。",
			sessionId,
			course_id: courseId,
			knowledge_mode: "model_knowledge",
			clientRequestId: "req_b2b2_teach",
			learning_action: {
				concept_id: CONCEPT,
				action: "learn",
				reason_code: "active_misconception",
				course_id: courseId,
				misconception_id: misconceptionId,
			},
		});
		expect(taught.status).toBe(200);
		expect(await taught.text()).toContain('"type":"done"');

		const offerResponse = await get(`/api/sessions/${sessionId}/learning/repair-target`);
		expect(offerResponse.status).toBe(200);
		const offer = ((await offerResponse.json()) as {
			offer: { offer_id: string; misconception_id: string; description: string } | null;
		}).offer;
		expect(offer).not.toBeNull();
		expect(offer!.misconception_id).toBe(misconceptionId);
		expect(offer!.description).toBe(DESCRIPTION);
		offerId = offer!.offer_id;

		const accepted = await post(`/api/sessions/${sessionId}/learning/repair-target`, { teaching_offer_id: offerId });
		expect(accepted.status).toBe(200);

		const generated = await post(`/api/sessions/${sessionId}/learning/questions/generate`, {
			concept: "Python 变量赋值与复制",
			concept_id: CONCEPT,
			request_id: "req_b2b2_question",
			expected_revision: 1,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: offerId,
		});
		expect(generated.status).toBe(200);
		const body = await generated.json() as {
			question: { question_id: string; question_version: string; verification?: { description: string } };
			checkpoint: { revision: number };
		};
		questionId = body.question.question_id;
		questionVersion = body.question.question_version;
		expect(body.question.verification).toEqual({ description: DESCRIPTION });
		// The plan never leaves the server.
		expect(JSON.stringify(body.question)).not.toContain("diagnostic_plan");

		const record = await readRecord();
		const frozen = record.questions[0];
		expect(frozen.repair_target.misconception_id).toBe(misconceptionId);
		expect(frozen.diagnostic_plan.misconception_id).toBe(misconceptionId);
		expect(frozen.diagnostic_plan.target_description_snapshot).toBe(DESCRIPTION);
		expect(frozen.diagnostic_plan.question_id).toBe(questionId);
		expect(frozen.diagnostic_plan.question_kind).toBe(frozen.kind);
	}, 120_000);

	it("answer → one scoring call → dual-track assessment → public projection", async () => {
		const saved = await post(`/api/sessions/${sessionId}/learning/attempts`, {
			attempt_id: "att_b2b2",
			question_id: questionId,
			question_version: questionVersion,
			expected_revision: 2,
			answer: ANSWER_TEXT,
		});
		expect(saved.status).toBe(200);
		const savedBody = await saved.json() as { checkpoint: { revision: number } };

		const recordBefore = await readRecord();
		expect(recordBefore.attempts[0].question.diagnostic_plan).toEqual(recordBefore.questions[0].diagnostic_plan);

		scoringMode = "correct";
		const evaluated = await post(`/api/sessions/${sessionId}/learning/attempts/att_b2b2/evaluate`, {
			revision: savedBody.checkpoint.revision,
		});
		expect(evaluated.status).toBe(200);
		const body = await evaluated.json() as {
			assessment: { result: string; score: number; feedback: string };
			diagnosis?: { verdict: string; learner_summary: string };
			checkpoint: { revision: number };
		};
		expect(body.assessment.result).toBe("correct");
		expect(body.diagnosis?.verdict).toBe("correct_understanding");
		expect(Object.keys(body.diagnosis!).sort()).toEqual(["learner_summary", "verdict"]);

		const record = await readRecord();
		const attempt = record.attempts[0];
		expect(attempt.progress.stage).toBe("evaluated");
		expect(attempt.progress.assessment.diagnosis.verdict).toBe("correct_understanding");
		expect(attempt.progress.assessment.diagnosis.answer_sha256).toMatch(/^[0-9a-f]{64}$/);
		expect(attempt.progress.assessment.diagnosis.attempt_id).toBe("att_b2b2");
		expect(attempt.progress.assessment.diagnosis.misconception_id).toBe(misconceptionId);
	}, 120_000);

	it("finalize records evidence without carrying the diagnosis (B3 isolation)", async () => {
		const state = await (await get(`/api/sessions/${sessionId}/learning`)).json() as {
			checkpoint: { revision: number };
		};
		const finalized = await post(`/api/sessions/${sessionId}/learning/attempts/att_b2b2/finalize`, {
			revision: state.checkpoint.revision,
		});
		expect(finalized.status).toBe(200);

		const record = await readRecord();
		const attempt = record.attempts[0];
		expect(attempt.progress.stage).toBe("completed");
		expect(attempt.progress.assessment.diagnosis.verdict).toBe("correct_understanding");
		const evidence = attempt.progress.event.evidence;
		expect(Object.prototype.hasOwnProperty.call(evidence, "misconception_id")).toBe(false);
		expect(evidence.result).toBe("correct");

		const profileAfter = await readProfile();
		const before = profileBefore.misconceptions.find((item: any) => item.misconception_id === misconceptionId);
		const after = profileAfter.misconceptions.find((item: any) => item.misconception_id === misconceptionId);
		expect(after.status).toBe(before.status);
		expect(after.status).toBe("active");
	}, 120_000);

	it("reload and replay keep the same diagnosis without a second model call", async () => {
		const state = await (await get(`/api/sessions/${sessionId}/learning`)).json() as {
			attempts: Array<{ stage: string; diagnosis?: { verdict: string } }>;
			checkpoint: { revision: number };
		};
		expect(state.attempts[0]!.diagnosis?.verdict).toBe("correct_understanding");
		const serialized = JSON.stringify(state);
		expect(serialized).not.toContain("answer_sha256");
		expect(serialized).not.toContain("c_assign");
		expect(serialized).not.toContain("diagnostic_plan");

		const replay = await post(`/api/sessions/${sessionId}/learning/attempts/att_b2b2/evaluate`, {
			revision: state.checkpoint.revision,
		});
		expect(replay.status).toBe(200);
		expect(((await replay.json()) as { replayed: boolean }).replayed).toBe(true);
	}, 120_000);

	it("a second verification question is isolated from the first attempt's diagnosis", async () => {
		// A new session on the same course: its own question and its own diagnosis.
		const plan = await post(`/api/courses/${courseId}/plans`, {
			title: "第二题",
			status: "active",
			stages: [{ title: "基础", tasks: [{ title: "读第二段材料" }] }],
		});
		expect([200, 201]).toContain(plan.status);
		const taskId = ((await plan.json()) as { tasks: Array<{ task_id: string }> }).tasks[0]!.task_id;
		const started = await post(`/api/courses/${courseId}/learning/start`, { task_id: taskId, request_id: "req_b2b2_second" });
		const second = ((await started.json()) as { session: { session_id: string } }).session.session_id;
		await post(`/api/sessions/${second}/learning`, {});

		// No offer exists yet in the new session, so this stays an ordinary question.
		const ordinary = await post(`/api/sessions/${second}/learning/questions/generate`, {
			concept: "Python 变量赋值与复制",
			concept_id: CONCEPT,
			request_id: "req_b2b2_ordinary",
			expected_revision: 1,
			allow_model_fallback: true,
		});
		expect(ordinary.status).toBe(200);
		const ordinaryBody = await ordinary.json() as {
			question: { question_id: string; question_version: string };
			checkpoint: { revision: number };
		};
		expect(JSON.stringify(ordinaryBody.question)).not.toContain("verification");

		const saved = await post(`/api/sessions/${second}/learning/attempts`, {
			attempt_id: "att_second",
			question_id: ordinaryBody.question.question_id,
			question_version: ordinaryBody.question.question_version,
			expected_revision: ordinaryBody.checkpoint.revision,
			answer: ANSWER_TEXT,
		});
		expect(saved.status).toBe(200);
		const savedBody = await saved.json() as { checkpoint: { revision: number } };

		scoringMode = "correct";
		const evaluated = await post(`/api/sessions/${second}/learning/attempts/att_second/evaluate`, {
			revision: savedBody.checkpoint.revision,
		});
		expect(evaluated.status).toBe(200);
		const body = await evaluated.json() as { assessment: { result: string }; diagnosis?: unknown };
		expect(body.assessment.result).toBe("correct");
		expect(body.diagnosis).toBeUndefined();
	}, 120_000);

	it("a misconception answer produces misconception_present and never resolves the target", async () => {
		const plan = await post(`/api/courses/${courseId}/plans`, {
			title: "第三题",
			status: "active",
			stages: [{ title: "基础", tasks: [{ title: "读第三段材料" }] }],
		});
		expect([200, 201]).toContain(plan.status);
		const taskId = ((await plan.json()) as { tasks: Array<{ task_id: string }> }).tasks[0]!.task_id;
		const started = await post(`/api/courses/${courseId}/learning/start`, { task_id: taskId, request_id: "req_b2b2_third" });
		const third = ((await started.json()) as { session: { session_id: string } }).session.session_id;
		await post(`/api/sessions/${third}/learning`, {});

		const taught = await post("/api/chat/stream", {
			prompt: "请再讲一次这条误区。",
			sessionId: third,
			course_id: courseId,
			knowledge_mode: "model_knowledge",
			clientRequestId: "req_b2b2_teach_third",
			learning_action: {
				concept_id: CONCEPT,
				action: "learn",
				reason_code: "active_misconception",
				course_id: courseId,
				misconception_id: misconceptionId,
			},
		});
		expect(taught.status).toBe(200);
		await taught.text();
		const offer = ((await (await get(`/api/sessions/${third}/learning/repair-target`)).json()) as {
			offer: { offer_id: string } | null;
		}).offer;
		expect(offer).not.toBeNull();
		await post(`/api/sessions/${third}/learning/repair-target`, { teaching_offer_id: offer!.offer_id });

		const generated = await post(`/api/sessions/${third}/learning/questions/generate`, {
			concept: "Python 变量赋值与复制",
			concept_id: CONCEPT,
			request_id: "req_b2b2_third_q",
			expected_revision: 1,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: offer!.offer_id,
		});
		expect(generated.status).toBe(200);
		const question = await generated.json() as {
			question: { question_id: string; question_version: string };
			checkpoint: { revision: number };
		};
		const answer = "赋值会复制出一份新对象，所以修改其中一个不会影响另一个，两个变量互不影响。";
		const saved = await post(`/api/sessions/${third}/learning/attempts`, {
			attempt_id: "att_third",
			question_id: question.question.question_id,
			question_version: question.question.question_version,
			expected_revision: question.checkpoint.revision,
			answer,
		});
		expect(saved.status).toBe(200);
		const savedBody = await saved.json() as { checkpoint: { revision: number } };

		scoringMode = "misconception";
		const evaluated = await post(`/api/sessions/${third}/learning/attempts/att_third/evaluate`, {
			revision: savedBody.checkpoint.revision,
		});
		expect(evaluated.status).toBe(200);
		const body = await evaluated.json() as {
			assessment: { result: string };
			diagnosis?: { verdict: string };
		};
		expect(body.assessment.result).toBe("incorrect");
		expect(body.diagnosis?.verdict).toBe("misconception_present");
		scoringMode = "correct";

		const profile = await readProfile();
		const target = profile.misconceptions.find((item: any) => item.misconception_id === misconceptionId);
		expect(target.status).toBe("active");
	}, 180_000);
});

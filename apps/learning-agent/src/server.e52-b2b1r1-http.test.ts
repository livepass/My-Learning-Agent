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
 * E5.2-B2-B1-R1 (F02) — real HTTP: a malformed per-indicator observation must
 * fail the evaluation in a controlled way.
 *
 * Proves at the HTTP boundary what the unit tests prove in-process:
 *   422 invalid_assessment, attempt stage evaluation_failed, the saved answer
 *   still there, no partial diagnosis, no learning evidence, one attempt row,
 *   and a legal retry then succeeds.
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

const CONCEPT = "concept_assign";
const DESCRIPTION = "认为赋值会创建与原对象完全独立的副本";

const QUESTION_REPLY = {
	prompt: "请解释 Python 中赋值与复制的区别。",
	kind: "application",
	reference_answer: "赋值绑定名字到同一对象，复制创建新对象。",
	rubric: [{ criterion_id: "c1", description: "指出赋值不复制对象", weight: 1 }],
	hints: ["想想两个名字指向什么"],
};

const ANSWER_TEXT = "赋值只是让另一个名字指向同一个对象，修改其中一个会影响另一个；复制会创建新的对象。";

const VALID_OBSERVATIONS = [
	{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
	{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制会创建新的对象" },
	{ indicator_id: "c_alias", judgment: "supported", form: "verbatim_quote", quote: "修改其中一个会影响另一个" },
	{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed" },
];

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

/** Which per-indicator payload the scoring branch returns next. */
let scoringMode: "valid" | "injected_field" | "injected_verdict" = "valid";

function assessmentPayload(): Record<string, unknown> {
	const observations = scoringMode === "valid"
		? VALID_OBSERVATIONS
		: scoringMode === "injected_field"
			? [{ ...VALID_OBSERVATIONS[0], misconception_id: "another_target" }, ...VALID_OBSERVATIONS.slice(1)]
			: [{ ...VALID_OBSERVATIONS[0], verdict: "correct_understanding" }, ...VALID_OBSERVATIONS.slice(1)];
	return {
		result: "correct",
		feedback: "回答正确。",
		criteria: [{ criterion_id: "c1", judgment: "met", explanation: "说明了指向同一对象" }],
		diagnostic_observations: { judgments: observations },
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
		if (child.exitCode !== null) throw new Error("R1 server exited before readiness");
		try {
			if ((await request("/health")).ok) return;
		} catch { /* lazy bootstrap */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("R1 server readiness timeout");
}

async function stopServer(): Promise<void> {
	if (!child || child.exitCode !== null) return;
	const exited = new Promise<void>((yes) => child.once("exit", () => yes()));
	child.kill();
	await exited;
}

/** Seed one trusted misconception through the production L1 write path. */
async function seedLearnerStore(): Promise<string> {
	const store = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/profile-store.ts")).href;
	const types = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/types.ts")).href;
	const script = `
import { mutateProfile, recordEventAndUpdateProfile, loadProfile } from ${JSON.stringify(store)};
import { createLearningEvent } from ${JSON.stringify(types)};
const dir = process.env.SEED_DIR;
const courseId = process.env.SEED_COURSE;
const conceptId = ${JSON.stringify(CONCEPT)};
await mutateProfile(dir, (profile) => {
	profile.knowledge_states = [{
		concept_id: conceptId, concept_name: "Python 变量赋值与复制", domain: "python", course_id: courseId,
		mastery: 0.4, confidence: 0.5, stability: 0.2, evidence_ids: [],
		diagnosis: "", next_actions: [], origin: "derived", state_label: "misconception",
	}];
	profile.misconceptions = [];
});
await recordEventAndUpdateProfile(dir, createLearningEvent(
	"default", "concept_explained",
	{ concept_ids: [conceptId], session_id: "seed_r1" },
	{ concept: conceptId },
	{ misconception_candidates: [${JSON.stringify(DESCRIPTION)}] },
));
const profile = await loadProfile(dir);
process.stdout.write(JSON.stringify(profile.misconceptions.map((item) => ({ id: item.misconception_id, concept: item.concept_id }))));
`;
	const { stdout } = await execFileAsync(process.execPath, [
		"--import", "tsx", "--input-type=module", "-e", script,
	], {
		cwd: process.cwd(),
		timeout: 90_000,
		env: { ...process.env, SEED_DIR: join(home, "data", "learner"), SEED_COURSE: courseId },
	});
	const seeded = JSON.parse(stdout) as Array<{ id: string; concept: string }>;
	return seeded.find((item) => item.concept === CONCEPT)!.id;
}

function recordPath(): string {
	return join(home, "data", "learning", `${sessionId}.json`);
}

async function readRecord(): Promise<Record<string, any>> {
	return JSON.parse(await readFile(recordPath(), "utf-8")) as Record<string, any>;
}

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "inno-b2b1r1-http-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			const isVerification = body.includes("本次针对性验证");
			const isScoring = body.includes("评分助手");
			const payload = isScoring
				? assessmentPayload()
				: isVerification
					? { ...QUESTION_REPLY, diagnostic_plan_proposal: DIAGNOSTIC_PLAN_PROPOSAL }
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
	const course = await post("/api/courses", { title: "E5.2-B2-B1-R1" });
	expect(course.status).toBe(201);
	courseId = ((await course.json()) as { course_id: string }).course_id;

	const plan = await post(`/api/courses/${courseId}/plans`, {
		title: "R1 计划",
		status: "active",
		stages: [{ title: "基础", tasks: [{ title: "读一段材料" }] }],
	});
	expect([200, 201]).toContain(plan.status);
	const taskId = ((await plan.json()) as { tasks: Array<{ task_id: string }> }).tasks[0]!.task_id;
	const started = await post(`/api/courses/${courseId}/learning/start`, { task_id: taskId, request_id: "req_r1_start" });
	expect([200, 201]).toContain(started.status);
	sessionId = ((await started.json()) as { session: { session_id: string } }).session.session_id;

	await stopServer();
	misconceptionId = await seedLearnerStore();
	await startServer();

	// Teach → offer → accept → verification question.
	const taught = await post("/api/chat/stream", {
		prompt: "请针对这条误区做一次针对性讲解。",
		sessionId,
		course_id: courseId,
		knowledge_mode: "model_knowledge",
		clientRequestId: "req_r1_teach",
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
	offerId = offer!.offer_id;

	const accepted = await post(`/api/sessions/${sessionId}/learning/repair-target`, { teaching_offer_id: offerId });
	expect(accepted.status).toBe(200);

	const generated = await post(`/api/sessions/${sessionId}/learning/questions/generate`, {
		concept: "Python 变量赋值与复制",
		concept_id: CONCEPT,
		request_id: "req_r1_question",
		expected_revision: 1,
		allow_model_fallback: true,
		intent: "misconception_verification",
		repair_offer_id: offerId,
	});
	expect(generated.status).toBe(200);
	const body = await generated.json() as {
		question: { question_id: string; question_version: string };
		checkpoint: { revision: number };
	};
	questionId = body.question.question_id;
	questionVersion = body.question.question_version;
}, 240_000);

afterAll(async () => {
	await stopServer();
	if (provider) {
		provider.closeAllConnections();
		await new Promise<void>((yes) => provider.close(() => yes()));
	}
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("inno-b2b1r1-http-")) {
		await rm(home, { recursive: true, force: true });
	}
}, 30_000);

describe("E5.2-B2-B1-R1 F02 over HTTP", () => {
	it("rejects a model-injected identity field and keeps the answer for a legal retry", async () => {
		const saved = await post(`/api/sessions/${sessionId}/learning/attempts`, {
			attempt_id: "att_r1_f02",
			question_id: questionId,
			question_version: questionVersion,
			expected_revision: 2,
			answer: ANSWER_TEXT,
		});
		expect(saved.status).toBe(200);
		const savedBody = await saved.json() as { checkpoint: { revision: number } };

		scoringMode = "injected_field";
		const failed = await post(`/api/sessions/${sessionId}/learning/attempts/att_r1_f02/evaluate`, {
			revision: savedBody.checkpoint.revision,
		});
		expect(failed.status).toBe(422);
		expect(await failed.json()).toMatchObject({ error: "invalid_assessment" });

		const afterFailure = await readRecord();
		const attempt = (afterFailure.attempts as Array<Record<string, any>>)[0]!;
		expect(attempt.answer).toBe(ANSWER_TEXT);
		expect(attempt.progress.stage).toBe("evaluation_failed");
		expect(attempt.progress.assessment).toBeUndefined();
		expect(afterFailure.attempts).toHaveLength(1);
		// No learning evidence was written for the failed attempt.
		const publicState = await (await get(`/api/sessions/${sessionId}/learning`)).json() as {
			attempts: Array<{ stage: string; assessment?: unknown; diagnosis?: unknown }>;
		};
		expect(publicState.attempts[0]!.stage).toBe("evaluation_failed");
		expect(publicState.attempts[0]!.assessment).toBeUndefined();
		expect(publicState.attempts[0]!.diagnosis).toBeUndefined();

		scoringMode = "valid";
		// The failure advanced the checkpoint; retry against its current revision.
		const beforeRetry = await (await get(`/api/sessions/${sessionId}/learning`)).json() as {
			checkpoint: { revision: number };
		};
		const retried = await post(`/api/sessions/${sessionId}/learning/attempts/att_r1_f02/evaluate`, {
			revision: beforeRetry.checkpoint.revision,
			retry: true,
		});
		expect(retried.status).toBe(200);
		const retriedBody = await retried.json() as {
			assessment: { result: string };
			// The public contract puts the diagnosis beside the assessment.
			diagnosis?: { verdict: string; learner_summary: string };
		};
		expect(retriedBody.assessment.result).toBe("correct");
		expect(retriedBody.diagnosis?.verdict).toBe("correct_understanding");
		// Only the verdict and wording are exposed.
		expect(Object.keys(retriedBody.diagnosis!).sort()).toEqual(["learner_summary", "verdict"]);

		const afterRetry = await readRecord();
		expect(afterRetry.attempts).toHaveLength(1);
		const evaluated = (afterRetry.attempts as Array<Record<string, any>>)[0]!;
		expect(evaluated.progress.stage).toBe("evaluated");
		expect(evaluated.progress.assessment.diagnosis.verdict).toBe("correct_understanding");
		// The saved diagnosis carries its own audit fields privately.
		expect(evaluated.progress.assessment.diagnosis.basis.incomplete_signature_support).toBe(false);
	}, 120_000);

	it("finalizes the retried attempt without leaking or duplicating anything", async () => {
		const state = await (await get(`/api/sessions/${sessionId}/learning`)).json() as {
			checkpoint: { revision: number };
			attempts: Array<{ stage: string; diagnosis?: { verdict: string } }>;
		};
		expect(state.attempts[0]!.stage).toBe("evaluated");
		expect(state.attempts[0]!.diagnosis?.verdict).toBe("correct_understanding");

		const finalized = await post(`/api/sessions/${sessionId}/learning/attempts/att_r1_f02/finalize`, {
			revision: state.checkpoint.revision,
		});
		expect(finalized.status).toBe(200);
		const body = await finalized.json() as Record<string, unknown>;
		expect(JSON.stringify(body)).not.toContain("answer_sha256");
		expect(JSON.stringify(body)).not.toContain("c_assign");

		const record = await readRecord();
		const attempt = (record.attempts as Array<Record<string, any>>).find((item) => item.attempt_id === "att_r1_f02")!;
		expect(attempt.progress.stage).toBe("completed");
		// The diagnosis survives finalization untouched, and the evidence event
		// does not inherit it (B3 isolation).
		expect(attempt.progress.assessment.diagnosis.verdict).toBe("correct_understanding");
		expect(attempt.progress.event.evidence.misconception_id).toBeUndefined();
	}, 120_000);
});

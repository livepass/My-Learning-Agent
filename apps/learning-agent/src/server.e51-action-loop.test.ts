import { spawn, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import type { LearnerProfile } from "./memory/learner/types.js";

/**
 * E5.1 end-to-end: recommendation → action → targeted practice/teaching → new
 * evidence → re-read recommendation, with two real courses.
 *
 * The only synthetic parts are the model (a local SSE fixture) and the due date
 * (edited in the fixture profile). Everything else is real: the server, course
 * bindings, B2 checkpoints, the L1 ledger and the HTTP surface the pages use.
 *
 * Two identities are deliberately in play:
 * - a course-B concept generated in a course-A session must be refused before
 *   the model call (A4 regression);
 * - the same concept reviewed through a course-B session must produce evidence
 *   attributed to course B.
 */

vi.setConfig({ testTimeout: 300_000, hookTimeout: 240_000 });

let home: string;
let port: number;
let child: ChildProcess;
let provider: Server;
const providerBodies: string[] = [];

const request = (path: string, options?: RequestInit) =>
	fetch(`http://127.0.0.1:${port}${path}`, { ...options, signal: AbortSignal.timeout(60_000) });
const post = (path: string, body?: unknown) =>
	request(path, {
		method: "POST",
		...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
	});

const QUESTION = {
	prompt: "请说明 significant 与 important 在语境上的区别，并各造一句。",
	kind: "free_recall",
	reference_answer: "significant 常指统计或程度上的显著，important 泛指重要。",
	rubric: [{ criterion_id: "c1", description: "指出语境差异", weight: 2 }],
	hints: ["先想使用场景"],
};
const ASSESSMENT = {
	result: "partial",
	feedback: "提到了部分差异，但例句没有体现统计语境。",
	criteria: [{ criterion_id: "c1", judgment: "partially_met", explanation: "差异不完整" }],
};
const ASSESSMENT_CORRECT = {
	result: "correct",
	feedback: "回答完整，指出了语境差异。",
	criteria: [{ criterion_id: "c1", judgment: "met", explanation: "差异完整" }],
};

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
		if (child.exitCode !== null) throw new Error("E5.1 server exited before readiness");
		try { if ((await request("/health")).ok) return; } catch { /* lazy bootstrap */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("E5.1 server readiness timeout");
}

async function stopServer(): Promise<void> {
	if (!child || child.exitCode !== null) return;
	const exited = new Promise<void>((yes) => child.once("exit", () => yes()));
	child.kill();
	await exited;
}

beforeAll(async () => {
	home = await mkdtemp(join(tmpdir(), "inno-e51-loop-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			providerBodies.push(body);
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			// C1 validates the kind against the request, so the fixture honours
			// the requested kind exactly as a real model is instructed to.
			const requestedKind = body.includes("题目类型必须是 application")
				? "application"
				: body.includes("题目类型必须是 transfer") ? "transfer" : "free_recall";
			const answer = body.includes("judgment")
				? (body.includes("G3-首次作答") ? ASSESSMENT_CORRECT : ASSESSMENT)
				: { ...QUESTION, kind: requestedKind };
			const json = JSON.stringify(answer);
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
}, 240_000);

afterAll(async () => {
	await stopServer();
	if (provider) {
		provider.closeAllConnections();
		await new Promise<void>((yes) => provider.close(() => yes()));
	}
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("inno-e51-loop-")) {
		await rm(home, { recursive: true, force: true });
	}
}, 30_000);

interface CourseBody { course_id: string; title: string; status: string }
interface StartBody { session: { session_id: string }; course: { course_id: string } }
interface LearningView {
	checkpoint: {
		revision: number;
		step: string;
		question?: { question_id: string; concept_id: string; review?: true };
		last_completed_attempt_id?: string;
	};
	questions: Array<{ question_id: string; concept_id: string; review?: true; kind: string }>;
}
interface RecommendationView {
	as_of: string;
	concept_id?: string;
	recommendations: Array<{
		concept_id: string;
		course_id?: string;
		action: string;
		reason_code: string;
		suggested_kind?: string;
		also_matches: string[];
		evidence_basis: { evidence_count: number; review_due_at?: string };
	}>;
}

let english: CourseBody;
let math: CourseBody;
let englishSession: string;
let mathSession: string;
let conceptId: string;
let originRevision: number;

async function learning(sessionId: string): Promise<LearningView> {
	const response = await request(`/api/sessions/${sessionId}/learning`);
	expect(response.status).toBe(200);
	return response.json() as Promise<LearningView>;
}

async function profile(): Promise<LearnerProfile> {
	const response = await request("/api/learner/profile");
	expect(response.status).toBe(200);
	return response.json() as Promise<LearnerProfile>;
}

async function actionContext(body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
	const response = await post("/api/learner/action-context", body);
	return { status: response.status, body: await response.json() as Record<string, unknown> };
}

async function recommendations(): Promise<RecommendationView> {
	const response = await request(`/api/learner/recommendations?concept_id=${encodeURIComponent(conceptId)}`);
	expect(response.status).toBe(200);
	return response.json() as Promise<RecommendationView>;
}

async function evidenceEvents(): Promise<Array<{ concept_id?: string; course_id?: string; learning_attempt?: { attempt_id?: string } }>> {
	const text = await readFile(join(home, "data", "learner", "events.jsonl"), "utf-8").catch(() => "");
	return text.split("\n").filter((line) => line.trim()).flatMap((line) => {
		try {
			const event = JSON.parse(line) as { evidence?: { concept_id?: string; course_id?: string; learning_attempt?: { attempt_id?: string } } };
			return event.evidence ? [event.evidence] : [];
		} catch {
			return [];
		}
	});
}

async function editProfile(mutate: (profile: LearnerProfile) => void): Promise<void> {
	const path = join(home, "data", "learner", "profile.json");
	const current = JSON.parse(await readFile(path, "utf-8")) as LearnerProfile;
	mutate(current);
	await writeFile(path, `${JSON.stringify(current, null, 2)}\n`, "utf-8");
}

it("creates two courses and one free learning session in each", async () => {
	const createdEnglish = await post("/api/courses", { title: "英语同义替换" });
	expect(createdEnglish.status).toBe(201);
	english = await createdEnglish.json() as CourseBody;
	const createdMath = await post("/api/courses", { title: "高等数学" });
	expect(createdMath.status).toBe(201);
	math = await createdMath.json() as CourseBody;
	expect(english.course_id).not.toBe(math.course_id);

	const startedEnglish = await post(`/api/courses/${english.course_id}/learning/start`, { request_id: "e51_english" });
	expect(startedEnglish.status).toBe(201);
	englishSession = (await startedEnglish.json() as StartBody).session.session_id;
	const startedMath = await post(`/api/courses/${math.course_id}/learning/start`, { request_id: "e51_math" });
	expect(startedMath.status).toBe(201);
	mathSession = (await startedMath.json() as StartBody).session.session_id;
	expect(englishSession).not.toBe(mathSession);
});

it("records the first formal evidence inside course B", async () => {
	const generated = await post(`/api/sessions/${englishSession}/learning/questions/generate`, {
		concept: "significant 与 important 的语境区别",
		request_id: "e51_origin",
		expected_revision: 1,
		allow_model_fallback: true,
	});
	expect(generated.status).toBe(200);
	const body = await generated.json() as LearningView & { question: { question_id: string; concept_id: string } };
	conceptId = body.question.concept_id;
	originRevision = body.checkpoint.revision;

	const saved = await post(`/api/sessions/${englishSession}/learning/attempts`, {
		attempt_id: "e51_origin_attempt",
		question_id: body.question.question_id,
		question_version: "1",
		expected_revision: originRevision,
		answer: "significant 强调统计显著，important 只是重要。",
	});
	expect(saved.status).toBe(200);
	const savedRevision = (await saved.json() as { checkpoint: { revision: number } }).checkpoint.revision;
	const evaluated = await post(`/api/sessions/${englishSession}/learning/attempts/e51_origin_attempt/evaluate`, {
		revision: savedRevision,
	});
	expect(evaluated.status).toBe(200);
	const evaluatedRevision = (await evaluated.json() as { checkpoint: { revision: number } }).checkpoint.revision;
	const finalized = await post(`/api/sessions/${englishSession}/learning/attempts/e51_origin_attempt/finalize`, {
		revision: evaluatedRevision,
	});
	expect(finalized.status).toBe(200);

	const evidence = await evidenceEvents();
	expect(evidence).toHaveLength(1);
	expect(evidence[0]).toMatchObject({ concept_id: conceptId, course_id: english.course_id });
});

it("carries the course into the recommendation and refuses a cross-course action", async () => {
	await editProfile((current) => {
		const state = current.knowledge_states.find((item) => item.concept_id === conceptId);
		expect(state).toBeDefined();
		state!.review_due_at = "2026-01-01T00:00:00.000Z";
		state!.state_label = "review_due";
	});

	const advice = await recommendations();
	expect(advice.recommendations[0]).toMatchObject({
		concept_id: conceptId,
		action: "review",
		reason_code: "review_due",
		course_id: english.course_id,
	});
	expect(advice.recommendations[0].concept_id).toBe(conceptId);
	expect(advice.concept_id).toBe(conceptId);

	// The confirmation screen agrees with the recommendation…
	const ok = await actionContext({
		concept_id: conceptId,
		action: "review",
		reason_code: "review_due",
		course_id: english.course_id,
	});
	expect(ok.status).toBe(200);
	expect(ok.body).toMatchObject({ status: "ok", course: { course_id: english.course_id, title: "英语同义替换" } });

	// …and refuses a different course instead of guessing one.
	const wrongCourse = await actionContext({
		concept_id: conceptId,
		action: "review",
		reason_code: "review_due",
		course_id: math.course_id,
	});
	expect(wrongCourse.body).toMatchObject({ status: "rejected", code: "concept_course_mismatch" });

	// A4 regression: the same concept cannot be asked in the course-A session.
	const crossed = await post(`/api/sessions/${mathSession}/learning/questions/generate`, {
		concept: "significant 与 important 的语境区别",
		concept_id: conceptId,
		request_id: "e51_cross_course",
		expected_revision: 1,
		allow_model_fallback: true,
		intent: "review",
	});
	expect(crossed.status).toBe(409);
	expect(await crossed.json()).toMatchObject({ error: "concept_course_mismatch" });
	// Nothing was written into the wrong course.
	expect((await learning(mathSession)).questions).toHaveLength(0);
});

it("completes the due review in course B and attributes the new evidence to B", async () => {
	const before = await learning(englishSession);
	const generated = await post(`/api/sessions/${englishSession}/learning/questions/generate`, {
		concept: "significant 与 important 的语境区别",
		concept_id: conceptId,
		kind: "free_recall",
		request_id: "e51_review",
		expected_revision: before.checkpoint.revision,
		allow_model_fallback: true,
		after_attempt_id: "e51_origin_attempt",
		intent: "review",
	});
	expect(generated.status).toBe(200);
	const body = await generated.json() as LearningView & { question: { question_id: string; review?: true } };
	expect(body.question.review).toBe(true);

	const saved = await post(`/api/sessions/${englishSession}/learning/attempts`, {
		attempt_id: "e51_review_attempt",
		question_id: body.question.question_id,
		question_version: "1",
		expected_revision: body.checkpoint.revision,
		answer: "复习：significant 多用于统计显著，important 泛指重要。",
	});
	expect(saved.status).toBe(200);
	const savedRevision = (await saved.json() as { checkpoint: { revision: number } }).checkpoint.revision;
	const evaluated = await post(`/api/sessions/${englishSession}/learning/attempts/e51_review_attempt/evaluate`, {
		revision: savedRevision,
	});
	expect(evaluated.status).toBe(200);
	const evaluatedRevision = (await evaluated.json() as { checkpoint: { revision: number } }).checkpoint.revision;
	const finalized = await post(`/api/sessions/${englishSession}/learning/attempts/e51_review_attempt/finalize`, {
		revision: evaluatedRevision,
	});
	expect(finalized.status).toBe(200);

	const evidence = await evidenceEvents();
	expect(evidence).toHaveLength(2);
	expect(evidence[1]).toMatchObject({
		concept_id: conceptId,
		course_id: english.course_id,
		learning_attempt: { attempt_id: "e51_review_attempt" },
	});
	// Course A never received any of it.
	expect((await learning(mathSession)).questions).toHaveLength(0);

	// The state and the next recommendation are re-derived, not assumed.
	const current = (await profile()).knowledge_states.find((item) => item.concept_id === conceptId)!;
	expect(current.course_id).toBe(english.course_id);
	expect(current.evidence_ids.length).toBeGreaterThanOrEqual(2);
	const after = await recommendations();
	expect(after.recommendations[0]?.reason_code).not.toBe("review_due");
});

it("injects the verified course, concept and misconception into the teaching turn", async () => {
	await editProfile((current) => {
		current.misconceptions = [{
			misconception_id: "misc_significant",
			concept_id: conceptId,
			description: "把 significant 当成 important 的同义强调，忽略统计显著性语境",
			status: "active",
			severity: 0.8,
			confidence: 0.6,
			first_seen_at: "2026-11-01T00:00:00.000Z",
			last_seen_at: "2026-11-20T00:00:00.000Z",
			evidence_ids: [],
			repair_strategy: "对比语境",
		}];
	});

	const learn = await actionContext({
		concept_id: conceptId,
		action: "learn",
		reason_code: "active_misconception",
		course_id: english.course_id,
	});
	expect(learn.body).toMatchObject({
		status: "ok",
		course: { course_id: english.course_id },
		misconceptions: [{ description: "把 significant 当成 important 的同义强调，忽略统计显著性语境" }],
	});

	const bodiesBefore = providerBodies.length;
	// A plain course turn first: it must carry the normal course context but no
	// recommendation-action block, so the comparison is against the real
	// baseline rather than an assumption.
	const plain = await post("/api/chat/stream", {
		prompt: "先用自己的话讲讲 significant 和 important 的区别。",
		sessionId: englishSession,
		course_id: english.course_id,
		knowledge_mode: "model_knowledge",
		clientRequestId: "e51_chat_plain",
	});
	expect(plain.status).toBe(200);
	await plain.text();
	const plainBody = providerBodies.slice(bodiesBefore).join("\n");
	expect(plainBody).not.toContain("本次学习行动");

	const actionBodiesBefore = providerBodies.length;
	const streamed = await post("/api/chat/stream", {
		prompt: "请针对「significant 与 important 的语境区别」做一次针对性学习。",
		sessionId: englishSession,
		course_id: english.course_id,
		knowledge_mode: "model_knowledge",
		clientRequestId: "e51_chat_action",
		learning_action: {
			concept_id: conceptId,
			action: "learn",
			reason_code: "active_misconception",
			course_id: english.course_id,
		},
	});
	expect(streamed.status).toBe(200);
	await streamed.text();

	const sent = providerBodies.slice(actionBodiesBefore).join("\n");
	expect(sent).toContain("本次学习行动");
	expect(sent).toContain(english.course_id);
	expect(sent).toContain("significant 与 important 的语境区别");
	expect(sent).toContain("把 significant 当成 important 的同义强调");
	if (process.env.E51_EVIDENCE === "1") {
		const start = sent.indexOf("## 本次学习行动");
		console.log("E51_MODEL_BLOCK", JSON.stringify(sent.slice(start, start + 900)));
		console.log("E51_PLAIN_HAS_BLOCK", plainBody.includes("本次学习行动"));
	}

	// The persisted prompt stays the learner's own words: the block is only in
	// the model-visible copy.
	const chatFile = join(home, "data", "sessions", englishSession);
	const transcript = await readFile(chatFile, "utf-8");
	expect(transcript).toContain("请针对");
	expect(transcript).not.toContain("本次学习行动");
});

it("refuses the same teaching turn when it is aimed at the other course", async () => {
	const refused = await post("/api/chat/stream", {
		prompt: "请讲一下 significant。",
		sessionId: mathSession,
		course_id: math.course_id,
		knowledge_mode: "model_knowledge",
		clientRequestId: "e51_chat_wrong_course",
		learning_action: {
			concept_id: conceptId,
			action: "learn",
			reason_code: "active_misconception",
			course_id: english.course_id,
		},
	});
	expect(refused.status).toBe(409);
	expect(await refused.json()).toMatchObject({ error: "learning_action_course_mismatch" });
});

it("refuses a learning action without an explicit session", async () => {
	const refused = await post("/api/chat", {
		prompt: "开始学习",
		learning_action: {
			concept_id: conceptId,
			action: "learn",
			reason_code: "active_misconception",
			course_id: english.course_id,
		},
	});
	expect(refused.status).toBe(400);
	expect(await refused.json()).toMatchObject({ error: "knowledge_mode_required" });
});

it("closes the weak-knowledge loop: first evidence → practice advice → application question → new evidence → re-read advice", async () => {
	// A second concept, created through the same real flow. The first answer is
	// scored correct (fixture), which leaves a `fragile` state and therefore a
	// `practice` recommendation; the second answer is partial.
	const generated = await post(`/api/sessions/${englishSession}/learning/questions/generate`, {
		concept: "increase 与 rise 的搭配区别",
		request_id: "e51_g3_origin",
		expected_revision: (await learning(englishSession)).checkpoint.revision,
		allow_model_fallback: true,
		after_attempt_id: "e51_review_attempt",
	});
	expect(generated.status).toBe(200);
	const origin = await generated.json() as LearningView & { question: { question_id: string; concept_id: string } };
	const g3Concept = origin.question.concept_id;
	expect(g3Concept).not.toBe(conceptId);

	const saved = await post(`/api/sessions/${englishSession}/learning/attempts`, {
		attempt_id: "e51_g3_first",
		question_id: origin.question.question_id,
		question_version: "1",
		expected_revision: origin.checkpoint.revision,
		answer: "G3-首次作答：increase 多指数量增长，rise 可用于价格与水位上升。",
	});
	expect(saved.status).toBe(200);
	const savedRevision = (await saved.json() as { checkpoint: { revision: number } }).checkpoint.revision;
	const evaluated = await post(`/api/sessions/${englishSession}/learning/attempts/e51_g3_first/evaluate`, { revision: savedRevision });
	expect(evaluated.status).toBe(200);
	const evaluatedRevision = (await evaluated.json() as { checkpoint: { revision: number } }).checkpoint.revision;
	expect((await post(`/api/sessions/${englishSession}/learning/attempts/e51_g3_first/finalize`, { revision: evaluatedRevision })).status).toBe(200);

	const adviceResponse = await request(`/api/learner/recommendations?concept_id=${encodeURIComponent(g3Concept)}`);
	expect(adviceResponse.status).toBe(200);
	const advice = await adviceResponse.json() as RecommendationView;
	expect(advice.recommendations[0]).toMatchObject({
		concept_id: g3Concept,
		action: "practice",
		reason_code: "fragile_evidence",
		course_id: english.course_id,
		suggested_kind: "application",
	});
	const before = advice.recommendations[0];

	const action = await actionContext({
		concept_id: g3Concept,
		action: "practice",
		reason_code: "fragile_evidence",
		course_id: english.course_id,
	});
	expect(action.body).toMatchObject({ status: "ok", recommendation: { suggested_kind: "application" } });

	// The "click" becomes an application question on the same identity.
	const practiceGenerated = await post(`/api/sessions/${englishSession}/learning/questions/generate`, {
		concept: "increase 与 rise 的搭配区别",
		concept_id: g3Concept,
		kind: "application",
		request_id: "e51_g3_practice",
		expected_revision: (await learning(englishSession)).checkpoint.revision,
		allow_model_fallback: true,
		after_attempt_id: "e51_g3_first",
	});
	expect(practiceGenerated.status).toBe(200);
	const practice = await practiceGenerated.json() as LearningView & { question: { question_id: string; kind: string } };
	expect(practice.question.kind).toBe("application");

	const practiceSaved = await post(`/api/sessions/${englishSession}/learning/attempts`, {
		attempt_id: "e51_g3_practice",
		question_id: practice.question.question_id,
		question_version: "1",
		expected_revision: practice.checkpoint.revision,
		answer: "increase 用于数量，rise 用于价格。",
	});
	expect(practiceSaved.status).toBe(200);
	const practiceSavedRevision = (await practiceSaved.json() as { checkpoint: { revision: number } }).checkpoint.revision;
	const practiceEvaluated = await post(`/api/sessions/${englishSession}/learning/attempts/e51_g3_practice/evaluate`, {
		revision: practiceSavedRevision,
	});
	expect(practiceEvaluated.status).toBe(200);
	const practiceEvaluatedRevision = (await practiceEvaluated.json() as { checkpoint: { revision: number } }).checkpoint.revision;
	expect((await post(`/api/sessions/${englishSession}/learning/attempts/e51_g3_practice/finalize`, {
		revision: practiceEvaluatedRevision,
	})).status).toBe(200);

	const g3Evidence = (await evidenceEvents()).filter((item) => item.concept_id === g3Concept);
	expect(g3Evidence).toHaveLength(2);
	expect(g3Evidence.every((item) => item.course_id === english.course_id)).toBe(true);

	// The next advice is re-derived from the new evidence, not copied from the
	// card the learner clicked.
	const afterResponse = await request(`/api/learner/recommendations?concept_id=${encodeURIComponent(g3Concept)}`);
	expect(afterResponse.status).toBe(200);
	const after = await afterResponse.json() as RecommendationView;
	const current = (await profile()).knowledge_states.find((item) => item.concept_id === g3Concept)!;
	expect(current.evidence_ids.length).toBeGreaterThanOrEqual(2);
	expect(after.recommendations[0]?.concept_id).toBe(g3Concept);
	expect(after.recommendations[0]).not.toEqual(before);
	if (process.env.E51_EVIDENCE === "1") {
		console.log("E51_G3_EVIDENCE", JSON.stringify({
			concept_id: g3Concept,
			course_id: english.course_id,
			before: {
				action: before.action,
				reason_code: before.reason_code,
				suggested_kind: before.suggested_kind,
				evidence_count: before.evidence_basis.evidence_count,
			},
			after: after.recommendations[0]
				? {
					action: after.recommendations[0].action,
					reason_code: after.recommendations[0].reason_code,
					evidence_count: after.recommendations[0].evidence_basis.evidence_count,
				}
				: null,
			state: {
				state_label: current.state_label,
				evidence_ids: current.evidence_ids.length,
			},
			evidence: g3Evidence.map((item) => ({
				concept_id: item.concept_id,
				course_id: item.course_id,
				attempt_id: item.learning_attempt?.attempt_id,
			})),
		}));
	}
});

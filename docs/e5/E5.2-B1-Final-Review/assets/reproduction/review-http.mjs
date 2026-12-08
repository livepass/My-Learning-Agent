/**
 * Independent HTTP / concurrency / provider-input review for E5.2-B1-Final.
 * Candidate: c6cf744 (B1-Final). Deterministic fixture provider only.
 *
 * Run: node --import tsx docs/e5/E5.2-B1-Final-Review/assets/reproduction/review-http.mjs
 */
import { spawn, execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const out = {};
let home, port, child, provider, courseA, courseB;
let m1, m2, m3, hist, m1Origin;
let counter = 0;
const bodies = [];
let holdNext = false, release = null, heldSignal = null, signalHeld = null;
let chatFailure = false, modelExtraId, modelMentionId;

const CA = "concept_a", CB = "concept_b", CH = "concept_hist";
const D1 = "审查M1：把浅拷贝当成深拷贝";
const D2 = "审查M2：认为赋值会复制对象";
const D3 = "审查M3：把可变默认参数当成每次新建";
const DH = "审查H：历史首条引用冒充创建来源";
const LABEL = "变量赋值与对象复制";
const ANSWER = {
	prompt: "请解释变量赋值与对象复制。", kind: "application",
	reference_answer: "赋值绑定名字，复制创建新对象。",
	rubric: [{ criterion_id: "c1", description: "说明区别", weight: 1 }], hints: [],
};
const sse = (content, finish) => JSON.stringify({
	id: "fixture", object: "chat.completion.chunk", created: 0, model: "dummy",
	choices: [{ index: 0, delta: content ? { role: "assistant", content } : {}, finish_reason: finish }],
});
const request = (path, options) => fetch(`http://127.0.0.1:${port}${path}`, { ...options, signal: AbortSignal.timeout(90_000) });
const post = (path, body) => request(path, {
	method: "POST",
	...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
});
const get = (path) => request(path);

let serverStderr = "";
async function startServer() {
	child = spawn(process.execPath, ["--import", "tsx", resolve("apps/learning-agent/src/server.ts"),
		"--home", home, "--config-dir", join(home, "config"), "--data-dir", join(home, "data"),
		"--workspace", join(home, "workspace"), "--skills-dir", join(home, "skills"), "--port", String(port)],
	{ cwd: process.cwd(), stdio: ["ignore", "ignore", "pipe"] });
	child.stderr.on("data", (chunk) => { serverStderr += String(chunk); });
	const deadline = Date.now() + 90_000;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error("review server exited");
		try { if ((await request("/health")).ok) return; } catch { /* lazy */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("review server timeout");
}
async function stopServer() {
	if (!child || child.exitCode !== null) return;
	const exited = new Promise((yes) => child.once("exit", () => yes()));
	child.kill();
	await exited;
}
async function startSession(courseId, tag) {
	counter += 1;
	const started = await post(`/api/courses/${courseId}/learning/start`, {
		task_id: null, request_id: `req_review_${counter}`,
	});
	if (![200, 201].includes(started.status)) throw new Error(`start ${started.status}: ${await started.text()}`);
	const session = (await started.json()).session.session_id;
	const init = await post(`/api/sessions/${session}/learning`, {});
	if (init.status !== 200) throw new Error(`init ${init.status}`);
	return session;
}
const readRecord = async (session) => JSON.parse(await readFile(join(home, "data", "learning", `${session}.json`), "utf8"));
async function teach(session, conceptId, courseId, miscId, tag) {
	const response = await post("/api/chat/stream", {
		prompt: "请针对这条误区讲解。", sessionId: session,
		clientRequestId: `req_teach_${tag}_${Date.now()}`,
		learning_action: { concept_id: conceptId, action: "learn", reason_code: "active_misconception", course_id: courseId, ...(miscId ? { misconception_id: miscId } : {}) },
	});
	const text = await response.text();
	return { status: response.status, done: text.includes('"type":"done"') };
}
async function getOffer(session) {
	const response = await get(`/api/sessions/${session}/learning/repair-target`);
	if (response.status !== 200) return { status: response.status, offer: null, body: null };
	const body = await response.json();
	return { status: 200, offer: body.offer, body };
}
async function accept(session, offerId, extra = {}) {
	const response = await post(`/api/sessions/${session}/learning/repair-target`, { teaching_offer_id: offerId, ...extra });
	return { status: response.status, body: await response.json() };
}
async function generate(session, conceptId, requestId, revision, offerId, extra = {}) {
	process.stderr.write(`GEN ${requestId}\n`);
	const response = await post(`/api/sessions/${session}/learning/questions/generate`, {
		concept: LABEL, concept_id: conceptId, request_id: requestId, expected_revision: revision,
		allow_model_fallback: true,
		...(offerId ? { intent: "misconception_verification", repair_offer_id: offerId } : {}),
		...extra,
	});
	return { status: response.status, body: await response.json() };
}
/**
 * Review-only edit of the on-disk projection while the server is paused in a
 * provider barrier. `mutateProfile` would contend with the server's store
 * ownership lock; the server re-reads `profile.json` on every load, so a direct
 * write is the experiment's actual input change, not a production API.
 */
async function mutateLearner(fn) {
	const file = join(home, "data", "learner", "profile.json");
	const profile = JSON.parse(await readFile(file, "utf8"));
	fn(profile);
	await writeFile(file, JSON.stringify(profile, null, 2), "utf8");
}
const genBodies = (start) => bodies.slice(start).filter((body) => body.includes("出题助手"));

try {
	home = await mkdtemp(join(tmpdir(), "e52-review-http-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			bodies.push(body);
			const generation = body.includes("出题助手");
			if (!generation && chatFailure) {
				res.writeHead(500, { "Content-Type": "text/plain" });
				res.end("fixture chat failure");
				return;
			}
			const answer = {
				...ANSWER,
				...(modelExtraId ? { misconception_id: modelExtraId } : {}),
				...(modelMentionId ? { reference_answer: `${ANSWER.reference_answer} 误称 ${modelMentionId}` } : {}),
			};
			const payload = generation ? JSON.stringify(answer) : "针对性讲解：赋值只绑定名字。";
			const write = () => {
				res.writeHead(200, { "Content-Type": "text/event-stream" });
				res.write(`data: ${sse(payload.slice(0, 120), null)}\n\n`);
				res.write(`data: ${sse(payload.slice(120), null)}\n\n`);
				res.write(`data: ${sse("", "stop")}\n\n`);
				res.end("data: [DONE]\n\n");
			};
			if (generation && holdNext) { holdNext = false; release = write; signalHeld?.(); return; }
			write();
		});
	});
	await new Promise((yes) => provider.listen(0, "127.0.0.1", yes));
	const providerPort = provider.address().port;
	const allocator = createServer();
	await new Promise((yes) => allocator.listen(0, "127.0.0.1", yes));
	port = allocator.address().port;
	await new Promise((yes) => allocator.close(() => yes()));
	await mkdir(join(home, "config"), { recursive: true });
	await writeFile(join(home, "config", "config.json"), JSON.stringify({
		providers: { fixture: { baseUrl: `http://127.0.0.1:${providerPort}`, apiKey: "fixture", models: [{ id: "dummy" }] } },
		memory: { l1Enabled: true, l2Enabled: false, l3Enabled: false },
	}));

	await startServer();
	courseA = (await (await post("/api/courses", { title: "审查课程A" })).json()).course_id;
	courseB = (await (await post("/api/courses", { title: "审查课程B" })).json()).course_id;
	await stopServer();

	const store = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/profile-store.ts")).href;
	const types = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/types.ts")).href;
	const seedScript = `
import { mutateProfile, recordEventAndUpdateProfile, loadProfile } from ${JSON.stringify(store)};
import { createLearningEvent } from ${JSON.stringify(types)};
const dir = process.env.SEED_DIR, a = process.env.COURSE_A, b = process.env.COURSE_B;
const state = (id, course, label) => ({ concept_id: id, concept_name: label, domain: "review", course_id: course,
	mastery: 0.4, confidence: 0.5, stability: 0.2, evidence_ids: [], diagnosis: "", next_actions: [], origin: "derived", state_label: "misconception" });
await mutateProfile(dir, (profile) => {
	profile.knowledge_states = [state("concept_a", a, "变量赋值"), state("concept_hist", a, "历史知识点"), state("concept_b", b, "对象模型")];
	profile.misconceptions = [];
});
const c = (concept, d) => createLearningEvent("default", "concept_explained", { concept_ids: [concept], session_id: "s_review" }, { concept }, { misconception_candidates: [d] });
const e1 = await recordEventAndUpdateProfile(dir, c("concept_a", ${JSON.stringify(D1)}));
await recordEventAndUpdateProfile(dir, c("concept_a", ${JSON.stringify(D2)}));
await recordEventAndUpdateProfile(dir, c("concept_b", ${JSON.stringify(D3)}));
await recordEventAndUpdateProfile(dir, c("concept_hist", ${JSON.stringify(DH)}));
await mutateProfile(dir, (profile) => { for (const m of profile.misconceptions) if (m.description === ${JSON.stringify(DH)}) delete m.origin_event_id; });
const p = await loadProfile(dir);
const id = (d) => p.misconceptions.find((m) => m.description === d).misconception_id;
process.stdout.write(JSON.stringify({ m1: id(${JSON.stringify(D1)}), m2: id(${JSON.stringify(D2)}), m3: id(${JSON.stringify(D3)}), hist: id(${JSON.stringify(DH)}), origin: e1.event.event_id }));
`;
	const seeded = JSON.parse((await execFileAsync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", seedScript], {
		cwd: process.cwd(), timeout: 90_000,
		env: { ...process.env, SEED_DIR: join(home, "data", "learner"), COURSE_A: courseA, COURSE_B: courseB },
	})).stdout);
	({ m1, m2, m3, hist, origin: m1Origin } = seeded);
	await startServer();

	// V0 / V8 / E2E: full positive chain, then replay.
	const v0 = await startSession(courseA, "V0");
	const t0 = await teach(v0, CA, courseA, m1, "v0");
	const o0 = await getOffer(v0);
	const acc0 = await accept(v0, o0.offer.offer_id);
	const start0 = bodies.length;
	const g0 = await generate(v0, CA, "req_v0", 1, o0.offer.offer_id);
	const replay0 = await generate(v0, CA, "req_v0", 1, o0.offer.offer_id);
	const rec0 = await readRecord(v0);
	const ans0 = await post(`/api/sessions/${v0}/learning/attempts`, {
		attempt_id: "att_v0", question_id: g0.body.question.question_id,
		question_version: g0.body.question.question_version, expected_revision: 2,
		answer: "赋值只绑定名字，复制创建新对象。",
	});
	const profileAfter = await (await get("/api/learner/profile")).json();
	out.V0 = {
		teaching_status: t0.status, teaching_done: t0.done,
		offer: { id: o0.offer?.offer_id, target: o0.offer?.misconception_id, completed: !!o0.offer?.teaching_completed_at },
		accept: acc0.status, generate: g0.status,
		frozen: rec0.questions?.[0]?.repair_target?.misconception_id ?? null,
		replay_created: replay0.body.created, replay_same: replay0.body.question?.question_id === g0.body.question?.question_id,
		answer: ans0.status,
		b3_refs: profileAfter.misconceptions.find((m) => m.misconception_id === m1)?.evidence_ids?.length ?? null,
	};

	// V1: M1 invitation, body claims M2.
	const v1 = await startSession(courseA, "V1");
	await teach(v1, CA, courseA, m1, "v1");
	const o1 = await getOffer(v1);
	const swap = await accept(v1, o1.offer.offer_id, { misconception_id: m2 });
	out.V1 = { status: swap.status, error: swap.body.error ?? null };

	// V2: no teaching.
	const v2 = await startSession(courseA, "V2");
	const o2 = await getOffer(v2);
	const cold = await accept(v2, "rto_000000000000000000000000");
	out.V2 = { offer: o2.offer, status: cold.status, error: cold.body.error ?? null };

	// V3/V9: failed teaching leaves no invitation.
	const v3 = await startSession(courseA, "V3");
	chatFailure = true;
	try { out.V3 = { teaching: (await teach(v3, CA, courseA, m1, "v3")).done }; } finally { chatFailure = false; }
	out.V3.offer = (await getOffer(v3)).offer;
	out.V3.claim = (await readRecord(v3)).pending_teaching_target ?? null;

	// V4/V5: cross-session and cross-course invitations are refused.
	const otherSession = await startSession(courseA, "V4-other");
	await teach(otherSession, CA, courseA, m2, "v4");
	const otherOffer = (await getOffer(otherSession)).offer;
	const crossSession = await accept(v0, otherOffer.offer_id);
	const bSession = await startSession(courseB, "V5-courseB");
	await teach(bSession, CB, courseB, m3, "v5");
	const bOffer = (await getOffer(bSession)).offer;
	const crossCourse = await accept(v0, bOffer.offer_id);
	out.V4 = { cross_session: crossSession.status, error: crossSession.body.error ?? null };
	out.V5 = { cross_course: crossCourse.status, error: crossCourse.body.error ?? null, other_course_offer: bOffer?.course_id === courseB };

	// V6: no multi-learner model; an unknown session is refused.
	const unknownSession = await post("/api/sessions/session_does_not_exist.jsonl/learning/repair-target", { teaching_offer_id: o0.offer.offer_id });
	out.V6 = { status: unknownSession.status };

	// V7: forged handle.
	const forged = await accept(v0, "rto_111111111111111111111111");
	out.V7 = { status: forged.status, error: forged.body.error ?? null };

	// Q0/Q1/Q2: provider input comparison.
	const qPlainSession = await startSession(courseA, "Q0");
	const qStart = bodies.length;
	await generate(qPlainSession, CA, "req_q0", 1);
	const q0Body = genBodies(qStart).join("\n");
	const capture = async (miscId, tag) => {
		const session = await startSession(courseA, tag);
		await teach(session, CA, courseA, miscId, `q_${tag}`);
		const offer = (await getOffer(session)).offer;
		await accept(session, offer.offer_id);
		const start = bodies.length;
		await generate(session, CA, `req_${tag}`, 1, offer.offer_id);
		return { body: genBodies(start).join("\n"), session };
	};
	const q1 = await capture(m1, "q1");
	const q2 = await capture(m2, "q2");
	out.Q = {
		q0_has_verification: q0Body.includes("本次针对性验证"),
		q0_has_m1: q0Body.includes(D1), q0_has_m2: q0Body.includes(D2),
		q1_has_m1: q1.body.includes(D1), q1_has_m2: q1.body.includes(D2),
		q2_has_m1: q2.body.includes(D1), q2_has_m2: q2.body.includes(D2),
		q1_differs_q2: q1.body !== q2.body,
	};

	// Q-model: top-level injection is rejected; textual mention cannot replace.
	const qm = await startSession(courseA, "Q-model");
	await teach(qm, CA, courseA, m1, "qm");
	const qmOffer = (await getOffer(qm)).offer;
	await accept(qm, qmOffer.offer_id);
	modelExtraId = m2;
	let injected;
	try { injected = await generate(qm, CA, "req_qm_inject", 1, qmOffer.offer_id); } finally { modelExtraId = undefined; }
	out.QModel = { injected_status: injected.status, injected_error: injected.body.error ?? null, questions_after_inject: (await readRecord(qm)).questions.length };
	modelMentionId = m2;
	let mentioned;
	try { mentioned = await generate(qm, CA, "req_qm_mention", 1, qmOffer.offer_id); } finally { modelMentionId = undefined; }
	const qmRecord = await readRecord(qm);
	out.QModel.mentioned_status = mentioned.status;
	out.QModel.frozen_after_mention = qmRecord.questions?.[0]?.repair_target?.misconception_id ?? null;

	// C01: switch offer while generating; M2 must still work afterwards.
	const c1 = await startSession(courseA, "C01");
	await teach(c1, CA, courseA, m1, "c01");
	const c1o1 = (await getOffer(c1)).offer;
	await accept(c1, c1o1.offer_id);
	let resolveC01;
	heldSignal = new Promise((yes) => { resolveC01 = yes; });
	signalHeld = resolveC01;
	holdNext = true;
	const pendingC01 = generate(c1, CA, "req_c01", 1, c1o1.offer_id);
	await heldSignal;
	await teach(c1, CA, courseA, m2, "c01-m2");
	const c1o2 = (await getOffer(c1)).offer;
	await accept(c1, c1o2.offer_id);
	release();
	const c01 = await pendingC01;
	const c01Rec = await readRecord(c1);
	const c1Generate2 = await generate(c1, CA, "req_c01_m2", 1, c1o2.offer_id);
	const c1Rec2 = await readRecord(c1);
	out.C01 = {
		offers_changed: c1o1.offer_id !== c1o2.offer_id,
		stale_status: c01.status, stale_error: c01.body.error ?? null,
		stale_questions: c01Rec.questions.length,
		current_offer: c01Rec.pending_repair_target?.offer_id,
		m2_generate: c1Generate2.status,
		m2_frozen: c1Rec2.questions?.[0]?.repair_target?.misconception_id ?? null,
	};

	// C02: archive the course while generating.
	const c2 = await startSession(courseA, "C02");
	await teach(c2, CA, courseA, m1, "c02");
	const c2o = (await getOffer(c2)).offer;
	await accept(c2, c2o.offer_id);
	let resolveC02;
	heldSignal = new Promise((yes) => { resolveC02 = yes; });
	signalHeld = resolveC02;
	holdNext = true;
	const pendingC02 = generate(c2, CA, "req_c02", 1, c2o.offer_id);
	await heldSignal;
	const archived = await post(`/api/courses/${courseA}/archive`);
	release();
	const c02 = await pendingC02;
	out.C02 = { archive: archived.status, status: c02.status, error: c02.body.error ?? null, questions: (await readRecord(c2)).questions.length };
	await post(`/api/courses/${courseA}/restore`);
	await post(`/api/courses/${courseA}/resume`).catch(() => undefined);

	// C03: archive the session while generating.
	const c3 = await startSession(courseA, "C03");
	await teach(c3, CA, courseA, m1, "c03");
	const c3o = (await getOffer(c3)).offer;
	await accept(c3, c3o.offer_id);
	let resolveC03;
	heldSignal = new Promise((yes) => { resolveC03 = yes; });
	signalHeld = resolveC03;
	holdNext = true;
	const pendingC03 = generate(c3, CA, "req_c03", 1, c3o.offer_id);
	await heldSignal;
	const sessionArchived = await post(`/api/sessions/${c3}/archive`);
	release();
	const c03 = await pendingC03;
	out.C03 = { archive: sessionArchived.status, status: c03.status, error: c03.body.error ?? null, questions: (await readRecord(c3)).questions.length };

	// C03 control: the same archived state must refuse a NEW write. If this is
	// refused while the stale in-flight request was accepted, the inconsistency
	// is in the async re-check, not in the archive flag itself.
	const c3control = await startSession(courseA, "C03-control");
	const controlArchive = await post(`/api/sessions/${c3control}/archive`);
	const controlGenerate = await generate(c3control, CA, "req_c03_control", 1);
	out.C03.control = {
		archive: controlArchive.status,
		new_request_status: controlGenerate.status,
		new_request_error: controlGenerate.body.error ?? null,
		questions: (await readRecord(c3control)).questions.length,
	};

	// C09: two concurrent requests with the same id.
	const c9 = await startSession(courseA, "C09");
	await teach(c9, CA, courseA, m1, "c09");
	const c9o = (await getOffer(c9)).offer;
	await accept(c9, c9o.offer_id);
	const [r1, r2] = await Promise.all([
		generate(c9, CA, "req_c09", 1, c9o.offer_id),
		generate(c9, CA, "req_c09", 1, c9o.offer_id),
	]);
	const c9Rec = await readRecord(c9);
	out.C09 = {
		statuses: [r1.status, r2.status],
		created: [r1.body.created ?? null, r2.body.created ?? null],
		same_question: r1.body.question?.question_id === r2.body.question?.question_id,
		questions: c9Rec.questions.length,
	};

	// C10: an unrelated profile field changes while generating; the request must survive.
	const c10 = await startSession(courseA, "C10");
	await teach(c10, CA, courseA, m1, "c10");
	const c10o = (await getOffer(c10)).offer;
	await accept(c10, c10o.offer_id);
	let resolveC10;
	heldSignal = new Promise((yes) => { resolveC10 = yes; });
	signalHeld = resolveC10;
	holdNext = true;
	const pendingC10 = generate(c10, CA, "req_c10", 1, c10o.offer_id);
	await heldSignal;
	// A real, unrelated profile edit through the production HTTP route.
	const unrelated = await request("/api/learner/profile", {
		method: "PATCH",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ profile_summary: "审查无关变化" }),
	});
	release();
	const c10r = await pendingC10;
	out.C10 = { status: c10r.status, unrelated_patch: unrelated.status, questions: (await readRecord(c10)).questions.length };

	// C05: creation proof is removed while generating; must not commit.
	const c5 = await startSession(courseA, "C05");
	await teach(c5, CA, courseA, m1, "c05");
	const c5o = (await getOffer(c5)).offer;
	await accept(c5, c5o.offer_id);
	let resolveC05;
	heldSignal = new Promise((yes) => { resolveC05 = yes; });
	signalHeld = resolveC05;
	holdNext = true;
	const pendingC05 = generate(c5, CA, "req_c05", 1, c5o.offer_id);
	await heldSignal;
	await mutateLearner((profile) => {
		for (const m of profile.misconceptions) if (m.misconception_id === m1) delete m.origin_event_id;
	});
	release();
	const c05 = await pendingC05;
	out.C05 = { status: c05.status, error: c05.body.error ?? null, questions: (await readRecord(c5)).questions.length };
	// Restore the exact server marker for later cases.
	await mutateLearner((profile) => {
		for (const m of profile.misconceptions) if (m.misconception_id === m1) m.origin_event_id = m1Origin;
	});

	// C04: delete M1 while generating; must not commit.
	const c4 = await startSession(courseA, "C04");
	await teach(c4, CA, courseA, m1, "c04");
	const c4o = (await getOffer(c4)).offer;
	await accept(c4, c4o.offer_id);
	let resolveC04;
	heldSignal = new Promise((yes) => { resolveC04 = yes; });
	signalHeld = resolveC04;
	holdNext = true;
	const pendingC04 = generate(c4, CA, "req_c04", 1, c4o.offer_id);
	await heldSignal;
	await mutateLearner((profile) => {
		profile.misconceptions = profile.misconceptions.filter((m) => m.misconception_id !== m1);
	});
	release();
	const c04 = await pendingC04;
	out.C04 = { status: c04.status, error: c04.body.error ?? null, questions: (await readRecord(c4)).questions.length };
} catch (err) {
	console.error("--- server stderr (tail) ---");
	console.error(serverStderr.slice(-4000));
	throw err;
} finally {
	await stopServer();
	if (provider) {
		provider.closeAllConnections();
		await new Promise((yes) => provider.close(() => yes()));
	}
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("e52-review-http-")) {
		await rm(home, { recursive: true, force: true });
	}
}
process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);

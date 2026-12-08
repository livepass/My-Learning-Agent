/**
 * Independent pre-fix reproduction (parent commit 465637e).
 *
 * This script is intentionally NOT added to git: it must run against the
 * parent tree via `git checkout --detach 465637e`. It uses the B1 POST contract
 * (`{concept_id, misconception_id}`), because the F02 contract does not exist
 * at the parent commit. The current `e52-b1f-repro.test.ts` was rewritten after
 * the fix, so it cannot reproduce the R&D "before" log; this is the independent
 * replacement evidence.
 *
 * Run:
 *   git checkout --detach 465637e
 *   node --import tsx docs/e5/E5.2-B1-Final-Review/assets/reproduction/review-baseline.mjs
 */
import { spawn, execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const results = {};
let home;
let port;
let child;
let provider;
let courseA;
let sessionCounter = 0;
let m1;
let m2;
let hist;
const bodies = [];
let holdNext = false;
let release = null;
let heldSignal = null;
let signalHeld = null;

const CONCEPT_A = "concept_a";
const CONCEPT_H = "concept_hist";
const D1 = "审查R01：把浅拷贝当成深拷贝";
const D2 = "审查R01：认为赋值会复制对象";
const D_HIST = "审查R02：历史首条引用冒充创建来源";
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

async function startServer() {
	child = spawn(process.execPath, ["--import", "tsx", resolve("apps/learning-agent/src/server.ts"),
		"--home", home, "--config-dir", join(home, "config"), "--data-dir", join(home, "data"),
		"--workspace", join(home, "workspace"), "--skills-dir", join(home, "skills"), "--port", String(port)],
	{ cwd: process.cwd(), stdio: "ignore" });
	const deadline = Date.now() + 90_000;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error("baseline server exited");
		try { if ((await request("/health")).ok) return; } catch { /* lazy */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("baseline server timeout");
}
async function stopServer() {
	if (!child || child.exitCode !== null) return;
	const exited = new Promise((yes) => child.once("exit", () => yes()));
	child.kill();
	await exited;
}
async function startSession(courseId, label) {
	sessionCounter += 1;
	// The parent commit creates a free course conversation with `task_id: null`
	// (the same call the workbench uses). Plan creation is not required.
	const started = await post(`/api/courses/${courseId}/learning/start`, {
		task_id: null, request_id: `req_review_${sessionCounter}`,
	});
	if (![200, 201].includes(started.status)) {
		throw new Error(`start failed ${started.status}: ${await started.text()}`);
	}
	const body = await started.json();
	if (!body.session?.session_id) throw new Error(`start body: ${JSON.stringify(body)}`);
	const session = body.session.session_id;
	await post(`/api/sessions/${session}/learning`, {});
	return session;
}
const readRecord = async (session) => JSON.parse(await readFile(join(home, "data", "learning", `${session}.json`), "utf8"));
async function teach(session, conceptId, courseId, miscId, tag) {
	const response = await post("/api/chat/stream", {
		prompt: "请针对这条误区讲解。", sessionId: session,
		clientRequestId: `req_review_teach_${tag}`,
		learning_action: { concept_id: conceptId, action: "learn", reason_code: "active_misconception", course_id: courseId, misconception_id: miscId },
	});
	const text = await response.text();
	return { status: response.status, done: text.includes('"type":"done"') };
}
async function acceptB1(session, conceptId, miscId) {
	const response = await post(`/api/sessions/${session}/learning/repair-target`, {
		concept_id: conceptId, misconception_id: miscId,
	});
	return { status: response.status, body: await response.json() };
}
async function generate(session, conceptId, requestId, offerId) {
	const response = await post(`/api/sessions/${session}/learning/questions/generate`, {
		concept: "变量赋值与对象复制", concept_id: conceptId, request_id: requestId,
		expected_revision: 1, allow_model_fallback: true,
		...(offerId ? { intent: "misconception_verification", repair_offer_id: offerId } : {}),
	});
	return { status: response.status, body: await response.json() };
}
const generationBodies = (start) => bodies.slice(start).filter((body) => body.includes("出题助手"));

try {
	home = await mkdtemp(join(tmpdir(), "e52-review-baseline-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			bodies.push(body);
			const generation = body.includes("出题助手");
			const payload = generation ? JSON.stringify(ANSWER) : "这是一段针对性讲解。";
			const write = () => {
				res.writeHead(200, { "Content-Type": "text/event-stream" });
				res.write(`data: ${sse(payload.slice(0, 120), null)}\n\n`);
				res.write(`data: ${sse(payload.slice(120), null)}\n\n`);
				res.write(`data: ${sse("", "stop")}\n\n`);
				res.end("data: [DONE]\n\n");
			};
			if (generation && holdNext) {
				holdNext = false;
				release = write;
				signalHeld?.();
				return;
			}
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
	courseA = (await (await post("/api/courses", { title: "审查课程" })).json()).course_id;
	await stopServer();

	const store = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/profile-store.ts")).href;
	const types = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/types.ts")).href;
	const seedScript = `
import { mutateProfile, recordEventAndUpdateProfile, loadProfile } from ${JSON.stringify(store)};
import { createLearningEvent } from ${JSON.stringify(types)};
const dir = process.env.SEED_DIR;
const course = process.env.SEED_COURSE;
const state = (conceptId, label) => ({
	concept_id: conceptId, concept_name: label, domain: "review", course_id: course,
	mastery: 0.4, confidence: 0.5, stability: 0.2, evidence_ids: [], diagnosis: "",
	next_actions: [], origin: "derived", state_label: "misconception",
});
await mutateProfile(dir, (profile) => {
	profile.knowledge_states = [state("concept_a", "变量赋值"), state("concept_hist", "历史知识点")];
	profile.misconceptions = [];
});
const candidate = (conceptId, description) => createLearningEvent("default", "concept_explained",
	{ concept_ids: [conceptId], session_id: "s_review" }, { concept: conceptId }, { misconception_candidates: [description] });
await recordEventAndUpdateProfile(dir, candidate("concept_a", ${JSON.stringify(D1)}));
await recordEventAndUpdateProfile(dir, candidate("concept_a", ${JSON.stringify(D2)}));
await recordEventAndUpdateProfile(dir, candidate("concept_hist", ${JSON.stringify(D_HIST)}));
await mutateProfile(dir, (profile) => {
	for (const item of profile.misconceptions) if (item.description === ${JSON.stringify(D_HIST)}) delete item.origin_event_id;
});
const profile = await loadProfile(dir);
const id = (d) => profile.misconceptions.find((item) => item.description === d).misconception_id;
process.stdout.write(JSON.stringify({ m1: id(${JSON.stringify(D1)}), m2: id(${JSON.stringify(D2)}), hist: id(${JSON.stringify(D_HIST)}) }));
`;
	const seeded = JSON.parse((await execFileAsync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", seedScript], {
		cwd: process.cwd(), timeout: 90_000,
		env: { ...process.env, SEED_DIR: join(home, "data", "learner"), SEED_COURSE: courseA },
	})).stdout);
	m1 = seeded.m1; m2 = seeded.m2; hist = seeded.hist;
	await startServer();

	// R01: history-only row through the real HTTP target entry.
	const histSession = await startSession(courseA, "R01历史");
	const histAccept = await acceptB1(histSession, CONCEPT_H, hist);
	results.R01 = {
		http_status: histAccept.status,
		offer: histAccept.body.offer ?? null,
	};

	// R02: teach M1, then ask for M2 through the same session.
	const r02 = await startSession(courseA, "R02替换");
	const teaching = await teach(r02, CONCEPT_A, courseA, m1, "r02");
	const m1Accept = await acceptB1(r02, CONCEPT_A, m1);
	const m2Accept = await acceptB1(r02, CONCEPT_A, m2);
	const offerId = m2Accept.body.offer?.offer_id ?? m1Accept.body.offer?.offer_id;
	const generated = await generate(r02, CONCEPT_A, "req_review_r02", offerId);
	const record = await readRecord(r02);
	results.R02 = {
		teaching: teaching.status, teaching_done: teaching.done,
		m1_status: m1Accept.status, m2_status: m2Accept.status,
		m2_offer_target: m2Accept.body.offer?.misconception_id ?? null,
		generate_status: generated.status,
		frozen: record.questions?.[0]?.repair_target?.misconception_id ?? null,
	};

	// R03: switch the offer while the model generates.
	const r03 = await startSession(courseA, "R03切换");
	await teach(r03, CONCEPT_A, courseA, m1, "r03");
	const r03Offer1 = (await acceptB1(r03, CONCEPT_A, m1)).body.offer.offer_id;
	let resolveHeld03;
	heldSignal = new Promise((yes) => { resolveHeld03 = yes; });
	signalHeld = resolveHeld03;
	holdNext = true;
	const pending03 = generate(r03, CONCEPT_A, "req_review_r03", r03Offer1);
	await heldSignal;
	await teach(r03, CONCEPT_A, courseA, m2, "r03-m2");
	const r03Offer2 = (await acceptB1(r03, CONCEPT_A, m2)).body.offer.offer_id;
	release();
	const done03 = await pending03;
	const rec03 = await readRecord(r03);
	results.R03 = {
		initial_offer: r03Offer1, current_offer: r03Offer2,
		response_status: done03.status, questions: (rec03.questions ?? []).length,
		frozen: rec03.questions?.[0]?.repair_target?.misconception_id ?? null,
	};

	// R04: archive the course while the model generates.
	const r04 = await startSession(courseA, "R04归档");
	await teach(r04, CONCEPT_A, courseA, m1, "r04");
	const r04Offer = (await acceptB1(r04, CONCEPT_A, m1)).body.offer.offer_id;
	let resolveHeld04;
	heldSignal = new Promise((yes) => { resolveHeld04 = yes; });
	signalHeld = resolveHeld04;
	holdNext = true;
	const pending04 = generate(r04, CONCEPT_A, "req_review_r04", r04Offer);
	await heldSignal;
	const archived = await post(`/api/courses/${courseA}/archive`);
	release();
	const done04 = await pending04;
	const rec04 = await readRecord(r04);
	results.R04 = {
		archive_status: archived.status, response_status: done04.status,
		questions: (rec04.questions ?? []).length,
		frozen: rec04.questions?.[0]?.repair_target?.misconception_id ?? null,
	};
	await post(`/api/courses/${courseA}/restore`);
	await post(`/api/courses/${courseA}/resume`).catch(() => undefined);

	// R05: provider input for ordinary / M1 / M2.
	const plain = await startSession(courseA, "R05普通");
	const plainStart = bodies.length;
	await generate(plain, CONCEPT_A, "req_review_r05_plain");
	const plainBody = generationBodies(plainStart).join("\n");
	const capture = async (miscId, tag) => {
		const session = await startSession(courseA, `R05${tag}`);
		await teach(session, CONCEPT_A, courseA, miscId, tag);
		const offer = (await acceptB1(session, CONCEPT_A, miscId)).body.offer.offer_id;
		const start = bodies.length;
		await generate(session, CONCEPT_A, `req_review_r05_${tag}`, offer);
		return generationBodies(start).join("\n");
	};
	const m1Body = await capture(m1, "m1");
	const m2Body = await capture(m2, "m2");
	results.R05 = {
		ordinary_has_d1: plainBody.includes(D1), ordinary_has_d2: plainBody.includes(D2),
		m1_has_d1: m1Body.includes(D1), m1_has_d2: m1Body.includes(D2),
		m2_has_d1: m2Body.includes(D1), m2_has_d2: m2Body.includes(D2),
		m1_equals_m2: m1Body === m2Body, m1_equals_plain: m1Body === plainBody,
	};
} finally {
	await stopServer();
	if (provider) {
		provider.closeAllConnections();
		await new Promise((yes) => provider.close(() => yes()));
	}
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("e52-review-baseline-")) {
		await rm(home, { recursive: true, force: true });
	}
}

process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);

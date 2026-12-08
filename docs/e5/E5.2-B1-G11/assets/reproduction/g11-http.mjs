/**
 * E5.2-B1-G11 — deterministic pre-fix reproduction over the real HTTP entry.
 *
 * Isolated data dir + fixture provider only. No real learner data, no sleeps:
 * the provider holds the generation response until the experiment releases it,
 * so the archive request lands in a fixed position of the request's lifetime.
 *
 * R01  verification question: archive while the model is generating.
 * R02  ordinary question: same race, no repair target.
 * R03  new request after archive (control) + replay of a pre-archive request.
 * R03b commit-then-archive: the already-committed question stays legal history.
 * T0   ordinary answer chain on the same concept (B3 reference control).
 * T1   full verification chain (teach → offer → question → answer → evaluate →
 *      finalize): does the answer add misconception references?
 * T2   event/record inspection for T1: event types, misconception status.
 *
 * Run: node --import tsx docs/e5/E5.2-B1-G11/assets/reproduction/g11-http.mjs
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
let home, port, child, provider, courseA;
let m1;
let counter = 0;
const bodies = [];
let holdNext = false, release = null, heldSignal = null, signalHeld = null;
let serverStderr = "";

const CA = "concept_a";
const D1 = "G11 复现：把浅拷贝当成深拷贝";
const LABEL = "变量赋值与对象复制";
const QUESTION = {
	prompt: "请解释变量赋值与对象复制的区别。", kind: "application",
	reference_answer: "赋值绑定名字，复制创建新对象。",
	rubric: [{ criterion_id: "c1", description: "说明区别", weight: 1 }], hints: [],
};
const ASSESSMENT = {
	result: "correct", feedback: "回答准确。",
	criteria: [{ criterion_id: "c1", judgment: "met", explanation: "说明了区别" }],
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

async function startServer() {
	child = spawn(process.execPath, ["--import", "tsx", resolve("apps/learning-agent/src/server.ts"),
		"--home", home, "--config-dir", join(home, "config"), "--data-dir", join(home, "data"),
		"--workspace", join(home, "workspace"), "--skills-dir", join(home, "skills"), "--port", String(port)],
	{ cwd: process.cwd(), stdio: ["ignore", "ignore", "pipe"] });
	child.stderr.on("data", (chunk) => { serverStderr += String(chunk); });
	const deadline = Date.now() + 90_000;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error("g11 server exited");
		try { if ((await request("/health")).ok) return; } catch { /* lazy */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("g11 server timeout");
}
async function stopServer() {
	if (!child || child.exitCode !== null) return;
	const exited = new Promise((yes) => child.once("exit", () => yes()));
	child.kill();
	await exited;
}
async function startSession(tag) {
	counter += 1;
	const started = await post(`/api/courses/${courseA}/learning/start`, {
		task_id: null, request_id: `req_g11_${tag}_${counter}`,
	});
	if (![200, 201].includes(started.status)) throw new Error(`start ${started.status}: ${await started.text()}`);
	const session = (await started.json()).session.session_id;
	const init = await post(`/api/sessions/${session}/learning`, {});
	if (init.status !== 200) throw new Error(`init ${init.status}`);
	return session;
}
const readJsonFile = async (path) => JSON.parse(await readFile(path, "utf8"));
const recordOf = (session) => readJsonFile(join(home, "data", "learning", `${session}.json`));
async function events() {
	const text = await readFile(join(home, "data", "learner", "events.jsonl"), "utf8").catch(() => "");
	return text.split("\n").filter((line) => line.trim()).map((line) => JSON.parse(line));
}
async function misconceptionRefs() {
	const profile = await readJsonFile(join(home, "data", "learner", "profile.json"));
	const item = profile.misconceptions.find((m) => m.misconception_id === m1);
	return {
		status: item?.status ?? null,
		origin_event_id: item?.origin_event_id ?? null,
		evidence_ids: item?.evidence_ids ?? [],
	};
}
async function teach(session, tag) {
	const response = await post("/api/chat/stream", {
		prompt: "请针对这条误区讲解。", sessionId: session,
		clientRequestId: `req_teach_${tag}_${Date.now()}`,
		learning_action: { concept_id: CA, action: "learn", reason_code: "active_misconception", course_id: courseA, misconception_id: m1 },
	});
	const text = await response.text();
	return { status: response.status, done: text.includes('"type":"done"') };
}
async function getOffer(session) {
	const response = await get(`/api/sessions/${session}/learning/repair-target`);
	if (response.status !== 200) return null;
	return (await response.json()).offer ?? null;
}
async function acceptOffer(session, offerId) {
	const response = await post(`/api/sessions/${session}/learning/repair-target`, { teaching_offer_id: offerId });
	return { status: response.status, body: await response.json() };
}
async function prepareTarget(session, tag) {
	await teach(session, tag);
	const offer = await getOffer(session);
	if (!offer) throw new Error(`no offer for ${tag}`);
	const accepted = await acceptOffer(session, offer.offer_id);
	if (accepted.status !== 200) throw new Error(`accept ${accepted.status}`);
	return offer;
}
async function generate(session, requestId, revision, offerId, tag) {
	process.stderr.write(`GEN ${tag} ${requestId}\n`);
	const response = await post(`/api/sessions/${session}/learning/questions/generate`, {
		concept: LABEL, concept_id: CA, request_id: requestId, expected_revision: revision,
		allow_model_fallback: true,
		...(offerId ? { intent: "misconception_verification", repair_offer_id: offerId } : {}),
	});
	return { status: response.status, body: await response.json() };
}
function holdGeneration() {
	heldSignal = new Promise((yes) => { signalHeld = yes; });
	holdNext = true;
}
function clearHold() {
	heldSignal = null;
	signalHeld = null;
	release = null;
}
function summarize(record) {
	return {
		questions: record.questions?.length ?? null,
		exposures: record.exposures?.length ?? null,
		attempts: record.attempts?.length ?? null,
		revision: record.checkpoint?.revision ?? null,
		step: record.checkpoint?.step ?? null,
		status: record.checkpoint?.status ?? null,
		frozen_target: record.questions?.[0]?.repair_target?.misconception_id ?? null,
		pending_offer: record.pending_repair_target?.offer_id ?? null,
		teaching_offer: record.teaching_offer?.offer_id ?? null,
	};
}

try {
	home = await mkdtemp(join(tmpdir(), "e52-g11-http-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			bodies.push(body);
			const generation = body.includes("出题助手");
			const assessment = body.includes("评分助手");
			const payload = generation ? JSON.stringify(QUESTION)
				: assessment ? JSON.stringify(ASSESSMENT)
					: "针对性讲解：赋值只绑定名字。";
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
	courseA = (await (await post("/api/courses", { title: "G11 复现课程" })).json()).course_id;
	await stopServer();

	const store = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/profile-store.ts")).href;
	const types = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/types.ts")).href;
	const seedScript = `
import { mutateProfile, recordEventAndUpdateProfile, loadProfile } from ${JSON.stringify(store)};
import { createLearningEvent } from ${JSON.stringify(types)};
const dir = process.env.SEED_DIR, course = process.env.COURSE_A;
await mutateProfile(dir, (profile) => {
	profile.knowledge_states = [{ concept_id: ${JSON.stringify(CA)}, concept_name: "变量赋值", domain: "g11",
		course_id: course, mastery: 0.4, confidence: 0.5, stability: 0.2, evidence_ids: [],
		diagnosis: "", next_actions: [], origin: "derived", state_label: "misconception" }];
	profile.misconceptions = [];
});
const event = await recordEventAndUpdateProfile(dir, createLearningEvent(
	"default", "concept_explained",
	{ concept_ids: [${JSON.stringify(CA)}], session_id: "s_g11" },
	{ concept: ${JSON.stringify(CA)} },
	{ misconception_candidates: [${JSON.stringify(D1)}] },
));
const profile = await loadProfile(dir);
const item = profile.misconceptions.find((m) => m.description === ${JSON.stringify(D1)});
process.stdout.write(JSON.stringify({ id: item.misconception_id, origin: event.event.event_id, refs: item.evidence_ids }));
`;
	const seeded = JSON.parse((await execFileAsync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", seedScript], {
		cwd: process.cwd(), timeout: 90_000,
		env: { ...process.env, SEED_DIR: join(home, "data", "learner"), COURSE_A: courseA },
	})).stdout);
	m1 = seeded.id;
	out.baseline = { misconception: m1, origin_event_id: seeded.origin, evidence_ids: seeded.refs };
	await startServer();

	// --- R01: archive while a verification question is generating -------------
	{
		const session = await startSession("R01");
		const offer = await prepareTarget(session, "r01");
		const before = await misconceptionRefs();
		const eventsBefore = (await events()).length;
		holdGeneration();
		const pending = generate(session, "req_r01", 1, offer.offer_id, "R01");
		await heldSignal;
		const archived = await post(`/api/sessions/${session}/archive`);
		release();
		const generated = await pending;
		const record = await recordOf(session);
		const after = await misconceptionRefs();
		const eventsAfter = await events();
		out.R01 = {
			archive: archived.status,
			status: generated.status,
			error: generated.body.error ?? null,
			record: summarize(record),
			checkpoint: generated.body.checkpoint ?? null,
			profile: { before, after, delta_refs: after.evidence_ids.length - before.evidence_ids.length },
			events: { before: eventsBefore, after: eventsAfter.length, delta: eventsAfter.length - eventsBefore },
		};
		clearHold();
	}

	// --- R02: archive while an ordinary question is generating ----------------
	{
		const session = await startSession("R02");
		holdGeneration();
		const pending = generate(session, "req_r02", 1, undefined, "R02");
		await heldSignal;
		const archived = await post(`/api/sessions/${session}/archive`);
		release();
		const generated = await pending;
		out.R02 = {
			archive: archived.status,
			status: generated.status,
			error: generated.body.error ?? null,
			record: summarize(await recordOf(session)),
		};
		clearHold();
	}

	// --- R03: new request after archive (control) -----------------------------
	{
		const session = await startSession("R03");
		const first = await generate(session, "req_r03_first", 1, undefined, "R03-first");
		const archived = await post(`/api/sessions/${session}/archive`);
		const fresh = await generate(session, "req_r03_fresh", 2, undefined, "R03-fresh");
		const replay = await generate(session, "req_r03_first", 1, undefined, "R03-replay");
		const state = await get(`/api/sessions/${session}/learning`);
		const stateBody = state.status === 200 ? await state.json() : null;
		out.R03 = {
			first: { status: first.status, created: first.body.created ?? null },
			archive: archived.status,
			fresh: { status: fresh.status, error: fresh.body.error ?? null },
			replay: { status: replay.status, error: replay.body.error ?? null, created: replay.body.created ?? null },
			record: summarize(await recordOf(session)),
			read_state: { status: state.status, questions: stateBody?.questions?.length ?? null },
		};
	}

	// --- R03b: commit-then-archive keeps the question as legal history --------
	{
		const session = await startSession("R03b");
		const first = await generate(session, "req_r03b", 1, undefined, "R03b");
		const archived = await post(`/api/sessions/${session}/archive`);
		const state = await get(`/api/sessions/${session}/learning`);
		const stateBody = state.status === 200 ? await state.json() : null;
		out.R03b = {
			generate: first.status,
			archive: archived.status,
			record: summarize(await recordOf(session)),
			read_state: { status: state.status, questions: stateBody?.questions?.length ?? null },
		};
	}

	// --- T0: ordinary answer chain on the same concept (reference control) ----
	{
		const session = await startSession("T0");
		const before = await misconceptionRefs();
		const eventsBefore = (await events()).length;
		const generated = await generate(session, "req_t0", 1, undefined, "T0");
		const question = generated.body.question;
		const answered = await post(`/api/sessions/${session}/learning/attempts`, {
			attempt_id: "att_t0", question_id: question.question_id, question_version: question.question_version,
			expected_revision: 2, answer: "赋值只绑定名字，复制创建新对象。",
		});
		const answeredBody = await answered.json();
		const evaluated = await post(`/api/sessions/${session}/learning/attempts/att_t0/evaluate`, {
			revision: answeredBody.checkpoint?.revision,
		});
		const evaluatedBody = await evaluated.json();
		const finalized = await post(`/api/sessions/${session}/learning/attempts/att_t0/finalize`, {
			revision: evaluatedBody.checkpoint?.revision,
		});
		const finalizedBody = await finalized.json().catch(() => null);
		const after = await misconceptionRefs();
		out.T0 = {
			generate: generated.status, answer: answered.status, evaluate: evaluated.status, finalize: finalized.status,
			finalize_error: finalized.status === 200 ? null : finalizedBody?.error ?? null,
			before_refs: before.evidence_ids.length, after_refs: after.evidence_ids.length,
			delta_refs: after.evidence_ids.length - before.evidence_ids.length,
			events_delta: (await events()).length - eventsBefore,
			status_after: after.status,
		};
	}

	// --- T1: full verification chain -----------------------------------------
	{
		const session = await startSession("T1");
		const offer = await prepareTarget(session, "t1");
		const before = await misconceptionRefs();
		const eventsBefore = (await events()).length;
		const generated = await generate(session, "req_t1", 1, offer.offer_id, "T1");
		const question = generated.body.question;
		const answered = await post(`/api/sessions/${session}/learning/attempts`, {
			attempt_id: "att_t1", question_id: question.question_id, question_version: question.question_version,
			expected_revision: 2, answer: "赋值只绑定名字，复制创建新对象。",
		});
		const answeredBody = await answered.json();
		const evaluated = await post(`/api/sessions/${session}/learning/attempts/att_t1/evaluate`, {
			revision: answeredBody.checkpoint?.revision,
		});
		const evaluatedBody = await evaluated.json();
		const finalized = await post(`/api/sessions/${session}/learning/attempts/att_t1/finalize`, {
			revision: evaluatedBody.checkpoint?.revision,
		});
		const after = await misconceptionRefs();
		const allEvents = await events();
		const answerEvent = allEvents.filter((event) => event.evidence).at(-1) ?? null;
		out.T1 = {
			offer: { id: offer.offer_id, target: offer.misconception_id, completed: !!offer.teaching_completed_at },
			generate: generated.status, frozen: (await recordOf(session)).questions?.[0]?.repair_target?.misconception_id ?? null,
			answer: answered.status, evaluate: evaluated.status, finalize: finalized.status,
			before_refs: before.evidence_ids.length, after_refs: after.evidence_ids.length,
			delta_refs: after.evidence_ids.length - before.evidence_ids.length,
			events_delta: allEvents.length - eventsBefore,
			status_after: after.status,
			answer_event: answerEvent ? {
				event_type: answerEvent.event_type,
				evidence_kind: answerEvent.evidence?.kind ?? null,
				has_misconception_id: Object.prototype.hasOwnProperty.call(answerEvent.evidence ?? {}, "misconception_id"),
				derived_candidates: answerEvent.derived_signals?.misconception_candidates ?? null,
			} : null,
		};
	}

	// --- T2: event-type census around T1 -------------------------------------
	{
		const allEvents = await events();
		const types = {};
		for (const event of allEvents) types[event.event_type] = (types[event.event_type] ?? 0) + 1;
		out.T2 = {
			event_types: types,
			repair_evidence_events: allEvents.filter((event) => /repair/i.test(String(event.event_type))).length,
			evidence_with_misconception_id: allEvents.filter((event) => event.evidence
				&& Object.prototype.hasOwnProperty.call(event.evidence, "misconception_id")).length,
			misconception: await misconceptionRefs(),
		};
	}
} catch (err) {
	process.stderr.write("--- server stderr (tail) ---\n");
	process.stderr.write(serverStderr.slice(-4000));
	throw err;
} finally {
	await stopServer();
	if (provider) {
		provider.closeAllConnections();
		await new Promise((yes) => provider.close(() => yes()));
	}
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("e52-g11-http-")) {
		await rm(home, { recursive: true, force: true });
	}
}
process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);

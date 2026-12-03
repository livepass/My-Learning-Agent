/**
 * E5.2-B1-Seal — non-stream `/api/chat` teaching-completion review (N01–N05).
 *
 * Real server, real session files, deterministic fixture provider. No production
 * code is modified. The read-only session case is a review-only filesystem
 * input, restored immediately.
 *
 * Run: node --import tsx docs/e5/E5.2-B1-Seal/assets/non-stream/review-n.mjs
 */
import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const out = {};
let home, port, child, provider, courseA;
let m1, m2;
let counter = 0;
let chatFailure = false;
const bodies = [];

const CA = "concept_a";
const D1 = "封存N1：把浅拷贝当成深拷贝";
const D2 = "封存N2：认为赋值会复制对象";
const ANSWER = {
	prompt: "请解释变量赋值与对象复制。", kind: "application",
	reference_answer: "赋值绑定名字，复制创建新对象。",
	rubric: [{ criterion_id: "c1", description: "说明区别", weight: 1 }], hints: [],
};
const sse = (content, finish) => JSON.stringify({
	id: "fixture", object: "chat.completion.chunk", created: 0, model: "dummy",
	choices: [{ index: 0, delta: content ? { role: "assistant", content } : {}, finish_reason: finish }],
});
const request = (path, options) => fetch(`http://127.0.0.1:${port}${path}`, { ...options, signal: AbortSignal.timeout(120_000) });
const post = (path, body) => request(path, {
	method: "POST",
	...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
});
const get = (path) => request(path);

async function startServer() {
	child = spawn(process.execPath, ["--import", "tsx", resolve("apps/learning-agent/src/server.ts"),
		"--home", home, "--config-dir", join(home, "config"), "--data-dir", join(home, "data"),
		"--workspace", join(home, "workspace"), "--skills-dir", join(home, "skills"), "--port", String(port)],
	{ cwd: process.cwd(), stdio: "ignore" });
	const deadline = Date.now() + 90_000;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error("seal server exited");
		try { if ((await request("/health")).ok) return; } catch { /* lazy */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("seal server timeout");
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
		task_id: null, request_id: `req_seal_${counter}`,
	});
	if (![200, 201].includes(started.status)) throw new Error(`start ${started.status}: ${await started.text()}`);
	const session = (await started.json()).session.session_id;
	await post(`/api/sessions/${session}/learning`, {});
	return session;
}
const sessionPath = (session) => join(home, "data", "sessions", session);
async function sessionMessages(session) {
	const text = await readFile(sessionPath(session), "utf8");
	return text.split(/\r?\n/).filter(Boolean).map((line) => {
		try { return JSON.parse(line); } catch { return { raw: line }; }
	});
}
async function chat(session, conceptId, miscId, prompt, tag) {
	const response = await post("/api/chat", {
		sessionId: session, prompt,
		clientRequestId: `req_chat_${tag}_${Date.now()}`,
		learning_action: {
			concept_id: conceptId, action: "learn", reason_code: "active_misconception",
			course_id: courseA, ...(miscId ? { misconception_id: miscId } : {}),
		},
	});
	const text = await response.text();
	let body = null;
	try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 300) }; }
	return { status: response.status, body };
}
async function getOffer(session) {
	const response = await get(`/api/sessions/${session}/learning/repair-target`);
	return { status: response.status, offer: (await response.json()).offer };
}

try {
	home = await mkdtemp(join(tmpdir(), "e52-seal-n-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			bodies.push(body);
			if (chatFailure) {
				res.writeHead(500, { "Content-Type": "text/plain" });
				res.end("fixture failure");
				return;
			}
			const payload = body.includes("出题助手") ? JSON.stringify(ANSWER) : "针对性讲解：赋值只绑定名字。";
			res.writeHead(200, { "Content-Type": "text/event-stream" });
			res.write(`data: ${sse(payload.slice(0, 120), null)}\n\n`);
			res.write(`data: ${sse(payload.slice(120), null)}\n\n`);
			res.write(`data: ${sse("", "stop")}\n\n`);
			res.end("data: [DONE]\n\n");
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
	courseA = (await (await post("/api/courses", { title: "封存课程" })).json()).course_id;
	await stopServer();

	const store = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/profile-store.ts")).href;
	const types = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/types.ts")).href;
	const seedScript = `
import { mutateProfile, recordEventAndUpdateProfile, loadProfile } from ${JSON.stringify(store)};
import { createLearningEvent } from ${JSON.stringify(types)};
const dir = process.env.SEED_DIR, course = process.env.SEED_COURSE;
const state = { concept_id: "concept_a", concept_name: "变量赋值", domain: "seal", course_id: course,
	mastery: 0.4, confidence: 0.5, stability: 0.2, evidence_ids: [], diagnosis: "", next_actions: [], origin: "derived", state_label: "misconception" };
await mutateProfile(dir, (profile) => { profile.knowledge_states = [state]; profile.misconceptions = []; });
const c = (d) => createLearningEvent("default", "concept_explained", { concept_ids: ["concept_a"], session_id: "s_seal" }, { concept: "concept_a" }, { misconception_candidates: [d] });
await recordEventAndUpdateProfile(dir, c(${JSON.stringify(D1)}));
await recordEventAndUpdateProfile(dir, c(${JSON.stringify(D2)}));
const p = await loadProfile(dir);
const id = (d) => p.misconceptions.find((m) => m.description === d).misconception_id;
process.stdout.write(JSON.stringify({ m1: id(${JSON.stringify(D1)}), m2: id(${JSON.stringify(D2)}) }));
`;
	const seeded = JSON.parse((await execFileAsync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", seedScript], {
		cwd: process.cwd(), timeout: 90_000,
		env: { ...process.env, SEED_DIR: join(home, "data", "learner"), SEED_COURSE: courseA },
	})).stdout);
	m1 = seeded.m1; m2 = seeded.m2;
	await startServer();

	// N01: completed targeted teaching + persisted assistant reply.
	const n1 = await startSession("N01");
	const beforeN1 = (await sessionMessages(n1)).length;
	const r1 = await chat(n1, CA, m1, "请针对这条误区讲解。", "n01");
	const afterN1 = await sessionMessages(n1);
	const o1 = await getOffer(n1);
	out.N01 = {
		status: r1.status, response_has_text: typeof r1.body.response === "string" && r1.body.response.length > 0,
		before_messages: beforeN1, after_messages: afterN1.length,
		assistant_persisted: afterN1.slice(beforeN1).some((m) => m.role === "assistant" || m.message?.role === "assistant"),
		offer: o1.offer ? { target: o1.offer.misconception_id, completed: !!o1.offer.teaching_completed_at } : null,
	};

	// N02: provider failure.
	const n2 = await startSession("N02");
	chatFailure = true;
	let r2;
	try { r2 = await chat(n2, CA, m1, "请针对这条误区讲解。", "n02"); } finally { chatFailure = false; }
	const o2 = await getOffer(n2);
	out.N02 = { status: r2.status, offer: o2.offer };

	// N03: assistant reply cannot be persisted (read-only session file).
	const n3 = await startSession("N03");
	const beforeN3 = (await sessionMessages(n3)).length;
	await chmod(sessionPath(n3), 0o444);
	let r3;
	try { r3 = await chat(n3, CA, m1, "请针对这条误区讲解。", "n03"); } finally { await chmod(sessionPath(n3), 0o644); }
	const afterN3 = await sessionMessages(n3);
	const o3 = await getOffer(n3);
	out.N03 = {
		status: r3.status,
		error: r3.body.error ?? null,
		before_messages: beforeN3, after_messages: afterN3.length,
		assistant_persisted: afterN3.length > beforeN3,
		offer: o3.offer,
	};

	// N04: ordinary teaching (no misconception target).
	const n4 = await startSession("N04");
	const r4 = await chat(n4, CA, undefined, "请讲解变量赋值。", "n04");
	const o4 = await getOffer(n4);
	out.N04 = { status: r4.status, offer: o4.offer };

	// N05: target changes between two non-stream teaching turns.
	const n5 = await startSession("N05");
	const r5a = await chat(n5, CA, m1, "请针对 M1 讲解。", "n05a");
	const o5a = await getOffer(n5);
	const r5b = await chat(n5, CA, m2, "请针对 M2 讲解。", "n05b");
	const o5b = await getOffer(n5);
	const stale = await post(`/api/sessions/${n5}/learning/repair-target`, {
		teaching_offer_id: o5a.offer?.offer_id ?? "missing",
	});
	out.N05 = {
		first: { status: r5a.status, target: o5a.offer?.misconception_id ?? null, offer: o5a.offer?.offer_id ?? null },
		second: { status: r5b.status, target: o5b.offer?.misconception_id ?? null, offer: o5b.offer?.offer_id ?? null },
		changed: o5a.offer?.offer_id !== o5b.offer?.offer_id,
		stale_accept: { status: stale.status, error: (await stale.json()).error ?? null },
	};
} finally {
	await stopServer();
	if (provider) {
		provider.closeAllConnections();
		await new Promise((yes) => provider.close(() => yes()));
	}
	if (home && dirname(home) === resolve(tmpdir()) && basename(home).startsWith("e52-seal-n-")) {
		await rm(home, { recursive: true, force: true });
	}
}
process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);

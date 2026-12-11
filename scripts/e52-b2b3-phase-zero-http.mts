/**
 * E5.2-B2-B3 — phase zero, part C/D (no real model).
 *
 * C. Two real authoritative misconceptions on the same concept, each taken
 *    through the whole chain over real HTTP:
 *      profile → teaching turn → offer → accept → generate → frozen plan →
 *      answer → evaluate → finalize
 *    and the identity chain is recorded end to end.
 * D. Four diagnostic verdicts, each with the profile's own misconception as the
 *    target, so the isolation claim is about the real record.
 *
 * The learner store is seeded through the production L1 write path in a child
 * process, so the trust qualification is genuine (origin_event_id proves it).
 * Nothing here replaces `validateRequest` to fake a target.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-phase-zero-http.mts
 */

import { spawn, execFile, type ChildProcess } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const ROOT = resolve(process.cwd());
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B3", "assets", "phase-zero");

const CONCEPT = "concept_assign";
const CONCEPT_LABEL = "Python 对象引用";
const M1 = "认为赋值会自动复制对象";
const M2 = "认为浅拷贝会递归复制所有嵌套对象";

const QUESTION = {
	prompt: "请解释 Python 中 a = [1, 2]; b = a 之后修改 b 会发生什么，并说明赋值与复制的区别。",
	kind: "application",
	reference_answer: "赋值让 b 与 a 指向同一个列表，修改 b 会影响 a；复制才会创建新列表。",
	rubric: [{ criterion_id: "c1", description: "指出赋值不复制对象", weight: 1 }],
	hints: ["想想两个名字指向什么"],
};

const PROPOSAL = {
	correct_understanding_indicators: [
		{ indicator_id: "c_assign", side: "correct_understanding", description: "说明赋值只是把名字绑定到同一个对象" },
		{ indicator_id: "c_copy", side: "correct_understanding", description: "说明复制会创建新的对象" },
	],
	misconception_indicators: [
		{ indicator_id: "m_independent", side: "misconception", description: "认为赋值后两个变量互不影响" },
		{ indicator_id: "m_copy_on_assign", side: "misconception", description: "认为赋值会复制出一份新对象" },
	],
	evidence_groups: [
		{ group_id: "g_assign", purpose: "required_correct_understanding", indicator_ids: ["c_assign"], matching: "any" },
		{ group_id: "g_copy", purpose: "required_correct_understanding", indicator_ids: ["c_copy"], matching: "any" },
		{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_independent", "m_copy_on_assign"], matching: "all" },
	],
};

const ANSWERS = {
	correct_understanding: "赋值只是让另一个名字指向同一个对象，修改其中一个会影响另一个；复制会创建新的对象。",
	partial_understanding: "赋值让两个名字指向同一个列表，但修改其中一个是否会影响另一个，我还不确定。",
	misconception_present: "赋值会复制出一份新对象，所以修改其中一个不会影响另一个。",
	insufficient_evidence: "列表推导式可以用来生成新的列表。",
};

const OBSERVATIONS: Record<string, Array<Record<string, unknown>>> = {
	correct_understanding: [
		{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
		{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制会创建新的对象" },
		{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_copy_on_assign", judgment: "not_observed", form: "not_observed" },
	],
	partial_understanding: [
		{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值让两个名字指向同一个列表" },
		{ indicator_id: "c_copy", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_copy_on_assign", judgment: "not_observed", form: "not_observed" },
	],
	misconception_present: [
		{ indicator_id: "c_assign", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "c_copy", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_independent", judgment: "supported", form: "verbatim_quote", quote: "修改其中一个不会影响另一个" },
		{ indicator_id: "m_copy_on_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值会复制出一份新对象" },
	],
	insufficient_evidence: [
		{ indicator_id: "c_assign", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "c_copy", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_copy_on_assign", judgment: "not_observed", form: "not_observed" },
	],
};

let home: string;
let port: number;
let child: ChildProcess | null = null;
let provider: Server;
let courseId: string;
let sessionCounter = 0;
/** The verdict the next scoring reply must carry. */
let scoringVerdict: keyof typeof ANSWERS = "correct_understanding";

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

function scoringPayload(): Record<string, unknown> {
	const verdict = scoringVerdict;
	return {
		result: verdict === "correct_understanding" ? "correct" : verdict === "insufficient_evidence" ? "partial" : "incorrect",
		feedback: "反馈。",
		criteria: [{ criterion_id: "c1", judgment: verdict === "correct_understanding" ? "met" : verdict === "insufficient_evidence" ? "partially_met" : "not_met", explanation: "说明" }],
		diagnostic_observations: { judgments: OBSERVATIONS[verdict] },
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
	], { cwd: ROOT, stdio: "ignore" });
	const deadline = Date.now() + 80_000;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error("server exited before readiness");
		try {
			if ((await request("/health")).ok) return;
		} catch { /* lazy bootstrap */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("server readiness timeout");
}

async function stopServer(): Promise<void> {
	const running = child;
	if (!running || running.exitCode !== null) return;
	const exited = new Promise<void>((yes) => running.once("exit", () => yes()));
	running.kill();
	await exited;
	child = null;
}

async function seedLearner(): Promise<{ m1: string; m2: string }> {
	const store = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/profile-store.ts")).href;
	const types = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/types.ts")).href;
	const script = `
import { mutateProfile, recordEventAndUpdateProfile, loadProfile } from ${JSON.stringify(store)};
import { createLearningEvent } from ${JSON.stringify(types)};
const dir = process.env.SEED_DIR;
const conceptId = ${JSON.stringify(CONCEPT)};
await mutateProfile(dir, (profile) => {
	profile.knowledge_states = [{
		concept_id: conceptId, concept_name: ${JSON.stringify(CONCEPT_LABEL)}, domain: "python",
		course_id: process.env.SEED_COURSE, mastery: 0.4, confidence: 0.5, stability: 0.2,
		evidence_ids: [], diagnosis: "", next_actions: [], origin: "derived", state_label: "misconception",
	}];
	profile.misconceptions = [];
});
for (const [tag, description] of [["m1", ${JSON.stringify(M1)}], ["m2", ${JSON.stringify(M2)}]]) {
	await recordEventAndUpdateProfile(dir, createLearningEvent(
		"default", "concept_explained",
		{ concept_ids: [conceptId], session_id: "seed_" + tag },
		{ concept: conceptId },
		{ misconception_candidates: [description] },
	));
}
const profile = await loadProfile(dir);
process.stdout.write(JSON.stringify(profile.misconceptions.map((item) => ({ id: item.misconception_id, description: item.description }))));
`;
	const { stdout } = await execFileAsync(process.execPath, [
		"--import", "tsx", "--input-type=module", "-e", script,
	], {
		cwd: ROOT,
		timeout: 90_000,
		env: { ...process.env, SEED_DIR: join(home, "data", "learner"), SEED_COURSE: courseId },
	});
	const seeded = JSON.parse(stdout) as Array<{ id: string; description: string }>;
	return {
		m1: seeded.find((item) => item.description === M1)!.id,
		m2: seeded.find((item) => item.description === M2)!.id,
	};
}

async function startSession(label: string): Promise<string> {
	sessionCounter += 1;
	const plan = await post(`/api/courses/${courseId}/plans`, {
		title: `${label} 计划`,
		status: "active",
		stages: [{ title: "基础", tasks: [{ title: `读材料 ${sessionCounter}` }] }],
	});
	if (![200, 201].includes(plan.status)) throw new Error(`plan ${plan.status}`);
	const taskId = ((await plan.json()) as { tasks: Array<{ task_id: string }> }).tasks[0]!.task_id;
	const started = await post(`/api/courses/${courseId}/learning/start`, {
		task_id: taskId,
		request_id: `req_start_${sessionCounter}`,
	});
	if (![200, 201].includes(started.status)) throw new Error(`start ${started.status}`);
	const sessionId = ((await started.json()) as { session: { session_id: string } }).session.session_id;
	const init = await post(`/api/sessions/${sessionId}/learning`, {});
	if (init.status !== 200) throw new Error(`init ${init.status}`);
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

interface Chain {
	sessionId: string;
	misconceptionId: string;
	offer: Record<string, any>;
	question: Record<string, any>;
	attempt: Record<string, any>;
	diagnosis: Record<string, any>;
	identity: Record<string, string | null>;
	profileBefore: Record<string, any>;
	profileAfter: Record<string, any>;
}

async function runChain(misconceptionId: string, description: string, verdict: keyof typeof ANSWERS, tag: string): Promise<Chain> {
	const sessionId = await startSession(tag);
	const profileBefore = await readProfile();

	const taught = await post("/api/chat/stream", {
		prompt: "请针对这条误区做一次针对性讲解。",
		sessionId,
		clientRequestId: `req_teach_${tag}`,
		learning_action: {
			concept_id: CONCEPT,
			action: "learn",
			reason_code: "active_misconception",
			course_id: courseId,
			misconception_id: misconceptionId,
		},
	});
	if (taught.status !== 200) throw new Error(`teach ${taught.status} ${await taught.text()}`);
	if (!(await taught.text()).includes('"type":"done"')) throw new Error("teaching did not complete");

	const offerResponse = await get(`/api/sessions/${sessionId}/learning/repair-target`);
	const offer = ((await offerResponse.json()) as { offer: Record<string, any> | null }).offer;
	if (!offer) throw new Error("no teaching offer");
	if (offer.misconception_id !== misconceptionId) throw new Error(`offer target ${offer.misconception_id} != ${misconceptionId}`);
	if (offer.description !== description) throw new Error("offer description mismatch");

	const accepted = await post(`/api/sessions/${sessionId}/learning/repair-target`, { teaching_offer_id: offer.offer_id });
	if (accepted.status !== 200) throw new Error(`accept ${accepted.status}`);

	const generated = await post(`/api/sessions/${sessionId}/learning/questions/generate`, {
		concept: CONCEPT_LABEL,
		concept_id: CONCEPT,
		request_id: `req_q_${tag}`,
		expected_revision: 1,
		allow_model_fallback: true,
		intent: "misconception_verification",
		repair_offer_id: offer.offer_id,
	});
	if (generated.status !== 200) throw new Error(`generate ${generated.status} ${await generated.text()}`);
	const generatedBody = await generated.json() as {
		question: { question_id: string; question_version: string; verification?: { description: string } };
		checkpoint: { revision: number };
	};
	if (JSON.stringify(generatedBody.question).includes("diagnostic_plan")) throw new Error("plan leaked to the public question");

	const frozenRecord = await readRecord(sessionId);
	const frozen = frozenRecord.questions[0];

	scoringVerdict = verdict;
	const saved = await post(`/api/sessions/${sessionId}/learning/attempts`, {
		attempt_id: `att_${tag}`,
		question_id: generatedBody.question.question_id,
		question_version: generatedBody.question.question_version,
		expected_revision: generatedBody.checkpoint.revision,
		answer: ANSWERS[verdict],
	});
	if (saved.status !== 200) throw new Error(`answer ${saved.status} ${await saved.text()}`);
	const savedBody = await saved.json() as { checkpoint: { revision: number } };

	const evaluated = await post(`/api/sessions/${sessionId}/learning/attempts/att_${tag}/evaluate`, {
		revision: savedBody.checkpoint.revision,
	});
	if (evaluated.status !== 200) throw new Error(`evaluate ${evaluated.status} ${await evaluated.text()}`);
	const evaluatedBody = await evaluated.json() as {
		assessment: { result: string; score: number };
		diagnosis?: { verdict: string };
		checkpoint: { revision: number };
	};

	const finalized = await post(`/api/sessions/${sessionId}/learning/attempts/att_${tag}/finalize`, {
		revision: evaluatedBody.checkpoint.revision,
	});
	if (finalized.status !== 200) throw new Error(`finalize ${finalized.status} ${await finalized.text()}`);

	const record = await readRecord(sessionId);
	const attempt = record.attempts[0];
	const profileAfter = await readProfile();

	const identity = {
		profile_misconception_id: misconceptionId,
		teaching_offer_misconception_id: offer.misconception_id ?? null,
		pending_repair_target_misconception_id: record.pending_repair_target?.misconception_id ?? null,
		repair_target_misconception_id: frozen.repair_target?.misconception_id ?? null,
		diagnostic_plan_misconception_id: frozen.diagnostic_plan?.misconception_id ?? null,
		diagnosis_misconception_id: attempt.progress.assessment?.diagnosis?.misconception_id ?? null,
	};

	return {
		sessionId,
		misconceptionId,
		offer,
		question: generatedBody.question,
		attempt,
		diagnosis: attempt.progress.assessment?.diagnosis ?? {},
		identity,
		profileBefore,
		profileAfter,
	};
}

async function main(): Promise<void> {
	await mkdir(OUT, { recursive: true });
	home = await mkdtemp(join(tmpdir(), "inno-b2b3-http-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			const isScoring = body.includes("评分助手");
			const isVerification = body.includes("本次针对性验证");
			const payload = isScoring
				? scoringPayload()
				: isVerification
					? { ...QUESTION, diagnostic_plan_proposal: PROPOSAL }
					: { prompt: "这是一次针对性讲解。", kind: "application", reference_answer: "讲解。", rubric: [{ criterion_id: "c1", description: "讲解", weight: 1 }], hints: [] };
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
	const course = await post("/api/courses", { title: "E5.2-B2-B3 阶段零" });
	courseId = ((await course.json()) as { course_id: string }).course_id;

	await stopServer();
	const seeded = await seedLearner();
	await startServer();

	const chains: Chain[] = [];
	chains.push(await runChain(seeded.m1, M1, "correct_understanding", "m1"));
	chains.push(await runChain(seeded.m2, M2, "misconception_present", "m2"));

	const isolation: Array<Record<string, unknown>> = [];
	for (const verdict of Object.keys(ANSWERS) as Array<keyof typeof ANSWERS>) {
		const chain = await runChain(seeded.m1, M1, verdict, `iso_${verdict}`);
		const before = chain.profileBefore.misconceptions.find((item: any) => item.misconception_id === seeded.m1);
		const after = chain.profileAfter.misconceptions.find((item: any) => item.misconception_id === seeded.m1);
		const evidence = chain.attempt.progress.event?.evidence;
		isolation.push({
			verdict,
			diagnosis_verdict: chain.diagnosis.verdict,
			diagnosis_misconception_id: chain.diagnosis.misconception_id,
			profile_misconception_id: seeded.m1,
			status_before: before?.status ?? null,
			status_after: after?.status ?? null,
			evidence_has_misconception_id: evidence ? Object.prototype.hasOwnProperty.call(evidence, "misconception_id") : null,
			evidence_kind: evidence?.kind ?? null,
			stage: chain.attempt.progress.stage,
		});
	}

	const summarize = (chain: Chain) => ({
		session_id: chain.sessionId,
		target_description: chain.offer.description,
		identity: chain.identity,
		question: { question_id: chain.question.question_id, question_version: chain.question.question_version, verification: chain.question.verification },
		verdict: chain.diagnosis.verdict,
		diagnosis_misconception_id: chain.diagnosis.misconception_id,
		stage: chain.attempt.progress.stage,
		evidence_has_misconception_id: chain.attempt.progress.event?.evidence
			? Object.prototype.hasOwnProperty.call(chain.attempt.progress.event.evidence, "misconception_id")
			: null,
		profile_status_before: chain.profileBefore.misconceptions.find((item: any) => item.misconception_id === chain.misconceptionId)?.status ?? null,
		profile_status_after: chain.profileAfter.misconceptions.find((item: any) => item.misconception_id === chain.misconceptionId)?.status ?? null,
	});

	await writeFile(join(OUT, "authority-isolation.json"), JSON.stringify({
		concept_id: CONCEPT,
		seeded,
		chains: chains.map(summarize),
		four_verdicts: isolation,
	}, null, 2) + "\n", "utf-8");

	// Raw records for review: each chain's frozen question and final attempt.
	for (const [index, chain] of chains.entries()) {
		await writeFile(join(OUT, `authority-chain-${index + 1}.json`), JSON.stringify({
			identity: chain.identity,
			offer: chain.offer,
			question: chain.question,
			attempt: chain.attempt,
			diagnosis: chain.diagnosis,
		}, null, 2) + "\n", "utf-8");
	}

	console.log(JSON.stringify({ chains: chains.map(summarize), four_verdicts: isolation }, null, 2));
	await stopServer();
	provider.closeAllConnections();
	await new Promise<void>((yes) => provider.close(() => yes()));
	const real = await realpath(home);
	if (dirname(real) === resolve(tmpdir()) && basename(real).startsWith("inno-b2b3-http-")) {
		await rm(real, { recursive: true, force: true });
	}
}

await main();

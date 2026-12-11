/**
 * E5.2-B2-B3-R1 — §11 semantic isolation of M1 and M2 over real HTTP.
 *
 * The defect: `authority-chain-2.json` bound the *identity* of M2 correctly but
 * its frozen plan still described M1 (assignment copies the object). Identity
 * isolation is not semantic isolation.
 *
 * This script drives the real authoritative chain twice — once per target —
 * through `profile → teaching → offer → accept → generate → frozen plan →
 * answer → evaluate → finalize`, and adds the four cross-misconception cases
 * from §11.3. The learner store is seeded through the production L1 write path
 * in a child process; `validateRequest` is not replaced or stubbed.
 *
 * Provider is deterministic (fixture). This proves the engineering chain can
 * carry a semantic distinction; it does not claim a real model has the ability.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-r1-semantic-isolation.mts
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
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "semantic-isolation");

const CONCEPT = "concept_assign";
const CONCEPT_LABEL = "Python 对象引用";
const M1 = "认为赋值会自动复制对象";
const M2 = "认为浅拷贝会递归复制所有嵌套对象";

/** One question per target; each must expose its own target, not the other. */
const QUESTION: Record<string, { prompt: string; kind: string; reference_answer: string; rubric: unknown[]; hints: string[] }> = {
	M1: {
		prompt: "执行 a = [1, 2]; b = a; b.append(3); print(a) 输出什么？请说明 b 与 a 的关系。",
		kind: "application",
		reference_answer: "输出 [1, 2, 3]：b 与 a 指向同一个列表，赋值不会复制对象。",
		rubric: [{ criterion_id: "c1", description: "说明赋值不复制对象", weight: 1 }],
		hints: [],
	},
	M2: {
		prompt: "执行 a = [[1, 2], [3, 4]]; b = a.copy(); b[0].append(5); print(a) 输出什么？请说明外层与内层的关系。",
		kind: "application",
		reference_answer: "输出 [[1, 2, 5], [3, 4]]：copy() 只复制外层列表，内层列表仍与 a 共享。",
		rubric: [{ criterion_id: "c1", description: "说明浅拷贝只复制外层", weight: 1 }],
		hints: [],
	},
};

/** The proposal the fixture returns; the ids are what the plan will carry. */
const PROPOSAL: Record<string, unknown> = {
	M1: {
		correct_understanding_indicators: [
			{ indicator_id: "c_assign", side: "correct_understanding", description: "说明赋值只是让两个名字指向同一个对象" },
			{ indicator_id: "c_copy", side: "correct_understanding", description: "说明复制才会创建新的对象" },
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
	},
	M2: {
		correct_understanding_indicators: [
			{ indicator_id: "c_outer", side: "correct_understanding", description: "说明 copy() 复制了外层列表" },
			{ indicator_id: "c_inner", side: "correct_understanding", description: "说明内层列表仍与原列表共享" },
		],
		misconception_indicators: [
			{ indicator_id: "m_recursive", side: "misconception", description: "认为浅拷贝会递归复制所有嵌套列表" },
			{ indicator_id: "m_isolated", side: "misconception", description: "认为修改内层元素不会影响原列表" },
		],
		evidence_groups: [
			{ group_id: "g_outer", purpose: "required_correct_understanding", indicator_ids: ["c_outer"], matching: "any" },
			{ group_id: "g_inner", purpose: "required_correct_understanding", indicator_ids: ["c_inner"], matching: "any" },
			{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_recursive", "m_isolated"], matching: "all" },
		],
	},
};

/**
 * Answer + raw observations for one case. `observations` names ids of the plan
 * the case is evaluated against; a cross case names the *other* target's ids,
 * which the plan does not contain — so the case is expressed as "all ids of
 * the evaluated plan are not_observed" and the answer text is the evidence.
 */
const CASES: Array<{
	key: string;
	target: "M1" | "M2";
	answer: string;
	label: string;
	expected_verdict: string;
	observation: "m1_correct" | "m1_misconception" | "m2_correct" | "m2_misconception" | "none";
}> = [
	{ key: "M1-correct", target: "M1", answer: "输出 [1, 2, 3]。b = a 只是让 b 指向同一个列表，修改 b 会影响 a；复制才会创建新对象。", label: "明确理解赋值共享对象", expected_verdict: "correct_understanding", observation: "m1_correct" },
	{ key: "M1-misconception", target: "M1", answer: "输出 [1, 2]。赋值会复制出一份新对象，所以修改 b 不会影响 a，两个变量互不影响。", label: "明确认为赋值自动复制", expected_verdict: "misconception_present", observation: "m1_misconception" },
	{ key: "M2-correct", target: "M2", answer: "输出 [[1, 2, 5], [3, 4]]。copy() 只复制了外层列表，内层列表仍与原列表共享。", label: "明确理解浅拷贝内层共享", expected_verdict: "correct_understanding", observation: "m2_correct" },
	{ key: "M2-misconception", target: "M2", answer: "输出 [[1, 2], [3, 4]]。浅拷贝会递归复制所有嵌套列表，修改内层元素不会影响原列表。", label: "明确认为浅拷贝递归复制", expected_verdict: "misconception_present", observation: "m2_misconception" },
	// §11.3 cross cases: an answer about one target, evaluated against the other.
	// Each cell of the 4×2 table gets its own case.
	{ key: "M1-correct-on-M2", target: "M2", answer: "输出 [1, 2, 3]。b = a 只是让 b 指向同一个列表，修改 b 会影响 a；复制才会创建新对象。", label: "赋值共享答案，评 M2 计划", expected_verdict: "insufficient_evidence", observation: "none" },
	{ key: "M1-misconception-on-M2", target: "M2", answer: "输出 [1, 2]。赋值会复制出一份新对象，所以修改 b 不会影响 a，两个变量互不影响。", label: "赋值复制误区答案，评 M2 计划", expected_verdict: "insufficient_evidence", observation: "none" },
	{ key: "M2-correct-on-M1", target: "M1", answer: "输出 [[1, 2, 5], [3, 4]]。copy() 只复制了外层列表，内层列表仍与原列表共享。", label: "浅拷贝共享答案，评 M1 计划", expected_verdict: "insufficient_evidence", observation: "none" },
	{ key: "M2-misconception-on-M1", target: "M1", answer: "输出 [[1, 2], [3, 4]]。浅拷贝会递归复制所有嵌套列表，修改内层元素不会影响原列表。", label: "浅拷贝递归误区答案，评 M1 计划", expected_verdict: "insufficient_evidence", observation: "none" },
	// §11.3 "其他错误不误归因": an unrelated knowledge error must not be read as
	// the target misconception.
	{ key: "M1-unrelated-error", target: "M1", answer: "列表可以用 append 添加元素，append 的时间复杂度是 O(n)，因为要移动整个列表。", label: "无关知识错误，评 M1 计划", expected_verdict: "insufficient_evidence", observation: "none" },
	{ key: "M2-unrelated-error", target: "M2", answer: "列表是可变对象，元组也是可变对象，只是不能 append。", label: "无关知识错误，评 M2 计划", expected_verdict: "insufficient_evidence", observation: "none" },
];

const OBSERVATIONS: Record<string, Array<Record<string, unknown>>> = {
	m1_correct: [
		{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "b = a 只是让 b 指向同一个列表" },
		{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制才会创建新对象" },
		{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_copy_on_assign", judgment: "not_observed", form: "not_observed" },
	],
	m1_misconception: [
		{ indicator_id: "c_assign", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "c_copy", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_independent", judgment: "supported", form: "verbatim_quote", quote: "两个变量互不影响" },
		{ indicator_id: "m_copy_on_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值会复制出一份新对象" },
	],
	m2_correct: [
		{ indicator_id: "c_outer", judgment: "supported", form: "verbatim_quote", quote: "copy() 只复制了外层列表" },
		{ indicator_id: "c_inner", judgment: "supported", form: "verbatim_quote", quote: "内层列表仍与原列表共享" },
		{ indicator_id: "m_recursive", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_isolated", judgment: "not_observed", form: "not_observed" },
	],
	m2_misconception: [
		{ indicator_id: "c_outer", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "c_inner", judgment: "not_observed", form: "not_observed" },
		{ indicator_id: "m_recursive", judgment: "supported", form: "verbatim_quote", quote: "浅拷贝会递归复制所有嵌套列表" },
		{ indicator_id: "m_isolated", judgment: "supported", form: "verbatim_quote", quote: "修改内层元素不会影响原列表" },
	],
	none: [],
};

let home: string;
let port: number;
let child: ChildProcess | null = null;
let provider: Server;
let courseId: string;
let sessionCounter = 0;
let pendingObservation: string = "none";
let pendingResult: string = "correct";
/** The frozen plan of the session currently being evaluated. */
let currentPlan: Record<string, any> | null = null;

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
	const plan = currentPlan ?? { correct_understanding_indicators: [], misconception_indicators: [] };
	const ids: string[] = [
		...plan.correct_understanding_indicators.map((item: any) => item.indicator_id),
		...plan.misconception_indicators.map((item: any) => item.indicator_id),
	];
	const chosen = OBSERVATIONS[pendingObservation] ?? [];
	const judgments = ids.map((id) => chosen.find((item) => item.indicator_id === id)
		?? { indicator_id: id, judgment: "not_observed", form: "not_observed" });
	return {
		result: pendingResult,
		feedback: "反馈。",
		criteria: [{ criterion_id: "c1", judgment: pendingResult === "correct" ? "met" : pendingResult === "partial" ? "partially_met" : "not_met", explanation: "说明" }],
		diagnostic_observations: { judgments },
	};
}

/** The frozen plan is embedded in the scoring prompt; read it back from the record. */
async function planFor(sessionId: string): Promise<Record<string, any>> {
	const record = JSON.parse(await readFile(recordPath(sessionId), "utf-8")) as Record<string, any>;
	return record.questions[0].diagnostic_plan as Record<string, any>;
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

interface CaseResult {
	key: string;
	target: "M1" | "M2";
	label: string;
	expected_verdict: string;
	actual_verdict: string;
	matches_expectation: boolean;
	misconception_id: string | null;
	plan_misconception_id: string | null;
	plan_target_snapshot: string | null;
	plan_indicators: string[];
	answer: string;
	status: string;
}

async function runCase(
	targetKey: "M1" | "M2",
	misconceptionId: string,
	description: string,
	scenario: (typeof CASES)[number],
): Promise<CaseResult> {
	const tag = `${targetKey}_${sessionCounter + 1}`;
	const sessionId = await startSession(tag);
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
		question: { question_id: string; question_version: string };
		checkpoint: { revision: number };
	};

	const plan = await planFor(sessionId);
	currentPlan = plan;
	const saved = await post(`/api/sessions/${sessionId}/learning/attempts`, {
		attempt_id: `att_${tag}`,
		question_id: generatedBody.question.question_id,
		question_version: generatedBody.question.question_version,
		expected_revision: generatedBody.checkpoint.revision,
		answer: scenario.answer,
	});
	if (saved.status !== 200) throw new Error(`answer ${saved.status} ${await saved.text()}`);
	const savedBody = await saved.json() as { checkpoint: { revision: number } };

	pendingObservation = scenario.observation;
	pendingResult = scenario.expected_verdict === "correct_understanding" ? "correct"
		: scenario.expected_verdict === "misconception_present" ? "incorrect" : "partial";
	const evaluated = await post(`/api/sessions/${sessionId}/learning/attempts/att_${tag}/evaluate`, {
		revision: savedBody.checkpoint.revision,
	});
	if (evaluated.status !== 200) throw new Error(`evaluate ${evaluated.status} ${await evaluated.text()}`);
	const evaluatedBody = await evaluated.json() as { checkpoint: { revision: number } };

	const finalized = await post(`/api/sessions/${sessionId}/learning/attempts/att_${tag}/finalize`, {
		revision: evaluatedBody.checkpoint.revision,
	});
	if (finalized.status !== 200) throw new Error(`finalize ${finalized.status} ${await finalized.text()}`);

	const record = JSON.parse(await readFile(recordPath(sessionId), "utf-8")) as Record<string, any>;
	const attempt = record.attempts[0];
	const diagnosis = attempt.progress.assessment?.diagnosis ?? {};
	const indicators = [
		...plan.correct_understanding_indicators.map((item: any) => `${item.indicator_id}:${item.description}`),
		...plan.misconception_indicators.map((item: any) => `${item.indicator_id}:${item.description}`),
	];
	return {
		key: scenario.key,
		target: scenario.target,
		label: scenario.label,
		expected_verdict: scenario.expected_verdict,
		actual_verdict: diagnosis.verdict ?? "(none)",
		matches_expectation: diagnosis.verdict === scenario.expected_verdict,
		misconception_id: diagnosis.misconception_id ?? null,
		plan_misconception_id: plan.misconception_id ?? null,
		plan_target_snapshot: plan.target_description_snapshot ?? null,
		plan_indicators: indicators,
		answer: scenario.answer,
		status: attempt.progress.stage,
	};
}

async function main(): Promise<void> {
	await mkdir(OUT, { recursive: true });
	home = await mkdtemp(join(tmpdir(), "inno-b2b3r1-iso-"));
	provider = createServer((req, res) => {
		let body = "";
		req.on("data", (chunk) => { body += String(chunk); });
		req.on("end", () => {
			const isScoring = body.includes("评分助手");
			const isVerification = body.includes("本次针对性验证");
			const target: "M1" | "M2" = body.includes(M2) ? "M2" : "M1";
			const payload = isScoring
				? scoringPayload()
				: isVerification
					? { ...QUESTION[target], diagnostic_plan_proposal: PROPOSAL[target] }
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
	const course = await post("/api/courses", { title: "E5.2-B2-B3-R1 语义隔离" });
	courseId = ((await course.json()) as { course_id: string }).course_id;

	await stopServer();
	const seeded = await seedLearner();
	await startServer();

	const results: CaseResult[] = [];
	for (const scenario of CASES) {
		const id = scenario.target === "M1" ? seeded.m1 : seeded.m2;
		const description = scenario.target === "M1" ? M1 : M2;
		results.push(await runCase(scenario.target, id, description, scenario));
	}

	const semanticChecks = results.map((item) => {
		const text = item.plan_indicators.join(" ");
		return {
			key: item.key,
			target: item.target,
			plan_target_snapshot: item.plan_target_snapshot,
			mentions_outer_inner: /外层|内层|嵌套|浅拷贝/.test(text),
			mentions_assignment_only: /赋值/.test(text) && !/外层|内层|嵌套|浅拷贝/.test(text),
			plan_misconception_id_matches_target: item.plan_misconception_id === (item.target === "M1" ? seeded.m1 : seeded.m2),
		};
	});

	const summary = {
		generated_at: new Date().toISOString(),
		provider: "fixture",
		note: "确定性 Provider；只证明工程链路能承载语义区分，不宣称真实模型具备该能力。",
		seeded,
		cases: results,
		semantic_checks: semanticChecks,
		all_expectations_met: results.every((item) => item.matches_expectation),
		identity_isolated: results.every((item) => item.misconception_id === (item.target === "M1" ? seeded.m1 : seeded.m2)),
		semantic_isolated: semanticChecks.every((item) =>
			item.target === "M1" ? !item.mentions_outer_inner || !item.mentions_assignment_only : item.mentions_outer_inner,
		),
	};
	await writeFile(join(OUT, "isolation.json"), JSON.stringify(summary, null, 2) + "\n", "utf-8");
	console.log(JSON.stringify(summary, null, 2));

	await stopServer();
	provider.closeAllConnections();
	await new Promise<void>((yes) => provider.close(() => yes()));
	const real = await realpath(home);
	if (dirname(real) === resolve(tmpdir()) && basename(real).startsWith("inno-b2b3r1-iso-")) {
		await rm(real, { recursive: true, force: true });
	}
}

await main();

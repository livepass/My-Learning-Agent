/**
 * E5.2-B2-B2 browser verification (W01–W17).
 *
 * What it proves:
 *  1. a verification question renders the frozen target and the answer surface;
 *  2. after scoring, the ordinary feedback and the misconception diagnosis are
 *     two distinct blocks, each with its own wording;
 *  3. the verdict display follows the frozen table, and none of the forbidden
 *     "permanently resolved" phrasings ever appear;
 *  4. no plan, indicator id, hash or reference answer leaks into the page;
 *  5. an ordinary question shows no diagnosis block;
 *  6. 390px and the dark theme keep both blocks readable, with no overflow and
 *     no uncaught page errors.
 *
 * Run (web must be built first: `npm run build`):
 *   PLAYWRIGHT_MODULE=/tmp/mla-pw/node_modules/playwright-core \
 *     node docs/e5/E5.2-B2-B1/assets/browser/run.mjs
 *
 * The provider is a deterministic fixture: this is an engineering check of the
 * UI wiring, never evidence of teaching effectiveness.
 */
import { spawn, execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright-core");
const execFileAsync = promisify(execFile);

const output = process.env.B2B2_BROWSER_OUTPUT || resolve("docs/e5/E5.2-B2-B2/assets/browser");
await mkdir(output, { recursive: true });

const failures = [];
const steps = [];
const screenshots = [];

async function stepAsync(id, fn) {
	try {
		console.log(`STEP ${id}`);
		await fn();
		steps.push({ id, status: "PASS" });
	} catch (err) {
		failures.push({ id, message: err?.message ?? String(err) });
		steps.push({ id, status: "FAIL" });
		console.error(`FAIL ${id}: ${err?.message ?? err}`);
	}
}

const D_A = "认为 Python 浅拷贝会递归复制所有嵌套对象";
const CONCEPT = "Python 浅拷贝";

const QUESTION = {
	prompt: [
		"阅读下面的代码：",
		"",
		"a = [[1, 2], [3, 4]]",
		"b = a.copy()",
		"b[0].append(5)",
		"print(a)",
		"",
		"请写出输出，并解释为什么。",
	].join("\n"),
	kind: "application",
	reference_answer: "输出 [[1, 2, 5], [3, 4]]。a.copy() 只创建新的最外层列表，b[0] 与 a[0] 指向同一个内层列表对象。",
	rubric: [
		{ criterion_id: "c1", description: "指出 b 与 a 的最外层列表是两个独立对象", weight: 1 },
		{ criterion_id: "c2", description: "指出 b[0] 与 a[0] 指向同一个内层列表对象", weight: 2 },
		{ criterion_id: "c3", description: "输出为 [[1, 2, 5], [3, 4]]", weight: 1 },
	],
	hints: ["想想 a.copy() 复制到了哪一层"],
};

const PLAN_PROPOSAL = {
	correct_understanding_indicators: [
		{ indicator_id: "c_outer", side: "correct_understanding", description: "说明外层是新列表对象" },
		{ indicator_id: "c_inner", side: "correct_understanding", description: "说明内层列表被共享" },
		{ indicator_id: "c_predict", side: "correct_understanding", description: "能预测修改 b[0] 会影响 a" },
	],
	misconception_indicators: [
		{ indicator_id: "m_recursive", side: "misconception", description: "认为浅拷贝递归复制了内层" },
		{ indicator_id: "m_isolated", side: "misconception", description: "认为修改内层互不影响" },
	],
	evidence_groups: [
		{ group_id: "g_outer", purpose: "required_correct_understanding", indicator_ids: ["c_outer"], matching: "any" },
		{ group_id: "g_inner", purpose: "required_correct_understanding", indicator_ids: ["c_inner"], matching: "any" },
		{ group_id: "g_predict", purpose: "supporting_correct_understanding", indicator_ids: ["c_predict"], matching: "any" },
		{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_recursive", "m_isolated"], matching: "all" },
	],
};

const CORRECT_ANSWER = "输出是 [[1, 2, 5], [3, 4]]。a.copy() 只复制最外层，外层是新的列表对象；内层是同一个列表，所以修改 b[0] 会影响 a。";
const MISCONCEPTION_ANSWER = "输出是 [[1, 2], [3, 4]]。浅拷贝会递归复制所有嵌套对象，内层也被复制，所以修改互不影响。";
// Quotes must be real substrings of this text (§6.5) for the partial case.
const PARTIAL_ANSWER = "输出是 [[1, 2, 5], [3, 4]]。外层是新的列表对象；内层是同一个列表，修改 b[0] 会影响 a；但我认为浅拷贝会递归复制所有嵌套对象。";

function observation(indicator_id, judgment, quote) {
	return judgment === "not_observed"
		? { indicator_id, judgment, form: "not_observed" }
		: { indicator_id, judgment, form: "verbatim_quote", quote };
}

/**
 * Which scripted cognitive state the next scoring call should report. The
 * fixture cannot infer it from the answer text: the plan section inside the
 * scoring prompt also contains the misconception wording, so a text match would
 * misfire. The harness sets this immediately before the answer it applies to.
 */
let scoringMode = "correct";

function observationsFor(mode) {
	if (mode === "misconception") {
		return [
			observation("c_outer", "supported", "浅拷贝会递归复制所有嵌套对象"),
			observation("c_inner", "not_observed"),
			observation("c_predict", "not_observed"),
			observation("m_recursive", "supported", "内层也被复制"),
			observation("m_isolated", "supported", "修改互不影响"),
		];
	}
	if (mode === "partial") {
		// Every required group satisfied, but the two-member signature group is
		// only half supported: R1 must render partial_understanding.
		return [
			observation("c_outer", "supported", "外层是新的列表对象"),
			observation("c_inner", "supported", "内层是同一个列表"),
			observation("c_predict", "supported", "修改 b[0] 会影响 a"),
			observation("m_recursive", "supported", "浅拷贝会递归复制所有嵌套对象"),
			observation("m_isolated", "not_observed"),
		];
	}
	return [
		observation("c_outer", "supported", "外层是新的列表对象"),
		observation("c_inner", "supported", "内层是同一个列表"),
		observation("c_predict", "supported", "修改 b[0] 会影响 a"),
		observation("m_recursive", "not_observed"),
		observation("m_isolated", "not_observed"),
	];
}

function sse(content, finish) {
	return JSON.stringify({
		id: "fixture", object: "chat.completion.chunk", created: 0, model: "dummy",
		choices: [{ index: 0, delta: content ? { role: "assistant", content } : {}, finish_reason: finish }],
	});
}

const home = await mkdtemp(join(tmpdir(), "inno-b2b1-browser-"));
const allocator = createServer();
await new Promise((yes) => allocator.listen(0, "127.0.0.1", yes));
const port = allocator.address().port;
await new Promise((yes) => allocator.close(() => yes()));

const providerBodies = [];
const provider = createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += String(chunk); });
	req.on("end", () => {
		providerBodies.push(body);
		const generation = body.includes("出题助手");
		const scoring = body.includes("评分助手");
		let payload;
		if (generation) {
			payload = JSON.stringify({
				...QUESTION,
				...(body.includes("本次针对性验证") ? { diagnostic_plan_proposal: PLAN_PROPOSAL } : {}),
			});
		} else if (scoring && scoringMode === "fail") {
			// A 500 makes the provider call fail; the attempt must land in
			// evaluation_failed and keep the saved answer.
			res.writeHead(500, { "Content-Type": "application/json" });
			res.end(JSON.stringify({ error: { message: "fixture provider failure" } }));
			return;
		} else if (scoring) {
			const misconception = scoringMode === "misconception";
			const partialMode = scoringMode === "partial";
			payload = JSON.stringify({
				result: misconception ? "partial" : "correct",
				feedback: misconception
					? "输出与解释需要一起修正：浅拷贝只复制最外层。"
					: partialMode
						? "输出正确，但解释里仍保留了“递归复制”的说法。"
						: "理解正确：区分了外层复制与内层共享。",
				criteria: misconception
					? [
						{ criterion_id: "c1", judgment: "met", explanation: "提到了外层。" },
						{ criterion_id: "c2", judgment: "not_met", explanation: "声称内层也被复制。" },
						{ criterion_id: "c3", judgment: "not_met", explanation: "输出错误。" },
					]
					: [
						{ criterion_id: "c1", judgment: "met", explanation: "指出外层独立。" },
						{ criterion_id: "c2", judgment: "met", explanation: "指出内层共享。" },
						{ criterion_id: "c3", judgment: "met", explanation: "输出正确。" },
					],
				...(body.includes("<<<DIAGNOSTIC_PLAN")
					? { diagnostic_observations: { judgments: observationsFor(scoringMode) } }
					: {}),
			});
		} else {
			payload = "{}";
		}
		res.writeHead(200, { "Content-Type": "text/event-stream" });
		res.write(`data: ${sse(payload, null)}\n\n`);
		res.write(`data: ${sse("", "stop")}\n\n`);
		res.end("data: [DONE]\n\n");
	});
});
await new Promise((yes) => provider.listen(0, "127.0.0.1", yes));
const providerPort = provider.address().port;

await mkdir(join(home, "config"), { recursive: true });
await writeFile(join(home, "config", "config.json"), JSON.stringify({
	providers: { fixture: { baseUrl: `http://127.0.0.1:${providerPort}`, apiKey: "fixture", models: [{ id: "dummy" }] } },
	memory: { l1Enabled: true, l2Enabled: false, l3Enabled: false },
}));

let child = null;
const request = (path, options) => fetch(`http://127.0.0.1:${port}${path}`, { ...options, signal: AbortSignal.timeout(60_000) });
const post = (path, body) => request(path, {
	method: "POST",
	...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
});

async function startServer() {
	child = spawn(process.execPath, ["--import", "tsx", resolve("apps/learning-agent/src/server.ts"),
		"--home", home, "--config-dir", join(home, "config"), "--data-dir", join(home, "data"),
		"--workspace", join(home, "workspace"), "--skills-dir", join(home, "skills"), "--port", String(port)],
	{ cwd: process.cwd(), stdio: "ignore" });
	const deadline = Date.now() + 80_000;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error("server exited before readiness");
		try { if ((await request("/health")).ok) return; } catch { /* lazy */ }
		await new Promise((yes) => setTimeout(yes, 200));
	}
	throw new Error("server readiness timeout");
}
async function stopServer() {
	if (!child || child.exitCode !== null) return;
	const exited = new Promise((yes) => child.once("exit", () => yes()));
	child.kill();
	await exited;
}

await startServer();
const courseRes = await post("/api/courses", { title: "Python 基础" });
const courseId = (await courseRes.json()).course_id;
const planRes = await post(`/api/courses/${courseId}/plans`, {
	title: "计划", status: "active", stages: [{ title: "基础", tasks: [{ title: "读材料" }] }],
});
const taskId = (await planRes.json()).tasks[0].task_id;
const startRes = await post(`/api/courses/${courseId}/learning/start`, { task_id: taskId, request_id: "req_browser_1" });
const sessionId = (await startRes.json()).session.session_id;
await stopServer();

// Seed one trusted misconception through the production L1 path in a child.
const store = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/profile-store.ts")).href;
const types = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/types.ts")).href;
const seedScript = `
import { mutateProfile, recordEventAndUpdateProfile, loadProfile } from ${JSON.stringify(store)};
import { createLearningEvent } from ${JSON.stringify(types)};
const dir = process.env.SEED_DIR;
await mutateProfile(dir, (profile) => {
	profile.knowledge_states = [{
		concept_id: "concept_a", concept_name: ${JSON.stringify(CONCEPT)}, domain: "python",
		course_id: process.env.SEED_COURSE, mastery: 0.4, confidence: 0.5, stability: 0.2,
		evidence_ids: [], diagnosis: "", next_actions: [], origin: "derived", state_label: "misconception",
	}];
	profile.misconceptions = [];
});
await recordEventAndUpdateProfile(dir, createLearningEvent(
	"default", "concept_explained",
	{ concept_ids: ["concept_a"], session_id: "s_a" },
	{ concept: "concept_a" },
	{ misconception_candidates: [${JSON.stringify(D_A)}] },
));
const profile = await loadProfile(dir);
process.stdout.write(profile.misconceptions[0].misconception_id);
`;
const seed = await execFileAsync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", seedScript], {
	cwd: process.cwd(),
	timeout: 90_000,
	env: { ...process.env, SEED_DIR: join(home, "data", "learner"), SEED_COURSE: courseId },
});
const misconceptionId = seed.stdout.trim();

await startServer();
// Session 1: formal verification (diagnosis expected). Session 2: ordinary.
// Session 3: formal verification whose answer exhibits the misconception.
await post(`/api/sessions/${sessionId}/learning`, {});
const startRes2 = await post(`/api/courses/${courseId}/learning/start`, { request_id: "req_browser_2" });
const plainSession = (await startRes2.json()).session.session_id;
await post(`/api/sessions/${plainSession}/learning`, {});
const startRes3 = await post(`/api/courses/${courseId}/learning/start`, { request_id: "req_browser_3" });
const misSession = (await startRes3.json()).session.session_id;
await post(`/api/sessions/${misSession}/learning`, {});
// A fourth session whose scoring call fails once, for the recovery-path check.
const startRes4 = await post(`/api/courses/${courseId}/learning/start`, { request_id: "req_browser_fail" });
const failSession = (await startRes4.json()).session.session_id;
await post(`/api/sessions/${failSession}/learning`, {});
// A fifth session for the R1 partial-understanding case.
const startRes5 = await post(`/api/courses/${courseId}/learning/start`, { request_id: "req_browser_partial" });
const partialSession = (await startRes5.json()).session.session_id;
await post(`/api/sessions/${partialSession}/learning`, {});
await stopServer();

/**
 * A teaching invitation exists only after a completed teaching turn (E5.2-B1-F02).
 * This child drives the production record store directly, exactly as the chat
 * route does at the end of a lesson, and prints the resulting offer handles.
 */
const teachingScript = `
import { LearningRecordStore } from ${JSON.stringify(pathToFileURL(resolve("apps/learning-agent/src/learning/record-store.ts")).href)};
import { SessionMetaStore } from ${JSON.stringify(pathToFileURL(resolve("apps/learning-agent/src/shared/session-meta-store.ts")).href)};
import { loadProfile, loadEvents } from ${JSON.stringify(store)};
import { resolveRepairTarget } from ${JSON.stringify(pathToFileURL(resolve("apps/learning-agent/src/learning/repair-target.ts")).href)};
const dataDir = process.env.DATA_DIR;
const learnerDir = process.env.LEARNER_DIR;
const courseId = process.env.COURSE_ID;
const misconceptionId = process.env.MISCONCEPTION_ID;
const meta = new SessionMetaStore({ dataDir });
const recordStore = new LearningRecordStore({ dataDir, metaStore: meta });
const profile = await loadProfile(learnerDir);
const events = await loadEvents(learnerDir);
const out = {};
for (const sessionId of process.env.SESSIONS.split(",")) {
	const resolved = resolveRepairTarget({
		profile, events, concept_id: "concept_a", course_id: courseId,
		candidate_id: misconceptionId, source: "learner_selected", now: new Date(),
	});
	if (resolved.status !== "ok") throw new Error("target refused: " + resolved.code);
	const executionId = "exec_browser_" + sessionId;
	await recordStore.beginTeachingTarget(sessionId, { executionId, target: resolved.target });
	const completed = await recordStore.completeTeachingTarget(sessionId, executionId);
	const offerId = completed?.teaching_offer?.offer_id;
	if (!offerId) throw new Error("offer missing for " + sessionId);
	const accepted = await recordStore.setPendingRepairTarget(sessionId, completed.teaching_offer);
	if (!accepted.pending_repair_target) throw new Error("pending target missing");
	out[sessionId] = offerId;
}
await recordStore.close();
await meta.close();
process.stdout.write(JSON.stringify(out));
`;
const teaching = await execFileAsync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", teachingScript], {
	cwd: process.cwd(),
	timeout: 90_000,
	env: {
		...process.env,
		DATA_DIR: join(home, "data"),
		LEARNER_DIR: join(home, "data", "learner"),
		COURSE_ID: courseId,
		MISCONCEPTION_ID: misconceptionId,
		SESSIONS: `${sessionId},${misSession},${failSession},${partialSession}`,
	},
});
const offers = JSON.parse(teaching.stdout.trim());

await startServer();
const generated = await post(`/api/sessions/${sessionId}/learning/questions/generate`, {
	concept: CONCEPT,
	concept_id: "concept_a",
	request_id: "req_browser_q1",
	expected_revision: 1,
	allow_model_fallback: true,
	intent: "misconception_verification",
	repair_offer_id: offers[sessionId],
});
if (generated.status !== 200) throw new Error(`generation failed: ${generated.status} ${await generated.text()}`);

const plainGenerated = await post(`/api/sessions/${plainSession}/learning/questions/generate`, {
	concept: CONCEPT,
	concept_id: "concept_a",
	request_id: "req_browser_q2",
	expected_revision: 1,
	allow_model_fallback: true,
});
if (plainGenerated.status !== 200) throw new Error(`ordinary generation failed: ${plainGenerated.status}`);

const misGenerated = await post(`/api/sessions/${misSession}/learning/questions/generate`, {
	concept: CONCEPT,
	concept_id: "concept_a",
	request_id: "req_browser_q3",
	expected_revision: 1,
	allow_model_fallback: true,
	intent: "misconception_verification",
	repair_offer_id: offers[misSession],
});
if (misGenerated.status !== 200) throw new Error(`misconception generation failed: ${misGenerated.status}`);

const failGenerated = await post(`/api/sessions/${failSession}/learning/questions/generate`, {
	concept: CONCEPT,
	concept_id: "concept_a",
	request_id: "req_browser_qfail",
	expected_revision: 1,
	allow_model_fallback: true,
	intent: "misconception_verification",
	repair_offer_id: offers[failSession],
});
if (failGenerated.status !== 200) throw new Error(`failure-session generation failed: ${failGenerated.status} ${await failGenerated.text()}`);

const partialGenerated = await post(`/api/sessions/${partialSession}/learning/questions/generate`, {
	concept: CONCEPT,
	concept_id: "concept_a",
	request_id: "req_browser_qpartial",
	expected_revision: 1,
	allow_model_fallback: true,
	intent: "misconception_verification",
	repair_offer_id: offers[partialSession],
});
if (partialGenerated.status !== 200) throw new Error(`partial-session generation failed: ${partialGenerated.status} ${await partialGenerated.text()}`);

const browser = await chromium.launch({
	headless: true,
	executablePath: process.env.B2B1_CHROME || "C:////Program Files////Google////Chrome////Application////chrome.exe",
	args: ["--disable-gpu"],
});
const base = `http://127.0.0.1:${port}`;

/** Open the practice page the way in-app navigation does. */
async function openPractice(target, session) {
	await target.goto(`${base}/?page=learn&session=${encodeURIComponent(session)}`, { waitUntil: "networkidle" });
	await target.waitForFunction(() => Boolean(document.querySelector(".mla-chat, .mla-learn")), null, { timeout: 20_000 });
	await target.evaluate((nextSession) => {
		const url = new URL(window.location.href);
		url.search = "";
		url.searchParams.set("page", "practice");
		url.searchParams.set("session", nextSession);
		window.history.pushState({}, "", url.toString());
		window.dispatchEvent(new PopStateEvent("popstate"));
	}, session);
	await target.waitForFunction(() => window.location.search.includes("page=practice"), null, { timeout: 10_000 });
}

/** Fill, submit, score, record — the three-step flow, each awaited. */
async function answerAndScore(page, answer) {
	const area = page.locator("#practice-answer-input");
	await area.waitFor({ state: "visible", timeout: 20_000 });
	await area.fill(answer);
	await page.getByRole("button", { name: "提交作答", exact: true }).click();
	await page.getByRole("button", { name: "开始评分", exact: true }).waitFor({ state: "visible", timeout: 30_000 });
	await page.getByRole("button", { name: "开始评分", exact: true }).click();
	await page.locator(".mla-practice-feedback").first().waitFor({ state: "visible", timeout: 30_000 });
}

try {
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	const page = await context.newPage();
	const pageErrors = [];
	page.on("pageerror", (error) => pageErrors.push(error.message));

	await stepAsync("W01 verification question shows its frozen target", async () => {
		await openPractice(page, sessionId);
		await page.getByText(D_A, { exact: false }).first().waitFor({ state: "visible", timeout: 20_000 });
		const note = page.locator(".mla-practice-verification");
		if (await note.count() !== 1) throw new Error(`verification block count ${await note.count()}`);
		if (!(await note.innerText()).includes(D_A)) throw new Error("target missing from verification block");
		if (await page.locator(".mla-practice-prompt").count() !== 1) throw new Error("prompt missing");
	});

	await stepAsync("W02 no plan, indicator or hash leaks before answering", async () => {
		const html = await page.content();
		for (const needle of ["diagnostic_plan", "c_outer", "c_inner", "m_recursive", "answer_sha256", "g_signature"]) {
			if (html.includes(needle)) throw new Error(`leaked ${needle}`);
		}
		if (html.includes(misconceptionId)) throw new Error("misconception id leaked");
		if (html.includes(QUESTION.reference_answer)) throw new Error("reference answer leaked");
		if (html.includes("输出 [[1, 2, 5], [3, 4]]。a.copy()")) throw new Error("reference answer leaked (prefix)");
	});

	await stepAsync("W03 answering and scoring produces two distinct blocks", async () => {
		await answerAndScore(page, CORRECT_ANSWER);
		const feedback = page.locator(".mla-practice-feedback");
		const diagnosis = page.locator(".mla-practice-diagnosis");
		if (await feedback.count() !== 1) throw new Error(`feedback block count ${await feedback.count()}`);
		if (await diagnosis.count() !== 1) throw new Error(`diagnosis block count ${await diagnosis.count()}`);
		const feedbackText = await feedback.innerText();
		const diagnosisText = await diagnosis.innerText();
		// The ordinary dimension: score + rubric.
		if (!feedbackText.includes("评分")) throw new Error("ordinary feedback lacks its title");
		if (!(await page.locator(".mla-practice-feedback-score").count())) throw new Error("score missing");
		if (!(await page.locator(".mla-practice-criterion").count())) throw new Error("rubric criteria missing");
		// The diagnosis dimension: verdict badge + server wording, and no score.
		if (!diagnosisText.includes("专项误区诊断")) throw new Error(`diagnosis title missing: ${diagnosisText}`);
		if (!diagnosisText.includes("支持正确理解")) throw new Error(`unexpected verdict wording: ${diagnosisText}`);
		if (/\d+(\.\d+)?\s*分/.test(diagnosisText)) throw new Error("diagnosis block repeats the score");
	});

	await stepAsync("W04 the verdict display table is followed", async () => {
		const text = await page.locator(".mla-practice-diagnosis").innerText();
		const forbidden = ["误区已永久消除", "已完全掌握", "长期修复完成", "已修复"];
		for (const phrase of forbidden) {
			if (text.includes(phrase)) throw new Error(`forbidden wording: ${phrase}`);
		}
		if (!text.includes("本次回答提供了支持正确理解的证据")) throw new Error("server summary missing");
	});

	await stepAsync("W05 no internal identity appears after scoring", async () => {
		const html = await page.content();
		for (const needle of ["c_outer", "c_inner", "m_recursive", "answer_sha256", "positive_sources", "satisfied_groups", "diagnostic_plan"]) {
			if (html.includes(needle)) throw new Error(`leaked ${needle} after scoring`);
		}
		if (html.includes(misconceptionId)) throw new Error("misconception id leaked after scoring");
	});

	await stepAsync("W06 recording the result keeps both blocks", async () => {
		await page.getByRole("button", { name: "记录本次学习结果", exact: true }).click();
		await page.getByText("已将正式证据纳入学习档案", { exact: false }).first().waitFor({ state: "visible", timeout: 30_000 });
		if (await page.locator(".mla-practice-feedback").count() !== 1) throw new Error("feedback disappeared after recording");
		if (await page.locator(".mla-practice-diagnosis").count() !== 1) throw new Error("diagnosis disappeared after recording");
		// Both dimensions must be visible in one frame: scroll the diagnosis block
		// to the middle so the ordinary feedback above it stays in view.
		await page.locator(".mla-practice-diagnosis").scrollIntoViewIfNeeded();
		await page.evaluate(() => window.scrollBy(0, 180));
		screenshots.push("01-diagnosis-correct-understanding.png");
		await page.screenshot({ path: join(output, "01-diagnosis-correct-understanding.png") });
	});

	await stepAsync("W07 a misconception answer shows misconception_present", async () => {
		await openPractice(page, misSession);
		await page.locator(".mla-practice-verification").first().waitFor({ state: "visible", timeout: 20_000 });
		scoringMode = "misconception";
		await answerAndScore(page, MISCONCEPTION_ANSWER);
		scoringMode = "correct";
		const diagnosisText = await page.locator(".mla-practice-diagnosis").innerText();
		if (!diagnosisText.includes("仍体现目标误区")) throw new Error(`unexpected verdict wording: ${diagnosisText}`);
		if (!diagnosisText.includes("本次回答仍体现目标误区")) throw new Error("server summary missing");
		const feedbackText = await page.locator(".mla-practice-feedback").innerText();
		// Ordinary score and diagnosis may disagree; both are shown, separately.
		if (feedbackText.includes("仍体现目标误区")) throw new Error("verdict bled into the ordinary feedback");
		await page.locator(".mla-practice-diagnosis").scrollIntoViewIfNeeded();
		await page.evaluate(() => window.scrollBy(0, 180));
		screenshots.push("02-diagnosis-misconception-present.png");
		await page.screenshot({ path: join(output, "02-diagnosis-misconception-present.png") });
	});

	await stepAsync("W08 an ordinary question shows no diagnosis block", async () => {
		await openPractice(page, plainSession);
		await page.locator(".mla-practice-prompt").first().waitFor({ state: "visible", timeout: 20_000 });
		if (await page.locator(".mla-practice-verification").count() !== 0) throw new Error("ordinary question rendered a verification block");
		await answerAndScore(page, CORRECT_ANSWER);
		if (await page.locator(".mla-practice-diagnosis").count() !== 0) throw new Error("ordinary question rendered a diagnosis block");
		if (await page.locator(".mla-practice-feedback").count() !== 1) throw new Error("ordinary feedback missing");
		screenshots.push("03-ordinary-practice.png");
		await page.screenshot({ path: join(output, "03-ordinary-practice.png") });
	});

	await stepAsync("W08b an incomplete signature group shows partial_understanding (R1 F01)", async () => {
		await openPractice(page, partialSession);
		await page.locator(".mla-practice-verification").first().waitFor({ state: "visible", timeout: 20_000 });
		scoringMode = "partial";
		await answerAndScore(page, PARTIAL_ANSWER);
		scoringMode = "correct";
		const diagnosis = page.locator(".mla-practice-diagnosis");
		if (await diagnosis.count() !== 1) throw new Error("partial case rendered no diagnosis block");
		const text = await diagnosis.innerText();
		// The R1 rule: partially supported signature + full required groups must
		// NOT read as "correct understanding".
		if (!text.includes("部分正确理解")) throw new Error(`expected partial_understanding wording, got: ${text}`);
		if (text.includes("支持正确理解")) throw new Error("partial case wrongly shown as correct understanding");
		for (const phrase of ["误区已永久消除", "已完全掌握", "长期修复完成", "已修复"]) {
			if (text.includes(phrase)) throw new Error(`forbidden wording: ${phrase}`);
		}
		const html = await page.content();
		for (const needle of ["c_outer", "m_recursive", "m_isolated", "incomplete_signature", "answer_sha256", "diagnostic_plan"]) {
			if (html.includes(needle)) throw new Error(`leaked ${needle} in partial case`);
		}
		await diagnosis.scrollIntoViewIfNeeded();
		await page.evaluate(() => window.scrollBy(0, 180));
		screenshots.push("07-partial-understanding.png");
		await page.screenshot({ path: join(output, "07-partial-understanding.png") });
	});

	await stepAsync("W09 dark theme keeps both blocks readable", async () => {
		const dark = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
		const dp = await dark.newPage();
		await dp.addInitScript(() => {
			try { window.localStorage.setItem("inno.theme", "dark"); } catch { /* ignore */ }
			document.documentElement.setAttribute("data-theme", "dark");
		});
		await openPractice(dp, sessionId);
		await dp.locator(".mla-practice-diagnosis").first().waitFor({ state: "visible", timeout: 20_000 });
		const applied = await dp.evaluate(() => document.documentElement.getAttribute("data-theme"));
		if (applied !== "dark") throw new Error(`theme not applied: ${applied}`);
		const styles = await dp.evaluate(() => {
			const block = document.querySelector(".mla-practice-diagnosis");
			const text = document.querySelector(".mla-practice-diagnosis-text");
			const read = (el) => el ? getComputedStyle(el) : null;
			const b = read(block);
			const t = read(text);
			return b && t ? { background: b.backgroundColor, border: b.borderColor, color: t.color } : null;
		});
		if (!styles) throw new Error("diagnosis block missing in dark theme");
		if (styles.background === "rgba(0, 0, 0, 0)" && styles.border === "rgba(0, 0, 0, 0)") {
			throw new Error("diagnosis block has no themed surface");
		}
		const overflow = await dp.evaluate(() => document.documentElement.scrollWidth > innerWidth);
		if (overflow) throw new Error("horizontal overflow in dark theme");
		await dp.locator(".mla-practice-diagnosis").scrollIntoViewIfNeeded();
		await dp.evaluate(() => window.scrollBy(0, 180));
		screenshots.push("04-dark-theme.png");
		await dp.screenshot({ path: join(output, "04-dark-theme.png") });
		await dark.close();
	});

	await stepAsync("W10 390px keeps both blocks inside the viewport", async () => {
		const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
		const mp = await mobile.newPage();
		await openPractice(mp, sessionId);
		await mp.locator(".mla-practice-diagnosis").first().waitFor({ state: "visible", timeout: 20_000 });
		const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > innerWidth);
		if (overflow) throw new Error("horizontal overflow at 390px");
		const box = await mp.locator(".mla-practice-diagnosis").boundingBox();
		if (!box || box.x < 0 || box.x + box.width > 390 + 1) throw new Error("diagnosis block outside the viewport");
		const feedbackBox = await mp.locator(".mla-practice-feedback").boundingBox();
		if (!feedbackBox || feedbackBox.x + feedbackBox.width > 390 + 1) throw new Error("feedback block outside the viewport");
		// The practice column scrolls inside the app shell, so scroll the diagnosis
		// into view and capture the viewport: that is what a phone actually shows.
		await mp.locator(".mla-practice-diagnosis").scrollIntoViewIfNeeded();
		await mp.evaluate(() => window.scrollBy(0, 220));
		screenshots.push("05-mobile-390.png");
		await mp.screenshot({ path: join(output, "05-mobile-390.png") });
		await mobile.close();
	});

	await stepAsync("W11 the frozen target survives a reload (server-persisted)", async () => {
		await page.reload({ waitUntil: "networkidle" });
		await openPractice(page, sessionId);
		await page.locator(".mla-practice-diagnosis").first().waitFor({ state: "visible", timeout: 20_000 });
		const text = await page.locator(".mla-practice-verification").innerText();
		if (!text.includes(D_A)) throw new Error("target lost after reload");
		const diagnosisText = await page.locator(".mla-practice-diagnosis").innerText();
		if (!diagnosisText.includes("支持正确理解")) throw new Error(`diagnosis lost after reload: ${diagnosisText}`);
	});

	await stepAsync("W12 the score and the diagnosis stay separate after recording", async () => {
		// The ordinary dimension is the rubric score; the diagnosis is its own
		// badge. Neither block may borrow the other's content.
		const feedback = await page.locator(".mla-practice-feedback").innerText();
		const diagnosis = await page.locator(".mla-practice-diagnosis").innerText();
		if (!/得分\s*\d+\s*\/\s*\d+/.test(feedback)) throw new Error("ordinary score missing");
		if (!feedback.includes("评价维度")) throw new Error("rubric dimension missing");
		if (diagnosis.includes("得分")) throw new Error("diagnosis repeated the score");
		if (feedback.includes("专项误区诊断")) throw new Error("diagnosis title bled into the feedback");
		const verdicts = ["支持正确理解", "仍体现目标误区", "部分正确理解", "证据不足"];
		const matches = verdicts.filter((item) => diagnosis.includes(item));
		if (matches.length !== 1) throw new Error(`diagnosis must show exactly one verdict, got ${matches.join(",")}`);
	});

	await stepAsync("W13 a failed evaluation keeps the saved answer and shows no diagnosis", async () => {
		// A dedicated session whose scoring call fails once: the retry path must
		// not fabricate a diagnosis, and the answer stays visible.
		scoringMode = "fail";
		await openPractice(page, failSession);
		await page.locator(".mla-practice-prompt").first().waitFor({ state: "visible", timeout: 20_000 });
		const area = page.locator("#practice-answer-input");
		await area.fill(CORRECT_ANSWER);
		await page.getByRole("button", { name: "提交作答", exact: true }).click();
		await page.getByRole("button", { name: "开始评分", exact: true }).waitFor({ state: "visible", timeout: 30_000 });
		await page.getByRole("button", { name: "开始评分", exact: true }).click();
		await page.getByRole("button", { name: "重新评分", exact: true }).waitFor({ state: "visible", timeout: 30_000 });
		if (await page.locator(".mla-practice-diagnosis").count() !== 0) throw new Error("failed evaluation rendered a diagnosis");
		const shown = await page.locator("#practice-answer-input").inputValue();
		if (shown !== CORRECT_ANSWER) throw new Error("saved answer not shown after a failed evaluation");
		scoringMode = "correct";
		screenshots.push("06-evaluation-failed.png");
		await page.screenshot({ path: join(output, "06-evaluation-failed.png") });
	});

	await stepAsync("W15 public network responses never leak internal diagnosis data", async () => {
		// Re-open the scored verification session and inspect the JSON the page
		// actually received, not just the rendered DOM.
		const responses = [];
		const listener = async (response) => {
			const url = response.url();
			if (!url.includes("/learning")) return;
			const type = response.headers()["content-type"] ?? "";
			if (!type.includes("application/json")) return;
			try { responses.push({ url, text: await response.text() }); } catch { /* body already gone */ }
		};
		page.on("response", listener);
		await openPractice(page, sessionId);
		await page.locator(".mla-practice-diagnosis").first().waitFor({ state: "visible", timeout: 20_000 });
		await page.waitForTimeout(500);
		page.off("response", listener);
		if (responses.length === 0) throw new Error("no learning JSON response captured");
		for (const { url, text } of responses) {
			for (const needle of ["diagnostic_plan", "answer_sha256", "positive_sources", "satisfied_groups", "c_outer", "m_recursive", "incomplete_signature", "misconception_id", "basis"]) {
				if (text.includes(needle)) throw new Error(`leaked ${needle} in ${url}`);
			}
		}
	});

	await stepAsync("W16 different attempts never cross diagnoses", async () => {
		// The failed session has no diagnosis; the scored session does. Navigating
		// between them must not carry the other attempt's block.
		await openPractice(page, failSession);
		await page.locator(".mla-practice-prompt").first().waitFor({ state: "visible", timeout: 20_000 });
		if (await page.locator(".mla-practice-diagnosis").count() !== 0) throw new Error("failed session showed another attempt's diagnosis");
		await openPractice(page, sessionId);
		await page.locator(".mla-practice-diagnosis").first().waitFor({ state: "visible", timeout: 20_000 });
		const text = await page.locator(".mla-practice-diagnosis").innerText();
		if (!text.includes("支持正确理解")) throw new Error("scored session lost its own diagnosis after switching");
	});

	await stepAsync("W17 switching sessions clears the previous diagnosis", async () => {
		// The ordinary session must not inherit the verification session's block.
		await openPractice(page, plainSession);
		await page.locator(".mla-practice-prompt").first().waitFor({ state: "visible", timeout: 20_000 });
		if (await page.locator(".mla-practice-diagnosis").count() !== 0) throw new Error("ordinary session inherited a diagnosis");
		if (await page.locator(".mla-practice-verification").count() !== 0) throw new Error("ordinary session inherited a verification target");
	});

	await stepAsync("W14 no page errors during the run", async () => {
		if (pageErrors.length > 0) throw new Error(`page errors: ${pageErrors.join(" | ")}`);
	});
	await context.close();
} finally {
	await browser.close();
	await stopServer();
	provider.closeAllConnections();
	await new Promise((yes) => provider.close(() => yes()));
}

const summary = {
	scenarios: steps.length,
	failures,
	steps,
	screenshots,
	provider: "deterministic fixture (engineering check, not a real model)",
	frozenTarget: { description: D_A, session: sessionId },
	providerBodies: providerBodies.length,
};
await writeFile(join(output, "browser-summary.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf-8");
await writeFile(join(output, "browser-run.txt"), steps.map((item) => `${item.status} ${item.id}`).join("\n") + `\nSUMMARY ${JSON.stringify({ scenarios: steps.length, failures: failures.length })}\n`, "utf-8");
console.log(`SUMMARY ${JSON.stringify({ scenarios: steps.length, failures: failures.length })}`);
process.exit(failures.length === 0 ? 0 : 1);

/**
 * E5.2-B1-Final browser verification (ENGINEERING_FUNCTIONAL_VALIDATION).
 *
 * Provider: deterministic fixture, NOT a real model. This validates the real
 * user operation path and the server-side target continuity, not pedagogical
 * quality.
 *
 * Scenarios (task book section 10):
 *  1. formal misconception teaching -> server invitation appears; a failed
 *     teaching turn shows no invitation;
 *  2. clicking the invitation in the page really enters practice and generates
 *     the question (no pre-built question injected by this script);
 *  3. a history-only misconception produces no formal verification label while
 *     ordinary learning still works;
 *  4. ordinary AI learning / ordinary practice stay compatible;
 *  5. reload / re-open keeps the frozen target, a forged URL cannot invent an
 *     invitation, 390px viewport works, no page errors.
 *
 * Run:
 *   PLAYWRIGHT_MODULE=.tmp/pw/node_modules/playwright-core \
 *   node docs/e5/E5.2-B1-Final/assets/browser/run.mjs
 */
import { spawn, execFile } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const playwrightModule = resolve(process.env.PLAYWRIGHT_MODULE || ".tmp/pw/node_modules/playwright-core");
const { chromium } = require(playwrightModule);
const execFileAsync = promisify(execFile);

const output = process.env.B1F_BROWSER_OUTPUT || resolve("docs/e5/E5.2-B1-Final/assets/browser");
const chrome = process.env.B1F_CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const failures = [];
const steps = [];
const screenshots = [];
const pageErrors = [];

const CONCEPT_A = "concept_a";
const CONCEPT_H = "concept_hist";
const D1 = "把浅拷贝当成深拷贝";
const D2 = "认为赋值会复制对象";
const D_HIST = "历史遗留：把引用相等当成值相等";

const ANSWER = {
	prompt: "请解释 Python 中变量赋值与对象复制的区别。",
	kind: "application",
	reference_answer: "赋值绑定名字到对象，复制创建新的对象。",
	rubric: [
		{ criterion_id: "c1", description: "指出赋值不复制对象", weight: 2 },
		{ criterion_id: "c2", description: "说明复制创建新对象", weight: 1 },
	],
	hints: ["先想想两个名字指向什么"],
};

function sse(content, finish) {
	return JSON.stringify({
		id: "fixture", object: "chat.completion.chunk", created: 0, model: "dummy",
		choices: [{ index: 0, delta: content ? { role: "assistant", content } : {}, finish_reason: finish }],
	});
}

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

const home = await mkdtemp(join(tmpdir(), "inno-b1f-browser-"));
const allocator = createServer();
await new Promise((yes) => allocator.listen(0, "127.0.0.1", yes));
const port = allocator.address().port;
await new Promise((yes) => allocator.close(() => yes()));

let chatFailure = false;
const providerBodies = [];
const provider = createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => { body += String(chunk); });
	req.on("end", () => {
		providerBodies.push(body);
		const generation = body.includes("出题助手");
		if (!generation && chatFailure) {
			res.writeHead(500, { "Content-Type": "text/plain" });
			res.end("fixture chat failure");
			return;
		}
		const payload = generation
			? JSON.stringify(ANSWER)
			: "好的，我们来针对这条误区做一次讲解：赋值只绑定名字，复制才会创建新对象。";
		res.writeHead(200, { "Content-Type": "text/event-stream" });
		res.write(`data: ${sse(payload.slice(0, 120), null)}\n\n`);
		res.write(`data: ${sse(payload.slice(120), null)}\n\n`);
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
const get = (path) => request(path);

async function startServer() {
	child = spawn(process.execPath, ["--import", "tsx", resolve("apps/learning-agent/src/server.ts"),
		"--home", home, "--config-dir", join(home, "config"), "--data-dir", join(home, "data"),
		"--workspace", join(home, "workspace"), "--skills-dir", join(home, "skills"), "--port", String(port)],
	{ cwd: process.cwd(), stdio: "ignore" });
	const deadline = Date.now() + 80_000;
	while (Date.now() < deadline) {
		if (child.exitCode !== null) throw new Error("server exited before readiness");
		try { if ((await request("/health")).ok) return; } catch { /* lazy bootstrap */ }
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
const created = await post("/api/courses", { title: "Python 基础" });
if (created.status !== 201) throw new Error(`course creation failed: ${created.status}`);
const courseId = (await created.json()).course_id;
await stopServer();

// Seed through the real L1 write path: two legal misconceptions under ONE
// concept/course, plus a pre-B1 history-only row.
const store = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/profile-store.ts")).href;
const types = pathToFileURL(resolve("apps/learning-agent/src/memory/learner/types.ts")).href;
const seedScript = `
import { mutateProfile, recordEventAndUpdateProfile, loadProfile } from ${JSON.stringify(store)};
import { createLearningEvent } from ${JSON.stringify(types)};
const dir = process.env.SEED_DIR;
const course = process.env.SEED_COURSE;
const state = (conceptId, label) => ({
	concept_id: conceptId, concept_name: label, domain: "python", course_id: course,
	mastery: 0.4, confidence: 0.5, stability: 0.2, evidence_ids: [],
	diagnosis: "", next_actions: [], origin: "derived", state_label: "misconception",
});
await mutateProfile(dir, (profile) => {
	profile.knowledge_states = [
		state(${JSON.stringify(CONCEPT_A)}, "Python 变量赋值与复制"),
		state(${JSON.stringify(CONCEPT_H)}, "Python 历史知识点"),
	];
	profile.misconceptions = [];
});
const candidate = (conceptId, description) => createLearningEvent(
	"default", "concept_explained",
	{ concept_ids: [conceptId], session_id: "s_" + conceptId },
	{ concept: conceptId },
	{ misconception_candidates: [description] },
);
await recordEventAndUpdateProfile(dir, candidate(${JSON.stringify(CONCEPT_A)}, ${JSON.stringify(D1)}));
await recordEventAndUpdateProfile(dir, candidate(${JSON.stringify(CONCEPT_A)}, ${JSON.stringify(D2)}));
await recordEventAndUpdateProfile(dir, candidate(${JSON.stringify(CONCEPT_H)}, ${JSON.stringify(D_HIST)}));
await mutateProfile(dir, (profile) => {
	for (const item of profile.misconceptions) {
		if (item.description === ${JSON.stringify(D_HIST)}) delete item.origin_event_id;
	}
});
const profile = await loadProfile(dir);
const id = (description) => profile.misconceptions.find((item) => item.description === description).misconception_id;
process.stdout.write(JSON.stringify({
	m1: id(${JSON.stringify(D1)}), m2: id(${JSON.stringify(D2)}), hist: id(${JSON.stringify(D_HIST)}),
}));
`;
const seed = await execFileAsync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", seedScript], {
	cwd: process.cwd(),
	timeout: 90_000,
	env: { ...process.env, SEED_DIR: join(home, "data", "learner"), SEED_COURSE: courseId },
});
const { m1, m2, hist } = JSON.parse(seed.stdout);
await startServer();

const base = `http://127.0.0.1:${port}`;
const actionUrl = (conceptId, miscId) => `${base}/?page=learn&course=${encodeURIComponent(courseId)}&intent=action&action=learn&action_concept_id=${encodeURIComponent(conceptId)}&action_course_id=${encodeURIComponent(courseId)}&action_reason=active_misconception&action_misconception_id=${encodeURIComponent(miscId)}`;

/** Open a conversation on the learn page (which owns that effect), then switch. */
async function openPractice(target, session, extraQuery = {}) {
	await target.goto(`${base}/?page=learn&session=${encodeURIComponent(session)}`, { waitUntil: "networkidle" });
	await target.waitForFunction(() => Boolean(document.querySelector(".mla-chat, .mla-learn")), null, { timeout: 20_000 });
	await target.evaluate(({ sessionId, query }) => {
		const url = new URL(window.location.href);
		url.search = "";
		url.searchParams.set("page", "practice");
		url.searchParams.set("session", sessionId);
		for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
		window.history.pushState({}, "", url.toString());
		window.dispatchEvent(new PopStateEvent("popstate"));
	}, { sessionId: session, query: extraQuery });
	await target.waitForFunction(() => window.location.search.includes("page=practice"), null, { timeout: 10_000 });
}

/** Create a separate ordinary conversation and question through the API. */
async function ordinaryPracticeSession() {
	const plan = await post(`/api/courses/${courseId}/plans`, {
		title: "普通练习计划", status: "active",
		stages: [{ title: "基础", tasks: [{ title: "读材料" }] }],
	});
	const taskId = (await plan.json()).tasks[0].task_id;
	const started = await post(`/api/courses/${courseId}/learning/start`, {
		task_id: taskId, request_id: "req_b1f_browser_plain",
	});
	const session = (await started.json()).session.session_id;
	await post(`/api/sessions/${session}/learning`, {});
	const generated = await post(`/api/sessions/${session}/learning/questions/generate`, {
		concept: "Python 变量赋值与复制",
		concept_id: CONCEPT_A,
		request_id: "req_b1f_browser_plain_q",
		expected_revision: 1,
		allow_model_fallback: true,
	});
	if (generated.status !== 200) throw new Error(`ordinary generation failed: ${generated.status}`);
	return session;
}

/** A fresh conversation with no question and no teaching invitation. */
async function emptySession(tag) {
	const plan = await post(`/api/courses/${courseId}/plans`, {
		title: `${tag} 计划`, status: "active",
		stages: [{ title: "基础", tasks: [{ title: `读材料 ${tag}` }] }],
	});
	const taskId = (await plan.json()).tasks[0].task_id;
	const started = await post(`/api/courses/${courseId}/learning/start`, {
		task_id: taskId, request_id: `req_b1f_browser_${tag}`,
	});
	const session = (await started.json()).session.session_id;
	await post(`/api/sessions/${session}/learning`, {});
	return session;
}

async function readRecord(session) {
	return JSON.parse(await readFile(join(home, "data", "learning", `${session}.json`), "utf8"));
}

const browser = await chromium.launch({ headless: true, executablePath: chrome, args: ["--disable-gpu"] });
let teachingSession = null;
let plainSession = null;

try {
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	const page = await context.newPage();
	page.on("pageerror", (error) => pageErrors.push(`main: ${error.message}`));

	// --- Scenario 1: formal teaching produces a real server invitation ---
	await stepAsync("S1 formal misconception teaching shows the exact target and a server invitation", async () => {
		await page.goto(actionUrl(CONCEPT_A, m1), { waitUntil: "networkidle" });
		const start = page.getByRole("button", { name: /开始针对性学习/ });
		await start.waitFor({ state: "visible", timeout: 30_000 });
		await page.getByText(D1, { exact: false }).first().waitFor({ state: "visible", timeout: 20_000 });
		await start.click();
		const verify = page.getByRole("button", { name: /进行验证练习/ });
		await verify.waitFor({ state: "visible", timeout: 60_000 });
		const bodyText = await page.locator("body").innerText();
		if (!bodyText.includes(D1)) throw new Error("invitation card does not name M1");
		const url = new URL(page.url());
		teachingSession = url.searchParams.get("session");
		if (!teachingSession) throw new Error("teaching session id missing from URL");
		const offerResponse = await get(`/api/sessions/${encodeURIComponent(teachingSession)}/learning/repair-target`);
		const offer = (await offerResponse.json()).offer;
		if (!offer || offer.misconception_id !== m1) throw new Error("server invitation missing or wrong target");
		await page.screenshot({ path: join(output, "01-teaching-invitation.png") });
		screenshots.push("01-teaching-invitation.png");
	});

	await stepAsync("S1b a failed teaching turn shows no verification invitation", async () => {
		const failedPage = await context.newPage();
		failedPage.on("pageerror", (error) => pageErrors.push(`failed: ${error.message}`));
		chatFailure = true;
		try {
			await failedPage.goto(actionUrl(CONCEPT_A, m2), { waitUntil: "networkidle" });
			const start = failedPage.getByRole("button", { name: /开始针对性学习/ });
			await start.waitFor({ state: "visible", timeout: 30_000 });
			await start.click();
			// The turn reports incompletion; there must be no invitation card.
			await failedPage.waitForTimeout(2500);
			if (await failedPage.getByRole("button", { name: /进行验证练习/ }).count() !== 0) {
				throw new Error("a failed teaching turn produced a verification invitation");
			}
			await failedPage.screenshot({ path: join(output, "01b-teaching-failed.png") });
			screenshots.push("01b-teaching-failed.png");
		} finally {
			chatFailure = false;
			await failedPage.close();
		}
	});

	// --- Scenario 2: click the invitation; the page itself generates the question ---
	await stepAsync("S2 clicking the invitation enters practice, generates and freezes M1", async () => {
		if (!teachingSession) throw new Error("scenario 1 did not record a teaching session");
		await page.getByRole("button", { name: /进行验证练习/ }).click();
		await page.waitForFunction(() => window.location.search.includes("page=practice"), null, { timeout: 20_000 });
		// The practice page first shows an explicit confirmation card; the real
		// click on that card is what generates the question. No question is
		// pre-built by this script.
		const startVerification = page.getByRole("button", { name: /开始验证练习/ });
		await startVerification.waitFor({ state: "visible", timeout: 30_000 });
		if (!(await startVerification.isEnabled())) {
			const text = await page.locator("body").innerText();
			throw new Error(`start verification disabled: ${text.slice(-700)}`);
		}
		await startVerification.click();
		const note = page.locator(".mla-practice-verification");
		await note.first().waitFor({ state: "visible", timeout: 60_000 });
		const text = await note.innerText();
		if (!text.includes(D1)) throw new Error(`frozen target not shown: ${text}`);
		if (text.includes(D2)) throw new Error("another misconception leaked into the verification block");
		const html = await page.content();
		if (html.includes(m1) || /rto_[0-9a-f]{24}/.test(html)) throw new Error("internal id/handle leaked into DOM");
		const answerArea = page.locator("#practice-answer-input");
		await answerArea.waitFor({ state: "visible", timeout: 20_000 });
		await answerArea.fill("赋值只绑定名字，复制会创建新的对象。");
		if ((await answerArea.inputValue()).length === 0) throw new Error("answer area not usable");
		await page.screenshot({ path: join(output, "02-practice-verification.png") });
		screenshots.push("02-practice-verification.png");
	});

	// --- Scenario 3: history-only source downgrade ---
	await stepAsync("S3 a history-only misconception produces no formal verification label", async () => {
		const historyPage = await context.newPage();
		historyPage.on("pageerror", (error) => pageErrors.push(`history: ${error.message}`));
		await historyPage.goto(actionUrl(CONCEPT_H, hist), { waitUntil: "networkidle" });
		await historyPage.waitForFunction(() => Boolean(document.querySelector(".mla-chat, .mla-learn")), null, { timeout: 20_000 });
		const start = historyPage.getByRole("button", { name: /开始针对性学习/ });
		if (await start.count() > 0 && await start.isEnabled()) {
			await start.click();
			await historyPage.waitForTimeout(3000);
		}
		if (await historyPage.getByRole("button", { name: /进行验证练习/ }).count() !== 0) {
			throw new Error("history-only source produced a formal verification invitation");
		}
		const body = await historyPage.locator("body").innerText();
		if (body.includes("本次练习检查的误解")) throw new Error("verification label rendered for a history-only row");
		await historyPage.screenshot({ path: join(output, "03-history-downgrade.png") });
		screenshots.push("03-history-downgrade.png");
		await historyPage.close();
	});

	// --- Scenario 4: ordinary learning and ordinary practice stay compatible ---
	await stepAsync("S4 ordinary AI teaching and ordinary practice have no regression", async () => {
		const ordinaryPage = await context.newPage();
		ordinaryPage.on("pageerror", (error) => pageErrors.push(`ordinary: ${error.message}`));
		await ordinaryPage.goto(`${base}/?page=learn&course=${encodeURIComponent(courseId)}`, { waitUntil: "networkidle" });
		const input = ordinaryPage.getByRole("textbox", { name: "学习问题" });
		await input.waitFor({ state: "visible", timeout: 20_000 });
		await input.fill("请简单说明变量赋值和对象复制的区别。");
		await ordinaryPage.getByRole("button", { name: "发送" }).click();
		await ordinaryPage.getByText(/赋值只绑定名字|针对这条误区/).first().waitFor({ state: "visible", timeout: 60_000 });
		if (await ordinaryPage.getByRole("button", { name: /进行验证练习/ }).count() !== 0) {
			throw new Error("ordinary teaching produced a formal misconception invitation");
		}
		plainSession = await ordinaryPracticeSession();
		await openPractice(ordinaryPage, plainSession);
		await ordinaryPage.locator(".mla-practice-prompt").first().waitFor({ state: "visible", timeout: 30_000 });
		if (await ordinaryPage.locator(".mla-practice-verification").count() !== 0) {
			throw new Error("ordinary question rendered a verification block");
		}
		await ordinaryPage.screenshot({ path: join(output, "04-ordinary-practice.png") });
		screenshots.push("04-ordinary-practice.png");
		await ordinaryPage.close();
	});

	// --- Scenario 5: recovery, forged URL, mobile, no page errors ---
	await stepAsync("S5 reload/re-open keeps the frozen target; a forged URL invents nothing", async () => {
		if (!teachingSession) throw new Error("scenario 1 did not record a teaching session");
		const recovery = await context.newPage();
		recovery.on("pageerror", (error) => pageErrors.push(`recovery: ${error.message}`));
		await openPractice(recovery, teachingSession);
		await recovery.locator(".mla-practice-verification").first().waitFor({ state: "visible", timeout: 30_000 });
		const text = await recovery.locator(".mla-practice-verification").innerText();
		if (!text.includes(D1)) throw new Error("frozen target lost after re-opening the conversation");
		await recovery.screenshot({ path: join(output, "05a-recovered-target.png") });
		screenshots.push("05a-recovered-target.png");

		// A hand-edited URL with a made-up handle cannot fabricate a completed
		// lesson. Use a fresh conversation with no question: after actually
		// clicking the verification start button, the server must refuse the
		// handle and no formal verification question may be persisted.
		const before = (await readRecord(teachingSession)).questions.length;
		const forgedSession = await emptySession("forged");
		const noOffer = await get(`/api/sessions/${encodeURIComponent(forgedSession)}/learning/repair-target`);
		if ((await noOffer.json()).offer !== null) throw new Error("fresh conversation already has an invitation");
		await openPractice(recovery, forgedSession, {
			intent: "action",
			action: "verification",
			action_concept_id: CONCEPT_A,
			action_course_id: courseId,
			action_reason: "active_misconception",
			action_repair_offer_id: "rto_000000000000000000000000",
		});
		const startForged = recovery.getByRole("button", { name: /开始验证练习/ });
		if (await startForged.count() > 0 && await startForged.isEnabled()) {
			await startForged.click();
			await recovery.waitForTimeout(2500);
		}
		if (await recovery.locator(".mla-practice-verification").count() !== 0) {
			throw new Error("a forged offer handle produced a formal verification block");
		}
		const forgedRecord = await readRecord(forgedSession);
		if ((forgedRecord.questions ?? []).some((q) => q.repair_target)) {
			throw new Error("a forged handle produced a formal verification question");
		}
		if ((await readRecord(teachingSession)).questions.length !== before) {
			throw new Error("the real conversation's questions changed during the forged request");
		}
		const realOffer = await get(`/api/sessions/${encodeURIComponent(teachingSession)}/learning/repair-target`);
		const offer = (await realOffer.json()).offer;
		if (!offer || offer.misconception_id !== m1) throw new Error("the real invitation was altered");
		await recovery.screenshot({ path: join(output, "05b-forged-url.png") });
		screenshots.push("05b-forged-url.png");
		await recovery.close();
	});

	await stepAsync("S5b 390px viewport keeps the frozen target readable", async () => {
		const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
		const mp = await mobile.newPage();
		mp.on("pageerror", (error) => pageErrors.push(`mobile: ${error.message}`));
		await openPractice(mp, teachingSession);
		await mp.locator(".mla-practice-verification").first().waitFor({ state: "visible", timeout: 30_000 });
		const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > innerWidth);
		if (overflow) throw new Error("horizontal overflow at 390px");
		await mp.screenshot({ path: join(output, "05c-mobile-390.png") });
		screenshots.push("05c-mobile-390.png");
		await mobile.close();
	});

	await stepAsync("S5c no uncaught page errors during the run", async () => {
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
	classification: "ENGINEERING_FUNCTIONAL_VALIDATION",
	provider: "deterministic fixture (not a real model)",
	chrome,
	courseId,
	targets: { m1, m2, hist },
	teachingSession,
	plainSession,
	scenarios: steps.length,
	failures,
	steps,
	screenshots,
	pageErrors,
	providerRequests: providerBodies.length,
};
await writeFile(join(output, "browser-summary.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf-8");
console.log(`SUMMARY ${JSON.stringify({ scenarios: steps.length, failures: failures.length })}`);
process.exit(failures.length === 0 ? 0 : 1);

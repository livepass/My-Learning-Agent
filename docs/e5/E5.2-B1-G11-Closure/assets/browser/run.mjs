/**
 * E5.2-B1-G11 closure browser verification (ENGINEERING_FUNCTIONAL_VALIDATION).
 *
 * Provider: deterministic fixture, NOT a real model. This validates the real
 * frontend + real backend operation path for the G11 archive/commit boundary
 * (invitation, verification question, archive, refusal, restore, reload), not
 * pedagogical quality and not real-model teaching efficacy.
 *
 * Scenarios (task book F03 / W01–W08):
 *  W01 targeted teaching -> the server's authoritative invitation appears;
 *  W02 clicking the invitation freezes the correct misconception and generates
 *      the verification question through the real page;
 *  W03 an ordinary question still generates and answers without any
 *      verification label;
 *  W04 archiving a conversation that has questions keeps its history readable;
 *  W05 an archived conversation refuses further generation (409) and writes
 *      nothing;
 *  W06 restoring the conversation lets legal learning resume;
 *  W07 refresh/reopen keeps the history and the restored state;
 *  W08 no uncaught page errors during the run.
 *
 * Run:
 *   PLAYWRIGHT_MODULE=<playwright-core> \
 *   B1G_BROWSER_OUTPUT=docs/e5/E5.2-B1-G11-Closure/assets/browser \
 *   node docs/e5/E5.2-B1-G11-Closure/assets/browser/run.mjs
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

const output = process.env.B1G_BROWSER_OUTPUT || resolve("docs/e5/E5.2-B1-G11-Closure/assets/browser");
const chrome = process.env.B1G_CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const failures = [];
const steps = [];
const screenshots = [];
const pageErrors = [];

const CONCEPT_A = "concept_a";
const D1 = "把浅拷贝当成深拷贝";
const D2 = "认为赋值会复制对象";
const CONCEPT_NAME = "Python 变量赋值与复制";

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

const home = await mkdtemp(join(tmpdir(), "inno-g11b-browser-"));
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
const patch = (path, body) => request(path, {
	method: "PATCH",
	headers: { "Content-Type": "application/json" },
	body: JSON.stringify(body),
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
// concept/course.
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
	profile.knowledge_states = [state(${JSON.stringify(CONCEPT_A)}, ${JSON.stringify(CONCEPT_NAME)})];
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
const profile = await loadProfile(dir);
const id = (description) => profile.misconceptions.find((item) => item.description === description).misconception_id;
process.stdout.write(JSON.stringify({ m1: id(${JSON.stringify(D1)}), m2: id(${JSON.stringify(D2)}) }));
`;
const seed = await execFileAsync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", seedScript], {
	cwd: process.cwd(),
	timeout: 90_000,
	env: { ...process.env, SEED_DIR: join(home, "data", "learner"), SEED_COURSE: courseId },
});
const { m1, m2 } = JSON.parse(seed.stdout);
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

/** A fresh course conversation with a learning record and no question. */
async function blankSession(tag, name) {
	const started = await post(`/api/courses/${courseId}/learning/start`, { task_id: null, request_id: `req_g11b_${tag}` });
	if (![200, 201].includes(started.status)) throw new Error(`learning/start failed: ${started.status}`);
	const session = (await started.json()).session.session_id;
	const init = await post(`/api/sessions/${session}/learning`, {});
	if (init.status !== 200 && init.status !== 201) throw new Error(`learning init failed: ${init.status}`);
	const renamed = await patch(`/api/sessions/${encodeURIComponent(session)}`, { name, generated: false });
	if (renamed.status !== 200) throw new Error(`rename failed: ${renamed.status}`);
	return session;
}

async function readRecord(session) {
	return JSON.parse(await readFile(join(home, "data", "learning", `${session}.json`), "utf8"));
}
async function readRecordBytes(session) {
	return readFile(join(home, "data", "learning", `${session}.json`), "utf8");
}

/** Archive through the row menu of the conversation itself (it must be open). */
async function archiveViaUi(page, name, sessionId) {
	await page.goto(`${base}/?page=learn&course=${encodeURIComponent(courseId)}&session=${encodeURIComponent(sessionId)}`, { waitUntil: "networkidle" });
	const trigger = page.getByRole("button", { name: `会话操作：${name}` }).first();
	await trigger.waitFor({ state: "visible", timeout: 30_000 });
	await trigger.click();
	const item = page.getByRole("menuitem", { name: "归档会话" });
	await item.waitFor({ state: "visible", timeout: 10_000 });
	const [response] = await Promise.all([
		page.waitForResponse((r) => r.url().endsWith(`/api/sessions/${sessionId}/archive`) && r.request().method() === "POST", { timeout: 30_000 }),
		item.click(),
	]);
	if (response.status() !== 200) throw new Error(`archive request returned ${response.status()}`);
	const rows = await (await get("/api/sessions")).json();
	const row = rows.find((candidate) => candidate.id === sessionId);
	if (!row || row.archived !== true) throw new Error("archive flag not persisted");
}

async function openArchiveCentre(page) {
	await page.goto(`${base}/?page=settings&tab=archive`, { waitUntil: "networkidle" });
	await page.locator(".mla-archive-session").first().waitFor({ state: "visible", timeout: 30_000 });
}

const browser = await chromium.launch({ headless: true, executablePath: chrome, args: ["--disable-gpu"] });
const browserVersion = browser.version();
let teachingSession = null;
let ordinarySession = null;
let blankForArchive = null;

try {
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	const page = await context.newPage();
	page.on("pageerror", (error) => pageErrors.push(`main: ${error.message}`));

	// --- W01: targeted teaching produces the authoritative invitation ---
	await stepAsync("W01 targeted teaching shows the exact target and a server invitation", async () => {
		await page.goto(actionUrl(CONCEPT_A, m1), { waitUntil: "networkidle" });
		const start = page.getByRole("button", { name: /开始针对性学习/ });
		await start.waitFor({ state: "visible", timeout: 30_000 });
		await page.getByText(D1, { exact: false }).first().waitFor({ state: "visible", timeout: 20_000 });
		await start.click();
		const verify = page.getByRole("button", { name: /进行验证练习/ });
		await verify.waitFor({ state: "visible", timeout: 60_000 });
		const card = page.locator(".mla-learn-verification");
		const text = await card.innerText();
		if (!text.includes("针对性教学已开始")) throw new Error(`invitation title missing: ${text}`);
		if (!text.includes(D1)) throw new Error("invitation card does not name M1");
		if (text.includes(D2)) throw new Error("another misconception leaked into the invitation");
		const url = new URL(page.url());
		teachingSession = url.searchParams.get("session");
		if (!teachingSession) throw new Error("teaching session id missing from URL");
		const offerResponse = await get(`/api/sessions/${encodeURIComponent(teachingSession)}/learning/repair-target`);
		const offer = (await offerResponse.json()).offer;
		if (!offer || offer.misconception_id !== m1) throw new Error("server invitation missing or wrong target");
		if (offer.description !== D1) throw new Error("server invitation description is not M1's");
		await patch(`/api/sessions/${encodeURIComponent(teachingSession)}`, { name: "G11 误区教学会话", generated: false });
		await page.screenshot({ path: join(output, "w01-teaching-invitation.png") });
		screenshots.push("w01-teaching-invitation.png");
	});

	// --- W02: click the invitation; the page itself freezes M1 and generates ---
	await stepAsync("W02 clicking the invitation freezes M1 and generates the verification question", async () => {
		if (!teachingSession) throw new Error("W01 did not record a teaching session");
		await page.getByRole("button", { name: /进行验证练习/ }).click();
		await page.waitForFunction(() => window.location.search.includes("page=practice"), null, { timeout: 20_000 });
		const startVerification = page.getByRole("button", { name: /开始验证练习/ });
		await startVerification.waitFor({ state: "visible", timeout: 30_000 });
		if (!(await startVerification.isEnabled())) {
			const text = await page.locator("body").innerText();
			throw new Error(`start verification disabled: ${text.slice(-700)}`);
		}
		const [generated] = await Promise.all([
			page.waitForResponse((r) => r.url().includes("/learning/questions/generate") && r.request().method() === "POST", { timeout: 90_000 }),
			startVerification.click(),
		]);
		if (generated.status() !== 200) throw new Error(`verification generation returned ${generated.status()}`);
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
		const record = await readRecord(teachingSession);
		const questions = record.questions ?? [];
		if (questions.length !== 1) throw new Error(`expected exactly one question, got ${questions.length}`);
		if (questions[0]?.repair_target?.misconception_id !== m1) throw new Error("persisted question is not frozen on M1");
		await page.screenshot({ path: join(output, "w02-verification-question.png") });
		screenshots.push("w02-verification-question.png");
	});

	// --- W03: an ordinary question still works, with no verification label ---
	await stepAsync("W03 an ordinary question generates and answers without a verification label", async () => {
		ordinarySession = await blankSession("ordinary", "G11 普通出题会话");
		await openPractice(page, ordinarySession);
		const conceptInput = page.locator("#practice-concept");
		await conceptInput.waitFor({ state: "visible", timeout: 30_000 });
		await conceptInput.fill(CONCEPT_NAME);
		const generate = page.getByRole("button", { name: /生成练习题/ });
		if (!(await generate.isEnabled())) throw new Error("ordinary generation button is disabled");
		const [response] = await Promise.all([
			page.waitForResponse((r) => r.url().includes("/learning/questions/generate") && r.request().method() === "POST", { timeout: 90_000 }),
			generate.click(),
		]);
		if (response.status() !== 200) throw new Error(`ordinary generation returned ${response.status()}`);
		await page.locator(".mla-practice-prompt").first().waitFor({ state: "visible", timeout: 30_000 });
		if (await page.locator(".mla-practice-verification").count() !== 0) {
			throw new Error("ordinary question rendered a verification block");
		}
		const answerArea = page.locator("#practice-answer-input");
		await answerArea.waitFor({ state: "visible", timeout: 20_000 });
		await answerArea.fill("赋值和复制不同。");
		const record = await readRecord(ordinarySession);
		if ((record.questions ?? []).some((question) => question.repair_target)) {
			throw new Error("ordinary question carries a repair target");
		}
		await page.screenshot({ path: join(output, "w03-ordinary-question.png") });
		screenshots.push("w03-ordinary-question.png");
	});

	// --- W04: archive a conversation with questions; history stays readable ---
	await stepAsync("W04 archiving keeps the conversation's history readable", async () => {
		if (!teachingSession) throw new Error("W01 did not record a teaching session");
		await archiveViaUi(page, "G11 误区教学会话", teachingSession);
		await openArchiveCentre(page);
		const row = page.locator(".mla-archive-session").filter({ hasText: "G11 误区教学会话" }).first();
		await row.waitFor({ state: "visible", timeout: 20_000 });
		const [historyResponse] = await Promise.all([
			page.waitForResponse((r) => r.url().includes("/api/sessions/") && r.request().method() === "GET", { timeout: 30_000 }).catch(() => null),
			row.getByRole("button", { name: "查看历史" }).click(),
		]);
		void historyResponse;
		await page.waitForFunction(() => window.location.search.includes("page=learn"), null, { timeout: 20_000 });
		await page.getByText("该会话已归档，本次会话仅供查看", { exact: false }).waitFor({ state: "visible", timeout: 30_000 });
		await page.getByText("好的，我们来针对这条误区做一次讲解", { exact: false }).first().waitFor({ state: "visible", timeout: 30_000 });
		if (await page.getByRole("button", { name: /进行验证练习/ }).count() !== 0) {
			throw new Error("archived conversation still shows the verification invitation");
		}
		const rows = await (await get("/api/sessions")).json();
		const archivedRow = rows.find((candidate) => candidate.id === teachingSession);
		if (!archivedRow || archivedRow.archived !== true || archivedRow.daily_visible !== false) {
			throw new Error("archived conversation is not marked archived/hidden");
		}
		await page.screenshot({ path: join(output, "w04-archived-history.png") });
		screenshots.push("w04-archived-history.png");
	});

	// --- W05: archived conversation refuses further generation, writes nothing ---
	await stepAsync("W05 an archived conversation refuses generation with 409 and writes nothing", async () => {
		blankForArchive = await blankSession("archive-refusal", "G11 待归档会话");
		await archiveViaUi(page, "G11 待归档会话", blankForArchive);
		const before = await readRecordBytes(blankForArchive);
		await openPractice(page, blankForArchive);
		const conceptInput = page.locator("#practice-concept");
		await conceptInput.waitFor({ state: "visible", timeout: 30_000 });
		await conceptInput.fill(CONCEPT_NAME);
		const generate = page.getByRole("button", { name: /生成练习题/ });
		if (!(await generate.isEnabled())) throw new Error("generation button is disabled on the archived conversation");
		const [response] = await Promise.all([
			page.waitForResponse((r) => r.url().includes("/learning/questions/generate") && r.request().method() === "POST", { timeout: 90_000 }),
			generate.click(),
		]);
		if (response.status() !== 409) throw new Error(`archived generation returned ${response.status()}`);
		const body = await response.json();
		if (body.error !== "session_archived") throw new Error(`unexpected error code: ${body.error}`);
		// The pre-request read-only guard answers first; the message is the
		// learner-facing archive notice, and the code is the same `session_archived`.
		await page.getByText("该会话已归档，仅供查看", { exact: false })
			.waitFor({ state: "visible", timeout: 20_000 });
		const after = await readRecordBytes(blankForArchive);
		if (after !== before) throw new Error("a refused generation rewrote the learning record");
		const record = JSON.parse(after);
		if ((record.questions ?? []).length !== 0) throw new Error("a refused generation appended a question");
		const archives = JSON.parse(await readFile(join(home, "data", "sessions", "archives.json"), "utf8"));
		if (archives[blankForArchive] !== true) throw new Error("archive flag is not true");
		await page.screenshot({ path: join(output, "w05-archived-refusal.png") });
		screenshots.push("w05-archived-refusal.png");
	});

	// --- W06: restore; legal learning resumes ---
	await stepAsync("W06 restoring the conversation lets legal learning resume", async () => {
		if (!blankForArchive) throw new Error("W05 did not record the archived conversation");
		await openArchiveCentre(page);
		const row = page.locator(".mla-archive-session").filter({ hasText: "G11 待归档会话" }).first();
		await row.waitFor({ state: "visible", timeout: 20_000 });
		const [response] = await Promise.all([
			page.waitForResponse((r) => r.url().endsWith(`/api/sessions/${blankForArchive}/unarchive`) && r.request().method() === "POST", { timeout: 30_000 }),
			row.getByRole("button", { name: "恢复会话" }).click(),
		]);
		if (response.status() !== 200) throw new Error(`unarchive returned ${response.status()}`);
		await page.getByText("已恢复到日常学习", { exact: false }).waitFor({ state: "visible", timeout: 20_000 });
		const rows = await (await get("/api/sessions")).json();
		const restored = rows.find((candidate) => candidate.id === blankForArchive);
		if (!restored || restored.archived !== false || restored.daily_visible !== true) {
			throw new Error("restored conversation is not writable/visible");
		}
		await openPractice(page, blankForArchive);
		const conceptInput = page.locator("#practice-concept");
		await conceptInput.waitFor({ state: "visible", timeout: 30_000 });
		await conceptInput.fill(CONCEPT_NAME);
		const [generated] = await Promise.all([
			page.waitForResponse((r) => r.url().includes("/learning/questions/generate") && r.request().method() === "POST", { timeout: 90_000 }),
			page.getByRole("button", { name: /生成练习题/ }).click(),
		]);
		if (generated.status() !== 200) throw new Error(`restored generation returned ${generated.status()}`);
		await page.locator(".mla-practice-prompt").first().waitFor({ state: "visible", timeout: 30_000 });
		const record = await readRecord(blankForArchive);
		if ((record.questions ?? []).length !== 1) throw new Error("restored generation did not persist exactly one question");
		await page.screenshot({ path: join(output, "w06-restored-generation.png") });
		screenshots.push("w06-restored-generation.png");
	});

	// --- W07: refresh/reopen keeps history and restored state ---
	await stepAsync("W07 refresh keeps the archived history and the restored question", async () => {
		if (!teachingSession || !blankForArchive) throw new Error("W07 needs the archived and restored conversations");
		await page.goto(`${base}/?page=learn&session=${encodeURIComponent(teachingSession)}`, { waitUntil: "networkidle" });
		await page.getByText("该会话已归档，本次会话仅供查看", { exact: false }).waitFor({ state: "visible", timeout: 30_000 });
		await page.getByText("好的，我们来针对这条误区做一次讲解", { exact: false }).first().waitFor({ state: "visible", timeout: 30_000 });
		await page.reload({ waitUntil: "networkidle" });
		await page.getByText("该会话已归档，本次会话仅供查看", { exact: false }).waitFor({ state: "visible", timeout: 30_000 });
		await page.getByText("好的，我们来针对这条误区做一次讲解", { exact: false }).first().waitFor({ state: "visible", timeout: 30_000 });

		// The practice page restores a conversation only from the learn page, so
		// the refresh is exercised on the learn URL and the practice view is
		// re-entered exactly as a learner would.
		await page.goto(`${base}/?page=learn&session=${encodeURIComponent(blankForArchive)}`, { waitUntil: "networkidle" });
		await page.waitForFunction(() => Boolean(document.querySelector(".mla-chat-card")), null, { timeout: 20_000 });
		if ((await page.getByText("该会话已归档", { exact: false }).count()) !== 0) {
			throw new Error("a restored conversation still renders the archived notice");
		}
		await page.reload({ waitUntil: "networkidle" });
		await page.waitForFunction(() => Boolean(document.querySelector(".mla-chat-card")), null, { timeout: 20_000 });
		if ((await page.getByText("该会话已归档", { exact: false }).count()) !== 0) {
			throw new Error("a refreshed restored conversation renders the archived notice");
		}
		await openPractice(page, blankForArchive);
		await page.locator(".mla-practice-prompt").first().waitFor({ state: "visible", timeout: 30_000 });
		if (await page.locator(".mla-practice-verification").count() !== 0) {
			throw new Error("a restored ordinary question rendered a verification block");
		}
		await page.screenshot({ path: join(output, "w07-refresh.png") });
		screenshots.push("w07-refresh.png");
	});

	await stepAsync("W08 no uncaught page errors during the run", async () => {
		if (pageErrors.length > 0) throw new Error(`page errors: ${pageErrors.join(" | ")}`);
	});

	await context.close();
} finally {
	await browser.close();
	await stopServer();
	provider.closeAllConnections();
	await new Promise((yes) => provider.close(() => yes()));
}

let git = {};
try {
	const [head, tree, branch] = await Promise.all([
		execFileAsync("git", ["rev-parse", "HEAD"], { cwd: process.cwd() }),
		execFileAsync("git", ["rev-parse", "HEAD^{tree}"], { cwd: process.cwd() }),
		execFileAsync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: process.cwd() }),
	]);
	git = { branch: branch.stdout.trim(), head: head.stdout.trim(), tree: tree.stdout.trim() };
} catch { /* summary still written without git info */ }

const summary = {
	classification: "ENGINEERING_FUNCTIONAL_VALIDATION",
	provider: "deterministic fixture (not a real model)",
	note: "validates the real frontend + backend operation path for the G11 archive/commit boundary, not real-model teaching efficacy",
	chrome,
	browserVersion,
	git,
	courseId,
	targets: { m1, m2 },
	sessions: { teaching: teachingSession, ordinary: ordinarySession, archived: blankForArchive },
	scenarios: steps.length,
	failures,
	steps,
	screenshots,
	pageErrors,
	providerRequests: providerBodies.length,
	output,
};
await mkdir(output, { recursive: true });
await writeFile(join(output, "browser-summary.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf-8");
console.log(`SUMMARY ${JSON.stringify({ scenarios: steps.length, failures: failures.length, git })}`);
process.exit(failures.length === 0 ? 0 : 1);

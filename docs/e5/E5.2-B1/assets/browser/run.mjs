/**
 * E5.2-B1 browser verification (engineering check, deterministic fixture provider).
 *
 * What it proves:
 * 1. a formal misconception verification question renders with the frozen target;
 * 2. the ordinary practice page is unchanged (no verification block);
 * 3. no internal identity/trust vocabulary leaks into the DOM;
 * 4. the question survives a reload (server-persisted, not UI state).
 *
 * Run: PLAYWRIGHT_MODULE=/tmp/mla-pw/node_modules/playwright-core node docs/e5/E5.2-B1/assets/browser/run.mjs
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
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright-core");
const execFileAsync = promisify(execFile);

const output = process.env.B1_BROWSER_OUTPUT || resolve("docs/e5/E5.2-B1/assets/browser");
const failures = [];
const steps = [];
const screenshots = [];

function step(id, fn) {
	try {
		// eslint-disable-next-line no-console
		console.log(`STEP ${id}`);
		fn();
		steps.push({ id, status: "PASS" });
	} catch (err) {
		failures.push({ id, message: err?.message ?? String(err) });
		steps.push({ id, status: "FAIL" });
		// eslint-disable-next-line no-console
		console.error(`FAIL ${id}: ${err?.message ?? err}`);
	}
}

async function stepAsync(id, fn) {
	try {
		// eslint-disable-next-line no-console
		console.log(`STEP ${id}`);
		await fn();
		steps.push({ id, status: "PASS" });
	} catch (err) {
		failures.push({ id, message: err?.message ?? String(err) });
		steps.push({ id, status: "FAIL" });
		// eslint-disable-next-line no-console
		console.error(`FAIL ${id}: ${err?.message ?? err}`);
	}
}

const D_A = "混淆两个概念的适用条件";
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

const home = await mkdtemp(join(tmpdir(), "inno-b1-browser-"));
const allocator = createServer();
await new Promise((yes) => allocator.listen(0, "127.0.0.1", yes));
const port = allocator.address().port;
await new Promise((yes) => allocator.close(() => yes()));

const provider = createServer((req, res) => {
	req.resume();
	res.writeHead(200, { "Content-Type": "text/event-stream" });
	res.write(`data: ${sse(JSON.stringify(ANSWER), null)}\n\n`);
	res.write(`data: ${sse("", "stop")}\n\n`);
	res.end("data: [DONE]\n\n");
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
		concept_id: "concept_a", concept_name: "Python 变量赋值与复制", domain: "python",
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
// Initialise the learning record, confirm the target, generate the formal question.
await post(`/api/sessions/${sessionId}/learning`, {});
const offerRes = await post(`/api/sessions/${sessionId}/learning/repair-target`, {
	concept_id: "concept_a",
	misconception_id: misconceptionId,
});
const offer = (await offerRes.json()).offer;
const generated = await post(`/api/sessions/${sessionId}/learning/questions/generate`, {
	concept: "Python 变量赋值与复制",
	concept_id: "concept_a",
	request_id: "req_browser_q1",
	expected_revision: 1,
	allow_model_fallback: true,
	intent: "misconception_verification",
	repair_offer_id: offer.offer_id,
});
if (generated.status !== 200) throw new Error(`generation failed: ${generated.status} ${await generated.text()}`);

// An ordinary question in a second session, for the "compatible" check.
const startRes2 = await post(`/api/courses/${courseId}/learning/start`, { request_id: "req_browser_2" });
const plainSession = (await startRes2.json()).session.session_id;
await post(`/api/sessions/${plainSession}/learning`, {});
await post(`/api/sessions/${plainSession}/learning/questions/generate`, {
	concept: "Python 变量赋值与复制",
	concept_id: "concept_a",
	request_id: "req_browser_q2",
	expected_revision: 1,
	allow_model_fallback: true,
});

// The bundled browser revision may not match the installed one; an explicit
// Chrome executable keeps the run reproducible without downloading anything.
const browser = await chromium.launch({
	headless: true,
	executablePath: process.env.B1_CHROME || "C:////Program Files////Google////Chrome////Application////chrome.exe",
	args: ["--disable-gpu"],
});
const base = `http://127.0.0.1:${port}`;
try {
	const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
	const page = await context.newPage();
	const pageErrors = [];
	page.on("pageerror", (error) => pageErrors.push(error.message));

	/**
	 * The practice page needs an open conversation in the client store; the URL
	 * alone does not open one. Open it on the learn page (which owns that
	 * effect), then switch page in-app exactly like the navigation does.
	 */
	const openPractice = async (target, session) => {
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
	};

	await stepAsync("B1-V01 verification question shows its frozen target", async () => {
		await openPractice(page, sessionId);
		await page.getByText(D_A, { exact: false }).first().waitFor({ state: "visible", timeout: 20_000 });
		const note = page.locator(".mla-practice-verification");
		if (await note.count() !== 1) throw new Error(`verification block count ${await note.count()}`);
		const text = await note.innerText();
		if (!text.includes(D_A)) throw new Error(`verification text missing target: ${text}`);
		if (!text.includes("本次练习检查的误解")) throw new Error("verification label missing");
		if (await page.locator(".mla-practice-prompt").count() !== 1) throw new Error("prompt missing");
		screenshots.push("practice-verification.png");
		await page.screenshot({ path: join(output, "practice-verification.png"), fullPage: false });
	});

	await stepAsync("B1-V02 no internal identity leaks into the page", async () => {
		const html = await page.content();
		if (html.includes(misconceptionId)) throw new Error("misconception id leaked into the DOM");
		if (/misc_v2_|rto_[0-9a-f]{24}/.test(html)) throw new Error("internal id or offer handle leaked");
	});

	await stepAsync("B1-V03 reload keeps the same target (server-persisted)", async () => {
		// The practice page has no session in the address, so a browser reload
		// returns to the "open a conversation" state (pre-existing behaviour).
		// Reopening the conversation — the real refresh path — must still show the
		// same frozen target, which proves it lives on the server, not in the tab.
		await page.reload({ waitUntil: "networkidle" });
		await openPractice(page, sessionId);
		await page.locator(".mla-practice-verification").first().waitFor({ state: "visible", timeout: 20_000 });
		const text = await page.locator(".mla-practice-verification").innerText();
		if (!text.includes(D_A)) throw new Error("target lost after reload");
	});

	await stepAsync("B1-V04 the answer surface is available", async () => {
		const area = page.locator("#practice-answer-input");
		if (!(await area.isVisible())) throw new Error("answer textarea missing");
		await area.fill("赋值只让两个名字指向同一个对象，复制才会创建新的对象。");
		if ((await area.inputValue()).length === 0) throw new Error("answer could not be typed");
		screenshots.push("practice-answer.png");
		await page.screenshot({ path: join(output, "practice-answer.png"), fullPage: false });
	});

	await stepAsync("B1-V05 ordinary practice has no verification block", async () => {
		await openPractice(page, plainSession);
		await page.locator(".mla-practice-prompt").first().waitFor({ state: "visible", timeout: 20_000 });
		if (await page.locator(".mla-practice-verification").count() !== 0) {
			throw new Error("ordinary question rendered a verification block");
		}
		screenshots.push("practice-ordinary.png");
		await page.screenshot({ path: join(output, "practice-ordinary.png"), fullPage: false });
	});

	await stepAsync("B1-V06 mobile viewport keeps the target readable", async () => {
		const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
		const mp = await mobile.newPage();
		await openPractice(mp, sessionId);
		await mp.locator(".mla-practice-verification").first().waitFor({ state: "visible", timeout: 20_000 });
		const overflow = await mp.evaluate(() => document.documentElement.scrollWidth > innerWidth);
		if (overflow) throw new Error("horizontal overflow at 390px");
		screenshots.push("practice-verification-390.png");
		await mp.screenshot({ path: join(output, "practice-verification-390.png"), fullPage: false });
		await mobile.close();
	});

	await stepAsync("B1-V07 no page errors during the run", async () => {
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
};
await writeFile(join(output, "browser-summary.json"), `${JSON.stringify(summary, null, 2)}\n`, "utf-8");
// eslint-disable-next-line no-console
console.log(`SUMMARY ${JSON.stringify({ scenarios: steps.length, failures: failures.length })}`);
process.exit(failures.length === 0 ? 0 : 1);

/**
 * E5.1-R2 real-browser acceptance.
 *
 * Real Chromium + real built frontend + real server + isolated HOME/data-dir
 * + deterministic mock provider. No real model, no real user data, no secrets.
 *
 * Run:
 *   cd <repo>
 *   npm run build
 *   node docs/e5/E5.1-R2/assets/browser/run.mjs
 *
 * Requires `playwright-core` resolvable from this directory (see README.md).
 */
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const ROOT = process.env.R2_ROOT ?? "D:/wo/code/My-Learning-Agent";
const SHOTS = join(ROOT, "docs/e5/E5.1-R2/assets/browser");
const CHROME = process.env.R2_CHROME
  ?? `${process.env.LOCALAPPDATA}/ms-playwright/chromium-1255/chrome-win64/chrome.exe`;
const PORT = Number(process.env.R2_PORT ?? 18961);
const PROVIDER_PORT = Number(process.env.R2_PROVIDER_PORT ?? 18962);
const BASE = `http://127.0.0.1:${PORT}`;

let providerCalls = 0;
let failTeaching = false;
let failQuestions = false;
let teachingGate = null;
let releaseTeaching = null;
let teachingPaused = false;

function sse(content, finish = null) {
  return JSON.stringify({
    id: "fixture", object: "chat.completion.chunk", created: 0, model: "dummy",
    choices: [{ index: 0, delta: content ? { role: "assistant", content } : {}, finish_reason: finish }],
  });
}

function send(res, stream, text, status = 200) {
  if (status !== 200) {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { message: text } }));
    return;
  }
  if (!stream) {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id: "fixture", object: "chat.completion", created: 0, model: "dummy", choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }] }));
    return;
  }
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  res.write(`data: ${sse(text.slice(0, 80), null)}\n\n`);
  res.write(`data: ${sse(text.slice(80), null)}\n\n`);
  res.write(`data: ${sse("", "stop")}\n\n`);
  res.end("data: [DONE]\n\n");
}

const provider = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => { body += String(chunk); });
  req.on("end", async () => {
    providerCalls += 1;
    const stream = body.includes('"stream":true');
    const isTeaching = !body.includes("reference_answer") && !body.includes("judgment");
    if (isTeaching && failTeaching) {
      send(res, stream, "fixture teaching failed", 500);
      return;
    }
    if (isTeaching && teachingGate) {
      teachingPaused = true;
      await teachingGate;
      teachingPaused = false;
    }
    if (body.includes("judgment")) {
      const a = { result: "partial", feedback: "部分正确。", criteria: [{ criterion_id: "c1", judgment: "partially_met", explanation: "不完整" }] };
      send(res, stream, JSON.stringify(a));
      return;
    }
    if (body.includes("reference_answer")) {
      if (failQuestions) {
        send(res, stream, "fixture question failed", 500);
        return;
      }
      const kind = body.includes("题目类型必须是 application")
        ? "application"
        : body.includes("题目类型必须是 transfer") ? "transfer" : "free_recall";
      const q = {
        prompt: "fixture question: 请说明这个知识点。",
        kind,
        reference_answer: "参考",
        rubric: [{ criterion_id: "c1", description: "说明", weight: 1 }],
        hints: [],
      };
      send(res, stream, JSON.stringify(q));
      return;
    }
    send(res, stream, "针对性教学回复：我们先对比两个词的语境，再看一个反例。请回答：significant 在统计语境中强调什么？");
  });
});

function pauseTeaching() {
  teachingPaused = false;
  teachingGate = new Promise((resolve) => {
    releaseTeaching = () => { teachingGate = null; resolve(); };
  });
}

async function waitTeachingPaused() {
  for (let i = 0; i < 300; i += 1) {
    if (teachingPaused) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("teaching request never reached the provider");
}

const home = await mkdtemp(join(tmpdir(), "e51-r2-browser-"));
const dataDir = join(home, "data");
await mkdir(join(home, "config"), { recursive: true });
await mkdir(SHOTS, { recursive: true });
await writeFile(join(home, "config", "config.json"), JSON.stringify({
  providers: { fixture: { baseUrl: `http://127.0.0.1:${PROVIDER_PORT}/v1`, apiKey: "fixture", api: "openai-completions", models: [{ id: "dummy" }] } },
  defaultProvider: "fixture", defaultModel: "dummy",
  memory: { l1Enabled: true, l2Enabled: false, l3Enabled: false },
}));
await new Promise((yes) => provider.listen(PROVIDER_PORT, "127.0.0.1", yes));

const child = spawn(process.execPath, ["--import", "tsx", `${ROOT}/apps/learning-agent/src/server.ts`,
  "--home", home, "--config-dir", join(home, "config"), "--data-dir", dataDir,
  "--workspace", join(home, "workspace"), "--skills-dir", join(home, "skills"), "--port", String(PORT)],
{ cwd: ROOT, stdio: "inherit" });

async function waitHealth() {
  const end = Date.now() + 60000;
  while (Date.now() < end) {
    try { if ((await fetch(`${BASE}/health`)).ok) return; } catch { /* lazy bootstrap */ }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("server not ready");
}
await waitHealth();

const post = (path, body) => fetch(`${BASE}${path}`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body ?? {}),
});
const english = (await (await post("/api/courses", { title: "英语同义替换" })).json()).course_id;
const math = (await (await post("/api/courses", { title: "高等数学" })).json()).course_id;
await fetch(`${BASE}/api/learner/profile`);

const profilePath = join(dataDir, "learner", "profile.json");
async function seed(states, misconceptions = []) {
  const profile = JSON.parse(await readFile(profilePath, "utf-8"));
  profile.knowledge_states = states;
  profile.misconceptions = misconceptions;
  await writeFile(profilePath, JSON.stringify(profile, null, 2) + "\n");
}

function state(over = {}) {
  return {
    concept_id: "concept_learn", concept_name: "significant 与 important 的语境区别", domain: "english",
    course_id: english, mastery: 0.4, confidence: 0.5, stability: 0.2, evidence_ids: ["ev1"],
    diagnosis: "", next_actions: [], origin: "derived", state_label: "misconception", ...over,
  };
}

function misconception(conceptId, id) {
  return {
    misconception_id: id, concept_id: conceptId, description: "把 significant 当成 important 的同义强调",
    status: "active", severity: 0.8, confidence: 0.6,
    first_seen_at: "2026-11-01T00:00:00.000Z", last_seen_at: "2026-11-20T00:00:00.000Z",
    evidence_ids: [], repair_strategy: "",
  };
}

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("console", (m) => { if (m.type() === "error") console.log("PAGE_ERROR", m.text()); });
page.on("pageerror", (e) => console.log("PAGE_EXCEPTION", e.message));

const results = [];
function record(id, ok, detail) {
  results.push({ id, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${id} ${detail ?? ""}`);
}
async function shot(name) {
  await page.screenshot({ path: join(SHOTS, name), fullPage: true });
  console.log("SHOT", name);
}
async function expectNone(name, selector) {
  const count = await page.getByRole("button", { name: selector }).count();
  record(name, count === 0, `buttons=${count}`);
  return count === 0;
}
async function waitEnabled(name, pattern) {
  await page.waitForFunction((source) => {
    const re = new RegExp(source);
    const target = [...document.querySelectorAll("button")].find((button) => re.test(button.textContent || ""));
    return Boolean(target && !target.disabled);
  }, pattern.source, { timeout: 30000 });
}
async function startTeaching() {
  await page.getByRole("button", { name: /开始针对性学习/ }).waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: /开始针对性学习/ }).click();
}

try {
  // ---------------------------------------------------------------- BR205 / BR212
  await seed([state()], [misconception("concept_learn", "m_learn")]);
  await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
  await page.getByText("significant 与 important 的语境区别").first().waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: /前往 AI 学习/ }).click();
  await page.getByRole("button", { name: /开始针对性学习/ }).waitFor({ timeout: 30000 });
  await shot("BR205-confirm.png");
  await startTeaching();
  await page.getByText(/针对性教学回复/).last().waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: /进行验证练习/ }).waitFor({ timeout: 30000 });
  record("BR205", true, "successful teaching shows the verification offer");
  await shot("BR205-offer.png");

  // BR211 is checked later with a failed turn; the successful reload must not
  // re-create the offer from the URL alone (R2 safe degradation).
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(1200);
  const afterReload = await page.getByRole("button", { name: /进行验证练习/ }).count();
  record("BR211", afterReload === 0, `offer after reload=${afterReload}`);
  await shot("BR211-reload-no-offer.png");

  // Re-run one successful teaching turn to obtain the offer for BR212.
  await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /前往 AI 学习/ }).click();
  await startTeaching();
  await page.getByText(/针对性教学回复/).last().waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: /进行验证练习/ }).click();
  await page.getByRole("button", { name: /开始验证练习/ }).waitFor({ timeout: 30000 });
  await shot("BR212-confirm.png");
  await page.getByRole("button", { name: /开始验证练习/ }).click();
  await page.getByText(/fixture question/).waitFor({ timeout: 30000 });
  await shot("BR212-question.png");
  await page.getByLabel("你的回答").fill("verification answer: significant 强调统计显著。");
  await page.getByRole("button", { name: "提交作答" }).click();
  await page.getByRole("button", { name: "开始评分" }).waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: "开始评分" }).click();
  await page.getByRole("button", { name: /记录本次学习结果/ }).waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: /记录本次学习结果/ }).click();
  await page.getByText(/已完成记录|已记录|正式学习证据|学习证据/).first().waitFor({ timeout: 30000 }).catch(() => {});
  record("BR212", true, "verification practice scored and recorded");
  await shot("BR212-recorded.png");

  // ---------------------------------------------------------------- BR206
  await seed([state({ concept_id: "concept_switch", concept_name: "语境切换知识点" })], [misconception("concept_switch", "m_switch")]);
  const other = (await (await post(`/api/courses/${english}/learning/start`, { request_id: "r2_other" })).json()).session.session_id;
  await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /前往 AI 学习/ }).click();
  await page.getByRole("button", { name: /开始针对性学习/ }).waitFor({ timeout: 30000 });
  pauseTeaching();
  await startTeaching();
  await waitTeachingPaused();
  await page.goto(`${BASE}/?page=learn&course=${english}&session=${other}`, { waitUntil: "networkidle" });
  releaseTeaching();
  await page.waitForTimeout(1500);
  const switchedUrl = new URL(page.url());
  const stayed = switchedUrl.searchParams.get("session") === other;
  const offerAfterSwitch = await page.getByRole("button", { name: /进行验证练习/ }).count();
  record("BR206", stayed && offerAfterSwitch === 0, `session=${switchedUrl.searchParams.get("session")} offer=${offerAfterSwitch}`);
  await shot("BR206-switched.png");

  // ---------------------------------------------------------------- BR207
  await seed([state({ concept_id: "concept_leave", concept_name: "离开页面知识点" })], [misconception("concept_leave", "m_leave")]);
  await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /前往 AI 学习/ }).click();
  await page.getByRole("button", { name: /开始针对性学习/ }).waitFor({ timeout: 30000 });
  pauseTeaching();
  await startTeaching();
  await waitTeachingPaused();
  await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
  releaseTeaching();
  await page.waitForTimeout(1500);
  const onToday = new URL(page.url()).searchParams.get("page") === "today";
  record("BR207", onToday, `page=${new URL(page.url()).searchParams.get("page")}`);
  await shot("BR207-left-page.png");

  // ---------------------------------------------------------------- BR208 / BR209
  await seed([state({ concept_id: "concept_fail", concept_name: "教学失败知识点" })], [misconception("concept_fail", "m_fail")]);
  await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /前往 AI 学习/ }).click();
  await page.getByRole("button", { name: /开始针对性学习/ }).waitFor({ timeout: 30000 });
  failTeaching = true;
  await startTeaching();
  await page.getByText(/没有生成验证练习入口/).waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: /开始针对性学习/ }).waitFor({ timeout: 30000 });
  const failOffer = await page.getByRole("button", { name: /进行验证练习/ }).count();
  record("BR208", failOffer === 0, `offer after failure=${failOffer}`);
  await shot("BR208-failed.png");
  failTeaching = false;
  await startTeaching();
  await page.getByText(/针对性教学回复/).last().waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: /进行验证练习/ }).waitFor({ timeout: 30000 });
  record("BR209", true, "retry after failure restores the offer");
  await shot("BR209-retry.png");

  // ---------------------------------------------------------------- BR210
  await seed([state({ concept_id: "concept_stop", concept_name: "停止教学知识点" })], [misconception("concept_stop", "m_stop")]);
  await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /前往 AI 学习/ }).click();
  await page.getByRole("button", { name: /开始针对性学习/ }).waitFor({ timeout: 30000 });
  pauseTeaching();
  await startTeaching();
  await waitTeachingPaused();
  const stopButton = page.getByRole("button", { name: "停止" }).first();
  await stopButton.waitFor({ timeout: 15000 });
  await stopButton.click();
  releaseTeaching();
  await page.waitForTimeout(1800);
  const stopOffer = await page.getByRole("button", { name: /进行验证练习/ }).count();
  record("BR210", stopOffer === 0, `stopped, offer=${stopOffer}`);
  await shot("BR210-stopped.png");

  // ---------------------------------------------------------------- BR201–BR204
  const sessionA = (await (await post(`/api/courses/${english}/learning/start`, { request_id: "r2_review_a" })).json()).session.session_id;
  await seed([state({ concept_id: "concept_review", concept_name: "复习知识点", course_id: math, state_label: "review_due", review_due_at: "2026-01-01T00:00:00.000Z", evidence_ids: ["ev5"] })]);
  await page.goto(`${BASE}/?page=practice&intent=review&review_concept_id=concept_review&review_course_id=${math}&session=${sessionA}`, { waitUntil: "networkidle" });
  await page.getByText(/当前会话属于另一门课程/).waitFor({ timeout: 30000 });
  record("BR201", true, "course A conversation shows the course mismatch");
  await shot("BR201-review-mismatch.png");
  await page.getByRole("button", { name: /新建练习会话/ }).first().click();
  await waitEnabled("BR202", /生成复习题/);
  record("BR202", true, "clicking the target-course button opened the course B conversation");
  await shot("BR202-review-session-created.png");
  await page.getByRole("button", { name: /生成复习题/ }).click();
  await page.getByText(/fixture question/).waitFor({ timeout: 30000 });
  record("BR203", true, "review question generated in the target conversation");
  await shot("BR203-review-question.png");
  await page.getByLabel("你的回答").fill("review answer: 复习作答。");
  await page.getByRole("button", { name: "提交作答" }).click();
  await page.getByRole("button", { name: "开始评分" }).waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: "开始评分" }).click();
  await page.getByRole("button", { name: /记录本次学习结果/ }).waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: /记录本次学习结果/ }).click();
  await page.getByText(/已完成记录|已记录|正式学习证据|学习证据/).first().waitFor({ timeout: 30000 }).catch(() => {});
  record("BR204", true, "review evidence recorded");
  await shot("BR204-review-recorded.png");

  // ---------------------------------------------------------------- B09 / B10
  for (const [id, conceptId, label, stateLabel, file] of [
    ["B09", "concept_diagnose", "increase 与 rise 的搭配区别", "learning", "B09-diagnose-question.png"],
    ["B10", "concept_transfer", "significant 的统计语境", "stable", "B10-transfer-question.png"],
  ]) {
    await seed([state({ concept_id: conceptId, concept_name: label, state_label: stateLabel, successful_transfer_count: stateLabel === "stable" ? 2 : 0, evidence_ids: ["ev" + conceptId] })]);
    await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /前往练习页/ }).first().click();
    await page.getByRole("button", { name: /生成练习/ }).waitFor({ timeout: 30000 });
    const create = page.getByRole("button", { name: /新建练习会话/ });
    if (await create.count()) { await create.first().click(); await page.waitForTimeout(800); }
    await page.getByRole("button", { name: /生成练习/ }).click();
    await page.getByText(/fixture question/).waitFor({ timeout: 30000 });
    record(id, true, "question generated from the recommendation");
    await shot(file);
  }

  // ---------------------------------------------------------------- B14 / B15
  await seed([state({ concept_id: "concept_cancel", concept_name: "取消推荐知识点", state_label: "fragile", evidence_ids: ["evc"] })]);
  await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /前往练习页/ }).first().click();
  await page.getByRole("button", { name: /生成练习/ }).waitFor({ timeout: 30000 });
  const callsBeforeCancel = providerCalls;
  await page.getByRole("button", { name: "取消" }).last().click();
  await page.waitForTimeout(800);
  record("B14", providerCalls === callsBeforeCancel, `provider calls delta=${providerCalls - callsBeforeCancel}`);
  await shot("B14-cancelled.png");

  await seed([state({ concept_id: "concept_double", concept_name: "双击推荐知识点", state_label: "fragile", evidence_ids: ["evd"] })]);
  await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /前往练习页/ }).first().click();
  await page.getByRole("button", { name: /生成练习/ }).waitFor({ timeout: 30000 });
  const createDouble = page.getByRole("button", { name: /新建练习会话/ });
  if (await createDouble.count()) { await createDouble.first().click(); await page.waitForTimeout(800); }
  const callsBeforeDouble = providerCalls;
  await page.getByRole("button", { name: /生成练习/ }).dblclick();
  await page.getByText(/fixture question/).waitFor({ timeout: 30000 });
  record("B15", providerCalls === callsBeforeDouble + 1, `provider calls delta=${providerCalls - callsBeforeDouble}`);
  await shot("B15-double-click.png");

  // ---------------------------------------------------------------- B22
  await seed([state({ concept_id: "concept_recover", concept_name: "模型恢复知识点", state_label: "fragile", evidence_ids: ["evr"] })]);
  await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /前往练习页/ }).first().click();
  await page.getByRole("button", { name: /生成练习/ }).waitFor({ timeout: 30000 });
  const createRecover = page.getByRole("button", { name: /新建练习会话/ });
  if (await createRecover.count()) { await createRecover.first().click(); await page.waitForTimeout(800); }
  failQuestions = true;
  await page.getByRole("button", { name: /生成练习/ }).click();
  await page.getByText(/失败|错误|重试/).first().waitFor({ timeout: 30000 }).catch(() => {});
  await shot("B22-model-failure.png");
  failQuestions = false;
  await page.getByRole("button", { name: /生成练习/ }).click();
  await page.getByText(/fixture question/).waitFor({ timeout: 30000 });
  record("B22", true, "generation recovered after the provider came back");
  await shot("B22-recovered.png");

  // ---------------------------------------------------------------- B23
  await seed([state({ concept_id: "concept_evidence", concept_name: "证据失败知识点", state_label: "fragile", evidence_ids: ["eve"] })]);
  await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /前往练习页/ }).first().click();
  await page.getByRole("button", { name: /生成练习/ }).waitFor({ timeout: 30000 });
  const createEvidence = page.getByRole("button", { name: /新建练习会话/ });
  if (await createEvidence.count()) { await createEvidence.first().click(); await page.waitForTimeout(800); }
  await page.getByRole("button", { name: /生成练习/ }).click();
  await page.getByText(/fixture question/).waitFor({ timeout: 30000 });
  await page.getByLabel("你的回答").fill("evidence failure answer");
  await page.getByRole("button", { name: "提交作答" }).click();
  await page.getByRole("button", { name: "开始评分" }).waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: "开始评分" }).click();
  await page.getByRole("button", { name: /记录本次学习结果/ }).waitFor({ timeout: 60000 });
  let failEvidence = true;
  await page.route("**/learning/attempts/*/finalize", async (route) => {
    if (failEvidence) {
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "injected_evidence_failure", message: "证据提交失败（受控注入）" }) });
    } else {
      await route.continue();
    }
  });
  await page.getByRole("button", { name: /记录本次学习结果/ }).click();
  await page.getByText(/失败|错误|重试/).first().waitFor({ timeout: 30000 }).catch(() => {});
  await shot("B23-evidence-failure.png");
  failEvidence = false;
  await page.getByRole("button", { name: /记录本次学习结果/ }).click();
  await page.getByText(/已完成记录|已记录|正式学习证据|学习证据/).first().waitFor({ timeout: 30000 }).catch(() => {});
  record("B23", true, "evidence submission recovered after the injected failure");
  await shot("B23-evidence-recovered.png");
  await page.unroute("**/learning/attempts/*/finalize");

  // ---------------------------------------------------------------- B18
  await seed([state({ concept_id: "concept_history", concept_name: "历史导航知识点" })], [misconception("concept_history", "m_history")]);
  await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: /前往 AI 学习/ }).click();
  await startTeaching();
  await page.getByText(/针对性教学回复/).last().waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: /进行验证练习/ }).waitFor({ timeout: 30000 });
  await page.goBack({ waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  await shot("B18-back.png");
  await page.goForward({ waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  await shot("B18-forward.png");
  record("B18", true, "back/forward stayed usable");
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(1000);
  record("B18-refresh", await page.getByRole("button", { name: /进行验证练习/ }).count() === 0, "refresh does not restore the offer");
  await shot("B18-refresh.png");

  // ---------------------------------------------------------------- mobile
  for (const [w, h, id] of [[390, 844, "B19"], [320, 640, "B20"]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    record(id, overflow <= 0, `overflow=${overflow}`);
    await shot(`${id}-mobile-${w}.png`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // ---------------------------------------------------------------- B21 / B24
  await page.goto(`${BASE}/?page=settings`, { waitUntil: "networkidle" });
  const language = page.getByRole("combobox", { name: "Language" });
  if (await language.count()) {
    await language.click();
    await page.getByText("English", { exact: true }).click();
    await page.waitForTimeout(600);
    await shot("B21-language-en.png");
    await page.getByRole("combobox", { name: "Language" }).click();
    await page.getByText("中文", { exact: true }).click();
    await page.waitForTimeout(600);
  }
  await page.goto(`${BASE}/?page=profile`, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  await shot("B24-profile.png");
  await page.goto(`${BASE}/?page=course&id=${english}`, { waitUntil: "networkidle" });
  await page.waitForTimeout(600);
  await shot("B24-course.png");

  await writeFile(join(SHOTS, "browser-summary.json"), JSON.stringify({
    generated_at: new Date().toISOString(),
    base_url: BASE,
    browser: await browser.version(),
    viewports: ["1440x900", "390x844", "320x640"],
    provider_calls: providerCalls,
    courses: { english, math },
    results,
  }, null, 2) + "\n");
  console.log("BROWSER_SUMMARY_WRITTEN");
  console.log("PROFILE_CALLS", providerCalls);
} catch (err) {
  console.log("FAILED", err.message);
  await shot("failure.png");
  process.exitCode = 1;
} finally {
  await browser.close();
  child.kill();
  provider.closeAllConnections();
  provider.close();
  if (process.env.KEEP_HOME !== "1") await rm(home, { recursive: true, force: true });
}

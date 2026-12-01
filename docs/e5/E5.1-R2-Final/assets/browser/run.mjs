/**
 * E5.1-R2-Final real-browser acceptance (strict assertions).
 *
 * Every PASS is preceded by an assertion on page state, an HTTP status, a
 * persisted record, or all three. A failed assertion marks the step FAIL and
 * the process exits non-zero — no `.catch(() => {})` before `record(true)`.
 *
 * Run:
 *   cd <repo> && npm run build
 *   node <this file>
 * Optional:
 *   R2_NEGATIVE_AT=BR204   # inject a wrong expectation to prove the harness fails
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const ROOT = process.env.R2_ROOT ?? "D:/wo/code/My-Learning-Agent";
const OUT = process.env.R2_OUT ?? join(ROOT, "docs/e5/E5.1-R2-Final/assets/browser");
const CHROME = process.env.R2_CHROME
  ?? `${process.env.LOCALAPPDATA}/ms-playwright/chromium-1255/chrome-win64/chrome.exe`;
const PORT = Number(process.env.R2_PORT ?? 18971);
const PROVIDER_PORT = Number(process.env.R2_PROVIDER_PORT ?? 18972);
const BASE = `http://127.0.0.1:${PORT}`;
const NEGATIVE_AT = process.env.R2_NEGATIVE_AT ?? "";

let providerCalls = 0;
let failTeaching = false;
let failQuestions = false;
let teachingGate = null;
let releaseTeaching = null;
let teachingPaused = false;

const results = [];
let currentStep = "setup";

function record(id, ok, detail) {
  results.push({ id, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${id} ${detail ?? ""}`);
}

async function step(id, fn) {
  currentStep = id;
  try {
    const detail = await fn();
    record(id, true, detail ?? "assertions passed");
  } catch (err) {
    record(id, false, err instanceof Error ? err.message : String(err));
    await shot(`FAIL-${id.replace(/[^A-Za-z0-9-]/g, "_")}.png`).catch(() => {});
  }
}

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
    if (isTeaching && failTeaching) { send(res, stream, "fixture teaching failed", 500); return; }
    if (isTeaching && teachingGate) {
      teachingPaused = true;
      await teachingGate;
      teachingPaused = false;
    }
    if (body.includes("judgment")) {
      send(res, stream, JSON.stringify({ result: "partial", feedback: "部分正确。", criteria: [{ criterion_id: "c1", judgment: "partially_met", explanation: "不完整" }] }));
      return;
    }
    if (body.includes("reference_answer")) {
      if (failQuestions) { send(res, stream, "fixture question failed", 500); return; }
      const kind = body.includes("题目类型必须是 application")
        ? "application"
        : body.includes("题目类型必须是 transfer") ? "transfer" : "free_recall";
      send(res, stream, JSON.stringify({
        prompt: "fixture question: 请说明这个知识点。", kind, reference_answer: "参考",
        rubric: [{ criterion_id: "c1", description: "说明", weight: 1 }], hints: [],
      }));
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

const home = await mkdtemp(join(tmpdir(), "e51-r2f-browser-"));
const dataDir = join(home, "data");
await mkdir(join(home, "config"), { recursive: true });
await mkdir(OUT, { recursive: true });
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
  method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}),
});
async function api(path) {
  const response = await fetch(`${BASE}${path}`);
  const json = await response.json().catch(() => null);
  return { status: response.status, json };
}
const english = (await (await post("/api/courses", { title: "英语同义替换" })).json()).course_id;
const math = (await (await post("/api/courses", { title: "高等数学" })).json()).course_id;
await fetch(`${BASE}/api/learner/profile`);

const profilePath = join(dataDir, "learner", "profile.json");
async function seed(states, misconceptions = []) {
  const profile = JSON.parse(await readFile(profilePath, "utf-8"));
  profile.knowledge_states = states;
  profile.misconceptions = misconceptions;
  await writeFile(profilePath, `${JSON.stringify(profile, null, 2)}\n`);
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

async function profileNow() {
  const { status, json } = await api("/api/learner/profile");
  assert.equal(status, 200, "profile read");
  return json;
}
function stateOf(profile, conceptId) {
  return (profile.knowledge_states ?? []).find((item) => item.concept_id === conceptId);
}
async function evidenceEvents() {
  const text = await readFile(join(dataDir, "learner", "events.jsonl"), "utf-8").catch(() => "");
  return text.split("\n").filter(Boolean).flatMap((line) => {
    try {
      const parsed = JSON.parse(line);
      return parsed.evidence ? [parsed.evidence] : [];
    } catch { return []; }
  });
}
async function courseContext(sessionId) {
  const { status, json } = await api(`/api/courses/bindings/session/${encodeURIComponent(sessionId)}`);
  assert.equal(status, 200, "session course-binding read");
  return json;
}

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("console", (m) => { if (m.type() === "error") console.log("PAGE_ERROR", m.text()); });
page.on("pageerror", (e) => console.log("PAGE_EXCEPTION", e.message));

const evidenceData = {
  generated_at: new Date().toISOString(),
  base_url: BASE,
  courses: { english, math },
  profiles: {},
  questions: [],
  finalizes: [],
  evidence_events: [],
  recommendations: {},
  mobile: [],
};

async function shot(name) {
  await page.screenshot({ path: join(OUT, name), fullPage: true });
  console.log("SHOT", name);
}
async function startTeaching() {
  const button = page.getByRole("button", { name: /开始针对性学习/ });
  await button.waitFor({ timeout: 30000 });
  assert.equal(await button.isEnabled(), true, "start teaching enabled");
  await button.click();
}
async function waitEnabled(pattern) {
  await page.waitForFunction((source) => {
    const re = new RegExp(source);
    return [...document.querySelectorAll("button")].some((b) => re.test(b.textContent || "") && !b.disabled);
  }, pattern.source, { timeout: 30000 });
}
async function createSessionIfAsked() {
  const create = page.getByRole("button", { name: /新建练习会话/ });
  if (await create.count()) { await create.first().click(); await page.waitForTimeout(800); }
}
async function answerAndScore() {
  await page.getByLabel("你的回答").fill("answer: significant 强调统计显著。");
  await page.getByRole("button", { name: "提交作答" }).click();
  await page.getByRole("button", { name: "开始评分" }).waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: "开始评分" }).click();
  await page.getByRole("button", { name: /记录本次学习结果/ }).waitFor({ timeout: 60000 });
}
async function overflow() {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

try {
  // ------------------------------------------------------------ BR205 / BR212
  await step("BR205", async () => {
    await seed([state()], [misconception("concept_learn", "m_learn")]);
    await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
    await page.getByText("significant 与 important 的语境区别").first().waitFor({ timeout: 30000 });
    await page.getByRole("button", { name: /前往 AI 学习/ }).click();
    await page.getByRole("button", { name: /开始针对性学习/ }).waitFor({ timeout: 30000 });
    await shot("BR205-confirm.png");
    await startTeaching();
    await page.getByText(/针对性教学回复/).last().waitFor({ timeout: 60000 });
    const offer = page.getByRole("button", { name: /进行验证练习/ });
    await offer.waitFor({ timeout: 30000 });
    assert.equal(await offer.isEnabled(), true, "verification offer enabled");
    await shot("BR205-offer.png");
    return "teaching success shows an enabled verification offer";
  });

  await step("BR212", async () => {
    const before = await profileNow();
    const beforeState = stateOf(before, "concept_learn");
    assert.ok(beforeState, "concept exists before teaching");
    evidenceData.profiles.S0 = { version: before.version, concept: beforeState };
    const recBefore = await api("/api/learner/recommendations?limit=5");
    assert.equal(recBefore.status, 200, "recommendations before");
    evidenceData.recommendations.S0 = recBefore.json;

    const teachingSession = new URL(page.url()).searchParams.get("session");
    assert.ok(teachingSession, "the successful teaching conversation is open");
    evidenceData.teaching_session = teachingSession;
    await page.getByRole("button", { name: /进行验证练习/ }).click();
    await page.getByRole("button", { name: /开始验证练习/ }).waitFor({ timeout: 30000 });
    await shot("BR212-confirm.png");

    const afterTeaching = await profileNow();
    evidenceData.profiles.S1 = { version: afterTeaching.version, concept: stateOf(afterTeaching, "concept_learn") };
    assert.equal(stateOf(afterTeaching, "concept_learn").evidence_ids.length, beforeState.evidence_ids.length,
      "teaching alone writes no practice evidence");

    const generatePromise = page.waitForResponse((r) => r.url().includes("/learning/questions/generate") && r.request().method() === "POST");
    await page.getByRole("button", { name: /开始验证练习/ }).click();
    const generated = await generatePromise;
    assert.equal(generated.status(), 200, "verification question generated");
    const generatedBody = await generated.json();
    assert.equal(generatedBody.question.concept_id, "concept_learn", "question identity");
    assert.equal(generatedBody.question.kind, "application", "verification kind");
    evidenceData.questions.push({ scenario: "BR212", ...generatedBody.question });
    await page.getByText(/fixture question/).last().waitFor({ timeout: 30000 });
    await shot("BR212-question.png");

    await answerAndScore();
    const finalizePromise = page.waitForResponse((r) => /\/learning\/attempts\/[^/]+\/finalize$/.test(new URL(r.url()).pathname) && r.request().method() === "POST");
    await page.getByRole("button", { name: /记录本次学习结果/ }).click();
    const finalized = await finalizePromise;
    assert.equal(finalized.status(), 200, "finalize 200");
    const finalizedBody = await finalized.json();
    assert.equal(finalizedBody.replayed, false, "new evidence, not a replay");
    assert.ok(finalizedBody.attempt?.attempt_id, "attempt id");
    assert.ok(finalizedBody.profile_version > before.version, "profile advanced");
    evidenceData.finalizes.push({ scenario: "BR212", ...finalizedBody });

    const after = await profileNow();
    const afterState = stateOf(after, "concept_learn");
    evidenceData.profiles.S2 = { version: after.version, concept: afterState };
    const newIds = afterState.evidence_ids.filter((id) => !beforeState.evidence_ids.includes(id));
    assert.ok(newIds.length >= 1, `new evidence id (before=${beforeState.evidence_ids.length}, after=${afterState.evidence_ids.length})`);
    assert.equal(newIds.filter((id) => id.startsWith("evt_")).length, 1, "exactly one attempt evidence, no duplicate");
    assert.equal(afterState.course_id, english, "evidence belongs to english");
    const recAfter = await api("/api/learner/recommendations?limit=5");
    assert.equal(recAfter.status, 200, "recommendations after");
    evidenceData.recommendations.S2 = recAfter.json;

    await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
    await page.getByText(/下一步学习建议|学习建议/).first().waitFor({ timeout: 30000 });
    await shot("BR212-after.png");
    return `evidence ${beforeState.evidence_ids.length}->${afterState.evidence_ids.length}, profile ${before.version}->${after.version}`;
  });

  await step("BR211-A", async () => {
    await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /前往 AI 学习/ }).click();
    await startTeaching();
    await page.getByText(/针对性教学回复/).last().waitFor({ timeout: 60000 });
    await page.getByRole("button", { name: /进行验证练习/ }).waitFor({ timeout: 30000 });
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(1200);
    assert.equal(await page.getByRole("button", { name: /进行验证练习/ }).count(), 0,
      "success reload must not rebuild the offer from the URL");
    await shot("BR211A-success-reload.png");
    return "success + reload: no fabricated offer";
  });

  await step("BR208", async () => {
    await seed([state({ concept_id: "concept_fail", concept_name: "教学失败知识点" })], [misconception("concept_fail", "m_fail")]);
    await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /前往 AI 学习/ }).click();
    await page.getByRole("button", { name: /开始针对性学习/ }).waitFor({ timeout: 30000 });
    failTeaching = true;
    await startTeaching();
    await page.getByText(/没有生成验证练习入口/).waitFor({ timeout: 60000 });
    await page.getByRole("button", { name: /开始针对性学习/ }).waitFor({ timeout: 30000 });
    assert.equal(await page.getByRole("button", { name: /进行验证练习/ }).count(), 0,
      "failure must not publish an offer");
    await shot("BR208-failed.png");
    return "failure: no offer, retry path present";
  });

  await step("BR209", async () => {
    failTeaching = false;
    await startTeaching();
    await page.getByText(/针对性教学回复/).last().waitFor({ timeout: 60000 });
    await page.getByRole("button", { name: /进行验证练习/ }).waitFor({ timeout: 30000 });
    await shot("BR209-retry.png");
    return "retry after failure restores the offer";
  });

  await step("BR211-B", async () => {
    await seed([state({ concept_id: "concept_fail2", concept_name: "失败刷新知识点" })], [misconception("concept_fail2", "m_fail2")]);
    await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /前往 AI 学习/ }).click();
    await page.getByRole("button", { name: /开始针对性学习/ }).waitFor({ timeout: 30000 });
    failTeaching = true;
    await startTeaching();
    await page.getByText(/没有生成验证练习入口/).waitFor({ timeout: 60000 });
    const urlBefore = page.url();
    assert.equal(await page.getByRole("button", { name: /进行验证练习/ }).count(), 0, "no offer before reload");
    await shot("BR211B-before-reload.png");
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(1000);
    assert.equal(await page.getByRole("button", { name: /进行验证练习/ }).count(), 0, "no offer after reload");
    await page.getByRole("button", { name: /开始针对性学习/ }).waitFor({ timeout: 30000 });
    evidenceData.br211b = { url_before: urlBefore, url_after: page.url() };
    await shot("BR211B-after-reload.png");
    failTeaching = false;
    return "failure + reload: no offer, restart path kept";
  });

  await step("BR210", async () => {
    await seed([state({ concept_id: "concept_stop", concept_name: "停止教学知识点" })], [misconception("concept_stop", "m_stop")]);
    await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /前往 AI 学习/ }).click();
    await page.getByRole("button", { name: /开始针对性学习/ }).waitFor({ timeout: 30000 });
    pauseTeaching();
    await startTeaching();
    await waitTeachingPaused();
    const stop = page.getByRole("button", { name: "停止" }).first();
    await stop.waitFor({ timeout: 15000 });
    await stop.click();
    releaseTeaching();
    await page.waitForTimeout(1800);
    assert.equal(await page.getByRole("button", { name: /进行验证练习/ }).count(), 0, "stopped turn publishes no offer");
    await shot("BR210-stopped.png");
    return "stop: no offer";
  });

  // -------------------------------------------------------- BR201–BR204
  let reviewSessionId = null;
  await step("BR201", async () => {
    const sessionA = (await (await post(`/api/courses/${english}/learning/start`, { request_id: "r2f_review_a" })).json()).session.session_id;
    evidenceData.review_session_a = sessionA;
    await seed([state({ concept_id: "concept_review", concept_name: "复习知识点", course_id: math, state_label: "review_due", review_due_at: "2026-01-01T00:00:00.000Z", evidence_ids: ["ev5"] })]);
    await page.goto(`${BASE}/?page=practice&intent=review&review_concept_id=concept_review&review_course_id=${math}&session=${sessionA}`, { waitUntil: "networkidle" });
    await page.getByText(/当前会话属于另一门课程/).waitFor({ timeout: 30000 });
    await shot("BR201-review-mismatch.png");
    return "course A conversation shows the mismatch";
  });

  await step("BR202", async () => {
    await page.getByRole("button", { name: /新建练习会话/ }).first().click();
    await waitEnabled(/生成复习题/);
    const sessionId = new URL(page.url()).searchParams.get("session");
    assert.ok(sessionId, "a real conversation is open");
    const context = await courseContext(sessionId);
    assert.equal(context.binding?.course_id, math, "conversation belongs to course B");
    reviewSessionId = sessionId;
    evidenceData.review_session_b = sessionId;
    await shot("BR202-review-session-created.png");
    return `opened ${sessionId} bound to ${context.binding.course_id}`;
  });

  let reviewQuestion = null;
  await step("BR203", async () => {
    const generatePromise = page.waitForResponse((r) => r.url().includes("/learning/questions/generate") && r.request().method() === "POST");
    await page.getByRole("button", { name: /生成复习题/ }).click();
    const response = await generatePromise;
    assert.equal(response.status(), 200, "review question generated");
    const body = await response.json();
    assert.equal(body.question.concept_id, "concept_review", "question concept");
    assert.equal(body.question.kind, "free_recall", "review kind");
    assert.equal(body.question.review, true, "formal review marker");
    assert.ok(body.question.question_id, "question id");
    reviewQuestion = body.question;
    evidenceData.questions.push({ scenario: "BR203", ...body.question });
    await page.getByText(/fixture question/).last().waitFor({ timeout: 30000 });
    await shot("BR203-review-question.png");
    return `review question ${body.question.question_id}`;
  });

  await step("BR204", async () => {
    const before = await profileNow();
    const beforeState = stateOf(before, "concept_review");
    const beforeCount = beforeState.evidence_ids.length;
    await answerAndScore();
    const finalizePromise = page.waitForResponse((r) => /\/learning\/attempts\/[^/]+\/finalize$/.test(new URL(r.url()).pathname));
    await page.getByRole("button", { name: /记录本次学习结果/ }).click();
    const response = await finalizePromise;
    assert.equal(response.status(), 200, "finalize 200");
    const body = await response.json();
    assert.equal(body.replayed, false, "new evidence");
    evidenceData.finalizes.push({ scenario: "BR204", ...body });

    const after = await profileNow();
    const afterState = stateOf(after, "concept_review");
    evidenceData.profiles.BR204_before = { version: before.version, concept: beforeState };
    evidenceData.profiles.BR204_after = { version: after.version, concept: afterState };
    const newIds = afterState.evidence_ids.filter((id) => !beforeState.evidence_ids.includes(id));
    assert.ok(newIds.length >= 1, `new evidence id (before=${beforeCount}, after=${afterState.evidence_ids.length})`);
    assert.equal(newIds.filter((id) => id.startsWith("evt_")).length, 1, "exactly one attempt evidence, no duplicate");
    assert.equal(afterState.course_id, math, "evidence belongs to course B");
    assert.equal(reviewQuestion.concept_id, afterState.concept_id, "question and evidence identity agree");
    const expected = NEGATIVE_AT === "BR204" ? "concept_wrong" : afterState.concept_id;
    assert.equal(reviewQuestion.concept_id, expected, "negative-capable identity assertion");
    await shot("BR204-review-recorded.png");
    return `evidence ${beforeCount}->${afterState.evidence_ids.length}, course ${afterState.course_id}`;
  });

  // ------------------------------------------------------------ B09 / B10
  for (const [id, conceptId, label, stateLabel] of [
    ["B09", "concept_diagnose", "increase 与 rise 的搭配区别", "learning"],
    ["B10", "concept_transfer", "significant 的统计语境", "stable"],
  ]) {
    await step(id, async () => {
      await seed([state({ concept_id: conceptId, concept_name: label, state_label: stateLabel, successful_transfer_count: stateLabel === "stable" ? 2 : 0, evidence_ids: [`ev_${conceptId}`] })]);
      await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: /前往练习页/ }).first().click();
      await page.getByRole("button", { name: /生成练习/ }).waitFor({ timeout: 30000 });
      await createSessionIfAsked();
      const generatePromise = page.waitForResponse((r) => r.url().includes("/learning/questions/generate") && r.request().method() === "POST");
      await page.getByRole("button", { name: /生成练习/ }).click();
      const response = await generatePromise;
      assert.equal(response.status(), 200, "question generated");
      const body = await response.json();
      assert.equal(body.question.concept_id, conceptId, "question concept");
      evidenceData.questions.push({ scenario: id, ...body.question });
      await page.getByText(/fixture question/).last().waitFor({ timeout: 30000 });
      await shot(`${id}-question.png`);
      return `${body.question.kind} question for ${conceptId}`;
    });
  }

  // ------------------------------------------------------------ B14 / B15
  await step("B14", async () => {
    await seed([state({ concept_id: "concept_cancel", concept_name: "取消推荐知识点", state_label: "fragile", evidence_ids: ["evc"] })]);
    await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /前往练习页/ }).first().click();
    await page.getByRole("button", { name: /生成练习/ }).waitFor({ timeout: 30000 });
    const callsBefore = providerCalls;
    await page.getByRole("button", { name: "取消" }).last().click();
    await page.waitForTimeout(600);
    assert.equal(providerCalls, callsBefore, "cancel sends no generate request");
    await shot("B14-cancelled.png");
    return "cancel: provider delta 0";
  });

  await step("B15", async () => {
    await seed([state({ concept_id: "concept_double", concept_name: "双击推荐知识点", state_label: "fragile", evidence_ids: ["evd"] })]);
    await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /前往练习页/ }).first().click();
    await page.getByRole("button", { name: /生成练习/ }).waitFor({ timeout: 30000 });
    await createSessionIfAsked();
    const callsBefore = providerCalls;
    await page.getByRole("button", { name: /生成练习/ }).dblclick();
    await page.getByText(/fixture question/).last().waitFor({ timeout: 30000 });
    assert.equal(providerCalls, callsBefore + 1, "double click generates once");
    await shot("B15-double-click.png");
    return "double click: provider delta 1";
  });

  // ------------------------------------------------------------ B22
  await step("B22", async () => {
    await seed([state({ concept_id: "concept_recover", concept_name: "模型恢复知识点", state_label: "fragile", evidence_ids: ["evr"] })]);
    await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /前往练习页/ }).first().click();
    await page.getByRole("button", { name: /生成练习/ }).waitFor({ timeout: 30000 });
    await createSessionIfAsked();
    failQuestions = true;
    const failedPromise = page.waitForResponse((r) => r.url().includes("/learning/questions/generate") && r.request().method() === "POST");
    await page.getByRole("button", { name: /生成练习/ }).click();
    const failed = await failedPromise;
    assert.equal(failed.status(), 502, "injected model failure is visible to the client");
    await shot("B22-model-failure.png");
    failQuestions = false;
    const okPromise = page.waitForResponse((r) => r.url().includes("/learning/questions/generate") && r.request().method() === "POST");
    await page.getByRole("button", { name: /生成练习/ }).click();
    const ok = await okPromise;
    assert.equal(ok.status(), 200, "retry succeeds");
    await page.getByText(/fixture question/).last().waitFor({ timeout: 30000 });
    await shot("B22-recovered.png");
    return "failure 502 -> retry 200";
  });

  // ------------------------------------------------------------ B23
  await step("B23", async () => {
    await seed([state({ concept_id: "concept_evidence", concept_name: "证据失败知识点", state_label: "fragile", evidence_ids: ["eve"] })]);
    await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /前往练习页/ }).first().click();
    await page.getByRole("button", { name: /生成练习/ }).waitFor({ timeout: 30000 });
    await createSessionIfAsked();
    const generatePromise = page.waitForResponse((r) => r.url().includes("/learning/questions/generate") && r.request().method() === "POST");
    await page.getByRole("button", { name: /生成练习/ }).click();
    assert.equal((await generatePromise).status(), 200, "question for evidence test");
    await page.getByText(/fixture question/).last().waitFor({ timeout: 30000 });
    await answerAndScore();

    const before = await profileNow();
    const beforeCount = stateOf(before, "concept_evidence").evidence_ids.length;
    let failEvidence = true;
    await page.route("**/learning/attempts/*/finalize", async (route) => {
      if (failEvidence) {
        await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: "injected", message: "证据提交失败（受控注入）" }) });
      } else {
        await route.continue();
      }
    });
    const failedPromise = page.waitForResponse((r) => /\/learning\/attempts\/[^/]+\/finalize$/.test(new URL(r.url()).pathname));
    await page.getByRole("button", { name: /记录本次学习结果/ }).click();
    const failed = await failedPromise;
    assert.equal(failed.status(), 500, "injected finalize failure");
    const mid = await profileNow();
    assert.equal(stateOf(mid, "concept_evidence").evidence_ids.length, beforeCount, "no evidence on failure");
    await shot("B23-evidence-failure.png");

    failEvidence = false;
    const okPromise = page.waitForResponse((r) => /\/learning\/attempts\/[^/]+\/finalize$/.test(new URL(r.url()).pathname));
    await page.getByRole("button", { name: /记录本次学习结果/ }).click();
    const ok = await okPromise;
    assert.equal(ok.status(), 200, "retry finalize succeeds");
    const okBody = await ok.json();
    assert.equal(okBody.replayed, false, "evidence is new, not replayed");
    const after = await profileNow();
    const afterState = stateOf(after, "concept_evidence");
    evidenceData.profiles.B23_after = { version: after.version, concept: afterState };
    const newIds = afterState.evidence_ids.filter((id) => !stateOf(before, "concept_evidence").evidence_ids.includes(id));
    assert.ok(newIds.length >= 1, `new evidence after retry (before=${beforeCount}, after=${afterState.evidence_ids.length})`);
    assert.equal(newIds.filter((id) => id.startsWith("evt_")).length, 1, "retry writes one attempt evidence, no duplicate");
    evidenceData.finalizes.push({ scenario: "B23", ...okBody });
    await page.unroute("**/learning/attempts/*/finalize");
    await shot("B23-evidence-recovered.png");
    return "500 injected -> no evidence -> retry 200 -> +1 evidence";
  });

  // ------------------------------------------------------------ B18
  await step("B18", async () => {
    await seed([state({ concept_id: "concept_history", concept_name: "历史导航知识点" })], [misconception("concept_history", "m_history")]);
    await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /前往 AI 学习/ }).click();
    await startTeaching();
    await page.getByText(/针对性教学回复/).last().waitFor({ timeout: 60000 });
    await page.getByRole("button", { name: /进行验证练习/ }).waitFor({ timeout: 30000 });
    await page.goBack({ waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    await shot("B18-back.png");
    await page.goForward({ waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    await shot("B18-forward.png");
    assert.ok(new URL(page.url()).searchParams.get("session"), "forward returns to a conversation");
    await page.reload({ waitUntil: "networkidle" });
    await page.waitForTimeout(900);
    assert.equal(await page.getByRole("button", { name: /进行验证练习/ }).count(), 0, "refresh keeps the safe degradation");
    await shot("B18-refresh.png");
    return "back/forward usable; refresh has no fabricated offer";
  });

  // ------------------------------------------------------------ BR206 / BR207 (in-app)
  await step("BR206", async () => {
    await seed([state({ concept_id: "concept_switch", concept_name: "语境切换知识点" })], [misconception("concept_switch", "m_switch")]);
    await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /前往 AI 学习/ }).click();
    await page.getByRole("button", { name: /开始针对性学习/ }).waitFor({ timeout: 30000 });
    pauseTeaching();
    await startTeaching();
    await waitTeachingPaused();
    const oldSession = new URL(page.url()).searchParams.get("session");
    // In-app switch: the workspace's own "new conversation" action.
    await page.getByRole("button", { name: "新建对话" }).first().click();
    await page.waitForTimeout(500);
    releaseTeaching();
    await page.waitForTimeout(1500);
    const finalSession = new URL(page.url()).searchParams.get("session");
    assert.notEqual(finalSession, oldSession, "the old request did not reopen its conversation");
    assert.equal(await page.getByRole("button", { name: /进行验证练习/ }).count(), 0, "no offer after in-app switch");
    await shot("BR206-inapp-switch.png");
    return `old=${oldSession} final=${finalSession ?? "welcome"}`;
  });

  await step("BR207", async () => {
    await seed([state({ concept_id: "concept_leave", concept_name: "离开页面知识点" })], [misconception("concept_leave", "m_leave")]);
    await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /前往 AI 学习/ }).click();
    await page.getByRole("button", { name: /开始针对性学习/ }).waitFor({ timeout: 30000 });
    pauseTeaching();
    await startTeaching();
    await waitTeachingPaused();
    // In-app navigation: the shell's own "today" entry (button or link).
    await page.locator('[aria-label="今日学习"], a:has-text("今日学习"), button:has-text("今日学习")').first().click();
    await page.waitForTimeout(500);
    releaseTeaching();
    await page.waitForTimeout(1500);
    assert.equal(new URL(page.url()).searchParams.get("page"), "today", "stayed on today");
    assert.equal(await page.getByRole("button", { name: /进行验证练习/ }).count(), 0, "no offer after leaving");
    await shot("BR207-inapp-today.png");
    return "in-app navigation to today; old turn did not navigate back";
  });

  // ------------------------------------------------------------ mobile MF01–MF08
  for (const [width, height, tag] of [[390, 844, "390"], [320, 640, "320"]]) {
    await page.setViewportSize({ width, height });
    await step(`MF01@${tag}`, async () => {
      const sessionA = (await (await post(`/api/courses/${english}/learning/start`, { request_id: `r2f_m_${tag}` })).json()).session.session_id;
      await seed([state({ concept_id: "concept_review", concept_name: "复习知识点", course_id: math, state_label: "review_due", review_due_at: "2026-01-01T00:00:00.000Z", evidence_ids: ["ev5"] })]);
      await page.goto(`${BASE}/?page=practice&intent=review&review_concept_id=concept_review&review_course_id=${math}&session=${sessionA}`, { waitUntil: "networkidle" });
      const mismatch = page.getByText(/当前会话属于另一门课程/);
      await mismatch.waitFor({ timeout: 30000 });
      assert.equal(await mismatch.isVisible(), true, "mismatch text visible");
      const create = page.getByRole("button", { name: /新建练习会话/ }).first();
      await create.scrollIntoViewIfNeeded();
      assert.equal(await create.isVisible(), true, "create button visible");
      assert.equal(await create.isEnabled(), true, "create button enabled");
      await shot(`MF01-${tag}.png`);
      return "mismatch readable; create button visible/enabled";
    });

    await step(`MF02@${tag}`, async () => {
      await page.getByRole("button", { name: /新建练习会话/ }).first().click();
      await waitEnabled(/生成复习题/);
      const sessionId = new URL(page.url()).searchParams.get("session");
      const context = await courseContext(sessionId);
      assert.equal(context.binding?.course_id, math, "mobile-created conversation belongs to course B");
      await shot(`MF02-${tag}.png`);
      return "button click created the target-course conversation";
    });

    await step(`MF03@${tag}`, async () => {
      await seed([state({ concept_id: "concept_mobile", concept_name: "移动端教学知识点" })], [misconception("concept_mobile", "m_mobile")]);
      await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: /前往 AI 学习/ }).click();
      const start = page.getByRole("button", { name: /开始针对性学习/ });
      await start.waitFor({ timeout: 30000 });
      await page.getByText("移动端教学知识点").first().waitFor({ timeout: 30000 });
      assert.equal(await start.isVisible(), true, "start button visible");
      assert.equal(await start.isEnabled(), true, "start button enabled");
      await shot(`MF03-${tag}.png`);
      return "confirmation shows concept/course/reason and an enabled start button";
    });

    await step(`MF04@${tag}`, async () => {
      await page.getByRole("button", { name: /开始针对性学习/ }).click();
      await page.getByText(/针对性教学回复/).last().waitFor({ timeout: 60000 });
      await shot(`MF04-${tag}.png`);
      return "start button actually sent the teaching turn";
    });

    await step(`MF05@${tag}`, async () => {
      const offer = page.getByRole("button", { name: /进行验证练习/ });
      await offer.waitFor({ timeout: 30000 });
      await offer.scrollIntoViewIfNeeded();
      assert.equal(await offer.isEnabled(), true, "offer enabled");
      await offer.click();
      await page.getByRole("button", { name: /开始验证练习/ }).waitFor({ timeout: 30000 });
      await shot(`MF05-${tag}.png`);
      return "offer opens the verification preparation page";
    });

    await step(`MF06@${tag}`, async () => {
      const start = page.getByRole("button", { name: /开始验证练习/ });
      await start.scrollIntoViewIfNeeded();
      assert.equal(await start.isVisible(), true, "verification start visible");
      assert.equal(await start.isEnabled(), true, "verification start enabled");
      await shot(`MF06-${tag}.png`);
      return "verification confirmation is complete and operable";
    });

    await step(`MF07@${tag}`, async () => {
      await seed([state({ concept_id: "concept_mfail", concept_name: "移动端失败知识点" })], [misconception("concept_mfail", "m_mfail")]);
      await page.goto(`${BASE}/?page=today`, { waitUntil: "networkidle" });
      await page.getByRole("button", { name: /前往 AI 学习/ }).click();
      await page.getByRole("button", { name: /开始针对性学习/ }).waitFor({ timeout: 30000 });
      failTeaching = true;
      await startTeaching();
      const alert = page.getByText(/没有生成验证练习入口/);
      await alert.waitFor({ timeout: 60000 });
      await alert.scrollIntoViewIfNeeded();
      assert.equal(await alert.isVisible(), true, "failure text readable");
      const retry = page.getByRole("button", { name: /开始针对性学习/ });
      assert.equal(await retry.isEnabled(), true, "retry enabled");
      await shot(`MF07-${tag}.png`);
      failTeaching = false;
      return "failure readable; retry available";
    });

    await step(`MF08@${tag}`, async () => {
      const gap = await overflow();
      assert.ok(gap <= 0, `horizontal overflow ${gap}`);
      evidenceData.mobile.push({ viewport: `${width}x${height}`, overflow: gap });
      return `overflow ${gap}`;
    });
  }
  await page.setViewportSize({ width: 1440, height: 900 });

  // ------------------------------------------------------------ B24 (visual regression)
  await step("B24", async () => {
    await page.goto(`${BASE}/?page=profile`, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: /学习档案|我的学习档案/ }).first().waitFor({ timeout: 30000 });
    await shot("B24-profile.png");
    await page.goto(`${BASE}/?page=course&id=${english}`, { waitUntil: "networkidle" });
    await page.waitForTimeout(600);
    await shot("B24-course.png");
    return "profile and course pages render";
  });

  await writeFile(join(OUT, "evidence.json"), JSON.stringify(evidenceData, null, 2) + "\n");
  await writeFile(join(OUT, "browser-summary.json"), JSON.stringify({
    generated_at: new Date().toISOString(),
    browser: await browser.version(),
    base_url: BASE,
    provider_calls: providerCalls,
    courses: { english, math },
    results,
    failures: results.filter((item) => !item.ok).length,
  }, null, 2) + "\n");
  console.log("BROWSER_SUMMARY_WRITTEN");
  console.log("PROVIDER_CALLS", providerCalls);
  console.log("FAILURES", results.filter((item) => !item.ok).length);
  process.exitCode = results.some((item) => !item.ok) ? 1 : 0;
} catch (err) {
  console.log("FATAL", err instanceof Error ? err.message : String(err));
  record(currentStep, false, `fatal: ${err instanceof Error ? err.message : String(err)}`);
  await shot("failure.png").catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
  child.kill();
  provider.closeAllConnections();
  provider.close();
  if (process.env.KEEP_HOME !== "1") await rm(home, { recursive: true, force: true });
}

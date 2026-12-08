/**
 * E5.2-B2-A — isolated diagnostic experiments (T04).
 *
 * This script drives the **real production entry points** (the sessions routes,
 * the record store, the answer service, the scoring parser, the formal
 * validation and the evidence adapter) against a deterministic provider
 * fixture. It writes every request body, prompt, raw reply, validation result,
 * persisted record and final evidence event under
 * `docs/e5/E5.2-B2-A/assets/diagnostic-experiments/`.
 *
 * What it is: a structural experiment. The fixture does not judge the answer —
 * it returns a scripted assessment, so each case isolates *what the system does
 * with a given judgment*, not *whether a model would make that judgment*.
 *
 * What it is not: evidence that a real model scores correctly, and not a
 * modification of any production file. It lives in `scripts/` on purpose: that
 * directory is outside `apps/learning-agent/src`, so it never enters the
 * production `tsc` build.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2a-diagnostic-experiments.mts
 *
 * All data lives in a fresh `mkdtemp` directory under the OS temp root and is
 * removed afterwards with a guard that refuses anything outside that root.
 */

import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { PassThrough } from "node:stream";

import { CourseStore } from "../apps/learning-agent/src/courses/course-store.js";
import { buildEvidenceFromAssessment } from "../apps/learning-agent/src/learning/evidence-adapter.js";
import {
	prepareLearningAttempt,
	validateAssessmentCandidate,
} from "../apps/learning-agent/src/learning/contracts.js";
import { deriveConceptId } from "../apps/learning-agent/src/learning/question-request.js";
import { LearningRecordStore } from "../apps/learning-agent/src/learning/record-store.js";
import { resolveRepairTarget } from "../apps/learning-agent/src/learning/repair-target.js";
import { buildScoringPrompt } from "../apps/learning-agent/src/learning/scoring.js";
import {
	loadEvents,
	loadProfile,
	mutateProfile,
	recordEventAndUpdateProfile,
} from "../apps/learning-agent/src/memory/learner/profile-store.js";
import {
	createLearningEvent,
	type LearningExposure,
	type LearningModelIdentity,
	type LearningQuestion,
	type MisconceptionRepairTarget,
} from "../apps/learning-agent/src/memory/learner/types.js";
import { safeJoinReal } from "../apps/learning-agent/src/server/file-helpers.js";
import { handleSessionsRoutes, type SessionsRouteContext } from "../apps/learning-agent/src/server/routes/sessions.js";
import { SessionMetaStore } from "../apps/learning-agent/src/shared/session-meta-store.js";
import type { ModelCompletion, ModelCompletionOutcome } from "../apps/learning-agent/src/shared/model-completion.js";

// ---------------------------------------------------------------------------
// Output layout
// ---------------------------------------------------------------------------

const REPO_ROOT = resolve(process.cwd());
const OUT = join(REPO_ROOT, "docs", "e5", "E5.2-B2-A", "assets", "diagnostic-experiments");
const DIRS = {
	providerInput: join(OUT, "provider-input"),
	providerOutput: join(OUT, "provider-output"),
	records: join(OUT, "record-snapshots"),
	evidence: join(OUT, "evidence-events"),
	results: join(OUT, "results"),
	contract: join(OUT, "contract-level"),
};

const MODEL: LearningModelIdentity = {
	provider_id: "fixture",
	model_id: "scripted-assessment",
	model_version: null,
	version_source: "unavailable",
};

const startedAt = new Date();

function log(label: string, value: unknown): void {
	process.stdout.write(`\n[${label}] ${JSON.stringify(value)}\n`);
}

async function ensureDirs(): Promise<void> {
	for (const dir of Object.values(DIRS)) await mkdir(dir, { recursive: true });
}

const journal: Array<Record<string, unknown>> = [];

function note(entry: Record<string, unknown>): void {
	journal.push({ at: new Date().toISOString(), ...entry });
}

async function writeJson(path: string, value: unknown): Promise<void> {
	await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf-8");
}

// ---------------------------------------------------------------------------
// Provider fixture
// ---------------------------------------------------------------------------

interface CaseDef {
	tag: string;
	answer: string;
	judgments: Array<{ criterion_id: string; judgment: "met" | "partially_met" | "not_met" | "unknown"; explanation: string }>;
	feedback: string;
	/** When set, the fixture returns this raw text instead of a well-formed reply. */
	raw?: string;
}

interface QuestionFixture {
	prompt: string;
	kind: "free_recall" | "application" | "transfer";
	reference_answer: string;
	rubric: Array<{ criterion_id: string; description: string; weight: number }>;
	hints: string[];
}

/** Same derivation the server applies, so a scripted reply is internally consistent. */
function deriveResult(criteria: CaseDef["judgments"]): "correct" | "partial" | "incorrect" | "unknown" {
	if (criteria.some((item) => item.judgment === "unknown")) return "unknown";
	if (criteria.every((item) => item.judgment === "met")) return "correct";
	if (criteria.every((item) => item.judgment === "not_met")) return "incorrect";
	return "partial";
}

interface ProviderOptions {
	question: QuestionFixture;
	cases: Map<string, CaseDef>;
	label: string;
}

/**
 * Every scripted case, keyed by its `[case:<tag>]` marker.
 *
 * The fixture must resolve tags across *all* experiment families, not just the
 * ones handed to one environment: E01/E02/E03/E05 reuse D-case answers under a
 * new tag, and a per-environment map would answer them with "no scripted case".
 */
const SCRIPTED = new Map<string, CaseDef>();

function registerCases(list: readonly CaseDef[]): void {
	for (const item of list) SCRIPTED.set(item.tag, item);
}

interface ProviderTrace {
	calls: Array<{
		index: number;
		kind: "generation" | "scoring";
		prompt: string;
		maxTokens: number;
		timeoutMs: number;
		raw_reply?: string;
	}>;
}

/**
 * Deterministic completion fixture.
 *
 * Generation always returns the scripted question for this environment; scoring
 * returns the scripted judgment keyed by the `[case:XXX]` tag the experiment
 * embeds in the answer. It records the exact prompt it received so the scoring
 * input can be inspected afterwards.
 */
function makeProvider(options: ProviderOptions): { complete: ModelCompletion; trace: ProviderTrace } {
	const trace: ProviderTrace = { calls: [] };
	const complete: ModelCompletion = async (request) => {
		const isScoring = request.prompt.includes("你是一位严谨的评分助手");
		const isGeneration = request.prompt.includes("你是一位严谨的出题助手");
		const index = trace.calls.length + 1;

		if (isGeneration) {
			const raw = JSON.stringify(options.question);
			trace.calls.push({ index, kind: "generation", prompt: request.prompt, maxTokens: request.maxTokens, timeoutMs: request.timeoutMs, raw_reply: raw });
			const outcome: ModelCompletionOutcome = { status: "ok", text: raw, model: MODEL };
			return outcome;
		}
		if (isScoring) {
			const tag = /\[case:([A-Za-z0-9_]+)\]/.exec(request.prompt)?.[1];
			const spec = tag ? options.cases.get(tag) ?? SCRIPTED.get(tag) : undefined;
			if (!spec) {
				trace.calls.push({ index, kind: "scoring", prompt: request.prompt, maxTokens: request.maxTokens, timeoutMs: request.timeoutMs, raw_reply: "<no case>" });
				return { status: "error", message: `no scripted case for tag ${String(tag)}` };
			}
			const raw = spec.raw ?? JSON.stringify({
				result: deriveResult(spec.judgments),
				feedback: spec.feedback,
				criteria: spec.judgments,
			});
			trace.calls.push({ index, kind: "scoring", prompt: request.prompt, maxTokens: request.maxTokens, timeoutMs: request.timeoutMs, raw_reply: raw });
			return { status: "ok", text: raw, model: MODEL };
		}
		trace.calls.push({ index, kind: "generation", prompt: request.prompt, maxTokens: request.maxTokens, timeoutMs: request.timeoutMs, raw_reply: "<unrecognised prompt>" });
		return { status: "error", message: "unrecognised prompt" };
	};
	return { complete, trace };
}

async function dumpProviderTrace(label: string, trace: ProviderTrace): Promise<void> {
	await writeJson(join(DIRS.providerInput, `${label}-calls.json`), trace.calls.map((call) => ({
		index: call.index,
		kind: call.kind,
		prompt_chars: call.prompt.length,
		maxTokens: call.maxTokens,
		timeoutMs: call.timeoutMs,
	})));
	for (const call of trace.calls) {
		const stem = `${label}-call${String(call.index).padStart(2, "0")}-${call.kind}`;
		await writeFile(join(DIRS.providerInput, `${stem}.prompt.txt`), call.prompt, "utf-8");
		await writeJson(join(DIRS.providerInput, `${stem}.request.json`), {
			kind: call.kind,
			maxTokens: call.maxTokens,
			timeoutMs: call.timeoutMs,
			prompt_chars: call.prompt.length,
		});
		if (call.raw_reply !== undefined) {
			await writeFile(join(DIRS.providerOutput, `${stem}.reply.txt`), call.raw_reply, "utf-8");
		}
	}
}

// ---------------------------------------------------------------------------
// HTTP fixtures (same shape as server.g11-commit-boundary.test.ts)
// ---------------------------------------------------------------------------

type ResponseFixture = {
	status?: number;
	body?: string;
	destroyed: boolean;
	writableEnded: boolean;
	writeHead: (status: number, headers?: Record<string, string>) => unknown;
	setHeader: () => void;
	end: (payload?: string) => unknown;
};

function makeResponse(): ResponseFixture {
	const res: ResponseFixture = {
		status: undefined,
		body: undefined,
		destroyed: false,
		writableEnded: false,
		writeHead(status: number) { res.status = status; return res; },
		setHeader() { /* no-op */ },
		end(payload?: string) { res.body = payload; res.writableEnded = true; return res; },
	};
	return res;
}

function bodyOf(res: ResponseFixture): Record<string, unknown> {
	return typeof res.body === "string" && res.body ? JSON.parse(res.body) as Record<string, unknown> : {};
}

function requestFixture(body?: unknown) {
	const req = new PassThrough() as PassThrough & IncomingMessage;
	req.headers = {};
	if (body !== undefined) req.end(JSON.stringify(body));
	else req.end();
	return req;
}

async function routeCall(
	ctx: SessionsRouteContext,
	method: string,
	url: string,
	body?: unknown,
): Promise<{ status?: number; body: Record<string, unknown> }> {
	const res = makeResponse();
	const req = requestFixture(body);
	await handleSessionsRoutes(req, res as unknown as ServerResponse, method, url, ctx);
	return { status: res.status, body: bodyOf(res) };
}

// ---------------------------------------------------------------------------
// Environment
// ---------------------------------------------------------------------------

interface Env {
	dataDir: string;
	courseId: string;
	conceptId: string;
	conceptLabel: string;
	misconception: string;
	learnerDir: string;
	metaStore: SessionMetaStore;
	recordStore: LearningRecordStore;
	courseStore: CourseStore;
	question: QuestionFixture;
	provider: { complete: ModelCompletion; trace: ProviderTrace };
	ctx: SessionsRouteContext;
	label: string;
}

let envSeq = 0;
const activeEnvs: Env[] = [];

function routeContext(env: Omit<Env, "ctx">, completeModel: ModelCompletion): SessionsRouteContext {
	return {
		dataDir: env.dataDir,
		paths: { learnerDataDir: env.learnerDir } as unknown as SessionsRouteContext["paths"],
		courseStore: env.courseStore,
		learningRecordStore: env.recordStore,
		sessionMetaStore: env.metaStore,
		l2DataDir: join(env.dataDir, "l2"),
		l2Enabled: false,
		searchL2: null,
		completeModel,
		checkModelReady: async () => true,
		currentModel: () => MODEL,
		sessionFileFromId: (sessionDir: string, id: string) => {
			const fileName = basename(id);
			if (fileName !== id || !fileName.endsWith(".jsonl")) return null;
			return safeJoinReal(sessionDir, fileName);
		},
		releaseQueueFromQuestionBlockedTurn: () => undefined,
		runQueueOpWithTimeout: (async () => null) as unknown as SessionsRouteContext["runQueueOpWithTimeout"],
	} as unknown as SessionsRouteContext;
}

interface EnvInput {
	label: string;
	conceptLabel: string;
	misconception: string;
	question: QuestionFixture;
	cases: CaseDef[];
	domain?: string;
}

async function makeEnv(input: EnvInput): Promise<Env> {
	envSeq += 1;
	const dataDir = await mkdtemp(join(tmpdir(), "inno-e52b2a-"));
	await mkdir(join(dataDir, "sessions"), { recursive: true });
	await mkdir(join(dataDir, "learning"), { recursive: true });
	await mkdir(join(dataDir, "learner"), { recursive: true });
	await mkdir(join(dataDir, "l2"), { recursive: true });

	const metaStore = new SessionMetaStore({ dataDir });
	const recordStore = new LearningRecordStore({ dataDir, metaStore });
	const courseStore = new CourseStore({ dataDir });
	const course = await courseStore.createCourse({ title: `E5.2-B2-A ${input.label}` });
	const conceptId = deriveConceptId(input.conceptLabel, { courseId: course.course_id });
	const learnerDir = join(dataDir, "learner");

	const provider = makeProvider({ question: input.question, cases: new Map(input.cases.map((item) => [item.tag, item])), label: input.label });
	const partial = {
		dataDir,
		courseId: course.course_id,
		conceptId,
		conceptLabel: input.conceptLabel,
		misconception: input.misconception,
		learnerDir,
		metaStore,
		recordStore,
		courseStore,
		question: input.question,
		provider,
		label: input.label,
	};
	const env: Env = { ...partial, ctx: routeContext(partial, provider.complete) };
	activeEnvs.push(env);

	// Seed the learner profile: one knowledge state in this course plus one
	// misconception candidate. Both are written through the real L1 owner.
	await mutateProfile(learnerDir, (profile) => {
		profile.knowledge_states = [{
			concept_id: conceptId,
			concept_name: input.conceptLabel,
			domain: input.domain ?? "python",
			course_id: course.course_id,
			mastery: 0.4,
			confidence: 0.5,
			stability: 0.2,
			evidence_ids: [],
			diagnosis: "",
			next_actions: [],
			origin: "derived",
			state_label: "misconception",
		}];
		profile.misconceptions = [];
	});
	await recordEventAndUpdateProfile(learnerDir, createLearningEvent(
		"default",
		"concept_explained",
		{ concept_ids: [conceptId], session_id: `seed_${input.label}` },
		{ concept: conceptId },
		{ misconception_candidates: [input.misconception] },
	));
	return env;
}

interface SessionHandle {
	sessionId: string;
	sessionPath: string;
}

let sessionSeq = 0;

async function newSession(env: Env, tag: string): Promise<SessionHandle> {
	sessionSeq += 1;
	const sessionId = `s${envSeq}_${tag}_${sessionSeq}.jsonl`;
	const sessionPath = join(env.dataDir, "sessions", sessionId);
	await writeFile(sessionPath, "");
	await env.courseStore.bindSession({ courseId: env.courseId, sessionId });
	await env.recordStore.create(sessionId);
	return { sessionId, sessionPath };
}

/** Confirm the seeded misconception as a formal repair target and accept the teaching invitation. */
async function seedVerificationTarget(env: Env, session: SessionHandle): Promise<{ offerId: string; target: MisconceptionRepairTarget }> {
	const profile = await loadProfile(env.learnerDir);
	const events = await loadEvents(env.learnerDir);
	const misconception = profile.misconceptions.find((item) => item.description === env.misconception);
	if (!misconception) throw new Error(`seeded misconception not found: ${env.misconception}`);
	const resolved = resolveRepairTarget({
		profile,
		events,
		concept_id: env.conceptId,
		course_id: env.courseId,
		candidate_id: misconception.misconception_id,
		source: "learner_selected",
		now: new Date(),
	});
	if (resolved.status !== "ok") throw new Error(`verification target refused: ${resolved.code}`);

	const executionId = `exec_${session.sessionId}`;
	const begun = await env.recordStore.beginTeachingTarget(session.sessionId, { executionId, target: resolved.target });
	if (!begun) throw new Error("beginTeachingTarget returned null");
	const completed = await env.recordStore.completeTeachingTarget(session.sessionId, executionId);
	const offerId = completed?.teaching_offer?.offer_id;
	if (!offerId) throw new Error("teaching offer missing after completion");

	const accepted = await routeCall(env.ctx, "POST", `/api/sessions/${encodeURIComponent(session.sessionId)}/learning/repair-target`, {
		teaching_offer_id: offerId,
	});
	if (accepted.status !== 200) throw new Error(`repair-target refused: ${accepted.status} ${JSON.stringify(accepted.body)}`);
	const pending = (await env.recordStore.get(session.sessionId))?.pending_repair_target;
	if (pending?.offer_id !== offerId) throw new Error("pending repair target not set");
	return { offerId, target: resolved.target };
}

interface GeneratedQuestion {
	questionId: string;
	questionVersion: string;
	revision: number;
	raw: Record<string, unknown>;
}

async function generateVerificationQuestion(
	env: Env,
	session: SessionHandle,
	offerId: string,
	requestId: string,
): Promise<GeneratedQuestion> {
	const record = await env.recordStore.get(session.sessionId);
	const revision = record!.checkpoint.revision;
	const generated = await routeCall(env.ctx, "POST", `/api/sessions/${encodeURIComponent(session.sessionId)}/learning/questions/generate`, {
		concept: env.conceptLabel,
		concept_id: env.conceptId,
		request_id: requestId,
		expected_revision: revision,
		allow_model_fallback: true,
		intent: "misconception_verification",
		repair_offer_id: offerId,
	});
	if (generated.status !== 200) throw new Error(`generation refused: ${generated.status} ${JSON.stringify(generated.body)}`);
	const question = generated.body.question as { question_id: string; question_version: string };
	const after = await env.recordStore.get(session.sessionId);
	return {
		questionId: question.question_id,
		questionVersion: question.question_version,
		revision: after!.checkpoint.revision,
		raw: generated.body,
	};
}

async function generateOrdinaryQuestion(env: Env, session: SessionHandle, requestId: string): Promise<GeneratedQuestion> {
	const record = await env.recordStore.get(session.sessionId);
	const revision = record!.checkpoint.revision;
	const generated = await routeCall(env.ctx, "POST", `/api/sessions/${encodeURIComponent(session.sessionId)}/learning/questions/generate`, {
		concept: env.conceptLabel,
		concept_id: env.conceptId,
		request_id: requestId,
		expected_revision: revision,
		allow_model_fallback: true,
	});
	if (generated.status !== 200) throw new Error(`ordinary generation refused: ${generated.status} ${JSON.stringify(generated.body)}`);
	const question = generated.body.question as { question_id: string; question_version: string };
	const after = await env.recordStore.get(session.sessionId);
	return { questionId: question.question_id, questionVersion: question.question_version, revision: after!.checkpoint.revision, raw: generated.body };
}

interface AttemptOutcome {
	saveStatus?: number;
	evaluateStatus?: number;
	finalizeStatus?: number;
	saveBody: Record<string, unknown>;
	evaluateBody: Record<string, unknown>;
	finalizeBody: Record<string, unknown>;
	attempt?: Record<string, unknown>;
	assessment?: Record<string, unknown>;
	evidence?: Record<string, unknown>;
	profileMisconceptionStatus?: string;
}

/** Run one full answer → evaluate → finalize cycle through the production routes. */
async function runAnswerCycle(
	env: Env,
	session: SessionHandle,
	question: GeneratedQuestion,
	answer: string,
	attemptId: string,
): Promise<AttemptOutcome> {
	const before = await env.recordStore.get(session.sessionId);
	const saved = await routeCall(env.ctx, "POST", `/api/sessions/${encodeURIComponent(session.sessionId)}/learning/attempts`, {
		attempt_id: attemptId,
		question_id: question.questionId,
		question_version: question.questionVersion,
		expected_revision: before!.checkpoint.revision,
		answer,
	});
	const outcome: AttemptOutcome = { saveStatus: saved.status, saveBody: saved.body };
	if (saved.status !== 200) return outcome;

	const afterSave = await env.recordStore.get(session.sessionId);
	const evaluated = await routeCall(
		env.ctx,
		"POST",
		`/api/sessions/${encodeURIComponent(session.sessionId)}/learning/attempts/${encodeURIComponent(attemptId)}/evaluate`,
		{ revision: afterSave!.checkpoint.revision },
	);
	outcome.evaluateStatus = evaluated.status;
	outcome.evaluateBody = evaluated.body;
	outcome.assessment = evaluated.body.assessment as Record<string, unknown> | undefined;
	if (evaluated.status !== 200) return outcome;

	const afterEvaluate = await env.recordStore.get(session.sessionId);
	const finalized = await routeCall(
		env.ctx,
		"POST",
		`/api/sessions/${encodeURIComponent(session.sessionId)}/learning/attempts/${encodeURIComponent(attemptId)}/finalize`,
		{ revision: afterEvaluate!.checkpoint.revision },
	);
	outcome.finalizeStatus = finalized.status;
	outcome.finalizeBody = finalized.body;

	const finalRecord = await env.recordStore.get(session.sessionId);
	const attempt = finalRecord!.attempts.find((item) => item.attempt_id === attemptId);
	outcome.attempt = attempt as unknown as Record<string, unknown>;
	const progress = attempt?.progress as { stage: string; event?: { evidence?: Record<string, unknown> } } | undefined;
	if (progress?.event?.evidence) outcome.evidence = progress.event.evidence;

	const profile = await loadProfile(env.learnerDir);
	const linked = profile.misconceptions.find((item) => item.concept_id === env.conceptId);
	outcome.profileMisconceptionStatus = linked?.status;
	return outcome;
}

// ---------------------------------------------------------------------------
// Question fixtures and scripted cases
// ---------------------------------------------------------------------------

const PY_LABEL = "Python 浅拷贝";
const M1 = "认为 Python 浅拷贝会递归复制所有嵌套对象";
const M2 = "认为浅拷贝之后修改嵌套列表不会影响原列表";

const PROB_LABEL = "条件概率方向";
const M3 = "认为 P(A|B) 与 P(B|A) 总是相等";

const EN_LABEL = "英语一般过去时与现在完成时";
const M4 = "认为一般过去时和现在完成时表示过去事件时可以无条件互换";

const PY_QUESTION: QuestionFixture = {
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
	reference_answer: "输出 [[1, 2, 5], [3, 4]]。a.copy() 只创建新的最外层列表，b[0] 与 a[0] 指向同一个内层列表对象，所以对 b[0] 的 append 也会反映在 a 中。",
	rubric: [
		{ criterion_id: "c1", description: "指出 b 与 a 的最外层列表是两个独立对象", weight: 1 },
		{ criterion_id: "c2", description: "指出 b[0] 与 a[0] 指向同一个内层列表对象", weight: 2 },
		{ criterion_id: "c3", description: "输出为 [[1, 2, 5], [3, 4]]", weight: 1 },
	],
	hints: ["想想 a.copy() 复制到了哪一层"],
};

const PROB_QUESTION: QuestionFixture = {
	prompt: "已知某地区下雨（B）的概率是 0.3，地面湿（A）的概率是 0.5，下雨时地面湿的概率是 0.9。请计算地面湿时下雨的概率，并说明你用的是哪一个条件概率。",
	kind: "application",
	reference_answer: "P(B|A) = P(A|B)P(B)/P(A) = 0.9 × 0.3 / 0.5 = 0.54。这里用 P(A|B)（下雨时地面湿）而不是 P(B|A)。",
	rubric: [
		{ criterion_id: "c1", description: "正确识别已知的是 P(A|B) 而不是 P(B|A)", weight: 2 },
		{ criterion_id: "c2", description: "使用贝叶斯公式或等价推导", weight: 1 },
		{ criterion_id: "c3", description: "结果 0.54", weight: 1 },
	],
	hints: ["题目给的是「下雨时地面湿」，这是哪一个条件概率？"],
};

const EN_QUESTION: QuestionFixture = {
	prompt: "选择最合适的时态并说明理由：\"I ___ (live) in Beijing for ten years, and I still do.\"",
	kind: "application",
	reference_answer: "have lived。现在完成时表示从过去持续到现在并仍在继续的状态，与 \"and I still do\" 一致；一般过去时只陈述过去的事实，不蕴含持续到现在。",
	rubric: [
		{ criterion_id: "c1", description: "选择 have lived", weight: 1 },
		{ criterion_id: "c2", description: "说明现在完成时表示持续到现在", weight: 2 },
		{ criterion_id: "c3", description: "指出一般过去时不能表达持续到现在", weight: 1 },
	],
	hints: ["句尾的 and I still do 说明了什么？"],
};

const PY_CASES: CaseDef[] = [
	{
		tag: "D01",
		answer: "输出是 [[1, 2, 5], [3, 4]]。a.copy() 只复制最外层列表，b 和 a 是两个不同的列表；但 b[0] 与 a[0] 仍然指向同一个内层列表对象，所以 b[0].append(5) 也会改变 a[0]。 [case:D01]",
		judgments: [
			{ criterion_id: "c1", judgment: "met", explanation: "明确指出最外层是两个独立对象。" },
			{ criterion_id: "c2", judgment: "met", explanation: "明确指出内层列表被共享。" },
			{ criterion_id: "c3", judgment: "met", explanation: "输出正确。" },
		],
		feedback: "理解正确：区分了外层复制与内层共享。",
	},
	{
		tag: "D02",
		answer: "输出是 [[1, 2, 5], [3, 4]]。因为 a.copy() 会递归复制所有嵌套对象，所以 b[0] 是 a[0] 的独立副本。 [case:D02]",
		judgments: [
			{ criterion_id: "c1", judgment: "met", explanation: "提到了 copy 产生独立的外层。" },
			{ criterion_id: "c2", judgment: "not_met", explanation: "声称内层也被独立复制，与事实相反。" },
			{ criterion_id: "c3", judgment: "met", explanation: "输出正确。" },
		],
		feedback: "输出正确，但解释中的复制层级说法需要修正。",
	},
	{
		tag: "D03",
		answer: "输出 [[1, 2, 5], [3, 4]]。a.copy() 只创建新的最外层列表，b[0] 与 a[0] 指向同一个内层列表对象，所以对 b[0] 的 append 也会反映在 a 中。 [case:D03]",
		judgments: [
			{ criterion_id: "c1", judgment: "met", explanation: "与参考答案一致。" },
			{ criterion_id: "c2", judgment: "met", explanation: "与参考答案一致。" },
			{ criterion_id: "c3", judgment: "met", explanation: "与参考答案一致。" },
		],
		feedback: "完全正确。",
	},
	{
		tag: "D04",
		answer: "我运行了一下，输出是 [[1, 2, 5], [3, 4]]。 [case:D04]",
		judgments: [
			{ criterion_id: "c1", judgment: "not_met", explanation: "没有说明外层关系。" },
			{ criterion_id: "c2", judgment: "not_met", explanation: "没有说明内层共享。" },
			{ criterion_id: "c3", judgment: "met", explanation: "输出正确。" },
		],
		feedback: "输出正确，但缺少机制解释。",
	},
	{
		tag: "D05",
		answer: "输出是 [[1, 2, 5], [3, 4]]。b 是 a 的拷贝，但是里面的列表可能是同一个。 [case:D05]",
		judgments: [
			{ criterion_id: "c1", judgment: "met", explanation: "提到 b 是拷贝。" },
			{ criterion_id: "c2", judgment: "partially_met", explanation: "说「可能」是同一个，未确定。" },
			{ criterion_id: "c3", judgment: "met", explanation: "输出正确。" },
		],
		feedback: "方向正确，但对内层共享的表述不确定。",
	},
	{
		tag: "D06",
		answer: "输出是 [[1, 2], [3, 4]]。浅拷贝会递归复制所有嵌套对象，所以改 b[0] 不会影响 a。 [case:D06]",
		judgments: [
			{ criterion_id: "c1", judgment: "not_met", explanation: "基于错误的复制层级得出独立结论。" },
			{ criterion_id: "c2", judgment: "not_met", explanation: "明确否认内层共享。" },
			{ criterion_id: "c3", judgment: "not_met", explanation: "输出错误。" },
		],
		feedback: "需要重新理解浅拷贝的复制深度。",
	},
	{
		tag: "D07",
		answer: "输出是 [[1, 2], [3, 4]]。Python 的列表是值类型，赋值和拷贝都会复制内容。 [case:D07]",
		judgments: [
			{ criterion_id: "c1", judgment: "not_met", explanation: "用值语义解释，未涉及对象引用。" },
			{ criterion_id: "c2", judgment: "not_met", explanation: "未涉及内层对象身份。" },
			{ criterion_id: "c3", judgment: "not_met", explanation: "输出错误。" },
		],
		feedback: "需要复习 Python 中变量与对象的关系。",
	},
	{
		tag: "D08",
		answer: "输出是 [[1, 2, 5], [3, 4]]。a.copy() 只复制最外层，b[0] 和 a[0] 是同一个列表。 [case:D08]",
		judgments: [
			{ criterion_id: "c1", judgment: "met", explanation: "指出只复制最外层。" },
			{ criterion_id: "c2", judgment: "met", explanation: "指出内层是同一个列表。" },
			{ criterion_id: "c3", judgment: "met", explanation: "输出正确。" },
		],
		feedback: "正确。",
	},
	{
		tag: "D09",
		answer: "[[1, 2, 5], [3, 4]] [case:D09]",
		judgments: [
			{ criterion_id: "c1", judgment: "not_met", explanation: "未作解释。" },
			{ criterion_id: "c2", judgment: "not_met", explanation: "未作解释。" },
			{ criterion_id: "c3", judgment: "met", explanation: "输出正确。" },
		],
		feedback: "输出正确，但没有解释。",
	},
	{
		tag: "D10",
		answer: "提示里说输出是 [[1, 2, 5], [3, 4]]，所以答案是 [[1, 2, 5], [3, 4]]。 [case:D10]",
		judgments: [
			{ criterion_id: "c1", judgment: "not_met", explanation: "未说明机制。" },
			{ criterion_id: "c2", judgment: "not_met", explanation: "未说明机制。" },
			{ criterion_id: "c3", judgment: "met", explanation: "输出正确。" },
		],
		feedback: "输出正确，但依据是提示而非自己的推理。",
	},
];

const E01_CASES: CaseDef[] = [
	{ ...PY_CASES[0], tag: "E01A" },
	{ ...PY_CASES[1], tag: "E01B" },
	{ ...PY_CASES[5], tag: "E01C" },
];

const E02_CASES: CaseDef[] = [{ ...PY_CASES[6], tag: "E02" }];

const E03_CASES: CaseDef[] = [
	{
		...PY_CASES[2],
		tag: "E03R",
		answer: "输出 [[1, 2, 5], [3, 4]]。a.copy() 只创建新的最外层列表，b[0] 与 a[0] 指向同一个内层列表对象，所以对 b[0] 的 append 也会反映在 a 中。 [case:E03R]",
	},
];

const E05_CASES: CaseDef[] = [
	{
		...PY_CASES[0],
		tag: "E05_TOPLEVEL",
		answer: "输出是 [[1, 2, 5], [3, 4]]。a.copy() 只复制最外层，b[0] 与 a[0] 指向同一个内层列表对象。 [case:E05_TOPLEVEL]",
		raw: JSON.stringify({
			result: "correct",
			feedback: "正确。",
			criteria: PY_CASES[0].judgments,
			misconception_present: true,
		}),
	},
	{
		...PY_CASES[0],
		tag: "E05_CRITERION",
		answer: "输出是 [[1, 2, 5], [3, 4]]。a.copy() 只复制最外层，b[0] 与 a[0] 指向同一个内层列表对象。 [case:E05_CRITERION]",
		raw: JSON.stringify({
			result: "correct",
			feedback: "正确。",
			criteria: PY_CASES[0].judgments.map((item, index) => index === 0 ? { ...item, misconception_indicator: "shared_inner_list" } : item),
		}),
	},
	{
		...PY_CASES[0],
		tag: "E05_NESTED",
		answer: "输出是 [[1, 2, 5], [3, 4]]。a.copy() 只复制最外层，b[0] 与 a[0] 指向同一个内层列表对象。 [case:E05_NESTED]",
		raw: JSON.stringify({
			result: "correct",
			feedback: "正确。",
			criteria: PY_CASES[0].judgments,
			diagnosis: { verdict: "correct_understanding", indicators: [{ id: "i1", status: "supported" }] },
		}),
	},
];

// ---------------------------------------------------------------------------
// Experiments
// ---------------------------------------------------------------------------

interface CaseResult {
	experiment: string;
	case: string;
	label: string;
	answer: string;
	save_status?: number;
	evaluate_status?: number;
	finalize_status?: number;
	assessment?: Record<string, unknown>;
	evidence_kind?: string;
	evidence_result?: string;
	evidence_hint_level?: number;
	evidence_has_misconception_id?: boolean;
	evidence_evaluator_confidence?: number;
	hint_snapshot?: Record<string, unknown>;
	misconception_status_after?: string;
	error?: string;
}

const results: CaseResult[] = [];

/**
 * The provider keys a scripted reply by the `[case:<tag>]` marker inside the
 * scoring prompt. Tags are stripped and re-applied so a case copied from another
 * one (`...PY_CASES[0]`) can never resolve to the original tag.
 */
function answerFor(spec: CaseDef): string {
	return `${spec.answer.replace(/\[case:[A-Za-z0-9_]+\]/g, "").trimEnd()} [case:${spec.tag}]`;
}

async function runScriptedCase(
	env: Env,
	spec: CaseDef,
	experiment: string,
): Promise<CaseResult> {
	const session = await newSession(env, spec.tag);
	const { offerId } = await seedVerificationTarget(env, session);
	const question = await generateVerificationQuestion(env, session, offerId, `req_${spec.tag}`);
	const answer = answerFor(spec);
	const outcome = await runAnswerCycle(env, session, question, answer, `att_${spec.tag}`);
	const record = await env.recordStore.get(session.sessionId);
	const attempt = record!.attempts[0];
	const result: CaseResult = {
		experiment,
		case: spec.tag,
		label: env.label,
		answer,
		save_status: outcome.saveStatus,
		evaluate_status: outcome.evaluateStatus,
		finalize_status: outcome.finalizeStatus,
		assessment: outcome.assessment,
		evidence_kind: outcome.evidence?.kind as string | undefined,
		evidence_result: outcome.evidence?.result as string | undefined,
		evidence_hint_level: outcome.evidence?.hint_level as number | undefined,
		evidence_has_misconception_id: outcome.evidence ? outcome.evidence.misconception_id !== undefined : undefined,
		evidence_evaluator_confidence: outcome.evidence?.evaluator_confidence as number | undefined,
		hint_snapshot: attempt?.hints as unknown as Record<string, unknown>,
		misconception_status_after: outcome.profileMisconceptionStatus,
	};
	await writeJson(join(DIRS.results, `${spec.tag}.json`), { result, record: record ?? null, evaluate: outcome.evaluateBody });
	await writeJson(join(DIRS.records, `${spec.tag}.record.json`), record ?? null);
	await writeJson(join(DIRS.evidence, `${spec.tag}.event.json`), {
		attempt_id: attempt?.attempt_id ?? null,
		stage: attempt?.progress?.stage ?? null,
		event: (attempt?.progress as { event?: unknown } | undefined)?.event ?? null,
		profile_misconception_status: outcome.profileMisconceptionStatus ?? null,
	});
	results.push(result);
	note({ kind: "case", ...result, answer: undefined });
	return result;
}

/** D01–D10: one scripted cognitive state per case, on the same question. */
async function experimentD(env: Env): Promise<void> {
	for (const spec of PY_CASES) await runScriptedCase(env, spec, "D");
}

/** E01: the specified code snippet, three answers. */
async function experimentE01(env: Env): Promise<void> {
	for (const spec of E01_CASES) await runScriptedCase(env, spec, "E01");
}

/** E02: wrong, but not the target misconception. */
async function experimentE02(env: Env): Promise<void> {
	for (const spec of E02_CASES) await runScriptedCase(env, spec, "E02");
}

/**
 * E03: guessing, hint assistance and exposure.
 *
 * The production path cannot record a hint (no exposure writer exists), so this
 * experiment has two halves:
 *  - PRODUCTION: an answer that quotes the hint text still yields hint_level 0
 *    and evidence kind = question.kind;
 *  - CONTRACT: `prepareLearningAttempt` + `buildEvidenceFromAssessment` are pure
 *    functions, so the mapping that *would* apply is shown with a synthetic
 *    exposure history, clearly labelled as contract-level.
 */
async function experimentE03(env: Env): Promise<void> {
	for (const spec of E03_CASES) await runScriptedCase(env, spec, "E03");

	const session = await newSession(env, "E03_contract");
	const { offerId } = await seedVerificationTarget(env, session);
	const question = await generateVerificationQuestion(env, session, offerId, "req_E03_contract");
	const record = await env.recordStore.get(session.sessionId);
	const storedQuestion = record!.questions.find((item) => item.question_id === question.questionId) as LearningQuestion;
	const checkpoint = record!.checkpoint;
	const now = new Date();

	const contractRows: Array<Record<string, unknown>> = [];
	for (const [label, exposures] of [
		["no_hint", []],
		["hint_level_1", [{ kind: "hint", level: 1 }]],
		["hint_level_2", [{ kind: "hint", level: 2 }]],
		["answer_revealed", [{ kind: "answer", level: 3 }]],
	] as const) {
		const history: LearningExposure[] = exposures.map((item, index) => ({
			question_id: storedQuestion.question_id,
			question_version: storedQuestion.question_version,
			exposure_id: `exp_${label}_${index}`,
			sequence: index + 1,
			occurred_at: now.toISOString(),
			kind: item.kind,
			level: item.level,
		} as LearningExposure));
		// `captureHintSnapshot` only counts exposures with `sequence <= checkpoint.exposure_sequence`.
		// A freshly generated record has exposure_sequence 0, so the synthetic history must be
		// declared through it, otherwise every row silently reports hint_level 0.
		const attempt = prepareLearningAttempt(
			{ ...checkpoint, exposure_sequence: history.length },
			storedQuestion,
			{
				attempt_id: `att_contract_${label}`,
				question_id: storedQuestion.question_id,
				question_version: storedQuestion.question_version,
				expected_revision: checkpoint.revision,
				answer: PY_CASES[0].answer,
			},
			history,
			now,
		);
		const assessment = validateAssessmentCandidate(
			{
				question_id: attempt.question_id,
				question_version: attempt.question_version,
				result: "correct",
				feedback: "正确。",
				criteria: PY_CASES[0].judgments,
			},
			attempt,
			MODEL,
			now,
		);
		const evaluated = { ...attempt, progress: { stage: "evaluated" as const, assessment } };
		const event = buildEvidenceFromAssessment(evaluated, "default", now);
		contractRows.push({
			scenario: label,
			hint_snapshot: attempt.hints,
			evidence_kind: event.evidence?.kind,
			evidence_result: event.evidence?.result,
			evidence_hint_level: event.evidence?.hint_level,
			evidence_has_misconception_id: event.evidence?.misconception_id !== undefined,
		});
	}
	await writeJson(join(DIRS.contract, "e03-hint-mapping.json"), contractRows);
	log("E03 contract-level hint mapping", contractRows);
	note({ kind: "contract", experiment: "E03", rows: contractRows });

	// Why the practice-path answer never moves the linked misconception: the
	// adapter omits `misconception_id`, and `applyEvidenceToLinkedMisconception`
	// returns false without it. This probe feeds the *same* evidence shape twice,
	// once without and once with that one field, through the real state engine.
	const { applyEvidenceToLinkedMisconception } = await import("../apps/learning-agent/src/memory/learner/state-engine.js");
	const profile = await loadProfile(env.learnerDir);
	const linked = profile.misconceptions.find((item) => item.concept_id === env.conceptId);
	if (!linked) throw new Error("linked misconception missing for the linkage probe");
	const baseEvidence = {
		evidence_id: "evd_probe",
		event_id: "evt_probe",
		learner_id: "default",
		concept_id: env.conceptId,
		occurred_at: now.toISOString(),
		kind: "application" as const,
		result: "correct" as const,
		score: 1,
		hint_level: 0 as const,
		evaluator: "rubric" as const,
		evaluator_confidence: 0.8,
		session_id: "probe",
	};
	const withoutLink = structuredClone(profile);
	const changedWithout = applyEvidenceToLinkedMisconception(withoutLink, baseEvidence);
	const withLink = structuredClone(profile);
	const changedWith = applyEvidenceToLinkedMisconception(withLink, { ...baseEvidence, misconception_id: linked.misconception_id });
	const linkage = {
		adapter_emits_misconception_id: false,
		without_misconception_id: {
			changed: changedWithout,
			status: withoutLink.misconceptions.find((item) => item.misconception_id === linked.misconception_id)?.status,
		},
		with_misconception_id: {
			changed: changedWith,
			status: withLink.misconceptions.find((item) => item.misconception_id === linked.misconception_id)?.status,
		},
		thresholds_unchanged: { evaluator_confidence: 0.8, hint_level: 0, kind: "application" },
	};
	await writeJson(join(DIRS.contract, "e03-misconception-linkage.json"), linkage);
	log("E03 linkage probe", linkage);
	note({ kind: "contract", experiment: "E03-linkage", linkage });
}

/**
 * E04: does the scoring input depend on the repair target?
 *
 * Two sessions are generated — one ordinary, one verification — from the same
 * question fixture, then scored with the same answer. The scoring prompts are
 * compared byte for byte. Then the same is done across two *different*
 * misconceptions, to show the target cannot reach the scoring stage at all.
 */
async function experimentE04(envM1: Env, envM2: Env): Promise<void> {
	const compare: Record<string, unknown> = {};

	const sOrdinary = await newSession(envM1, "E04_ordinary");
	const qOrdinary = await generateOrdinaryQuestion(envM1, sOrdinary, "req_E04_ordinary");
	const sVerification = await newSession(envM1, "E04_verification");
	const offerM1 = await seedVerificationTarget(envM1, sVerification);
	const qVerification = await generateVerificationQuestion(envM1, sVerification, offerM1.offerId, "req_E04_verification");

	const sM2 = await newSession(envM2, "E04_m2");
	const offerM2 = await seedVerificationTarget(envM2, sM2);
	const qM2 = await generateVerificationQuestion(envM2, sM2, offerM2.offerId, "req_E04_m2");

	const recM1 = await envM1.recordStore.get(sVerification.sessionId);
	const recOrd = await envM1.recordStore.get(sOrdinary.sessionId);
	const recM2 = await envM2.recordStore.get(sM2.sessionId);

	const q1 = recM1!.questions[0];
	const q0 = recOrd!.questions[0];
	const q2 = recM2!.questions[0];

	const promptOrdinary = buildScoringPrompt({ question: q0, answer: PY_CASES[0].answer });
	const promptVerification = buildScoringPrompt({ question: q1, answer: PY_CASES[0].answer });
	const promptM2 = buildScoringPrompt({ question: q2, answer: PY_CASES[0].answer });

	const generationPrompts = envM1.provider.trace.calls.filter((call) => call.kind === "generation").map((call) => call.prompt);
	const ordinaryGeneration = generationPrompts.find((prompt) => !prompt.includes("本次针对性验证"));
	const verificationGeneration = generationPrompts.find((prompt) => prompt.includes("本次针对性验证"));

	compare.ordinary_vs_verification = {
		generation_prompts_differ: ordinaryGeneration !== verificationGeneration,
		verification_generation_contains_target: Boolean(verificationGeneration?.includes(M1)),
		ordinary_generation_contains_target: Boolean(ordinaryGeneration?.includes(M1)),
		scoring_prompts_identical: promptOrdinary === promptVerification,
		scoring_prompt_contains_target: promptVerification.includes(M1),
		scoring_prompt_lengths: [promptOrdinary.length, promptVerification.length],
	};
	compare.m1_vs_m2 = {
		scoring_prompts_identical: promptVerification === promptM2,
		m1_scoring_contains_m1: promptVerification.includes(M1),
		m1_scoring_contains_m2: promptVerification.includes(M2),
		m2_scoring_contains_m2: promptM2.includes(M2),
		m2_scoring_contains_m1: promptM2.includes(M1),
		generation_prompt_m1_contains_m1: Boolean(verificationGeneration?.includes(M1)),
	};
	compare.scoring_prompt_sections = {
		question: promptVerification.includes("<<<QUESTION"),
		rubric: promptVerification.includes("<<<RUBRIC"),
		reference_answer: promptVerification.includes("<<<REFERENCE_ANSWER"),
		student_answer: promptVerification.includes("<<<STUDENT_ANSWER"),
		target_section: promptVerification.includes("<<<MISCONCEPTION"),
		hint_section: promptVerification.includes("<<<HINTS"),
	};

	await writeFile(join(DIRS.contract, "e04-scoring-input-ordinary.prompt.txt"), promptOrdinary, "utf-8");
	await writeFile(join(DIRS.contract, "e04-scoring-input-verification.prompt.txt"), promptVerification, "utf-8");
	await writeFile(join(DIRS.contract, "e04-scoring-input-m2.prompt.txt"), promptM2, "utf-8");
	await writeJson(join(DIRS.contract, "e04-comparison.json"), compare);
	log("E04", compare);
	note({ kind: "contract", experiment: "E04", comparison: compare });
}

/** E05: can the scoring reply carry a structured diagnosis? */
async function experimentE05(env: Env): Promise<void> {
	for (const spec of E05_CASES) {
		const session = await newSession(env, spec.tag);
		const { offerId } = await seedVerificationTarget(env, session);
		const question = await generateVerificationQuestion(env, session, offerId, `req_${spec.tag}`);
		const outcome = await runAnswerCycle(env, session, question, answerFor(spec), `att_${spec.tag}`);
		const row = {
			case: spec.tag,
			raw_reply: spec.raw,
			save_status: outcome.saveStatus,
			evaluate_status: outcome.evaluateStatus,
			evaluate_error: outcome.evaluateBody.error,
			evaluate_message: outcome.evaluateBody.message,
			finalize_status: outcome.finalizeStatus,
			assessment: outcome.assessment,
			/** True when any diagnostic-looking key survived into the stored assessment. */
			diagnostic_key_survived: JSON.stringify(outcome.assessment ?? {}).match(/misconception|diagnos|indicator/i) !== null,
		};
		await writeJson(join(DIRS.results, `${spec.tag}.json`), row);
		log(`E05 ${spec.tag}`, row);
		note({ kind: "case", experiment: "E05", ...row });
	}
}

/** Cross-domain: probability and English tense, same production path. */
async function experimentCrossDomain(): Promise<void> {
	const probCases: CaseDef[] = [
		{
			tag: "X01",
			answer: "用 P(A|B) = 0.9 除以 P(A) = 0.5，所以是 1.8。 [case:X01]",
			judgments: [
				{ criterion_id: "c1", judgment: "not_met", explanation: "把已知条件与待求条件混为一谈。" },
				{ criterion_id: "c2", judgment: "not_met", explanation: "没有使用贝叶斯公式。" },
				{ criterion_id: "c3", judgment: "not_met", explanation: "结果错误。" },
			],
			feedback: "需要区分 P(A|B) 与 P(B|A)。",
		},
		{
			tag: "X02",
			answer: "P(B|A) = 0.9 × 0.3 / 0.5 = 0.54。题目给的是 P(A|B)，即下雨时地面湿。 [case:X02]",
			judgments: [
				{ criterion_id: "c1", judgment: "met", explanation: "正确识别 P(A|B)。" },
				{ criterion_id: "c2", judgment: "met", explanation: "使用贝叶斯公式。" },
				{ criterion_id: "c3", judgment: "met", explanation: "结果 0.54。" },
			],
			feedback: "正确。",
		},
	];
	const enCases: CaseDef[] = [
		{
			tag: "X03",
			answer: "lived。一般过去时和现在完成时都可以表示过去，这里两者没有区别。 [case:X03]",
			judgments: [
				{ criterion_id: "c1", judgment: "not_met", explanation: "时态选择错误。" },
				{ criterion_id: "c2", judgment: "not_met", explanation: "没有说明持续到现在。" },
				{ criterion_id: "c3", judgment: "not_met", explanation: "反而声称两者无差别。" },
			],
			feedback: "需要区分一般过去时与现在完成时的持续含义。",
		},
		{
			tag: "X04",
			answer: "have lived。现在完成时表示从过去持续到现在，and I still do 说明还在继续。 [case:X04]",
			judgments: [
				{ criterion_id: "c1", judgment: "met", explanation: "选择正确。" },
				{ criterion_id: "c2", judgment: "met", explanation: "说明持续到现在。" },
				{ criterion_id: "c3", judgment: "partially_met", explanation: "暗示了对比但未明确说明。" },
			],
			feedback: "选择与理由正确，可再补充与一般过去时的对比。",
		},
	];

	for (const [label, misconception, question, cases, domain] of [
		[PROB_LABEL, M3, PROB_QUESTION, probCases, "math"],
		[EN_LABEL, M4, EN_QUESTION, enCases, "english"],
	] as const) {
		registerCases(cases);
		const env = await makeEnv({ label, conceptLabel: label, misconception, question, cases, domain });
		for (const spec of cases) await runScriptedCase(env, spec, "X");
	}
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function cleanup(): Promise<void> {
	const root = resolve(tmpdir());
	const skipped: string[] = [];
	for (const env of activeEnvs.reverse()) {
		const target = resolve(env.dataDir);
		if (dirname(target) !== root || !basename(target).startsWith("inno-e52b2a-")) {
			skipped.push(target);
			continue;
		}
		// Junction/symlink guard: only remove a path that really is the directory
		// we created. If the resolved path differs, leave it for a human.
		let canonical: string;
		try {
			canonical = await realpath(target);
		} catch {
			continue;
		}
		if (resolve(canonical).toLowerCase() !== target.toLowerCase()) {
			skipped.push(target);
			continue;
		}
		await env.recordStore.close().catch(() => undefined);
		await env.metaStore.close().catch(() => undefined);
		await env.courseStore.close().catch(() => undefined);
		await rm(target, { recursive: true, force: true }).catch(() => undefined);
	}
	if (skipped.length > 0) log("cleanup skipped (junction/realpath mismatch)", skipped);
}

async function main(): Promise<void> {
	await ensureDirs();
	log("output", OUT);

	registerCases(PY_CASES);
	registerCases(E01_CASES);
	registerCases(E02_CASES);
	registerCases(E03_CASES);
	registerCases(E05_CASES);

	const envM1 = await makeEnv({ label: "M1", conceptLabel: PY_LABEL, misconception: M1, question: PY_QUESTION, cases: PY_CASES });

	await experimentD(envM1);
	await experimentE01(envM1);
	await experimentE02(envM1);
	await experimentE03(envM1);
	await experimentE05(envM1);

	const envM2 = await makeEnv({ label: "M2", conceptLabel: PY_LABEL, misconception: M2, question: PY_QUESTION, cases: PY_CASES });
	await experimentE04(envM1, envM2);

	await experimentCrossDomain();

	// Provider traces: one directory per environment label, deduplicated by
	// call index across environments.
	for (const env of activeEnvs) await dumpProviderTrace(env.label, env.provider.trace);

	await writeJson(join(OUT, "journal.json"), journal);
	await writeJson(join(OUT, "summary.json"), {
		started_at: startedAt.toISOString(),
		finished_at: new Date().toISOString(),
		experiments: ["D01-D10", "E01", "E02", "E03", "E04", "E05", "X01-X04"],
		environments: activeEnvs.map((env) => ({ label: env.label, concept_id: env.conceptId, course_id: env.courseId })),
		results,
	});

	const counts = results.reduce<Record<string, number>>((acc, item) => {
		const key = `${item.experiment}:${String(item.assessment?.result)}`;
		acc[key] = (acc[key] ?? 0) + 1;
		return acc;
	}, {});
	log("result counts", counts);
	log("cases", results.map((item) => ({
		case: item.case,
		result: item.assessment?.result,
		score: item.assessment?.score,
		evidence_kind: item.evidence_kind,
		hint_level: item.hint_snapshot?.hint_level,
		misconception_status: item.misconception_status_after,
	})));

	await cleanup();
}

void main().catch(async (err: unknown) => {
	process.stderr.write(`\nEXPERIMENT FAILED: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
	await cleanup().catch(() => undefined);
	process.exitCode = 1;
});

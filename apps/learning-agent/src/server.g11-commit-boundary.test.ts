import { EventEmitter } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DIAGNOSTIC_PLAN_PROPOSAL } from "./learning/diagnostic-fixture.js";

import { CourseStore } from "./courses/course-store.js";
import { deriveConceptId, type QuestionGenerationRequest } from "./learning/question-request.js";
import { generateAndCommitQuestion, type QuestionServiceDeps } from "./learning/question-service.js";
import { LearningRecordStore } from "./learning/record-store.js";
import { resolveRepairTarget } from "./learning/repair-target.js";
import {
	loadEvents,
	loadProfile,
	mutateProfile,
	recordEventAndUpdateProfile,
} from "./memory/learner/profile-store.js";
import {
	createLearningEvent,
	type LearningModelIdentity,
	type MisconceptionRepairTarget,
} from "./memory/learner/types.js";
import { safeJoinReal } from "./server/file-helpers.js";
import { handleSessionsRoutes, type SessionsRouteContext } from "./server/routes/sessions.js";
import { sessionArchiveMetadataPath, withArchiveMetadataLock } from "./server/session-archive-store.js";
import { SessionMetaStore } from "./shared/session-meta-store.js";
import type { ModelCompletion } from "./shared/model-completion.js";

/**
 * E5.2-B1-G11 — the final persistence window (R04/S07), driven through the
 * production commit and the production archive entry.
 *
 * `server.g11-archive-commit.test.ts` already proves the archive-during-model
 * window over real HTTP. What it cannot reach is the last window: the moment
 * between the commit's write-eligibility read and the record append. These
 * cases put a barrier exactly there and let a *real* archive compete with a
 * *real* commit:
 *
 * - the only test-controlled thing is the production archive queue
 *   (`withArchiveMetadataLock`), taken first exactly as a concurrent archive
 *   would take it — there is no test hook on the production interface, no mock
 *   queue and no sleep;
 * - the commit and the archive are the real ones (`commitQuestion` inside the
 *   archive lock; the archive route body), on real stores in a real temp data
 *   directory;
 * - order is judged by what was persisted, never by the order of HTTP replies.
 *
 * P01 commit-first, P02 archive-first (verification target), P03 exception
 * releases the lock, P04 archive-first with an ordinary knowledge question.
 */

vi.mock("./agent/pi-runner.js", () => ({
	applyWorkspaceCwd: vi.fn(),
	branchSessionBeforeUserMessage: vi.fn(),
	createNewSession: vi.fn(),
	createNewSessionInQueueSlot: vi.fn(),
	deleteSessionFileInQueue: vi.fn(),
	getCurrentSessionId: vi.fn(),
	getSession: vi.fn(),
	SessionEditError: class extends Error {},
	switchSessionFile: vi.fn(),
}));

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const LABEL = "Python 闭包";
const MISCONCEPTION = "认为闭包保存的是外层变量的值副本";
const QUESTION = {
	prompt: "请用自己的话解释 Python 闭包为什么会持有外层变量。",
	kind: "free_recall",
	reference_answer: "闭包捕获的是变量绑定而不是值的副本。",
	rubric: [{ criterion_id: "c1", description: "指出捕获的是变量本身", weight: 2 }],
	hints: ["先想想变量存在哪里"],
};
const MODEL: LearningModelIdentity = {
	provider_id: "fixture",
	model_id: "dummy",
	model_version: null,
	version_source: "unavailable",
};

function deferred<T = void>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((yes) => { resolve = yes; });
	return { promise, resolve };
}

const flush = () => new Promise<void>((yes) => setImmediate(yes));

function log(label: string, value: unknown): void {
	process.stdout.write(`\n[${label}] ${JSON.stringify(value)}\n`);
}

function responseFixture() {
	return Object.assign(new EventEmitter(), {
		destroyed: false,
		writableFinished: false,
		writableEnded: false,
		writeHead: vi.fn(),
		setHeader: vi.fn(),
		end: vi.fn(),
	});
}

type ResponseFixture = ReturnType<typeof responseFixture>;

function bodyOf(res: ResponseFixture): Record<string, unknown> {
	const payload = res.end.mock.calls.at(-1)?.[0];
	return typeof payload === "string" ? JSON.parse(payload) as Record<string, unknown> : {};
}

function statusOf(res: ResponseFixture): number | undefined {
	return res.writeHead.mock.calls[0]?.[0] as number | undefined;
}

function requestFixture(body?: unknown) {
	const req = new PassThrough() as PassThrough & IncomingMessage;
	req.headers = {};
	if (body !== undefined) req.end(JSON.stringify(body));
	else req.end();
	return req;
}

function routeCall(
	ctx: SessionsRouteContext,
	method: string,
	url: string,
	body?: unknown,
): { res: ResponseFixture; handled: Promise<boolean> } {
	const res = responseFixture();
	const req = requestFixture(body);
	const handled = handleSessionsRoutes(req, res as unknown as ServerResponse, method, url, ctx);
	return { res, handled };
}

interface Env {
	dataDir: string;
	sessionId: string;
	sessionPath: string;
	recordPath: string;
	courseId: string;
	conceptId: string;
	learnerDir: string;
	metaStore: SessionMetaStore;
	recordStore: LearningRecordStore;
	courseStore: CourseStore;
}

let seq = 0;
const active: Env[] = [];

async function makeEnv(): Promise<Env> {
	seq += 1;
	const dataDir = await mkdtemp(join(tmpdir(), "inno-g11-boundary-"));
	await mkdir(join(dataDir, "sessions"), { recursive: true });
	await mkdir(join(dataDir, "learning"), { recursive: true });
	await mkdir(join(dataDir, "learner"), { recursive: true });
	await mkdir(join(dataDir, "l2"), { recursive: true });
	const sessionId = `s${seq}.jsonl`;
	const sessionPath = join(dataDir, "sessions", sessionId);
	await writeFile(sessionPath, "");
	const metaStore = new SessionMetaStore({ dataDir });
	const recordStore = new LearningRecordStore({ dataDir, metaStore });
	const courseStore = new CourseStore({ dataDir });
	const course = await courseStore.createCourse({ title: "G11 提交边界课程" });
	await courseStore.bindSession({ courseId: course.course_id, sessionId });
	await recordStore.create(sessionId);
	const env: Env = {
		dataDir,
		sessionId,
		sessionPath,
		recordPath: join(dataDir, "learning", `${sessionId}.json`),
		courseId: course.course_id,
		conceptId: deriveConceptId(LABEL, { courseId: course.course_id }),
		learnerDir: join(dataDir, "learner"),
		metaStore,
		recordStore,
		courseStore,
	};
	active.push(env);
	return env;
}

function routeContext(env: Env, completeModel: ModelCompletion): SessionsRouteContext {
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
		// The route's real resolver: basename must equal the id, and the joined
		// path must stay inside the session directory.
		sessionFileFromId: (sessionDir: string, id: string) => {
			const fileName = basename(id);
			if (fileName !== id || !fileName.endsWith(".jsonl")) return null;
			return safeJoinReal(sessionDir, fileName);
		},
		releaseQueueFromQuestionBlockedTurn: vi.fn(),
		runQueueOpWithTimeout: (async () => null) as unknown as SessionsRouteContext["runQueueOpWithTimeout"],
	} as unknown as SessionsRouteContext;
}

/**
 * The fixture reply for one prompt.
 *
 * E5.2-B2-B1: a formal verification generation must return a plan proposal and
 * an ordinary generation must not, so the reply depends on the prompt the
 * server actually sent — never on what the test hoped it would send.
 */
function replyFor(prompt: string): string {
	return JSON.stringify(prompt.includes("本次针对性验证")
		? { ...QUESTION, diagnostic_plan_proposal: DIAGNOSTIC_PLAN_PROPOSAL }
		: QUESTION);
}

function immediateModel(): ModelCompletion {
	return async (request) => ({ status: "ok", text: replyFor(request.prompt), model: MODEL });
}

/** Signals the moment the model call is reached, then resolves normally. */
function signaledModel(): { complete: ModelCompletion; called: Promise<void> } {
	const called = deferred<void>();
	const complete: ModelCompletion = async (request) => {
		called.resolve();
		return { status: "ok", text: replyFor(request.prompt), model: MODEL };
	};
	return { complete, called: called.promise };
}

/** Holds the completion until released; signals when it is reached. */
function heldModel(): {
	complete: ModelCompletion;
	entered: Promise<void>;
	release: () => void;
	prompts: string[];
} {
	const entered = deferred<void>();
	const gate = deferred<void>();
	const prompts: string[] = [];
	const complete: ModelCompletion = async (request) => {
		prompts.push(request.prompt);
		entered.resolve();
		await gate.promise;
		return { status: "ok", text: replyFor(request.prompt), model: MODEL };
	};
	return { complete, entered: entered.promise, release: () => gate.resolve(), prompts };
}

function generateBody(requestId: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
	return {
		concept: LABEL,
		request_id: requestId,
		expected_revision: 1,
		allow_model_fallback: true,
		...extra,
	};
}

const generateUrl = (id: string) => `/api/sessions/${encodeURIComponent(id)}/learning/questions/generate`;
const archiveUrl = (id: string) => `/api/sessions/${encodeURIComponent(id)}/archive`;
const unarchiveUrl = (id: string) => `/api/sessions/${encodeURIComponent(id)}/unarchive`;

function readArchiveFlags(dataDir: string): Record<string, boolean> {
	const path = sessionArchiveMetadataPath(dataDir);
	if (!existsSync(path)) return {};
	return JSON.parse(readFileSync(path, "utf-8")) as Record<string, boolean>;
}

async function recordBytes(env: Env): Promise<string> {
	return readFile(env.recordPath, "utf-8");
}

beforeEach(() => {
	vi.clearAllMocks();
});

afterEach(async () => {
	while (active.length > 0) {
		const env = active.pop()!;
		await env.recordStore.close().catch(() => undefined);
		await env.metaStore.close().catch(() => undefined);
		await env.courseStore.close().catch(() => undefined);
		if (dirname(env.dataDir) !== resolve(tmpdir()) || !basename(env.dataDir).startsWith("inno-g11-boundary-")) {
			throw new Error("Unexpected G11 boundary test cleanup path");
		}
		await rm(env.dataDir, { recursive: true, force: true });
	}
});

describe("E5.2-B1-G11 final persistence window (R04/S07)", () => {
	it("P01: commit holds the archive lock, archive waits, the question persists before the flag", async () => {
		const env = await makeEnv();
		const signaled = signaledModel();
		const ctx = routeContext(env, signaled.complete);
		const before = await recordBytes(env);

		// The test takes the production archive queue first, exactly as a
		// concurrent archive would. The commit below queues behind it and the
		// archive behind the commit, so the ordering under test is deterministic.
		const gate = deferred<void>();
		const holding = withArchiveMetadataLock(async () => { await gate.promise; });
		const commitEntered = deferred<void>();
		/** Archive flag as seen from inside the commit boundary, before/after the append. */
		const flagAtCommit: Array<boolean | undefined> = [];

		// Instrument the real queue: it is the production lock, and the wrapper
		// only observes — it never pauses or alters the commit.
		const instrumentedLock = <T>(fn: () => Promise<T>): Promise<T> =>
			withArchiveMetadataLock(async () => {
				commitEntered.resolve();
				flagAtCommit.push(readArchiveFlags(env.dataDir)[env.sessionId]);
				const result = await fn();
				flagAtCommit.push(readArchiveFlags(env.dataDir)[env.sessionId]);
				return result;
			});

		const deps: QuestionServiceDeps = {
			learningRecordStore: env.recordStore,
			l2DataDir: join(env.dataDir, "l2"),
			l2Enabled: false,
			search: null,
			complete: signaled.complete,
			currentModel: () => MODEL,
			courseId: env.courseId,
			allowedSourceIds: [],
			sessionExists: () => existsSync(env.sessionPath),
			sessionWritable: async () => !readArchiveFlags(env.dataDir)[env.sessionId],
			withWriteEligibilityLock: instrumentedLock,
		};
		const generated = generateAndCommitQuestion(deps, env.sessionId, {
			concept_label: LABEL,
			concept_id: env.conceptId,
			allow_model_fallback: true,
			request_id: "req_p01",
			expected_revision: 1,
		});
		await signaled.called;
		// Let the service leave the model call and enqueue its commit.
		await flush();

		// The archive route queues behind the held commit. Its HTTP reply is not
		// what decides the order; the writes below are.
		const archived = routeCall(ctx, "POST", archiveUrl(env.sessionId));
		await flush();
		await flush();

		// While the lock is held, neither side has written: the archive is
		// provably waiting on the queue, not racing it.
		expect(existsSync(sessionArchiveMetadataPath(env.dataDir))).toBe(false);
		expect(await recordBytes(env)).toBe(before);
		expect(archived.res.writeHead).not.toHaveBeenCalled();
		log("P01-during-hold", {
			archive_written: archived.res.writeHead.mock.calls.length > 0,
			archive_metadata_exists: existsSync(sessionArchiveMetadataPath(env.dataDir)),
			record_unchanged: true,
		});

		gate.resolve();
		await holding;
		await commitEntered.promise;
		const result = await generated;
		expect(result.ok).toBe(true);
		if (!result.ok) throw new Error("unreachable");
		expect(result.created).toBe(true);

		await archived.handled;
		expect(statusOf(archived.res)).toBe(200);
		expect(bodyOf(archived.res)).toEqual({ id: env.sessionId, archived: true });

		// Order judged by persistence: the question is in the record, the archive
		// flag is on, and exactly one question exists.
		const record = JSON.parse(await recordBytes(env)) as {
			questions: Array<{ question_id: string }>;
			checkpoint: { revision: number; step: string; question?: { question_id: string } };
		};
		expect(record.questions).toHaveLength(1);
		expect(record.checkpoint.revision).toBe(2);
		expect(record.checkpoint.step).toBe("awaiting_answer");
		expect(record.checkpoint.question?.question_id).toBe(result.question.question_id);
		// The ordering claim, measured inside the commit boundary: the append
		// landed while the archive flag was still absent, and the flag was written
		// only afterwards by the queued archive.
		expect(flagAtCommit).toEqual([undefined, undefined]);
		expect(readArchiveFlags(env.dataDir)[env.sessionId]).toBe(true);

		// No post-archive append: a fresh generation is refused and changes nothing.
		const afterBytes = await recordBytes(env);
		const refused = routeCall(ctx, "POST", generateUrl(env.sessionId), generateBody("req_p01_after"));
		await refused.handled;
		expect(statusOf(refused.res)).toBe(409);
		expect(bodyOf(refused.res)).toMatchObject({ error: "session_archived" });
		expect(await recordBytes(env)).toBe(afterBytes);
		expect((JSON.parse(await recordBytes(env)) as { questions: unknown[] }).questions).toHaveLength(1);

		log("P01", {
			// Status layer: the commit has no HTTP of its own (it is the service
			// result the route would map to 200); the archive is the route's 200.
			commit_ok: result.ok,
			commit_created: result.created,
			archive_status: statusOf(archived.res),
			questions: 1,
			checkpoint_step: record.checkpoint.step,
			checkpoint_revision: record.checkpoint.revision,
			archive_flag: readArchiveFlags(env.dataDir)[env.sessionId],
			post_archive_generate_status: statusOf(refused.res),
			post_archive_questions: 1,
		});
	});

	it("P02: archive first refuses the verification commit with 409 and leaves the record byte-identical", async () => {
		const env = await makeEnv();
		const { offerId } = await seedVerificationTarget(env);
		const held = heldModel();
		const ctx = routeContext(env, held.complete);

		const before = await recordBytes(env);
		const beforeRecord = JSON.parse(before) as Record<string, unknown>;
		const generated = routeCall(ctx, "POST", generateUrl(env.sessionId), generateBody("req_p02", {
			concept_id: env.conceptId,
			intent: "misconception_verification",
			repair_offer_id: offerId,
		}));
		await held.entered;
		// The request really was a verification generation: the server-owned
		// target reached the generator, so the refused commit below is that one.
		expect(held.prompts).toHaveLength(1);
		expect(held.prompts[0]).toContain("本次针对性验证");
		expect(held.prompts[0]).toContain(MISCONCEPTION);

		const archived = routeCall(ctx, "POST", archiveUrl(env.sessionId));
		await archived.handled;
		expect(statusOf(archived.res)).toBe(200);

		held.release();
		await generated.handled;
		expect(statusOf(generated.res)).toBe(409);
		expect(bodyOf(generated.res)).toMatchObject({ error: "session_archived" });

		// The archived record is exactly the one the learner archived: no question,
		// no checkpoint/exposure/attempt change, and the confirmed target and its
		// teaching invitation are untouched.
		expect(await recordBytes(env)).toBe(before);
		const afterRecord = JSON.parse(await recordBytes(env)) as Record<string, unknown>;
		expect(afterRecord.questions).toEqual([]);
		expect(afterRecord.checkpoint).toEqual(beforeRecord.checkpoint);
		expect(afterRecord.exposures).toEqual([]);
		expect(afterRecord.attempts).toEqual([]);
		expect(afterRecord.pending_repair_target).toEqual(beforeRecord.pending_repair_target);
		expect(afterRecord.teaching_offer).toEqual(beforeRecord.teaching_offer);
		expect(readArchiveFlags(env.dataDir)[env.sessionId]).toBe(true);

		log("P02", {
			archive_status: statusOf(archived.res),
			generate_status: statusOf(generated.res),
			generate_error: bodyOf(generated.res).error,
			provider_calls: held.prompts.length,
			verification_prompt: held.prompts[0]?.includes("本次针对性验证") ?? false,
			questions: 0,
			record_byte_identical: true,
			pending_repair_target_preserved: true,
			teaching_offer_preserved: true,
			archive_flag: readArchiveFlags(env.dataDir)[env.sessionId],
		});
	});

	it("P03: a commit exception releases the lock; archive, unarchive and a new commit still work", async () => {
		const env = await makeEnv();
		const ctx = routeContext(env, immediateModel());
		const request: QuestionGenerationRequest = {
			concept_label: LABEL,
			concept_id: env.conceptId,
			allow_model_fallback: true,
			request_id: "req_p03",
			expected_revision: 1,
		};
		const deps: QuestionServiceDeps = {
			learningRecordStore: env.recordStore,
			l2DataDir: join(env.dataDir, "l2"),
			l2Enabled: false,
			search: null,
			complete: immediateModel(),
			currentModel: () => MODEL,
			courseId: env.courseId,
			allowedSourceIds: [],
			sessionExists: () => true,
			// Pass the pre-model guard; throw inside the commit lock while the
			// archive queue is held. If the queue tail were not rejection-safe this test would hang.
			sessionWritable: (() => {
				let checks = 0;
				return async () => { if (++checks > 1) throw new Error("commit boom"); return true; };
			})(),
			withWriteEligibilityLock: withArchiveMetadataLock,
		};
		const failed = await generateAndCommitQuestion(deps, env.sessionId, request);
		expect(failed.ok).toBe(false);
		if (failed.ok) throw new Error("unreachable");
		expect(failed.status).toBe(503);
		expect(failed.error).toBe("learning_unavailable");
		expect((JSON.parse(await recordBytes(env)) as { questions: unknown[] }).questions).toEqual([]);

		// The queue is not deadlocked: both archive operations complete.
		const archived = routeCall(ctx, "POST", archiveUrl(env.sessionId));
		await archived.handled;
		expect(statusOf(archived.res)).toBe(200);
		const unarchived = routeCall(ctx, "POST", unarchiveUrl(env.sessionId));
		await unarchived.handled;
		expect(statusOf(unarchived.res)).toBe(200);

		// A later legal commit through the real route still succeeds.
		const generated = routeCall(ctx, "POST", generateUrl(env.sessionId), generateBody("req_p03_after"));
		await generated.handled;
		expect(statusOf(generated.res)).toBe(200);
		expect(bodyOf(generated.res).created).toBe(true);
		expect((JSON.parse(await recordBytes(env)) as { questions: unknown[] }).questions).toHaveLength(1);

		log("P03", {
			failed_commit_status: failed.status,
			failed_commit_error: failed.error,
			archive_status: statusOf(archived.res),
			unarchive_status: statusOf(unarchived.res),
			recovered_generate_status: statusOf(generated.res),
			questions: 1,
		});
	});

	it("P04: archive-first with an ordinary knowledge question, then restore and resume", async () => {
		const env = await makeEnv();
		const held = heldModel();
		const ctx = routeContext(env, held.complete);
		const before = await recordBytes(env);

		const generated = routeCall(ctx, "POST", generateUrl(env.sessionId), generateBody("req_p04"));
		await held.entered;
		const archived = routeCall(ctx, "POST", archiveUrl(env.sessionId));
		await archived.handled;
		expect(statusOf(archived.res)).toBe(200);

		held.release();
		await generated.handled;
		expect(statusOf(generated.res)).toBe(409);
		expect(bodyOf(generated.res)).toMatchObject({ error: "session_archived" });
		expect(await recordBytes(env)).toBe(before);
		expect((JSON.parse(await recordBytes(env)) as { questions: unknown[] }).questions).toEqual([]);

		const unarchived = routeCall(ctx, "POST", unarchiveUrl(env.sessionId));
		await unarchived.handled;
		expect(statusOf(unarchived.res)).toBe(200);

		const resumed = routeCall(ctx, "POST", generateUrl(env.sessionId), generateBody("req_p04_resumed"));
		await resumed.handled;
		expect(statusOf(resumed.res)).toBe(200);
		expect(bodyOf(resumed.res).created).toBe(true);
		expect((JSON.parse(await recordBytes(env)) as { questions: unknown[] }).questions).toHaveLength(1);
		expect(readArchiveFlags(env.dataDir)[env.sessionId]).toBe(false);

		log("P04", {
			archive_status: statusOf(archived.res),
			blocked_generate_status: statusOf(generated.res),
			unarchive_status: statusOf(unarchived.res),
			resumed_generate_status: statusOf(resumed.res),
			questions: 1,
		});
	});
});

/**
 * Build a real, trusted verification target for the session: a profile state
 * with a course attribution, a server-created misconception event, a completed
 * teaching invitation on the record, and the accepted pending target written by
 * the real repair-target route.
 */
async function seedVerificationTarget(env: Env): Promise<{ offerId: string; target: MisconceptionRepairTarget }> {
	await mutateProfile(env.learnerDir, (profile) => {
		profile.knowledge_states = [{
			concept_id: env.conceptId,
			concept_name: LABEL,
			domain: "python",
			course_id: env.courseId,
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
	await recordEventAndUpdateProfile(env.learnerDir, createLearningEvent(
		"default",
		"concept_explained",
		{ concept_ids: [env.conceptId], session_id: env.sessionId },
		{ concept: env.conceptId },
		{ misconception_candidates: [MISCONCEPTION] },
	));
	const profile = await loadProfile(env.learnerDir);
	const events = await loadEvents(env.learnerDir);
	const misconception = profile.misconceptions.find((item) => item.description === MISCONCEPTION);
	expect(misconception).toBeDefined();
	const resolved = resolveRepairTarget({
		profile,
		events,
		concept_id: env.conceptId,
		course_id: env.courseId,
		candidate_id: misconception!.misconception_id,
		source: "learner_selected",
		now: new Date(),
	});
	if (resolved.status !== "ok") throw new Error(`verification target refused: ${resolved.code}`);

	const executionId = `exec_g11_${env.sessionId}`;
	expect(await env.recordStore.beginTeachingTarget(env.sessionId, {
		executionId,
		target: resolved.target,
	})).not.toBeNull();
	expect(await env.recordStore.completeTeachingTarget(env.sessionId, executionId)).not.toBeNull();
	const record = await env.recordStore.get(env.sessionId);
	const offerId = record?.teaching_offer?.offer_id;
	expect(offerId).toBeTruthy();

	const ctx = routeContext(env, immediateModel());
	const accepted = routeCall(ctx, "POST", `/api/sessions/${encodeURIComponent(env.sessionId)}/learning/repair-target`, {
		teaching_offer_id: offerId,
	});
	await accepted.handled;
	expect(statusOf(accepted.res)).toBe(200);
	const pending = (await env.recordStore.get(env.sessionId))?.pending_repair_target;
	expect(pending?.offer_id).toBe(offerId);
	return { offerId: offerId!, target: resolved.target };
}

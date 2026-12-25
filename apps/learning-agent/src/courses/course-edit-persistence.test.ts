import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CourseStore } from "./course-store.js";
import { LearningRecordStore } from "../learning/record-store.js";
import { SessionMetaStore } from "../shared/session-meta-store.js";
import type { RuntimePaths } from "../runtime.js";
import { handleCoursesRoutes, type CoursesRouteContext } from "../server/routes/courses.js";
import type { LearningAttempt, LearningQuestion, LearningSessionRecord } from "../memory/learner/types.js";

/**
 * E5.3-A-R2.4 P3 — editing a course is an in-place PATCH of title/description.
 * The course id, plans, stages, tasks, session bindings and learning records
 * must survive the edit, a refresh and a backend restart unchanged.
 */

const roots: string[] = [];
const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
	for (const close of closers.splice(0)) await close().catch(() => undefined);
	for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function makePaths(): Promise<RuntimePaths> {
	const root = await mkdtemp(join(tmpdir(), "inno-course-edit-"));
	roots.push(root);
	const dataDir = join(root, "data");
	const paths: RuntimePaths = {
		codeDir: root,
		configDir: join(root, "config"),
		configPath: join(root, "config", "config.json"),
		dataDir,
		learnerDataDir: join(dataDir, "learner"),
		sessionDir: join(dataDir, "sessions"),
		l2DataDir: join(dataDir, "l2"),
		l3DataDir: join(dataDir, "l3"),
		skillsDir: join(root, "skills"),
		workspaceDir: join(root, "workspace"),
		webDistDir: join(root, "web-dist"),
	};
	await mkdir(paths.sessionDir, { recursive: true });
	await mkdir(paths.learnerDataDir, { recursive: true });
	return paths;
}

async function call(ctx: CoursesRouteContext, method: string, url: string, body?: unknown): Promise<{ status: number; body: unknown }> {
	let status = 0;
	let payload: unknown;
	const res: Record<string, unknown> = {
		destroyed: false,
		writableEnded: false,
		writeHead: (code: number) => { status = code; return res; },
		end: (value?: string) => {
			res.writableEnded = true;
			payload = value ? JSON.parse(value) : undefined;
			return res;
		},
	};
	const req = Readable.from([Buffer.from(JSON.stringify(body ?? {}))]) as IncomingMessage;
	req.headers = {};
	const handled = await handleCoursesRoutes(req, res as unknown as ServerResponse, method, url, ctx);
	expect(handled).toBe(true);
	return { status, body: payload };
}

function makeQuestion(): LearningQuestion {
	return {
		question_id: "q_python_1",
		question_version: "1",
		concept_id: "concept_python_variables",
		concept_label: "变量",
		prompt: "x = 10; y = x; x = 20; print(y) 输出什么？",
		kind: "application",
		rubric_version: "r1",
		rubric: [{ criterion_id: "c1", description: "输出 10", weight: 1 }],
		hints: ["注意整数不可变"],
		reference_answer: "10",
		generation: { request_id: "req_1", fingerprint: "fp_1", course_id: "course_placeholder" },
	};
}

function makeAttempt(courseId: string): LearningAttempt {
	return {
		session_id: "session-python.jsonl",
		attempt_id: "attempt_python_1",
		question_id: "q_python_1",
		question_version: "1",
		answer: "输出 20",
		accepted_at: "2026-11-05T00:00:00.000Z",
		accepted_revision: 1,
		question: { ...makeQuestion(), generation: { request_id: "req_1", fingerprint: "fp_1", course_id: courseId } },
		hints: { hint_level: 0, answer_revealed: false },
		evaluation_attempts: 1,
		progress: {
			stage: "completed",
			checkpoint_advanced: true,
			assessment: {
				session_id: "session-python.jsonl",
				attempt_id: "attempt_python_1",
				question_id: "q_python_1",
				question_version: "1",
				rubric_version: "r1",
				model: { provider_id: "fixture", model_id: "dummy", model_version: null, version_source: "unavailable" },
				hints: { hint_level: 0, answer_revealed: false },
				result: "incorrect",
				score: 0.23,
				feedback: "变量重绑定后 y 仍指向旧值",
				criteria: [{ criterion_id: "c1", judgment: "not_met", explanation: "把输出写成了 20" }],
				assessed_at: "2026-11-05T00:01:00.000Z",
			},
		},
	} as LearningAttempt;
}

describe("E5.3-A-R2.4 P3: course edit preserves identity and related data across restart", () => {
	it("C08/C09/C10: renames and re-describes in place, keeps the id, plan/task/session/learning record, and survives a restart", async () => {
		const paths = await makePaths();
		const store = new CourseStore({ dataDir: paths.dataDir });
		const created = await store.createCourse({ title: "Python 程序设计", description: "旧说明" });
		const courseId = created.course_id;

		const structure = await store.createPlanWithStructure(courseId, {
			title: "Python 基础计划",
			description: "从变量开始",
			stages: [{
				title: "第一阶段：变量",
				tasks: [{
					title: "理解变量赋值与重绑定",
					conceptIds: ["concept_python_variables"],
					conceptLabels: ["变量"],
				}],
			}],
		});
		const planId = structure.plan.plan_id;
		const stageId = structure.stages[0]!.stage_id;
		const taskId = structure.tasks[0]!.task_id;
		await store.bindSession({ courseId, sessionId: "session-python.jsonl", taskId, origin: "free_question" });
		await writeFile(join(paths.sessionDir, "session-python.jsonl"), JSON.stringify({ type: "session", id: "session-python.jsonl" }) + "\n", "utf-8");

		const meta = new SessionMetaStore({ dataDir: paths.dataDir });
		const records = new LearningRecordStore({ dataDir: paths.dataDir, metaStore: meta });
		closers.push(() => records.close());
		closers.push(() => meta.close());
		await records.create("session-python.jsonl", { goalId: "goal_python" });
		const question = makeQuestion();
		question.generation = { request_id: "req_1", fingerprint: "fp_1", course_id: courseId };
		const attempt = makeAttempt(courseId);
		const record = await records.update("session-python.jsonl", 1, (draft: LearningSessionRecord) => {
			draft.checkpoint.step = "feedback";
			draft.checkpoint.last_completed_attempt_id = attempt.attempt_id;
			draft.questions.push(question);
			draft.attempts.push(attempt);
		});
		const recordBefore = JSON.stringify(record);
		const courseStateBefore = JSON.parse(await readFile(join(paths.dataDir, "courses", "state.json"), "utf-8")) as {
			courses: unknown[];
			plans: unknown[];
			tasks: unknown[];
			session_bindings: unknown[];
		};
		expect(courseStateBefore.courses).toHaveLength(1);

		const ctx: CoursesRouteContext = {
			courseStore: store,
			paths,
			sessionExists: async (sessionId: string) => existsSync(join(paths.sessionDir, sessionId)),
		};
		const patched = await call(ctx, "PATCH", `/api/courses/${courseId}`, {
			title: "Python 程序设计基础",
			description: "新的课程说明",
		});
		expect(patched.status).toBe(200);
		expect(patched.body).toMatchObject({
			course_id: courseId,
			title: "Python 程序设计基础",
			description: "新的课程说明",
			status: "in_progress",
		});

		// Refresh: the same course id, one course, related records untouched.
		const refreshed = await call(ctx, "GET", `/api/courses/${courseId}`);
		expect(refreshed.status).toBe(200);
		const detail = refreshed.body as {
			course: { course_id: string; title: string; description: string };
			counts: { plans: number; tasks: number; sessions: number };
			plans: Array<{ plan_id: string }>;
			stages: Array<{ stage_id: string; title: string }>;
			tasks: Array<{ task_id: string; title: string; concept_ids: string[] }>;
			sessions: Array<{ session_id: string }>;
		};
		expect(detail.course).toMatchObject({
			course_id: courseId,
			title: "Python 程序设计基础",
			description: "新的课程说明",
		});
		expect(detail.counts).toMatchObject({ plans: 1, tasks: 1, sessions: 1 });
		expect(detail.plans.map((plan) => plan.plan_id)).toEqual([planId]);
		expect(detail.stages).toEqual([expect.objectContaining({ stage_id: stageId, title: "第一阶段：变量" })]);
		expect(detail.tasks).toEqual([expect.objectContaining({
			task_id: taskId,
			title: "理解变量赋值与重绑定",
			concept_ids: ["concept_python_variables"],
		})]);
		expect(detail.sessions.map((session) => session.session_id)).toEqual(["session-python.jsonl"]);

		// The course state now differs only in the mutable fields / timestamp.
		const courseStateAfter = JSON.parse(await readFile(join(paths.dataDir, "courses", "state.json"), "utf-8")) as typeof courseStateBefore;
		expect(courseStateAfter.courses).toHaveLength(1);
		expect(courseStateAfter.plans).toEqual(courseStateBefore.plans);
		expect(courseStateAfter.tasks).toEqual(courseStateBefore.tasks);
		expect(courseStateAfter.session_bindings).toEqual(courseStateBefore.session_bindings);
		expect(JSON.stringify(await records.get("session-python.jsonl"))).toBe(recordBefore);

		// Restart: a brand-new store reads the same persisted data.
		const restartedStore = new CourseStore({ dataDir: paths.dataDir });
		const restartedMeta = new SessionMetaStore({ dataDir: paths.dataDir });
		const restartedRecords = new LearningRecordStore({ dataDir: paths.dataDir, metaStore: restartedMeta });
		closers.push(() => restartedRecords.close());
		closers.push(() => restartedMeta.close());
		const restartedCtx: CoursesRouteContext = {
			courseStore: restartedStore,
			paths,
			sessionExists: async (sessionId: string) => existsSync(join(paths.sessionDir, sessionId)),
		};
		const afterRestart = await call(restartedCtx, "GET", `/api/courses/${courseId}`);
		expect(afterRestart.status).toBe(200);
		const detailAfterRestart = afterRestart.body as typeof detail;
		expect(detailAfterRestart.course).toMatchObject({
			course_id: courseId,
			title: "Python 程序设计基础",
			description: "新的课程说明",
		});
		expect(detailAfterRestart.counts).toMatchObject({ plans: 1, tasks: 1, sessions: 1 });
		expect(detailAfterRestart.plans.map((plan) => plan.plan_id)).toEqual([planId]);
		expect(detailAfterRestart.tasks.map((task) => task.task_id)).toEqual([taskId]);
		expect(detailAfterRestart.sessions.map((session) => session.session_id)).toEqual(["session-python.jsonl"]);
		expect(await restartedStore.listCourses()).toHaveLength(1);
		expect(JSON.stringify(await restartedRecords.get("session-python.jsonl"))).toBe(recordBefore);
	});
});

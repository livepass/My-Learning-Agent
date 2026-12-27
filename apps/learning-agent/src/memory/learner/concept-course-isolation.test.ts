import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { deriveConceptId } from "../../learning/question-request.js";
import { createLearnerTools, type SessionCourseScope } from "./learner-tools.js";
import { loadEvents, loadProfile, mutateProfile, rebuildLearnerProjection } from "./profile-store.js";
import { CourseStore } from "../../courses/course-store.js";
import { resolveCourseContext } from "../../courses/course-context.js";
import { isSafeRecordId } from "../../courses/types.js";
import type { KnowledgeState, Misconception } from "./types.js";

/**
 * E5.3-A-R2.4.1 P0 — cross-course concept contamination through the real
 * `record_learning_evidence` tool.
 *
 * Reproduction: a Python course owns 「变量」; the executing session is bound
 * to the Math course; the model passes the display label 「变量」. Before the
 * fix the global alias resolver reused the Python concept id, the evidence had
 * no course attribution, and the Python mastery silently dropped.
 */

const roots: string[] = [];

afterEach(async () => {
	for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function freshDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "e53-r241-course-"));
	roots.push(dir);
	return dir;
}

function state(overrides: Partial<KnowledgeState>): KnowledgeState {
	return {
		concept_id: "concept_seed",
		concept_name: "变量",
		domain: "general",
		course_id: "course_python",
		mastery: 0.06,
		confidence: 0.35,
		stability: 0.1,
		evidence_ids: [],
		diagnosis: "",
		next_actions: [],
		origin: "derived",
		...overrides,
	};
}

function misc(overrides: Partial<Misconception>): Misconception {
	return {
		misconception_id: "misc_python_variable",
		concept_id: "concept_python",
		description: "混淆变量赋值与比较",
		status: "active",
		severity: 0.6,
		confidence: 0.7,
		first_seen_at: "2026-11-05T00:00:00.000Z",
		last_seen_at: "2026-11-05T00:00:00.000Z",
		evidence_ids: [],
		repair_strategy: "用赋值语句和比较表达式对比",
		...overrides,
	};
}

function ctx(session = "s_math.jsonl") {
	return { sessionManager: { getSessionFile: () => `/tmp/${session}` } } as never;
}

function evidenceTool(
	dir: string,
	resolve: (sessionId: string) => Promise<SessionCourseScope>,
) {
	const tools = createLearnerTools(dir, "default", () => true, undefined, undefined, {
		resolveSessionCourse: resolve,
	});
	return tools.find((item) => item.name === "record_learning_evidence")!;
}

function evidenceParams(overrides: Record<string, unknown> = {}) {
	return {
		concept_id: "变量",
		kind: "application" as const,
		result: "incorrect" as const,
		score: 0.23,
		evaluator: "rubric" as const,
		evaluator_confidence: 0.8,
		...overrides,
	};
}

function courseResolver(
	sessionId: string,
	bySession: Record<string, string | null>,
): Promise<SessionCourseScope> {
	const courseId = bySession[sessionId];
	if (courseId === null) return Promise.resolve({ status: "unclassified" });
	if (!courseId) return Promise.resolve({ status: "unavailable" });
	return Promise.resolve({ status: "course", courseId });
}

async function seedPythonAndMath(dir: string): Promise<{ pythonId: string; mathId: string }> {
	const pythonId = deriveConceptId("变量", { courseId: "course_python" });
	const mathId = deriveConceptId("变量", { courseId: "course_math" });
	await mutateProfile(dir, (profile) => {
		profile.knowledge_states = [
			state({
				concept_id: pythonId,
				concept_name: "变量",
				course_id: "course_python",
				mastery: 0.06,
				evidence_ids: ["ev_seed_python"],
			}),
			state({
				concept_id: mathId,
				concept_name: "变量",
				course_id: "course_math",
				mastery: 0.5,
				evidence_ids: [],
			}),
		];
		profile.misconceptions = [];
	});
	return { pythonId, mathId };
}

describe("E5.3-A-R2.4.1 P0: learner evidence course isolation", () => {
	it("F07: math session recording 「变量」 leaves the Python concept untouched", async () => {
		const dir = await freshDir();
		const pythonId = deriveConceptId("变量", { courseId: "course_python" });
		await mutateProfile(dir, (profile) => {
			profile.knowledge_states = [
				state({
					concept_id: pythonId,
					concept_name: "变量",
					course_id: "course_python",
					mastery: 0.06,
					evidence_ids: ["ev_seed_python"],
				}),
			];
			profile.misconceptions = [];
		});

		const calls: string[] = [];
		const tool = evidenceTool(dir, async (sessionId) => {
			calls.push(sessionId);
			return { status: "course", courseId: "course_math" };
		});
		await tool.execute("call_f07", evidenceParams(), undefined, undefined, ctx());

		expect(calls.length).toBeGreaterThanOrEqual(1);
		expect(calls.every((id) => id === "s_math.jsonl")).toBe(true);

		const profile = await loadProfile(dir);
		const pythonAfter = profile.knowledge_states.find((item) => item.concept_id === pythonId)!;
		expect(pythonAfter.mastery).toBe(0.06);
		expect(pythonAfter.evidence_ids).toEqual(["ev_seed_python"]);

		const events = await loadEvents(dir);
		expect(events).toHaveLength(1);
		const evidence = events[0]!.evidence!;
		expect(evidence.course_id).toBe("course_math");
		expect(evidence.session_id).toBe("s_math.jsonl");
		expect(evidence.concept_id).not.toBe(pythonId);
		expect(evidence.concept_id).toBe(deriveConceptId("变量", { courseId: "course_math" }));

		const mathState = profile.knowledge_states.find((item) => item.concept_id === evidence.concept_id);
		expect(mathState?.course_id).toBe("course_math");
		expect(mathState?.concept_name).toBe("变量");
		expect(mathState?.evidence_ids.length).toBeGreaterThan(0);
		expect(mathState?.mastery).not.toBeCloseTo(0.06, 6);
	});

	it("F08: both courses own 「变量」; a math session hits only the math state", async () => {
		const dir = await freshDir();
		const { pythonId, mathId } = await seedPythonAndMath(dir);
		const tool = evidenceTool(dir, async () => ({ status: "course", courseId: "course_math" }));
		await tool.execute("call_f08", evidenceParams(), undefined, undefined, ctx());

		const profile = await loadProfile(dir);
		expect(profile.knowledge_states).toHaveLength(2);
		const python = profile.knowledge_states.find((item) => item.concept_id === pythonId)!;
		const math = profile.knowledge_states.find((item) => item.concept_id === mathId)!;
		expect(python.mastery).toBe(0.06);
		expect(python.evidence_ids).toEqual(["ev_seed_python"]);
		expect(math.mastery).not.toBe(0.5);
		expect(math.evidence_ids.length).toBeGreaterThan(0);
		expect(math.course_id).toBe("course_math");

		const events = await loadEvents(dir);
		expect(events).toHaveLength(1);
		expect(events[0]!.evidence).toMatchObject({
			concept_id: mathId,
			course_id: "course_math",
			session_id: "s_math.jsonl",
		});
	});

	it("F09: same-course exact-name match reuses the existing stable concept id", async () => {
		const dir = await freshDir();
		const pythonId = deriveConceptId("变量", { courseId: "course_python" });
		await mutateProfile(dir, (profile) => {
			profile.knowledge_states = [
				state({
					concept_id: pythonId,
					concept_name: "Python 变量",
					course_id: "course_python",
					mastery: 0.2,
					evidence_ids: [],
				}),
			];
			profile.misconceptions = [];
		});
		const tool = evidenceTool(dir, async () => ({ status: "course", courseId: "course_python" }));
		await tool.execute(
			"call_f09",
			evidenceParams({ concept_id: "  python   变量 " }),
			undefined,
			undefined,
			ctx("s_python.jsonl"),
		);
		const profile = await loadProfile(dir);
		expect(profile.knowledge_states).toHaveLength(1);
		expect(profile.knowledge_states[0]).toMatchObject({
			concept_id: pythonId,
			course_id: "course_python",
		});
		expect(profile.knowledge_states[0]!.mastery).not.toBe(0.2);
		const event = (await loadEvents(dir)).at(-1)!;
		expect(event.evidence).toMatchObject({
			concept_id: pythonId,
			course_id: "course_python",
		});
	});

	it("F10: a model-supplied concept id owned by another course is refused", async () => {
		const dir = await freshDir();
		const { pythonId, mathId } = await seedPythonAndMath(dir);
		const tool = evidenceTool(dir, async () => ({ status: "course", courseId: "course_math" }));
		await expect(tool.execute(
			"call_f10",
			evidenceParams({ concept_id: pythonId }),
			undefined,
			undefined,
			ctx(),
		)).rejects.toMatchObject({ code: "CONCEPT_COURSE_MISMATCH" });
		expect(await loadEvents(dir)).toHaveLength(0);
		const profile = await loadProfile(dir);
		expect(profile.knowledge_states.find((item) => item.concept_id === pythonId)?.mastery).toBe(0.06);
		expect(profile.knowledge_states.find((item) => item.concept_id === mathId)?.mastery).toBe(0.5);
	});

	it("F11: a new course's first 「变量」 gets an independent course-scoped identity", async () => {
		const dir = await freshDir();
		const pythonId = deriveConceptId("变量", { courseId: "course_python" });
		await mutateProfile(dir, (profile) => {
			profile.knowledge_states = [
				state({ concept_id: pythonId, concept_name: "变量", course_id: "course_python", mastery: 0.06 }),
			];
			profile.misconceptions = [];
		});
		const tool = evidenceTool(dir, async () => ({ status: "course", courseId: "course_new" }));
		await tool.execute("call_f11", evidenceParams(), undefined, undefined, ctx("s_new.jsonl"));
		const expectedId = deriveConceptId("变量", { courseId: "course_new" });
		expect(expectedId).not.toBe(pythonId);
		const profile = await loadProfile(dir);
		const created = profile.knowledge_states.find((item) => item.concept_id === expectedId)!;
		expect(created).toMatchObject({
			concept_id: expectedId,
			concept_name: "变量",
			course_id: "course_new",
		});
		expect(profile.knowledge_states.find((item) => item.concept_id === pythonId)?.mastery).toBe(0.06);
		expect((await loadEvents(dir)).at(-1)?.evidence).toMatchObject({
			concept_id: expectedId,
			course_id: "course_new",
		});
	});

	it("F12: an unclassified session never pollutes a classified course", async () => {
		const dir = await freshDir();
		const pythonId = deriveConceptId("变量", { courseId: "course_python" });
		await mutateProfile(dir, (profile) => {
			profile.knowledge_states = [
				state({
					concept_id: pythonId,
					concept_name: "变量",
					course_id: "course_python",
					mastery: 0.06,
					evidence_ids: ["ev_seed_python"],
				}),
			];
			profile.misconceptions = [];
		});
		const tool = evidenceTool(dir, async () => ({ status: "unclassified" }));

		// A display label in an unclassified session gets an unclassified identity.
		await tool.execute("call_f12_label", evidenceParams(), undefined, undefined, ctx("s_legacy.jsonl"));
		let profile = await loadProfile(dir);
		const python = () => profile.knowledge_states.find((item) => item.concept_id === pythonId)!;
		expect(python().mastery).toBe(0.06);
		expect(python().evidence_ids).toEqual(["ev_seed_python"]);
		const unclassified = profile.knowledge_states.find((item) => item.concept_id !== pythonId)!;
		expect(unclassified.course_id).toBeUndefined();
		expect(unclassified.concept_id).toBe(deriveConceptId("变量"));
		const firstEvent = (await loadEvents(dir)).at(-1)!;
		expect(firstEvent.evidence?.course_id).toBeUndefined();
		expect(firstEvent.evidence?.session_id).toBe("s_legacy.jsonl");
		expect(firstEvent.evidence?.concept_id).toBe(unclassified.concept_id);

		// Passing the classified Python id directly is refused.
		await expect(tool.execute(
			"call_f12_id",
			evidenceParams({ concept_id: pythonId }),
			undefined,
			undefined,
			ctx("s_legacy.jsonl"),
		)).rejects.toMatchObject({ code: "CONCEPT_COURSE_MISMATCH" });
		profile = await loadProfile(dir);
		expect(python().mastery).toBe(0.06);
		expect(python().evidence_ids).toEqual(["ev_seed_python"]);
		expect(await loadEvents(dir)).toHaveLength(1);
	});

	it("F13: unreadable/archived course binding, binding change and ambiguity refuse safely", async () => {
		// 1) resolution throws / returns unavailable → fail closed
		const dirA = await freshDir();
		const { pythonId: pythonA, mathId: mathA } = await seedPythonAndMath(dirA);
		const throwing = evidenceTool(dirA, async () => { throw new Error("binding store unavailable"); });
		await expect(throwing.execute("call_f13_throw", evidenceParams(), undefined, undefined, ctx()))
			.rejects.toMatchObject({ code: "CONCEPT_SESSION_UNAVAILABLE" });
		const unavailable = evidenceTool(dirA, async () => ({ status: "unavailable" }));
		await expect(unavailable.execute("call_f13_unavail", evidenceParams(), undefined, undefined, ctx()))
			.rejects.toMatchObject({ code: "CONCEPT_SESSION_UNAVAILABLE" });
		expect(await loadEvents(dirA)).toHaveLength(0);
		expect((await loadProfile(dirA)).knowledge_states.find((item) => item.concept_id === pythonA)?.mastery).toBe(0.06);
		expect((await loadProfile(dirA)).knowledge_states.find((item) => item.concept_id === mathA)?.mastery).toBe(0.5);

		// 2) archived course: the real binding resolves as unavailable
		const dirB = await freshDir();
		const sessionDir = join(dirB, "sessions");
		const courseDir = join(dirB, "courses");
		const learnerDir = join(dirB, "learner");
		await mkdir(sessionDir, { recursive: true });
		await writeFile(join(sessionDir, "s_archived.jsonl"), "", "utf8");
		const courseStore = new CourseStore({ dataDir: courseDir });
		const archived = await courseStore.createCourse({ title: "归档课程" });
		await courseStore.bindSession({ courseId: archived.course_id, sessionId: "s_archived.jsonl" });
		await courseStore.archiveCourse(archived.course_id);
		const archiveResolver = async (sessionId: string): Promise<SessionCourseScope> => {
			if (!sessionId || !isSafeRecordId(sessionId)) return { status: "unavailable" };
			if (!existsSync(join(sessionDir, sessionId))) return { status: "unavailable" };
			try {
				const context = await resolveCourseContext(courseStore, sessionId);
				if (context.status !== "course") return { status: "unclassified" };
				if (context.courseArchived || context.courseStatus !== "in_progress") return { status: "unavailable" };
				return { status: "course", courseId: context.courseId };
			} catch {
				return { status: "unavailable" };
			}
		};
		const archivedTool = evidenceTool(learnerDir, archiveResolver);
		await expect(archivedTool.execute(
			"call_f13_archived",
			evidenceParams(),
			undefined,
			undefined,
			ctx("s_archived.jsonl"),
		)).rejects.toMatchObject({ code: "CONCEPT_SESSION_UNAVAILABLE" });
		expect(await loadEvents(learnerDir)).toHaveLength(0);

		// 3) binding changes between first read and commit → no append
		const dirC = await freshDir();
		await seedPythonAndMath(dirC);
		let calls = 0;
		const changing = evidenceTool(dirC, async () => {
			calls += 1;
			return calls === 1
				? { status: "course", courseId: "course_math" }
				: { status: "course", courseId: "course_python" };
		});
		await expect(changing.execute("call_f13_change", evidenceParams(), undefined, undefined, ctx()))
			.rejects.toMatchObject({ code: "CONCEPT_SESSION_CHANGED" });
		expect(await loadEvents(dirC)).toHaveLength(0);
		expect((await loadProfile(dirC)).knowledge_states.find((item) => item.concept_id === deriveConceptId("变量", { courseId: "course_math" }))?.mastery).toBe(0.5);

		// 4) ambiguous same-name states in the same course refuse rather than guess
		const dirD = await freshDir();
		await mutateProfile(dirD, (profile) => {
			profile.knowledge_states = [
				state({ concept_id: "concept_math_a", concept_name: "变量", course_id: "course_math", mastery: 0.4 }),
				state({ concept_id: "concept_math_b", concept_name: "变量", course_id: "course_math", mastery: 0.3 }),
			];
			profile.misconceptions = [];
		});
		const ambiguous = evidenceTool(dirD, async () => ({ status: "course", courseId: "course_math" }));
		await expect(ambiguous.execute("call_f13_ambig", evidenceParams(), undefined, undefined, ctx()))
			.rejects.toMatchObject({ code: "CONCEPT_AMBIGUOUS" });
		expect(await loadEvents(dirD)).toHaveLength(0);

		// 5) a course session may not write a legacy unclassified state
		const dirE = await freshDir();
		await mutateProfile(dirE, (profile) => {
			profile.knowledge_states = [
				state({ concept_id: "legacy_global", concept_name: "变量", course_id: undefined, mastery: 0.4 }),
			];
			profile.misconceptions = [];
		});
		const legacy = evidenceTool(dirE, async () => ({ status: "course", courseId: "course_math" }));
		await expect(legacy.execute(
			"call_f13_legacy",
			evidenceParams({ concept_id: "legacy_global" }),
			undefined,
			undefined,
			ctx(),
		)).rejects.toMatchObject({ code: "CONCEPT_UNCLASSIFIED_TARGET" });
		expect(await loadEvents(dirE)).toHaveLength(0);
		expect((await loadProfile(dirE)).knowledge_states[0]?.mastery).toBe(0.4);
	});

	it("F14: retrying the same evidence does not double-count mastery", async () => {
		const dir = await freshDir();
		const pythonId = deriveConceptId("变量", { courseId: "course_python" });
		await mutateProfile(dir, (profile) => {
			profile.knowledge_states = [
				state({
					concept_id: pythonId,
					concept_name: "变量",
					course_id: "course_python",
					mastery: 0.06,
					evidence_ids: ["ev_seed_python"],
				}),
			];
			profile.misconceptions = [];
		});
		const tool = evidenceTool(dir, async () => ({ status: "course", courseId: "course_python" }));
		const callParams = evidenceParams({ dedupe_key: "python_variable_attempt_1" });
		const first = await tool.execute("call_f14_1", callParams, undefined, undefined, ctx("s_python.jsonl"));
		expect(first.details).toMatchObject({ duplicate: false });
		const afterFirst = await loadProfile(dir);
		const stateFirst = afterFirst.knowledge_states.find((item) => item.concept_id === pythonId)!;
		const masteryFirst = stateFirst.mastery;
		const evidenceFirst = [...stateFirst.evidence_ids];

		const second = await tool.execute("call_f14_2", callParams, undefined, undefined, ctx("s_python.jsonl"));
		expect(second.details).toMatchObject({ duplicate: true });
		const afterSecond = await loadProfile(dir);
		const stateSecond = afterSecond.knowledge_states.find((item) => item.concept_id === pythonId)!;
		expect(stateSecond.mastery).toBeCloseTo(masteryFirst, 10);
		expect(stateSecond.evidence_ids).toEqual(evidenceFirst);
		expect(await loadEvents(dir)).toHaveLength(1);
	});

	it("F15: course isolation survives projection rebuild and a fresh store reload", async () => {
		const dir = await freshDir();
		const tool = evidenceTool(dir, (sessionId) => courseResolver(sessionId, {
			"s_python.jsonl": "course_python",
			"s_math.jsonl": "course_math",
		}));
		await tool.execute(
			"call_f15_py",
			evidenceParams({ result: "correct", score: 1 }),
			undefined,
			undefined,
			ctx("s_python.jsonl"),
		);
		await tool.execute(
			"call_f15_math",
			evidenceParams(),
			undefined,
			undefined,
			ctx("s_math.jsonl"),
		);
		const pythonId = deriveConceptId("变量", { courseId: "course_python" });
		const mathId = deriveConceptId("变量", { courseId: "course_math" });
		const before = await loadProfile(dir);
		const beforePython = before.knowledge_states.find((item) => item.concept_id === pythonId)!;
		const beforeMath = before.knowledge_states.find((item) => item.concept_id === mathId)!;
		expect(beforePython.course_id).toBe("course_python");
		expect(beforeMath.course_id).toBe("course_math");

		await rebuildLearnerProjection(dir);
		const rebuilt = await loadProfile(dir);
		const rebuiltPython = rebuilt.knowledge_states.find((item) => item.concept_id === pythonId)!;
		const rebuiltMath = rebuilt.knowledge_states.find((item) => item.concept_id === mathId)!;
		expect(rebuiltPython.course_id).toBe("course_python");
		expect(rebuiltMath.course_id).toBe("course_math");
		expect(rebuiltPython.mastery).toBeCloseTo(beforePython.mastery, 6);
		expect(rebuiltMath.mastery).toBeCloseTo(beforeMath.mastery, 6);
		expect(rebuiltPython.evidence_ids).toEqual(beforePython.evidence_ids);
		expect(rebuiltMath.evidence_ids).toEqual(beforeMath.evidence_ids);

		// Copy the persisted store to a new directory so the module-level store
		// cache is bypassed, simulating a process restart.
		const restartedDir = await freshDir();
		await cp(dir, restartedDir, { recursive: true });
		const restarted = await loadProfile(restartedDir);
		expect(restarted.knowledge_states.find((item) => item.concept_id === pythonId)).toMatchObject({
			course_id: "course_python",
			mastery: rebuiltPython.mastery,
		});
		expect(restarted.knowledge_states.find((item) => item.concept_id === mathId)).toMatchObject({
			course_id: "course_math",
			mastery: rebuiltMath.mastery,
		});
		const events = await loadEvents(restartedDir);
		expect(events.map((event) => event.evidence?.course_id).sort()).toEqual(["course_math", "course_python"]);
	});

	it("F16: existing strict misconception identity validation is not weakened", async () => {
		const dir = await freshDir();
		const pythonId = deriveConceptId("变量", { courseId: "course_python" });
		const mathId = deriveConceptId("变量", { courseId: "course_math" });
		await mutateProfile(dir, (profile) => {
			profile.knowledge_states = [
				state({
					concept_id: pythonId,
					concept_name: "变量",
					course_id: "course_python",
					mastery: 0.06,
					evidence_ids: ["ev_seed_python"],
				}),
				state({
					concept_id: mathId,
					concept_name: "变量",
					course_id: "course_math",
					mastery: 0.5,
					evidence_ids: [],
				}),
			];
			profile.misconceptions = [
				misc({ misconception_id: "misc_python_variable", concept_id: pythonId }),
			];
		});
		const tool = evidenceTool(dir, async () => ({ status: "course", courseId: "course_math" }));
		await expect(tool.execute(
			"call_f16",
			evidenceParams({ concept_id: mathId, misconception_id: "misc_python_variable", result: "correct", score: 1 }),
			undefined,
			undefined,
			ctx(),
		)).rejects.toMatchObject({ code: "MISCONCEPTION_OWNERSHIP_MISMATCH" });
		expect(await loadEvents(dir)).toHaveLength(0);
		const profile = await loadProfile(dir);
		expect(profile.knowledge_states.find((item) => item.concept_id === pythonId)?.mastery).toBe(0.06);
		expect(profile.knowledge_states.find((item) => item.concept_id === mathId)?.mastery).toBe(0.5);
		expect(profile.misconceptions[0]?.status).toBe("active");
	});

	it("F17: real CourseStore bindings drive the tool end-to-end over two courses", async () => {
		const dir = await freshDir();
		const sessionDir = join(dir, "sessions");
		const courseDir = join(dir, "courses");
		const learnerDir = join(dir, "learner");
		await mkdir(sessionDir, { recursive: true });
		await writeFile(join(sessionDir, "s_python_real.jsonl"), "", "utf8");
		await writeFile(join(sessionDir, "s_math_real.jsonl"), "", "utf8");
		const courseStore = new CourseStore({ dataDir: courseDir });
		const pythonCourse = await courseStore.createCourse({ title: "Python 程序设计" });
		const mathCourse = await courseStore.createCourse({ title: "高等数学" });
		await courseStore.bindSession({ courseId: pythonCourse.course_id, sessionId: "s_python_real.jsonl" });
		await courseStore.bindSession({ courseId: mathCourse.course_id, sessionId: "s_math_real.jsonl" });

		// Same resolution contract as the production learning extension.
		const resolve = async (sessionId: string): Promise<SessionCourseScope> => {
			if (!sessionId || !isSafeRecordId(sessionId)) return { status: "unavailable" };
			if (!existsSync(join(sessionDir, sessionId))) return { status: "unavailable" };
			try {
				const context = await resolveCourseContext(courseStore, sessionId);
				if (context.status !== "course") return { status: "unclassified" };
				if (context.courseArchived || context.courseStatus !== "in_progress") return { status: "unavailable" };
				return { status: "course", courseId: context.courseId };
			} catch {
				return { status: "unavailable" };
			}
		};
		const tool = evidenceTool(learnerDir, resolve);

		await tool.execute(
			"call_f17_py",
			evidenceParams({ result: "correct", score: 1 }),
			undefined,
			undefined,
			ctx("s_python_real.jsonl"),
		);
		const pythonId = deriveConceptId("变量", { courseId: pythonCourse.course_id });
		const afterPython = await loadProfile(learnerDir);
		const pythonBefore = afterPython.knowledge_states.find((item) => item.concept_id === pythonId)!;
		const pythonMasteryBefore = pythonBefore.mastery;
		const pythonEvidenceBefore = [...pythonBefore.evidence_ids];

		// Forged model claims must not redirect the write to the Python course.
		await tool.execute(
			"call_f17_math",
			evidenceParams({
				course_id: pythonCourse.course_id,
				session_id: "forged_python.jsonl",
			}),
			undefined,
			undefined,
			ctx("s_math_real.jsonl"),
		);
		const mathId = deriveConceptId("变量", { courseId: mathCourse.course_id });
		expect(mathId).not.toBe(pythonId);
		const profile = await loadProfile(learnerDir);
		const pythonAfter = profile.knowledge_states.find((item) => item.concept_id === pythonId)!;
		const mathAfter = profile.knowledge_states.find((item) => item.concept_id === mathId)!;
		expect(pythonAfter.mastery).toBe(pythonMasteryBefore);
		expect(pythonAfter.evidence_ids).toEqual(pythonEvidenceBefore);
		expect(pythonAfter.course_id).toBe(pythonCourse.course_id);
		expect(mathAfter.course_id).toBe(mathCourse.course_id);
		expect(mathAfter.evidence_ids.length).toBeGreaterThan(0);

		const events = await loadEvents(learnerDir);
		expect(events).toHaveLength(2);
		expect(events[1]!.evidence).toMatchObject({
			concept_id: mathId,
			course_id: mathCourse.course_id,
			session_id: "s_math_real.jsonl",
		});
	});
});

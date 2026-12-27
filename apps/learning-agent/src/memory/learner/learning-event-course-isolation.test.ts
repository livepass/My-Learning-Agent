import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExtensionAPI, ToolDefinition } from "@earendil-works/pi-coding-agent";
import { deriveConceptId } from "../../shared/concept-id.js";
import { createLearnerTools, type SessionCourseScope } from "./learner-tools.js";
import { loadEvents, loadProfile, rebuildLearnerProjection } from "./profile-store.js";
import { CourseStore } from "../../courses/course-store.js";
import { resolveCourseContext } from "../../courses/course-context.js";
import { isSafeRecordId } from "../../courses/types.js";
import { registerLearningExtension } from "../../agent/learning-extension.js";
import { resolveRuntimePaths } from "../../runtime.js";
import { resolveCapabilities } from "../../shared/capabilities.js";
import { normalizeConfig, normalizeModelConfig } from "../../config.js";
import { closeL2Memory } from "../l2/l2-memory.js";
import { closeL3Memory } from "../l3/l3-tools.js";

/**
 * E5.3-A-R2.4.2 P0-01/02/03 — learning events must use the same trusted course
 * resolution as learning evidence, and a practice attempt must not award
 * mastery just for happening.
 *
 * Every case starts from an EMPTY profile: concepts are created by the real
 * tools, never by a pre-seeded course-attributed fixture. F29/F30 drive the
 * real `registerLearningExtension` with a real CourseStore and real session
 * bindings; the rest use `createLearnerTools` with the production resolver
 * contract over that same real store.
 */

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const roots: string[] = [];
const l2Dirs: string[] = [];
const l3Dirs: string[] = [];

afterEach(async () => {
	for (const dir of l2Dirs.splice(0)) closeL2Memory(dir);
	for (const dir of l3Dirs.splice(0)) closeL3Memory(dir);
	for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function freshDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "e53-r242-event-"));
	roots.push(dir);
	return dir;
}

const PY_SESSION = "s_python.jsonl";
const MATH_SESSION = "s_math.jsonl";

/** Same resolution contract as the production learning extension. */
function productionResolver(courseStore: CourseStore, sessionDir: string) {
	return async (sessionId: string): Promise<SessionCourseScope> => {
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
}

interface Env {
	dir: string;
	sessionDir: string;
	learnerDir: string;
	courseStore: CourseStore;
	python: { course_id: string };
	math: { course_id: string };
	tools: ToolDefinition[];
	ctx: (session?: string) => never;
	eventTool: ToolDefinition;
	evidenceTool: ToolDefinition;
	pythonId: string;
	mathId: string;
}

async function makeEnv(options: { resolver?: (sessionId: string) => Promise<SessionCourseScope> } = {}): Promise<Env> {
	const dir = await freshDir();
	const sessionDir = join(dir, "sessions");
	const learnerDir = join(dir, "learner");
	const dataDir = join(dir, "data");
	await mkdir(sessionDir, { recursive: true });
	await mkdir(learnerDir, { recursive: true });
	await mkdir(dataDir, { recursive: true });
	await writeFile(join(sessionDir, PY_SESSION), "", "utf8");
	await writeFile(join(sessionDir, MATH_SESSION), "", "utf8");
	const courseStore = new CourseStore({ dataDir });
	const python = await courseStore.createCourse({ title: "Python 程序设计" });
	const math = await courseStore.createCourse({ title: "高等数学" });
	await courseStore.bindSession({ courseId: python.course_id, sessionId: PY_SESSION });
	await courseStore.bindSession({ courseId: math.course_id, sessionId: MATH_SESSION });
	const resolver = options.resolver ?? productionResolver(courseStore, sessionDir);
	const tools = createLearnerTools(learnerDir, "default", () => true, undefined, undefined, {
		resolveSessionCourse: resolver,
	});
	return {
		dir,
		sessionDir,
		learnerDir,
		courseStore,
		python,
		math,
		tools,
		ctx: (session = MATH_SESSION) => ({ sessionManager: { getSessionFile: () => join(sessionDir, session) } }) as never,
		eventTool: tools.find((item) => item.name === "record_learning_event")!,
		evidenceTool: tools.find((item) => item.name === "record_learning_evidence")!,
		pythonId: deriveConceptId("变量", { courseId: python.course_id }),
		mathId: deriveConceptId("变量", { courseId: math.course_id }),
	};
}

/** Build an environment whose tools come from the REAL registered extension. */
async function makeRealExtensionEnv(): Promise<Env> {
	const root = await freshDir();
	const paths = resolveRuntimePaths({
		home: root,
		configDir: join(root, "config"),
		dataDir: join(root, "data"),
		workspaceDir: join(root, "workspace"),
		skillsDir: join(root, "skills"),
	});
	l2Dirs.push(paths.l2DataDir);
	l3Dirs.push(paths.l3DataDir);
	await mkdir(paths.configDir, { recursive: true });
	await mkdir(paths.workspaceDir, { recursive: true });
	await mkdir(paths.learnerDataDir, { recursive: true });
	await mkdir(paths.sessionDir, { recursive: true });
	await mkdir(paths.dataDir, { recursive: true });
	await writeFile(join(paths.sessionDir, PY_SESSION), "", "utf8");
	await writeFile(join(paths.sessionDir, MATH_SESSION), "", "utf8");
	const courseStore = new CourseStore({ dataDir: paths.dataDir });
	const python = await courseStore.createCourse({ title: "Python 程序设计" });
	const math = await courseStore.createCourse({ title: "高等数学" });
	await courseStore.bindSession({ courseId: python.course_id, sessionId: PY_SESSION });
	await courseStore.bindSession({ courseId: math.course_id, sessionId: MATH_SESSION });

	const tools: ToolDefinition[] = [];
	const pi = {
		registerTool: (tool: ToolDefinition) => { tools.push(tool); },
		on: () => {},
	} as unknown as ExtensionAPI;
	registerLearningExtension(pi, normalizeConfig({
		providers: { fixture: { baseUrl: "http://127.0.0.1:1", apiKey: "fixture", models: [normalizeModelConfig({ id: "dummy" })] } },
	}), paths, resolveCapabilities({} as never));

	return {
		dir: root,
		sessionDir: paths.sessionDir,
		learnerDir: paths.learnerDataDir,
		courseStore,
		python,
		math,
		tools,
		ctx: (session = MATH_SESSION) => ({ sessionManager: { getSessionFile: () => join(paths.sessionDir, session) } }) as never,
		eventTool: tools.find((item) => item.name === "record_learning_event")!,
		evidenceTool: tools.find((item) => item.name === "record_learning_evidence")!,
		pythonId: deriveConceptId("变量", { courseId: python.course_id }),
		mathId: deriveConceptId("变量", { courseId: math.course_id }),
	};
}

function eventParams(conceptIds: string[], overrides: Record<string, unknown> = {}) {
	return {
		event_type: "exercise_attempt",
		context: { concept_ids: conceptIds },
		payload: { result: "incorrect", score: 0.23 },
		...overrides,
	};
}

function evidenceParams(conceptId: string, overrides: Record<string, unknown> = {}) {
	return {
		concept_id: conceptId,
		kind: "application" as const,
		result: "correct" as const,
		score: 1,
		evaluator: "rubric" as const,
		evaluator_confidence: 0.8,
		...overrides,
	};
}

async function run(env: Env, toolName: "record_learning_event" | "record_learning_evidence", params: Record<string, unknown>, session = MATH_SESSION, callId = "call") {
	const tool = toolName === "record_learning_event" ? env.eventTool : env.evidenceTool;
	return tool.execute(`call_${callId}`, params as never, undefined, undefined, env.ctx(session));
}

/** Create a Python concept through the real evidence tool, from an empty profile. */
async function seedPythonConcept(env: Env): Promise<string> {
	await run(env, "record_learning_evidence", evidenceParams("变量", { result: "correct", score: 1 }), PY_SESSION, "seed_python");
	const profile = await loadProfile(env.learnerDir);
	const state = profile.knowledge_states.find((item) => item.course_id === env.python.course_id)!;
	expect(state).toBeDefined();
	return state.concept_id;
}

function stateSnapshot(profile: Awaited<ReturnType<typeof loadProfile>>, conceptId: string) {
	const state = profile.knowledge_states.find((item) => item.concept_id === conceptId);
	return state ? {
		mastery: state.mastery,
		course_id: state.course_id,
		evidence_ids: [...state.evidence_ids],
		review_due_at: state.review_due_at,
		last_practiced_at: state.last_practiced_at,
		diagnosis: state.diagnosis,
	} : undefined;
}

describe("E5.3-A-R2.4.2: learning event & evidence course isolation", () => {
	it("F18: a math session writing a Python concept id via record_learning_event is refused", async () => {
		const env = await makeEnv();
		const pythonId = await seedPythonConcept(env);
		const beforeEvents = await loadEvents(env.learnerDir);
		const beforeProfile = await loadProfile(env.learnerDir);

		await expect(run(env, "record_learning_event",
			eventParams([pythonId], { event_type: "exercise_attempt" }), MATH_SESSION, "f18"))
			.rejects.toMatchObject({ code: "CONCEPT_COURSE_MISMATCH" });

		expect(await loadEvents(env.learnerDir)).toEqual(beforeEvents);
		expect(stateSnapshot(await loadProfile(env.learnerDir), pythonId)).toEqual(stateSnapshot(beforeProfile, pythonId));
	});

	it("F19: a cross-course exercise_attempt changes no target-course data or ledger", async () => {
		const env = await makeEnv();
		const pythonId = await seedPythonConcept(env);
		const before = stateSnapshot(await loadProfile(env.learnerDir), pythonId);
		const eventsBefore = await loadEvents(env.learnerDir);
		const misconceptionsBefore = (await loadProfile(env.learnerDir)).misconceptions;

		await expect(run(env, "record_learning_event", eventParams([pythonId]), MATH_SESSION, "f19"))
			.rejects.toMatchObject({ code: "CONCEPT_COURSE_MISMATCH" });

		const after = await loadProfile(env.learnerDir);
		expect(stateSnapshot(after, pythonId)).toEqual(before);
		expect(after.misconceptions).toEqual(misconceptionsBefore);
		expect(await loadEvents(env.learnerDir)).toEqual(eventsBefore);
	});

	it("F20: a same-course concept_explained creates a course-attributed concept from an empty profile", async () => {
		const env = await makeEnv();
		expect((await loadProfile(env.learnerDir)).knowledge_states).toHaveLength(0);

		await run(env, "record_learning_event", {
			event_type: "concept_explained",
			context: { concept_ids: [env.mathId] },
			payload: { topic: "变量" },
		}, MATH_SESSION, "f20");

		const profile = await loadProfile(env.learnerDir);
		const created = profile.knowledge_states.find((item) => item.concept_id === env.mathId);
		expect(created).toMatchObject({ course_id: env.math.course_id, concept_id: env.mathId });
		const event = (await loadEvents(env.learnerDir)).at(-1)!;
		expect(event.context.concept_ids).toEqual([env.mathId]);
		expect(event.context.session_id).toBe(MATH_SESSION);
		expect(event.course_id).toBe(env.math.course_id);
		// P0-02: the explanation must not leave an unclassified target behind,
		// so the same concept can be evidenced by its name immediately after.
		await run(env, "record_learning_evidence",
			evidenceParams("变量", { result: "correct", score: 1 }), MATH_SESSION, "f20_label");
		expect((await loadProfile(env.learnerDir)).knowledge_states).toHaveLength(1);
		const evidence = (await loadEvents(env.learnerDir)).at(-1)!;
		expect(evidence.evidence?.concept_id).toBe(env.mathId);
		expect(evidence.evidence?.course_id).toBe(env.math.course_id);
	});

	it("F21: explain, practice and then record evidence all succeed in one course", async () => {
		const env = await makeEnv();
		await run(env, "record_learning_event", {
			event_type: "concept_explained",
			context: { concept_ids: [env.mathId] },
			payload: { topic: "变量" },
		}, MATH_SESSION, "f21_explain");
		await run(env, "record_learning_event",
			eventParams([env.mathId], { payload: { result: "correct", score: 1 } }), MATH_SESSION, "f21_practice");
		const evidence = await run(env, "record_learning_evidence",
			evidenceParams(env.mathId, { result: "correct", score: 1 }), MATH_SESSION, "f21_evidence");
		expect(evidence.details).toMatchObject({ duplicate: false });

		const profile = await loadProfile(env.learnerDir);
		const state = profile.knowledge_states.find((item) => item.concept_id === env.mathId)!;
		expect(state.course_id).toBe(env.math.course_id);
		expect(state.evidence_ids.length).toBeGreaterThanOrEqual(3);
		const events = await loadEvents(env.learnerDir);
		expect(events).toHaveLength(3);
		expect(events.every((event) => event.context.concept_ids?.includes(env.mathId))).toBe(true);
		// Both the derived id and the display label must resolve to the same state.
		await run(env, "record_learning_evidence",
			evidenceParams("变量", { result: "correct", score: 1 }), MATH_SESSION, "f21_label");
		const afterLabel = await loadProfile(env.learnerDir);
		expect(afterLabel.knowledge_states.find((item) => item.concept_id === env.mathId)).toBeDefined();
		expect(afterLabel.knowledge_states).toHaveLength(1);
	});

	it("F22: an explanation alone does not raise mastery", async () => {
		const env = await makeEnv();
		await run(env, "record_learning_event", {
			event_type: "concept_explained",
			context: { concept_ids: [env.mathId] },
			payload: { topic: "变量" },
		}, MATH_SESSION, "f22");
		const state = (await loadProfile(env.learnerDir)).knowledge_states.find((item) => item.concept_id === env.mathId)!;
		expect(state.mastery).toBeCloseTo(0.05, 6);
	});

	it("F23: one illegal target in a multi-concept event rejects the whole event", async () => {
		const env = await makeEnv();
		const pythonId = await seedPythonConcept(env);
		const eventsBefore = await loadEvents(env.learnerDir);
		const statesBefore = (await loadProfile(env.learnerDir)).knowledge_states.length;

		await expect(run(env, "record_learning_event",
			eventParams([env.mathId, pythonId]), MATH_SESSION, "f23"))
			.rejects.toMatchObject({ code: "CONCEPT_COURSE_MISMATCH" });

		expect(await loadEvents(env.learnerDir)).toEqual(eventsBefore);
		const profile = await loadProfile(env.learnerDir);
		expect(profile.knowledge_states).toHaveLength(statesBefore);
		expect(profile.knowledge_states.find((item) => item.concept_id === env.mathId)).toBeUndefined();
	});

	it("F24: forged session_id / course_id claims cannot change the real attribution", async () => {
		const env = await makeEnv();
		const pythonId = await seedPythonConcept(env);
		await expect(run(env, "record_learning_event", {
			event_type: "concept_explained",
			context: { concept_ids: [pythonId], session_id: PY_SESSION, course_id: env.python.course_id },
			payload: { topic: "变量", course_id: env.python.course_id, session_id: PY_SESSION },
		}, MATH_SESSION, "f24_forged")).rejects.toMatchObject({ code: "CONCEPT_COURSE_MISMATCH" });
		expect(await loadEvents(env.learnerDir)).toHaveLength(1);

		// With a valid course-scoped label, forged claims are simply overwritten.
		await run(env, "record_learning_event", {
			event_type: "concept_explained",
			context: { concept_ids: ["变量"], session_id: PY_SESSION, course_id: env.python.course_id },
			payload: { topic: "变量", course_id: env.python.course_id },
		}, MATH_SESSION, "f24_real");
		const event = (await loadEvents(env.learnerDir)).at(-1)!;
		expect(event.context.session_id).toBe(MATH_SESSION);
		expect(event.course_id).toBe(env.math.course_id);
		const state = (await loadProfile(env.learnerDir)).knowledge_states.find((item) => item.concept_id === env.mathId)!;
		expect(state.course_id).toBe(env.math.course_id);
		expect((await loadProfile(env.learnerDir)).knowledge_states.find((item) => item.concept_id === pythonId)?.evidence_ids)
			.toHaveLength(2);
	});

	it("F25: unclassified, archived, unreadable and changed bindings refuse safely", async () => {
		// 1) unclassified session: a course-owned id is refused, historical
		//    unclassified data is never adopted by a course session.
		const env = await makeEnv();
		const pythonId = await seedPythonConcept(env);
		const unclassified = createLearnerTools(env.learnerDir, "default", () => true, undefined, undefined, {
			resolveSessionCourse: async () => ({ status: "unclassified" }),
		}).find((item) => item.name === "record_learning_event")!;
		await expect(unclassified.execute("call_f25_unclassified",
			eventParams([pythonId]) as never, undefined, undefined, env.ctx("s_legacy.jsonl")))
			.rejects.toMatchObject({ code: "CONCEPT_COURSE_MISMATCH" });
		const eventsBefore = (await loadEvents(env.learnerDir)).length;

		await unclassified.execute("call_f25_legacy", {
			event_type: "concept_explained",
			context: { concept_ids: ["变量"] },
			payload: { topic: "变量" },
		} as never, undefined, undefined, env.ctx("s_legacy.jsonl"));
		const legacyId = deriveConceptId("变量");
		const legacyState = (await loadProfile(env.learnerDir)).knowledge_states.find((item) => item.concept_id === legacyId)!;
		expect(legacyState.course_id).toBeUndefined();
		await expect(run(env, "record_learning_event", eventParams([legacyId]), MATH_SESSION, "f25_adopt"))
			.rejects.toMatchObject({ code: "CONCEPT_UNCLASSIFIED_TARGET" });
		expect(await loadEvents(env.learnerDir)).toHaveLength(eventsBefore + 1);

		// 2) archived course / resolution throws → unavailable.
		const archivedEnv = await makeEnv();
		await writeFile(join(archivedEnv.sessionDir, "s_archived.jsonl"), "", "utf8");
		const archived = await archivedEnv.courseStore.createCourse({ title: "归档课程" });
		await archivedEnv.courseStore.bindSession({ courseId: archived.course_id, sessionId: "s_archived.jsonl" });
		await archivedEnv.courseStore.archiveCourse(archived.course_id);
		await expect(run(archivedEnv, "record_learning_event", {
			event_type: "concept_explained",
			context: { concept_ids: ["变量"] },
			payload: { topic: "变量" },
		}, "s_archived.jsonl", "f25_archived")).rejects.toMatchObject({ code: "CONCEPT_SESSION_UNAVAILABLE" });
		expect(await loadEvents(archivedEnv.learnerDir)).toHaveLength(0);

		const throwingEnv = await makeEnv({ resolver: async () => { throw new Error("binding store unavailable"); } });
		await expect(run(throwingEnv, "record_learning_event", {
			event_type: "concept_explained",
			context: { concept_ids: ["变量"] },
			payload: { topic: "变量" },
		}, MATH_SESSION, "f25_throw")).rejects.toMatchObject({ code: "CONCEPT_SESSION_UNAVAILABLE" });
		expect(await loadEvents(throwingEnv.learnerDir)).toHaveLength(0);

		// 3) binding changes between the first read and commit.
		let calls = 0;
		const changingEnv = await makeEnv({
			resolver: async () => {
				calls += 1;
				return calls === 1
					? { status: "course", courseId: changingEnv.math.course_id }
					: { status: "course", courseId: changingEnv.python.course_id };
			},
		});
		await expect(run(changingEnv, "record_learning_event", {
			event_type: "concept_explained",
			context: { concept_ids: ["变量"] },
			payload: { topic: "变量" },
		}, MATH_SESSION, "f25_changed")).rejects.toMatchObject({ code: "CONCEPT_SESSION_CHANGED" });
		expect(await loadEvents(changingEnv.learnerDir)).toHaveLength(0);
	});

	it("F26: course attribution survives a projection rebuild and a process restart", async () => {
		const env = await makeEnv();
		await run(env, "record_learning_event", {
			event_type: "concept_explained",
			context: { concept_ids: ["变量"] },
			payload: { topic: "变量" },
		}, MATH_SESSION, "f26_explain");
		await run(env, "record_learning_evidence",
			evidenceParams("变量", { result: "correct", score: 1 }), MATH_SESSION, "f26_evidence");
		const before = stateSnapshot(await loadProfile(env.learnerDir), env.mathId)!;
		expect(before.course_id).toBe(env.math.course_id);

		await rebuildLearnerProjection(env.learnerDir);
		const rebuilt = stateSnapshot(await loadProfile(env.learnerDir), env.mathId)!;
		expect(rebuilt.course_id).toBe(env.math.course_id);
		expect(rebuilt.mastery).toBeCloseTo(before.mastery, 6);

		const restartedDir = await freshDir();
		await cp(env.learnerDir, restartedDir, { recursive: true });
		const restarted = stateSnapshot(await loadProfile(restartedDir), env.mathId)!;
		expect(restarted.course_id).toBe(env.math.course_id);
		expect(restarted.mastery).toBeCloseTo(rebuilt.mastery, 6);
		expect((await loadProfile(restartedDir)).knowledge_states).toHaveLength(1);
	});

	it("F27: an incorrect practice attempt never earns the fixed mastery reward", async () => {
		const env = await makeEnv();
		await run(env, "record_learning_event", {
			event_type: "concept_explained",
			context: { concept_ids: ["变量"] },
			payload: { topic: "变量" },
		}, MATH_SESSION, "f27_explain");
		await run(env, "record_learning_event", eventParams(["变量"]), MATH_SESSION, "f27_incorrect");
		const state = (await loadProfile(env.learnerDir)).knowledge_states.find((item) => item.concept_id === env.mathId)!;
		expect(state.mastery).toBeLessThanOrEqual(0.05);
		expect(state.mastery).not.toBeCloseTo(0.08, 4);
	});

	it("F28: one answer is never scored through two paths", async () => {
		const direct = await makeEnv();
		await run(direct, "record_learning_event", {
			event_type: "concept_explained",
			context: { concept_ids: ["变量"] },
			payload: { topic: "变量" },
		}, MATH_SESSION, "f28a_explain");
		await run(direct, "record_learning_evidence",
			evidenceParams("变量", { result: "incorrect", score: 0.23 }), MATH_SESSION, "f28a_evidence");
		const masteryDirect = (await loadProfile(direct.learnerDir)).knowledge_states.find((item) => item.concept_id === direct.mathId)!.mastery;

		const combined = await makeEnv();
		await run(combined, "record_learning_event", {
			event_type: "concept_explained",
			context: { concept_ids: ["变量"] },
			payload: { topic: "变量" },
		}, MATH_SESSION, "f28b_explain");
		// The same answer recorded as a practice event AND as formal evidence.
		await run(combined, "record_learning_event", eventParams(["变量"]), MATH_SESSION, "f28b_attempt");
		await run(combined, "record_learning_evidence",
			evidenceParams("变量", { result: "incorrect", score: 0.23 }), MATH_SESSION, "f28b_evidence");
		const masteryCombined = (await loadProfile(combined.learnerDir)).knowledge_states.find((item) => item.concept_id === combined.mathId)!.mastery;

		expect(masteryCombined).toBeCloseTo(masteryDirect, 6);
		expect(masteryCombined).not.toBeCloseTo(masteryDirect + 0.03, 4);
	});

	it("F29: real registerLearningExtension + CourseStore + bindings drive the tool combination end-to-end", async () => {
		const env = await makeRealExtensionEnv();
		expect(env.tools.some((item) => item.name === "record_learning_event")).toBe(true);
		expect(env.tools.some((item) => item.name === "record_learning_evidence")).toBe(true);
		expect((await loadProfile(env.learnerDir)).knowledge_states).toHaveLength(0);

		// Python owns 「变量」 via real evidence.
		await run(env, "record_learning_evidence",
			evidenceParams("变量", { result: "correct", score: 1 }), PY_SESSION, "f29_python");
		const pythonState = (await loadProfile(env.learnerDir)).knowledge_states.find((item) => item.course_id === env.python.course_id)!;
		expect(pythonState.concept_id).toBe(env.pythonId);

		// A math session explaining the same label gets a different, course-owned id.
		await run(env, "record_learning_event", {
			event_type: "concept_explained",
			context: { concept_ids: ["变量"] },
			payload: { topic: "变量" },
		}, MATH_SESSION, "f29_math_explain");
		// Cross-course event is refused by the registered tool too.
		await expect(run(env, "record_learning_event", eventParams([env.pythonId]), MATH_SESSION, "f29_cross"))
			.rejects.toMatchObject({ code: "CONCEPT_COURSE_MISMATCH" });
		await run(env, "record_learning_evidence",
			evidenceParams("变量", { result: "correct", score: 1 }), MATH_SESSION, "f29_math_evidence");

		const profile = await loadProfile(env.learnerDir);
		expect(profile.knowledge_states).toHaveLength(2);
		expect(profile.knowledge_states.map((item) => item.course_id).sort())
			.toEqual([env.math.course_id, env.python.course_id].sort());
		const mathEventIds = new Set((await loadEvents(env.learnerDir))
			.filter((event) => (event.evidence?.course_id ?? event.course_id) === env.math.course_id)
			.flatMap((event) => [event.event_id, event.evidence?.evidence_id].filter(Boolean)));
		expect(profile.knowledge_states.find((item) => item.concept_id === env.pythonId)!.evidence_ids
			.every((id) => !mathEventIds.has(id))).toBe(true);
		const events = await loadEvents(env.learnerDir);
		expect(events).toHaveLength(3);
		expect(events.map((event) => (event.evidence?.course_id ?? (event as { course_id?: string }).course_id)))
			.toEqual([env.python.course_id, env.math.course_id, env.math.course_id]);
	});

	it("Alpha.5: identical misconception text in both courses stays independent after a Python mistake and replay", async () => {
		const env = await makeRealExtensionEnv();
		const mistake = () => eventParams(["变量"], {
			derived_signals: { misconception_candidates: ["认为变量的值不能变化"] },
		});
		await run(env, "record_learning_event", mistake(), MATH_SESSION, "a5_math_event");
		await run(env, "record_learning_evidence", evidenceParams("变量"), MATH_SESSION, "a5_math_grade");
		const baseline = await loadProfile(env.learnerDir);
		const math = baseline.misconceptions.filter(m => m.concept_id === env.mathId);
		expect(math).toHaveLength(1);
		expect(math[0].evidence_ids.length).toBeGreaterThan(0);
		const before = stateSnapshot(baseline, env.mathId);
		expect(before?.course_id).toBe(env.math.course_id);

		await run(env, "record_learning_event", mistake(), PY_SESSION, "a5_py_event");
		await run(env, "record_learning_evidence", evidenceParams("变量", { result: "incorrect", score: 0 }),
			PY_SESSION, "a5_py_grade");
		const check = async () => {
			const profile = await loadProfile(env.learnerDir);
			// Projection rebuild folds events and derived legacy evidence in
			// different passes. Compare every ID including duplicates, ignoring order.
			const current = stateSnapshot(profile, env.mathId)!;
			expect({ ...current, evidence_ids: current.evidence_ids.slice().sort() })
				.toEqual({ ...before, evidence_ids: before!.evidence_ids.slice().sort() });
			expect(profile.misconceptions.filter(m => m.concept_id === env.mathId)).toEqual(math);
			const py = profile.misconceptions.filter(m => m.concept_id === env.pythonId);
			expect(py).toHaveLength(1);
			expect(py[0].misconception_id).not.toBe(math[0].misconception_id);
			expect(py[0].evidence_ids.length).toBeGreaterThan(0);
			expect(py[0].evidence_ids.some(id => math[0].evidence_ids.includes(id))).toBe(false);
		};
		await check();
		await rebuildLearnerProjection(env.learnerDir);
		await check();
	});

	it("LearnSpace rehearsal: a synthetic L1 snapshot relocated to a new root preserves both course bindings and non-empty misconceptions", async () => {
		// Only freshDir fixtures are involved. This tests data portability, not
		// the installer or a production migration. No source discovery or merge.
		const env = await makeRealExtensionEnv();
		const plan = await env.courseStore.createPlan(env.math.course_id, { title: "数学变量验收计划" });
		for (const [session, suffix] of [[MATH_SESSION, "math"], [PY_SESSION, "python"]] as const) {
			await run(env, "record_learning_event", eventParams(["变量"], {
				derived_signals: { misconception_candidates: ["变量的值不能变化"] },
			}), session, "relocate_event_" + suffix);
			await run(env, "record_learning_evidence", evidenceParams("变量", session === PY_SESSION
				? { result: "incorrect", score: 0 } : { result: "correct", score: 1 }), session, "relocate_grade_" + suffix);
		}
		const original = await loadProfile(env.learnerDir);
		const events = await loadEvents(env.learnerDir);
		const courses = await env.courseStore.readState();
		expect(original.knowledge_states).toHaveLength(2);
		expect(original.misconceptions).toHaveLength(2);
		expect(events).toHaveLength(4);
		await env.courseStore.close();

		const destination = join(await freshDir(), "中文 空格", "LearnSpace", "data");
		await mkdir(destination, { recursive: true });
		// Only the three generated fixture subtrees are eligible. Runtime locks
		// must never be used as a new owner's identity.
		for (const name of ["courses", "sessions", "learner"]) {
			await cp(join(env.dir, "data", name), join(destination, name), {
				recursive: true, force: false, errorOnExist: true,
				filter: source => basename(source) !== ".writer.lock",
			});
		}
		const next = new CourseStore({ dataDir: destination });
		const learner = join(destination, "learner");
		try {
			expect(await next.readState()).toEqual(courses);
			expect(await next.getPlan(env.math.course_id, plan.plan_id)).toEqual(plan);
			for (const [session, expected] of [[MATH_SESSION, env.math], [PY_SESSION, env.python]] as const) {
				const binding = await resolveCourseContext(next, session);
				expect(binding).toMatchObject({ status: "course", courseId: expected.course_id });
				expect(existsSync(join(destination, "sessions", session))).toBe(true);
			}
			expect(await loadEvents(learner)).toEqual(events);
			const loaded = await loadProfile(learner);
			expect(loaded.knowledge_states).toEqual(original.knowledge_states);
			expect(loaded.misconceptions).toEqual(original.misconceptions);
			// A new write in the rehearsal copy must leave the original untouched.
			await next.createCourse({ title: "仅在副本中创建" });
			expect(await next.listCourses()).toHaveLength(3);
			expect(await env.courseStore.readState()).toEqual(courses);
			expect(await loadEvents(env.learnerDir)).toEqual(events);
		} finally {
			await next.close();
		}
	});

	it("F30: two same-name concepts complete explain → practice → grading → evidence → profile → restart independently", async () => {
		const env = await makeRealExtensionEnv();
		const snapshot = async () => {
			const profile = await loadProfile(env.learnerDir);
			return {
				python: stateSnapshot(profile, env.pythonId),
				math: stateSnapshot(profile, env.mathId),
				states: profile.knowledge_states.length,
			};
		};

		for (const [course, session, label] of [
			["python", PY_SESSION, "Python 变量"],
			["math", MATH_SESSION, "数学变量"],
		] as const) {
			const before = await snapshot();
			const other = course === "python" ? "math" : "python";
			await run(env, "record_learning_event", {
				event_type: "concept_explained",
				context: { concept_ids: ["变量"] },
				payload: { topic: label },
			}, session, `f30_${course}_explain`);
			await run(env, "record_learning_event",
				eventParams(["变量"], { payload: { result: "correct", score: 0.95 } }), session, `f30_${course}_practice`);
			await run(env, "record_learning_evidence",
				evidenceParams("变量", { result: "correct", score: 0.95 }), session, `f30_${course}_grading`);
			await run(env, "record_learning_evidence",
				evidenceParams("变量", { result: "incorrect", score: 0.2 }), session, `f30_${course}_evidence`);
			const after = await snapshot();
			expect(after.states).toBe(course === "python" ? 1 : 2);
			expect(after[other]).toEqual(before[other]);
			expect(after[course]!.course_id).toBe(course === "python" ? env.python.course_id : env.math.course_id);
		}

		await rebuildLearnerProjection(env.learnerDir);
		const rebuilt = await snapshot();
		const restartedDir = await freshDir();
		await cp(env.learnerDir, restartedDir, { recursive: true });
		const restarted = await loadProfile(restartedDir);
		expect(restarted.knowledge_states).toHaveLength(2);
		expect(restarted.knowledge_states.find((item) => item.concept_id === env.pythonId)?.course_id).toBe(env.python.course_id);
		expect(restarted.knowledge_states.find((item) => item.concept_id === env.mathId)?.course_id).toBe(env.math.course_id);
		expect(restarted.knowledge_states.find((item) => item.concept_id === env.pythonId)?.mastery)
			.toBeCloseTo(rebuilt.python!.mastery, 6);
		expect(restarted.knowledge_states.find((item) => item.concept_id === env.mathId)?.mastery)
			.toBeCloseTo(rebuilt.math!.mastery, 6);
	});
});

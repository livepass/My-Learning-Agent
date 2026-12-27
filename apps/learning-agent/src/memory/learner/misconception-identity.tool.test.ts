import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

import { createLearnerTools, type SessionCourseScope } from "./learner-tools.js";
import { createLearningEvent } from "./types.js";
import { loadEvents, loadProfile, mutateProfile, recordEventAndUpdateProfile } from "./profile-store.js";
import type { KnowledgeState, LearningEvent } from "./types.js";

/**
 * E5.2-B0-Final F01 — the real tool execution path.
 *
 * Every call goes through `record_learning_evidence` with a runtime context
 * (`ctx.sessionManager`), exactly like the agent does; the model's own
 * `session_id` / any extra course claim must not decide the scope.
 */

let dirs: string[] = [];

beforeEach(() => {
	dirs = [];
});

afterEach(async () => {
	await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function freshDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "e52b0f-tool-"));
	dirs.push(dir);
	return dir;
}

function state(overrides: Partial<KnowledgeState>): KnowledgeState {
	return {
		concept_id: "concept_a",
		concept_name: "英语同义替换",
		domain: "english",
		course_id: "course_a",
		mastery: 0.4,
		confidence: 0.5,
		stability: 0.2,
		evidence_ids: [],
		diagnosis: "",
		next_actions: [],
		origin: "derived",
		state_label: "misconception",
		...overrides,
	};
}

const D = "混淆两个概念的适用条件";

function candidate(conceptId: string): LearningEvent {
	return createLearningEvent(
		"default",
		"concept_explained",
		{ concept_ids: [conceptId], session_id: `s_${conceptId}` },
		{ concept: conceptId },
		{ misconception_candidates: [D] },
	);
}

async function seed(dir: string): Promise<{ a: string; b: string }> {
	await mutateProfile(dir, (profile) => {
		profile.knowledge_states = [
			state({ concept_id: "concept_a", course_id: "course_a" }),
			state({ concept_id: "concept_b", concept_name: "Python 作用域", domain: "python", course_id: "course_b" }),
		];
		profile.misconceptions = [];
	});
	await recordEventAndUpdateProfile(dir, candidate("concept_a"));
	await recordEventAndUpdateProfile(dir, candidate("concept_b"));
	const profile = await loadProfile(dir);
	return {
		a: profile.misconceptions.find((item) => item.concept_id === "concept_a")!.misconception_id,
		b: profile.misconceptions.find((item) => item.concept_id === "concept_b")!.misconception_id,
	};
}

function tool(dir: string, resolve: (sessionId: string) => Promise<SessionCourseScope>, enabled = () => true) {
	const tools = createLearnerTools(dir, "default", enabled, undefined, undefined, { resolveSessionCourse: resolve });
	return tools.find((item) => item.name === "record_learning_evidence")!;
}

function ctx(session = "s1.jsonl") {
	return { sessionManager: { getSessionFile: () => `/tmp/${session}` } } as never;
}

function params(overrides: Record<string, unknown> = {}) {
	return {
		concept_id: "concept_a",
		kind: "application",
		result: "correct",
		evaluator: "rubric",
		evaluator_confidence: 0.9,
		...overrides,
	};
}

async function eventsCount(dir: string): Promise<number> {
	return (await loadEvents(dir)).length;
}

describe("E5.2-B0-Final F01: session course scope for agent evidence", () => {
	it("BF01: a course-A session may link a course-A misconception", async () => {
		const dir = await freshDir();
		const ids = await seed(dir);
		const before = await eventsCount(dir);
		const result = await tool(dir, async () => ({ status: "course", courseId: "course_a" }))
			.execute("c1", params({ misconception_id: ids.a }), undefined, undefined, ctx());
		expect(result.details).toMatchObject({ duplicate: false });
		expect(await eventsCount(dir)).toBe(before + 1);
		const event = (await loadEvents(dir)).at(-1)!;
		expect(event.evidence?.course_id).toBe("course_a");
		expect(event.evidence?.session_id).toBe("s1.jsonl");
		expect((await loadProfile(dir)).misconceptions.find((item) => item.concept_id === "concept_a")?.status).toBe("repairing");
	});

	it("BF02: a course-A session may not link a course-B misconception", async () => {
		const dir = await freshDir();
		const ids = await seed(dir);
		const before = await eventsCount(dir);
		await expect(tool(dir, async () => ({ status: "course", courseId: "course_a" }))
			.execute("c1", params({ concept_id: "concept_b", misconception_id: ids.b }), undefined, undefined, ctx()))
			.rejects.toMatchObject({ code: "MISCONCEPTION_COURSE_MISMATCH" });
		expect(await eventsCount(dir)).toBe(before);
	});

	it("BF03: a model-declared session id does not replace the executing session", async () => {
		const dir = await freshDir();
		const ids = await seed(dir);
		const seen: string[] = [];
		await tool(dir, async (sessionId) => {
			seen.push(sessionId);
			return { status: "course", courseId: "course_a" };
		}).execute("c1", params({ misconception_id: ids.a, session_id: "s_forged.jsonl" }), undefined, undefined, ctx("s1.jsonl"));
		expect(seen).toEqual(["s1.jsonl", "s1.jsonl"]);
		const event = (await loadEvents(dir)).at(-1)!;
		expect(event.evidence?.session_id).toBe("s1.jsonl");
		expect(event.context.session_id).toBe("s1.jsonl");
	});

	it("BF04: an extra course claim in the parameters enlarges nothing", async () => {
		const dir = await freshDir();
		const ids = await seed(dir);
		await tool(dir, async () => ({ status: "course", courseId: "course_a" }))
			.execute("c1", params({ misconception_id: ids.a, course_id: "course_b" }), undefined, undefined, ctx());
		const event = (await loadEvents(dir)).at(-1)!;
		expect(event.evidence?.course_id).toBe("course_a");
	});

	it("BF05: an unbound session cannot link a course misconception", async () => {
		const dir = await freshDir();
		const ids = await seed(dir);
		const before = await eventsCount(dir);
		await expect(tool(dir, async () => ({ status: "unclassified" }))
			.execute("c1", params({ misconception_id: ids.a }), undefined, undefined, ctx()))
			.rejects.toMatchObject({ code: "MISCONCEPTION_COURSE_REQUIRED" });
		expect(await eventsCount(dir)).toBe(before);
	});

	it("BF06: an unreadable binding or a missing session fails closed", async () => {
		const dir = await freshDir();
		const ids = await seed(dir);
		const before = await eventsCount(dir);
		await expect(tool(dir, async () => ({ status: "unavailable" }))
			.execute("c1", params({ misconception_id: ids.a }), undefined, undefined, ctx()))
			.rejects.toMatchObject({ code: "MISCONCEPTION_SESSION_UNAVAILABLE" });
		await expect(tool(dir, async () => ({ status: "course", courseId: "course_a" }))
			.execute("c1", params({ misconception_id: ids.a }), undefined, undefined, {} as never))
			.rejects.toMatchObject({ code: "MISCONCEPTION_SESSION_REQUIRED" });
		expect(await eventsCount(dir)).toBe(before);
	});

	it("BF07: a binding that changed during the call rejects the link", async () => {
		const dir = await freshDir();
		const ids = await seed(dir);
		const before = await eventsCount(dir);
		let calls = 0;
		await expect(tool(dir, async () => {
			calls += 1;
			return calls === 1
				? { status: "course", courseId: "course_a" }
				: { status: "course", courseId: "course_b" };
		}).execute("c1", params({ misconception_id: ids.a }), undefined, undefined, ctx()))
			.rejects.toMatchObject({ code: "MISCONCEPTION_SESSION_CHANGED" });
		expect(await eventsCount(dir)).toBe(before);
	});

	it("BF08: a disabled capability writes nothing", async () => {
		const dir = await freshDir();
		const ids = await seed(dir);
		const before = await eventsCount(dir);
		const result = await tool(dir, async () => ({ status: "course", courseId: "course_a" }), () => false)
			.execute("c1", params({ misconception_id: ids.a }), undefined, undefined, ctx());
		expect(result.details).toMatchObject({ disabled: true });
		expect(await eventsCount(dir)).toBe(before);
	});

	it("BF09: ordinary evidence without a misconception id keeps working and gains the session's course", async () => {
		const dir = await freshDir();
		await seed(dir);
		const before = await eventsCount(dir);
		await tool(dir, async () => ({ status: "course", courseId: "course_a" }))
			.execute("c1", params(), undefined, undefined, ctx());
		expect(await eventsCount(dir)).toBe(before + 1);
		const event = (await loadEvents(dir)).at(-1)!;
		expect(event.evidence?.misconception_id).toBeUndefined();
		expect(event.evidence?.course_id).toBe("course_a");
		expect(event.evidence?.session_id).toBe("s1.jsonl");
	});

	it("BF10: a legal retry stays idempotent", async () => {
		const dir = await freshDir();
		const ids = await seed(dir);
		const before = await eventsCount(dir);
		const execute = tool(dir, async () => ({ status: "course", courseId: "course_a" }));
		const body = params({ misconception_id: ids.a, dedupe_key: "dedupe_tool" });
		const first = await execute.execute("c1", body, undefined, undefined, ctx());
		expect(first.details).toMatchObject({ duplicate: false });
		const retry = await execute.execute("c2", body, undefined, undefined, ctx());
		expect(retry.details).toMatchObject({ duplicate: true });
		expect(await eventsCount(dir)).toBe(before + 1);
	});
});

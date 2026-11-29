import { describe, expect, it } from "vitest";
import {
	LearningActionIntentError,
	actionSessionCourseMatches,
	formatActionContextForModel,
	parseLearningActionIntent,
	resolveLearningAction,
	type LearningActionIntent,
} from "./action-context.js";
import type { Course } from "../courses/types.js";
import type { CourseStore } from "../courses/course-store.js";
import type { KnowledgeState, LearnerProfile, Misconception } from "../memory/learner/types.js";

/**
 * E5.1 — the action intent is a claim; this file pins what the server does with
 * it. Every test drives the real rule layer (`recommendNextLearningActions`)
 * rather than a mock, so "stale" means the stored state genuinely no longer
 * matches the card that was clicked.
 */

const NOW = new Date("2026-11-29T08:00:00.000Z");

function state(overrides: Partial<KnowledgeState> = {}): KnowledgeState {
	return {
		concept_id: "concept_aaaabbbbcccc",
		concept_name: "significant 与 important 的语境区别",
		domain: "english",
		course_id: "course_english",
		mastery: 0.4,
		confidence: 0.5,
		stability: 0.2,
		evidence_ids: ["ev_1"],
		diagnosis: "证据不足",
		next_actions: ["继续练习"],
		origin: "derived",
		state_label: "fragile",
		retrieval_count: 1,
		exposure_count: 1,
		last_result: "partial",
		...overrides,
	};
}

function profile(states: KnowledgeState[], misconceptions: Misconception[] = []): LearnerProfile {
	return {
		learner_id: "learner_test",
		version: 7,
		updated_at: NOW.toISOString(),
		goals: [],
		knowledge_states: states,
		misconceptions,
		preferences: { explanation_style: [], practice_style: [], feedback_tone: [], avoid: [] },
		profile_summary: "",
	};
}

function misconception(overrides: Partial<Misconception> = {}): Misconception {
	return {
		misconception_id: "misc_1",
		concept_id: "concept_aaaabbbbcccc",
		description: "把 significant 当成 important 的同义强调，忽略统计显著性语境",
		status: "active",
		severity: 0.8,
		confidence: 0.6,
		first_seen_at: "2026-11-01T00:00:00.000Z",
		last_seen_at: "2026-11-20T00:00:00.000Z",
		evidence_ids: ["ev_1"],
		repair_strategy: "对比语境",
		...overrides,
	};
}

function course(overrides: Partial<Course> = {}): Course {
	return {
		course_id: "course_english",
		title: "英语同义替换",
		description: "",
		status: "in_progress",
		created_at: "2026-11-01T00:00:00.000Z",
		updated_at: "2026-11-20T00:00:00.000Z",
		...overrides,
	};
}

function storeOf(courses: Course[] = [course()], options: { throws?: boolean } = {}): CourseStore {
	return {
		getCourse: async (id: string) => {
			if (options.throws) throw new Error("course store unavailable");
			return courses.find((item) => item.course_id === id);
		},
	} as unknown as CourseStore;
}

function intent(overrides: Partial<LearningActionIntent> = {}): LearningActionIntent {
	return {
		concept_id: "concept_aaaabbbbcccc",
		action: "practice",
		reason_code: "fragile_evidence",
		course_id: "course_english",
		...overrides,
	};
}

async function resolve(
	overrides: Partial<LearningActionIntent> = {},
	options: {
		states?: KnowledgeState[];
		misconceptions?: Misconception[];
		courses?: Course[];
		storeThrows?: boolean;
	} = {},
) {
	return resolveLearningAction({
		profile: profile(options.states ?? [state()], options.misconceptions),
		courseStore: storeOf(options.courses, { throws: options.storeThrows }),
		now: NOW,
	}, intent(overrides));
}

describe("parseLearningActionIntent", () => {
	it("accepts the documented shape and keeps the claimed snapshot time", () => {
		const parsed = parseLearningActionIntent({
			concept_id: "concept_aaaabbbbcccc",
			action: "learn",
			reason_code: "active_misconception",
			course_id: "course_english",
			as_of: NOW.toISOString(),
		});
		expect(parsed).toEqual({
			concept_id: "concept_aaaabbbbcccc",
			action: "learn",
			reason_code: "active_misconception",
			course_id: "course_english",
			as_of: NOW.toISOString(),
		});
	});

	it("accepts a derived concept id (a hash is a legitimate identity here)", () => {
		expect(parseLearningActionIntent({
			concept_id: "concept_0123456789ab",
			action: "diagnose",
			reason_code: "learning_needs_diagnosis",
		}).concept_id).toBe("concept_0123456789ab");
	});

	it("rejects an action that does not belong to its reason", () => {
		expect(() => parseLearningActionIntent({
			concept_id: "concept_aaaabbbbcccc",
			action: "learn",
			reason_code: "review_due",
		})).toThrow(LearningActionIntentError);
	});

	it("rejects unknown fields, bad identifiers and an invalid as_of", () => {
		expect(() => parseLearningActionIntent({
			concept_id: "concept_aaaabbbbcccc", action: "practice", reason_code: "fragile_evidence", mastery: 0.9,
		})).toThrow(/未知字段/);
		expect(() => parseLearningActionIntent({
			concept_id: "../etc", action: "practice", reason_code: "fragile_evidence",
		})).toThrow(/concept_id/);
		expect(() => parseLearningActionIntent({
			concept_id: "concept_aaaabbbbcccc", action: "practice", reason_code: "fragile_evidence",
			course_id: "course english",
		})).toThrow(/course_id/);
		expect(() => parseLearningActionIntent({
			concept_id: "concept_aaaabbbbcccc", action: "practice", reason_code: "fragile_evidence",
			as_of: "yesterday",
		})).toThrow(/as_of/);
	});
});

describe("resolveLearningAction — freshness", () => {
	it("returns the stored course, concept and current recommendation for a matching card", async () => {
		const result = await resolve();
		expect(result.status).toBe("ok");
		if (result.status !== "ok") return;
		expect(result.course).toMatchObject({ course_id: "course_english", title: "英语同义替换", status: "in_progress" });
		expect(result.concept).toMatchObject({
			concept_id: "concept_aaaabbbbcccc",
			name: "significant 与 important 的语境区别",
			name_available: true,
			course_id: "course_english",
		});
		expect(result.recommendation).toMatchObject({
			action: "practice",
			reason_code: "fragile_evidence",
			course_id: "course_english",
			suggested_kind: "application",
		});
	});

	it("refuses a card whose rule no longer fires at the server's instant", async () => {
		const result = await resolve(
			{ action: "practice", reason_code: "fragile_evidence" },
			{ states: [state({ state_label: "stable", successful_transfer_count: 2 })] },
		);
		expect(result.status).toBe("stale");
		if (result.status !== "stale") return;
		expect(result.code).toBe("recommendation_changed");
		expect(result.current).toMatchObject({ action: "transfer", reason_code: "stable_transfer" });
	});

	it("reports a concept that has no actionable rule left", async () => {
		const result = await resolve({}, {
			states: [state({ state_label: undefined, evidence_ids: [], retrieval_count: 0, exposure_count: 0, origin: "legacy" })],
		});
		expect(result.status).toBe("stale");
		if (result.status !== "stale") return;
		expect(result.code).toBe("no_recommendation");
	});

	it("reports a concept that is not in the profile at all", async () => {
		const result = await resolve({}, { states: [] });
		expect(result).toMatchObject({ status: "rejected", code: "concept_not_found" });
	});

	it("does not let a review card through when the due date moved", async () => {
		const due = state({
			state_label: "review_due",
			review_due_at: "2026-11-20T00:00:00.000Z",
		});
		const ok = await resolve({ action: "review", reason_code: "review_due" }, { states: [due] });
		expect(ok.status).toBe("ok");

		const future = state({
			state_label: "review_due",
			review_due_at: "2026-12-20T00:00:00.000Z",
		});
		const stale = await resolve({ action: "review", reason_code: "review_due" }, { states: [future] });
		expect(stale.status).toBe("stale");
		if (stale.status !== "stale") return;
		// Not due is not "due review"; the stored state is still fragile.
		expect(stale.current?.action).not.toBe("review");
	});
});

describe("resolveLearningAction — course identity", () => {
	it("refuses a missing course claim for a course-owned state", async () => {
		const result = await resolve({ course_id: undefined });
		expect(result).toMatchObject({ status: "rejected", code: "course_required" });
	});

	it("refuses a different course id without rewriting the state", async () => {
		const result = await resolve({ course_id: "course_math" }, { courses: [course(), course({ course_id: "course_math" })] });
		expect(result).toMatchObject({ status: "rejected", code: "concept_course_mismatch" });
		if (result.status === "rejected") {
			expect(result.concept).toMatchObject({ course_id: "course_english" });
		}
	});

	it("keeps a legacy unclassified state unclassified and only runs in an explicitly chosen course", async () => {
		const legacy = state({ course_id: undefined });
		const unclassified = await resolve({ course_id: undefined }, { states: [legacy] });
		expect(unclassified.status).toBe("ok");
		if (unclassified.status === "ok") {
			expect(unclassified.course).toBeNull();
			expect(unclassified.concept.course_id).toBeNull();
			expect(unclassified.unclassified).toBe(true);
			expect(formatActionContextForModel(unclassified)).toContain("未归类");
		}

		const chosen = await resolve({ course_id: "course_english" }, { states: [legacy] });
		expect(chosen.status).toBe("ok");
		if (chosen.status === "ok") {
			// The execution course is the learner's choice; the state's own
			// ownership is untouched.
			expect(chosen.course?.course_id).toBe("course_english");
			expect(chosen.concept.course_id).toBeNull();
			expect(chosen.unclassified).toBe(true);
			expect(formatActionContextForModel(chosen)).toContain("不会改变它的课程归属");
		}
	});

	it("refuses every non in-progress course status with the matching reason", async () => {
		for (const status of ["archived", "paused", "completed"] as const) {
			const result = await resolve({}, { courses: [course({ status })] });
			expect(result, status).toMatchObject({ status: "rejected", code: "course_not_active" });
			if (result.status === "rejected") expect(result.course?.status).toBe(status);
		}
	});

	it("refuses a course that no longer exists", async () => {
		const result = await resolve({}, { courses: [] });
		expect(result).toMatchObject({ status: "rejected", code: "course_not_found" });
	});

	it("fails closed when the course store cannot be read", async () => {
		const result = await resolve({}, { storeThrows: true });
		expect(result).toMatchObject({ status: "rejected", code: "course_unavailable" });
	});

	it("matches a chat turn only to a session bound to the same course", async () => {
		const result = await resolve();
		expect(result.status).toBe("ok");
		if (result.status !== "ok") return;
		expect(actionSessionCourseMatches(result, "course_english")).toBe(true);
		expect(actionSessionCourseMatches(result, "course_math")).toBe(false);
		expect(actionSessionCourseMatches(result, null)).toBe(false);
	});
});

describe("formatActionContextForModel", () => {
	it("carries the course, concept and misconception into the model block", async () => {
		const result = await resolve({ action: "learn", reason_code: "active_misconception" }, {
			states: [state({ state_label: "misconception" })],
			misconceptions: [misconception()],
		});
		expect(result.status).toBe("ok");
		if (result.status !== "ok") return;
		const text = formatActionContextForModel(result);
		expect(text).toContain("英语同义替换");
		expect(text).toContain("significant 与 important 的语境区别");
		expect(text).toContain("把 significant 当成 important 的同义强调");
		expect(text).toContain("反例");
		expect(text).toContain("讲解和对话本身不等于掌握");
		// No private material: the block is built from the profile, not from B2.
		expect(text).not.toContain("reference_answer");
		expect(text).not.toContain("rubric");
	});

	it("says there is no misconception instead of inventing one", async () => {
		const result = await resolve();
		expect(result.status).toBe("ok");
		if (result.status !== "ok") return;
		const text = formatActionContextForModel(result);
		expect(text).toContain("没有该知识点的活跃误区记录");
	});

	it("orders misconceptions by severity and clips the list", async () => {
		const many = [
			misconception({ misconception_id: "m_1", description: "低严重度", severity: 0.2 }),
			misconception({ misconception_id: "m_2", description: "高严重度", severity: 0.9 }),
			misconception({ misconception_id: "m_3", description: "中严重度", severity: 0.6 }),
			misconception({ misconception_id: "m_4", description: "不应出现", severity: 0.1 }),
		];
		const result = await resolve({ action: "learn", reason_code: "active_misconception" }, {
			states: [state({ state_label: "misconception" })],
			misconceptions: many,
		});
		expect(result.status).toBe("ok");
		if (result.status !== "ok") return;
		expect(result.misconceptions.map((item) => item.misconception_id)).toEqual(["m_2", "m_3", "m_1"]);
	});
});

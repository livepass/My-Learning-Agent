import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TodayPage } from "./TodayPage.js";
import { learnerStore } from "../../stores/learner-store.js";
import { sessionsStore } from "../../stores/sessions-store.js";
import { coursesStore } from "../../stores/courses-store.js";
import type { CourseSummary } from "../../api/courses.js";
import type { RecommendationSnapshot } from "../../types/learner.js";

/**
 * E5.1 — the Today page is the main recommendation entry. A click must carry
 * the course, concept, action and reason into the target page instead of a bare
 * navigation, and the card must name the course it belongs to.
 */

const api = vi.hoisted(() => ({
	getLearnerProfile: vi.fn(),
	getLearningRecommendations: vi.fn(),
}));
vi.mock("../../api/learner.js", async () => {
	const actual = await vi.importActual<typeof import("../../api/learner.js")>("../../api/learner.js");
	return { ...actual, ...api };
});

const coursesApi = vi.hoisted(() => ({ listCourses: vi.fn() }));
vi.mock("../../api/courses.js", async () => {
	const actual = await vi.importActual<typeof import("../../api/courses.js")>("../../api/courses.js");
	return { ...actual, ...coursesApi };
});

const nav = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock("../shell/navigation.js", () => ({ navigate: nav.navigate }));

function courseSummary(id: string, title: string): CourseSummary {
	return {
		course_id: id,
		title,
		description: "",
		status: "in_progress",
		created_at: "2026-11-01T00:00:00.000Z",
		updated_at: "2026-11-01T00:00:00.000Z",
		counts: { goals: 0, plans: 0, tasks: 0, sessions: 0, sources: 0 },
	};
}

const profile = () => ({
	learner_id: "default",
	version: 3,
	updated_at: "2026-11-03T00:00:00.000Z",
	goals: [],
	knowledge_states: [],
	misconceptions: [],
	preferences: { explanation_style: [], practice_style: [], feedback_tone: [], avoid: [] },
	profile_summary: "",
});

const recommendation = (overrides: Record<string, unknown> = {}) => ({
	concept_id: "concept_a",
	course_id: "course_english",
	concept_name: "significant 与 important 的语境区别",
	name_available: true,
	action: "practice" as const,
	suggested_kind: "application" as const,
	reason_code: "fragile_evidence" as const,
	reason: "最近的证据显示这个知识点还不稳定。",
	also_matches: [],
	evidence_basis: {
		state_label: "fragile" as const,
		evidence_count: 2,
		has_active_misconception: false,
		provenance_limited: false,
		exposure_only: false,
	},
	...overrides,
});

const snapshot = (items: unknown[]): RecommendationSnapshot => ({
	as_of: "2026-11-29T12:00:00.000Z",
	generated_at: "2026-11-29T12:00:00.000Z",
	profile_version: 3,
	recommendations: items as RecommendationSnapshot["recommendations"],
	status: "ok",
	limit: 3,
});

beforeEach(() => {
	vi.clearAllMocks();
	learnerStore.profile = null;
	learnerStore.recommendations = null;
	learnerStore.recommendationsError = null;
	learnerStore.error = null;
	api.getLearnerProfile.mockResolvedValue(profile());
	vi.spyOn(sessionsStore, "load").mockResolvedValue(undefined);
	vi.spyOn(coursesStore, "loadCourses").mockResolvedValue(undefined);
	vi.spyOn(coursesStore, "loadDaily").mockResolvedValue(undefined);
	sessionsStore.sessions = [];
	sessionsStore.currentSessionId = null;
	coursesStore.courses = [
		courseSummary("course_english", "英语同义替换"),
		courseSummary("course_math", "高等数学"),
	];
	coursesStore.daily = null;
	coursesStore.coursesError = null;
	coursesStore.dailyError = null;
	coursesStore.coursesLoading = false;
	coursesStore.dailyLoading = false;
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

describe("today action entry (E5.1)", () => {
	it("names the course on the recommendation card", async () => {
		api.getLearningRecommendations.mockResolvedValue(snapshot([recommendation()]));
		render(<TodayPage />);
		await waitFor(() => expect(screen.getByText("巩固练习")).toBeTruthy());
		const advice = screen.getByRole("region", { name: "下一步学习建议" });
		expect(within(advice).getByText("英语同义替换")).toBeTruthy();
	});

	it("routes a learn recommendation with its course, concept and reason", async () => {
		api.getLearningRecommendations.mockResolvedValue(snapshot([recommendation({
			action: "learn",
			suggested_kind: undefined,
			reason_code: "active_misconception",
		})]));
		render(<TodayPage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /前往 AI 学习/ })).toBeTruthy());

		fireEvent.click(screen.getByRole("button", { name: /前往 AI 学习/ }));

		expect(nav.navigate).toHaveBeenCalledWith("learn", {
			history: "push",
			learn: { courseId: "course_english", session: null },
			actionIntent: {
				action: "learn",
				conceptId: "concept_a",
				courseId: "course_english",
				reasonCode: "active_misconception",
			},
		});
	});

	it("routes a practice recommendation into the practice action entry", async () => {
		api.getLearningRecommendations.mockResolvedValue(snapshot([recommendation()]));
		render(<TodayPage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /前往练习页/ })).toBeTruthy());

		fireEvent.click(screen.getByRole("button", { name: /前往练习页/ }));

		expect(nav.navigate).toHaveBeenCalledWith("practice", {
			history: "push",
			actionIntent: {
				action: "practice",
				conceptId: "concept_a",
				courseId: "course_english",
				reasonCode: "fragile_evidence",
			},
		});
	});

	it("keeps the review flow and adds the owning course", async () => {
		api.getLearningRecommendations.mockResolvedValue(snapshot([recommendation({
			action: "review",
			suggested_kind: "free_recall",
			reason_code: "review_due",
			evidence_basis: {
				state_label: "review_due",
				review_due_at: "2026-11-01T00:00:00.000Z",
				evidence_count: 2,
				has_active_misconception: false,
				provenance_limited: false,
				exposure_only: false,
			},
		})]));
		render(<TodayPage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /开始复习/ })).toBeTruthy());

		fireEvent.click(screen.getByRole("button", { name: /开始复习/ }));

		expect(nav.navigate).toHaveBeenCalledWith("practice", {
			history: "push",
			session: null,
			review: { conceptId: "concept_a", courseId: "course_english" },
		});
	});

	it("shows 未归类 rather than inventing a course", async () => {
		api.getLearningRecommendations.mockResolvedValue(snapshot([recommendation({ course_id: undefined })]));
		render(<TodayPage />);
		await waitFor(() => expect(screen.getByText("未归类")).toBeTruthy());
	});
});

import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PracticePage } from "./PracticePage.js";
import { sessionsStore } from "../../stores/sessions-store.js";
import { learningStore } from "../../stores/learning-store.js";
import { learnerStore } from "../../stores/learner-store.js";
import { coursesStore } from "../../stores/courses-store.js";
import type { LearningActionContext } from "../../types/learner.js";
import type { SessionMeta } from "../../api/sessions.js";

/**
 * E5.1-R1 — execution safety for a recommendation-driven practice.
 *
 * These cases are written against the *old* implementation first: they are the
 * deterministic reproduction of F-01 (no re-validation before generating) and
 * F-02 (the session/checkpoint captured by the click is not pinned across the
 * awaits). Deferred promises provide the ordering; no sleeps.
 */

vi.mock("../shell/navigation.js", () => ({ navigate: vi.fn() }));

const learnerApi = vi.hoisted(() => ({
	getLearningRecommendations: vi.fn(),
	getLearnerProfile: vi.fn(),
	getLearningActionContext: vi.fn(),
}));
vi.mock("../../api/learner.js", async () => {
	const actual = await vi.importActual<typeof import("../../api/learner.js")>("../../api/learner.js");
	return { ...actual, ...learnerApi };
});

const api = vi.hoisted(() => ({
	getLearningState: vi.fn(),
	initLearning: vi.fn(),
	generateLearningQuestion: vi.fn(),
	submitAnswer: vi.fn(),
	evaluateAnswer: vi.fn(),
	finalizeAttempt: vi.fn(),
	pauseLearning: vi.fn(),
	resumeLearning: vi.fn(),
}));
vi.mock("../../api/learning.js", async () => {
	const actual = await vi.importActual<typeof import("../../api/learning.js")>("../../api/learning.js");
	return { ...actual, ...api };
});

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
	return { promise, resolve, reject };
}

function session(id: string, courseId: string): SessionMeta {
	return {
		id,
		name: id,
		createdAt: "2026-11-01T00:00:00.000Z",
		updatedAt: "2026-11-02T00:00:00.000Z",
		messageCount: 2,
		preview: "…",
		channels: ["web"],
		course: { course_id: courseId, title: "英语同义替换", status: "in_progress", archived: false },
	};
}

function okContext(overrides: Record<string, unknown> = {}): Extract<LearningActionContext, { status: "ok" }> {
	return {
		status: "ok",
		as_of: "2026-11-29T08:00:00.000Z",
		profile_version: 9,
		concept: {
			concept_id: "concept_a",
			name: "significant 与 important 的语境区别",
			name_available: true,
			course_id: "course_b",
		},
		course: { course_id: "course_b", title: "英语同义替换", status: "in_progress" },
		recommendation: {
			concept_id: "concept_a",
			course_id: "course_b",
			concept_name: "significant 与 important 的语境区别",
			name_available: true,
			action: "practice",
			suggested_kind: "application",
			reason_code: "fragile_evidence",
			reason: "",
			also_matches: [],
			evidence_basis: {
				state_label: "fragile",
				evidence_count: 2,
				has_active_misconception: false,
				provenance_limited: false,
				exposure_only: false,
			},
		},
		misconceptions: [],
		unclassified: false,
		...overrides,
	} as Extract<LearningActionContext, { status: "ok" }>;
}

function setActionUrl(): void {
	window.history.replaceState(
		null,
		"",
		"/?page=practice&intent=action&action=practice&action_concept_id=concept_a&action_course_id=course_b&action_reason=fragile_evidence",
	);
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.spyOn(sessionsStore, "load").mockResolvedValue(undefined);
	vi.spyOn(learnerStore, "load").mockResolvedValue(undefined);
	vi.spyOn(learnerStore, "loadRecommendations").mockResolvedValue(undefined);
	vi.spyOn(learnerStore, "loadConceptRecommendation").mockResolvedValue(undefined);
	vi.spyOn(coursesStore, "loadCourses").mockResolvedValue(undefined);
	vi.spyOn(coursesStore, "loadSessionContext").mockResolvedValue(undefined);
	coursesStore.courses = [];
	coursesStore.coursesLoading = false;
	coursesStore.coursesError = null;
	coursesStore.feedback = null;
	learnerStore.profile = null;
	sessionsStore.currentSessionId = "s1.jsonl";
	sessionsStore.sessions = [session("s1.jsonl", "course_b"), session("s2.jsonl", "course_b")];
	learningStore.clear();
	learningStore.sessionId = "s1.jsonl";
	setActionUrl();
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	sessionsStore.currentSessionId = null;
	window.history.replaceState(null, "", "/");
});

describe("F-01: generate only after a fresh eligibility read", () => {
	it("refuses to generate when the recommendation changed while the learner waited", async () => {
		learnerApi.getLearningActionContext
			.mockResolvedValueOnce(okContext())
			.mockResolvedValueOnce({
				status: "stale",
				code: "recommendation_changed",
				message: "学习建议已经更新，请按最新建议重新确认。",
				as_of: "2026-11-29T08:10:00.000Z",
				profile_version: 10,
				current: { ...okContext().recommendation, action: "transfer", reason_code: "stable_transfer" },
			});
		api.getLearningState.mockResolvedValue({
			exists: true,
			checkpoint: { revision: 3, status: "active", step: "conversation", updated_at: "2026-11-29T08:00:00.000Z" },
			questions: [],
		});

		render(<PracticePage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /生成练习/ })).toBeTruthy());

		fireEvent.click(screen.getByRole("button", { name: /生成练习/ }));
		// Flush the click's microtasks without waiting for a condition: a wrong
		// implementation calls the API immediately, a safe one stops before it.
		await act(async () => { await Promise.resolve(); });

		expect(api.generateLearningQuestion).not.toHaveBeenCalled();
	});

	it("uses the fresh context when only non-identity fields changed", async () => {
		const fresh = okContext({
			recommendation: {
				...okContext().recommendation,
				evidence_basis: {
					state_label: "fragile",
					evidence_count: 4,
					has_active_misconception: false,
					provenance_limited: false,
					exposure_only: false,
				},
			},
		});
		learnerApi.getLearningActionContext
			.mockResolvedValueOnce(okContext())
			.mockResolvedValueOnce(fresh);
		api.getLearningState.mockResolvedValue({
			exists: true,
			checkpoint: { revision: 3, status: "active", step: "conversation", updated_at: "2026-11-29T08:00:00.000Z" },
			questions: [],
		});
		api.generateLearningQuestion.mockResolvedValue({
			created: true,
			question: {
				question_id: "q_new", question_version: "1", concept_id: "concept_a",
				prompt: "新题", kind: "application",
			},
			checkpoint: {
				revision: 4, status: "active", step: "awaiting_answer",
				question: { question_id: "q_new", question_version: "1" },
			},
			knowledge: { kind: "model_knowledge" },
		});

		render(<PracticePage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /生成练习/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: /生成练习/ }));

		await waitFor(() => expect(api.generateLearningQuestion).toHaveBeenCalledTimes(1));
		expect(api.generateLearningQuestion.mock.calls[0]![1]).toMatchObject({
			concept_id: "concept_a",
			kind: "application",
		});
	});
});

describe("F-02: pin the session and checkpoint of the click", () => {

	it("stops when the conversation changes while the fresh eligibility read is pending", async () => {
		const pending = deferred<LearningActionContext>();
		learnerApi.getLearningActionContext
			.mockResolvedValueOnce(okContext())
			.mockReturnValueOnce(pending.promise);
		api.getLearningState.mockResolvedValue({
			exists: true,
			checkpoint: { revision: 3, status: "active", step: "conversation", updated_at: "2026-11-29T08:00:00.000Z" },
			questions: [],
		});

		render(<PracticePage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /生成练习/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: /生成练习/ }));

		act(() => { sessionsStore.currentSessionId = "s2.jsonl"; });
		await act(async () => { pending.resolve(okContext()); });
		await act(async () => { await Promise.resolve(); });

		expect(api.generateLearningQuestion).not.toHaveBeenCalled();
	});

	it("stops when the checkpoint moves while the fresh read is pending", async () => {
		const pending = deferred<LearningActionContext>();
		learnerApi.getLearningActionContext
			.mockResolvedValueOnce(okContext())
			.mockReturnValueOnce(pending.promise);
		api.getLearningState.mockResolvedValue({
			exists: true,
			checkpoint: { revision: 3, status: "active", step: "conversation", updated_at: "2026-11-29T08:00:00.000Z" },
			questions: [],
		});

		render(<PracticePage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /生成练习/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: /生成练习/ }));

		act(() => {
			if (learningStore.state?.checkpoint) learningStore.state.checkpoint.revision = 4;
		});
		await act(async () => { pending.resolve(okContext()); });
		await act(async () => { await Promise.resolve(); });

		expect(api.generateLearningQuestion).not.toHaveBeenCalled();
	});

	it("does not open a conversation created after the learner left the action", async () => {
		sessionsStore.sessions = [session("s1.jsonl", "course_a")];
		learnerApi.getLearningActionContext.mockResolvedValue(okContext());
		api.getLearningState.mockResolvedValue({
			exists: true,
			checkpoint: { revision: 3, status: "active", step: "conversation", updated_at: "2026-11-29T08:00:00.000Z" },
			questions: [],
		});
		const pendingStart = deferred<{
			request_id: string;
			session: { session_id: string; active: boolean; created: boolean; resumed: boolean };
			course: { course_id: string; title: string; status: "in_progress" };
			task: null;
			goal_id: null;
			learning: { created: boolean; checkpoint: null };
			context_ready: boolean;
			warnings: string[];
		}>();
		vi.spyOn(coursesStore, "startLearning").mockReturnValue(pendingStart.promise);
		const openSpy = vi.spyOn(sessionsStore, "openSession").mockResolvedValue(undefined);

		const view = render(<PracticePage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /新建练习会话/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: /新建练习会话/ }));
		await waitFor(() => expect(coursesStore.startLearning).toHaveBeenCalledTimes(1));

		view.unmount();
		pendingStart.resolve({
			request_id: "r1",
			session: { session_id: "s2.jsonl", active: true, created: true, resumed: false },
			course: { course_id: "course_b", title: "英语同义替换", status: "in_progress" },
			task: null,
			goal_id: null,
			learning: { created: true, checkpoint: null },
			context_ready: true,
			warnings: [],
		});
		await act(async () => { await Promise.resolve(); });

		expect(openSpy).not.toHaveBeenCalled();
	});

	it("does not generate into a session the learning store moved to under the page", async () => {
		learnerApi.getLearningActionContext.mockResolvedValue(okContext());
		api.getLearningState.mockResolvedValue({
			exists: true,
			checkpoint: { revision: 3, status: "active", step: "conversation", updated_at: "2026-11-29T08:00:00.000Z" },
			questions: [],
		});

		render(<PracticePage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /生成练习/ })).toBeTruthy());

		// Another operation moves the store to s2 while the page still shows s1.
		// The old state stays loaded, so a generate without an explicit session
		// would write a question into s2 using s1's checkpoint.
		act(() => {
			learningStore.sessionId = "s2.jsonl";
		});
		fireEvent.click(screen.getByRole("button", { name: /生成练习/ }));
		// Flush the click's microtasks without waiting for a condition: a wrong
		// implementation calls the API immediately, a safe one stops before it.
		await act(async () => { await Promise.resolve(); });

		expect(api.generateLearningQuestion).not.toHaveBeenCalled();
	});

});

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
 * E5.1 — a practice-family recommendation must arrive with its course, concept,
 * reason and suggested kind, and must not generate anything before the learner
 * confirms. A stale card or a wrong-course session is a sentence, not a
 * disabled button with no explanation.
 */

const nav = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock("../shell/navigation.js", () => ({ navigate: nav.navigate }));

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

const checkpoint = (revision: number, overrides: Record<string, unknown> = {}) => ({
	revision, status: "active" as const, step: "conversation" as const,
	updated_at: "2026-11-02T00:00:00.000Z", ...overrides,
});

function session(boundCourseId: string | null): SessionMeta {
	return {
		id: "s1.jsonl",
		name: "英语练习",
		createdAt: "2026-11-01T00:00:00.000Z",
		updatedAt: "2026-11-02T00:00:00.000Z",
		messageCount: 2,
		preview: "…",
		channels: ["web"],
		...(boundCourseId
			? {
				course: {
					course_id: boundCourseId,
					title: boundCourseId === "course_b" ? "英语同义替换" : "高等数学",
					status: "in_progress",
					archived: false,
				},
			}
			: { course: null }),
	};
}

function actionContext(overrides: Partial<Record<string, unknown>> = {}): Extract<LearningActionContext, { status: "ok" }> {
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
			reason: "最近的证据显示这个知识点还不稳定，建议用一道应用题做轻度变式练习。",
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

function openActionUrl(query = "action=practice", reason = "fragile_evidence"): void {
	window.history.replaceState(
		null,
		"",
		`/?page=practice&intent=action&${query}&action_concept_id=concept_a&action_course_id=course_b&action_reason=${reason}`,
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
	coursesStore.reset();
	coursesStore.courses = [];
	coursesStore.coursesLoading = false;
	coursesStore.coursesError = null;
	coursesStore.feedback = null;
	learnerStore.profile = null;
	learnerStore.conceptRecommendation = null;
	sessionsStore.currentSessionId = "s1.jsonl";
	sessionsStore.sessions = [session("course_b")];
	learningStore.clear();
	learningStore.sessionId = "s1.jsonl";
	api.getLearningState.mockResolvedValue({ exists: true, checkpoint: checkpoint(1), questions: [] });
	learnerApi.getLearningActionContext.mockResolvedValue(actionContext());
	api.generateLearningQuestion.mockResolvedValue({
		created: true,
		question: {
			question_id: "q_new", question_version: "1", concept_id: "concept_a",
			prompt: "新生成的推荐练习", kind: "application",
		},
		checkpoint: checkpoint(2, {
			step: "awaiting_answer",
			question: { question_id: "q_new", question_version: "1" },
		}),
		knowledge: { kind: "model_knowledge" },
	});
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	sessionsStore.currentSessionId = null;
	window.history.replaceState(null, "", "/");
});

describe("practice action entry", () => {
	it("shows the verified course, concept, reason and kind, and generates only after confirmation", async () => {
		openActionUrl();
		render(<PracticePage />);

		await waitFor(() => expect(screen.getByText("significant 与 important 的语境区别")).toBeTruthy());
		expect(screen.getByText("英语同义替换")).toBeTruthy();
		expect(screen.getByText(/最近的证据显示这个知识点还不稳定/)).toBeTruthy();
		expect(screen.getByText("建议题型：应用题")).toBeTruthy();
		expect(learnerApi.getLearningActionContext).toHaveBeenCalledWith({
			concept_id: "concept_a",
			action: "practice",
			reason_code: "fragile_evidence",
			course_id: "course_b",
		});
		// Opening the entry is not a generation.
		expect(api.generateLearningQuestion).not.toHaveBeenCalled();

		fireEvent.click(screen.getByRole("button", { name: /生成练习/ }));

		await waitFor(() => expect(api.generateLearningQuestion).toHaveBeenCalledTimes(1));
		expect(api.generateLearningQuestion.mock.calls[0]![1]).toMatchObject({
			concept: "significant 与 important 的语境区别",
			concept_id: "concept_a",
			kind: "application",
		});
	});

	it("keeps the transfer kind for a stable-transfer recommendation", async () => {
		learnerApi.getLearningActionContext.mockResolvedValue(actionContext({
			recommendation: {
				...actionContext().recommendation,
				action: "transfer",
				reason_code: "stable_transfer",
				suggested_kind: "transfer",
			},
		}));
		openActionUrl("action=transfer", "stable_transfer");
		render(<PracticePage />);

		await waitFor(() => expect(screen.getByRole("button", { name: /生成练习/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: /生成练习/ }));
		await waitFor(() => expect(api.generateLearningQuestion).toHaveBeenCalledTimes(1));
		expect(api.generateLearningQuestion.mock.calls[0]![1]).toMatchObject({
			concept_id: "concept_a",
			kind: "transfer",
		});
	});


	it("keeps the diagnose goal and uses free recall without calling the learner unable", async () => {
		learnerApi.getLearningActionContext.mockResolvedValue(actionContext({
			recommendation: {
				...actionContext().recommendation,
				action: "diagnose",
				reason_code: "learning_needs_diagnosis",
				suggested_kind: "free_recall",
			},
		}));
		openActionUrl("action=diagnose", "learning_needs_diagnosis");
		render(<PracticePage />);

		await waitFor(() => expect(screen.getByText("补充诊断")).toBeTruthy());
		expect(screen.getByText(/证据还不充分/)).toBeTruthy();
		expect(screen.queryByText(/不会/)).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: /生成练习/ }));
		await waitFor(() => expect(api.generateLearningQuestion).toHaveBeenCalledTimes(1));
		expect(api.generateLearningQuestion.mock.calls[0]![1]).toMatchObject({
			concept_id: "concept_a",
			kind: "free_recall",
		});
	});


	it("cancelling the action only leaves the page: no question, no model call", async () => {
		openActionUrl();
		render(<PracticePage />);
		await waitFor(() => expect(screen.getByRole("button", { name: "取消" })).toBeTruthy());

		fireEvent.click(screen.getByRole("button", { name: "取消" }));

		expect(api.generateLearningQuestion).not.toHaveBeenCalled();
		expect(nav.navigate).toHaveBeenCalledWith("practice", { history: "replace", session: "s1.jsonl" });
	});

	it("a double click pays for one generation, not two", async () => {
		openActionUrl();
		render(<PracticePage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /生成练习/ })).toBeTruthy());

		const start = screen.getByRole("button", { name: /生成练习/ });
		fireEvent.click(start);
		fireEvent.click(start);

		await waitFor(() => expect(api.generateLearningQuestion).toHaveBeenCalledTimes(1));
	});


	it("verification practice keeps the teaching concept but generates ordinary practice", async () => {
		learnerApi.getLearningActionContext.mockResolvedValue(actionContext({
			recommendation: {
				...actionContext().recommendation,
				action: "learn",
				reason_code: "active_misconception",
				suggested_kind: undefined,
			},
			misconceptions: [{ misconception_id: "m1", description: "把 significant 当成 important 的同义强调" }],
		}));
		openActionUrl("action=verification", "active_misconception");
		render(<PracticePage />);

		await waitFor(() => expect(screen.getByText("验证练习")).toBeTruthy());
		expect(screen.getByText("把 significant 当成 important 的同义强调")).toBeTruthy();
		expect(learnerApi.getLearningActionContext).toHaveBeenCalledWith({
			concept_id: "concept_a",
			action: "learn",
			reason_code: "active_misconception",
			course_id: "course_b",
		});

		fireEvent.click(screen.getByRole("button", { name: /开始验证练习/ }));

		await waitFor(() => expect(api.generateLearningQuestion).toHaveBeenCalledTimes(1));
		const payload = api.generateLearningQuestion.mock.calls[0]![1];
		expect(payload).toMatchObject({ concept_id: "concept_a", kind: "application" });
		// Verification is not a rule-based recommendation: no action gate payload.
		expect(payload).not.toHaveProperty("learning_action");
	});

	it("refuses a wrong-course session and offers a conversation in the target course", async () => {
		sessionsStore.sessions = [session("course_a")];
		openActionUrl();
		render(<PracticePage />);

		await waitFor(() => expect(screen.getByText(/当前会话属于另一门课程/)).toBeTruthy());
		const create = screen.getByRole("button", { name: /新建练习会话/ });
		expect((screen.getByRole("button", { name: /生成练习/ }) as HTMLButtonElement).disabled).toBe(true);
		expect(api.generateLearningQuestion).not.toHaveBeenCalled();

		const started = {
			request_id: "r1",
			session: { session_id: "s2.jsonl", active: true, created: true, resumed: false },
			course: { course_id: "course_b", title: "英语同义替换", status: "in_progress" as const },
			task: null,
			goal_id: null,
			learning: { created: true, checkpoint: null },
			context_ready: true,
			warnings: [],
		};
		const startSpy = vi.spyOn(coursesStore, "startLearning").mockResolvedValue(started);
		const openSpy = vi.spyOn(sessionsStore, "openSession").mockResolvedValue(undefined);
		fireEvent.click(create);

		await waitFor(() => expect(startSpy).toHaveBeenCalledWith("course_b", null));
		expect(openSpy).toHaveBeenCalledWith("s2.jsonl", { historyMode: "replace" });
	});

	it("shows a stale card instead of preparing a question", async () => {
		learnerApi.getLearningActionContext.mockResolvedValue({
			status: "stale",
			code: "recommendation_changed",
			message: "学习建议已经更新，请按最新建议重新确认。",
			as_of: "2026-11-29T08:00:00.000Z",
			profile_version: 10,
			current: { ...actionContext().recommendation, action: "transfer", reason_code: "stable_transfer" },
		});
		openActionUrl();
		render(<PracticePage />);

		await waitFor(() => expect(screen.getByText("这条建议已经更新")).toBeTruthy());
		expect(screen.getByText(/学习建议已经更新/)).toBeTruthy();
		expect(screen.queryByRole("button", { name: /生成练习/ })).toBeNull();
		expect(api.generateLearningQuestion).not.toHaveBeenCalled();
	});

	it("asks the learner to confirm a name the profile cannot supply", async () => {
		learnerApi.getLearningActionContext.mockResolvedValue(actionContext({
			concept: { concept_id: "concept_a", name_available: false, course_id: "course_b" },
			recommendation: { ...actionContext().recommendation, concept_name: undefined, name_available: false },
		}));
		openActionUrl();
		render(<PracticePage />);

		await waitFor(() => expect(screen.getByLabelText(/请先确认主题/)).toBeTruthy());
		const start = screen.getByRole("button", { name: /生成练习/ }) as HTMLButtonElement;
		expect(start.disabled).toBe(true);
		expect(screen.queryByText("concept_a")).toBeNull();

		fireEvent.change(screen.getByLabelText(/请先确认主题/), { target: { value: "自定义知识点" } });
		fireEvent.click(screen.getByLabelText("我已确认这个名称"));
		fireEvent.click(screen.getByRole("button", { name: /生成练习/ }));

		await waitFor(() => expect(api.generateLearningQuestion).toHaveBeenCalledTimes(1));
		expect(api.generateLearningQuestion.mock.calls[0]![1]).toMatchObject({
			concept: "自定义知识点",
			concept_id: "concept_a",
		});
	});

	it("never overwrites an unfinished question in the open conversation", async () => {
		api.getLearningState.mockResolvedValue({
			exists: true,
			checkpoint: checkpoint(3, {
				step: "awaiting_answer",
				question: { question_id: "q_open", question_version: "1" },
			}),
			questions: [{
				question_id: "q_open", question_version: "1", concept_id: "concept_other",
				prompt: "尚未完成的旧题", kind: "free_recall",
			}],
		});
		openActionUrl();
		render(<PracticePage />);

		await waitFor(() => expect(screen.getByText("尚未完成的旧题")).toBeTruthy());
		expect(screen.queryByText("推荐学习行动")).toBeNull();
		expect(api.generateLearningQuestion).not.toHaveBeenCalled();
	});
});

describe("review entry with a course", () => {
	beforeEach(() => {
		window.history.replaceState(
			null,
			"",
			"/?page=practice&intent=review&review_concept_id=concept_a&review_course_id=course_b&session=s1.jsonl",
		);
		learnerApi.getLearningRecommendations.mockResolvedValue({
			as_of: "2026-11-29T08:00:00.000Z",
			generated_at: "2026-11-29T08:00:00.000Z",
			profile_version: 9,
			recommendations: [actionContext().recommendation],
			status: "ok",
			limit: 3,
			concept_id: "concept_a",
		});
	});


	it("shows the server's review-eligibility refusal instead of claiming success", async () => {
		sessionsStore.sessions = [session("course_b")];
		learnerStore.profile = {
			learner_id: "default",
			version: 1,
			updated_at: "2026-11-29T08:00:00.000Z",
			goals: [],
			knowledge_states: [{
				concept_id: "concept_a",
				concept_name: "significant 与 important 的语境区别",
				domain: "english",
				course_id: "course_b",
				mastery: 0.5,
				confidence: 0.5,
				stability: 0.5,
				evidence_ids: ["ev1"],
				diagnosis: "",
				next_actions: [],
				origin: "derived",
				state_label: "review_due",
				review_due_at: "2026-01-01T00:00:00.000Z",
			}],
			misconceptions: [],
			preferences: { explanation_style: [], practice_style: [], feedback_tone: [], avoid: [] },
			profile_summary: "",
		};
		const base = actionContext().recommendation;
		learnerApi.getLearningRecommendations.mockResolvedValue({
			as_of: "2026-11-29T08:00:00.000Z",
			generated_at: "2026-11-29T08:00:00.000Z",
			profile_version: 9,
			recommendations: [{
				...base,
				action: "review",
				reason_code: "review_due",
				suggested_kind: "free_recall",
				evidence_basis: {
					...base.evidence_basis,
					state_label: "review_due",
					review_due_at: "2026-01-01T00:00:00.000Z",
				},
			}],
			status: "ok",
			limit: 3,
			concept_id: "concept_a",
		});
		api.generateLearningQuestion.mockRejectedValue({
			status: 409,
			data: { error: "review_not_eligible", message: "这个知识点当前不满足正式复习资格。" },
		});
		render(<PracticePage />);

		await waitFor(() => expect(screen.getByRole("button", { name: /生成复习题/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: /生成复习题/ }));

		await waitFor(() => expect(api.generateLearningQuestion).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(screen.getByText(/不满足正式复习资格/)).toBeTruthy());
		// The existing escape hatch to ordinary practice is still offered.
		expect(screen.getByRole("button", { name: /改为普通练习/ })).toBeTruthy();
	});

	it("blocks generation when the open conversation belongs to a different course", async () => {
		sessionsStore.sessions = [session("course_a")];
		render(<PracticePage />);

		await waitFor(() => expect(screen.getByText(/当前会话属于另一门课程/)).toBeTruthy());
		expect((screen.getByRole("button", { name: /生成复习题/ }) as HTMLButtonElement).disabled).toBe(true);
		expect(nav.navigate).not.toHaveBeenCalled();
	});

	/**
	 * E5.1-R2 / F-05 — a review entry only carries `reviewIntent`. The session
	 * button used to call a helper that returned early when `practiceActionIntent`
	 * was absent, so the click did nothing at all.
	 */
	it("R2-101: creates the target course conversation from a cross-course review entry", async () => {
		sessionsStore.sessions = [session("course_a")];
		const startSpy = vi.spyOn(coursesStore, "startLearning").mockResolvedValue({
			request_id: "req_review",
			session: { session_id: "s_review.jsonl", active: true, created: true, resumed: false },
			course: { course_id: "course_b", title: "英语同义替换", status: "in_progress" },
			task: null,
			goal_id: null,
			learning: { created: true, checkpoint: null },
			context_ready: true,
			warnings: [],
		} as never);
		const openSpy = vi.spyOn(sessionsStore, "openSession").mockImplementation(async (id: string) => {
			// Real openSession moves currentSessionId; that must not invalidate the
			// launch token that is still completing this same operation.
			sessionsStore.selectSession(id);
		});
		const contextSpy = vi.spyOn(coursesStore, "loadSessionContext").mockResolvedValue(undefined);

		render(<PracticePage />);
		const create = await screen.findByRole("button", { name: /新建练习会话/ });
		fireEvent.click(create);

		await waitFor(() => expect(startSpy).toHaveBeenCalledWith("course_b", null));
		await waitFor(() => expect(openSpy).toHaveBeenCalledWith(
			"s_review.jsonl",
			expect.objectContaining({ historyMode: "replace" }),
		));
		await waitFor(() => expect(contextSpy).toHaveBeenCalledWith("s_review.jsonl"));
		// Creating the conversation is not generating a review question.
		expect(api.generateLearningQuestion).not.toHaveBeenCalled();
	});

	const reviewStartPayload = (sessionId: string) => ({
		request_id: "req_review",
		session: { session_id: sessionId, active: true, created: true, resumed: false },
		course: { course_id: "course_b", title: "英语同义替换", status: "in_progress" },
		task: null,
		goal_id: null,
		learning: { created: true, checkpoint: null },
		context_ready: true,
		warnings: [],
	});

	function deferredReviewStart() {
		let release!: (value: unknown) => void;
		const promise = new Promise<unknown>((resolve) => { release = resolve; });
		return { promise, release };
	}

	it("R2-103: a review conversation created after the page left is not opened", async () => {
		sessionsStore.sessions = [session("course_a")];
		const gate = deferredReviewStart();
		const startSpy = vi.spyOn(coursesStore, "startLearning").mockImplementation(() => gate.promise as never);
		const openSpy = vi.spyOn(sessionsStore, "openSession").mockResolvedValue(undefined as never);

		const view = render(<PracticePage />);
		fireEvent.click(await screen.findByRole("button", { name: /新建练习会话/ }));
		await waitFor(() => expect(startSpy).toHaveBeenCalledTimes(1));

		view.unmount();
		await act(async () => {
			gate.release(reviewStartPayload("s_late.jsonl"));
			await gate.promise;
			await Promise.resolve();
		});

		expect(openSpy).not.toHaveBeenCalled();
	});

	it("R2-104: does not open a review conversation for a concept the learner switched away from", async () => {
		sessionsStore.sessions = [session("course_a")];
		const gate = deferredReviewStart();
		const startSpy = vi.spyOn(coursesStore, "startLearning").mockImplementation(() => gate.promise as never);
		const openSpy = vi.spyOn(sessionsStore, "openSession").mockResolvedValue(undefined as never);

		render(<PracticePage />);
		fireEvent.click(await screen.findByRole("button", { name: /新建练习会话/ }));
		await waitFor(() => expect(startSpy).toHaveBeenCalledTimes(1));

		act(() => {
			window.history.replaceState(
				null,
				"",
				"/?page=practice&intent=review&review_concept_id=concept_other&review_course_id=course_b&session=s1.jsonl",
			);
			window.dispatchEvent(new PopStateEvent("popstate"));
		});
		await act(async () => {
			gate.release(reviewStartPayload("s_wrong_concept.jsonl"));
			await gate.promise;
			await Promise.resolve();
		});

		expect(openSpy).not.toHaveBeenCalled();
	});

	it("R2-105: does not overwrite a conversation the learner moved to", async () => {
		sessionsStore.sessions = [session("course_a")];
		const gate = deferredReviewStart();
		const startSpy = vi.spyOn(coursesStore, "startLearning").mockImplementation(() => gate.promise as never);
		const openSpy = vi.spyOn(sessionsStore, "openSession").mockResolvedValue(undefined as never);

		render(<PracticePage />);
		fireEvent.click(await screen.findByRole("button", { name: /新建练习会话/ }));
		await waitFor(() => expect(startSpy).toHaveBeenCalledTimes(1));

		act(() => { sessionsStore.selectSession("s_elsewhere.jsonl"); });
		await act(async () => {
			gate.release(reviewStartPayload("s_late_session.jsonl"));
			await gate.promise;
			await Promise.resolve();
		});

		expect(openSpy).not.toHaveBeenCalled();
	});

	it("R2-106: reports a failed review conversation and stays retryable", async () => {
		sessionsStore.sessions = [session("course_a")];
		const startSpy = vi.spyOn(coursesStore, "startLearning").mockResolvedValue(null as never);
		const openSpy = vi.spyOn(sessionsStore, "openSession").mockResolvedValue(undefined as never);
		coursesStore.feedback = { message: "课程会话创建失败" } as never;

		render(<PracticePage />);
		fireEvent.click(await screen.findByRole("button", { name: /新建练习会话/ }));

		await waitFor(() => expect(screen.getByText("课程会话创建失败")).toBeTruthy());
		expect(startSpy).toHaveBeenCalledTimes(1);
		expect(openSpy).not.toHaveBeenCalled();
		// The button is enabled again for a retry.
		expect((screen.getByRole("button", { name: /新建练习会话/ }) as HTMLButtonElement).disabled).toBe(false);
	});

	it("R2-107: a double click starts one review conversation, not two", async () => {
		sessionsStore.sessions = [session("course_a")];
		const gate = deferredReviewStart();
		const startSpy = vi.spyOn(coursesStore, "startLearning").mockImplementation(() => gate.promise as never);
		vi.spyOn(sessionsStore, "openSession").mockResolvedValue(undefined as never);

		render(<PracticePage />);
		const create = await screen.findByRole("button", { name: /新建练习会话/ });
		fireEvent.click(create);
		fireEvent.click(create);
		await waitFor(() => expect(startSpy).toHaveBeenCalledTimes(1));

		await act(async () => {
			gate.release(reviewStartPayload("s_once.jsonl"));
			await gate.promise;
			await Promise.resolve();
		});
		expect(startSpy).toHaveBeenCalledTimes(1);
	});
});

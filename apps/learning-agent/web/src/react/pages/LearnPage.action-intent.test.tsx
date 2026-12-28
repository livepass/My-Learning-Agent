// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithTooltipProvider as render } from "../test-utils.js";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { LearnPage } from "./LearnPage.js";
import { appStore } from "../../stores/app-store.js";
import { chatStore } from "../../stores/chat-store.js";
import { coursesStore } from "../../stores/courses-store.js";
import { learningStore } from "../../stores/learning-store.js";
import { learnWorkbenchStore } from "../../stores/learn-workbench-store.js";
import { sessionsStore } from "../../stores/sessions-store.js";

/**
 * E5.1 — a `learn` recommendation must arrive with its course, concept and
 * recorded misconceptions, and must send nothing until the learner confirms.
 *
 * The panel is the confirmation surface: opening it performs reads only, and
 * the two writes (`learning/start`, then the chat turn) happen on the button.
 */

vi.mock("../MarkdownArtifact.js", () => ({ MarkdownArtifact: ({ content }: { content: string }) => <div>{content}</div> }));

const nav = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock("../shell/navigation.js", async (importOriginal) => {
	const actual = await importOriginal<typeof import("../shell/navigation.js")>();
	return { ...actual, navigate: nav.navigate };
});

const learnerApi = vi.hoisted(() => ({
	getLearningActionContext: vi.fn(),
	getLearnerProfile: vi.fn(),
	getLearningRecommendations: vi.fn(),
}));
vi.mock("../../api/learner.js", async () => {
	const actual = await vi.importActual<typeof import("../../api/learner.js")>("../../api/learner.js");
	return { ...actual, ...learnerApi };
});

const learningApi = vi.hoisted(() => ({
	getLearningState: vi.fn(),
	initLearning: vi.fn(),
	getTeachingVerificationOffer: vi.fn(),
	acceptTeachingOffer: vi.fn(),
}));
vi.mock("../../api/learning.js", async () => {
	const actual = await vi.importActual<typeof import("../../api/learning.js")>("../../api/learning.js");
	return { ...actual, ...learningApi };
});

const coursesApi = vi.hoisted(() => ({
	listCourses: vi.fn(),
	materialAnswer: vi.fn(),
	createCourse: vi.fn(),
	getSessionCourseContext: vi.fn(),
	startCourseLearning: vi.fn(),
	resumeCourse: vi.fn(),
}));
vi.mock("../../api/courses.js", async () => {
	const actual = await vi.importActual<typeof import("../../api/courses.js")>("../../api/courses.js");
	return { ...actual, ...coursesApi };
});

const course = (id: string, title: string) => ({
	course_id: id,
	title,
	description: "",
	status: "in_progress" as const,
	created_at: "2026-11-01T00:00:00.000Z",
	updated_at: "2026-11-01T00:00:00.000Z",
	counts: { goals: 0, plans: 0, tasks: 0, sessions: 0, sources: 0 },
});

const started = (courseId: string) => ({
	request_id: "req_1",
	session: { session_id: "s_new.jsonl", active: true, created: true, resumed: false },
	course: { course_id: courseId, title: "英语同义替换", status: "in_progress" as const },
	task: null,
	goal_id: null,
	learning: { created: true, checkpoint: null },
	context_ready: true,
	warnings: [],
});

const actionContext = (overrides: Record<string, unknown> = {}) => ({
	status: "ok" as const,
	as_of: "2026-11-29T08:00:00.000Z",
	profile_version: 9,
	concept: {
		concept_id: "concept_a",
		name: "significant 与 important 的语境区别",
		name_available: true,
		course_id: "course_english",
	},
	course: { course_id: "course_english", title: "英语同义替换", status: "in_progress" as const },
	recommendation: {
		concept_id: "concept_a",
		course_id: "course_english",
		concept_name: "significant 与 important 的语境区别",
		name_available: true,
		action: "learn" as const,
		reason_code: "active_misconception" as const,
		reason: "学习档案中有一条仍在活跃状态的误区记录。",
		also_matches: [],
		evidence_basis: {
			state_label: "misconception" as const,
			evidence_count: 2,
			has_active_misconception: true,
			provenance_limited: false,
			exposure_only: false,
		},
	},
	misconceptions: [{
		misconception_id: "misc_1",
		description: "把 significant 当成 important 的同义强调",
		severity: 0.8,
	}],
	unclassified: false,
	...overrides,
});

function setUrl(query: string) {
	window.history.replaceState(null, "", `/?${query}`);
}

let sendSpy: MockInstance;

const ACTION_URL = "page=learn&course=course_english&intent=action&action=learn&action_concept_id=concept_a&action_course_id=course_english&action_reason=active_misconception";
/**
 * E5.2-B1-Final F02: the learner picked a concrete misconception in the panel.
 * The turn carries only the candidate id; the server decides whether the
 * completed lesson produces an invitation.
 */
const TARGETED_ACTION_URL = `${ACTION_URL}&action_misconception_id=misc_1`;
const TARGET_DESCRIPTION = "把 significant 当成 important 的同义强调";
const REPAIR_TARGET = {
	target_version: 1,
	misconception_id: "misc_1",
	concept_id: "concept_a",
	course_id: "course_english",
	description: TARGET_DESCRIPTION,
	profile_version: 9,
	confirmed_at: "2026-11-29T08:00:00.000Z",
	source: "learner_selected" as const,
};
const SERVER_OFFER = {
	offer_id: "rto_9f8e7d6c5b4a39281706f5e4",
	misconception_id: "misc_1",
	concept_id: "concept_a",
	course_id: "course_english",
	description: TARGET_DESCRIPTION,
	confirmed_at: "2026-11-29T08:00:00.000Z",
	teaching_completed_at: "2026-11-29T08:05:00.000Z",
};

/** The page may only show a card that the server actually recorded. */
function mockServerInvitation(): void {
	learnerApi.getLearningActionContext.mockResolvedValue(actionContext({ repair_target: REPAIR_TARGET }));
	learningApi.getTeachingVerificationOffer.mockResolvedValue(SERVER_OFFER);
}

beforeEach(() => {
	vi.clearAllMocks();
	Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
		configurable: true,
		value: function (this: HTMLDialogElement) { this.open = true; },
	});
	Object.defineProperty(HTMLDialogElement.prototype, "close", {
		configurable: true,
		value: function (this: HTMLDialogElement) { this.open = false; },
	});
	coursesStore.reset();
	learnWorkbenchStore.reset();
	sessionsStore.sessions = [];
	sessionsStore.currentSessionId = null;
	sessionsStore.openingSessionId = null;
	sessionsStore.pendingNewSession = false;
	learningStore.clear();
	appStore.chatDraft = "";
	vi.spyOn(sessionsStore, "load").mockResolvedValue(undefined);
	vi.spyOn(sessionsStore, "openSession").mockImplementation(async (id: string) => {
		sessionsStore.selectSession(id);
	});
	sendSpy = vi.spyOn(chatStore, "send").mockResolvedValue({
		attempted: true,
		outcome: "completed",
		terminalCode: null,
		sessionId: "s_new.jsonl",
		clientRequestId: "req_1",
		ownerGeneration: 1,
	});
	learningApi.getLearningState.mockResolvedValue({ exists: false });
	// No invitation until a test explicitly models a completed teaching turn.
	learningApi.getTeachingVerificationOffer.mockResolvedValue(null);
	learningApi.acceptTeachingOffer.mockResolvedValue(SERVER_OFFER);
	coursesApi.listCourses.mockResolvedValue([
		course("course_english", "英语同义替换"),
		course("course_math", "高等数学"),
	]);
	coursesApi.getSessionCourseContext.mockImplementation(async (sessionId: string) => (
		sessionId === "s_new.jsonl"
			? {
				session_id: sessionId,
				unclassified: false,
				binding: { binding_id: "b1", session_id: sessionId, course_id: "course_english", task_id: null, origin: "free_question", created_at: "2026-11-29T08:00:00.000Z" },
				course: {
					course_id: "course_english",
					title: "英语同义替换",
					description: "",
					status: "in_progress" as const,
					created_at: "2026-11-01T00:00:00.000Z",
					updated_at: "2026-11-01T00:00:00.000Z",
				},
				task: null,
				source_ids: [],
				goal_ids: [],
			}
			: {
				session_id: sessionId, unclassified: true, binding: null, course: null, task: null, source_ids: [], goal_ids: [],
			}
	));
	coursesApi.startCourseLearning.mockResolvedValue(started("course_english"));
	learnerApi.getLearningActionContext.mockResolvedValue(actionContext());
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	setUrl("page=today");
	appStore.chatDraft = "";
	sessionsStore.currentSessionId = null;
});

describe("learn action entry (E5.1)", () => {
	it("shows the course, concept, reason and misconception without sending anything", async () => {
		setUrl(ACTION_URL);
		render(<LearnPage />);

		await waitFor(() => expect(screen.getByText("significant 与 important 的语境区别")).toBeTruthy());
		expect(screen.getByText("英语同义替换")).toBeTruthy();
		expect(screen.getByText(/学习档案中仍处于活跃状态|学习档案中有一条仍在活跃状态的误区记录/)).toBeTruthy();
		expect(screen.getByText("把 significant 当成 important 的同义强调")).toBeTruthy();
		expect(learnerApi.getLearningActionContext).toHaveBeenCalledWith({
			concept_id: "concept_a",
			action: "learn",
			reason_code: "active_misconception",
			course_id: "course_english",
		});
		expect(coursesApi.startCourseLearning).not.toHaveBeenCalled();
		expect(sendSpy).not.toHaveBeenCalled();
	});

	it("drops consent given before course resolution and keeps the first click for the resolved scope", async () => {
		let resolve!: (data: ReturnType<typeof actionContext>) => void;
		learnerApi.getLearningActionContext.mockReturnValueOnce(new Promise(done => { resolve = done; }));
		setUrl(ACTION_URL);
		render(<LearnPage />);
		const permission = () => screen.getByRole("switch", { name: "允许 AI 对话使用模型知识" });
		fireEvent.click(permission());
		await act(async () => { resolve(actionContext()); });
		const start = await screen.findByRole("button", { name: /开始针对性学习/ });
		expect(permission().getAttribute("aria-checked")).toBe("false");
		fireEvent.click(start);
		expect(coursesApi.startCourseLearning).not.toHaveBeenCalled();
		expect(sendSpy).not.toHaveBeenCalled();
		fireEvent.click(permission());
		expect(permission().getAttribute("aria-checked")).toBe("true");
		fireEvent.click(start);
		await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(1));
	});

	it("starts the course conversation and sends the targeted teaching turn only on confirmation", async () => {
		setUrl(ACTION_URL);
		render(<LearnPage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /开始针对性学习/ })).toBeTruthy());

		// Unconfirmed click refuses without calling the model or starting a session.
		fireEvent.click(screen.getByRole("button", { name: /开始针对性学习/ }));
		expect(coursesApi.startCourseLearning).not.toHaveBeenCalled();
		expect(sendSpy).not.toHaveBeenCalled();

		fireEvent.click(screen.getByRole("switch", { name: "允许 AI 对话使用模型知识" }));
		fireEvent.click(screen.getByRole("button", { name: /开始针对性学习/ }));

		await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(1));
		expect(coursesApi.startCourseLearning).toHaveBeenCalledWith(
			"course_english",
			expect.objectContaining({ task_id: null }),
		);
		const [prompt, , sessionId, , , action, modelCourseId] = sendSpy.mock.calls[0]!;
		expect(sessionId).toBe("s_new.jsonl");
		expect(modelCourseId).toBe("course_english");
		expect(prompt).toContain("significant 与 important 的语境区别");
		expect(prompt).toContain("把 significant 当成 important 的同义强调");
		expect(action).toEqual({
			concept_id: "concept_a",
			action: "learn",
			reason_code: "active_misconception",
			course_id: "course_english",
		});
	});


	it("offers the verification practice entry only after the server recorded a completed teaching turn", async () => {
		setUrl(TARGETED_ACTION_URL);
		mockServerInvitation();
		render(<LearnPage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /开始针对性学习/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("switch", { name: "允许 AI 对话使用模型知识" }));
		fireEvent.click(screen.getByRole("button", { name: /开始针对性学习/ }));

		await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(1));
		// The turn names the candidate; it never declares the lesson complete.
		const [, , , , , action] = sendSpy.mock.calls[0]!;
		expect(action).toEqual(expect.objectContaining({ misconception_id: "misc_1" }));
		await waitFor(() => expect(screen.getByRole("button", { name: /进行验证练习/ })).toBeTruthy());
		expect(learningApi.getTeachingVerificationOffer).toHaveBeenCalledWith("s_new.jsonl");
		// The card names the exact target of the stored invitation.
		expect(screen.getAllByText(new RegExp(TARGET_DESCRIPTION)).length).toBeGreaterThan(0);
	});

	it("V02/V03: shows no verification card when the server recorded no completed teaching", async () => {
		setUrl(TARGETED_ACTION_URL);
		learnerApi.getLearningActionContext.mockResolvedValue(actionContext({ repair_target: REPAIR_TARGET }));
		learningApi.getTeachingVerificationOffer.mockResolvedValue(null);
		render(<LearnPage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /开始针对性学习/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("switch", { name: "允许 AI 对话使用模型知识" }));
		fireEvent.click(screen.getByRole("button", { name: /开始针对性学习/ }));

		await waitFor(() => expect(learningApi.getTeachingVerificationOffer).toHaveBeenCalled());
		expect(sendSpy).toHaveBeenCalledTimes(1);
		expect(screen.queryByRole("button", { name: /进行验证练习/ })).toBeNull();
	});

	it("V04/V11: the practice link carries the server invitation handle, not a client target", async () => {
		setUrl(TARGETED_ACTION_URL);
		mockServerInvitation();
		render(<LearnPage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /开始针对性学习/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("switch", { name: "允许 AI 对话使用模型知识" }));
		fireEvent.click(screen.getByRole("button", { name: /开始针对性学习/ }));
		await waitFor(() => expect(screen.getByRole("button", { name: /进行验证练习/ })).toBeTruthy());

		nav.navigate.mockClear();
		fireEvent.click(screen.getByRole("button", { name: /进行验证练习/ }));
		expect(nav.navigate).toHaveBeenCalledWith("practice", expect.objectContaining({
			actionIntent: expect.objectContaining({ repairOfferId: SERVER_OFFER.offer_id }),
		}));
		const intent = (nav.navigate.mock.calls[0]![1] as { actionIntent?: Record<string, unknown> }).actionIntent;
		expect(intent?.misconceptionId).toBeUndefined();
	});


	it("keeps material evidence outside the chat log and clears it when the query changes", async () => {
		setUrl("page=learn&session=s_new.jsonl");
		sessionsStore.currentSessionId = "s_new.jsonl";
		coursesApi.materialAnswer.mockResolvedValueOnce({
			status: "ok", course_id: "course_english",
			results: [{ id: "S1", source_id: "source_en", ordinal: 2, version: "v1", title: "词汇", excerpt: "词汇摘录" }],
		});
		render(<LearnPage />);
		const query = await screen.findByRole("textbox", { name: /输入原文中的连续关键词/ });
		fireEvent.change(query, { target: { value: "词汇" } });
		fireEvent.click(screen.getByRole("button", { name: "查找原文" }));
		const excerpt = await screen.findByText("词汇摘录");
		expect(excerpt.closest(".mla-chat-scroll")).toBeTruthy();
		expect(excerpt.closest(".mla-message-assistant")).toBeNull();
		fireEvent.click(screen.getByText("对话模式"));
		expect(screen.getByText("词汇摘录")).toBe(excerpt);
		expect(coursesApi.materialAnswer).toHaveBeenCalledTimes(1);
		expect(sendSpy).not.toHaveBeenCalled();
		fireEvent.change(query, { target: { value: "新词" } });
		expect(screen.queryByText("词汇摘录")).toBeNull();
	});

	it("does not show the verification offer for an ordinary teaching conversation", async () => {
		setUrl("page=learn&session=s_new.jsonl");
		sessionsStore.currentSessionId = "s_new.jsonl";
		render(<LearnPage />);
		await waitFor(() => expect(screen.getByRole("textbox", { name: "输入原文中的连续关键词（2–200 字）" })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: "允许 AI 对话使用模型知识" }));
		await waitFor(() => expect(screen.getByRole("textbox", { name: "学习问题" })).toBeTruthy());
		expect(screen.queryByRole("button", { name: /进行验证练习/ })).toBeNull();
	});

	it("drops the verification offer when the learner moves to another conversation", async () => {
		setUrl(TARGETED_ACTION_URL);
		mockServerInvitation();
		render(<LearnPage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /开始针对性学习/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("switch", { name: "允许 AI 对话使用模型知识" }));
		fireEvent.click(screen.getByRole("button", { name: /开始针对性学习/ }));
		await waitFor(() => expect(screen.getByRole("button", { name: /进行验证练习/ })).toBeTruthy());

		act(() => {
			sessionsStore.selectSession("another.jsonl");
		});
		await waitFor(() => expect(screen.queryByRole("button", { name: /进行验证练习/ })).toBeNull());
	});


	it("re-checks the teaching action on click and refuses a changed recommendation", async () => {
		learnerApi.getLearningActionContext
			.mockResolvedValueOnce(actionContext())
			.mockResolvedValueOnce({
				status: "stale",
				code: "recommendation_changed",
				message: "学习建议已经更新，请按最新建议重新确认。",
				as_of: "2026-11-29T08:10:00.000Z",
				profile_version: 10,
			});
		setUrl(ACTION_URL);
		render(<LearnPage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /开始针对性学习/ })).toBeTruthy());

		fireEvent.click(screen.getByRole("switch", { name: "允许 AI 对话使用模型知识" }));
		fireEvent.click(screen.getByRole("button", { name: /开始针对性学习/ }));

		await waitFor(() => expect(screen.getByText("这条建议已经更新")).toBeTruthy());
		expect(coursesApi.startCourseLearning).not.toHaveBeenCalled();
		expect(sendSpy).not.toHaveBeenCalled();
	});

	it("cancel sends no prompt and starts no conversation", async () => {
		setUrl(ACTION_URL);
		render(<LearnPage />);
		await waitFor(() => expect(screen.getByRole("button", { name: "取消" })).toBeTruthy());

		fireEvent.click(screen.getByRole("button", { name: "取消" }));

		expect(coursesApi.startCourseLearning).not.toHaveBeenCalled();
		expect(sendSpy).not.toHaveBeenCalled();
	});

	it("shows a stale recommendation instead of the start button", async () => {
		learnerApi.getLearningActionContext.mockResolvedValue({
			status: "stale",
			code: "recommendation_changed",
			message: "学习建议已经更新，请按最新建议重新确认。",
			as_of: "2026-11-29T08:00:00.000Z",
			profile_version: 10,
		});
		setUrl(ACTION_URL);
		render(<LearnPage />);

		await waitFor(() => expect(screen.getByText("这条建议已经更新")).toBeTruthy());
		expect(screen.queryByRole("button", { name: /开始针对性学习/ })).toBeNull();
		expect(coursesApi.startCourseLearning).not.toHaveBeenCalled();
	});

	it("requires an explicit name when the profile has none", async () => {
		learnerApi.getLearningActionContext.mockResolvedValue(actionContext({
			concept: { concept_id: "concept_a", name_available: false, course_id: "course_english" },
			recommendation: { ...actionContext().recommendation, concept_name: undefined, name_available: false },
		}));
		setUrl(ACTION_URL);
		render(<LearnPage />);

		await waitFor(() => expect(screen.getByLabelText(/请先确认主题/)).toBeTruthy());
		expect((screen.getByRole("button", { name: /开始针对性学习/ }) as HTMLButtonElement).disabled).toBe(true);

		fireEvent.change(screen.getByLabelText(/请先确认主题/), { target: { value: "自定义主题" } });
		fireEvent.click(screen.getByLabelText("我已确认这个名称"));
		fireEvent.click(screen.getByRole("switch", { name: "允许 AI 对话使用模型知识" }));
		fireEvent.click(screen.getByRole("button", { name: /开始针对性学习/ }));

		await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(1));
		expect(sendSpy.mock.calls[0]![0]).toContain("自定义主题");
	});

	it("asks for a course when a legacy concept has no course of its own", async () => {
		learnerApi.getLearningActionContext.mockResolvedValueOnce(actionContext({
			concept: {
				concept_id: "concept_a",
				name: "significant 与 important 的语境区别",
				name_available: true,
				course_id: null,
			},
			course: null,
			unclassified: true,
		}));
		setUrl("page=learn&intent=action&action=learn&action_concept_id=concept_a&action_reason=active_misconception");
		render(<LearnPage />);

		await waitFor(() => expect(screen.getByLabelText("选择执行课程")).toBeTruthy());
		expect((screen.getByRole("button", { name: /开始针对性学习/ }) as HTMLButtonElement).disabled).toBe(true);

		fireEvent.change(screen.getByLabelText("选择执行课程"), { target: { value: "course_english" } });

		await waitFor(() => expect(learnerApi.getLearningActionContext).toHaveBeenCalledWith({
			concept_id: "concept_a",
			action: "learn",
			reason_code: "active_misconception",
			course_id: "course_english",
		}));
	});

	/**
	 * E5.1-R2 / F-06 — `chatStore.send()` is a new async boundary. A teaching
	 * turn that returns after the learner switched course (and back again) must
	 * not navigate them into the old conversation or publish its offer.
	 */
	it("R2-202/R2-207: a teaching turn that returns after a course switch does not navigate", async () => {
		const outcome = (overrides: Record<string, unknown> = {}) => ({
			attempted: true,
			outcome: "completed",
			terminalCode: null,
			sessionId: "s_new.jsonl",
			clientRequestId: "req_1",
			ownerGeneration: 1,
			...overrides,
		});
		let release!: () => void;
		const gate = new Promise<void>((resolve) => { release = resolve; });
		sendSpy.mockImplementation(async () => {
			await gate;
			return outcome() as never;
		});
		setUrl(ACTION_URL);
		render(<LearnPage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /开始针对性学习/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("switch", { name: "允许 AI 对话使用模型知识" }));
		fireEvent.click(screen.getByRole("button", { name: /开始针对性学习/ }));
		await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(1));

		// Leave English, then come back: the final course id matches again, so
		// only the workbench epoch can prove the action was retired.
		act(() => { learnWorkbenchStore.selectCourse("course_math"); });
		act(() => { learnWorkbenchStore.selectCourse("course_english"); });
		nav.navigate.mockClear();
		await act(async () => {
			release();
			await gate;
			await Promise.resolve();
		});

		expect(nav.navigate).not.toHaveBeenCalled();
		expect(screen.queryByRole("button", { name: /进行验证练习/ })).toBeNull();
	});

	/** E5.1-R2 / F-07 — a failed turn also resolves; that must not look like success. */
	it("R2-302: does not offer verification when the teaching turn did not complete", async () => {
		sendSpy.mockImplementation(async () => ({
			attempted: true,
			outcome: "error",
			terminalCode: "model_error",
			sessionId: "s_new.jsonl",
			clientRequestId: "req_1",
			ownerGeneration: 1,
		}) as never);
		setUrl(ACTION_URL);
		render(<LearnPage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /开始针对性学习/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("switch", { name: "允许 AI 对话使用模型知识" }));
		fireEvent.click(screen.getByRole("button", { name: /开始针对性学习/ }));
		await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(1));

		await waitFor(() => expect(screen.queryByRole("button", { name: /进行验证练习/ })).toBeNull());
		// A failed turn stays retryable: the card and its button come back.
		await waitFor(() => expect(screen.getByRole("button", { name: /开始针对性学习/ })).toBeTruthy());
	});

	const completed = (overrides: Record<string, unknown> = {}) => ({
		attempted: true,
		outcome: "completed",
		terminalCode: null,
		sessionId: "s_new.jsonl",
		clientRequestId: "req_1",
		ownerGeneration: 1,
		...overrides,
	});

	/** R2-311: a link, a refresh or a hand-edited URL cannot fake a completion. */
	it("R2-311: a hand-edited URL is not proof that a teaching turn completed", async () => {
		setUrl(`${ACTION_URL}&session=s_new.jsonl`);
		sessionsStore.currentSessionId = "s_new.jsonl";
		render(<LearnPage />);

		await waitFor(() => expect(screen.getByRole("textbox", { name: "输入原文中的连续关键词（2–200 字）" })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: "允许 AI 对话使用模型知识" }));
		await waitFor(() => expect(screen.getByRole("textbox", { name: "学习问题" })).toBeTruthy());
		expect(screen.queryByRole("button", { name: /进行验证练习/ })).toBeNull();
	});

	/** R2-203: a success for the old conversation must not paint the new one. */
	it("R2-203: does not publish the offer after the learner switched conversation mid-turn", async () => {
		let release!: () => void;
		const gate = new Promise<void>((resolve) => { release = resolve; });
		sendSpy.mockImplementation(async () => {
			await gate;
			return completed() as never;
		});
		setUrl(ACTION_URL);
		render(<LearnPage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /开始针对性学习/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("switch", { name: "允许 AI 对话使用模型知识" }));
		fireEvent.click(screen.getByRole("button", { name: /开始针对性学习/ }));
		await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(1));

		act(() => { sessionsStore.selectSession("another.jsonl"); });
		nav.navigate.mockClear();
		await act(async () => {
			release();
			await gate;
			await Promise.resolve();
		});

		expect(nav.navigate).not.toHaveBeenCalledWith("learn", expect.objectContaining({
			learn: expect.objectContaining({ session: "s_new.jsonl" }),
		}));
		expect(screen.queryByRole("button", { name: /进行验证练习/ })).toBeNull();
	});

	/** R2-304/R2-305: a stopped turn terminal is not a completed teaching turn. */
	it("R2-304/R2-305: a cancelled teaching turn publishes no offer", async () => {
		sendSpy.mockImplementation(async () => completed({ outcome: "aborted" }) as never);
		setUrl(ACTION_URL);
		render(<LearnPage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /开始针对性学习/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("switch", { name: "允许 AI 对话使用模型知识" }));
		fireEvent.click(screen.getByRole("button", { name: /开始针对性学习/ }));
		await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(1));

		await waitFor(() => expect(screen.queryByRole("button", { name: /进行验证练习/ })).toBeNull());
	});

	/** R2-309: only a success bound to this conversation may publish it. */
	it("R2-309: a success from another conversation cannot publish this offer", async () => {
		sendSpy.mockImplementation(async () => completed({ sessionId: "other.jsonl" }) as never);
		setUrl(ACTION_URL);
		render(<LearnPage />);
		await waitFor(() => expect(screen.getByRole("button", { name: /开始针对性学习/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("switch", { name: "允许 AI 对话使用模型知识" }));
		fireEvent.click(screen.getByRole("button", { name: /开始针对性学习/ }));
		await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(1));

		await waitFor(() => expect(screen.queryByRole("button", { name: /进行验证练习/ })).toBeNull());
	});
});

// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { renderWithTooltipProvider as render } from "../test-utils.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LearnPage } from "./LearnPage.js";
import { appStore } from "../../stores/app-store.js";
import { chatStore } from "../../stores/chat-store.js";
import { coursesStore } from "../../stores/courses-store.js";
import { learningStore } from "../../stores/learning-store.js";
import { learnWorkbenchStore } from "../../stores/learn-workbench-store.js";
import { sessionsStore } from "../../stores/sessions-store.js";

vi.mock("../MarkdownArtifact.js", () => ({ MarkdownArtifact: ({ content }: { content: string }) => <div>{content}</div> }));

const learningApi = vi.hoisted(() => ({ getLearningState: vi.fn(), initLearning: vi.fn() }));
vi.mock("../../api/learning.js", async () => {
	const actual = await vi.importActual<typeof import("../../api/learning.js")>("../../api/learning.js");
	return { ...actual, ...learningApi };
});

const coursesApi = vi.hoisted(() => ({
	listCourses: vi.fn(),
	createCourse: vi.fn(),
	getSessionCourseContext: vi.fn(),
	startCourseLearning: vi.fn(),
	resumeCourse: vi.fn(),
}));
vi.mock("../../api/courses.js", async () => {
	const actual = await vi.importActual<typeof import("../../api/courses.js")>("../../api/courses.js");
	return { ...actual, ...coursesApi };
});

const course = (id: string, title: string, status: "in_progress" | "paused" | "completed" | "archived" = "in_progress") => ({
	course_id: id,
	title,
	description: "",
	status,
	created_at: "2026-11-01T00:00:00.000Z",
	updated_at: "2026-11-01T00:00:00.000Z",
	counts: { goals: 0, plans: 0, tasks: 0, sessions: 0, sources: 0 },
});

const sessionMeta = (
	id: string,
	options: { courseId?: string | null; courseTitle?: string; taskId?: string | null; archived?: boolean } = {},
) => ({
	id,
	name: id,
	createdAt: "2026-11-01T00:00:00.000Z",
	updatedAt: "2026-11-02T00:00:00.000Z",
	messageCount: 2,
	preview: "上次的问题",
	channels: ["web" as const],
	origin: "web" as const,
	archived: options.archived === true,
	course: options.courseId === null
		? null
		: {
			course_id: options.courseId ?? "course_python",
			title: options.courseTitle ?? "Python 编程",
			archived: false,
			task_id: options.taskId ?? null,
		},
	daily_visible: options.archived !== true,
});

function setUrl(query: string) {
	window.history.replaceState(null, "", `/?${query}`);
}

beforeEach(() => {
	vi.clearAllMocks();
	// jsdom has no native <dialog>; the create-course dialog needs showModal.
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
	vi.spyOn(chatStore, "send").mockResolvedValue(undefined as never);
	coursesApi.getSessionCourseContext.mockResolvedValue({
		session_id: "", unclassified: true, binding: null, course: null, task: null, source_ids: [], goal_ids: [],
	});
	learningApi.getLearningState.mockResolvedValue({ exists: false });
});

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	setUrl("page=today");
	appStore.chatDraft = "";
});

describe("learn workbench — course gate", () => {
	it("shows the conversation-style home with a disabled composer and no courses", async () => {
		setUrl("page=learn");
		coursesApi.listCourses.mockResolvedValue([]);

		render(<LearnPage />);

		expect(await screen.findByRole("heading", { name: "你想学习什么？" })).toBeTruthy();
		expect(screen.getByText("先选择一门课程，再开始本次 AI 学习。")).toBeTruthy();
		// The composer stays visible (so the learner sees where the question
		// goes) but is disabled until a course is selected.
		const composer = screen.getByRole("textbox", { name: "学习问题" }) as HTMLTextAreaElement;
		expect(composer.disabled).toBe(true);
		expect(composer.placeholder).toBe("请先选择一门课程，再开始本次 AI 学习");
		expect((screen.getByRole("button", { name: "发送" }) as HTMLButtonElement).disabled).toBe(true);
		// The empty state offers the one action that can unblock it.
		expect(screen.getAllByRole("button", { name: /创建课程/ }).length).toBeGreaterThan(0);
	});

	it("creates the first course from the empty state and selects it", async () => {
		setUrl("page=learn");
		coursesApi.listCourses.mockResolvedValue([]);
		coursesApi.createCourse.mockResolvedValue(course("course_new", "线性代数"));

		render(<LearnPage />);
		await screen.findByRole("heading", { name: "你想学习什么？" });
		coursesApi.listCourses.mockResolvedValue([course("course_new", "线性代数")]);
		fireEvent.click(screen.getAllByRole("button", { name: /创建课程/ })[0]!);
		fireEvent.change(screen.getByPlaceholderText("例如：Python 编程"), { target: { value: "线性代数" } });
		const createButtons = screen.getAllByRole("button", { name: "创建课程" });
		fireEvent.click(createButtons[createButtons.length - 1]!);

		await waitFor(() => expect(coursesApi.createCourse).toHaveBeenCalledWith({ title: "线性代数", description: undefined }));
		// Creating a course selects it but never opens a chat file.
		await waitFor(() => expect(window.location.search).toContain("course=course_new"));
		expect(coursesApi.startCourseLearning).not.toHaveBeenCalled();
		// The welcome swaps to the course's own greeting and starts in material mode.
		expect(await screen.findByRole("heading", { name: "你想在「线性代数」中学习什么？" })).toBeTruthy();
		expect(screen.getByRole("button", { name: /讲解知识点/ })).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "允许 AI 对话使用模型知识" }));
		expect((screen.getByRole("textbox", { name: "学习问题" }) as HTMLTextAreaElement).disabled).toBe(false);
	});

	it("does not accept a message until a course is selected", async () => {
		setUrl("page=learn");
		coursesApi.listCourses.mockResolvedValue([course("course_python", "Python 编程")]);

		render(<LearnPage />);

		expect(await screen.findByRole("heading", { name: "你想学习什么？" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "选择课程：Python 编程" })).toBeTruthy();
		const composer = screen.getByRole("textbox", { name: "学习问题" }) as HTMLTextAreaElement;
		expect(composer.disabled).toBe(true);
		// Typing into a disabled composer cannot stage a message either.
		fireEvent.change(composer, { target: { value: "悄悄发送" } });
		expect(appStore.chatDraft).toBe("");
		expect(coursesApi.startCourseLearning).not.toHaveBeenCalled();
	});

	it("activates the composer when a course is selected, without creating a conversation", async () => {
		setUrl("page=learn");
		coursesApi.listCourses.mockResolvedValue([course("course_math", "高等数学")]);

		render(<LearnPage />);
		fireEvent.click(await screen.findByRole("button", { name: "选择课程：高等数学" }));

		await waitFor(() => expect(window.location.search).toContain("course=course_math"));
		expect(coursesApi.startCourseLearning).not.toHaveBeenCalled();
		expect(sessionsStore.currentSessionId).toBeNull();
		fireEvent.click(await screen.findByRole("button", { name: "允许 AI 对话使用模型知识" }));
		const composer = screen.getByRole("textbox", { name: "学习问题" }) as HTMLTextAreaElement;
		expect(composer.disabled).toBe(false);
		expect(composer.placeholder).toBe("在「高等数学」中输入你的问题");
		expect(await screen.findByRole("heading", { name: "你想在「高等数学」中学习什么？" })).toBeTruthy();
	});

	it("creates the course-bound conversation on the first send", async () => {
		setUrl("page=learn&course=course_python");
		coursesApi.listCourses.mockResolvedValue([course("course_python", "Python 编程")]);
		coursesApi.startCourseLearning.mockResolvedValue({
			request_id: "req_1",
			session: { session_id: "s_new.jsonl", active: true, created: true, resumed: false },
			course: { course_id: "course_python", title: "Python 编程", status: "in_progress" },
			task: null,
			goal_id: null,
			learning: { created: true, checkpoint: null },
			context_ready: true,
			warnings: [],
		});

		render(<LearnPage />);
		fireEvent.click(await screen.findByRole("button", { name: "允许 AI 对话使用模型知识" }));
		const input = await screen.findByRole("textbox", { name: "学习问题" });
		fireEvent.change(input, { target: { value: "讲讲闭包" } });
		fireEvent.click(screen.getByRole("button", { name: "发送" }));

		await waitFor(() => expect(coursesApi.startCourseLearning).toHaveBeenCalledWith(
			"course_python",
			{ task_id: null, request_id: expect.any(String) },
		));
		await waitFor(() => expect(sessionsStore.openSession).toHaveBeenCalledWith("s_new.jsonl", { historyMode: "replace" }));
		// The message leaves only after the binding exists, scoped to the course.
		await waitFor(() => expect(chatStore.send).toHaveBeenCalledWith("讲讲闭包", undefined, "s_new.jsonl", undefined, undefined, undefined, "course_python"));
	});

	it("clears the draft when switching courses, so it cannot be sent elsewhere", async () => {
		setUrl("page=learn&course=course_python");
		coursesApi.listCourses.mockResolvedValue([
			course("course_python", "Python 编程"),
			course("course_math", "高等数学"),
		]);

		render(<LearnPage />);
		fireEvent.click(await screen.findByRole("button", { name: "允许 AI 对话使用模型知识" }));
		fireEvent.change(await screen.findByRole("textbox", { name: "学习问题" }), {
			target: { value: "写给 Python 的问题" },
		});
		expect(appStore.chatDraft).toBe("写给 Python 的问题");

		// E4.8b: switching courses from the welcome home goes back to the picker
		// first — the draft belongs to the course it was typed in.
		fireEvent.click(screen.getByRole("button", { name: /切换课程/ }));
		fireEvent.click(await screen.findByRole("button", { name: "选择课程：高等数学" }));

		await waitFor(() => expect(appStore.chatDraft).toBe(""));
		expect(sessionsStore.currentSessionId).toBeNull();
	});

	it("blocks a paused course and offers to resume it", async () => {
		setUrl("page=learn&course=course_math");
		coursesApi.listCourses.mockResolvedValue([course("course_math", "高等数学", "paused")]);
		coursesApi.resumeCourse.mockResolvedValue(course("course_math", "高等数学"));

		render(<LearnPage />);

		expect(await screen.findByText("课程已暂停")).toBeTruthy();
		expect(screen.queryByRole("textbox", { name: "学习问题" })).toBeNull();

		coursesApi.listCourses.mockResolvedValue([course("course_math", "高等数学")]);
		fireEvent.click(screen.getByRole("button", { name: "继续课程" }));
		await waitFor(() => expect(coursesApi.resumeCourse).toHaveBeenCalledWith("course_math"));
	});

	it("keeps legacy unclassified conversations reachable without rebinding them", async () => {
		setUrl("page=learn&course=course_python");
		coursesApi.listCourses.mockResolvedValue([course("course_python", "Python 编程")]);
		sessionsStore.sessions = [
			sessionMeta("python.jsonl"),
			sessionMeta("legacy.jsonl", { courseId: null }),
		] as never;

		render(<LearnPage />);
		// The recent-resume card and the history list both name this conversation.
		expect(await screen.findByRole("button", { name: /继续「python.jsonl」/ })).toBeTruthy();
		fireEvent.click(await screen.findByRole("button", { name: /继续之前的对话/ }));
		expect(await screen.findAllByText("python.jsonl")).toHaveLength(2);
		// The legacy conversation is not part of the course list.
		expect(screen.queryByRole("button", { name: /继续「legacy.jsonl」/ })).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: /未归类历史/ }));
		fireEvent.click(await screen.findByText("legacy.jsonl"));

		await waitFor(() => expect(sessionsStore.openSession).toHaveBeenCalledWith("legacy.jsonl"));
		// Opening history is not a classification: the binding stays absent.
		expect(sessionsStore.sessions.find((session) => session.id === "legacy.jsonl")?.course).toBeNull();
	});
});

/** A promise whose settlement the test controls (the "server is working" window). */
function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (error: unknown) => void;
	const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
	return { promise, resolve, reject };
}

const startedConversation = (sessionId: string) => ({
	request_id: "req",
	session: { session_id: sessionId, active: true, created: true, resumed: false },
	course: { course_id: "course_python", title: "Python 编程", status: "in_progress" as const },
	task: null,
	goal_id: null,
	learning: { created: true, checkpoint: null },
	context_ready: true,
	warnings: [],
});

describe("learn page — empty conversation (E4.8f)", () => {
	const openEmptyConversation = async (learningState: unknown) => {
		setUrl("page=learn&course=course_python&session=s_new.jsonl");
		coursesApi.listCourses.mockResolvedValue([course("course_python", "Python 编程")]);
		sessionsStore.sessions = [{
			...sessionMeta("s_new.jsonl"),
			messageCount: 0,
			preview: "",
		}] as never;
		sessionsStore.currentSessionId = "s_new.jsonl";
		// E4.9g-P2-2-R1: the bar names a course only from the conversation's own
		// binding, so this fixture must answer like a bound session. The previous
		// default mock answered `unclassified`, and the old `selectedCourse`
		// fallback hid that contradiction; a server that explicitly says
		// unclassified must no longer fall back to the selected course.
		coursesApi.getSessionCourseContext.mockResolvedValue({
			session_id: "s_new.jsonl",
			unclassified: false,
			binding: {
				binding_id: "b_new",
				course_id: "course_python",
				session_id: "s_new.jsonl",
				task_id: null,
				origin: "free_question",
				created_at: "2026-11-02T00:00:00.000Z",
			},
			course: { ...course("course_python", "Python 编程"), description: "" },
			task: null,
			source_ids: [],
			goal_ids: [],
		});
		learningApi.getLearningState.mockResolvedValue(learningState);
		chatStore.messages = [];
		render(<LearnPage />);
		fireEvent.click(await screen.findByRole("button", { name: "允许 AI 对话使用模型知识" }));
		return await screen.findByRole("textbox", { name: "学习问题" });
	};

	it("shows a course-specific hint and starter questions in an empty conversation", async () => {
		await openEmptyConversation({ exists: false });

		expect(await screen.findByText(/在「Python 编程」中开始第一段学习/)).toBeTruthy();
		const starters = screen.getByRole("group", { name: "快捷提问" });
		expect(starters.querySelectorAll("button")).toHaveLength(3);

		// A starter only fills the composer: no conversation, no message.
		fireEvent.click(within(starters).getByRole("button", { name: "从一个例子讲起" }));
		expect(appStore.chatDraft).toContain("Python 编程");
		expect(coursesApi.startCourseLearning).not.toHaveBeenCalled();
		expect(chatStore.send).not.toHaveBeenCalled();
	});

	it("keeps the guidance out of a conversation that already has messages", async () => {
		setUrl("page=learn&course=course_python&session=s_old.jsonl");
		coursesApi.listCourses.mockResolvedValue([course("course_python", "Python 编程")]);
		sessionsStore.sessions = [sessionMeta("s_old.jsonl")] as never;
		sessionsStore.currentSessionId = "s_old.jsonl";
		learningApi.getLearningState.mockResolvedValue({ exists: false });
		chatStore.messages = [{ role: "user", content: "之前的问题" }, { role: "assistant", content: "之前的回答" }] as never;

		render(<LearnPage />);

		expect(await screen.findByText("之前的问题")).toBeTruthy();
		expect(screen.queryByText(/开始第一段学习/)).toBeNull();
		expect(screen.queryByRole("group", { name: "快捷提问" })).toBeNull();
	});

	it("keeps the learning-context sheet closed until the learner opens it", async () => {
		await openEmptyConversation({ exists: false });

		// E4.9g-P2-3: an overlay never appears on arrival, even when a real
		// checkpoint exists — and here there is none.
		expect(screen.queryByRole("region", { name: "学习上下文" })).toBeNull();
		expect(screen.queryByRole("heading", { name: "本次学习" })).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "学习状态" }));
		expect(await screen.findByRole("heading", { name: "本次学习" })).toBeTruthy();
		// Opening the sheet is not an initialise.
		expect(learningApi.initLearning).not.toHaveBeenCalled();
	});
});

describe("learn workbench — first send races (E4.8a)", () => {
	const openPython = async () => {
		setUrl("page=learn&course=course_python");
		coursesApi.listCourses.mockResolvedValue([
			course("course_python", "Python 编程"),
			course("course_math", "高等数学"),
		]);
		render(<LearnPage />);
		fireEvent.click(await screen.findByRole("button", { name: "允许 AI 对话使用模型知识" }));
		return await screen.findByRole("textbox", { name: "学习问题" });
	};

	it("drops a first send that is overtaken by a course switch", async () => {
		const input = await openPython();
		const create = deferred<ReturnType<typeof startedConversation>>();
		coursesApi.startCourseLearning.mockReturnValue(create.promise);
		const createUnbound = vi.spyOn(sessionsStore, "createSessionWith").mockResolvedValue(null);

		fireEvent.change(input, { target: { value: "A 课程的问题" } });
		fireEvent.click(screen.getByRole("button", { name: "发送" }));
		await waitFor(() => expect(coursesApi.startCourseLearning).toHaveBeenCalledTimes(1));

		// The learner switches to 高等数学 while the create is still in flight
		// (E4.8b: back to the course picker, then the other course).
		fireEvent.click(screen.getByRole("button", { name: /切换课程/ }));
		fireEvent.click(await screen.findByRole("button", { name: "选择课程：高等数学" }));
		await waitFor(() => expect(window.location.search).toContain("course=course_math"));

		create.resolve(startedConversation("s_python.jsonl"));
		await waitFor(() => expect(coursesApi.startCourseLearning).toHaveBeenCalledTimes(1));
		await new Promise((yes) => setTimeout(yes, 0));

		// A's result belongs to A: it is not opened under B, B never sends A's
		// question, and B's composer does not receive A's draft.
		expect(sessionsStore.openSession).not.toHaveBeenCalled();
		expect(chatStore.send).not.toHaveBeenCalled();
		expect(appStore.chatDraft).toBe("");
		// No fallback to an unbound Web conversation.
		expect(createUnbound).not.toHaveBeenCalled();
	});

	it("keeps the draft and reuses the request id when creation fails in the same course", async () => {
		const input = await openPython();
		coursesApi.startCourseLearning.mockRejectedValueOnce(new Error("队列忙"));
		const createUnbound = vi.spyOn(sessionsStore, "createSessionWith").mockResolvedValue(null);

		fireEvent.change(input, { target: { value: "重试的问题" } });
		fireEvent.click(screen.getByRole("button", { name: "发送" }));

		await waitFor(() => expect(appStore.chatDraft).toBe("重试的问题"));
		expect(chatStore.send).not.toHaveBeenCalled();
		const firstRequestId = coursesApi.startCourseLearning.mock.calls[0]?.[1]?.request_id;
		expect(firstRequestId).toBeTruthy();

		coursesApi.startCourseLearning.mockResolvedValueOnce(startedConversation("s_python.jsonl"));
		fireEvent.click(screen.getByRole("button", { name: "发送" }));

		await waitFor(() => expect(chatStore.send).toHaveBeenCalledWith("重试的问题", undefined, "s_python.jsonl", undefined, undefined, undefined, "course_python"));
		// The retry is the same intent: one idempotency key, no duplicate session.
		expect(coursesApi.startCourseLearning.mock.calls[1]?.[1]?.request_id).toBe(firstRequestId);
		expect(createUnbound).not.toHaveBeenCalled();
	});

	it("stops the send when the created conversation cannot be opened", async () => {
		const input = await openPython();
		coursesApi.startCourseLearning.mockResolvedValueOnce(startedConversation("s_python.jsonl"));
		vi.mocked(sessionsStore.openSession).mockRejectedValueOnce(new Error("加载会话超时"));
		const createUnbound = vi.spyOn(sessionsStore, "createSessionWith").mockResolvedValue(null);

		fireEvent.change(input, { target: { value: "打开失败的问题" } });
		fireEvent.click(screen.getByRole("button", { name: "发送" }));

		await waitFor(() => expect(coursesApi.startCourseLearning).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("加载会话超时"));

		// The conversation exists and stays bound; the prompt is simply not sent,
		// and no course-less replacement is created to "fix" the failure.
		expect(chatStore.send).not.toHaveBeenCalled();
		expect(createUnbound).not.toHaveBeenCalled();
		expect(appStore.chatDraft).toBe("打开失败的问题");
	});
});

describe("learn workbench — unclassified history (E4.8a)", () => {
	it("shows legacy Web history as read-only and never rebinds it", async () => {
		setUrl("page=learn&session=legacy.jsonl");
		coursesApi.listCourses.mockResolvedValue([course("course_python", "Python 编程")]);
		coursesApi.getSessionCourseContext.mockResolvedValue({
			session_id: "legacy.jsonl", unclassified: true, binding: null,
			course: null, task: null, source_ids: [], goal_ids: [],
		});
		sessionsStore.sessions = [sessionMeta("legacy.jsonl", { courseId: null })] as never;
		sessionsStore.currentSessionId = "legacy.jsonl";

		render(<LearnPage />);

		await waitFor(() => expect(screen.getByText(/未归类历史，仅供查看/)).toBeTruthy());
		// No composer, so opening the history cannot become a new turn.
		expect(screen.queryByRole("textbox", { name: "学习问题" })).toBeNull();
		expect(screen.queryByRole("button", { name: "发送" })).toBeNull();
		expect(coursesApi.startCourseLearning).not.toHaveBeenCalled();

		// Reading it neither creates a course binding nor hides the conversation.
		expect(screen.getByRole("button", { name: /未归类历史/ })).toBeTruthy();
		const row = sessionsStore.sessions.find((session) => session.id === "legacy.jsonl");
		expect(row?.course).toBeNull();
	});
});

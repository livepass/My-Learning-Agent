// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n/index.js";
import { CourseDetailPage } from "./CourseDetailPage.js";
import { coursesStore } from "../../stores/courses-store.js";
import { ApiError } from "../../api/client.js";

/**
 * Course detail page: URL-driven tabs, material status vs ownership, legacy
 * duplicate-session notice, and the draft-confirm conflict path.
 */

const api = vi.hoisted(() => ({
	getCourse: vi.fn(),
	listPlans: vi.fn(),
	getPlanDetail: vi.fn(),
	confirmPlan: vi.fn(),
	listCourseSources: vi.fn(),
	listCourseSourceCandidates: vi.fn(),
	getDailyPlans: vi.fn(),
	getCourseSessions: vi.fn(),
	getCourseLearner: vi.fn(),
	getCourseSettings: vi.fn(),
	getUnclassified: vi.fn(),
	getPlanSuggestions: vi.fn(),
	listCourses: vi.fn(),
	generatePlan: vi.fn(),
}));

vi.mock("../../api/courses.js", async () => {
	const actual = await vi.importActual<typeof import("../../api/courses.js")>("../../api/courses.js");
	return { ...actual, ...api };
});

const nav = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock("../shell/navigation.js", async () => {
	const actual = await vi.importActual<typeof import("../shell/navigation.js")>("../shell/navigation.js");
	return { ...actual, navigate: nav.navigate };
});

const course = {
	course_id: "course_python",
	title: "Python 编程",
	description: "从基础语法到异步编程。",
	status: "in_progress" as const,
	created_at: "2026-11-01T00:00:00.000Z",
	updated_at: "2026-11-01T00:00:00.000Z",
};

const detail = {
	course,
	counts: { goals: 1, plans: 1, tasks: 2, sessions: 1, sources: 1 },
	goals: [],
	plans: [],
	stages: [],
	tasks: [],
	sessions: [],
	sources: [],
};

const draftPlan = {
	plan_id: "plan_1",
	course_id: "course_python",
	title: "Python 基础 4 周",
	description: "",
	goal_id: null,
	status: "draft" as const,
	origin: "agent_suggested" as const,
	revision: 3,
	stage_count: 1,
	task_count: 2,
	completed_task_count: 0,
	created_at: "2026-11-01T00:00:00.000Z",
	updated_at: "2026-11-01T00:00:00.000Z",
};

function setUrl(query: string) {
	window.history.replaceState(null, "", `/?${query}`);
}

beforeEach(() => {
	vi.clearAllMocks();
	// jsdom has no native dialog implementation; the shared Dialog calls these.
	Object.defineProperties(HTMLDialogElement.prototype, {
		showModal: { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } },
		show: { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } },
		close: { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; } },
	});
	// Radix Select needs these in jsdom: it captures the pointer and scrolls the
	// highlighted option into view, neither of which jsdom implements.
	Element.prototype.hasPointerCapture = () => false;
	Element.prototype.setPointerCapture = () => undefined;
	Element.prototype.releasePointerCapture = () => undefined;
	Element.prototype.scrollIntoView = () => undefined;
	coursesStore.reset();
	api.getCourse.mockResolvedValue(detail);
	api.listPlans.mockResolvedValue([draftPlan]);
	api.getPlanDetail.mockResolvedValue({ plan: draftPlan, stages: [], tasks: [] });
	api.listCourseSources.mockResolvedValue([]);
	api.listCourseSourceCandidates.mockResolvedValue([]);
	api.getDailyPlans.mockResolvedValue({ as_of: "", generated_at: "", minutes_override: null, courses: [], total_planned_minutes: 0 });
	api.getCourseSessions.mockResolvedValue({ sessions: [] });
	api.getCourseLearner.mockResolvedValue({
		course, goals: [], knowledge_states: [],
		preferences: { explanation_style: [], practice_style: [], feedback_tone: [], avoid: [] },
		unclassified: { knowledge_states: 0, goals: 0 },
	});
	api.getCourseSettings.mockResolvedValue({ course_id: "course_python", daily_minutes: null, updated_at: null });
	api.getUnclassified.mockResolvedValue({ sessions: [], sources: [] });
	api.getPlanSuggestions.mockResolvedValue({ plan_id: "plan_1", revision: 3, suggestions: [], note: "" });
});

afterEach(async () => {
	cleanup();
	vi.restoreAllMocks();
	await act(async () => { await i18n.changeLanguage("zh-CN"); });
});

describe("course detail page", () => {
	it("renders the four tabs and opens the one named by the URL", async () => {
		setUrl("page=course&course=course_python&view=library");
		render(<CourseDetailPage />);

		await waitFor(() => expect(screen.getByRole("tab", { name: "课程知识库" })).toBeTruthy());
		expect(screen.getByRole("tab", { name: "学习计划" })).toBeTruthy();
		expect(screen.getByRole("tab", { name: "学习记录" })).toBeTruthy();
		expect(screen.getByRole("tab", { name: "学习概况" })).toBeTruthy();
		expect(screen.getByRole("tab", { name: "课程知识库" }).getAttribute("aria-selected")).toBe("true");
	});

	it("pushes a new URL entry when the tab changes", async () => {
		setUrl("page=course&course=course_python&view=plan");
		render(<CourseDetailPage />);

		await waitFor(() => expect(screen.getByRole("tab", { name: "学习记录" })).toBeTruthy());
		fireEvent.click(screen.getByRole("tab", { name: "学习记录" }));

		expect(nav.navigate).toHaveBeenCalledWith("course", {
			history: "push",
			course: { id: "course_python", view: "records" },
		});
	});

	it("shows the course header and counts from one server read", async () => {
		setUrl("page=course&course=course_python&view=plan");
		render(<CourseDetailPage />);

		await waitFor(() => expect(screen.getByText("Python 编程")).toBeTruthy());
		expect(screen.getByText("1 个目标")).toBeTruthy();
		expect(screen.getByText("2 个任务")).toBeTruthy();
	});

	it("separates an uploaded-but-unindexed source from an indexed one", async () => {
		setUrl("page=course&course=course_python&view=library");
		api.listCourseSources.mockResolvedValue([
			{
				binding_id: "b1", course_id: "course_python", source_id: "src_ok", status: "active",
				created_at: "2026-11-02T00:00:00.000Z", updated_at: "2026-11-02T00:00:00.000Z",
				source: {
					title: "Python 教程.pdf", status: "indexed", source_type: "pdf",
					passage_count: 42, page_count: 10, updated_at: "2026-11-02T00:00:00.000Z",
					indexed_at: "2026-11-02T00:00:00.000Z",
				},
			},
			{
				binding_id: "b2", course_id: "course_python", source_id: "src_fail", status: "active",
				created_at: "2026-11-02T00:00:00.000Z", updated_at: "2026-11-02T00:00:00.000Z",
				source: {
					title: "高数笔记.docx", status: "error", source_type: "docx",
					passage_count: 0, updated_at: "2026-11-02T00:00:00.000Z",
					error: "无法解析该文档",
				},
			},
		]);

		render(<CourseDetailPage />);

		await waitFor(() => expect(screen.getByText("已索引")).toBeTruthy());
		expect(screen.getByText("解析失败")).toBeTruthy();
		expect(screen.getByText(/无法解析该文档/)).toBeTruthy();
		expect(screen.getByRole("button", { name: /重试解析/ })).toBeTruthy();
	});

	it("does not present an unstarted draft plan's tasks as learning records (E4.6-R1)", async () => {
		setUrl("page=course&course=course_python&view=records");
		// The course snapshot carries every task because the draft editor needs
		// them; the records view must decide by "has this actually started".
		api.getCourse.mockResolvedValue({
			...detail,
			plans: [{ ...draftPlan, status: "draft", origin: "agent_suggested" }],
			stages: [{
				stage_id: "stage_1", course_id: "course_python", plan_id: "plan_1", title: "基础",
				description: "", order: 0,
				created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z",
			}],
			tasks: [{
				task_id: "task_1", course_id: "course_python", plan_id: "plan_1", stage_id: "stage_1",
				title: "阅读装饰器教材", order: 0, estimated_minutes: 25, difficulty: "standard",
				concept_ids: [], source_ids: [], status: "pending",
				created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z",
			}],
			sessions: [],
		});
		api.getCourseSessions.mockResolvedValue({ sessions: [] });

		render(<CourseDetailPage />);

		await waitFor(() => expect(screen.getByText("还没有学习记录")).toBeTruthy());
		expect(screen.queryByText("阅读装饰器教材")).toBeNull();
	});

	it("lists a task once it has really started, and keeps it after archiving (E4.6-R1)", async () => {
		setUrl("page=course&course=course_python&view=records");
		const started = {
			task_id: "task_1", course_id: "course_python", plan_id: "plan_1", stage_id: null,
			title: "阅读装饰器教材", order: 0, estimated_minutes: 25, difficulty: "standard" as const,
			concept_ids: [], source_ids: [], status: "in_progress" as const,
			created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z",
		};
		api.getCourse.mockResolvedValue({
			...detail,
			// The plan is already archived: history must not disappear with it.
			plans: [{ ...draftPlan, status: "archived", origin: "agent_suggested" }],
			stages: [],
			tasks: [started],
			sessions: [],
		});
		api.getCourseSessions.mockResolvedValue({
			sessions: [{
				binding_id: "b1", course_id: "course_python", session_id: "s1.jsonl",
				task_id: "task_1", origin: "task", created_at: "2026-11-02T00:00:00.000Z",
			}],
		});

		render(<CourseDetailPage />);

		await waitFor(() => expect(screen.getAllByText("阅读装饰器教材").length).toBeGreaterThan(0));
		// The task badge and the course header both read 「进行中」.
		expect(screen.getAllByText("进行中").length).toBeGreaterThan(0);
		expect(screen.queryByText("还没有学习记录")).toBeNull();
	});

	it("shows the real plan title when the records page is opened directly (E4.6-R2)", async () => {
		setUrl("page=course&course=course_python&view=records");
		// Opening the records view never loads the plan list endpoint, so the title
		// must come from the course snapshot the page already reads.
		api.getCourse.mockResolvedValue({
			...detail,
			plans: [{ ...draftPlan, title: "Python 基础 4 周", status: "active" }],
			stages: [{
				stage_id: "stage_1", course_id: "course_python", plan_id: "plan_1", title: "基础",
				description: "", order: 0,
				created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z",
			}],
			tasks: [{
				task_id: "task_1", course_id: "course_python", plan_id: "plan_1", stage_id: "stage_1",
				title: "阅读装饰器教材", order: 0, estimated_minutes: 25, difficulty: "standard",
				concept_ids: [], source_ids: [], status: "in_progress",
				created_at: "2026-11-01T00:00:00.000Z", updated_at: "2026-11-01T00:00:00.000Z",
			}],
			sessions: [],
		});
		api.getCourseSessions.mockResolvedValue({ sessions: [] });

		render(<CourseDetailPage />);

		await waitFor(() => expect(screen.getByText("Python 基础 4 周")).toBeTruthy());
		// The raw id must never be the fallback label.
		expect(screen.queryByText("plan_1")).toBeNull();
	});

	it("reports legacy duplicate task bindings without deleting anything", async () => {
		setUrl("page=course&course=course_python&view=records");
		api.getCourseSessions.mockResolvedValue({
			sessions: [{
				binding_id: "b1", course_id: "course_python", session_id: "s1.jsonl",
				task_id: "task_1", origin: "task", created_at: "2026-11-02T00:00:00.000Z",
			}],
			duplicate_task_bindings: [{
				task_id: "task_1",
				session_ids: ["s1.jsonl", "s2.jsonl"],
				note: "历史遗留：同一任务存在多个会话。系统保留全部会话与学习记录，本次不自动清理。",
			}],
		});

		render(<CourseDetailPage />);

		await waitFor(() => expect(screen.getByText(/历史遗留：同一任务存在多个会话/)).toBeTruthy());
		expect(screen.getByText(/s1\.jsonl、s2\.jsonl/)).toBeTruthy();
		// No delete control is offered for history.
		expect(screen.queryByRole("button", { name: /删除/ })).toBeNull();
	});

	it("defaults AI plan generation to the course material once sources load", async () => {
		setUrl("page=course&course=course_python&view=plan");
		// Sources arrive after the panel mounts; the basis must follow them.
		api.listCourseSources.mockResolvedValue([{
			binding_id: "b1", course_id: "course_python", source_id: "src_ok", status: "active",
			created_at: "2026-11-02T00:00:00.000Z", updated_at: "2026-11-02T00:00:00.000Z",
			source: {
				title: "Python 教程.md", status: "indexed", sealed: true, source_type: "markdown",
				passage_count: 5, updated_at: "2026-11-02T00:00:00.000Z",
				indexed_at: "2026-11-02T00:00:00.000Z",
			},
		}]);

		render(<CourseDetailPage />);

		await waitFor(() => expect(screen.getByRole("button", { name: /AI 生成草稿/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: /AI 生成草稿/ }));

		const basis = await screen.findByLabelText("规划依据");
		await waitFor(() => expect(basis.textContent).toContain("基于课程教材"));
	});

	it("offers a source that belongs to another course in 关联已有资料 (E4.6a)", async () => {
		setUrl("page=course&course=course_python&view=library");
		api.listCourseSourceCandidates.mockResolvedValue([{
			source_id: "l2src_shared",
			title: "高等数学讲义.md",
			source_type: "markdown",
			status: "indexed",
			passage_count: 8,
			bound_to_current: false,
			courses: [{ course_id: "course_math", title: "高等数学" }],
		}]);

		render(<CourseDetailPage />);

		const trigger = await screen.findByLabelText("选择已有资料");
		// Radix opens its listbox from the keyboard in jsdom.
		fireEvent.keyDown(trigger, { key: "ArrowDown" });
		const option = await screen.findByRole("option", { name: /高等数学讲义\.md/ });
		expect(option.textContent).toContain("已在 高等数学");
	});

	it("surfaces a plan-confirm version conflict and keeps the newer revision", async () => {
		setUrl("page=course&course=course_python&view=plan");
		api.confirmPlan.mockRejectedValueOnce(
			new ApiError(409, "course_conflict", { error: "course_conflict", revision: 5 }),
		);
		api.listPlans
			.mockResolvedValueOnce([draftPlan])
			.mockResolvedValue([{ ...draftPlan, revision: 5 }]);

		render(<CourseDetailPage />);

		await waitFor(() => expect(screen.getByRole("button", { name: /确认启用/ })).toBeTruthy());
		fireEvent.click(screen.getByRole("button", { name: /确认启用/ }));

		// E4.9e: the conflict text is localized at render time; the revision it
		// names must still be the one the server re-read.
		await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("5"));
		expect(api.listPlans.mock.calls.length).toBeGreaterThanOrEqual(2);
	});

	it("does not carry one dialog's failure into the other dialog (E4.6b)", async () => {
		setUrl("page=course&course=course_python&view=plan");
		api.listCourseSources.mockResolvedValue([{
			binding_id: "b1", course_id: "course_python", source_id: "src_ok", status: "active",
			created_at: "2026-11-02T00:00:00.000Z", updated_at: "2026-11-02T00:00:00.000Z",
			source: {
				title: "Python 教程.md", status: "indexed", sealed: true, source_type: "markdown",
				passage_count: 5, updated_at: "2026-11-02T00:00:00.000Z",
				indexed_at: "2026-11-02T00:00:00.000Z",
			},
		}]);
		api.generatePlan.mockRejectedValueOnce(new ApiError(502, "模型调用失败，请重试。"));

		render(<CourseDetailPage />);

		fireEvent.click(await screen.findByRole("button", { name: /AI 生成草稿/ }));
		fireEvent.click(await screen.findByRole("button", { name: "生成草稿" }));
		// E4.9e: an unrecognized failure is shown as the localized generic
		// message, not the raw server sentence.
		const aiDialog = await screen.findByRole("dialog");
		await waitFor(() => expect(aiDialog.textContent).toContain("请求失败"));

		// Close the AI dialog and open the manual one: it never calls the model,
		// so it must not present the model failure as its own.
		fireEvent.click(screen.getByRole("button", { name: "取消" }));
		fireEvent.click(await screen.findByRole("button", { name: /手动创建/ }));

		const manualDialog = await screen.findByRole("dialog");
		expect(manualDialog.textContent).not.toContain("请求失败");
	});
});

describe("course detail — plan lifecycle actions (E4.7)", () => {
	const withPlan = (plan: Record<string, unknown>) => ({
		...detail,
		plans: [plan],
		stages: [],
		tasks: [],
		sessions: [],
	});

	beforeEach(() => {
		api.getPlanDetail.mockResolvedValue({
			plan: { ...draftPlan, status: "active" },
			stages: [],
			tasks: [],
		});
		api.getPlanSuggestions.mockResolvedValue({ plan_id: "plan_1", revision: 3, suggestions: [], note: "" });
	});

	it("offers edit, confirm and delete for a draft", async () => {
		setUrl("page=course&course=course_python&view=plan");
		// Two drafts: the second one is not selected until its row is clicked,
		// which is exactly the case where selecting and editing must both apply.
		const second = { ...draftPlan, plan_id: "plan_2", title: "Python 进阶 2 周", revision: 1 };
		api.getPlanDetail.mockImplementation(async (_courseId: string, planId: string) => ({
			plan: planId === "plan_2" ? { ...second, status: "draft" as const } : { ...draftPlan, status: "draft" as const },
			stages: [],
			tasks: [],
		}));
		api.getCourse.mockResolvedValue({
			...detail,
			plans: [{ ...draftPlan, started_task_count: 0 }, { ...second, started_task_count: 0 }],
			stages: [],
			tasks: [],
			sessions: [],
		});
		api.listPlans.mockResolvedValue([
			{ ...draftPlan, started_task_count: 0 },
			{ ...second, started_task_count: 0 },
		]);

		render(<CourseDetailPage />);

		await waitFor(() => expect(screen.getAllByRole("button", { name: /确认启用/ }).length).toBe(2));
		// The row action is 「编辑」; the detail header's 「编辑草稿」 is separate.
		expect(screen.getAllByRole("button", { name: "编辑" }).length).toBe(2);
		expect(screen.getAllByRole("button", { name: "删除" }).length).toBe(2);
		// A draft is not a record: the records shortcut is not offered yet.
		expect(screen.queryByRole("button", { name: "查看记录" })).toBeNull();

		// Selecting and editing in one click must open the editor: the selection
		// effect may not close the editor it just opened.
		fireEvent.click(screen.getAllByRole("button", { name: "编辑" })[1]!);
		await waitFor(() => expect(screen.getByRole("button", { name: "保存草稿" })).toBeTruthy());
		expect(screen.getByRole("heading", { name: "Python 进阶 2 周" })).toBeTruthy();
	});

	it("offers archive and delete for a confirmed plan that has not started", async () => {
		setUrl("page=course&course=course_python&view=plan");
		api.getCourse.mockResolvedValue(withPlan({ ...draftPlan, status: "active", started_task_count: 0 }));
		api.listPlans.mockResolvedValue([{ ...draftPlan, status: "active", started_task_count: 0 }]);

		render(<CourseDetailPage />);

		await waitFor(() => expect(screen.getByRole("button", { name: /归档/ })).toBeTruthy());
		expect(screen.getByRole("button", { name: /删除/ })).toBeTruthy();
	});

	it("offers archive and records once the plan has started", async () => {
		setUrl("page=course&course=course_python&view=plan");
		api.getCourse.mockResolvedValue(withPlan({ ...draftPlan, status: "active", started_task_count: 1 }));
		api.listPlans.mockResolvedValue([{ ...draftPlan, status: "active", started_task_count: 1 }]);

		render(<CourseDetailPage />);

		await waitFor(() => expect(screen.getByRole("button", { name: "查看记录" })).toBeTruthy());
		expect(screen.getByRole("button", { name: /归档/ })).toBeTruthy();
		// No permanent delete is offered for a plan that already holds history.
		expect(screen.queryByRole("button", { name: /删除/ })).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "查看记录" }));
		expect(nav.navigate).toHaveBeenCalledWith("course", {
			history: "push",
			course: { id: "course_python", view: "records" },
		});
	});
});

describe("course detail — archived plan cleanup (E4.7-R1)", () => {
	const archivedPlan = (started: number) => ({
		...draftPlan,
		status: "archived" as const,
		origin: "user" as const,
		started_task_count: started,
	});

	beforeEach(() => {
		api.getPlanDetail.mockResolvedValue({
			plan: archivedPlan(0),
			stages: [],
			tasks: [],
		});
		api.getPlanSuggestions.mockResolvedValue({ plan_id: "plan_1", revision: 3, suggestions: [], note: "" });
	});

	it("offers delete for an archived plan that never started", async () => {
		setUrl("page=course&course=course_python&view=plan");
		api.getCourse.mockResolvedValue({ ...detail, plans: [archivedPlan(0)], stages: [], tasks: [], sessions: [] });
		api.listPlans.mockResolvedValue([archivedPlan(0)]);

		render(<CourseDetailPage />);

		await waitFor(() => expect(screen.getByRole("button", { name: "查看记录" })).toBeTruthy());
		expect(screen.getByRole("button", { name: "删除" })).toBeTruthy();

		fireEvent.click(screen.getByRole("button", { name: "删除" }));
		// The dialog is the only delete path: opening it must not remove anything.
		await waitFor(() => expect(screen.getByRole("dialog", { name: "删除学习计划确认" })).toBeTruthy());
	});

	it("keeps an archived plan with real records read-only", async () => {
		setUrl("page=course&course=course_python&view=plan");
		api.getCourse.mockResolvedValue({ ...detail, plans: [archivedPlan(1)], stages: [], tasks: [], sessions: [] });
		api.listPlans.mockResolvedValue([archivedPlan(1)]);

		render(<CourseDetailPage />);

		await waitFor(() => expect(screen.getByRole("button", { name: "查看记录" })).toBeTruthy());
		expect(screen.queryByRole("button", { name: "删除" })).toBeNull();
	});

	it("explains the source and evidence count once on the overview tab (F02)", async () => {
		// The overview lists the same `evidence_ids` the course learner view does,
		// so it needs the same caveats — once for the region, not per row.
		setUrl("page=course&course=course_python&view=overview");
		api.getCourseLearner.mockResolvedValue({
			course,
			goals: [],
			knowledge_states: [
				{ concept_id: "k1", concept_name: "装饰器", domain: "python", mastery: 0.5,
				  confidence: 0.5, stability: 0.5, evidence_ids: ["e1", "e2"],
				  diagnosis: "已理解闭包。", next_actions: [], origin: "derived", state_label: "learning" },
				{ concept_id: "k2", concept_name: "异步生成器", domain: "python", mastery: 0.3,
				  confidence: 0.4, stability: 0.4, evidence_ids: ["legacy_1"],
				  diagnosis: "证据较少。", next_actions: [], origin: "legacy", provenance_unknown: true },
			],
			preferences: { explanation_style: [], practice_style: [], feedback_tone: [], avoid: [] },
			unclassified: { knowledge_states: 0, goals: 0 },
		});

		render(<CourseDetailPage />);

		await waitFor(() => expect(screen.getByText("装饰器")).toBeTruthy());
		const notes = document.querySelectorAll(".mla-provenance__region-notes");
		expect(notes).toHaveLength(1);
		expect(notes[0].textContent).toContain("不代表证据质量或可信度认证");
		expect(notes[0].textContent).toContain("不等于独立学习或练习次数");
		// Both rows still show their own count.
		expect(screen.getByText("证据标识 2 个")).toBeTruthy();
		expect(screen.getByText("证据标识 1 个")).toBeTruthy();
		// Once for the region, not once per row.
		expect((document.body.textContent ?? "").split("不等于独立学习或练习次数")).toHaveLength(2);
	});
});

/**
 * E4.9i-P2-7 (T01/T02) — the third view must use the same state vocabulary.
 *
 * 学习概况 kept its own mapping: `isWeak(state_label) ? warning : success`.
 * `unknown`, a missing label and an unrecognised label are all "not weak", so
 * all three were painted **success** — the one claim the state engine never
 * made. The illegal value was also printed verbatim, because the local lookup
 * fell back to the raw server string.
 *
 * The other two views already render `KnowledgeStateBadge` (P2-1/P2-2), so the
 * expectations here are the same ones those views already meet.
 */
describe("学习概况 — knowledge state semantics (E4.9i-P2-7)", () => {
	const view = (states: Array<Record<string, unknown>>) => ({
		course,
		goals: [],
		knowledge_states: states.map((state) => ({
			domain: "python", mastery: 0.5, confidence: 0.5, stability: 0.5,
			evidence_ids: ["e1"], diagnosis: "", next_actions: [],
			origin: "derived", ...state,
		})),
		preferences: { explanation_style: [], practice_style: [], feedback_tone: [], avoid: [] },
		unclassified: { knowledge_states: 0, goals: 0 },
	});

	async function renderOverview(states: Array<Record<string, unknown>>) {
		setUrl("page=course&course=course_python&view=overview");
		api.getCourseLearner.mockResolvedValue(view(states));
		render(<CourseDetailPage />);
		await screen.findByText(String(states[0].concept_name));
	}

	/** The state badge of one overview row: the first badge beside the name. */
	function overviewBadge(conceptName: string): HTMLElement {
		const name = [...document.querySelectorAll(".mla-state-row strong")]
			.find((el) => el.textContent === conceptName);
		if (!name) throw new Error(`no overview row for ${conceptName}`);
		const badge = name.parentElement!.querySelector(".mla-badge");
		if (!badge) throw new Error(`no badge for ${conceptName}`);
		return badge as HTMLElement;
	}

	function toneOf(conceptName: string): string {
		const className = overviewBadge(conceptName).className;
		for (const tone of ["success", "warning", "danger", "accent"]) {
			if (className.includes(`mla-badge--${tone}`)) return tone;
		}
		return "neutral";
	}

	it("T01-1 renders unknown as 证据不足 with a neutral tone, never success", async () => {
		await renderOverview([
			{ concept_id: "k1", concept_name: "装饰器", mastery: 0.9, state_label: "unknown" },
		]);
		expect(overviewBadge("装饰器").textContent).toBe("证据不足");
		expect(toneOf("装饰器")).toBe("neutral");
	});

	it("T01-2 renders a missing label as 证据不足, never success", async () => {
		await renderOverview([
			{ concept_id: "k1", concept_name: "异步生成器", mastery: 0.9 },
		]);
		expect(overviewBadge("异步生成器").textContent).toBe("证据不足");
		expect(toneOf("异步生成器")).toBe("neutral");
	});

	it("T01-3 degrades an illegal label to 证据不足 without leaking it", async () => {
		await renderOverview([
			{ concept_id: "k1", concept_name: "元类", mastery: 0.9, state_label: "brand_new_state" },
		]);
		expect(overviewBadge("元类").textContent).toBe("证据不足");
		expect(toneOf("元类")).toBe("neutral");
		expect(document.body.textContent).not.toContain("brand_new_state");
	});

	it("T01-4 translates all six states exactly as the other two views do", async () => {
		await renderOverview([
			{ concept_id: "k1", concept_name: "证据不足概念", state_label: "unknown" },
			{ concept_id: "k2", concept_name: "学习中概念", state_label: "learning" },
			{ concept_id: "k3", concept_name: "不稳定概念", state_label: "fragile" },
			{ concept_id: "k4", concept_name: "待复习概念", state_label: "review_due" },
			{ concept_id: "k5", concept_name: "稳定概念", state_label: "stable" },
			{ concept_id: "k6", concept_name: "误区概念", state_label: "misconception" },
		]);

		const expected = [
			["证据不足概念", "证据不足", "neutral"],
			["学习中概念", "学习中", "accent"],
			["不稳定概念", "不稳定", "warning"],
			["待复习概念", "待复习", "warning"],
			["稳定概念", "稳定", "success"],
			["误区概念", "存在误区", "danger"],
		] as const;
		for (const [name, label, tone] of expected) {
			expect(overviewBadge(name).textContent, name).toBe(label);
			expect(toneOf(name), name).toBe(tone);
		}
	});

	it("T02-5 uses the English labels on the overview tab, with no Chinese leakage", async () => {
		await act(async () => { await i18n.changeLanguage("en"); });
		await renderOverview([
			{ concept_id: "k1", concept_name: "Substitute words", state_label: "learning" },
			{ concept_id: "k2", concept_name: "Connector logic", state_label: "unknown" },
			{ concept_id: "k3", concept_name: "Cloze", state_label: "stable" },
		]);

		expect(overviewBadge("Substitute words").textContent).toBe("Learning");
		expect(overviewBadge("Connector logic").textContent).toBe("Insufficient evidence");
		expect(overviewBadge("Cloze").textContent).toBe("Stable");
		expect(document.body.textContent).not.toContain("学习中");
		expect(document.body.textContent).not.toContain("证据不足");
	});
});

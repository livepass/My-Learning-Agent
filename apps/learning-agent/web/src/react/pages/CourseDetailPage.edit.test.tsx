// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n/index.js";
import { renderWithTooltipProvider as render } from "../test-utils.js";
import { CourseDetailPage } from "./CourseDetailPage.js";
import { coursesStore } from "../../stores/courses-store.js";
import { sessionsStore } from "../../stores/sessions-store.js";
import { ApiError } from "../../api/client.js";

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
	updateCourse: vi.fn(),
}));

vi.mock("../../api/courses.js", async () => {
	const actual = await vi.importActual<typeof import("../../api/courses.js")>("../../api/courses.js");
	return { ...actual, ...api };
});

vi.mock("../shell/navigation.js", async () => {
	const actual = await vi.importActual<typeof import("../shell/navigation.js")>("../shell/navigation.js");
	return { ...actual, navigate: vi.fn() };
});

const course = {
	course_id: "course_python",
	title: "Python 程序设计",
	description: "从零开始学习 Python。",
	status: "in_progress" as const,
	created_at: "2026-11-01T00:00:00.000Z",
	updated_at: "2026-11-01T00:00:00.000Z",
};

const detail = {
	course,
	counts: { goals: 1, plans: 1, tasks: 1, sessions: 1, sources: 0 },
	goals: [],
	plans: [],
	stages: [],
	tasks: [],
	sessions: [],
	sources: [],
};

function setUrl(query: string) {
	window.history.replaceState(null, "", `/?${query}`);
}

beforeEach(() => {
	vi.clearAllMocks();
	Object.defineProperties(HTMLDialogElement.prototype, {
		showModal: { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } },
		show: { configurable: true, value: function (this: HTMLDialogElement) { this.open = true; } },
		close: { configurable: true, value: function (this: HTMLDialogElement) { this.open = false; } },
	});
	Element.prototype.hasPointerCapture = () => false;
	Element.prototype.setPointerCapture = () => undefined;
	Element.prototype.releasePointerCapture = () => undefined;
	Element.prototype.scrollIntoView = () => undefined;
	coursesStore.reset();
	sessionsStore.refresh = vi.fn(async () => undefined);
	api.getCourse.mockResolvedValue(detail);
	api.listPlans.mockResolvedValue([]);
	api.getPlanDetail.mockResolvedValue(null);
	api.listCourseSources.mockResolvedValue([]);
	api.listCourseSourceCandidates.mockResolvedValue([]);
	api.getDailyPlans.mockResolvedValue({ as_of: "", generated_at: "", minutes_override: null, courses: [], total_planned_minutes: 0 });
	api.getCourseSessions.mockResolvedValue({ sessions: [] });
	api.getCourseLearner.mockResolvedValue({
		course,
		goals: [],
		knowledge_states: [],
		preferences: { explanation_style: [], practice_style: [], feedback_tone: [], avoid: [] },
		unclassified: { knowledge_states: 0, goals: 0 },
	});
	api.getCourseSettings.mockResolvedValue({ course_id: "course_python", daily_minutes: null, updated_at: null });
	api.getUnclassified.mockResolvedValue({ sessions: [], sources: [] });
	api.getPlanSuggestions.mockResolvedValue({ plan_id: "", revision: 1, suggestions: [], note: "" });
	api.listCourses.mockResolvedValue([{ ...course, counts: detail.counts }]);
	setUrl("page=course&course=course_python&view=overview");
});

afterEach(async () => {
	cleanup();
	vi.restoreAllMocks();
	await act(async () => { await i18n.changeLanguage("zh-CN"); });
});

async function openEditDialog() {
	render(<CourseDetailPage />);
	await waitFor(() => expect(screen.getByRole("button", { name: "课程管理" })).toBeTruthy());
	fireEvent.pointerDown(screen.getByRole("button", { name: "课程管理" }), { button: 0, pointerType: "mouse" });
	const item = await screen.findByRole("menuitem", { name: "编辑课程" });
	fireEvent.click(item);
	const dialog = await screen.findByRole("dialog", { name: "编辑课程" });
	return dialog;
}

describe("E5.3-A-R2.4 P3: course edit dialog", () => {
	it("C01/C02: exposes 编辑课程 in the management menu and prefills the current values", async () => {
		const dialog = await openEditDialog();
		const name = within(dialog).getByLabelText("课程名称") as HTMLInputElement;
		const description = within(dialog).getByLabelText("课程说明（可选）") as HTMLTextAreaElement;
		expect(name.value).toBe("Python 程序设计");
		expect(description.value).toBe("从零开始学习 Python。");
	});

	it("C03/C08: saves the edited title and description through PATCH without changing the course id", async () => {
		const updated = { ...course, title: "Python 程序设计基础", description: "更新后的说明。", updated_at: "2026-11-02T00:00:00.000Z" };
		api.updateCourse.mockResolvedValue(updated);
		api.getCourse.mockResolvedValue({ ...detail, course: updated });

		const dialog = await openEditDialog();
		fireEvent.change(within(dialog).getByLabelText("课程名称"), { target: { value: "Python 程序设计基础" } });
		fireEvent.change(within(dialog).getByLabelText("课程说明（可选）"), { target: { value: "更新后的说明。" } });
		fireEvent.click(within(dialog).getByRole("button", { name: "保存修改" }));

		await waitFor(() => expect(api.updateCourse).toHaveBeenCalledWith("course_python", {
			title: "Python 程序设计基础",
			description: "更新后的说明。",
		}));
		await waitFor(() => expect(screen.queryByRole("dialog", { name: "编辑课程" })).toBeNull());
		expect(await screen.findByText("Python 程序设计基础")).toBeTruthy();
		// The list/detail refresh used the same id; no create path was invoked.
		expect(api.getCourse).toHaveBeenLastCalledWith("course_python", expect.anything());
		expect(coursesStore.detail?.course.course_id).toBe("course_python");
		expect(sessionsStore.refresh).toHaveBeenCalled();
	});

	it("C04: cancel leaves the course untouched and discards the draft", async () => {
		const dialog = await openEditDialog();
		fireEvent.change(within(dialog).getByLabelText("课程名称"), { target: { value: "不应保存的名称" } });
		fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
		await waitFor(() => expect(screen.queryByRole("dialog", { name: "编辑课程" })).toBeNull());
		expect(api.updateCourse).not.toHaveBeenCalled();
		expect(coursesStore.detail?.course.title).toBe("Python 程序设计");

		cleanup();
		const reopened = await openEditDialog();
		expect((within(reopened).getByLabelText("课程名称") as HTMLInputElement).value).toBe("Python 程序设计");
	});

	it("C05: rejects empty, whitespace-only, over-long titles and over-long descriptions", async () => {
		const dialog = await openEditDialog();
		const name = within(dialog).getByLabelText("课程名称") as HTMLInputElement;
		const description = within(dialog).getByLabelText("课程说明（可选）") as HTMLTextAreaElement;
		const save = within(dialog).getByRole("button", { name: "保存修改" });

		fireEvent.change(name, { target: { value: "   " } });
		fireEvent.click(save);
		expect((await within(dialog).findByRole("alert")).textContent).toContain("请填写课程名称");

		fireEvent.change(name, { target: { value: "x".repeat(121) } });
		fireEvent.click(save);
		expect((await within(dialog).findByRole("alert")).textContent).toContain("120");

		fireEvent.change(name, { target: { value: "合法名称" } });
		fireEvent.change(description, { target: { value: "d".repeat(4001) } });
		fireEvent.click(save);
		expect((await within(dialog).findByRole("alert")).textContent).toContain("4000");

		expect(api.updateCourse).not.toHaveBeenCalled();
		expect(screen.getByRole("dialog", { name: "编辑课程" })).toBeTruthy();
	});

	it("C06: prevents duplicate submits while the first save is still pending", async () => {
		let resolveUpdate!: (value: typeof course) => void;
		api.updateCourse.mockReturnValue(new Promise((resolve) => { resolveUpdate = resolve; }));
		const dialog = await openEditDialog();
		fireEvent.change(within(dialog).getByLabelText("课程名称"), { target: { value: "Python 程序设计基础" } });
		const save = within(dialog).getByRole("button", { name: "保存修改" });
		fireEvent.click(save);
		await waitFor(() => expect(within(dialog).getByRole("button", { name: "正在保存…" })).toHaveProperty("disabled", true));
		fireEvent.click(within(dialog).getByRole("button", { name: "正在保存…" }));
		expect(api.updateCourse).toHaveBeenCalledTimes(1);

		await act(async () => {
			resolveUpdate({ ...course, title: "Python 程序设计基础" });
		});
		await waitFor(() => expect(screen.queryByRole("dialog", { name: "编辑课程" })).toBeNull());
	});

	it("C07: a failed save keeps the dialog open with the typed values and shows an error", async () => {
		api.updateCourse.mockRejectedValue(new ApiError(500, "boom", { error: "server_error" }));
		const dialog = await openEditDialog();
		const name = within(dialog).getByLabelText("课程名称") as HTMLInputElement;
		const description = within(dialog).getByLabelText("课程说明（可选）") as HTMLTextAreaElement;
		fireEvent.change(name, { target: { value: "保留的标题" } });
		fireEvent.change(description, { target: { value: "保留的说明" } });
		fireEvent.click(within(dialog).getByRole("button", { name: "保存修改" }));

		await waitFor(() => expect(within(dialog).getByRole("alert")).toBeTruthy());
		expect(name.value).toBe("保留的标题");
		expect(description.value).toBe("保留的说明");
		expect(screen.getByRole("dialog", { name: "编辑课程" })).toBeTruthy();
		expect(within(dialog).getByRole("button", { name: "保存修改" })).toHaveProperty("disabled", false);
	});

	it("keeps archived courses read-only: 编辑课程 is disabled in the menu", async () => {
		api.getCourse.mockResolvedValue({ ...detail, course: { ...course, status: "archived" as const } });
		render(<CourseDetailPage />);
		await waitFor(() => expect(screen.getByText("Python 程序设计")).toBeTruthy());
		fireEvent.pointerDown(screen.getByRole("button", { name: "课程管理" }), { button: 0, pointerType: "mouse" });
		const item = await screen.findByRole("menuitem", { name: "编辑课程" });
		expect(item.getAttribute("aria-disabled")).toBe("true");
	});
});

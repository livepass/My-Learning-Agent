import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { appStore } from "../../stores/app-store.js";
import { NAVIGATION_HISTORY_CHANGE_EVENT } from "../../stores/navigation-history.js";
import { AppShell } from "./AppShell.js";
import { coursesStore } from "../../stores/courses-store.js";
import { navigate } from "./navigation.js";
import { TooltipProvider } from "../ui/index.js";
import "../../i18n/index.js";

vi.mock("./navigation.js", async importActual => ({
	...await importActual<typeof import("./navigation.js")>(),
	startShellNavigation: () => () => {},
	navigate: vi.fn(),
}));

afterEach(() => {
	cleanup();
	coursesStore.courses = [];
	vi.clearAllMocks();
});

it("renders real non-archived courses and changes layout without navigating or losing children", () => {
	coursesStore.courses = (["in_progress", "archived"] as const).map((status, i) => ({
		course_id: "course_" + i, title: "科目" + i, status, description: "", created_at: "", updated_at: "",
		counts: { goals: 0, plans: 0, tasks: 0, sessions: 0, sources: 0 },
	}));
	render(<TooltipProvider><AppShell><input aria-label="draft" /></AppShell></TooltipProvider>);
	const rail = within(screen.getByRole("complementary"));
	expect(rail.getByText("知屿")).toBeTruthy();
	expect(rail.queryByText("科目1")).toBeNull();
	const draft = screen.getByLabelText("draft");
	fireEvent.change(draft, { target: { value: "保留" } });
	const toggle = rail.getByRole("button", { expanded: true });
	fireEvent.click(toggle);
	expect(toggle.getAttribute("aria-expanded")).toBe("false");
	expect(screen.getByDisplayValue("保留")).toBe(draft);
	expect(navigate).not.toHaveBeenCalled();
	fireEvent.click(toggle);
	fireEvent.click(rail.getByText("科目0"));
	expect(navigate).toHaveBeenCalledWith("course", { history: "push", course: { id: "course_0", view: "plan" } });
});

it("tracks course changes and browser history while the course page stays mounted", () => {
	const original = window.location.href;
	const page = appStore.activePage;
	try {
		appStore.applyPage("course");
		coursesStore.courses = ["a", "b"].map(id => ({
			course_id: id, title: id, status: "in_progress" as const, description: "", created_at: "", updated_at: "",
			counts: { goals: 0, plans: 0, tasks: 0, sessions: 0, sources: 0 },
		}));
		window.history.replaceState(null, "", "?page=course&course=a");
		render(<TooltipProvider><AppShell><div /></AppShell></TooltipProvider>);
		const rail = within(screen.getByRole("complementary"));
		expect(rail.getByRole("button", { current: "page" }).textContent).toBe("a");
		for (const [id, event] of [["b", NAVIGATION_HISTORY_CHANGE_EVENT], ["a", "popstate"]] as const) {
			act(() => {
				window.history.replaceState(null, "", "?page=course&course=" + id);
				window.dispatchEvent(new Event(event));
			});
			expect(rail.getByRole("button", { current: "page" }).textContent).toBe(id);
		}
	} finally {
		cleanup();
		appStore.applyPage(page);
		window.history.replaceState(null, "", original);
	}
});

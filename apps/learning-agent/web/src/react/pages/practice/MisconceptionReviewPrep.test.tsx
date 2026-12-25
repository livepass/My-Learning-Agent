// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../../i18n/index.js";
import { getMisconceptionEvidenceSummary, type MisconceptionEvidenceSummary } from "../../../api/learner.js";
import { getCourseSessions } from "../../../api/courses.js";
import { requestMisconceptionReviewTarget } from "../../../api/learning.js";
import { coursesStore } from "../../../stores/courses-store.js";
import { learningStore } from "../../../stores/learning-store.js";
import { sessionsStore } from "../../../stores/sessions-store.js";
import { MisconceptionReviewPrep } from "./MisconceptionReviewPrep.js";
import { useMisconceptionReview } from "./useMisconceptionReview.js";

/**
 * E5.2-B3-P4 (feature D) — the review preparation screen, end to end at the
 * component level.
 *
 * The hook is exercised for real (no state stubbing) against mocked API reads,
 * so these cases cover the sequencing the screen promises:
 *
 *   record → course → session → server target → generate
 *
 * and the refusals it must show rather than work around:
 *
 *   - a record that is no longer closed;
 *   - a record with no course;
 *   - the server refusing the target (and the record being re-read).
 */

vi.mock("../../../api/learner.js", async () => {
	const actual = await vi.importActual<typeof import("../../../api/learner.js")>("../../../api/learner.js");
	return {
		...actual,
		getMisconceptionEvidenceSummary: vi.fn(),
		confirmMisconceptionClosure: vi.fn(),
	};
});
vi.mock("../../../api/courses.js", async () => {
	const actual = await vi.importActual<typeof import("../../../api/courses.js")>("../../../api/courses.js");
	return { ...actual, getCourseSessions: vi.fn(), startCourseLearning: vi.fn() };
});
vi.mock("../../../api/learning.js", async () => {
	const actual = await vi.importActual<typeof import("../../../api/learning.js")>("../../../api/learning.js");
	return {
		...actual,
		requestMisconceptionReviewTarget: vi.fn(),
		generateLearningQuestion: vi.fn(),
	};
});

const summary = (overrides: Partial<MisconceptionEvidenceSummary> = {}): MisconceptionEvidenceSummary => ({
	misconception_id: "misc_1",
	concept_id: "concept_a",
	description: "认为赋值会创建独立副本",
	status: "resolved",
	proposed_resolved: false,
	independent_item_count: 2,
	last_evidence_at: "2026-11-20T00:00:00.000Z",
	last_verdict: "correct_understanding",
	manual_status: true,
	...overrides,
});

/** The real hook, wrapped in the screen the page renders. */
function Harness({ onGenerate }: { onGenerate: () => void }) {
	const state = useMisconceptionReview();
	return (
		<MisconceptionReviewPrep
			state={state}
			onGenerate={onGenerate}
			onCancel={() => undefined}
			generating={false}
		/>
	);
}

beforeEach(() => {
	vi.clearAllMocks();
	window.history.replaceState(
		null,
		"",
		"/?page=practice&intent=misconception_review&review_misconception_id=misc_1&review_concept_id=concept_a&review_course_id=course_a",
	);
	vi.mocked(getMisconceptionEvidenceSummary).mockResolvedValue({ policy: "suggest", items: [summary()] });
	vi.mocked(getCourseSessions).mockResolvedValue({
		sessions: [{
			binding_id: "b1",
			course_id: "course_a",
			session_id: "s1.jsonl",
			task_id: "task_1",
			origin: "task",
			created_at: "2026-11-01T00:00:00.000Z",
		}],
	});
	vi.mocked(requestMisconceptionReviewTarget).mockResolvedValue({
		offer_id: "rto_review_1",
		misconception_id: "misc_1",
		concept_id: "concept_a",
		course_id: "course_a",
		description: "认为赋值会创建独立副本",
		confirmed_at: "2026-12-01T00:00:00.000Z",
		purpose: "review",
	});
	coursesStore.courses = [{
		course_id: "course_a",
		title: "Python 基础",
		status: "in_progress",
	} as never];
	vi.spyOn(learningStore, "load").mockResolvedValue(undefined);
	vi.spyOn(learningStore, "init").mockResolvedValue(undefined);
	learningStore.state = { exists: true, checkpoint: { revision: 3, status: "active", step: "feedback", updated_at: "", last_completed_attempt_id: "att_prev" } };
	sessionsStore.currentSessionId = "s1.jsonl";
});

afterEach(async () => {
	cleanup();
	vi.restoreAllMocks();
	await i18n.changeLanguage("zh-CN");
});

describe("MisconceptionReviewPrep", () => {
	it("D01 shows the closed record, its course and its session", async () => {
		render(<Harness onGenerate={() => undefined} />);
		expect(await screen.findByText("认为赋值会创建独立副本")).toBeTruthy();
		expect(screen.getByText("已确认修复")).toBeTruthy();
		expect(screen.getByText("Python 基础")).toBeTruthy();
		expect(screen.getByText("开始复核")).toBeTruthy();
	});

	it("D02 a record that is no longer closed cannot start a review", async () => {
		vi.mocked(getMisconceptionEvidenceSummary).mockResolvedValue({
			policy: "suggest",
			items: [summary({ status: "repairing", manual_status: false })],
		});
		render(<Harness onGenerate={() => undefined} />);
		expect(await screen.findByText(/仍处于修复中，不能复核/)).toBeTruthy();
		const start = screen.getByRole("button", { name: "开始复核" }) as HTMLButtonElement;
		expect(start.disabled).toBe(true);
	});

	it("D03 a record without a course cannot start a review", async () => {
		window.history.replaceState(
			null,
			"",
			"/?page=practice&intent=misconception_review&review_misconception_id=misc_1&review_concept_id=concept_a",
		);
		render(<Harness onGenerate={() => undefined} />);
		expect(await screen.findByText(/没有可验证的课程归属/)).toBeTruthy();
		const start = screen.getByRole("button", { name: "开始复核" }) as HTMLButtonElement;
		expect(start.disabled).toBe(true);
	});

	it("D04 requesting the target asks the server and shows its description verbatim", async () => {
		render(<Harness onGenerate={() => undefined} />);
		await screen.findByText("认为赋值会创建独立副本");
		fireEvent.click(screen.getByRole("button", { name: "开始复核" }));
		await waitFor(() => expect(requestMisconceptionReviewTarget).toHaveBeenCalledWith("s1.jsonl", {
			misconception_id: "misc_1",
			concept_id: "concept_a",
		}));
		expect(await screen.findByText("已确认的复核目标")).toBeTruthy();
		// Once: the record being reviewed. Again: the target the server froze.
		expect(screen.getAllByText("认为赋值会创建独立副本")).toHaveLength(2);
		expect(screen.getByRole("button", { name: "生成复核题" })).toBeTruthy();
	});

	it("D05 a server refusal is shown and the record is re-read", async () => {
		vi.mocked(requestMisconceptionReviewTarget).mockRejectedValueOnce({
			status: 409,
			data: { message: "该误区仍在修复中，应先完成修复验证，不需要复核一个尚未得出的结论。" },
		});
		render(<Harness onGenerate={() => undefined} />);
		await screen.findByText("认为赋值会创建独立副本");
		const callsBefore = vi.mocked(getMisconceptionEvidenceSummary).mock.calls.length;
		fireEvent.click(screen.getByRole("button", { name: "开始复核" }));
		expect(await screen.findByText(/不需要复核一个尚未得出的结论/)).toBeTruthy();
		// The refusal re-reads the record: the page must not keep claiming closed.
		await waitFor(() => expect(vi.mocked(getMisconceptionEvidenceSummary).mock.calls.length)
			.toBeGreaterThan(callsBefore));
		expect(screen.queryByText("已确认的复核目标")).toBeNull();
	});

	it("D06 generating is the learner's explicit step and never happens on entry", async () => {
		const onGenerate = vi.fn();
		render(<Harness onGenerate={onGenerate} />);
		await screen.findByText("认为赋值会创建独立副本");
		// Entry alone generates nothing.
		expect(onGenerate).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "开始复核" }));
		await screen.findByRole("button", { name: "生成复核题" });
		expect(onGenerate).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "生成复核题" }));
		expect(onGenerate).toHaveBeenCalledTimes(1);
	});
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n/index.js";
import type { Misconception } from "../../types/learner.js";
import type { MisconceptionEvidenceSummary } from "../../api/learner.js";

/**
 * E5.2-B3-P4 — the misconception card's wording and actions.
 *
 * The cases pin the three product rules the card exists for:
 *
 * 1. one independent correct is never described as repaired;
 * 2. the closure prompt appears only when the *server* proposed it, and the
 *    click goes through the confirmation endpoint (not the generic editor);
 * 3. a review is offered only for a closed record.
 */

const confirmMock = vi.fn();
vi.mock("../../stores/learner-store.js", () => ({
	learnerStore: {
		confirmMisconceptionClosure: (...args: unknown[]) => confirmMock(...args),
		patchMisconception: vi.fn(),
	},
}));

const { MisconceptionCard } = await import("./MisconceptionCard.js");

const record = (overrides: Partial<Misconception> = {}): Misconception => ({
	misconception_id: "misc_1",
	concept_id: "concept_a",
	description: "认为赋值会创建独立副本",
	status: "repairing",
	severity: 0.5,
	confidence: 0.4,
	first_seen_at: "2026-11-01T00:00:00.000Z",
	last_seen_at: "2026-11-20T00:00:00.000Z",
	evidence_ids: [],
	repair_strategy: "",
	...overrides,
});

const summary = (overrides: Partial<MisconceptionEvidenceSummary> = {}): MisconceptionEvidenceSummary => ({
	misconception_id: "misc_1",
	concept_id: "concept_a",
	description: "认为赋值会创建独立副本",
	status: "repairing",
	proposed_resolved: false,
	independent_item_count: 1,
	last_evidence_at: "2026-11-20T00:00:00.000Z",
	last_verdict: "correct_understanding",
	manual_status: false,
	...overrides,
});

const card = (props: Partial<Parameters<typeof MisconceptionCard>[0]> = {}) => (
	<MisconceptionCard
		item={record()}
		summary={summary()}
		policy="suggest"
		summaryUnavailable={false}
		onRequestReview={() => undefined}
		onContinuePractice={() => undefined}
		{...props}
	/>
);

afterEach(async () => {
	cleanup();
	confirmMock.mockReset();
	await i18n.changeLanguage("zh-CN");
});

describe("MisconceptionCard", () => {
	it("P01 shows the four required status labels in Chinese", () => {
		expect(i18n.t("profile.misconceptions.statusOptions.active")).toBe("仍存在误区");
		expect(i18n.t("profile.misconceptions.statusOptions.repairing")).toBe("正在修复");
		expect(i18n.t("profile.misconceptions.statusOptions.resolved")).toBe("已确认修复");
		expect(i18n.t("profile.misconceptions.statusOptions.stale")).toBe("需要重新确认");
	});

	it("P02 one independent correct is not described as repaired", () => {
		render(card());
		const text = document.body.textContent ?? "";
		expect(text).toContain("需要两道不同的题目");
		expect(text).not.toContain("已经修复");
		expect(text).not.toContain("已完全掌握");
	});

	it("P03 shows unknown rather than a fabricated number when the summary is missing", () => {
		render(card({ summary: undefined, summaryUnavailable: true }));
		expect(screen.getAllByText("暂时无法读取").length).toBeGreaterThan(0);
		expect(document.body.textContent).not.toContain("0 道不同题目");
	});

	it("P04 offers the closure prompt only when the server proposed it", () => {
		const { unmount } = render(card({ summary: summary({ proposed_resolved: true }) }));
		// Stated once: the closure box carries the claim, and the status line
		// above it is suppressed so the card does not say the same thing twice.
		expect(screen.getAllByText("你已经独立完成两道不同的针对性验证题，目前的证据支持该误区可能已经修复。")).toHaveLength(1);
		expect(screen.getByRole("button", { name: "确认已修复" })).toBeTruthy();
		unmount();

		render(card({ summary: summary({ independent_item_count: 2, proposed_resolved: false }) }));
		expect(document.body.textContent).not.toContain("目前的证据支持该误区可能已经修复");
	});

	it("P05 confirming goes through the confirmation endpoint and surfaces a refusal", async () => {
		confirmMock.mockResolvedValue({ ok: false, message: "当前证据不再支持关闭这条误区，本次确认没有写入。" });
		render(card({ summary: summary({ proposed_resolved: true }) }));
		fireEvent.click(screen.getByRole("button", { name: "确认已修复" }));
		await waitFor(() => expect(confirmMock).toHaveBeenCalledWith("misc_1", {
			concept_id: "concept_a",
			description: "认为赋值会创建独立副本",
		}));
		expect(await screen.findByText("当前证据不再支持关闭这条误区，本次确认没有写入。")).toBeTruthy();
	});

	it("P06 offers a review only for a closed record", () => {
		const onRequestReview = vi.fn();
		const { unmount } = render(card({ item: record({ status: "repairing" }), onRequestReview }));
		expect(screen.queryByRole("button", { name: "复核这条误区" })).toBeNull();
		unmount();

		render(card({ item: record({ status: "resolved" }), summary: summary({ status: "resolved" }), onRequestReview }));
		fireEvent.click(screen.getByRole("button", { name: "复核这条误区" }));
		expect(onRequestReview).toHaveBeenCalledTimes(1);
	});

	it("P07 under the off policy it says so instead of implying a judgment", () => {
		render(card({ item: record({ status: "active" }), summary: summary({ status: "active", independent_item_count: 0 }), policy: "off" }));
		expect(document.body.textContent).toContain("当前没有开启自动修复策略");
	});

	it("P08 an integrity boundary is reported, not hidden", () => {
		render(card({ summary: summary({ integrity_error_seq: 2 }) }));
		expect(document.body.textContent).toContain("第 2 条记录处未通过完整性校验");
	});

	it("P09 the manual editor is explicit about ownership", () => {
		render(card());
		fireEvent.click(screen.getByRole("button", { name: "手动修改" }));
		expect(screen.getByText(/这里的手动修改会由你本人拥有/)).toBeTruthy();
	});
});

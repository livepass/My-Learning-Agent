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
		// E5.2-B3-P4-R1 (F01): a confirmable proposal carries its server identity.
		const { unmount } = render(card({
			summary: summary({ proposed_resolved: true, proposal_id: "mcp_cycle1" }),
		}));
		// Stated once: the closure box carries the claim, and the status line
		// above it is suppressed so the card does not say the same thing twice.
		expect(screen.getAllByText("你已经独立完成两道不同的针对性验证题，目前的证据支持该误区可能已经修复。")).toHaveLength(1);
		expect(screen.getByRole("button", { name: "确认已修复" })).toBeTruthy();
		unmount();

		render(card({ summary: summary({ independent_item_count: 2, proposed_resolved: false }) }));
		expect(document.body.textContent).not.toContain("目前的证据支持该误区可能已经修复");
	});

	it("P05 confirming echoes the proposal identity and surfaces a refusal", async () => {
		confirmMock.mockResolvedValue({ ok: false, message: "这条误区的修复建议已经更新，请查看最新证据后重新确认。" });
		render(card({ summary: summary({ proposed_resolved: true, proposal_id: "mcp_cycle1" }) }));
		fireEvent.click(screen.getByRole("button", { name: "确认已修复" }));
		await waitFor(() => expect(confirmMock).toHaveBeenCalledWith("misc_1", {
			concept_id: "concept_a",
			description: "认为赋值会创建独立副本",
			proposal_id: "mcp_cycle1",
		}));
		expect(await screen.findByText("这条误区的修复建议已经更新，请查看最新证据后重新确认。")).toBeTruthy();
	});

	it("F03 「暂不确认」 collapses the prompt without editing or writing", () => {
		render(card({ summary: summary({ proposed_resolved: true, proposal_id: "mcp_cycle1" }) }));
		fireEvent.click(screen.getByRole("button", { name: "暂不确认" }));

		// The prompt is gone, but the record still says what it is: the fold's
		// proposal is unchanged, it is only hidden on this page.
		expect(screen.queryByRole("button", { name: "确认已修复" })).toBeNull();
		expect(document.body.textContent).toContain("目前的证据支持该误区可能已经修复");
		// Declining is not editing: the manual editor must stay closed.
		expect(document.querySelector(".mla-misconception-editor")).toBeNull();
		// And nothing was sent to the server.
		expect(confirmMock).not.toHaveBeenCalled();
		// It is still there to come back to.
		expect(screen.getByText("已暂时收起这条修复建议；它仍然有效。")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "重新查看" }));
		expect(screen.getByRole("button", { name: "确认已修复" })).toBeTruthy();
	});

	it("F01 a proposal without a server identity offers no confirm button", () => {
		render(card({ summary: summary({ proposed_resolved: true }) }));
		expect(screen.queryByRole("button", { name: "确认已修复" })).toBeNull();
	});

	it("F02 a frozen fold never offers the confirm button, and says why", () => {
		// The server refuses this combination: `closureProposalId` returns null for
		// a frozen fold. The card must agree — no button, and the integrity
		// boundary stated instead of hidden.
		render(card({
			summary: summary({
				status: "repairing",
				proposed_resolved: true,
				proposal_id: "mcp_cycle1",
				integrity_error_seq: 3,
			}),
		}));
		expect(screen.queryByRole("button", { name: "确认已修复" })).toBeNull();
		expect(document.body.textContent).toContain("第 3 条记录处未通过完整性校验");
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

	it("R2-G01 a repairing record missing one independent item offers the continuation entry", () => {
		// E5.2-B3-P4-R2 (P01): one independent correct is not enough, and the
		// recommendation has already moved away from `learn`, so the profile card
		// is the only place a learner can continue the repair. Without this the
		// second formal verification is unreachable.
		const onContinueRepair = vi.fn();
		render(card({ summary: summary({ status: "repairing", independent_item_count: 1 }), onContinueRepair }));
		expect(document.body.textContent).toContain("还需要再完成一道不同的针对性验证题");
		fireEvent.click(screen.getByRole("button", { name: "继续针对性验证" }));
		expect(onContinueRepair).toHaveBeenCalledTimes(1);
	});

	it("R2-G01 the continuation entry is withheld when it would be a lie", () => {
		const onContinueRepair = vi.fn();
		// `summary(...)` always returns a complete record; the tuple is typed to
		// that, not to a partial, so the loop can hand it straight to the card.
		const cases: Array<[MisconceptionEvidenceSummary, string]> = [
			[summary({ status: "repairing", independent_item_count: 1, proposed_resolved: true, proposal_id: "mcp_cycle1" }), "proposal"],
			[summary({ status: "repairing", independent_item_count: 2 }), "sufficient"],
			[summary({ status: "repairing", independent_item_count: 1, integrity_error_seq: 2 }), "frozen"],
			[summary({ status: "resolved", independent_item_count: 2 }), "closed"],
		];
		for (const [summaryValue, label] of cases) {
			const { unmount } = render(card({ summary: summaryValue, onContinueRepair }));
			expect(screen.queryByRole("button", { name: "继续针对性验证" }), label).toBeNull();
			unmount();
		}
		// The card reads the record's status from the record itself, so a record
		// that is not being repaired names both sides here; the server derives the
		// summary's status from the record and never produces a disagreement.
		{
			const { unmount } = render(card({
				item: record({ status: "active" }),
				summary: summary({ status: "active", independent_item_count: 0 }),
				onContinueRepair,
			}));
			expect(screen.queryByRole("button", { name: "继续针对性验证" }), "not repairing").toBeNull();
			unmount();
		}
		// The shipped `off` policy never moves a record, so it must not offer a
		// repair step either.
		render(card({ summary: summary({ status: "repairing", independent_item_count: 1 }), policy: "off", onContinueRepair }));
		expect(screen.queryByRole("button", { name: "继续针对性验证" })).toBeNull();
	});

	it("E5.3-A F04 a missing evidence summary never offers the continuation entry", () => {
		// The defect the independent check found: `status: repairing` with no
		// summary still drew 「继续针对性验证」, because the fallback count of 0 reads
		// exactly like "no independent item yet". Without a summary there is
		// nothing to state about the cycle, so the entry must not exist.
		const onContinueRepair = vi.fn();
		const { unmount } = render(card({
			summary: undefined,
			summaryUnavailable: true,
			onContinueRepair,
		}));
		expect(screen.queryByRole("button", { name: "继续针对性验证" })).toBeNull();
		expect(document.body.textContent).toContain("暂时无法读取");
		unmount();
	});

	it("E5.3-A F04 a summary for another record cannot drive this card's entry", () => {
		const onContinueRepair = vi.fn();
		const { unmount } = render(card({
			summary: summary({ misconception_id: "misc_other", concept_id: "concept_other", independent_item_count: 1 }),
			onContinueRepair,
		}));
		expect(screen.queryByRole("button", { name: "继续针对性验证" })).toBeNull();
		unmount();
	});

	it("P09 the manual editor is explicit about ownership", () => {
		render(card());
		fireEvent.click(screen.getByRole("button", { name: "手动修改" }));
		expect(screen.getByText(/这里的手动修改会由你本人拥有/)).toBeTruthy();
	});
});

// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../../i18n/index.js";
import type { PublicAttemptView } from "../../../api/learning.js";
import { getMisconceptionEvidenceSummary } from "../../../api/learner.js";
import { learnerStore } from "../../../stores/learner-store.js";
import { RecordedEvidenceNote } from "./RecordedEvidenceNote.js";

/**
 * E5.2-B3-P4 (feature E) — the note after recording a verification answer.
 *
 * It must say what was written, whether the status moved, and why it did not.
 * Under the shipped `off` policy the honest answer is "automatic repair is
 * off", not "the evidence was insufficient" — that distinction is the whole
 * reason this note exists.
 */

vi.mock("../../../api/learner.js", async () => {
	const actual = await vi.importActual<typeof import("../../../api/learner.js")>("../../../api/learner.js");
	return { ...actual, getMisconceptionEvidenceSummary: vi.fn() };
});

const attempt = (overrides: Partial<PublicAttemptView> = {}): PublicAttemptView => ({
	attempt_id: "att_1",
	question_id: "q_1",
	question_version: "1",
	answer: "赋值让两个名字指向同一个对象。",
	accepted_at: "2026-12-01T00:00:00.000Z",
	stage: "completed",
	exposure: { hint_used: false, answer_revealed: false },
	diagnosis: { verdict: "correct_understanding", learner_summary: "本次回答提供了支持正确理解的证据。" },
	evidence: { qualification: "independent_positive", can_count_as_independent: true },
	retryable: false,
	evaluation_attempts: 1,
	...overrides,
});

beforeEach(() => {
	vi.clearAllMocks();
	learnerStore.profile = {
		learner_id: "default",
		version: 7,
		updated_at: "2026-12-01T00:00:00.000Z",
		goals: [],
		knowledge_states: [],
		misconceptions: [{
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
		}],
		preferences: { explanation_style: [], practice_style: [], feedback_tone: [], avoid: [] },
		profile_summary: "",
	};
});

afterEach(async () => {
	cleanup();
	vi.restoreAllMocks();
	learnerStore.profile = null;
	await i18n.changeLanguage("zh-CN");
});

describe("RecordedEvidenceNote", () => {
	it("E01 under the off policy it says automatic repair is off", async () => {
		vi.mocked(getMisconceptionEvidenceSummary).mockResolvedValue({
			policy: "off",
			items: [{
				misconception_id: "misc_1",
				concept_id: "concept_a",
				description: "认为赋值会创建独立副本",
				status: "repairing",
				proposed_resolved: false,
				independent_item_count: 1,
				manual_status: false,
			}],
		});
		render(
			<RecordedEvidenceNote
				attempt={attempt()}
				conceptId="concept_a"
				verificationDescription="认为赋值会创建独立副本"
			/>,
		);
		expect(await screen.findByText(/当前没有开启自动修复策略/)).toBeTruthy();
		expect(screen.getByText(/本次记录没有改变状态/)).toBeTruthy();
		// Under `off` the policy line replaces the count, and the next step still
		// names what a second distinct question would mean.
		expect(screen.getByText(/再完成一道不同题目的独立验证/)).toBeTruthy();
	});

	it("E02 a proposal under suggest is reported as waiting for confirmation", async () => {
		vi.mocked(getMisconceptionEvidenceSummary).mockResolvedValue({
			policy: "suggest",
			items: [{
				misconception_id: "misc_1",
				concept_id: "concept_a",
				description: "认为赋值会创建独立副本",
				status: "repairing",
				proposed_resolved: true,
				independent_item_count: 2,
				manual_status: false,
			}],
		});
		render(
			<RecordedEvidenceNote
				attempt={attempt()}
				conceptId="concept_a"
				verificationDescription="认为赋值会创建独立副本"
			/>,
		);
		expect(await screen.findByText(/等待你确认/)).toBeTruthy();
	});

	it("E03 nothing renders before the answer is recorded", () => {
		const { container } = render(
			<RecordedEvidenceNote
				attempt={attempt({ stage: "evaluated" })}
				conceptId="concept_a"
				verificationDescription="认为赋值会创建独立副本"
			/>,
		);
		expect(container.textContent).toBe("");
		expect(getMisconceptionEvidenceSummary).not.toHaveBeenCalled();
	});

	it("E04 an ordinary question (no diagnosis) renders nothing", () => {
		const { container } = render(
			<RecordedEvidenceNote attempt={attempt({ diagnosis: undefined, evidence: undefined })} conceptId="concept_a" />,
		);
		expect(container.textContent).toBe("");
	});

	it("E05 a record whose description moved is reported, not guessed", () => {
		render(
			<RecordedEvidenceNote
				attempt={attempt()}
				conceptId="concept_a"
				verificationDescription="另一句已经改过的描述"
			/>,
		);
		expect(screen.getByText(/已经变化或被删除/)).toBeTruthy();
	});
});

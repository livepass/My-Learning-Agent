// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import i18n from "../../../i18n/index.js";
import type { PublicAttemptView, PublicMisconceptionDiagnosis } from "../../../api/learning.js";
import { PracticeDiagnosis } from "./PracticeDiagnosis.js";

/**
 * E5.2-B3-P4 (feature B) — the diagnosis block's new facts.
 *
 * Three things the learner must be able to read without inferring them:
 *
 *   1. what they did while answering (hint / revealed answer);
 *   2. whether the answer counts as independent repair evidence;
 *   3. that neither of those is the overall score.
 *
 * The verdict wording stays the server's; these cases never assert a verdict
 * the server did not send.
 */

const diagnosis = (verdict: PublicMisconceptionDiagnosis["verdict"], learner_summary: string): PublicMisconceptionDiagnosis =>
	({ verdict, learner_summary });

const attempt = (overrides: Partial<PublicAttemptView> = {}): PublicAttemptView => ({
	attempt_id: "att_1",
	question_id: "q_1",
	question_version: "1",
	answer: "赋值让两个名字指向同一个对象。",
	accepted_at: "2026-12-01T00:00:00.000Z",
	stage: "completed",
	exposure: { hint_used: false, answer_revealed: false },
	evidence: { qualification: "independent_positive", can_count_as_independent: true },
	retryable: false,
	evaluation_attempts: 1,
	...overrides,
});

const block = () => document.querySelector(".mla-practice-diagnosis") as HTMLElement | null;

afterEach(async () => {
	cleanup();
	await i18n.changeLanguage("zh-CN");
});

describe("PracticeDiagnosis evidence facts", () => {
	it("B01 states that no hint was used and the answer counts as an item", () => {
		render(
			<PracticeDiagnosis
				diagnosis={diagnosis("correct_understanding", "本次回答提供了支持正确理解的证据。")}
				attempt={attempt()}
			/>,
		);
		const text = block()!.textContent ?? "";
		expect(text).toContain("没有使用提示");
		expect(text).toContain("可以计入一条独立的修复证据");
	});

	it("B02 a revealed answer is exposure, never independent evidence", () => {
		render(
			<PracticeDiagnosis
				diagnosis={diagnosis("correct_understanding", "本次回答提供了支持正确理解的证据。")}
				attempt={attempt({
					exposure: { hint_used: true, answer_revealed: true },
					evidence: { qualification: "exposure", can_count_as_independent: false },
				})}
			/>,
		);
		const text = block()!.textContent ?? "";
		expect(text).toContain("查看了答案");
		expect(text).not.toContain("可以计入一条独立的修复证据");
	});

	it("B03 a hinted correct is teaching progress", () => {
		render(
			<PracticeDiagnosis
				diagnosis={diagnosis("correct_understanding", "本次回答提供了支持正确理解的证据。")}
				attempt={attempt({
					exposure: { hint_used: true, answer_revealed: false },
					evidence: { qualification: "guided_positive", can_count_as_independent: false },
				})}
			/>,
		);
		const text = block()!.textContent ?? "";
		expect(text).toContain("使用了提示");
		expect(text).toContain("教学进展");
	});

	it("B04 a negative diagnosis says it is not repair evidence", () => {
		render(
			<PracticeDiagnosis
				diagnosis={diagnosis("misconception_present", "本次回答仍体现目标误区。")}
				attempt={attempt({
					evidence: { qualification: "negative", can_count_as_independent: false },
				})}
			/>,
		);
		expect(block()!.textContent).toContain("仍然体现了目标误区，不计为修复证据");
	});

	it("B05 without an attempt the block still shows the verdict and never guesses exposure", () => {
		render(<PracticeDiagnosis diagnosis={diagnosis("insufficient_evidence", "当前回答不足以判断。")} />);
		const text = block()!.textContent ?? "";
		expect(text).toContain("证据不足");
		expect(text).not.toContain("没有使用提示");
		expect(text).not.toContain("查看了答案");
	});

	it("B06 the score is explicitly not the source of the diagnosis", () => {
		render(
			<PracticeDiagnosis
				diagnosis={diagnosis("partial_understanding", "本次回答体现部分正确理解。")}
				attempt={attempt({ evidence: { qualification: "partial", can_count_as_independent: false } })}
			/>,
		);
		expect(block()!.textContent).toContain("与总体评分相互独立");
	});
});

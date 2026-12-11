// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import i18n from "../../../i18n/index.js";
import type { PublicMisconceptionDiagnosis } from "../../../api/learning.js";
import { PracticeDiagnosis } from "./PracticeDiagnosis.js";

/**
 * E5.2-B2-B1 — the diagnosis block is a second, independent result.
 *
 * These cases pin what the learner sees: one verdict, the server's wording, and
 * nothing else. The block must never restate the score and must never render an
 * absent or "not assessed" diagnosis.
 */

const diagnosis = (verdict: PublicMisconceptionDiagnosis["verdict"], learner_summary: string): PublicMisconceptionDiagnosis =>
	({ verdict, learner_summary });

const block = () => document.querySelector(".mla-practice-diagnosis") as HTMLElement | null;

afterEach(async () => {
	cleanup();
	await i18n.changeLanguage("zh-CN");
});

describe("PracticeDiagnosis", () => {
	it("D01 renders nothing when there is no diagnosis", () => {
		render(<PracticeDiagnosis diagnosis={null} />);
		expect(block()).toBeNull();
	});

	it("D02 renders nothing for not_assessed", () => {
		render(<PracticeDiagnosis diagnosis={diagnosis("not_assessed", "本题没有专项诊断标准。")} />);
		expect(block()).toBeNull();
	});

	it("D03 shows the title and the server wording for correct_understanding", () => {
		render(<PracticeDiagnosis diagnosis={diagnosis("correct_understanding", "本次回答提供了支持正确理解的证据。")} />);
		expect(screen.getByText("专项误区诊断")).toBeTruthy();
		expect(screen.getByText("支持正确理解")).toBeTruthy();
		expect(screen.getByText("本次回答提供了支持正确理解的证据。")).toBeTruthy();
	});

	it("D04 shows 仍体现目标误区 for misconception_present", () => {
		render(<PracticeDiagnosis diagnosis={diagnosis("misconception_present", "本次回答仍体现目标误区。")} />);
		expect(screen.getByText("仍体现目标误区")).toBeTruthy();
		expect(screen.getByText("本次回答仍体现目标误区。")).toBeTruthy();
	});

	it("D05 shows 部分正确理解 for partial_understanding", () => {
		render(<PracticeDiagnosis diagnosis={diagnosis("partial_understanding", "本次回答体现部分正确理解，但还不足以确认完整理解。")} />);
		expect(screen.getByText("部分正确理解")).toBeTruthy();
	});

	it("D06 shows 证据不足 for insufficient_evidence", () => {
		render(<PracticeDiagnosis diagnosis={diagnosis("insufficient_evidence", "当前回答不足以判断该误区是否得到纠正。")} />);
		expect(screen.getByText("证据不足")).toBeTruthy();
	});

	it("D07 never invents wording or repeats a score", () => {
		render(<PracticeDiagnosis diagnosis={diagnosis("correct_understanding", "本次回答提供了支持正确理解的证据。")} />);
		const text = block()!.textContent ?? "";
		expect(text).not.toMatch(/\d+\s*\/\s*\d+/);
		expect(text).not.toContain("得分");
		for (const forbidden of ["误区已永久消除", "已完全掌握", "长期修复完成"]) {
			expect(text).not.toContain(forbidden);
		}
	});

	it("D08 has an accessible label for the section", () => {
		render(<PracticeDiagnosis diagnosis={diagnosis("insufficient_evidence", "当前回答不足以判断该误区是否得到纠正。")} />);
		expect(block()!.getAttribute("aria-label")).toBe("专项误区诊断");
	});
});

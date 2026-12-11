import { describe, expect, it } from "vitest";

import { computeMetrics, computeRisks, type Label, type Prediction } from "../metrics.js";

/**
 * E5.2-B2-B3-R1 — metric tests (T01–T12).
 *
 * These are checked against numbers a person can compute by hand, not against
 * the script's own output: two scripts sharing one wrong formula would agree
 * with each other and still be wrong.
 */

const LABELS: Label[] = ["correct_understanding", "misconception_present", "partial_understanding", "insufficient_evidence"];

/** n cases per label, all predicted correctly. */
function allCorrect(perLabel: number): { predictions: Prediction[]; expected: string[] } {
	const predictions: Prediction[] = [];
	const expected: string[] = [];
	let index = 0;
	for (const label of LABELS) {
		for (let count = 0; count < perLabel; count += 1) {
			index += 1;
			const caseId = `C${String(index).padStart(2, "0")}`;
			predictions.push({ case_id: caseId, gold: label, predicted: label });
			expected.push(caseId);
		}
	}
	return { predictions, expected };
}

describe("computeMetrics", () => {
	it("T01: everything correct", () => {
		const { predictions, expected } = allCorrect(12);
		const report = computeMetrics(predictions, expected);
		expect(report.expected_samples).toBe(48);
		expect(report.overall_accuracy).toBe(1);
		expect(report.conditional_accuracy).toBe(1);
		expect(report.valid_output_coverage).toBe(1);
		expect(report.macro_f1).toBe(1);
	});

	it("T02: everything wrong", () => {
		const { predictions, expected } = allCorrect(12);
		const wrong = predictions.map((item) => ({
			...item,
			predicted: LABELS.find((label) => label !== item.gold)!,
		}));
		const report = computeMetrics(wrong, expected);
		expect(report.overall_accuracy).toBe(0);
		expect(report.conditional_accuracy).toBe(0);
		expect(report.macro_f1).toBe(0);
		expect(report.valid_output_coverage).toBe(1);
	});

	it("T03: half valid and all correct — 0.5 accuracy, 1.0 conditional, 0.5 coverage, ~0.6667 macro-F1", () => {
		const predictions: Prediction[] = [];
		const expected: string[] = [];
		let index = 0;
		for (const label of LABELS) {
			for (let count = 0; count < 6; count += 1) {
				index += 1;
				const caseId = `C${String(index).padStart(2, "0")}`;
				predictions.push({ case_id: caseId, gold: label, predicted: label });
				expected.push(caseId);
			}
			for (let count = 0; count < 6; count += 1) {
				index += 1;
				const caseId = `C${String(index).padStart(2, "0")}`;
				predictions.push({ case_id: caseId, gold: label, predicted: null });
				expected.push(caseId);
			}
		}
		const report = computeMetrics(predictions, expected);
		expect(report.overall_accuracy).toBe(0.5);
		expect(report.conditional_accuracy).toBe(1);
		expect(report.valid_output_coverage).toBe(0.5);
		// Each class: precision 1, recall 0.5, F1 = 2/3.
		expect(report.macro_f1).toBeCloseTo(2 / 3, 6);
		expect(report.per_class.correct_understanding.f1).toBeCloseTo(2 / 3, 6);
		expect(report.per_class.correct_understanding.support).toBe(12);
		expect(report.per_class.correct_understanding.predicted_count).toBe(6);
	});

	it("T04: one class entirely invalid", () => {
		const { predictions, expected } = allCorrect(12);
		const withInvalid = predictions.map((item) => (
			item.gold === "misconception_present" ? { ...item, predicted: null } : item
		));
		const report = computeMetrics(withInvalid, expected);
		expect(report.per_class.misconception_present.recall).toBe(0);
		expect(report.per_class.misconception_present.f1).toBe(0);
		expect(report.confusion.misconception_present.invalid).toBe(12);
		// Three classes perfect, one zero → macro 0.75.
		expect(report.macro_f1).toBeCloseTo(0.75, 6);
	});

	it("T05: unbalanced classes use per-class support", () => {
		const predictions: Prediction[] = [];
		const expected: string[] = [];
		// 30 correct, 6 misconception, 6 partial, 6 insufficient — all right.
		const counts: Array<[Label, number]> = [
			["correct_understanding", 30],
			["misconception_present", 6],
			["partial_understanding", 6],
			["insufficient_evidence", 6],
		];
		let index = 0;
		for (const [label, count] of counts) {
			for (let item = 0; item < count; item += 1) {
				index += 1;
				const caseId = `C${String(index).padStart(2, "0")}`;
				predictions.push({ case_id: caseId, gold: label, predicted: label });
				expected.push(caseId);
			}
		}
		const report = computeMetrics(predictions, expected);
		expect(report.per_class.correct_understanding.support).toBe(30);
		expect(report.per_class.misconception_present.support).toBe(6);
		expect(report.macro_f1).toBe(1);
	});

	it("T06: a class with no predictions has zero precision but does not break the mean", () => {
		const { predictions, expected } = allCorrect(12);
		const noPartial = predictions.map((item) => (
			item.gold === "partial_understanding" ? { ...item, predicted: "insufficient_evidence" as Label } : item
		));
		const report = computeMetrics(noPartial, expected);
		expect(report.per_class.partial_understanding.predicted_count).toBe(0);
		expect(report.per_class.partial_understanding.precision).toBe(0);
		expect(report.per_class.partial_understanding.recall).toBe(0);
		expect(Number.isFinite(report.macro_f1)).toBe(true);
	});

	it("T07: missing result files lower coverage and accuracy", () => {
		const { predictions, expected } = allCorrect(12);
		const present = predictions.slice(0, 24);
		const report = computeMetrics(present, expected);
		expect(report.missing_cases).toHaveLength(24);
		expect(report.incomplete).toBe(true);
		expect(report.overall_accuracy).toBe(0.5);
		expect(report.valid_output_coverage).toBe(0.5);
	});

	it("T08: duplicate case ids are reported and counted once", () => {
		const { predictions, expected } = allCorrect(12);
		const duplicated = [...predictions, { ...predictions[0]!, predicted: null as Label | null }];
		const report = computeMetrics(duplicated, expected);
		expect(report.duplicate_cases).toHaveLength(1);
		expect(report.valid_outputs).toBe(48);
		expect(report.incomplete).toBe(true);
	});

	it("T09: E1 valid and E2 invalid are separate reports", () => {
		const { predictions, expected } = allCorrect(12);
		const e2 = predictions.map((item) => ({ ...item, predicted: null }));
		expect(computeMetrics(predictions, expected).overall_accuracy).toBe(1);
		expect(computeMetrics(e2, expected).overall_accuracy).toBe(0);
	});

	it("T10: a plan-unavailable arm has no verdict and lowers coverage", () => {
		const { predictions, expected } = allCorrect(12);
		const noPlan = predictions.map((item) => ({ ...item, predicted: null, error: "plan_unavailable" }));
		const report = computeMetrics(noPlan, expected);
		expect(report.valid_output_coverage).toBe(0);
		expect(report.conditional_accuracy).toBe(0);
	});

	it("T11: a case not in the formal set is reported, not silently counted", () => {
		const { predictions, expected } = allCorrect(12);
		const extra = [...predictions, { case_id: "X99", gold: "correct_understanding" as Label, predicted: "correct_understanding" as Label }];
		const report = computeMetrics(extra, expected);
		expect(report.unexpected_cases).toEqual(["X99"]);
		expect(report.valid_outputs).toBe(48);
		expect(report.incomplete).toBe(true);
	});

	it("T12: risk C is measured over other-knowledge-error cases only", () => {
		const predictions: Prediction[] = [
			{ case_id: "A", gold: "insufficient_evidence", predicted: "misconception_present" },
			{ case_id: "B", gold: "partial_understanding", predicted: "misconception_present" },
			{ case_id: "C", gold: "insufficient_evidence", predicted: "insufficient_evidence" },
		];
		const attributes = new Map<string, string[]>([["A", ["other_knowledge_error"]], ["B", ["ambiguous_answer"]], ["C", ["other_knowledge_error"]]]);
		const risks = computeRisks(predictions, attributes);
		expect(risks.other_error_attributed.denominator).toBe(2);
		expect(risks.other_error_attributed.numerator).toBe(1);
		expect(risks.other_error_attributed.cases).toEqual(["A"]);
	});
});

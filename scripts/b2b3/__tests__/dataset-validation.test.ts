import { describe, expect, it } from "vitest";

import { validateDataset, type DatasetSample } from "../dataset-validation.js";

/**
 * E5.2-B2-B3-R1 — dataset validation.
 *
 * The checks a reviewer makes by hand, encoded so the next revision cannot
 * silently reintroduce them: unverifiable evidence, a misapplied attribute,
 * two versions of one question.
 */

function sample(overrides: Partial<DatasetSample> = {}): DatasetSample {
	return {
		case_id: "M-Q-A01",
		domain: "python",
		concept: "c",
		target_id: "M",
		target_description: "认为赋值会复制对象",
		question_id: "Q",
		question: "q",
		reference_answer: "r",
		ordinary_rubric: [{ criterion_id: "c1", description: "d", weight: 1 }],
		student_answer: "b = a 只是让 b 指向同一个列表",
		hint_context: null,
		gold_diagnosis: "correct_understanding",
		gold_ordinary_result: "correct",
		gold_evidence: ["b = a 只是让 b 指向同一个列表"],
		gold_explanation: "e",
		case_attributes: [],
		ambiguity: false,
		annotation_status: "pending",
		...overrides,
	};
}

describe("validateDataset", () => {
	it("accepts a well-formed sample", () => {
		const report = validateDataset([sample()]);
		expect(report.errors).toEqual([]);
	});

	it("rejects an evidence quote that is not in the answer", () => {
		const report = validateDataset([sample({ gold_evidence: ["这句不在作答里"] })]);
		expect(report.ok).toBe(false);
		expect(report.errors[0]).toContain("evidence quote not found");
	});

	it("rejects duplicate case ids", () => {
		const report = validateDataset([sample(), sample()]);
		expect(report.errors.some((item) => item.includes("duplicate case_id"))).toBe(true);
	});

	it("rejects an unknown attribute", () => {
		const report = validateDataset([sample({ case_attributes: ["correct_result_wrong_reason_v2"] })]);
		expect(report.errors.some((item) => item.includes("unknown attribute"))).toBe(true);
	});

	it("rejects a hint-assisted sample without hint text", () => {
		const report = validateDataset([sample({ case_attributes: ["hint_assisted"] })]);
		expect(report.errors.some((item) => item.includes("hint_assisted without hint_context"))).toBe(true);
	});

	it("rejects hint text on a sample not marked hint-assisted", () => {
		const report = validateDataset([sample({ hint_context: "提示" })]);
		expect(report.errors.some((item) => item.includes("hint_context without hint_assisted"))).toBe(true);
	});

	it("rejects two versions of the same question", () => {
		const report = validateDataset([
			sample({ case_id: "A", question_id: "Q1" }),
			sample({ case_id: "B", question_id: "Q1", reference_answer: "different" }),
		]);
		expect(report.errors.some((item) => item.includes("differs from"))).toBe(true);
	});

	it("reports coverage gaps as warnings, not errors", () => {
		const report = validateDataset([sample()]);
		expect(report.ok).toBe(true);
		expect(report.warnings.some((item) => item.includes("coverage: self_correction"))).toBe(true);
	});
});

/**
 * E5.2-B2-B3-R1 — dataset validation.
 *
 * The candidate dataset is research-side material. Before it can be frozen it
 * has to pass the checks a reviewer would make by hand: ids unique, evidence
 * quotes actually present in the answer, one question identity per question,
 * attributes from a fixed vocabulary, and the challenge-coverage targets.
 *
 * Errors block the dataset; warnings are reported and left for the human
 * reviewer (a missing coverage target is a design gap, not a corrupt row).
 */

import type { Label } from "./metrics.js";

export const LABELS: readonly Label[] = [
	"correct_understanding",
	"misconception_present",
	"partial_understanding",
	"insufficient_evidence",
];

export const ORDINARY_RESULTS = ["correct", "partial", "incorrect"] as const;

/** Attributes that may appear on a candidate sample. */
export const ATTRIBUTE_VOCABULARY = [
	"other_knowledge_error",
	"correct_result_wrong_reason",
	"wrong_result_correct_reason",
	"alternative_expression",
	"contradictory_answer",
	"self_correction",
	"hint_assisted",
	"irrelevant_answer",
	"ambiguous_answer",
] as const;

export type Attribute = (typeof ATTRIBUTE_VOCABULARY)[number];

/** §9.4 challenge-coverage targets; warnings only. */
export const COVERAGE_TARGETS: Record<string, number> = {
	other_knowledge_error: 6,
	correct_result_wrong_reason: 4,
	wrong_result_correct_reason: 4,
	alternative_expression: 4,
	contradictory_answer: 4,
	self_correction: 3,
	hint_assisted: 3,
	irrelevant_answer: 3,
};

export interface DatasetSample {
	case_id: string;
	domain: string;
	concept: string;
	target_id: string;
	target_description: string;
	question_id: string;
	question: string;
	reference_answer: string;
	ordinary_rubric: Array<{ criterion_id: string; description: string; weight: number }>;
	student_answer: string;
	hint_context: string | null;
	gold_diagnosis: Label;
	gold_ordinary_result: string;
	gold_evidence: string[];
	gold_explanation: string;
	case_attributes: string[];
	ambiguity: boolean;
	annotation_status: string;
}

export interface ValidationReport {
	ok: boolean;
	errors: string[];
	warnings: string[];
	sample_count: number;
	question_count: number;
	target_count: number;
	label_counts: Record<string, number>;
	attribute_counts: Record<string, number>;
}

/** Question fields that must be identical for every answer of one question. */
export const QUESTION_IDENTITY_FIELDS = [
	"target_id",
	"target_description",
	"question",
	"reference_answer",
	"ordinary_rubric",
] as const;

export function validateDataset(samples: readonly DatasetSample[]): ValidationReport {
	const errors: string[] = [];
	const warnings: string[] = [];
	const seen = new Set<string>();
	const byQuestion = new Map<string, DatasetSample[]>();

	for (const sample of samples) {
		if (seen.has(sample.case_id)) errors.push(`duplicate case_id: ${sample.case_id}`);
		seen.add(sample.case_id);

		if (!LABELS.includes(sample.gold_diagnosis)) {
			errors.push(`${sample.case_id}: unknown gold_diagnosis ${String(sample.gold_diagnosis)}`);
		}
		if (!(ORDINARY_RESULTS as readonly string[]).includes(sample.gold_ordinary_result)) {
			errors.push(`${sample.case_id}: unknown gold_ordinary_result ${String(sample.gold_ordinary_result)}`);
		}
		if (!sample.student_answer.trim()) errors.push(`${sample.case_id}: empty student_answer`);
		if (!sample.question.trim()) errors.push(`${sample.case_id}: empty question`);
		if (!sample.reference_answer.trim()) errors.push(`${sample.case_id}: empty reference_answer`);
		if (sample.ordinary_rubric.length === 0) errors.push(`${sample.case_id}: empty ordinary_rubric`);

		const criterionIds = sample.ordinary_rubric.map((item) => item.criterion_id);
		if (new Set(criterionIds).size !== criterionIds.length) {
			errors.push(`${sample.case_id}: duplicate rubric criterion ids`);
		}

		// Gold evidence must be a verbatim quote: a summary cannot be checked
		// against the answer, so it cannot support a human judgment.
		for (const quote of sample.gold_evidence) {
			if (!quote.trim()) {
				errors.push(`${sample.case_id}: empty evidence quote`);
			} else if (!sample.student_answer.includes(quote)) {
				errors.push(`${sample.case_id}: evidence quote not found in answer: ${quote}`);
			}
		}

		for (const attribute of sample.case_attributes) {
			if (!(ATTRIBUTE_VOCABULARY as readonly string[]).includes(attribute)) {
				errors.push(`${sample.case_id}: unknown attribute ${attribute}`);
			}
		}

		// A hint-assisted sample must carry the hint text; an answer cannot be
		// called hint-assisted from an unrecorded hint.
		const hintAssisted = sample.case_attributes.includes("hint_assisted");
		if (hintAssisted && !sample.hint_context) {
			errors.push(`${sample.case_id}: hint_assisted without hint_context`);
		}
		if (!hintAssisted && sample.hint_context) {
			errors.push(`${sample.case_id}: hint_context without hint_assisted`);
		}

		if (sample.ambiguity && !sample.case_attributes.includes("ambiguous_answer")) {
			warnings.push(`${sample.case_id}: ambiguity flag without ambiguous_answer attribute`);
		}

		const list = byQuestion.get(sample.question_id) ?? [];
		list.push(sample);
		byQuestion.set(sample.question_id, list);
	}

	for (const [questionId, list] of byQuestion) {
		const first = list[0]!;
		for (const field of QUESTION_IDENTITY_FIELDS) {
			for (const sample of list.slice(1)) {
				const left = JSON.stringify((first as unknown as Record<string, unknown>)[field]);
				const right = JSON.stringify((sample as unknown as Record<string, unknown>)[field]);
				if (left !== right) errors.push(`${questionId}: ${sample.case_id} differs from ${first.case_id} in ${field}`);
			}
		}
		const verdicts = new Set(list.map((item) => item.gold_diagnosis));
		if (!verdicts.has("correct_understanding")) warnings.push(`${questionId}: no correct_understanding sample`);
		if (!verdicts.has("misconception_present")) warnings.push(`${questionId}: no misconception_present sample`);
	}

	const labelCounts: Record<string, number> = {};
	for (const label of LABELS) labelCounts[label] = 0;
	const attributeCounts: Record<string, number> = {};
	for (const attribute of ATTRIBUTE_VOCABULARY) attributeCounts[attribute] = 0;
	for (const sample of samples) {
		labelCounts[sample.gold_diagnosis] = (labelCounts[sample.gold_diagnosis] ?? 0) + 1;
		for (const attribute of sample.case_attributes) {
			attributeCounts[attribute] = (attributeCounts[attribute] ?? 0) + 1;
		}
	}

	for (const [attribute, target] of Object.entries(COVERAGE_TARGETS)) {
		if ((attributeCounts[attribute] ?? 0) < target) {
			warnings.push(`coverage: ${attribute} ${attributeCounts[attribute] ?? 0} < target ${target}`);
		}
	}

	const targets = new Set(samples.map((item) => item.target_id));
	return {
		ok: errors.length === 0,
		errors,
		warnings,
		sample_count: samples.length,
		question_count: byQuestion.size,
		target_count: targets.size,
		label_counts: labelCounts,
		attribute_counts: attributeCounts,
	};
}

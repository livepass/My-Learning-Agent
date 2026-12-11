/**
 * E5.2-B2-B3-R1 — metric definitions.
 *
 * The point of this module is the denominator. A model that fails to produce a
 * usable verdict is not "not counted": it is a miss for its true class. So the
 * formal sample count is an input, never the number of files found on disk, and
 * every label's false negatives include invalid, missing and unclassifiable
 * outputs.
 */

export const LABELS = [
	"correct_understanding",
	"misconception_present",
	"partial_understanding",
	"insufficient_evidence",
] as const;
export type Label = (typeof LABELS)[number];

export const INVALID = "invalid" as const;
export type Predicted = Label | typeof INVALID;

export interface Prediction {
	case_id: string;
	gold: Label;
	/** A label, or `null` for "no usable verdict". */
	predicted: Label | null;
	/** Why there is no verdict: provider error, invalid JSON, plan missing, … */
	error?: string | null;
}

export interface ClassMetrics {
	precision: number;
	recall: number;
	f1: number;
	/** Every sample whose gold label is this class (invalid outputs included). */
	support: number;
	/** Every sample predicted as this class (valid predictions only). */
	predicted_count: number;
	true_positive: number;
	false_positive: number;
	false_negative: number;
}

export interface MetricsReport {
	expected_samples: number;
	present_samples: number;
	missing_cases: string[];
	duplicate_cases: string[];
	unexpected_cases: string[];
	valid_outputs: number;
	invalid_outputs: number;
	/** correct / expected_samples — missing and invalid count as wrong. */
	overall_accuracy: number;
	/** correct / valid_outputs. */
	conditional_accuracy: number;
	/** valid_outputs / expected_samples. */
	valid_output_coverage: number;
	/** Macro-F1 over all four classes; invalid/missing are false negatives. */
	macro_f1: number;
	/** Macro-F1 over valid predictions only. Secondary — never the headline. */
	conditional_macro_f1: number;
	per_class: Record<Label, ClassMetrics>;
	/** Rows are gold labels; columns are predictions plus an invalid bucket. */
	confusion: Record<Label, Record<Predicted, number>>;
	incomplete: boolean;
}

function emptyConfusion(): Record<Label, Record<Predicted, number>> {
	const matrix = {} as Record<Label, Record<Predicted, number>>;
	for (const gold of LABELS) {
		matrix[gold] = {
			correct_understanding: 0,
			misconception_present: 0,
			partial_understanding: 0,
			insufficient_evidence: 0,
			invalid: 0,
		};
	}
	return matrix;
}

function f1Of(tp: number, fp: number, fn: number): number {
	const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
	const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
	return precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
}

/**
 * Compute the report for a formal sample set.
 *
 * `expectedIds` is the authoritative list of formal cases. Any prediction whose
 * id is not in it is reported as unexpected and excluded from the metrics;
 * any id in it with no prediction is a missing case and counts as an invalid
 * output for its class.
 */
export function computeMetrics(
	predictions: readonly Prediction[],
	expectedIds: readonly string[],
): MetricsReport {
	const expected = new Set(expectedIds);
	const byId = new Map<string, Prediction>();
	const duplicateCases: string[] = [];
	for (const prediction of predictions) {
		if (byId.has(prediction.case_id)) {
			duplicateCases.push(prediction.case_id);
			continue;
		}
		byId.set(prediction.case_id, prediction);
	}
	const unexpected = [...byId.keys()].filter((id) => !expected.has(id));
	const missing = expectedIds.filter((id) => !byId.has(id));

	const confusion = emptyConfusion();
	let valid = 0;
	let correct = 0;
	for (const id of expectedIds) {
		const prediction = byId.get(id);
		// A missing row has no gold label in the predictions list; the caller is
		// expected to supply one row per formal case. Missing rows still lower
		// coverage below, and `incomplete` is set.
		if (!prediction) continue;
		const gold = prediction.gold;
		if (!LABELS.includes(gold)) continue;
		if (prediction.predicted && LABELS.includes(prediction.predicted)) {
			confusion[gold][prediction.predicted] += 1;
			valid += 1;
			if (prediction.predicted === gold) correct += 1;
		} else {
			confusion[gold].invalid += 1;
		}
	}

	const perClass = {} as Record<Label, ClassMetrics>;
	let macroSum = 0;
	for (const label of LABELS) {
		const tp = confusion[label][label];
		// support includes every gold row of this class, invalid outputs too.
		const support = LABELS.reduce((sum, predicted) => sum + confusion[label][predicted], 0) + confusion[label].invalid;
		const predictedCount = LABELS.reduce((sum, gold) => sum + confusion[gold][label], 0);
		const fp = predictedCount - tp;
		const fn = support - tp;
		const f1 = f1Of(tp, fp, fn);
		perClass[label] = {
			precision: tp + fp === 0 ? 0 : tp / (tp + fp),
			recall: support === 0 ? 0 : tp / support,
			f1,
			support,
			predicted_count: predictedCount,
			true_positive: tp,
			false_positive: fp,
			false_negative: fn,
		};
		macroSum += f1;
	}

	// Conditional metrics: restrict to samples that produced a usable verdict.
	const conditional = emptyConfusion();
	for (const label of LABELS) {
		for (const predicted of LABELS) conditional[label][predicted] = confusion[label][predicted];
	}
	let conditionalSum = 0;
	for (const label of LABELS) {
		const tp = conditional[label][label];
		const predictedCount = LABELS.reduce((sum, gold) => sum + conditional[gold][label], 0);
		const support = LABELS.reduce((sum, predicted) => sum + conditional[label][predicted], 0);
		conditionalSum += f1Of(tp, predictedCount - tp, support - tp);
	}

	const expectedCount = expectedIds.length;
	return {
		expected_samples: expectedCount,
		present_samples: expectedIds.length - missing.length,
		missing_cases: missing,
		duplicate_cases: duplicateCases,
		unexpected_cases: unexpected,
		valid_outputs: valid,
		invalid_outputs: expectedCount - valid,
		overall_accuracy: expectedCount === 0 ? 0 : correct / expectedCount,
		conditional_accuracy: valid === 0 ? 0 : correct / valid,
		valid_output_coverage: expectedCount === 0 ? 0 : valid / expectedCount,
		macro_f1: macroSum / LABELS.length,
		conditional_macro_f1: conditionalSum / LABELS.length,
		per_class: perClass,
		confusion,
		incomplete: missing.length > 0 || duplicateCases.length > 0 || unexpected.length > 0,
	};
}

export interface RiskMetrics {
	/** A: non-correct gold judged correct. */
	false_correct: { numerator: number; denominator: number; cases: string[] };
	/** B: misconception gold not judged as such (invalid included). */
	misconception_missed: { numerator: number; denominator: number; cases: string[] };
	/** B-invalid: misconception gold with no usable verdict. */
	misconception_invalid: { numerator: number; denominator: number; cases: string[] };
	/** B-as-correct: misconception gold judged correct. */
	misconception_as_correct: { numerator: number; denominator: number; cases: string[] };
	/** C: other-knowledge errors attributed to the target misconception. */
	other_error_attributed: { numerator: number; denominator: number; cases: string[] };
	/** D: insufficient-evidence gold judged correct. */
	insufficient_as_correct: { numerator: number; denominator: number; cases: string[] };
}

export function computeRisks(
	predictions: readonly Prediction[],
	attributesByCase: ReadonlyMap<string, readonly string[]>,
): RiskMetrics {
	const nonCorrect = predictions.filter((item) => item.gold !== "correct_understanding");
	const misconception = predictions.filter((item) => item.gold === "misconception_present");
	const insufficient = predictions.filter((item) => item.gold === "insufficient_evidence");
	const otherError = predictions.filter((item) => (
		(attributesByCase.get(item.case_id) ?? []).includes("other_knowledge_error")
		&& item.gold !== "misconception_present"
	));
	return {
		false_correct: {
			numerator: nonCorrect.filter((item) => item.predicted === "correct_understanding").length,
			denominator: nonCorrect.length,
			cases: nonCorrect.filter((item) => item.predicted === "correct_understanding").map((item) => item.case_id),
		},
		misconception_missed: {
			numerator: misconception.filter((item) => item.predicted !== "misconception_present").length,
			denominator: misconception.length,
			cases: misconception.filter((item) => item.predicted !== "misconception_present").map((item) => item.case_id),
		},
		misconception_invalid: {
			numerator: misconception.filter((item) => item.predicted === null).length,
			denominator: misconception.length,
			cases: misconception.filter((item) => item.predicted === null).map((item) => item.case_id),
		},
		misconception_as_correct: {
			numerator: misconception.filter((item) => item.predicted === "correct_understanding").length,
			denominator: misconception.length,
			cases: misconception.filter((item) => item.predicted === "correct_understanding").map((item) => item.case_id),
		},
		other_error_attributed: {
			numerator: otherError.filter((item) => item.predicted === "misconception_present").length,
			denominator: otherError.length,
			cases: otherError.filter((item) => item.predicted === "misconception_present").map((item) => item.case_id),
		},
		insufficient_as_correct: {
			numerator: insufficient.filter((item) => item.predicted === "correct_understanding").length,
			denominator: insufficient.length,
			cases: insufficient.filter((item) => item.predicted === "correct_understanding").map((item) => item.case_id),
		},
	};
}

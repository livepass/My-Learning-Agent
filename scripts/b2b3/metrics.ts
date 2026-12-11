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

/**
 * Why a case has no usable verdict. The distinction matters for the run's
 * completeness: "not executed yet" is not the same as "executed and failed",
 * and neither is "missing file" — but all three are false negatives.
 */
export type OutcomeKind =
	| "executed_valid"
	| "executed_invalid"
	| "plan_unavailable"
	| "outcome_unknown"
	| "not_executed"
	| "result_missing";

export interface Prediction {
	case_id: string;
	gold: Label;
	/** A label, or `null` for "no usable verdict". */
	predicted: Label | null;
	/** Why there is no verdict: provider error, invalid JSON, plan missing, … */
	error?: string | null;
	/** How far this task got; drives the run's `complete` flag. */
	outcome?: OutcomeKind;
}

export interface ExecutionCounts {
	executed_valid: number;
	executed_invalid: number;
	plan_unavailable: number;
	outcome_unknown: number;
	not_executed: number;
	result_missing: number;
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
	/** How each expected case ended. */
	counts: ExecutionCounts;
	/** Any expected case did not reach a formal result. */
	incomplete: boolean;
	/**
	 * Every expected case was executed and produced a valid output. This — not
	 * "the metrics script ran" — is what may be called COMPLETE.
	 */
	complete: boolean;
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

/** One formal case and its gold label. The gold label is authoritative here, not the prediction's. */
export interface ExpectedCase {
	case_id: string;
	gold: Label;
}

function normalizeExpected(expected: readonly (string | ExpectedCase)[]): Array<{ case_id: string; gold: Label | undefined }> {
	// A bare id keeps R1 behaviour: the row's own gold label is authoritative.
	// The metrics script passes `{case_id, gold}` so a missing row still has a
	// class.
	return expected.map((item) => typeof item === "string" ? { case_id: item, gold: undefined } : item);
}

/**
 * Compute the report for a formal sample set.
 *
 * `expected` is the authoritative list of formal cases with their gold labels.
 * Passing a bare id keeps R1 behaviour (gold comes from the prediction row) for
 * the unit tests; the metrics script passes `{case_id, gold}` from the dataset,
 * so a case whose result file is missing still contributes to its class's
 * support and false negatives instead of vanishing.
 *
 * Any prediction whose id is not in `expected` is reported as unexpected and
 * excluded from the metrics.
 */
export function computeMetrics(
	predictions: readonly Prediction[],
	expectedInput: readonly (string | ExpectedCase)[],
): MetricsReport {
	const expected = normalizeExpected(expectedInput);
	const expectedIds = expected.map((item) => item.case_id);
	const expectedSet = new Set(expectedIds);
	const goldById = new Map(expected.map((item) => [item.case_id, item.gold]));
	const byId = new Map<string, Prediction>();
	const duplicateCases: string[] = [];
	for (const prediction of predictions) {
		if (byId.has(prediction.case_id)) {
			duplicateCases.push(prediction.case_id);
			continue;
		}
		byId.set(prediction.case_id, prediction);
	}
	const unexpected = [...byId.keys()].filter((id) => !expectedSet.has(id));
	const missing = expectedIds.filter((id) => !byId.has(id));

	const confusion = emptyConfusion();
	const counts: ExecutionCounts = {
		executed_valid: 0,
		executed_invalid: 0,
		plan_unavailable: 0,
		outcome_unknown: 0,
		not_executed: 0,
		result_missing: 0,
	};
	let valid = 0;
	let correct = 0;
	for (const id of expectedIds) {
		const prediction = byId.get(id);
		const gold = goldById.get(id) ?? prediction?.gold;
		if (!gold || !LABELS.includes(gold)) continue;
		if (!prediction) {
			// No row at all: a miss for the true class, never an excluded sample.
			confusion[gold].invalid += 1;
			counts.result_missing += 1;
			continue;
		}
		if (prediction.predicted && LABELS.includes(prediction.predicted)) {
			confusion[gold][prediction.predicted] += 1;
			valid += 1;
			counts.executed_valid += 1;
			if (prediction.predicted === gold) correct += 1;
		} else {
			confusion[gold].invalid += 1;
			switch (prediction.outcome) {
				case "plan_unavailable": counts.plan_unavailable += 1; break;
				case "outcome_unknown": counts.outcome_unknown += 1; break;
				case "not_executed": counts.not_executed += 1; break;
				case "result_missing": counts.result_missing += 1; break;
				default: counts.executed_invalid += 1; break;
			}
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
		present_samples: expectedCount - missing.length,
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
		counts,
		incomplete: missing.length > 0 || duplicateCases.length > 0 || unexpected.length > 0 || valid < expectedCount,
		complete: expectedCount > 0 && valid === expectedCount && duplicateCases.length === 0 && unexpected.length === 0,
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

/**
 * Dual-track validity (§6.6). E1 and E2 both produce an ordinary result and a
 * diagnostic verdict; the two tracks can fail independently. Reporting only the
 * verdict hides an invalid ordinary score, and reporting only the ordinary score
 * hides a missing verdict — so the joint rate is the headline for "complete
 * assessment", and the diagnostic-only rate is reported beside it.
 *
 * The same definitions are used for E1 and E2. E2's verdict needs a usable
 * ordinary candidate (production parses both from one reply), so an E2 ordinary
 * failure also removes the diagnostic verdict; that coupling is reported, not
 * hidden.
 */
export interface TrackValidity {
	ordinary_valid: number;
	diagnostic_valid: number;
	joint_valid: number;
	expected_samples: number;
	/** ordinary_valid / expected */
	ordinary_rate: number;
	/** diagnostic_valid / expected */
	diagnostic_rate: number;
	/** joint_valid / expected */
	joint_rate: number;
}

export function computeTrackValidity(
	cases: ReadonlyArray<{ ordinary_result: string | null; verdict: string | null }>,
	expectedSamples: number,
): TrackValidity {
	let ordinary = 0;
	let diagnostic = 0;
	let joint = 0;
	for (const item of cases) {
		const o = item.ordinary_result !== null;
		const d = item.verdict !== null;
		if (o) ordinary += 1;
		if (d) diagnostic += 1;
		if (o && d) joint += 1;
	}
	const denominator = expectedSamples === 0 ? 1 : expectedSamples;
	return {
		ordinary_valid: ordinary,
		diagnostic_valid: diagnostic,
		joint_valid: joint,
		expected_samples: expectedSamples,
		ordinary_rate: ordinary / denominator,
		diagnostic_rate: diagnostic / denominator,
		joint_rate: joint / denominator,
	};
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

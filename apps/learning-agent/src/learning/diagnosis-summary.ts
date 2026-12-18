import {
	diagnosisPayloadDigest,
	itemKeyOf,
	verifyDiagnosisDigest,
	type DiagnosisDigestFields,
} from "../shared/misconception-fold.js";
import type {
	LearningAttempt,
	MisconceptionDiagnosis,
	MisconceptionDiagnosisSummary,
} from "../memory/learner/types.js";

/**
 * E5.2-B3-P1 — turn a validated diagnosis into the summary the state fold reads.
 *
 * The summary is deliberately narrow: identity, verdict, plan binding, the two
 * conflict flags and the item key. Quotes, indicator ids and answer text stay in
 * the attempt record, so the ledger never becomes a second copy of the
 * diagnosis and never carries learner content.
 *
 * `payload_digest` covers every field a decision reads. The ledger's dedupe
 * digest protects a *retry*; this one protects the fold from a row whose stored
 * fields no longer match what was written — a hand edit or a half-written row.
 */
export function buildDiagnosisSummary(
	attempt: LearningAttempt,
	diagnosis: MisconceptionDiagnosis,
): MisconceptionDiagnosisSummary {
	const plan = attempt.question.diagnostic_plan;
	const fields: DiagnosisDigestFields = {
		summary_version: 1,
		misconception_id: diagnosis.misconception_id,
		verdict: diagnosis.verdict,
		question_id: diagnosis.question_id,
		question_version: diagnosis.question_version,
		attempt_id: diagnosis.attempt_id,
		item_key: itemKeyOf(attempt.question.content_fingerprint),
		plan_misconception_id: plan?.misconception_id ?? "",
		plan_question_id: plan?.question_id ?? "",
		plan_question_version: plan?.question_version ?? "",
		material_conflict: diagnosis.basis.material_conflict === true,
		unresolved_contradiction: hasUnresolvedContradiction(diagnosis),
		revoked: false,
	};
	return { ...fields, payload_digest: diagnosisPayloadDigest(fields) };
}

/**
 * A contradiction is "unresolved" when the same indicator appears more than once
 * with conflicting judgments. The derivation already refuses that output, so a
 * persisted diagnosis should never carry one; the check exists so the summary
 * states the fact instead of assuming it.
 */
function hasUnresolvedContradiction(diagnosis: MisconceptionDiagnosis): boolean {
	const seen = new Map<string, string>();
	for (const judgment of diagnosis.judgments) {
		const previous = seen.get(judgment.indicator_id);
		if (previous !== undefined && previous !== judgment.judgment) return true;
		seen.set(judgment.indicator_id, judgment.judgment);
	}
	return false;
}

/** True when a stored summary still hashes to its own digest. */
export function verifyDiagnosisSummary(summary: MisconceptionDiagnosisSummary): boolean {
	return verifyDiagnosisDigest(summary);
}

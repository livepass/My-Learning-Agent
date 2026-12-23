import { createHash } from "node:crypto";
import {
	qualifyFoldEvent,
	type DiagnosisStatePolicy,
	type MisconceptionFoldEvent,
} from "../shared/misconception-fold.js";
import { canonicalizeMisconceptionDescription } from "../memory/learner/misconception-identity.js";
import { foldEventsFor } from "../memory/learner/state-engine.js";
import { buildDiagnosisSummary } from "./diagnosis-summary.js";
import type {
	LearningAttempt,
	LearningEvidence,
	Misconception,
	MisconceptionDiagnosis,
	MisconceptionDiagnosisVerdict,
} from "../memory/learner/types.js";

/**
 * E5.2-B3-P4 — what one misconception's evidence actually says, in the shape a
 * learner-facing page can render.
 *
 * The rules are not restated here. Every row is classified by the fold's own
 * `qualifyFoldEvent`, and "distinct independent items" is read from the item
 * keys the fold counted. A page that re-derived "two different correct answers"
 * from result and score would be a second state machine — exactly what B3-P3
 * removed — so the view reports the fold's numbers instead of recomputing them.
 *
 * Nothing in this module writes: it is a pure read over the profile record and
 * the ledger's effective evidence view.
 */

export type EvidenceQualification =
	| "independent_positive"
	| "guided_positive"
	| "negative"
	| "exposure"
	| "partial"
	| "insufficient"
	| "conflicting"
	| "invalid";

/** One diagnosis-bearing row, as the explanation shows it. */
export interface MisconceptionEvidenceRow {
	seq: number;
	event_id: string;
	attempt_id: string;
	occurred_at: string;
	verdict: MisconceptionDiagnosisVerdict;
	/** The fold's own classification; the UI wording is derived from this. */
	qualification: EvidenceQualification;
	hint_level: 0 | 1 | 2 | 3;
	answer_revealed: boolean;
	/**
	 * `null` when the hint snapshot is unknown (a legacy row). The fold treats
	 * that as "independence cannot be established", never as "no help".
	 */
	hint_known: boolean;
	/** Content identity; `null` means this row cannot prove a distinct item. */
	item_key: string | null;
	/** True when the stored summary failed its own digest; the fold froze here. */
	integrity_error: boolean;
}

export interface MisconceptionEvidenceView {
	misconception_id: string;
	concept_id: string;
	status: Misconception["status"];
	/** The fold's closure suggestion; only ever present on a live record. */
	proposed_resolved: boolean;
	/**
	 * E5.2-B3-P4-R1 (F01) — the identity of *this* closure proposal.
	 *
	 * A proposal belongs to one repair cycle: a target negative restarts the
	 * cycle, so the agreement that justified closing is gone even though a new
	 * proposal may look identical. `proposed_resolved: true` alone cannot tell
	 * the two apart, which is why a stale page could confirm a cycle it never
	 * saw. The page echoes this value; the server recomputes it from the stored
	 * record and refuses a mismatch.
	 */
	proposal_id?: string;
	/**
	 * The policy the server is actually running. Under `off` nothing moves
	 * automatically, and the explanation must say so instead of implying that
	 * the absence of a change was a judgment about the evidence.
	 */
	policy: DiagnosisStatePolicy;
	/** Distinct independent items counted in the current cycle. */
	independent_item_count: number;
	/** Distinct item keys, in the order the cycle counted them. */
	independent_items: string[];
	/** Newest diagnosis row for this record, if any. */
	last_evidence_at?: string;
	last_verdict?: MisconceptionDiagnosisVerdict;
	/** Fold position and freeze boundary, as stored. Never conflated. */
	applied_seq?: number;
	integrity_error_seq?: number;
	/** True when a human owns the status; the fold cannot move it. */
	manual_status: boolean;
	rows: MisconceptionEvidenceRow[];
}

/**
 * Build the explanation for one record.
 *
 * `history` is the ledger's effective evidence view (corrections already
 * applied), because that is what the fold sees; the fold cursor bounds it, so
 * the view never claims more than the stored state does.
 */
export function buildMisconceptionEvidenceView(
	item: Misconception,
	history: readonly { evidence: LearningEvidence; seq: number }[],
	policy: DiagnosisStatePolicy,
): MisconceptionEvidenceView {
	const state = item.diagnosis_state;
	const throughSeq = state?.rule_version === 2 ? state.applied_seq : Number.MAX_SAFE_INTEGER;
	const events = foldEventsFor(item.concept_id, history, item.misconception_id, throughSeq);
	const occurredAt = new Map<string, string>();
	for (const entry of history) {
		const summary = entry.evidence.diagnosis;
		if (summary?.misconception_id !== item.misconception_id) continue;
		occurredAt.set(summary.attempt_id, entry.evidence.occurred_at);
	}

	const rows: MisconceptionEvidenceRow[] = events.map((event) => {
		const qualified = qualifyFoldEvent(event, { misconception_id: item.misconception_id });
		return {
			seq: event.seq,
			event_id: event.event_id,
			attempt_id: event.attempt_id,
			occurred_at: occurredAt.get(event.attempt_id) ?? "",
			verdict: event.verdict,
			qualification: qualified.class,
			hint_level: event.hint?.hint_level ?? 0,
			answer_revealed: event.hint?.answer_revealed ?? false,
			hint_known: event.hint !== null,
			item_key: event.item_key,
			integrity_error: event.integrity_error === true,
		};
	});

	const independentItems = state?.rule_version === 2 ? [...state.cycle_items] : [];
	const newest = [...rows].sort((a, b) => b.seq - a.seq)[0];
	// F02: a frozen fold has no confirmable proposal. `closureProposalId` returns
	// `null` there, and the boolean follows the same rule, so the page never shows
	// a button the server would refuse.
	const proposalId = closureProposalId(item);
	const confirmable = proposalId !== null && item.status === "repairing";
	return {
		misconception_id: item.misconception_id,
		concept_id: item.concept_id,
		status: item.status,
		// A proposal is only meaningful while the record is still live; a stored
		// one on a closed record is stale data, not an invitation to confirm.
		proposed_resolved: confirmable,
		...(confirmable && proposalId ? { proposal_id: proposalId } : {}),
		policy,
		independent_item_count: independentItems.length,
		independent_items: independentItems,
		...(newest?.occurred_at ? { last_evidence_at: newest.occurred_at } : {}),
		...(newest ? { last_verdict: newest.verdict } : {}),
		...(state?.rule_version === 2 ? { applied_seq: state.applied_seq } : {}),
		...(state?.integrity_error_seq !== undefined ? { integrity_error_seq: state.integrity_error_seq } : {}),
		manual_status: Boolean(item.manual?.status),
		rows,
	};
}

/**
 * E5.2-B3-P4-R1 (F01) — the server's identity for one closure proposal.
 *
 * Derived from the *cycle* the proposal belongs to, not from the record id:
 * `cycle_started_by_seq` moves when a target negative restarts the period, and
 * `cycle_items` names the exact questions counted. Two cycles therefore never
 * share an id, while re-reading the same cycle always yields the same one.
 *
 * `null` means "there is no confirmable proposal", and it is deliberately
 * returned in three cases that a client must not be able to override:
 *
 * - the record has no rule-2 fold state;
 * - the fold did not set `proposed_resolved`;
 * - the fold froze on an integrity error (F02): a proposal recorded before the
 *   break cannot be acted on afterwards.
 */
export function closureProposalId(item: Misconception): string | null {
	const state = item.diagnosis_state;
	if (!state || state.rule_version !== 2) return null;
	if (state.proposed_resolved !== true) return null;
	if (state.integrity_error_seq !== undefined) return null;
	const payload = JSON.stringify([
		"misconception-closure-proposal-1",
		item.misconception_id,
		item.concept_id,
		canonicalizeMisconceptionDescription(item.description),
		state.cycle_started_by_seq ?? null,
		[...state.cycle_items].sort(),
	]);
	return `mcp_${createHash("sha256").update(payload).digest("hex").slice(0, 24)}`;
}

/**
 * E5.2-B3-P4 — the explanation for one answer, before it is recorded.
 *
 * Answers "did this answer show the misconception" (the server's verdict) and
 * "may it count as independent repair evidence" (the fold's classification).
 * It deliberately says nothing about the cycle: whether the record counted the
 * item is only knowable after the evidence row exists, and the record view
 * above is the place that states it.
 */
export interface AttemptDiagnosisExplanation {
	qualification: EvidenceQualification;
	hint_level: 0 | 1 | 2 | 3;
	answer_revealed: boolean;
	hint_known: boolean;
	/**
	 * True when recording this answer would add a distinct independent item.
	 * A `null` item key can never do so, in any order — the P01 rule.
	 */
	can_count_as_independent: boolean;
}

/**
 * Classify one attempt's diagnosis exactly as the fold would.
 *
 * The summary is rebuilt with the same `buildDiagnosisSummary` the ledger row
 * uses, so the classification cannot drift from what recording will produce.
 */
export function explainAttemptDiagnosis(
	attempt: LearningAttempt,
	diagnosis: MisconceptionDiagnosis,
): AttemptDiagnosisExplanation | null {
	if (attempt.progress.stage !== "evaluated" && attempt.progress.stage !== "evidence_recorded"
		&& attempt.progress.stage !== "profile_projected" && attempt.progress.stage !== "completed") {
		return null;
	}
	const summary = buildDiagnosisSummary(attempt, diagnosis);
	// The attempt's own durable hint snapshot is what the ledger row will carry:
	// `buildEvidenceFromAssessment` copies it into the evidence, and the fold
	// reads it back through `hintOf`. Reading the snapshot directly here keeps
	// this explanation and the eventual row in step.
	const snapshot = attempt.hints;
	const event: MisconceptionFoldEvent = {
		seq: 0,
		event_id: "",
		attempt_id: summary.attempt_id,
		question_id: summary.question_id,
		question_version: summary.question_version,
		item_key: summary.item_key,
		verdict: summary.verdict,
		hint: {
			hint_level: snapshot.hint_level,
			answer_revealed: snapshot.answer_revealed || snapshot.hint_level === 3,
		},
		plan_misconception_id: summary.plan_misconception_id,
		plan_question_id: summary.plan_question_id,
		plan_question_version: summary.plan_question_version,
		material_conflict: summary.material_conflict,
		unresolved_contradiction: summary.unresolved_contradiction,
		revoked: summary.revoked,
	};
	const qualified = qualifyFoldEvent(event, { misconception_id: summary.misconception_id });
	return {
		qualification: qualified.class,
		hint_level: event.hint?.hint_level ?? 0,
		answer_revealed: event.hint?.answer_revealed ?? false,
		hint_known: event.hint !== null,
		can_count_as_independent: qualified.class === "independent_positive" && summary.item_key !== null,
	};
}

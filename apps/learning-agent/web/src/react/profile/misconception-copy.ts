import type { BadgeTone } from "../ui/index.js";
import type { MisconceptionStatus } from "../../types/learner.js";

/**
 * E5.2-B3-P4 — the wording rules for a misconception record.
 *
 * Three things this file exists to prevent, each of which a page can otherwise
 * get wrong by accident:
 *
 * 1. **No mastery probability.** A record's `severity`/`confidence` are
 *    heuristic, and the fold counts items, not probabilities. Nothing here
 *    turns either into "you have an 82% chance of …".
 * 2. **One correct answer is not mastery.** The closure rule is *two distinct
 *    independent items*; the copy states that, and never says "fixed" for one.
 * 3. **A score is not a diagnosis.** The verdict copy comes from the diagnosis
 *    the server derived; the ordinary result never appears in this vocabulary.
 */

export const MISCONCEPTION_STATUS_ORDER: MisconceptionStatus[] = ["active", "repairing", "resolved", "stale"];

/**
 * Tone per status, using the shared semantic tones rather than raw colours.
 *
 * `repairing` is `warning` rather than `success`: progress is not a conclusion.
 */
export function misconceptionStatusTone(status: MisconceptionStatus): BadgeTone {
	switch (status) {
		case "active": return "danger";
		case "repairing": return "warning";
		case "resolved": return "success";
		case "stale": return "neutral";
	}
}

/** The evidence line for one record, in the order a learner reads it. */
export interface MisconceptionFacts {
	status: MisconceptionStatus;
	/** Distinct items the fold counted in the current cycle. */
	independentItemCount: number;
	/** `null` when the count is unknown (the evidence read failed). */
	lastEvidenceAt?: string;
	/** The server's suggestion that closure is supported, awaiting a human. */
	proposedResolved: boolean;
	/**
	 * E5.2-B3-P4-R1 (F01): the identity of the proposal the page is showing.
	 *
	 * The server binds a confirmation to one repair cycle; without this value
	 * there is nothing to echo, and `canConfirmClosure` stays false. That is
	 * deliberate — a button that cannot name what it confirms must not appear.
	 */
	proposalId?: string;
	/** Fold froze on a broken row; nothing after it is trusted. */
	integrityBlocked: boolean;
	/** A human owns the status, so the fold cannot move it. */
	manualStatus: boolean;
	/** The policy the server runs; `off` means no automatic repair. */
	policy?: "off" | "repairing" | "suggest" | "reactivate";
	/**
	 * E5.3-A P00 (F04) — whether the evidence summary this card renders exists.
	 *
	 * A missing or unreadable summary leaves `independentItemCount` at its `?? 0`
	 * fallback, which looks exactly like "no independent item yet". Offering the
	 * continuation entry on that value sends the learner to a step the server may
	 * refuse for a reason the card never displayed, so the entry stays off until
	 * the summary is actually known and belongs to this record.
	 */
	evidenceKnown: boolean;
}

/**
 * Whether the "confirm repaired" action may be offered.
 *
 * Exactly the server's precondition: a live record the fold says is supported
 * for closure. The page does not add a count threshold of its own — two items
 * is the fold's rule, and re-deriving it here is how the button and the API
 * start disagreeing.
 */
export function canConfirmClosure(facts: MisconceptionFacts): boolean {
	// F02: a frozen fold has nothing to confirm. The server's own
	// `closureProposalId` returns null there, so a summary carrying both a
	// proposal and an integrity boundary describes stale data — the button must
	// not appear, and the card states the boundary instead.
	if (facts.integrityBlocked) return false;
	return facts.status === "repairing" && facts.proposedResolved && Boolean(facts.proposalId);
}

/**
 * Whether 「继续针对性验证」 may be offered.
 *
 * E5.2-B3-P4-R2 (P01): after the first independent correct answer the record is
 * `repairing`, and the concept's recommendation has already moved from `learn`
 * to `practice`. The teaching entry therefore refuses it, so without this entry
 * the second formal verification is unreachable from the product.
 *
 * The window is narrow on purpose. A proposal, a frozen fold, a closed record
 * and a policy that never moves anything each mean "do not ask for another
 * question here" — the card must say that instead of offering the action.
 */
export function canContinueRepair(facts: MisconceptionFacts): boolean {
	// F04: without a summary that belongs to this record the card cannot say how
	// many independent items were counted, so it must not offer the entry. An
	// unknown count read as "0 items left" is exactly the dead button this removes.
	if (!facts.evidenceKnown) return false;
	if (facts.integrityBlocked) return false;
	if (facts.proposedResolved) return false;
	if (facts.policy === undefined || facts.policy === "off") return false;
	return facts.status === "repairing" && facts.independentItemCount < 2;
}

/**
 * Whether a *review* may be offered.
 *
 * `resolved` / `stale` only, matching `resolveRepairTarget(purpose: "review")`.
 * The server re-checks this; the UI copy simply must not offer a review for a
 * record that still needs repair.
 */
export function canRequestReview(status: MisconceptionStatus): boolean {
	return status === "resolved" || status === "stale";
}

/**
 * The one-line summary of where the record stands, as a translation key.
 *
 * Deliberately keyed, not interpolated prose: every branch has its own
 * sentence in both locales, so a new status cannot inherit another's wording.
 */
export function statusExplanationKey(facts: MisconceptionFacts): string {
	if (facts.integrityBlocked) return "profile.misconceptions.explain.integrityBlocked";
	switch (facts.status) {
		case "active":
			return facts.policy === "off"
				? "profile.misconceptions.explain.activePolicyOff"
				: "profile.misconceptions.explain.active";
		case "repairing":
			// A dismissal must not read as "nothing happened": the proposal still
			// exists, it is only hidden on this page, and the record has not moved.
			if (facts.proposedResolved) return "profile.misconceptions.explain.repairingProposed";
			return facts.independentItemCount >= 1
				? "profile.misconceptions.explain.repairingOne"
				: "profile.misconceptions.explain.repairingNone";
		case "resolved":
			return facts.manualStatus
				? "profile.misconceptions.explain.resolvedManual"
				: "profile.misconceptions.explain.resolved";
		case "stale":
			return "profile.misconceptions.explain.stale";
	}
}

import type { KnowledgeState } from "../memory/learner/types.js";

/**
 * E5.1-R1 — the formal-review eligibility rule, extracted for server use.
 *
 * This is the *same* rule the recommendation layer has always applied to its
 * `review_due` candidate, not a new or stricter policy:
 *
 * - at least one traceable evidence id;
 * - the state must come from the evidence projection (`origin === "derived"`)
 *   and must not be marked provenance-unknown;
 * - `review_due_at` must parse and must not be in the future.
 *
 * The knowledge-state label is deliberately **not** part of the rule: a
 * `learning`/`stable`/`misconception` state that is derived, evidenced and due
 * is reviewable. `review_due` without evidence is not.
 */
export function traceableEvidenceCount(state: KnowledgeState | undefined | null): number {
	if (!state || !Array.isArray(state.evidence_ids)) return 0;
	return state.evidence_ids.filter((id) => typeof id === "string" && id.trim().length > 0).length;
}

export function reviewDueAtMs(state: KnowledgeState | undefined | null): number | undefined {
	if (!state || typeof state.review_due_at !== "string" || !state.review_due_at.trim()) return undefined;
	const due = Date.parse(state.review_due_at);
	return Number.isFinite(due) ? due : undefined;
}

export function reviewableState(
	state: KnowledgeState | undefined | null,
	asOfMs: number,
): boolean {
	if (!state) return false;
	if (traceableEvidenceCount(state) === 0) return false;
	if (state.origin !== "derived" || state.provenance_unknown === true) return false;
	const due = reviewDueAtMs(state);
	return due !== undefined && due <= asOfMs;
}

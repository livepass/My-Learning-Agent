/**
 * E5.2-B3-P1 — the misconception state fold.
 *
 * A pure function of one misconception's own history: it takes the events that
 * carry a diagnosis summary and returns the status plus the repair cycle. It
 * lives in `shared/` because both the memory projection and the learning
 * contracts describe the same history, and neither may depend on the other.
 *
 * The rules are the ones the offline prototype (`scripts/e52-b3-readiness`)
 * validated, in their production form:
 *
 * - an integrity problem freezes the fold instead of skipping one event;
 * - a manual status starts a new cycle rather than inheriting the old one;
 * - a resolved record is only moved by a target negative or a manual status;
 * - a hinted correct is teaching progress, never a repair.
 *
 * It never reads the clock, the profile or the ledger: the caller supplies the
 * starting status, the fold cursor and the events in `seq` order, so an
 * incremental projection and a full rebuild agree on the same prefix.
 */

import { createHash } from "node:crypto";
import { stableStringify } from "../utils/stable-json.js";

/**
 * The verdicts this fold understands. Declared here rather than imported from
 * `memory/learner/types` so `shared/` stays a leaf: the memory module already
 * imports from `shared/`, and a type import back would make the two cyclic.
 * A compile-time assertion in the projection keeps the two lists in step.
 */
export type FoldVerdict =
	| "correct_understanding"
	| "misconception_present"
	| "partial_understanding"
	| "insufficient_evidence"
	| "not_assessed";

export type MisconceptionStateStatus = "active" | "repairing" | "resolved" | "stale";

/**
 * How much the fold may do.
 *
 * - `off`: record evidence, never change a status (the shipped default);
 * - `repairing`: may move a live record to `repairing`, and a target negative
 *   may reset it to `active`;
 * - `suggest`: the same, plus a proposed `resolved` reported for human
 *   confirmation;
 * - `reactivate`: the same, plus a target negative may reopen a record that was
 *   already closed (`resolved` / `stale`). This is the only value under which a
 *   closed record moves automatically, and it is deliberately separate from
 *   `suggest`: confirming a closure and reopening one are different decisions.
 *
 * No value writes `resolved`. The review entry (E5.2-B3-P2) removed one of the
 * two blockers, but a closure still has no real longitudinal data behind it, so
 * the strongest automatic outcome this fold produces is "two independent
 * positives — please confirm".
 */
export type DiagnosisStatePolicy = "off" | "repairing" | "suggest" | "reactivate";

/** Whether a policy includes everything a lower one does. */
function atLeast(policy: DiagnosisStatePolicy, floor: DiagnosisStatePolicy): boolean {
	const order: DiagnosisStatePolicy[] = ["off", "repairing", "suggest", "reactivate"];
	return order.indexOf(policy) >= order.indexOf(floor);
}

/**
 * Version 2 — E5.2-B3-P3.
 *
 * Three rules the running product got wrong:
 *
 * - P01: a positive without a content fingerprint never proves a second item,
 *   in either order. It may still move `active` to `repairing`;
 * - P02: the closure proposal is derived from the final state, so a target
 *   negative (or a frozen history) cannot leave a stale `resolved` suggestion
 *   behind, and an incremental resume agrees with a full fold;
 * - P03: the integrity boundary is reported separately from the cursor, so a
 *   break at seq 2 is not recorded as seq 1.
 *
 * A record written under version 1 is re-derived by a full rebuild: its cursor
 * cannot say whether its status used the old rules.
 */
export const DIAGNOSIS_STATE_RULE_VERSION = 2;

export interface MisconceptionFoldEvent {
	/** Ledger position; the only ordering authority. */
	seq: number;
	event_id: string;
	attempt_id: string;
	question_id: string;
	question_version: string;
	/**
	 * Content identity of the item. `null` means the question had no content
	 * fingerprint, so two positives cannot be proven distinct and P2 stays open.
	 */
	item_key: string | null;
	verdict: FoldVerdict;
	/** `null` when the hint snapshot is unknown — never treated as "no help". */
	hint: { hint_level: 0 | 1 | 2 | 3; answer_revealed: boolean } | null;
	/** The plan's target; a diagnosis for another target is not this record's. */
	plan_misconception_id: string;
	plan_question_id: string;
	plan_question_version: string;
	material_conflict: boolean;
	unresolved_contradiction: boolean;
	/** A correction withdrew the diagnosis behind this event. */
	revoked: boolean;
	/**
	 * True when the stored summary does not hash to its own digest. The ledger
	 * writer cannot produce this; a hand-edited or half-written row can.
	 */
	integrity_error?: boolean;
}

/** The cycle persisted next to the record so an incremental fold can resume. */
export interface MisconceptionCycle {
	/** Item keys already counted in this cycle, one entry per distinct item. */
	items: string[];
	/** Ledger position that started the cycle (a negative or a manual edit). */
	started_by_seq: number | null;
}

export interface MisconceptionFoldInput {
	/** The record's current status; the fold starts here, never from a seed. */
	status: MisconceptionStateStatus;
	cycle: MisconceptionCycle;
	/**
	 * Highest seq already folded into `status` and `cycle`. On a full rebuild the
	 * caller passes the record's creation point (`0`), which is what makes
	 * "resolved with no history" impossible.
	 */
	folded_through_seq: number;
	/**
	 * `manual.status.at_seq`, when a human owns the status. The value is the
	 * ledger watermark that edit had observed, so an event at or below it was
	 * already seen by the human and may not overwrite the status.
	 */
	manual_at_seq: number | null;
	/**
	 * A boundary already established by an earlier fold. Once a record freezes,
	 * every later fold must stay frozen: a subsequent row is not "new history",
	 * it is history the fold already refused to advance past.
	 */
	integrity_error_seq?: number | null;
	/** Events to fold, in any order; the fold sorts by `seq`. */
	events: readonly MisconceptionFoldEvent[];
}

export interface MisconceptionFoldResult {
	status: MisconceptionStateStatus;
	cycle: MisconceptionCycle;

	/**
	 * Highest seq the fold actually folded; the caller persists it as the cursor.
	 * A broken summary is never folded, so this stops at the last good position.
	 */
	folded_through_seq: number;
	/**
	 * Closure the evidence supports, reported while the status stays `repairing`.
	 * Derived from the final state, so it cannot outlive the cycle that earned it.
	 */
	proposed_status?: "resolved";
	/**
	 * First ledger position whose summary failed its own digest, or the boundary
	 * an earlier fold already established. Deliberately separate from
	 * `folded_through_seq`: the two answer different questions and must never be
	 * substituted for one another.
	 */
	integrity_error_seq?: number;
	/** Events the fold refused, with the reason. Never silently dropped. */
	ignored: Array<{ seq: number; event_id: string; reason: string }>;
	fail_closed: boolean;
}

export type QualificationClass =
	| "independent_positive"
	| "guided_positive"
	| "negative"
	| "exposure"
	| "partial"
	| "insufficient"
	| "conflicting"
	| "invalid";

export function emptyCycle(): MisconceptionCycle {
	return { items: [], started_by_seq: null };
}

/**
 * Decide what one event means for this record.
 *
 * Order matters: a record that cannot be trusted (withdrawn, bound to another
 * plan, internally contradictory) is refused before its verdict is read. A
 * negative does not depend on the hint snapshot — an explicit misconception is
 * an observation either way — while a positive does, because "correct with the
 * answer on screen" is exposure, not repair.
 */
export function qualifyFoldEvent(
	event: MisconceptionFoldEvent,
	key: { misconception_id: string },
): { class: QualificationClass; reason: string } {
	if (event.revoked) return { class: "invalid", reason: "the diagnosis behind this event was withdrawn" };
	if (event.plan_misconception_id !== key.misconception_id) {
		return { class: "invalid", reason: `plan targets ${event.plan_misconception_id}, not ${key.misconception_id}` };
	}
	if (event.plan_question_id !== event.question_id || event.plan_question_version !== event.question_version) {
		return { class: "invalid", reason: "the plan was frozen for another question" };
	}
	if (event.material_conflict) return { class: "conflicting", reason: "a required group holds both support and denial" };
	if (event.unresolved_contradiction) return { class: "conflicting", reason: "an indicator carries an unresolved contradiction" };

	if (event.verdict === "misconception_present") return { class: "negative", reason: "the target misconception was observed" };
	if (event.verdict === "partial_understanding") return { class: "partial", reason: "partial understanding: no state change" };
	if (event.verdict === "insufficient_evidence" || event.verdict === "not_assessed") {
		return { class: "insufficient", reason: "not enough evidence to move the record" };
	}

	// From here the verdict is `correct_understanding`, and only the hint
	// snapshot can tell an independent repair from help-assisted progress.
	if (!event.hint) return { class: "insufficient", reason: "hint snapshot unknown: independence cannot be established" };
	if (event.hint.answer_revealed || event.hint.hint_level === 3) {
		return { class: "exposure", reason: "the answer was revealed: exposure, no repair credit" };
	}
	if (event.hint.hint_level > 0) return { class: "guided_positive", reason: "correct with help: teaching progress only" };
	return { class: "independent_positive", reason: "independent correct understanding" };
}

/**
 * Fold one record's history.
 *
 * P2: two independent positives on distinct items, with no target negative in
 * between, close the record. `repairing` has exactly one entry condition — a
 * qualified independent positive — so a guided positive never moves anything.
 */
export function foldMisconceptionState(
	key: { misconception_id: string },
	input: MisconceptionFoldInput,
	policy: DiagnosisStatePolicy,
): MisconceptionFoldResult {
	let status = input.status;
	let cycle: MisconceptionCycle = { items: [...input.cycle.items], started_by_seq: input.cycle.started_by_seq };
	const ignored: MisconceptionFoldResult["ignored"] = [];
	let cursor = input.folded_through_seq;

	// D2: a manual status starts a new cycle. The human observed the ledger up to
	// `at_seq`, so evidence from before that point cannot complete a sequence the
	// human just reset. Comparing against the cycle's own start keeps this
	// idempotent: once the cycle is attributed to the manual edit, refolding the
	// same history clears the same (already empty) cycle again.
	if (input.manual_at_seq !== null && (cycle.started_by_seq === null || input.manual_at_seq > cycle.started_by_seq)) {
		cycle = { items: [], started_by_seq: input.manual_at_seq };
	}

	const ordered = [...input.events].sort((a, b) => a.seq - b.seq);

	// D1: the first event whose stored summary fails its own digest freezes the
	// fold. The status is the value derived strictly before it; every event at
	// or after it is refused, because a broken row cannot be partly trusted.
	// A boundary persisted by an earlier fold stays in force.
	let boundary: number | null = input.integrity_error_seq ?? null;

	for (const event of ordered) {
		// Already folded into the starting status and cycle. A caller resuming an
		// incremental projection passes its cursor; a full rebuild passes 0 and
		// folds the whole history, which is what makes the two paths agree.
		if (event.seq <= input.folded_through_seq) continue;
		if (boundary !== null && event.seq >= boundary) {
			ignored.push({ seq: event.seq, event_id: event.event_id, reason: `fail-closed after integrity error at seq ${boundary}` });
			continue;
		}
		if (event.integrity_error === true) {
			boundary = event.seq;
			ignored.push({ seq: event.seq, event_id: event.event_id, reason: "stored diagnosis summary does not match its digest" });
			continue;
		}
		// A human status that already observed this event keeps its value.
		if (input.manual_at_seq !== null && event.seq <= input.manual_at_seq) {
			ignored.push({ seq: event.seq, event_id: event.event_id, reason: `manual status at seq ${input.manual_at_seq} already observed this event` });
			cursor = Math.max(cursor, event.seq);
			continue;
		}
		const qualified = qualifyFoldEvent(event, key);
		if (qualified.class === "invalid" || qualified.class === "conflicting") {
			ignored.push({ seq: event.seq, event_id: event.event_id, reason: qualified.reason });
			cursor = Math.max(cursor, event.seq);
			continue;
		}
		if (policy === "off") {
			ignored.push({ seq: event.seq, event_id: event.event_id, reason: `diagnosis state is off (would have been ${qualified.class})` });
			cursor = Math.max(cursor, event.seq);
			continue;
		}

		switch (qualified.class) {
			case "negative":
				// The target misconception was observed again. A live record restarts
				// its period; a closed one only reopens under `reactivate`, because
				// reopening a conclusion is a separate decision from repairing.
				if ((status === "resolved" || status === "stale") && !atLeast(policy, "reactivate")) {
					ignored.push({
						seq: event.seq,
						event_id: event.event_id,
						reason: `a ${status} record is not reopened by the "${policy}" policy`,
					});
					cursor = Math.max(cursor, event.seq);
					continue;
				}
				status = "active";
				cycle = { items: [], started_by_seq: event.seq };
				break;
			case "independent_positive": {
				if (event.item_key === null) {
					// P01: a positive without a content fingerprint is still a
					// qualified observation — it may enter `repairing` — but it can
					// never count as *a distinct item*. Recording it under an
					// `unknown:` key (or falling back to the event/question id) made
					// "unknown then known" close while "known then unknown" did not.
					// Identity is never derived from an id here, so both orders agree.
					ignored.push({
						seq: event.seq,
						event_id: event.event_id,
						reason: "no item fingerprint: this positive cannot count as a distinct item",
					});
					if (status === "active" || status === "stale") status = "repairing";
					// The row *was* processed — it may have moved the record — so the
					// cursor advances past it. Only its contribution to "distinct items"
					// is refused, which keeps `applied_seq` meaning "last folded row".
					cursor = Math.max(cursor, event.seq);
					break;
				}
				if (cycle.items.includes(event.item_key)) {
					ignored.push({ seq: event.seq, event_id: event.event_id, reason: "this item already counted in the cycle" });
					cursor = Math.max(cursor, event.seq);
					continue;
				}
				cycle = { ...cycle, items: [...cycle.items, event.item_key] };
				if (status === "resolved") {
					// D3: a resolved record is only moved by a target negative or a
					// manual status; a further independent correct corroborates it.
					break;
				}
				status = "repairing";
				break;
			}
			case "guided_positive":
			case "exposure":
			case "partial":
			case "insufficient":
				// No state change: teaching progress, exposure, or not enough to act on.
				break;
		}
		cursor = Math.max(cursor, event.seq);
	}

	// P02: the proposal is derived from the *final* state, never accumulated
	// during the loop. A target negative restarts the cycle, so it also ends the
	// proposal; a resumed incremental fold (which starts from the stored status
	// and cycle, not from a stored proposal) therefore reaches the same answer as
	// one full fold. Only a live `repairing` record can carry a proposal: an
	// `active` one has no cycle to close, and a `resolved` one was already
	// confirmed by a human.
	const proposed: "resolved" | undefined = atLeast(policy, "suggest")
		&& status === "repairing"
		&& cycle.items.length >= 2
		? "resolved"
		: undefined;

	return {
		status,
		cycle,
		folded_through_seq: cursor,
		...(proposed ? { proposed_status: proposed } : {}),
		// P03: reported separately from the cursor. `folded_through_seq` is the
		// last position that folded; a broken summary is *not* folded, so a break
		// at seq 2 leaves the cursor at 1 and the boundary at 2 (the previous rule
		// reported 1 for both).
		...(boundary !== null ? { integrity_error_seq: boundary } : {}),
		ignored,
		fail_closed: boundary !== null,
	};
}

/**
 * The item key for one attempt.
 *
 * Only the server's content fingerprint can establish that two attempts used
 * different items: a question id identifies one *rendering*, so a re-worded
 * clone has a different id and the same content. Until a question carries a
 * fingerprint, the key is `null` and P2 refuses to close — which is the
 * documented production gap, not a silent fallback to "different ids, so
 * different items".
 */
export function itemKeyOf(contentFingerprint: string | null | undefined): string | null {
	const fingerprint = typeof contentFingerprint === "string" ? contentFingerprint.trim() : "";
	return fingerprint ? `stem:${fingerprint}` : null;
}

/**
 * The fields a stored diagnosis summary must hash to. Kept structural (rather
 * than importing the persisted interface) so `shared/` stays a leaf module.
 */
export interface DiagnosisDigestFields {
	summary_version: 1;
	misconception_id: string;
	verdict: FoldVerdict;
	question_id: string;
	question_version: string;
	attempt_id: string;
	item_key: string | null;
	plan_misconception_id: string;
	plan_question_id: string;
	plan_question_version: string;
	material_conflict: boolean;
	unresolved_contradiction: boolean;
	revoked: boolean;
}

/** Digest over every summary field a fold decision reads. */
export function diagnosisPayloadDigest(fields: DiagnosisDigestFields): string {
	return createHash("sha256").update(stableStringify(fields), "utf8").digest("hex").slice(0, 32);
}

/**
 * True when a stored summary still hashes to its own digest.
 *
 * The digest field itself is excluded: it is computed over the fields it
 * protects, so including it would make every verification fail.
 */
export function verifyDiagnosisDigest(summary: DiagnosisDigestFields & { payload_digest: string }): boolean {
	const { payload_digest: _ignored, ...fields } = summary;
	return diagnosisPayloadDigest(fields) === summary.payload_digest;
}

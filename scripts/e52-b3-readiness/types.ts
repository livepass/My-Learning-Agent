/**
 * E5.2-B2-R1.1 / W2 — qualification types.
 *
 * R1's `AttemptContext` let a caller hand in any `learner_id` / `course_id` /
 * `misconception_id` per event, and qualification only checked they were
 * non-empty. It now takes the key being folded and the event's own identity,
 * and refuses an event whose identity differs from the key.
 */

import type {
  B3LedgerEvent,
  DiagnosisPayload,
  HintSnapshot,
  MisconceptionKey,
  MisconceptionStatus,
  PolicyName,
} from "./machine.js";

export type QualificationClass =
  /** Unguided correct understanding: may advance a repair cycle. */
  | "eligible_independent_positive"
  /** Hinted correct: teaching progress only, never closes. */
  | "eligible_guided_positive"
  /** Target misconception observed: restarts the cycle. */
  | "eligible_negative"
  /** The answer was revealed: exposure, no mastery credit (matches production). */
  | "exposure"
  /** Partial understanding: pauses the cycle without clearing it. */
  | "partial"
  /** Not enough evidence either way. */
  | "insufficient"
  /** Contradictory evidence. */
  | "conflicting"
  /** Broken identity, binding, or withdrawn. */
  | "invalid";

export interface QualifiedEvidence {
  class: QualificationClass;
  /** The first failing check, or the positive reason. */
  reason: string;
  checks: Array<{ name: string; ok: boolean; detail: string }>;
  /**
   * Whether this observation may advance a cycle at all. `exposure`,
   * `partial`, `insufficient`, `conflicting` and `invalid` never do.
   */
  advances: boolean;
  /** Whether it is an unguided positive. */
  independent: boolean;
  /**
   * Whether the observation counts as a *new* one. False for a duplicate
   * submission or a withdrawn record; the fold still records it as seen.
   */
  counts: boolean;
  /** The item the observation belongs to, when one can be proven. */
  item_key: string | null;
}

/** Everything qualification needs: the key being folded and one event. */
export interface QualificationInput {
  key: MisconceptionKey;
  question_id: string;
  question_version: string;
  attempt_id: string;
  hint: HintSnapshot | null;
  diagnosis: DiagnosisPayload;
  /** Resolved item identity; `null` when no fingerprint is available. */
  item_key: string | null;
  /** True when a previous event used the same attempt id (already deduped). */
  duplicate_of?: string | null;
}

export type { B3LedgerEvent, MisconceptionKey, MisconceptionStatus, PolicyName };

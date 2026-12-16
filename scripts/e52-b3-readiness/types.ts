/**
 * E5.2-B2-R1 / B3 readiness — offline prototype types.
 *
 * Nothing here is imported by production code. The types mirror the production
 * learner-profile shape closely enough that the state machine can be exercised
 * against the real `applyEvidenceToLinkedMisconception` and the real profile
 * projection, but they carry only what an offline scenario needs.
 */

import type { LearningEvidence } from "../../apps/learning-agent/src/memory/learner/types.js";

/** The four existing misconception states. This prototype never adds a fifth. */
export type MisconceptionStatus = "active" | "repairing" | "resolved" | "stale";

/**
 * A B2 diagnostic outcome, reduced to what a state transition may read.
 *
 * It is deliberately *not* a `LearningEvidence`: the B2 diagnosis is a separate
 * artefact from the ordinary rubric evidence, and the whole point of the
 * readiness work is to decide whether (and how) the two may ever meet.
 */
export interface DiagnosisInput {
  /** Server-resolved identity; never taken from the model. */
  misconception_id: string;
  concept_id: string;
  /** The verdict the server derived, not what the model claimed. */
  verdict: "correct_understanding" | "misconception_present" | "partial_understanding" | "insufficient_evidence";
  /**
   * Whether the diagnosis is trustworthy enough to feed a state machine at all.
   * Computed by `qualifyMisconceptionEvidence`, never asserted by the caller.
   */
  qualification: QualificationClass;
  /** The attempt this diagnosis was derived from. */
  attempt_id: string;
  question_id: string;
  question_version: string;
  /**
   * Server snapshot of how much help was used. `null` means the record did not
   * capture it — which is *not* the same as "no help".
   */
  hint: { hint_level: 0 | 1 | 2 | 3; answer_revealed: boolean; exposure_ids: string[] } | null;
  /** Whether this diagnosis has been withdrawn by a correction. */
  revoked?: boolean;
  /** Hash of the answer the diagnosis was derived from. */
  answer_sha256: string;
}

export type QualificationClass =
  | "eligible_independent_positive"
  | "eligible_guided_positive"
  | "eligible_negative"
  | "partial"
  | "insufficient"
  | "conflicting"
  | "invalid";

/** What the qualification function needs to know about the attempt. */
export interface AttemptContext {
  learner_id: string;
  course_id: string;
  concept_id: string;
  misconception_id: string;
  attempt_id: string;
  question_id: string;
  question_version: string;
  /** The frozen plan's question and target, for binding checks. */
  plan_question_id: string | null;
  plan_misconception_id: string | null;
  /**
   * The course the stored misconception belongs to (server-side record).
   * `null` means the record carries no course, which cannot be matched to the
   * attempt's course and therefore cannot be advanced by it.
   */
  profile_course_id: string | null;
  answer_sha256: string;
  /** Server hint snapshot; `null` = the record has none. */
  hint: { hint_level: 0 | 1 | 2 | 3; answer_revealed: boolean; exposure_ids: string[] } | null;
  /** Prior attempts on the same question, newest last. */
  prior_attempts: Array<{ attempt_id: string; question_id: string; question_version: string; answer_sha256: string; occurred_at: string }>;
  /** Other questions this learner has answered under the same misconception. */
  related_questions: Array<{ question_id: string; question_version: string; concept_id: string; misconception_id: string }>;
  /** Whether a correction withdrew the evidence behind this attempt. */
  revoked?: boolean;
  /** The verdict the server derived. */
  verdict: DiagnosisInput["verdict"];
  /** Whether every evidence group resolved without a material conflict. */
  material_conflict: boolean;
  /** Whether any judged indicator had a material unresolved contradiction. */
  unresolved_contradiction: boolean;
}

/** The evidence class a state machine is allowed to consume. */
export interface QualifiedEvidence {
  class: QualificationClass;
  /** Why it landed in this class; the first failing check, or a positive reason. */
  reason: string;
  /** The checks that were evaluated, for the machine-readable review. */
  checks: Array<{ name: string; ok: boolean; detail: string }>;
  /** Set when the evidence may advance a repair cycle at all. */
  advances: boolean;
  /** Set when it counts as an independent (unguided) positive. */
  independent: boolean;
  /** Set when it counts as a guided positive (teaching progress only). */
  guided: boolean;
}

/** One stored misconception record, shaped like the production profile's. */
export interface ProfileMisconception {
  misconception_id: string;
  concept_id: string;
  description: string;
  status: MisconceptionStatus;
  severity: number;
  confidence: number;
  first_seen_at: string;
  last_seen_at: string;
  evidence_ids: string[];
  repair_strategy: string;
  manual?: Record<string, { at_seq: number; edit: number }>;
}

export interface LearnerProfileLike {
  learner_id: string;
  misconceptions: ProfileMisconception[];
  knowledge_states: Array<{
    concept_id: string;
    mastery: number;
    evidence_ids: string[];
    origin?: "derived" | "manual" | "legacy";
    state_label?: string;
    active_misconception_ids?: string[];
  }>;
  version?: number;
}

/**
 * A verified repair-cycle record. It is *derived* bookkeeping for the state
 * machine, not a fifth misconception status: the four statuses stay the only
 * states a misconception can be in.
 */
export interface RepairCycle {
  misconception_id: string;
  concept_id: string;
  /** Independent positives accumulated in the current cycle. */
  independent_positives: Array<{ attempt_id: string; question_id: string; question_version: string; at: string }>;
  /** The last event that reset the cycle, when one did. */
  last_reset: { reason: string; at: string; attempt_id: string } | null;
  /** Whether a trusted transfer positive has been observed. */
  transfer_verified: boolean;
  /** The verification level the cycle has reached. */
  level: 0 | 1 | 2 | 3;
}

export interface EvidenceLedgerRow {
  seq: number;
  kind: "diagnosis" | "manual" | "correction";
  at: string;
  attempt_id: string;
  evidence: DiagnosisInput;
  qualified: QualifiedEvidence;
}

/** A learning evidence record, as the production type expects it. */
export type OrdinaryEvidence = LearningEvidence;

export interface ScenarioResult {
  scenario: string;
  initial_status: MisconceptionStatus;
  events: string[];
  policy: PolicyName;
  final_status: MisconceptionStatus;
  cycle_level: number;
  changed: boolean;
  reason: string;
  constraints_ok: boolean;
  violated: string[];
}

export type PolicyName = "P0-current" | "P0-linked" | "P1" | "P2" | "P3";

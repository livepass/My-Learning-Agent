import { randomUUID } from "node:crypto";

// ============================================================================
// Learner Profile Types
// ============================================================================

/**
 * Projection cursor stored in the same atomic replace as the derived fields it
 * describes. `version` is a business revision counter and must never be used as
 * an event offset: an event can be projected without a user-visible change and
 * a manual edit can bump the revision without touching the log.
 */
export interface ProfileProjection {
	/** Highest event sequence already folded into the derived fields. */
	applied_seq: number;
	/** Rule version used for the projection; a bump requires a rebuild. */
	rule_version: number;
	/** Latest fact time (max event timestamp) the projection was computed at. */
	as_of?: string;
}

export interface LearnerProfile {
	learner_id: string;
	version: number;
	updated_at: string;
	goals: LearningGoal[];
	knowledge_states: KnowledgeState[];
	misconceptions: Misconception[];
	preferences: LearnerPreferences;
	/** Mixed user/agent summary. Treated as user-owned: rebuilds never overwrite it. */
	profile_summary: string;
	/** Event-derived summary rebuilt from the ledger; never contains manual text. */
	derived_summary?: string;
	projection?: ProfileProjection;
	/** Monotonic counter for human edit ordering (owner issued). */
	manual_edit_seq?: number;
	/** Goal tombstones: a deleted goal must not be resurrected by replaying old events. */
	deleted_goals?: Record<string, ManualStamp>;
	/** Set only by an explicit recovery that accepted the loss of human fields. */
	manual_fields_lost?: boolean;
}

/**
 * Ownership stamp for a field the user manages directly.
 *
 * `at_seq` is the ledger position the human edit had already observed, so an
 * event may only overwrite the field when its own `seq` is strictly greater.
 * `edit` is an owner-issued monotonic counter used to order manual edits among
 * themselves and for auditing. No wall-clock comparison is involved, so equal
 * timestamps and clock rollback cannot reorder ownership.
 */
export interface ManualStamp {
	at_seq: number;
	edit: number;
}

export type GoalManualField = "title" | "priority" | "status" | "success_criteria";
export type PreferenceManualField = "explanation_style" | "practice_style" | "feedback_tone" | "avoid";
export type MisconceptionManualField = "status" | "severity" | "repair_strategy";

export interface LearningGoal {
	goal_id: string;
	title: string;
	type: "skill" | "concept" | "project" | "exam" | "habit";
	priority: number;
	status: "active" | "paused" | "completed" | "archived";
	success_criteria: string[];
	source: "user_declared" | "agent_inferred" | "imported";
	updated_at: string;
	manual?: Partial<Record<GoalManualField, ManualStamp>>;
}

export interface KnowledgeState {
	concept_id: string;
	concept_name: string;
	domain: string;
	/**
	 * E4.1a: the course this knowledge state belongs to.
	 *
	 * Absent on every pre-E4.1a state — those stay 「未归类」 forever and are
	 * never retroactively assigned. A state is attributed only when its first
	 * evidence was recorded under a course-bound session.
	 */
	course_id?: string;
	/**
	 * Heuristic score in [0,1] accumulated from fixed per-event increments
	 * (see MASTERY_DELTAS in auto-profile.ts). NOT a calibrated probability —
	 * use for relative ordering (what to review first), not absolute claims.
	 */
	mastery: number;
	/** Heuristic: how much evidence backs the mastery score. Not statistical confidence. */
	confidence: number;
	/** Heuristic: resistance to decay. Grows with positive deltas; no real forgetting model. */
	stability: number;
	estimate_confidence?: number;
	stability_days?: number;
	retrievability?: number;
	state_label?: KnowledgeStateLabel;
	last_evidence_at?: string;
	last_successful_retrieval_at?: string;
	last_result?: EvidenceResult;
	exposure_count?: number;
	retrieval_count?: number;
	lapse_count?: number;
	successful_transfer_count?: number;
	last_practiced_at?: string;
	review_due_at?: string;
	evidence_ids: string[];
	diagnosis: string;
	next_actions: string[];
	/**
	 * Where the numeric/count fields came from. `derived` states are rebuilt from
	 * the evidence ledger; `manual` / `legacy` states have no reproducible
	 * origin and are preserved as-is instead of being re-added to replay gains.
	 */
	origin?: "derived" | "manual" | "legacy";
	/** True when a legacy value was kept as-is because its source is unknown. */
	provenance_unknown?: boolean;
}

export interface Misconception {
	misconception_id: string;
	concept_id: string;
	description: string;
	status: "active" | "repairing" | "resolved" | "stale";
	severity: number;
	confidence: number;
	first_seen_at: string;
	last_seen_at: string;
	evidence_ids: string[];
	repair_strategy: string;
	/**
	 * E5.2-B1: the event the server created this record from, or `null` when the
	 * server confirmed there is none.
	 *
	 * - a string: that candidate event is this record's creation source;
	 * - `null`: the record existed without references and later gained one, so
	 *   no stored observation created it (a manual/legacy record);
	 * - absent: pre-B1 data, where only the reference order is available.
	 *
	 * Server-owned: the projection writes it at creation time and an explicit
	 * profile update can never set or clear it.
	 */
	origin_event_id?: string | null;
	/**
	 * E5.2-B3-P1: how far the diagnosis fold has advanced for this record, and
	 * which items the current repair cycle already counted.
	 *
	 * Derived state: a full rebuild discards it and refolds from the ledger. It
	 * exists so an incremental projection can resume instead of replaying the
	 * whole history on every answer.
	 */
	diagnosis_state?: {
		/**
		 * Fold rule version; a bump requires a rebuild, not a reinterpretation.
		 * 2 — E5.2-B3-P3: an unknown-fingerprint item never proves a second item,
		 * the closure proposal is derived from the final state, and the integrity
		 * boundary is recorded separately from the cursor.
		 */
		rule_version: 2;
		/** Highest event seq folded into `status` by the diagnosis fold. */
		applied_seq: number;
		/** Item keys counted in the current cycle. */
		cycle_items: string[];
		/** Event that started the current cycle (a negative or a manual edit). */
		cycle_started_by_seq: number | null;
		/**
		 * Set when the fold reached `resolved` but the policy is `suggest`: the
		 * evidence supports closure, the status is left for a human to confirm.
		 * Cleared once the status is actually `resolved`.
		 */
		proposed_resolved?: true;
		/**
		 * The first ledger position at which this record's diagnosis history failed
		 * an integrity check. Once set, the fold stays frozen there for good: later
		 * rows are refused instead of being folded on top of a broken history.
		 */
		integrity_error_seq?: number;
	};
	manual?: Partial<Record<MisconceptionManualField, ManualStamp>>;
}

/**
 * E5.2-B1 — the server-confirmed target of one misconception repair.
 *
 * Only the server writes this object: it is produced by resolving a candidate
 * id through the authoritative B0 resolver and is then frozen into the
 * teaching context and the verification question. A model or client may name a
 * candidate; it can never author these fields.
 *
 * `description` is a snapshot because the live record may later be edited or
 * removed — a frozen question must still be able to say what it was checking.
 */
export interface MisconceptionRepairTarget {
	/** Identity shape of the frozen target; a bump requires a new reader. */
	target_version: 1;
	misconception_id: string;
	concept_id: string;
	course_id: string;
	/** Canonical-ish description snapshot taken at confirmation time. */
	description: string;
	/** L1 profile version the target was confirmed against. */
	profile_version: number;
	confirmed_at: string;
	/** Who proposed the candidate; the qualification always comes from the server. */
	source: "learner_selected" | "agent_proposed";
	/**
	 * E5.2-B3-P4-R2 (P02) — the repair cycle this target was confirmed in.
	 *
	 * A manual status edit or a target negative restarts the cycle: the count of
	 * independent items starts over, so an invitation confirmed before the
	 * restart may no longer authorise a question afterwards. Comparing these
	 * owner-issued numbers keeps that judgment off the wall clock.
	 *
	 * Absent on targets frozen before R2; those keep the previous behaviour.
	 */
	cycle?: MisconceptionRepairCycleIdentity;
	/**
	 * E5.2-B3-P2: what this verification is for.
	 *
	 * - absent / `"repair"`: the record is still broken and the question checks
	 *   whether it was repaired;
	 * - `"review"`: the record is `resolved` or `stale`, and the question checks
	 *   whether that conclusion still holds. A review target is the only way a
	 *   closed record can produce evidence again, so without it an automatic
	 *   `resolved` could never be re-examined.
	 *
	 * Optional so every target frozen before P2 keeps its meaning.
	 */
	purpose?: "repair" | "review";
}

/**
 * E5.2-B3-P4-R2 (P02) — which repair cycle a frozen target belongs to.
 *
 * Both values are written by their existing owners: `started_by_seq` comes from
 * the diagnosis fold (the ledger position that restarted the cycle) and
 * `manual_edit` is the human status stamp's own counter. No clock is involved,
 * so a skewed wall clock cannot make an old invitation look current.
 */
export interface MisconceptionRepairCycleIdentity {
	/** Ledger position that started the cycle; `null` for the initial one. */
	started_by_seq: number | null;
	/** `manual.status.edit` at confirmation time, or `null` without a manual edit. */
	manual_edit: number | null;
}

/** A confirmed target plus the opaque handle a later request may echo. */
export interface MisconceptionRepairOffer extends MisconceptionRepairTarget {
	offer_id: string;
}

/**
 * E5.2-B1-Final F02 — a targeted teaching turn the server is running.
 *
 * Written before the model call and cleared on failure/abort, so its presence
 * alone proves nothing; only `TeachingVerificationOffer` (created after the turn
 * completed and its history was confirmed) may be handed to a learner.
 */
export interface TeachingVerificationClaim extends MisconceptionRepairOffer {
	/** The chat turn that carries this teaching (server-issued, not client). */
	teaching_execution_id: string;
	/** The conversation the teaching actually ran in. */
	teaching_session_id: string;
}

/**
 * The verification invitation of one completed teaching turn.
 *
 * It exists only after the server saw the turn finish and its final history
 * persist. The client may display it and echo `offer_id`; it cannot create,
 * retarget or complete one.
 */
export interface TeachingVerificationOffer extends TeachingVerificationClaim {
	teaching_completed_at: string;
}

export interface LearnerPreferences {
	explanation_style: string[];
	practice_style: string[];
	feedback_tone: string[];
	avoid: string[];
	/** Per-list ownership stamps; an observed manual value wins over older events. */
	manual?: Partial<Record<PreferenceManualField, ManualStamp>>;
}

// ============================================================================
// Learning Event Types
// ============================================================================

export type LearningEventType =
	| "goal_declared"
	| "exercise_attempt"
	| "concept_explained"
	| "learning_evidence"
	| "evidence_corrected"
	| "self_assessed"
	| "preference_stated"
	| "feedback_received"
	| "milestone_reached";

export type EvidenceKind =
	| "exposure"
	| "recognition"
	| "guided_recall"
	| "free_recall"
	| "application"
	| "transfer"
	| "self_report"
	| "manual_override";

export type EvidenceResult = "correct" | "partial" | "incorrect" | "unknown";

export type EvidenceEvaluator = "deterministic" | "rubric" | "model" | "teacher" | "self";

export interface LearningEvidence {
	evidence_id: string;
	event_id: string;
	learner_id: string;
	concept_id: string;
	/** E4.6: human-readable topic name, carried so L1 can name the state. */
	concept_label?: string;
	/** E4.1a: course of the question that produced this evidence; absent = unclassified. */
	course_id?: string;
	occurred_at: string;
	kind: EvidenceKind;
	result: EvidenceResult;
	score?: number;
	hint_level: 0 | 1 | 2 | 3;
	delay_seconds?: number;
	transfer_distance?: number;
	learner_confidence?: number;
	evaluator: EvidenceEvaluator;
	evaluator_confidence: number;
	session_id?: string;
	/** Explicitly links a repair check to one known misconception. */
	misconception_id?: string;
	/**
	 * E5.2-B3-P1: the diagnosis this attempt produced, when its question carried a
	 * frozen plan. Present means "this evidence has a diagnostic owner": the fold
	 * advances the misconception, and ordinary result-based transitions stand
	 * aside so one record never has two writers.
	 */
	diagnosis?: MisconceptionDiagnosisSummary;
	metadata?: Record<string, unknown>;
	/** Server-owned provenance; legacy evidence may have no saved attempt. */
	learning_attempt?: LearningAttemptProvenance;
}

// ============================================================================
// S2 learning contracts. Types alone do not enable scoring or persistence.
// ============================================================================

export interface LearningQuestionRef {
	question_id: string;
	question_version: string;
}

/** Persisted privately; public responses must omit rubric, hints and answer. */
export interface LearningQuestion extends LearningQuestionRef {
	concept_id: string;
	/**
	 * E4.6: the learner-facing topic name the question was generated from.
	 *
	 * `concept_id` is a hash, so without this the L1 projection can only store the
	 * hash as the state's name and every surface shows 「知识点名称待确认」. Optional:
	 * questions written before this field stay valid and are never backfilled.
	 */
	concept_label?: string;
	goal_id?: string;
	prompt: string;
	kind: "free_recall" | "application" | "transfer";
	rubric_version: string;
	rubric: { criterion_id: string; description: string; weight: number }[];
	hints: string[];
	reference_answer: string;
	/** C1 only. Private provenance; absent on questions written before C1. */
	knowledge?: LearningQuestionKnowledge;
	/** C1 only. Private request identity used for idempotent retries. */
	generation?: LearningQuestionGeneration;
	/**
	 * E5.2-B1: the misconception this question verifies, frozen by the server at
	 * commit time. Absent on every ordinary question and on all pre-B1 rows, so
	 * a question without it stays an ordinary practice question.
	 */
	repair_target?: MisconceptionRepairTarget;
	/**
	 * E5.2-B2-B1: the diagnostic plan frozen in the same commit as this
	 * verification question. Present only on formal verification questions
	 * generated after B2-B1; ordinary questions and all earlier rows have none.
	 */
	diagnostic_plan?: MisconceptionDiagnosticPlan;
	/**
	 * E5.2-B3-P1: content identity of the prompt, written once at commit time by
	 * the question service. Two attempts count as two observations for one
	 * misconception only when their questions are different items, and only this
	 * fingerprint can establish that (a question id identifies one rendering).
	 *
	 * Absent on every question written before B3-P1 and never backfilled: without
	 * it the misconception fold refuses to close a record rather than counting two
	 * possibly-identical items.
	 */
	content_fingerprint?: string;
}

// ============================================================================
// E5.2-B2-B1 — Misconception diagnostic plan & result
// ============================================================================

/**
 * Which side of the diagnosis an indicator observes.
 *
 * A `correct_understanding` indicator observes knowledge that must be present;
 * a `misconception` indicator observes the targeted wrong belief itself.
 */
export type DiagnosticIndicatorSide = "correct_understanding" | "misconception";

/**
 * What a group of indicators is for. The three purposes are not interchangeable:
 * only `misconception_signature` can produce `misconception_present`, only
 * `required_correct_understanding` participates in `correct_understanding`, and
 * `supporting_correct_understanding` can only contribute positive progress.
 */
export type DiagnosticGroupPurpose =
	| "required_correct_understanding"
	| "supporting_correct_understanding"
	| "misconception_signature";

export interface DiagnosticIndicator {
	indicator_id: string;
	side: DiagnosticIndicatorSide;
	description: string;
}

export interface DiagnosticEvidenceGroup {
	group_id: string;
	purpose: DiagnosticGroupPurpose;
	indicator_ids: string[];
	matching: "any" | "all";
}

/**
 * E5.2-B2-B1 — the diagnostic plan frozen onto one verification question.
 *
 * Every field except the indicators and groups is written by the server:
 * `misconception_id` / `target_description_snapshot` come from the B1 repair
 * target, `question_id` / `question_version` / `question_kind` from the frozen
 * question. The model may only propose indicators and groups, and its proposal
 * is structurally validated before it is assembled into this shape.
 *
 * Absent on ordinary questions and on every pre-B2-B1 row: a question without
 * one stays an ordinary practice question and never produces a diagnosis.
 */
export interface MisconceptionDiagnosticPlan {
	diagnostic_version: "d1";
	misconception_id: string;
	target_description_snapshot: string;
	question_id: string;
	question_version: string;
	question_kind: LearningQuestion["kind"];
	correct_understanding_indicators: DiagnosticIndicator[];
	misconception_indicators: DiagnosticIndicator[];
	evidence_groups: DiagnosticEvidenceGroup[];
}

/**
 * `not_assessed` means "no diagnostic standard applied" (an ordinary or
 * pre-B2-B1 question). It is **not** a fifth cognitive outcome and must never be
 * collapsed into `insufficient_evidence`.
 */
export type MisconceptionDiagnosisVerdict =
	| "correct_understanding"
	| "misconception_present"
	| "partial_understanding"
	| "insufficient_evidence"
	| "not_assessed";

export type DiagnosticJudgmentValue = "supported" | "contradicted" | "not_observed";
export type DiagnosticEvidenceForm = "verbatim_quote" | "semantic_paraphrase" | "model_inference" | "not_observed";
export type DiagnosticProvenance = "qualified" | "weak" | "none";

/** One indicator observation after server-side qualification. */
export interface DiagnosticJudgmentRecord {
	indicator_id: string;
	side: DiagnosticIndicatorSide;
	judgment: DiagnosticJudgmentValue;
	form: DiagnosticEvidenceForm;
	provenance: DiagnosticProvenance;
	quote?: string;
	qualification: string;
}

/**
 * How the verdict was derived. Persisted so a later reviewer can re-check the
 * conclusion without re-running the model.
 */
export interface DiagnosisBasisRecord {
	signature_satisfied: boolean;
	all_required_satisfied: boolean;
	positive_progress: boolean;
	satisfied_groups: string[];
	unsatisfied_required_groups: string[];
	/** Indicator ids that produced `positive_progress`; correct side only. */
	positive_sources: string[];
	/** Required groups that are satisfied but contain a qualified contradiction. */
	conflict_groups: string[];
	/** True when a required group holds both qualified support and qualified denial. */
	material_conflict: boolean;
	/**
	 * E5.2-B2-B1-R1: a signature group is **not** satisfied but at least one of
	 * its members is a qualified `supported` observation.
	 *
	 * This is a conservative guard, not proof of the misconception and not a
	 * semantic contradiction: it only says "reverse evidence is present but the
	 * full signature is not established", so a clean `correct_understanding`
	 * must not be declared. Absent on diagnoses written before R1.
	 */
	incomplete_signature_support?: boolean;
	/** The signature groups behind `incomplete_signature_support`. */
	incomplete_signature_groups?: string[];
}

/**
 * E5.2-B2-B1 — the diagnosis of one attempt against its frozen plan.
 *
 * Identity and derivation are server-owned: `verdict` and `basis` are derived
 * from qualified judgments, never taken from the model. `answer_sha256` binds
 * the diagnosis to the exact saved answer.
 */
export interface MisconceptionDiagnosis {
	diagnostic_version: "d1";
	misconception_id: string;
	question_id: string;
	question_version: string;
	attempt_id: string;
	answer_sha256: string;
	verdict: MisconceptionDiagnosisVerdict;
	judgments: DiagnosticJudgmentRecord[];
	basis: DiagnosisBasisRecord;
	learner_summary: string;
}

/**
 * E5.2-B3-P1 — the part of a diagnosis a state transition reads.
 *
 * Stored on the evidence metadata rather than as a second ledger: the learning
 * event that records the attempt already carries the attempt identity, the hint
 * snapshot and the course, so a summary here keeps one write path and one
 * append-only history. It carries no quotes, indicator ids or answer text.
 */
export interface MisconceptionDiagnosisSummary {
	/** Shape version; a bump requires a new reader. */
	summary_version: 1;
	misconception_id: string;
	verdict: MisconceptionDiagnosisVerdict;
	question_id: string;
	question_version: string;
	attempt_id: string;
	/** Content identity of the question; `null` when it had no fingerprint. */
	item_key: string | null;
	/** The plan's own identity, so a mismatched plan is visible in the event. */
	plan_misconception_id: string;
	plan_question_id: string;
	plan_question_version: string;
	material_conflict: boolean;
	unresolved_contradiction: boolean;
	/** A correction withdrew the diagnosis behind this attempt. */
	revoked: boolean;
	/**
	 * Digest over the fields above. Two events sharing an event id but not this
	 * digest are an integrity problem: the fold freezes instead of trusting one.
	 */
	payload_digest: string;
}

/** Learner-facing projection: the verdict and its wording, nothing internal. */
export interface PublicMisconceptionDiagnosis {
	verdict: MisconceptionDiagnosisVerdict;
	learner_summary: string;
}

export type PublicLearningQuestion = Pick<LearningQuestion,
	"question_id" | "question_version" | "concept_id" | "goal_id" | "prompt" | "kind">
	/** Server-recorded review provenance, so a refresh restores it without the URL. */
	& { review?: true }
	/**
	 * E5.2-B1: learner-facing verification target. Only the description and the
	 * concept are exposed — never ids, ledger references or trust classifications.
	 */
	& { verification?: { description: string } };

export type LearningExposure = LearningQuestionRef & {
	exposure_id: string;
	/** Monotonic within one learning session; assigned by its sole writer. */
	sequence: number;
	occurred_at: string;
} & ({ kind: "hint"; level: 1 | 2 } | { kind: "answer"; level: 3 });

export interface LearningHintSnapshot {
	through_sequence: number;
	exposure_ids: string[];
	hint_level: 0 | 1 | 2 | 3;
	answer_revealed: boolean;
}

/**
 * What a question was generated from (C1). Private: never part of a public
 * question projection.
 *
 * L2-backed variants carry a bounded copy of the adopted excerpt, because a
 * hash can prove identity but cannot reconstruct the text after the wiki page
 * changes. Model-backed variants carry no snapshot and no citation — only the
 * runtime-reported model identity.
 *
 * Optional on `LearningQuestion`: records written before C1 have no `knowledge`
 * field and stay valid, and nothing backfills them.
 */
export type LearningQuestionKnowledge =
	| {
		kind: "l2_document";
		/** `ManifestEntry.id`. */
		source_id: string;
		/** `ManifestEntry.source.identity`, trimmed; `null` when the entry had none. */
		source_identity: string | null;
		/** `ManifestEntry.contentHash` — the ingested original, not the wiki page. */
		original_content_hash: string;
		/** Wiki-relative logical path of the adopted excerpt. */
		page_path: string;
		/** sha256[:16] over `snippet_text`. */
		snippet_hash: string;
		/** Length of `snippet_text` in UTF-16 code units. */
		snippet_chars: number;
		/** Bounded private snapshot of the adopted excerpt. */
		snippet_text: string;
		/** ISO timestamp of generation. */
		bound_at: string;
		/** Runtime model identity that drafted the question. */
		model: LearningModelIdentity;
	}
	| {
		kind: "model_knowledge";
		ground: "no_source_requested" | "no_matching_source";
		bound_at: string;
		model: LearningModelIdentity;
	};

/**
 * Server-issued identity of the generation request that produced a question.
 * Kept beside the question so a retried request can find its own result
 * without a second persistence index.
 */
export interface LearningQuestionGeneration {
	request_id: string;
	/** Hash over the normalised request; a different payload under the same id is rejected. */
	fingerprint: string;
	/** C4 only. The completed attempt this question was generated after. */
	after_attempt_id?: string;
	/**
	 * C4-C only. The learner explicitly asked for this question as a due review.
	 *
	 * Provenance, not achievement: it says who started the question and why, never
	 * that the concept is mastered, due, or that a second kind of evidence exists.
	 * Mastery still comes solely from C3 evidence projection.
	 */
	review?: true;
	/**
	 * E4.1a: the course context resolved from the session binding when this
	 * question was generated. Frozen here so the evidence written at finalize
	 * time is attributed to the course the question was asked in, even if the
	 * binding was added afterwards. Absent = unclassified (all pre-E4.1a rows).
	 */
	course_id?: string;
}

export type LearningModelIdentity = {
	provider_id: string;
	model_id: string;
} & ({ model_version: string; version_source: "provider_reported" }
	/** Never substitute a configured model name for an unavailable provider revision. */
	| { model_version: null; version_source: "unavailable" });

export interface LearningAttemptProvenance extends LearningQuestionRef {
	session_id: string;
	attempt_id: string;
	rubric_version: string;
	model: LearningModelIdentity;
	hints: LearningHintSnapshot;
}

/** The only caller-owned submission fields; no scores, versions of models or hint claims. */
export interface LearningAttemptSubmission extends LearningQuestionRef {
	attempt_id: string;
	expected_revision: number;
	answer: string;
}

export type LearningCriterionJudgment = "met" | "partially_met" | "not_met" | "unknown";

export interface ValidatedLearningAssessment extends LearningAttemptProvenance {
	result: EvidenceResult;
	/** Computed from rubric judgments by the server, never accepted from a caller/model. */
	score?: number;
	feedback: string;
	unknown_reason?: string;
	criteria: { criterion_id: string; judgment: LearningCriterionJudgment; explanation: string }[];
	assessed_at: string;
	/**
	 * E5.2-B2-B1: the independent diagnosis of this attempt against the question's
	 * frozen plan. Absent on ordinary questions, on pre-B2-B1 questions, and when
	 * the frozen plan could not be evaluated.
	 *
	 * It never influences `result` or `score`, and it never advances the
	 * misconception lifecycle — B3 decides whether a diagnosis is evidence.
	 */
	diagnosis?: MisconceptionDiagnosis;
}

export interface LearningEvaluationFailure {
	code: "provider_error" | "timeout" | "invalid_assessment" | "interrupted" | "retry_limit";
	/** Sanitized user-facing reason, without credentials, raw provider response or local paths. */
	message: string;
	failed_at: string;
	/**
	 * E5.2-B3-P1: the diagnosis this attempt produced before the ordinary score
	 * rejected the reply. Present only when the diagnosis itself was valid, and
	 * never used to score the attempt — it exists so a correct, re-derivable
	 * observation is not lost with the failed evaluation.
	 */
	diagnosis?: MisconceptionDiagnosis;
	/** Why the diagnosis step failed, when it did. Never a provider payload. */
	diagnosis_error?: string;
}

/** Every transition must be persisted before the subsequent side effect. */
export type LearningAttemptProgress =
	| { stage: "answer_saved" }
	| { stage: "evaluating"; process_run_id: string; evaluation_run_id: string; model: LearningModelIdentity; started_at: string }
	| { stage: "evaluation_failed"; failure: LearningEvaluationFailure }
	| { stage: "evaluated"; assessment: ValidatedLearningAssessment }
	| { stage: "evidence_recorded"; assessment: ValidatedLearningAssessment; event: LearningEvent }
	| { stage: "profile_projected"; assessment: ValidatedLearningAssessment; event: LearningEvent; profile_version: number }
	| { stage: "completed"; assessment: ValidatedLearningAssessment; event: LearningEvent; profile_version: number; checkpoint_advanced: boolean };

export interface LearningAttempt extends LearningQuestionRef {
	session_id: string;
	attempt_id: string;
	/** Exact answer, including whitespace; immutable after acceptance. */
	answer: string;
	accepted_at: string;
	accepted_revision: number;
	question: LearningQuestion;
	hints: LearningHintSnapshot;
	/** Counts begun model calls, including calls interrupted by process exit. */
	evaluation_attempts: number;
	progress: LearningAttemptProgress;
}

export interface LearningCheckpoint {
	schema_version: 1;
	session_id: string;
	revision: number;
	goal_id?: string;
	status: "active" | "paused" | "completed";
	step: "conversation" | "awaiting_answer" | "feedback";
	question?: LearningQuestionRef;
	pending_attempt_id?: string;
	last_completed_attempt_id?: string;
	/** Last durably recorded hint/answer exposure in the session. */
	exposure_sequence: number;
	updated_at: string;
}

/** Proposed aggregate owned by one learning-record writer, separate from chat question cards. */
export interface LearningSessionRecord {
	schema_version: 1;
	checkpoint: LearningCheckpoint;
	/** Published question versions are immutable, including after a skipped question. */
	questions: LearningQuestion[];
	exposures: LearningExposure[];
	attempts: LearningAttempt[];
	/**
	 * E5.2-B1: the misconception repair target the learner is currently working
	 * on in this session. Written only by the offer endpoint; read by the
	 * verification generator and never trusted from a client claim.
	 *
	 * Absent until a target is confirmed, and cleared when the learner abandons
	 * the repair or the target no longer resolves.
	 */
	pending_repair_target?: MisconceptionRepairOffer;
	/**
	 * E5.2-B1-Final F02: the targeted teaching turn currently running in this
	 * conversation. Present only between "turn accepted" and its terminal event,
	 * and never sufficient on its own to invite a verification.
	 */
	pending_teaching_target?: TeachingVerificationClaim;
	/**
	 * E5.2-B1-Final F02: the one invitation produced by the last teaching turn
	 * that the server confirmed as completed and persisted. This is the only
	 * object a practice request may accept; a new completed teaching turn
	 * replaces it, and a failed/aborted one never creates it.
	 */
	teaching_offer?: TeachingVerificationOffer;
}

export type KnowledgeStateLabel =
	| "unknown"
	| "learning"
	| "fragile"
	| "review_due"
	| "stable"
	| "misconception";

export interface DerivedKnowledgeState {
	concept_id: string;
	concept_name: string;
	domain: string;
	/** E4.1a: inherited from the stored state; absent = unclassified. */
	course_id?: string;
	mastery: number;
	estimate_confidence: number;
	stability_days: number;
	retrievability?: number;
	last_evidence_at?: string;
	last_successful_retrieval_at?: string;
	last_result?: EvidenceResult;
	next_review_at?: string;
	exposure_count: number;
	retrieval_count: number;
	lapse_count: number;
	successful_transfer_count: number;
	active_misconception_ids: string[];
	evidence_ids: string[];
	state_label: KnowledgeStateLabel;
	diagnosis: string;
	next_actions: string[];
}

export interface LearningEvent {
	schema_version?: 1 | 2 | 3;
	/** Monotonic position in the learner ledger, assigned by the L1 owner. */
	seq?: number;
	event_id: string;
	learner_id: string;
	timestamp: string;
	event_type: LearningEventType;
	context: {
		goal_id?: string;
		concept_ids?: string[];
		session_id?: string;
	};
	payload: Record<string, unknown>;
	dedupe_key?: string;
	/**
	 * E5.3-A-R2.4.2: trusted course attribution of the *executing* session,
	 * assigned by the server from the persisted session binding. Structured
	 * learning events (explanation, practice, goal, ...) have no `evidence`
	 * object, so without this field their knowledge states would be created
	 * unclassified and a later course-scoped evidence record could never reuse
	 * them. Absent means unclassified; never adopt legacy data retroactively.
	 */
	course_id?: string;
	evidence?: LearningEvidence;
	/** Append-only correction of an earlier evidence record; never a re-attempt. */
	correction?: LearningEvidenceCorrection;
	derived_signals?: {
		mastery_delta?: number;
		misconception_candidates?: string[];
		affect?: string;
		preference_candidates?: string[];
	};
}

/**
 * A correction is appended next to the original evidence, never in place of
 * it. The original record stays immutable; the effective view is computed by
 * replaying the correction chain in ledger order.
 */
export interface LearningEvidenceCorrection {
	schema_version: 1;
	correction_id: string;
	/** Original evidence this correction revises. */
	evidence_id: string;
	event_id: string;
	learner_id: string;
	occurred_at: string;
	corrected_result: EvidenceResult;
	corrected_score?: number;
	reason: string;
	/** Previous correction in the chain; omitted for the first revision. */
	supersedes?: string;
}

// ============================================================================
// Context Pack (injected into system prompt)
// ============================================================================

export interface LearnerContextPack {
	active_goal?: string;
	relevant_concepts: {
		concept_id: string;
		mastery: number;
		diagnosis: string;
		estimate_confidence?: number;
		retrievability?: number;
		state_label?: KnowledgeStateLabel;
		recommended_action?: string;
	}[];
	active_misconceptions: string[];
	teaching_hints: string[];
	recent_events?: {
		event_id: string;
		event_type: LearningEventType;
		timestamp: string;
		summary: string;
	}[];
	review_due_concepts?: {
		concept_id: string;
		review_due_at: string;
		mastery: number;
	}[];
}

// ============================================================================
// Factory Functions
// ============================================================================

export function createDefaultProfile(learnerId?: string): LearnerProfile {
	return {
		learner_id: learnerId ?? "default",
		version: 0,
		updated_at: new Date().toISOString(),
		goals: [],
		knowledge_states: [],
		misconceptions: [],
		preferences: {
			explanation_style: [],
			practice_style: [],
			feedback_tone: [],
			avoid: [],
		},
		profile_summary: "",
	};
}

export function createLearningEvent(
	learnerId: string,
	eventType: LearningEventType,
	context: LearningEvent["context"],
	payload: Record<string, unknown>,
	derivedSignals?: LearningEvent["derived_signals"],
): LearningEvent {
	return {
		event_id: `evt_${randomUUID().slice(0, 8)}`,
		learner_id: learnerId,
		timestamp: new Date().toISOString(),
		event_type: eventType,
		context,
		payload,
		derived_signals: derivedSignals,
	};
}

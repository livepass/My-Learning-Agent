export interface LearnerProfile {
	learner_id: string;
	version: number;
	updated_at: string;
	goals: LearningGoal[];
	knowledge_states: KnowledgeState[];
	misconceptions: Misconception[];
	preferences: LearnerPreferences;
	profile_summary: string;
}

export type GoalType = "skill" | "concept" | "project" | "exam" | "habit";
export type GoalStatus = "active" | "paused" | "completed" | "archived";

export interface LearningGoal {
	goal_id: string;
	title: string;
	type: GoalType;
	priority: number;
	status: GoalStatus;
	success_criteria: string[];
	source: "user_declared" | "agent_inferred" | "imported";
	updated_at: string;
}

/**
 * The server's knowledge-state classification (`state-engine.ts`).
 *
 * E4.9i-P2-1: the profile response already carried these fields; only the
 * client type was missing them, so every page had to re-derive a state from
 * `mastery`. That produced two different verdicts for one concept. The label
 * is now the single source of the badge text.
 */
export type KnowledgeStateLabel =
	| "unknown"
	| "learning"
	| "fragile"
	| "review_due"
	| "stable"
	| "misconception";

export interface KnowledgeState {
	concept_id: string;
	concept_name: string;
	domain: string;
	/** Course this state was first recorded under; absent on pre-E4.1a data. */
	course_id?: string;
	/**
	 * Server classification. Optional: legacy/manual states and profiles from
	 * older servers have no label, and those must render as 「证据不足」 rather
	 * than being guessed from `mastery`.
	 */
	state_label?: KnowledgeStateLabel;
	mastery: number;
	confidence: number;
	stability: number;
	last_practiced_at?: string;
	review_due_at?: string;
	evidence_ids: string[];
	diagnosis: string;
	next_actions: string[];
	/** Where the derived fields came from (L1 projection). */
	origin?: "derived" | "manual" | "legacy";
	provenance_unknown?: boolean;
}

export type MisconceptionStatus = "active" | "repairing" | "resolved" | "stale";

/**
 * E5.2-B3-P4: the diagnosis fold's own record of this misconception.
 *
 * The profile response has carried this since B3-P1; only the client type was
 * missing it, so the page could not tell a live repair from one the evidence
 * says is finished. `proposed_resolved` is the *server's* claim that closure is
 * supported — it is what the confirmation button is allowed to act on, and
 * nothing on the client may derive it from status, score or item count.
 */
export interface MisconceptionDiagnosisState {
	/** Fold rule version; a mismatch means a rebuild is pending, not a new rule. */
	rule_version: number;
	applied_seq: number;
	cycle_items: string[];
	cycle_started_by_seq: number | null;
	/** Present only while the fold would close the record and a human has not. */
	proposed_resolved?: true;
	/** First broken ledger position; the fold froze there. Never the cursor. */
	integrity_error_seq?: number;
}

/** Ownership stamp: which fields a human wrote, and at which ledger position. */
export interface ManualStamp {
	at_seq: number;
	edit: number;
}

export interface Misconception {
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
	/** Server-owned provenance of the record's creation event. */
	origin_event_id?: string | null;
	/** Fold state; absent on records the fold never reached. */
	diagnosis_state?: MisconceptionDiagnosisState;
	/** Which of status/severity/repair_strategy a human owns. */
	manual?: Partial<Record<"status" | "severity" | "repair_strategy", ManualStamp>>;
}

export interface LearnerPreferences {
	explanation_style: string[];
	practice_style: string[];
	feedback_tone: string[];
	avoid: string[];
}

/** C4-B: read-only next-step recommendation from the L1 profile. */
export type LearningRecommendationAction = "review" | "learn" | "practice" | "diagnose" | "transfer";
export type LearningRecommendationReason =
	| "active_misconception"
	| "review_due"
	| "fragile_evidence"
	| "learning_needs_diagnosis"
	| "stable_transfer";

export interface RecommendationEvidenceBasis {
	state_label?: "unknown" | "learning" | "fragile" | "review_due" | "stable" | "misconception";
	review_due_at?: string;
	last_result?: "correct" | "partial" | "incorrect" | "unknown";
	evidence_count: number;
	has_active_misconception: boolean;
	provenance_limited: boolean;
	exposure_only: boolean;
}

export interface LearningRecommendation {
	concept_id: string;
	/**
	 * E5.1: the course that owns this knowledge state. Absent = 「未归类」; the
	 * action entry must not guess a course for it.
	 */
	course_id?: string;
	/** Absent when the stored name is a machine identity. */
	concept_name?: string;
	name_available: boolean;
	action: LearningRecommendationAction;
	suggested_kind?: "free_recall" | "application" | "transfer";
	reason_code: LearningRecommendationReason;
	reason: string;
	also_matches: LearningRecommendationReason[];
	evidence_basis: RecommendationEvidenceBasis;
}

export interface RecommendationSnapshot {
	as_of: string;
	generated_at: string;
	profile_version: number;
	projection?: { applied_seq: number; rule_version: number; as_of?: string };
	recommendations: LearningRecommendation[];
	status: "ok" | "empty";
	empty_reason?: "no_knowledge_evidence" | "no_actionable_state";
	limit: number;
	/** Echo of a concept-scoped read; absent for the global list. */
	concept_id?: string;
}

/**
 * E5.1 — the server's answer for one recommendation-driven action.
 *
 * Read-only: it re-evaluates the rules and returns the stored identity of the
 * course/concept. `status` is `ok` only when the card still matches the profile
 * and the course can accept a learning write.
 */
export interface LearningActionCourse {
	course_id: string;
	title: string;
	status: "in_progress" | "paused" | "completed" | "archived";
}

export interface LearningActionConcept {
	concept_id: string;
	name?: string;
	name_available: boolean;
	/** `null` for a legacy state that belongs to no course. */
	course_id: string | null;
}

export interface LearningActionMisconception {
	misconception_id: string;
	description: string;
	severity?: number;
}

export interface LearningActionIntentInput {
	concept_id: string;
	action: LearningRecommendationAction;
	reason_code: LearningRecommendationReason;
	course_id?: string;
	/** E5.2-B1: a candidate record id; the server resolves it into a target. */
	misconception_id?: string;
}

/**
 * E5.2-B1 — the server-confirmed misconception repair target.
 *
 * The client only ever displays it and echoes `misconception_id` back as a
 * candidate; every field here is written by the server.
 */
export interface MisconceptionRepairTarget {
	target_version: 1;
	misconception_id: string;
	concept_id: string;
	course_id: string;
	description: string;
	profile_version: number;
	confirmed_at: string;
	source: "learner_selected" | "agent_proposed";
}

interface ActionContextEnvelope {
	as_of: string;
	profile_version: number;
}

export type LearningActionContext =
	| (ActionContextEnvelope & {
		status: "ok";
		concept: LearningActionConcept;
		course: LearningActionCourse | null;
		recommendation: LearningRecommendation;
		misconceptions: LearningActionMisconception[];
		unclassified: boolean;
		/** E5.2-B1: present only when the intent named a candidate and it qualified. */
		repair_target?: MisconceptionRepairTarget;
		/** Why a requested target was not established; teaching still proceeds. */
		repair_target_refusal?: { code: string; message: string };
	})
	| (ActionContextEnvelope & {
		status: "stale" | "rejected";
		code:
			| "concept_not_found"
			| "no_recommendation"
			| "recommendation_changed"
			| "concept_course_mismatch"
			| "course_required"
			| "course_not_found"
			| "course_not_active"
			| "course_unavailable";
		message: string;
		concept?: LearningActionConcept;
		course?: LearningActionCourse | null;
		current?: LearningRecommendation;
	});

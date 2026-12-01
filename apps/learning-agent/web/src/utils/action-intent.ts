import type { LearningRecommendationAction, LearningRecommendationReason } from "../types/learner.js";

/**
 * E5.1 — a recommendation-driven action carried by the URL.
 *
 * `?page=practice&intent=action&action=practice&action_concept_id=<id>&action_course_id=<id>`
 * only names what the learner clicked. It is never proof of the course, the
 * concept's name, the current rule or the review eligibility: the page re-reads
 * `POST /api/learner/action-context` and the generator re-checks the checkpoint.
 *
 * Only the practice-family actions travel this way. `review` has its own
 * intent (it must keep the question/review provenance), and `learn` uses the
 * same parameters on the learn page but starts a course session first.
 */

export const ACTION_INTENT = "action";
export const ACTION_INTENT_PARAM = "intent";
export const ACTION_PARAM = "action";
export const ACTION_CONCEPT_PARAM = "action_concept_id";
export const ACTION_COURSE_PARAM = "action_course_id";
export const ACTION_REASON_PARAM = "action_reason";

export type ActionIntentAction =
	| Exclude<LearningRecommendationAction, "review">
	/**
	 * E5.1-R1: a follow-up of a `learn` action. It is **not** a recommendation
	 * rule: it reuses the ordinary practice generation and only keeps the
	 * teaching action's concept/course. The URL names it so refresh can restore
	 * the offer, but the server never sees it as a rule code.
	 */
	| "verification";

const ACTIONS: readonly ActionIntentAction[] = ["learn", "practice", "diagnose", "transfer", "verification"];
const REASONS: readonly LearningRecommendationReason[] = [
	"active_misconception",
	"review_due",
	"fragile_evidence",
	"learning_needs_diagnosis",
	"stable_transfer",
];

const CONCEPT_ID = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;
const COURSE_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

export interface ActionIntentLink {
	action: ActionIntentAction;
	conceptId: string;
	/** Absent for a legacy unclassified concept; the page asks the learner to choose. */
	courseId?: string;
	/** Display hint only; the server re-evaluates the rule. */
	reasonCode?: LearningRecommendationReason;
}

export function isActionIntentAction(value: unknown): value is ActionIntentAction {
	return typeof value === "string" && ACTIONS.includes(value as ActionIntentAction);
}

export function isActionIntentConceptId(value: unknown): value is string {
	return typeof value === "string" && CONCEPT_ID.test(value);
}

export function isActionIntentCourseId(value: unknown): value is string {
	return typeof value === "string" && COURSE_ID.test(value);
}

/** Parse a search string; null means "not an action entry" (plain page). */
export function parseActionIntent(search: string): ActionIntentLink | null {
	const params = new URLSearchParams(search);
	if (params.get(ACTION_INTENT_PARAM) !== ACTION_INTENT) return null;
	const action = params.get(ACTION_PARAM);
	const conceptId = params.get(ACTION_CONCEPT_PARAM)?.trim();
	if (!isActionIntentAction(action) || !conceptId || !isActionIntentConceptId(conceptId)) return null;
	const courseId = params.get(ACTION_COURSE_PARAM)?.trim();
	const reason = params.get(ACTION_REASON_PARAM)?.trim();
	return {
		action,
		conceptId,
		...(courseId && isActionIntentCourseId(courseId) ? { courseId } : {}),
		...(reason && REASONS.includes(reason as LearningRecommendationReason)
			? { reasonCode: reason as LearningRecommendationReason }
			: {}),
	};
}

export function actionIntentFromLocation(): ActionIntentLink | null {
	if (typeof window === "undefined") return null;
	return parseActionIntent(window.location.search);
}

/** The same parameters, for pages that only need to know whether one is set. */
export function actionIntentParams(link: ActionIntentLink): Record<string, string> {
	return {
		[ACTION_INTENT_PARAM]: ACTION_INTENT,
		[ACTION_PARAM]: link.action,
		[ACTION_CONCEPT_PARAM]: link.conceptId,
		...(link.courseId ? { [ACTION_COURSE_PARAM]: link.courseId } : {}),
		...(link.reasonCode ? { [ACTION_REASON_PARAM]: link.reasonCode } : {}),
	};
}

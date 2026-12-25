/**
 * E5.2-B3-P4 — the practice-page entry for reviewing a closed misconception.
 *
 * `?page=practice&intent=misconception_review&review_misconception_id=<id>
 * &review_concept_id=<id>&review_course_id=<id>&session=<id>`
 *
 * The URL only names what the learner chose. It is never proof that the record
 * is still closed, that the course still owns it, or that the session may host
 * the review: the server re-resolves the target (`POST /review-target`) and
 * re-checks the course binding before a question can be generated. Editing the
 * query string therefore gains nothing.
 *
 * It is a separate intent from `review` (a due knowledge point) on purpose:
 * the two have different eligibility rules, different question provenance and
 * different wording, and merging them would make one look like the other.
 */

import {
	REVIEW_CONCEPT_PARAM,
	REVIEW_COURSE_PARAM,
	REVIEW_INTENT_PARAM,
	REVIEW_QUESTION_PARAM,
} from "./review-intent.js";

export const MISCONCEPTION_REVIEW_INTENT = "misconception_review";
export const MISCONCEPTION_REVIEW_PARAM = "review_misconception_id";
export {
	REVIEW_CONCEPT_PARAM,
	REVIEW_COURSE_PARAM,
	REVIEW_INTENT_PARAM,
	REVIEW_QUESTION_PARAM,
};

const ID = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/;
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export interface MisconceptionReviewIntent {
	misconceptionId: string;
	conceptId: string;
	/** The course the record belongs to, as the profile stated it. */
	courseId?: string;
	/** The conversation the learner was in when they clicked. */
	sessionId?: string;
	/** Present once the review question exists, so the badge survives a refresh. */
	questionId?: string;
}

function safeId(value: string | null | undefined): string | undefined {
	const trimmed = value?.trim();
	return trimmed && ID.test(trimmed) ? trimmed : undefined;
}

/** Parse a search string; `null` means "not a misconception-review entry". */
export function parseMisconceptionReviewIntent(search: string): MisconceptionReviewIntent | null {
	const params = new URLSearchParams(search);
	if (params.get(REVIEW_INTENT_PARAM) !== MISCONCEPTION_REVIEW_INTENT) return null;
	const misconceptionId = safeId(params.get(MISCONCEPTION_REVIEW_PARAM));
	const conceptId = safeId(params.get(REVIEW_CONCEPT_PARAM));
	if (!misconceptionId || !conceptId) return null;
	const courseId = safeId(params.get(REVIEW_COURSE_PARAM));
	const sessionId = params.get("session")?.trim();
	const questionId = safeId(params.get(REVIEW_QUESTION_PARAM));
	return {
		misconceptionId,
		conceptId,
		...(courseId ? { courseId } : {}),
		...(sessionId && SESSION_ID.test(sessionId) ? { sessionId } : {}),
		...(questionId ? { questionId } : {}),
	};
}

export function misconceptionReviewIntentFromLocation(): MisconceptionReviewIntent | null {
	if (typeof window === "undefined") return null;
	return parseMisconceptionReviewIntent(window.location.search);
}

/** The query parameters for the link, so a page never hand-writes them. */
export function misconceptionReviewParams(intent: MisconceptionReviewIntent): Record<string, string> {
	return {
		[REVIEW_INTENT_PARAM]: MISCONCEPTION_REVIEW_INTENT,
		[MISCONCEPTION_REVIEW_PARAM]: intent.misconceptionId,
		[REVIEW_CONCEPT_PARAM]: intent.conceptId,
		...(intent.courseId ? { [REVIEW_COURSE_PARAM]: intent.courseId } : {}),
		...(intent.questionId ? { [REVIEW_QUESTION_PARAM]: intent.questionId } : {}),
	};
}

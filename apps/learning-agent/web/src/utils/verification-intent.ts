import { REVIEW_INTENT_PARAM } from "./review-intent.js";

/**
 * E5.3-A P00 (F03) — the practice entry that resumes a formal verification.
 *
 * `?page=practice&intent=verification_resume&session=<id>`
 *
 * The address names the conversation and nothing else. It deliberately carries
 * no teaching invitation, no question id and no answer: the question is read
 * back from that conversation's learning record, and the server re-checks the
 * target before anything could be generated. A refresh therefore shows the
 * question that already exists instead of producing a second one.
 *
 * It is a separate intent from `review` (a due knowledge point) and from
 * `misconception_review` (re-examining a closed record), because a repair
 * verification must never be mistaken for either.
 */

export const VERIFICATION_RESUME_INTENT = "verification_resume";

const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/** True when this search string asks to restore a verification conversation. */
export function isVerificationResume(search: string): boolean {
	const params = new URLSearchParams(search);
	if (params.get(REVIEW_INTENT_PARAM) !== VERIFICATION_RESUME_INTENT) return false;
	const sessionId = params.get("session")?.trim();
	return Boolean(sessionId && SESSION_ID.test(sessionId));
}

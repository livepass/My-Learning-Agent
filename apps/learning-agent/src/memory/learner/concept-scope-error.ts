/**
 * Refusals raised by learner-evidence concept/course scope resolution.
 *
 * Kept in a tiny leaf module so both the tool (which throws them) and the
 * single-owner learner store (which maps errors from its validation callback)
 * can reference the exact class without a circular import.
 */
export type ConceptScopeErrorCode =
	| "CONCEPT_INVALID"
	| "CONCEPT_SESSION_REQUIRED"
	| "CONCEPT_SESSION_UNAVAILABLE"
	/** The concept is owned by another course, or a classified concept is used from an unclassified session. */
	| "CONCEPT_COURSE_MISMATCH"
	/** A legacy/unclassified concept cannot receive evidence from a course-bound session. */
	| "CONCEPT_UNCLASSIFIED_TARGET"
	/** More than one concept in the trusted scope carries the exact same display name. */
	| "CONCEPT_AMBIGUOUS"
	/** The executing session's binding changed while the tool call was in flight. */
	| "CONCEPT_SESSION_CHANGED"
	/** The resolved concept target is no longer valid against the committed profile. */
	| "CONCEPT_TARGET_CHANGED";

export class ConceptScopeError extends Error {
	readonly code: ConceptScopeErrorCode;

	constructor(code: ConceptScopeErrorCode, message: string) {
		super(message);
		this.name = "ConceptScopeError";
		this.code = code;
	}
}

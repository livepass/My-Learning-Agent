import { createHash } from "node:crypto";

/**
 * Machine-minted concept identities versus human-written topic names.
 *
 * `deriveConceptId()` in the learning layer hashes a free-text topic into
 * `concept_<12 hex chars>`. That id is a stable key, not a name: title-casing it
 * ("concept 45125622e640") invents a pseudo-topic, and feeding that back as the
 * generation topic would replace the learner's words with a hash. Both the L1
 * projection and the UI therefore treat such strings as identifiers, never as
 * labels.
 */

const DERIVED_CONCEPT_ID = /^concept_[0-9a-f]{12}$/i;
const DERIVED_CONCEPT_TITLE = /^concept[ _-][0-9a-f]{12}$/i;

/** True for the id shape produced by `deriveConceptId()`. */
export function isDerivedConceptId(value: string): boolean {
	return DERIVED_CONCEPT_ID.test(value.trim());
}

/**
 * True when a string is a machine identity rather than a topic name.
 *
 * Covers the id itself and the title-cased form older projections produced,
 * so profiles written before this guard was added are still recognised.
 */
export function looksLikeSyntheticConceptLabel(value: string): boolean {
	const label = value.trim();
	return DERIVED_CONCEPT_ID.test(label) || DERIVED_CONCEPT_TITLE.test(label);
}

/**
 * Stable, repeatable concept id for a free-text topic.
 *
 * Without a course scope the digest is exactly the pre-E4.1 formula, so every
 * existing concept id keeps resolving to the same L1 state and evidence. With a
 * course scope the course id is part of the hash: 「函数」 in 高等数学 and
 * 「函数」 in Python 编程 become different identities instead of merging into
 * one knowledge state. The id shape (`concept_<12 hex>`) is unchanged, so all
 * existing guards and UI label checks keep working.
 *
 * Limitation, recorded on purpose: this is exact-string matching, not synonym
 * resolution. "闭包" and "JavaScript 闭包" derive different ids, and nothing here
 * touches the L1 profile.
 */
export interface ConceptIdScope {
	/** Persisted course id; `null`/absent keeps the legacy unscoped identity. */
	courseId?: string | null;
}

export function deriveConceptId(label: string, scope: ConceptIdScope = {}): string {
	const normalized = label.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
	const courseId = typeof scope.courseId === "string" ? scope.courseId.trim() : "";
	const material = courseId ? `course\u0000${courseId}\u0000${normalized}` : normalized;
	const digest = createHash("sha256").update(material).digest("hex").slice(0, 12);
	return `concept_${digest}`;
}

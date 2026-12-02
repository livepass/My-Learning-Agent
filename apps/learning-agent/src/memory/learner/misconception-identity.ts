import { createHash } from "node:crypto";
import { buildEffectiveEvidence } from "./corrections.js";
import type { EvidenceResult, LearnerProfile, LearningEvidence, LearningEvent, Misconception } from "./types.js";

/**
 * Misconception identity (E5.2-B0).
 *
 * The previous id was `misc_${normalized(description).slice(0, 24)}` and the
 * lookup compared only that id, so two concepts sharing one description were
 * merged into whichever record was created first (E5.2-A-Final ID02/ID03/ID08).
 *
 * The identity now covers the concept and the *complete* canonical
 * description:
 *
 *     misc_v2_<sha256(["misconception-v2", concept_id, canonical])[:32]>
 *
 * Canonicalization is deliberately lossless: NFC, trim, collapse whitespace.
 * Case, punctuation and CJK characters all stay significant, because
 * `Python 变量 A` and `Python 变量 a` are different misconceptions.
 *
 * Legacy ids (`misc_*` without the v2 prefix) are never rewritten. Callers
 * must reuse a legacy record when (concept_id, canonical description) matches
 * and create a new v2 record only for a different concept.
 */

export const MISCONCEPTION_ID_PREFIX = "misc_v2_";
/** 128 bits of SHA-256 keep the id short while leaving collision detection to `resolve*`. */
const ID_HASH_LENGTH = 32;
/** Legacy auto-created ids used this fallback concept when the event named none. */
export const UNCLASSIFIED_CONCEPT_ID = "general";

export type MisconceptionIdentityErrorCode =
	| "MISCONCEPTION_INVALID"
	| "MISCONCEPTION_NOT_FOUND"
	| "MISCONCEPTION_AMBIGUOUS"
	| "MISCONCEPTION_OWNERSHIP_MISMATCH"
	| "MISCONCEPTION_IDENTITY_CONFLICT"
	| "MISCONCEPTION_COURSE_MISMATCH"
	| "MISCONCEPTION_UNCLASSIFIED_TARGET"
	/** E5.2-B0-Final: the link needs a trusted session + course, and neither can be forged. */
	| "MISCONCEPTION_SESSION_REQUIRED"
	| "MISCONCEPTION_COURSE_REQUIRED"
	| "MISCONCEPTION_SESSION_UNAVAILABLE"
	| "MISCONCEPTION_SESSION_CHANGED"
	/** Historical provenance proves the record was merged across concepts. */
	| "MISCONCEPTION_PROVENANCE_UNTRUSTED"
	/** Historical provenance is provably another concept's or another target's. */
	| "MISCONCEPTION_PROVENANCE_CONFLICT"
	/** The concept has no verifiable course attribution (E5.2-B0-Closure). */
	| "MISCONCEPTION_COURSE_UNVERIFIED"
	/** The caller did not supply the ledger or course a formal decision needs. */
	| "MISCONCEPTION_CONTEXT_MISSING";

export class MisconceptionIdentityError extends Error {
	readonly code: MisconceptionIdentityErrorCode;

	constructor(code: MisconceptionIdentityErrorCode, message: string) {
		super(message);
		this.name = "MisconceptionIdentityError";
		this.code = code;
	}
}

/**
 * Lossless canonical form used for identity and matching.
 *
 * Only operations that cannot change meaning are applied: Unicode NFC, trim,
 * and collapsing runs of whitespace to one space. Nothing is lowercased,
 * truncated or stripped of punctuation.
 */
export function canonicalizeMisconceptionDescription(value: string): string {
	if (typeof value !== "string") return "";
	return value.normalize("NFC").replace(/\s+/gu, " ").trim();
}

/** Deterministic id for one (concept, description) pair. */
export function createMisconceptionId(conceptId: string, description: string): string {
	const concept = typeof conceptId === "string" ? conceptId.trim() : "";
	const canonical = canonicalizeMisconceptionDescription(description);
	if (!concept || !canonical) {
		throw new MisconceptionIdentityError("MISCONCEPTION_INVALID", "误区身份需要知识点与完整描述");
	}
	const payload = JSON.stringify(["misconception-v2", concept, canonical]);
	const digest = createHash("sha256").update(payload, "utf8").digest("hex");
	return `${MISCONCEPTION_ID_PREFIX}${digest.slice(0, ID_HASH_LENGTH)}`;
}

export function isVersionedMisconceptionId(id: string | undefined): boolean {
	return typeof id === "string" && id.startsWith(MISCONCEPTION_ID_PREFIX);
}

/**
 * Does the stored id still describe the stored content?
 *
 * Legacy ids cannot answer (they never encoded content), so they pass; a
 * versioned id must equal the id its own concept + description produce. Both
 * resolution paths use this so "found by description" and "found by id" apply
 * the same trust standard (E5.2-B0-Final F04).
 */
export function hasConsistentMisconceptionIdentity(item: Misconception): boolean {
	if (!isVersionedMisconceptionId(item.misconception_id)) return true;
	return createMisconceptionId(item.concept_id, item.description) === item.misconception_id;
}

export type MisconceptionIdentityStatus =
	| "resolved"
	| "not_found"
	| "ambiguous"
	| "ownership_mismatch"
	| "legacy_conflict"
	/** The stored versioned id no longer matches its concept + description. */
	| "identity_conflict";

export interface MisconceptionResolution {
	status: MisconceptionIdentityStatus;
	/** The unique target, only when `status === "resolved"`. */
	misconception?: Misconception;
	/** Records under the requested concept that matched. */
	matches: Misconception[];
	/** Same description, other concept: never a merge target. */
	foreign: Misconception[];
}

const EMPTY: MisconceptionResolution = { status: "not_found", matches: [], foreign: [] };

/**
 * Resolve a candidate description to the single record that owns it *in this
 * concept*. A matching record under another concept is reported as `foreign`
 * and never returned as the target.
 */
export function resolveMisconceptionByDescription(
	profile: LearnerProfile,
	conceptId: string,
	description: string,
): MisconceptionResolution {
	const concept = typeof conceptId === "string" ? conceptId.trim() : "";
	const canonical = canonicalizeMisconceptionDescription(description);
	if (!concept || !canonical) return { ...EMPTY };
	const sameDescription = profile.misconceptions.filter((item) => (
		canonicalizeMisconceptionDescription(item.description) === canonical
	));
	const matches = sameDescription.filter((item) => item.concept_id === concept);
	const foreign = sameDescription.filter((item) => item.concept_id !== concept);
	if (matches.length === 1) {
		const target = matches[0];
		if (!hasConsistentMisconceptionIdentity(target)) {
			return { status: "identity_conflict", misconception: target, matches, foreign };
		}
		return { status: "resolved", misconception: target, matches, foreign };
	}
	if (matches.length > 1) return { status: "ambiguous", matches, foreign };
	return { status: "not_found", matches, foreign };
}

/**
 * Resolve an id to a record, optionally requiring a concept.
 *
 * Duplicate ids across concepts can only come from a historical merge bug or a
 * hand-edited profile; they are reported as `legacy_conflict` so a caller can
 * refuse the write instead of editing an arbitrary record.
 */
export function resolveMisconceptionById(
	profile: LearnerProfile,
	misconceptionId: string,
	conceptId?: string,
): MisconceptionResolution {
	const id = typeof misconceptionId === "string" ? misconceptionId.trim() : "";
	if (!id) return { ...EMPTY };
	const matches = profile.misconceptions.filter((item) => item.misconception_id === id);
	if (matches.length === 0) return { ...EMPTY };
	if (matches.length > 1) {
		const concepts = new Set(matches.map((item) => item.concept_id));
		return {
			status: concepts.size > 1 ? "legacy_conflict" : "ambiguous",
			matches,
			foreign: [],
		};
	}
	const target = matches[0];
	const concept = typeof conceptId === "string" ? conceptId.trim() : "";
	if (concept && target.concept_id !== concept) {
		return { status: "ownership_mismatch", misconception: target, matches, foreign: [] };
	}
	if (!hasConsistentMisconceptionIdentity(target)) {
		return { status: "identity_conflict", misconception: target, matches, foreign: [] };
	}
	return { status: "resolved", misconception: target, matches, foreign: [] };
}

export type MisconceptionTargetTrust =
	| "trusted"
	| "identity_conflict"
	| "provenance_conflict"
	| "provenance_unknown"
	| "unclassified";

export interface MisconceptionProvenanceRef {
	id: string;
	/**
	 * - `candidate`: the event named this description under this concept;
	 * - `evidence`: a server-owned attempt evidence that links this target;
	 * - `asserted`: a link the writer declared, with no server-owned attempt
	 *   provenance behind it — a claim, never a proof;
	 * - `unverified`: the record exists but says nothing about this target;
	 * - `foreign`: provably another concept's or another target's record;
	 * - `missing`: no ledger row has this id.
	 */
	kind: "candidate" | "evidence" | "asserted" | "foreign" | "missing" | "unverified";
	/** The record's first stored reference: the observation it was created from. */
	origin: boolean;
	/** Only a proof reference can make a record trusted. */
	proof: boolean;
	/** Effective result after corrections; never the raw pre-correction result. */
	effective_result?: EvidenceResult;
	corrected?: boolean;
}

export interface MisconceptionProvenance {
	trust: MisconceptionTargetTrust;
	refs: MisconceptionProvenanceRef[];
	/** References that provably belong to another concept or another target. */
	conflict_refs: string[];
	/** References that exist but cannot be tied to this record. */
	unverified_refs: string[];
	/** References that establish the record's identity. */
	proof_refs: string[];
	/**
	 * E5.2-B1-Final F01: at least one proof is a *server fact* — the creation
	 * marker the projection wrote, or a server-owned attempt evidence — rather
	 * than the pre-B1 compatibility rule "the first reference must be it".
	 *
	 * `trust === "trusted"` with `authoritative_proof === false` describes a
	 * historical record whose ledger row matches but whose creation cannot be
	 * proven. Plain reads keep that classification (B0 compatibility); a
	 * *formal* target must not accept it.
	 */
	authoritative_proof: boolean;
}

/** Does this evidence carry the server-owned provenance of a real attempt? */
function hasServerAttemptProvenance(evidence: LearningEvidence): boolean {
	const attempt = evidence.learning_attempt;
	return Boolean(attempt && attempt.attempt_id && attempt.session_id && attempt.question_id);
}

/**
 * Trace a misconception's stored references through the real ledger.
 *
 * This is a provenance check, not an educational one: `trusted` means "the
 * identity is confirmed by a ledger fact and nothing contradicts it", not
 * "the misconception is pedagogically correct".
 *
 * E5.2-B0-Closure C03. Three rules keep this honest:
 *
 * 1. A reference proves identity only when it is the record's *origin*
 *    observation (the candidate event the record was created from) or a
 *    server-owned attempt evidence. A later `misconception_id` assertion —
 *    including one the agent itself wrote through `allow_unknown` — is a
 *    claim, so an unknown record cannot launder itself into `trusted`
 *    (R06/P11).
 * 2. Concept-only evidence is not an association: the same concept being
 *    studied says nothing about *this* misconception (R03/P03).
 * 3. Results are read from the effective evidence view, so a correction is
 *    visible as `effective_result`, while the historical identity
 *    attribution (concept, target) is never rewritten by a correction.
 *
 * Classification order matters — a single provable cross-concept reference is
 * a conflict even when other references look fine.
 */
export function assessMisconceptionProvenance(
	profile: LearnerProfile,
	events: readonly LearningEvent[],
	target: Misconception,
): MisconceptionProvenance {
	const refs: MisconceptionProvenanceRef[] = [];
	const conflictRefs: string[] = [];
	const unverifiedRefs: string[] = [];
	const proofRefs: string[] = [];
	let authoritativeProof = false;

	const canonical = canonicalizeMisconceptionDescription(target.description);
	// Count, never object identity: a caller may hold a projected copy of the
	// target rather than the instance inside `profile`.
	const duplicateId = profile.misconceptions.filter((item) => (
		item.misconception_id === target.misconception_id
	)).length > 1;
	if (duplicateId || !hasConsistentMisconceptionIdentity(target) || !canonical) {
		return {
			trust: "identity_conflict",
			refs,
			conflict_refs: conflictRefs,
			unverified_refs: unverifiedRefs,
			proof_refs: proofRefs,
			authoritative_proof: false,
		};
	}
	if (target.concept_id === UNCLASSIFIED_CONCEPT_ID) {
		return {
			trust: "unclassified",
			refs,
			conflict_refs: conflictRefs,
			unverified_refs: unverifiedRefs,
			proof_refs: proofRefs,
			authoritative_proof: false,
		};
	}

	const eventById = new Map<string, LearningEvent>();
	for (const event of events) eventById.set(event.event_id, event);
	// The effective view is the only honest source for a correction: the raw
	// row keeps the first answer, and reading it would report a corrected
	// result as if the correction never happened.
	const effectiveById = new Map<string, LearningEvidence>();
	for (const item of buildEffectiveEvidence(events).items) effectiveById.set(item.evidence.evidence_id, item.evidence);

	const originId = target.evidence_ids[0];
	// E5.2-B1 S04: only the server's own creation marker proves the origin. A
	// record the server marked as "no creation event" (`null`) can never be
	// promoted by the observation that happened to arrive first, and pre-B1 rows
	// fall back to the only signal they have — their first reference.
	const declaredOrigin = target.origin_event_id;
	const provesOrigin = (id: string): { proof: boolean; authoritative: boolean } => {
		if (declaredOrigin === null) return { proof: false, authoritative: false };
		if (typeof declaredOrigin === "string") {
			const match = declaredOrigin === id;
			return { proof: match, authoritative: match };
		}
		// Pre-B1 rows carry no creation marker. Their first reference keeps the
		// historical classification, but it is not a server fact and therefore
		// never qualifies a formal (B1/B3) target on its own.
		return { proof: id === originId, authoritative: false };
	};
	const classifyEvidence = (evidence: LearningEvidence): { kind: MisconceptionProvenanceRef["kind"]; proof: boolean } => {
		if (evidence.concept_id !== target.concept_id) return { kind: "foreign", proof: false };
		if (evidence.misconception_id && evidence.misconception_id !== target.misconception_id) {
			return { kind: "foreign", proof: false };
		}
		if (evidence.misconception_id === target.misconception_id) {
			// A server-owned attempt is authoritative; a bare assertion is not.
			return hasServerAttemptProvenance(evidence)
				? { kind: "evidence", proof: true }
				: { kind: "asserted", proof: false };
		}
		return { kind: "unverified", proof: false };
	};

	for (const id of target.evidence_ids) {
		const origin = id === originId;
		const event = eventById.get(id);
		if (event) {
			const eventConcept = event.context.concept_ids?.[0];
			const candidates = (event.derived_signals?.misconception_candidates ?? [])
				.map((item) => canonicalizeMisconceptionDescription(item));
			if (eventConcept && eventConcept !== target.concept_id) {
				refs.push({ id, kind: "foreign", origin, proof: false });
				conflictRefs.push(id);
				continue;
			}
			if (eventConcept === target.concept_id && candidates.includes(canonical)) {
				// Only the observation the record was born from proves identity; a
				// later candidate is an extra observation, not a birth record.
				const originProof = provesOrigin(id);
				refs.push({ id, kind: "candidate", origin, proof: originProof.proof });
				if (originProof.proof) {
					proofRefs.push(id);
					if (originProof.authoritative) authoritativeProof = true;
				} else unverifiedRefs.push(id);
				continue;
			}
			const linked = event.evidence ? effectiveById.get(event.evidence.evidence_id) : undefined;
			if (linked) {
				// A citation that points at the *event* of a linked evidence is
				// classified exactly like a citation of its evidence id.
				const classified = classifyEvidence(linked);
				refs.push({
					id,
					kind: classified.kind,
					origin,
					proof: classified.proof,
					effective_result: linked.result,
					corrected: linked.metadata?.corrected === true,
				});
				if (classified.kind === "foreign") conflictRefs.push(id);
				else if (classified.proof) {
					proofRefs.push(id);
					authoritativeProof = true;
				} else unverifiedRefs.push(id);
				continue;
			}
			refs.push({ id, kind: "unverified", origin, proof: false });
			unverifiedRefs.push(id);
			continue;
		}

		const evidence = effectiveById.get(id);
		if (evidence) {
			const classified = classifyEvidence(evidence);
			refs.push({
				id,
				kind: classified.kind,
				origin,
				proof: classified.proof,
				effective_result: evidence.result,
				corrected: evidence.metadata?.corrected === true,
			});
			if (classified.kind === "foreign") conflictRefs.push(id);
			else if (classified.proof) {
				proofRefs.push(id);
				authoritativeProof = true;
			} else unverifiedRefs.push(id);
			continue;
		}

		refs.push({ id, kind: "missing", origin, proof: false });
		unverifiedRefs.push(id);
	}

	if (conflictRefs.length > 0) {
		return {
			trust: "provenance_conflict", refs, conflict_refs: conflictRefs,
			unverified_refs: unverifiedRefs, proof_refs: proofRefs, authoritative_proof: false,
		};
	}
	if (proofRefs.length === 0) {
		// No origin and no authoritative link: nothing contradicts the record,
		// but nothing proves it either. Never call it trusted.
		return {
			trust: "provenance_unknown", refs, conflict_refs: conflictRefs,
			unverified_refs: unverifiedRefs, proof_refs: proofRefs, authoritative_proof: false,
		};
	}
	return {
		trust: "trusted", refs, conflict_refs: conflictRefs,
		unverified_refs: unverifiedRefs, proof_refs: proofRefs, authoritative_proof: authoritativeProof,
	};
}

/** How the target's course attribution was verified. */
export type MisconceptionCourseVerdict = "matched" | "mismatch" | "unverified" | "not_asserted";

export type TrustedMisconceptionTargetStatus =
	| "trusted"
	| "provenance_unknown"
	| "not_found"
	| "ambiguous"
	| "identity_conflict"
	| "ownership_mismatch"
	| "course_mismatch"
	/** The concept has no verified course attribution, so nothing can be claimed. */
	| "course_unverified"
	| "provenance_conflict"
	/** The caller did not supply the ledger or the course the decision needs. */
	| "context_missing"
	| "unclassified";

export interface TrustedMisconceptionTargetRequest {
	misconception_id: string;
	concept_id: string;
	/** The course the caller is acting in; required for a formal decision. */
	course_id?: string;
	/**
	 * `require_trusted`: identity, ownership, course and history must all be
	 * verified (B1/B3 formal use). `allow_unknown`: a record whose history has
	 * no contradiction may still be linked, but the result is never reported
	 * as `trusted` unless it really is.
	 */
	provenance_policy: "require_trusted" | "allow_unknown";
	/** Ledger rows used to verify historical references. */
	events?: readonly LearningEvent[];
}

export interface TrustedMisconceptionTargetResult {
	/** `trusted` is the only status that carries formal teaching authority. */
	status: TrustedMisconceptionTargetStatus;
	misconception?: Misconception;
	/** Records under the same concept that claim the same canonical description. */
	competitors: Misconception[];
	course: { verdict: MisconceptionCourseVerdict; course_id?: string };
	provenance?: MisconceptionProvenance;
	/** Human-readable reason for the status; never contains user text. */
	detail: string;
}

function assessTargetCourse(
	profile: LearnerProfile,
	conceptId: string,
	requestedCourseId: string | undefined,
): TrustedMisconceptionTargetResult["course"] {
	const requested = typeof requestedCourseId === "string" ? requestedCourseId.trim() : "";
	if (!requested) return { verdict: "not_asserted" };
	const state = profile.knowledge_states.find((item) => item.concept_id === conceptId);
	const stored = typeof state?.course_id === "string" ? state.course_id.trim() : "";
	if (!stored) {
		// A concept with no recorded attribution may be seeing its first
		// evidence, or its history may predate course binding. The resolver
		// cannot tell them apart, so it refuses to claim an attribution.
		return { verdict: "unverified" };
	}
	return stored === requested
		? { verdict: "matched", course_id: stored }
		: { verdict: "mismatch", course_id: stored };
}

/**
 * The single authoritative resolver for "may this be a misconception target
 * for this scenario?" (E5.2-B0-Closure C01).
 *
 * It composes the existing identity primitives instead of duplicating them:
 * id resolution, the versioned-id/content check, same-description ambiguity,
 * unclassified targets, the stored course attribution and historical
 * provenance. Callers must not re-implement any of these checks; B1/B3 call
 * this function and branch on `status`.
 *
 * Plain historical reads stay on `resolveMisconceptionById` /
 * `resolveMisconceptionByDescription` and are deliberately unaffected.
 */
export function resolveTrustedMisconceptionTarget(
	profile: LearnerProfile,
	request: TrustedMisconceptionTargetRequest,
): TrustedMisconceptionTargetResult {
	const conceptId = typeof request.concept_id === "string" ? request.concept_id.trim() : "";
	const base: TrustedMisconceptionTargetResult = {
		status: "not_found",
		competitors: [],
		course: { verdict: "not_asserted" },
		detail: "误区目标不存在",
	};

	if (!conceptId) {
		return { ...base, status: "ownership_mismatch", detail: "请求缺少知识点，无法确认误区归属" };
	}

	const resolution = resolveMisconceptionById(profile, request.misconception_id, conceptId);
	if (resolution.status === "not_found") return base;
	if (resolution.status === "ambiguous" || resolution.status === "legacy_conflict") {
		return {
			...base,
			status: "ambiguous",
			misconception: resolution.misconception,
			competitors: resolution.matches,
			detail: "同一 ID 对应多条误区记录，无法确定唯一目标",
		};
	}
	if (resolution.status === "ownership_mismatch") {
		return {
			...base,
			status: "ownership_mismatch",
			misconception: resolution.misconception,
			detail: "误区不属于该知识点",
		};
	}
	if (resolution.status === "identity_conflict") {
		return {
			...base,
			status: "identity_conflict",
			misconception: resolution.misconception,
			detail: "误区 ID 与其知识点或描述不一致",
		};
	}

	const target = resolution.misconception!;
	// Same concept + same canonical description owned by more than one id: an
	// id alone must never pick a winner (R01/T05/T06).
	const byDescription = resolveMisconceptionByDescription(profile, target.concept_id, target.description);
	const competitors = byDescription.matches.filter((item) => item !== target);
	if (byDescription.status === "ambiguous" || competitors.length > 0) {
		return {
			...base,
			status: "ambiguous",
			misconception: target,
			competitors: byDescription.matches,
			detail: "同一知识点下存在相同描述的多条误区，无法确定唯一目标",
		};
	}
	if (target.concept_id === UNCLASSIFIED_CONCEPT_ID) {
		return { ...base, status: "unclassified", misconception: target, detail: "未归类误区不能作为可信目标" };
	}

	const course = assessTargetCourse(profile, target.concept_id, request.course_id);
	const withTarget = (status: TrustedMisconceptionTargetStatus, detail: string, provenance?: MisconceptionProvenance) => ({
		...base,
		status,
		misconception: target,
		course,
		...(provenance ? { provenance } : {}),
		detail,
	});

	if (course.verdict === "mismatch") {
		return withTarget("course_mismatch", "误区所属课程与本次请求不一致");
	}
	if (request.provenance_policy === "require_trusted") {
		if (course.verdict === "not_asserted") {
			return withTarget("context_missing", "正式可信解析缺少课程上下文");
		}
		if (course.verdict !== "matched") {
			return withTarget("course_unverified", "知识点尚未形成可验证的课程归属");
		}
		if (!request.events) {
			return withTarget("context_missing", "正式可信解析缺少历史账本");
		}
	}

	const provenance = request.events
		? assessMisconceptionProvenance(profile, request.events, target)
		: undefined;
	if (provenance) {
		if (provenance.trust === "identity_conflict") {
			return withTarget("identity_conflict", "误区身份与账本不一致", provenance);
		}
		if (provenance.trust === "unclassified") {
			return withTarget("unclassified", "未归类误区不能作为可信目标", provenance);
		}
		if (provenance.trust === "provenance_conflict") {
			return withTarget("provenance_conflict", "误区历史来源与其他知识点或其他误区冲突", provenance);
		}
		if (provenance.trust !== "trusted") {
			return withTarget("provenance_unknown", "误区历史来源无法核验", provenance);
		}
		// E5.2-B1-Final F01: a pre-B1 record whose only "proof" is that its first
		// reference happens to match is still a historical compatibility reading,
		// not a verified creation source. Formal targets require a server fact.
		if (request.provenance_policy === "require_trusted" && !provenance.authoritative_proof) {
			return withTarget(
				"provenance_unknown",
				"误区历史来源只有首条引用，缺少可验证的创建证明",
				provenance,
			);
		}
	} else if (request.provenance_policy === "require_trusted") {
		return withTarget("context_missing", "正式可信解析缺少历史账本");
	} else {
		return withTarget("provenance_unknown", "未提供历史账本，来源未核验");
	}

	if (course.verdict !== "matched") {
		return withTarget("course_unverified", "知识点尚未形成可验证的课程归属", provenance);
	}
	return withTarget("trusted", "目标身份、归属与来源均通过校验", provenance);
}

const ACCEPTABLE_TARGET_STATUS: Record<
	TrustedMisconceptionTargetRequest["provenance_policy"],
	readonly TrustedMisconceptionTargetStatus[]
> = {
	require_trusted: ["trusted"],
	allow_unknown: ["trusted", "provenance_unknown", "course_unverified"],
};

/** Stable public code per refusal; `trusted` is unreachable here (it never throws). */
const TARGET_STATUS_ERROR_CODE: Record<TrustedMisconceptionTargetStatus, MisconceptionIdentityErrorCode> = {
	trusted: "MISCONCEPTION_INVALID",
	not_found: "MISCONCEPTION_NOT_FOUND",
	ambiguous: "MISCONCEPTION_AMBIGUOUS",
	ownership_mismatch: "MISCONCEPTION_OWNERSHIP_MISMATCH",
	identity_conflict: "MISCONCEPTION_IDENTITY_CONFLICT",
	course_mismatch: "MISCONCEPTION_COURSE_MISMATCH",
	course_unverified: "MISCONCEPTION_COURSE_UNVERIFIED",
	unclassified: "MISCONCEPTION_UNCLASSIFIED_TARGET",
	provenance_conflict: "MISCONCEPTION_PROVENANCE_CONFLICT",
	provenance_unknown: "MISCONCEPTION_PROVENANCE_UNTRUSTED",
	context_missing: "MISCONCEPTION_CONTEXT_MISSING",
};

function targetStatusError(result: TrustedMisconceptionTargetResult): MisconceptionIdentityError {
	return new MisconceptionIdentityError(TARGET_STATUS_ERROR_CODE[result.status], result.detail);
}

/**
 * Apply one resolution result to a write. Only the statuses the policy accepts
 * return; everything else is a refusal with a stable code.
 */
export function assertTrustedMisconceptionTarget(
	profile: LearnerProfile,
	request: TrustedMisconceptionTargetRequest,
): TrustedMisconceptionTargetResult {
	const result = resolveTrustedMisconceptionTarget(profile, request);
	if (!ACCEPTABLE_TARGET_STATUS[request.provenance_policy].includes(result.status)) {
		throw targetStatusError(result);
	}
	return result;
}

export interface MisconceptionEvidenceGateOptions {
	/** Ledger rows used to verify historical references. */
	events?: readonly LearningEvent[];
	/**
	 * `allow_unknown` (default): a historical record with no contradiction may
	 * still be linked, but the caller must record that its provenance was not
	 * verified. `require_trusted`: only a fully traced target is acceptable
	 * (reserved for formal B2 repair evidence).
	 */
	provenancePolicy?: "allow_unknown" | "require_trusted";
}

/**
 * Gate for a new evidence record that claims a misconception link.
 *
 * Runs inside the learner-store critical section (see `recordEventAndUpdateProfile`
 * `validate`), so the identity cannot change between this check and the append.
 * It delegates to the single authoritative resolver so the identity, ambiguity,
 * course and provenance rules cannot drift from B1/B3.
 */
export function assertMisconceptionEvidenceTarget(
	profile: LearnerProfile,
	evidence: Pick<LearningEvidence, "concept_id" | "misconception_id" | "course_id">,
	options: MisconceptionEvidenceGateOptions = {},
): TrustedMisconceptionTargetStatus | undefined {
	const misconceptionId = evidence.misconception_id;
	if (!misconceptionId) return undefined;
	const result = assertTrustedMisconceptionTarget(profile, {
		misconception_id: misconceptionId,
		concept_id: evidence.concept_id,
		course_id: evidence.course_id,
		provenance_policy: options.provenancePolicy ?? "require_trusted",
		events: options.events,
	});
	return result.status;
}

function normalizedId(value: string): string {
	return typeof value === "string" ? value.trim() : "";
}

/** Same members in the same order; the ledger reference list has no set semantics. */
function sameReferenceList(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
	if (!a || !b) return false;
	return a.length === b.length && a.every((value, index) => value === b[index]);
}

/**
 * The one merge rule for one profile batch: replace by id, append when absent.
 *
 * `profile-updater` uses this instead of the generic `mergeById` so the set the
 * guard validates is exactly the set that will be persisted.
 */
export function mergeMisconceptionRecords(
	existing: readonly Misconception[],
	incoming: readonly Misconception[],
): Misconception[] {
	const result = [...existing];
	for (const item of incoming) {
		const id = normalizedId(item.misconception_id);
		const index = result.findIndex((record) => normalizedId(record.misconception_id) === id);
		if (index >= 0) result[index] = item;
		else result.push(item);
	}
	return result;
}

function groupCounts(
	records: readonly Misconception[],
	keyOf: (item: Misconception) => string,
): Map<string, number> {
	const counts = new Map<string, number>();
	for (const item of records) {
		const key = keyOf(item);
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	return counts;
}

/**
 * A batch may keep a collision that already existed, but must never create one
 * or add a member to it. Phrased as "the group may not grow", this allows an
 * unrelated legal edit on a profile that already holds historical ambiguity
 * (U11) while still refusing the request that produces the ambiguity (U05/U08).
 */
function assertNoNewCollision(
	before: readonly Misconception[],
	after: readonly Misconception[],
	keyOf: (item: Misconception) => string,
	message: string,
): void {
	const previous = groupCounts(before, keyOf);
	for (const [key, count] of groupCounts(after, keyOf)) {
		if (count < 2) continue;
		if ((previous.get(key) ?? 0) >= count) continue;
		throw new MisconceptionIdentityError("MISCONCEPTION_AMBIGUOUS", message);
	}
}

/**
 * Validate an explicit profile write (`updateProfile`) before it is merged.
 *
 * Rules:
 * - the persisted identity fields must be exactly the fields that were
 *   validated: an id or concept with surrounding whitespace would create a
 *   record nothing can address (R05);
 * - an id may only be updated by the concept that owns it;
 * - a versioned id may not keep its id while its description changes;
 * - duplicate ids in the payload, or ambiguous ids in the profile, are refused;
 * - the *final* record set must not gain a new same-id or
 *   same-concept-same-description collision (E5.2-B0-Closure C02).
 */
export function assertMisconceptionUpdateAllowed(
	existing: readonly Misconception[],
	incoming: readonly Misconception[],
): void {
	const seen = new Set<string>();
	for (const item of incoming) {
		const rawId = typeof item.misconception_id === "string" ? item.misconception_id : "";
		const rawConcept = typeof item.concept_id === "string" ? item.concept_id : "";
		const id = normalizedId(rawId);
		const concept = normalizedId(rawConcept);
		const canonical = canonicalizeMisconceptionDescription(item.description);
		if (!id || !concept || !canonical) {
			throw new MisconceptionIdentityError("MISCONCEPTION_INVALID", "误区缺少 ID、知识点或描述");
		}
		if (id !== rawId) {
			throw new MisconceptionIdentityError("MISCONCEPTION_INVALID", "误区 ID 首尾不能有空白");
		}
		if (concept !== rawConcept) {
			throw new MisconceptionIdentityError("MISCONCEPTION_INVALID", "误区知识点 ID 首尾不能有空白");
		}
		if (seen.has(id)) {
			throw new MisconceptionIdentityError("MISCONCEPTION_AMBIGUOUS", "同一请求内出现重复的误区 ID");
		}
		seen.add(id);

		// Exact stored id, never a normalized match: rewriting a historical id
		// into its canonical form would silently rename an existing record.
		const sameId = existing.filter((record) => record.misconception_id === rawId);
		if (sameId.length > 1) {
			throw new MisconceptionIdentityError("MISCONCEPTION_AMBIGUOUS", "画像中存在重复的误区 ID，已拒绝更新");
		}
		const current = sameId[0];
		if (!current) {
			// E5.2-B1 S03: the ledger references are server-owned. A brand-new
			// record may not arrive with references already attached — that is how
			// an unknown record would borrow another record's creation event.
			if (!sameReferenceList(item.evidence_ids, [])) {
				throw new MisconceptionIdentityError(
					"MISCONCEPTION_IDENTITY_CONFLICT",
					"新增误区不能自带证据引用，引用只能由服务端投影写入",
				);
			}
			// A stored id with surrounding whitespace can only come from data
			// written before this guard. Refuse to address it through its
			// canonical form instead of silently renaming the record (R05).
			if (existing.some((record) => normalizedId(record.misconception_id) === id)) {
				throw new MisconceptionIdentityError(
					"MISCONCEPTION_IDENTITY_CONFLICT",
					"画像中该误区的持久化 ID 与请求不一致，需要人工修复",
				);
			}
			// E5.2-B0-Final F03: legacy ids are only acceptable on records that
			// already exist. A brand-new record must carry the verifiable id its
			// own concept + description produce, otherwise it could claim an
			// identity it does not own.
			if (!isVersionedMisconceptionId(id)) {
				throw new MisconceptionIdentityError("MISCONCEPTION_IDENTITY_CONFLICT", "新增误区必须使用版本化身份");
			}
			const expected = createMisconceptionId(concept, canonical);
			if (expected !== id) {
				throw new MisconceptionIdentityError("MISCONCEPTION_IDENTITY_CONFLICT", "新增误区的版本化 ID 与内容不一致");
			}
			continue;
		}
		if (normalizedId(current.concept_id) !== concept) {
			throw new MisconceptionIdentityError("MISCONCEPTION_OWNERSHIP_MISMATCH", "不能用同一 ID 覆盖其他知识点的误区");
		}
		// E5.2-B1 S03/S05: adding or deleting a reference is exactly what would let
		// an unverified record claim (or launder) a creation source, so the list is
		// compared verbatim. An omitted list is a refusal, not "clear it".
		if (!sameReferenceList(item.evidence_ids, current.evidence_ids)) {
			throw new MisconceptionIdentityError(
				"MISCONCEPTION_IDENTITY_CONFLICT",
				"误区证据引用由服务端维护，画像更新只能原样保留",
			);
		}
		// The creation marker is server-owned in exactly the same way: rewriting it
		// would replace the record's origin without touching a single reference.
		if ((item.origin_event_id ?? null) !== (current.origin_event_id ?? null)) {
			throw new MisconceptionIdentityError(
				"MISCONCEPTION_IDENTITY_CONFLICT",
				"误区创建来源由服务端维护，不能用画像更新改写",
			);
		}
		if (isVersionedMisconceptionId(id)) {
			const expected = createMisconceptionId(concept, canonical);
			if (expected !== id) {
				throw new MisconceptionIdentityError("MISCONCEPTION_IDENTITY_CONFLICT", "版本化误区 ID 与描述不一致，需重新生成身份");
			}
		}
	}

	const final = mergeMisconceptionRecords(existing, incoming);
	assertNoNewCollision(
		existing,
		final,
		(item) => normalizedId(item.misconception_id),
		"同一请求会使多条误区共用同一个 ID，已拒绝整批更新",
	);
	assertNoNewCollision(
		existing,
		final,
		(item) => JSON.stringify([item.concept_id, canonicalizeMisconceptionDescription(item.description)]),
		"同一知识点下已存在相同描述的误区，请复用已有目标而不是新增重复目标",
	);
}

/** Advisory split of the mixed `evidence_ids` array; counts still belong to the effective view. */
export function describeMisconceptionEvidenceIds(ids: readonly string[]): {
	candidateEventIds: string[];
	evidenceIds: string[];
	otherIds: string[];
} {
	const candidateEventIds: string[] = [];
	const evidenceIds: string[] = [];
	const otherIds: string[] = [];
	for (const id of ids) {
		if (id.startsWith("evt_")) candidateEventIds.push(id);
		else if (id.startsWith("evd_")) evidenceIds.push(id);
		else otherIds.push(id);
	}
	return { candidateEventIds, evidenceIds, otherIds };
}

export type MisconceptionIdentityIssueKind =
	| "duplicate_id"
	| "cross_concept_shared_description"
	/** E5.2-B0-Closure: two ids claim one description inside one concept. */
	| "same_concept_shared_description"
	| "versioned_id_content_mismatch"
	| "legacy_id_format";

export interface MisconceptionIdentityIssue {
	kind: MisconceptionIdentityIssueKind;
	misconception_ids: string[];
	concept_ids: string[];
	description?: string;
}

/**
 * Read-only diagnosis of a profile. It never rewrites anything: historical
 * merges are reported so a human can confirm them, not auto-split by text.
 */
export function findMisconceptionIdentityIssues(profile: LearnerProfile): MisconceptionIdentityIssue[] {
	const issues: MisconceptionIdentityIssue[] = [];
	const byId = new Map<string, Misconception[]>();
	const byDescription = new Map<string, Misconception[]>();
	for (const item of profile.misconceptions) {
		const list = byId.get(item.misconception_id) ?? [];
		list.push(item);
		byId.set(item.misconception_id, list);

		const canonical = canonicalizeMisconceptionDescription(item.description);
		const same = byDescription.get(canonical) ?? [];
		same.push(item);
		byDescription.set(canonical, same);

		if (isVersionedMisconceptionId(item.misconception_id)) {
			const expected = createMisconceptionId(item.concept_id, item.description);
			if (expected !== item.misconception_id) {
				issues.push({
					kind: "versioned_id_content_mismatch",
					misconception_ids: [item.misconception_id],
					concept_ids: [item.concept_id],
					description: item.description,
				});
			}
		} else {
			issues.push({
				kind: "legacy_id_format",
				misconception_ids: [item.misconception_id],
				concept_ids: [item.concept_id],
				description: item.description,
			});
		}
	}

	for (const [id, list] of byId) {
		if (list.length > 1) {
			issues.push({
				kind: "duplicate_id",
				misconception_ids: [id],
				concept_ids: [...new Set(list.map((item) => item.concept_id))],
			});
		}
	}
	for (const [, list] of byDescription) {
		const concepts = [...new Set(list.map((item) => item.concept_id))];
		if (concepts.length > 1) {
			issues.push({
				kind: "cross_concept_shared_description",
				misconception_ids: list.map((item) => item.misconception_id),
				concept_ids: concepts,
				description: list[0]?.description,
			});
		}
		for (const concept of concepts) {
			const ids = list
				.filter((item) => item.concept_id === concept)
				.map((item) => item.misconception_id);
			if (ids.length > 1) {
				// Report only: nothing is merged, renamed or split. The resolver
				// refuses these targets until a human resolves them.
				issues.push({
					kind: "same_concept_shared_description",
					misconception_ids: ids,
					concept_ids: [concept],
					description: list[0]?.description,
				});
			}
		}
	}
	return issues;
}

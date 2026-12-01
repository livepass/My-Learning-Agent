import { createHash } from "node:crypto";
import type { LearnerProfile, LearningEvidence, Misconception } from "./types.js";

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
	| "MISCONCEPTION_UNCLASSIFIED_TARGET";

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

export type MisconceptionIdentityStatus =
	| "resolved"
	| "not_found"
	| "ambiguous"
	| "ownership_mismatch"
	| "legacy_conflict";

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
	if (matches.length === 1) return { status: "resolved", misconception: matches[0], matches, foreign };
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
	return { status: "resolved", misconception: target, matches, foreign: [] };
}

/**
 * Gate for a new evidence record that claims a misconception link.
 *
 * Runs inside the learner-store critical section (see `recordEventAndUpdateProfile`
 * `validate`), so the identity cannot change between this check and the append.
 */
export function assertMisconceptionEvidenceTarget(
	profile: LearnerProfile,
	evidence: Pick<LearningEvidence, "concept_id" | "misconception_id" | "course_id">,
): void {
	const misconceptionId = evidence.misconception_id;
	if (!misconceptionId) return;

	const resolution = resolveMisconceptionById(profile, misconceptionId, evidence.concept_id);
	if (resolution.status === "not_found") {
		throw new MisconceptionIdentityError("MISCONCEPTION_NOT_FOUND", "证据关联的误区不存在");
	}
	if (resolution.status === "ambiguous" || resolution.status === "legacy_conflict") {
		throw new MisconceptionIdentityError("MISCONCEPTION_AMBIGUOUS", "误区身份存在歧义，已拒绝关联");
	}
	if (resolution.status === "ownership_mismatch") {
		throw new MisconceptionIdentityError("MISCONCEPTION_OWNERSHIP_MISMATCH", "误区不属于该知识点");
	}

	const target = resolution.misconception!;
	if (target.concept_id === UNCLASSIFIED_CONCEPT_ID) {
		throw new MisconceptionIdentityError("MISCONCEPTION_UNCLASSIFIED_TARGET", "未归类误区不能作为证据目标");
	}
	if (evidence.course_id) {
		const state = profile.knowledge_states.find((item) => item.concept_id === evidence.concept_id);
		if (state?.course_id && state.course_id !== evidence.course_id) {
			throw new MisconceptionIdentityError("MISCONCEPTION_COURSE_MISMATCH", "证据课程与误区所属课程不一致");
		}
		if (!state?.course_id) {
			// A course-scoped evidence for a concept that is not bound to any
			// course would silently create a second scope; refuse instead of
			// guessing which one the learner meant.
			throw new MisconceptionIdentityError("MISCONCEPTION_COURSE_MISMATCH", "该知识点尚未绑定课程，不能写入带课程的误区证据");
		}
	}
}

/**
 * Validate an explicit profile write (`updateProfile`) before it is merged.
 *
 * Rules:
 * - an id may only be updated by the concept that owns it;
 * - a versioned id may not keep its id while its description changes;
 * - duplicate ids in the payload, or ambiguous ids in the profile, are refused.
 */
export function assertMisconceptionUpdateAllowed(
	existing: readonly Misconception[],
	incoming: readonly Misconception[],
): void {
	const seen = new Set<string>();
	for (const item of incoming) {
		const id = typeof item.misconception_id === "string" ? item.misconception_id.trim() : "";
		const concept = typeof item.concept_id === "string" ? item.concept_id.trim() : "";
		const canonical = canonicalizeMisconceptionDescription(item.description);
		if (!id || !concept || !canonical) {
			throw new MisconceptionIdentityError("MISCONCEPTION_INVALID", "误区缺少 ID、知识点或描述");
		}
		if (seen.has(id)) {
			throw new MisconceptionIdentityError("MISCONCEPTION_AMBIGUOUS", "同一请求内出现重复的误区 ID");
		}
		seen.add(id);

		const sameId = existing.filter((record) => record.misconception_id === id);
		if (sameId.length > 1) {
			throw new MisconceptionIdentityError("MISCONCEPTION_AMBIGUOUS", "画像中存在重复的误区 ID，已拒绝更新");
		}
		const current = sameId[0];
		if (!current) continue;
		if (current.concept_id !== concept) {
			throw new MisconceptionIdentityError("MISCONCEPTION_OWNERSHIP_MISMATCH", "不能用同一 ID 覆盖其他知识点的误区");
		}
		if (isVersionedMisconceptionId(id)) {
			const expected = createMisconceptionId(concept, canonical);
			if (expected !== id) {
				throw new MisconceptionIdentityError("MISCONCEPTION_IDENTITY_CONFLICT", "版本化误区 ID 与描述不一致，需重新生成身份");
			}
		}
	}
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
	}
	return issues;
}

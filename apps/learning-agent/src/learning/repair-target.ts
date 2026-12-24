import { createHash } from "node:crypto";
import {
	canonicalizeMisconceptionDescription,
	resolveTrustedMisconceptionTarget,
	type TrustedMisconceptionTargetStatus,
} from "../memory/learner/misconception-identity.js";
import type {
	LearnerProfile,
	LearningEvent,
	Misconception,
	MisconceptionRepairCycleIdentity,
	MisconceptionRepairOffer,
	MisconceptionRepairTarget,
	TeachingVerificationClaim,
} from "../memory/learner/types.js";

/**
 * E5.2-B1 — server-authoritative misconception repair targets.
 *
 * This module is the only place a repair target comes into existence. It does
 * not re-implement identity, ambiguity, course or provenance rules: the
 * candidate is resolved by the B0 entry (`assertTrustedMisconceptionTarget`,
 * `provenance_policy: "require_trusted"`), and this module only adds the two
 * things B1 needs on top:
 *
 * - the learner lifecycle contract: a `resolved` / `stale` record is no longer
 *   something to repair, so it cannot become a *repair* target. Since E5.2-B3-P2
 *   it can become a *review* target — the only way a closed conclusion is ever
 *   re-examined;
 * - the frozen, serialisable snapshot plus the opaque offer handle that a later
 *   verification request may echo.
 *
 * Trust boundary: a model or client may supply `misconception_id` as a
 * *candidate*. Everything else in the target — concept, course, description,
 * profile version — is written from the stored profile by the server.
 */

/** Why a candidate did not become a formal target. */
export type RepairTargetRefusalCode =
	/** Every non-`trusted` status of the B0 entry keeps its own meaning here. */
	| Exclude<TrustedMisconceptionTargetStatus, "trusted">
	/** The caller asked for repair mode without naming a candidate record. */
	| "no_candidate"
	/** The record is closed and the caller asked to repair it. */
	| "not_repairable"
	/**
	 * The record is still open and the caller asked to review it. A review only
	 * re-examines a conclusion; it never substitutes for repairing a live record.
	 */
	| "not_reviewable"
	/** The offer exists but the record changed since it was confirmed. */
	| "target_changed"
	/** The request did not carry the offer handle of the pending target. */
	| "offer_missing"
	| "offer_mismatch";

/** What the caller intends to verify. */
export type RepairTargetPurpose = "repair" | "review";

export type RepairTargetResolution =
	| { status: "ok"; target: MisconceptionRepairTarget }
	| { status: "refused"; code: RepairTargetRefusalCode; message: string };

export interface ResolveRepairTargetDeps {
	profile: LearnerProfile;
	/** Ledger rows of the same store: required for a formal trust decision. */
	events: readonly LearningEvent[];
	concept_id: string;
	/** Course of the session asking for the target; never inferred from the client body. */
	course_id: string | null;
	candidate_id: string | undefined;
	source: MisconceptionRepairTarget["source"];
	/**
	 * What the caller wants to verify. Defaults to `repair`, so every existing
	 * caller keeps the previous rule exactly.
	 */
	purpose?: RepairTargetPurpose;
	now: Date;
}

const REFUSAL_MESSAGE: Record<RepairTargetRefusalCode, string> = {
	no_candidate: "本次没有指定要修复的误区，按普通教学处理。",
	not_found: "指定的误区已不存在，无法作为本次验证目标。",
	ambiguous: "同一知识点下有相同描述的多个误区，无法确定唯一验证目标。",
	ownership_mismatch: "指定的误区不属于当前知识点。",
	identity_conflict: "该误区的身份与其内容不一致，不能作为验证目标。",
	course_mismatch: "该误区属于另一门课程，不能在当前课程中验证。",
	course_unverified: "该知识点还没有可验证的课程归属，暂时不能作为正式验证目标。",
	provenance_conflict: "该误区的历史来源存在冲突，不能作为正式验证目标。",
	provenance_unknown: "该误区的历史来源无法核验，暂时不能作为正式验证目标。",
	unclassified: "未归类的误区不能作为正式验证目标。",
	context_missing: "缺少学习档案或账本上下文，本次不能建立正式验证目标。",
	not_repairable: "该误区已经标记为已解决或已过期，不需要再验证修复；如需复查，请走复核。",
	not_reviewable: "该误区仍在修复中，应先完成修复验证，不需要复核一个尚未得出的结论。",
	target_changed: "这条误区的描述或归属已经变化，请重新确认验证目标。",
	offer_missing: "本次请求没有带上已确认的验证目标。",
	offer_mismatch: "本次验证目标已经更新，请重新确认后再出题。",
};

function refusal(code: RepairTargetRefusalCode, message?: string): RepairTargetResolution {
	return { status: "refused", code, message: message ?? REFUSAL_MESSAGE[code] };
}

/** A record that still needs repair. */
function repairable(item: Misconception): boolean {
	return item.status === "active" || item.status === "repairing";
}

/**
 * A record whose conclusion can be re-examined.
 *
 * `stale` is included: the record was closed (by a human or by a later
 * correction) and the question is exactly whether that still holds. `active`
 * and `repairing` are not reviewable — a live record needs repair, and treating
 * a repair check as a review would let the two purposes be swapped freely.
 */
function reviewable(item: Misconception): boolean {
	return item.status === "resolved" || item.status === "stale";
}

function admissible(item: Misconception, purpose: RepairTargetPurpose): boolean {
	return purpose === "review" ? reviewable(item) : repairable(item);
}

/**
 * E5.2-B3-P4-R2 (P02) — which repair cycle a record is in right now.
 *
 * Both numbers are issued by their existing owners: `started_by_seq` by the
 * diagnosis fold (the ledger position that restarted the period) and
 * `manual_edit` by the human-status stamp's own monotonic counter. Two manual
 * edits with no evidence in between share a `started_by_seq`, which is exactly
 * the case the edit counter separates. No clock is read, so a skewed wall clock
 * cannot make an invitation from an earlier cycle look current.
 */
export function repairCycleIdentityOf(item: Misconception): MisconceptionRepairCycleIdentity {
	const state = item.diagnosis_state;
	return {
		started_by_seq: state?.rule_version === 2 ? (state.cycle_started_by_seq ?? null) : null,
		manual_edit: item.manual?.status?.edit ?? null,
	};
}

/** Whether a frozen cycle identity still describes the record's current one. */
export function sameRepairCycle(a: MisconceptionRepairCycleIdentity, b: MisconceptionRepairCycleIdentity): boolean {
	return a.started_by_seq === b.started_by_seq && a.manual_edit === b.manual_edit;
}

/**
 * Resolve one candidate into a formal target, or refuse with a stable code.
 *
 * The concept and course are the caller's *server-resolved* context; the
 * candidate id is the only field that may come from a model or client.
 */
export function resolveRepairTarget(deps: ResolveRepairTargetDeps): RepairTargetResolution {
	const purpose: RepairTargetPurpose = deps.purpose ?? "repair";
	const candidateId = typeof deps.candidate_id === "string" ? deps.candidate_id.trim() : "";
	if (!candidateId) return refusal("no_candidate");
	const courseId = typeof deps.course_id === "string" ? deps.course_id.trim() : "";
	if (!courseId) {
		// A formal target always belongs to a course. A legacy session with no
		// binding cannot host one, and the reason must be explicit rather than
		// silently downgraded to "trusted in no course".
		return refusal("context_missing", "当前会话尚未归属课程，不能建立正式验证目标。");
	}

	let resolved: ReturnType<typeof resolveTrustedMisconceptionTarget>;
	try {
		resolved = resolveTrustedMisconceptionTarget(deps.profile, {
			misconception_id: candidateId,
			concept_id: deps.concept_id,
			course_id: courseId,
			provenance_policy: "require_trusted",
			events: deps.events,
		});
	} catch {
		// The resolver is pure; a throw here means the caller handed it a broken
		// context, which must fail closed rather than become a target.
		return refusal("context_missing");
	}
	// `trusted` is the only status that carries formal qualification; every
	// other status is already a precise refusal code.
	if (resolved.status !== "trusted") return refusal(resolved.status, resolved.detail);
	const item = resolved.misconception;
	if (!item) return refusal("not_found");
	if (!admissible(item, purpose)) return refusal(purpose === "review" ? "not_reviewable" : "not_repairable");

	const description = canonicalizeMisconceptionDescription(item.description);
	if (!description) return refusal("identity_conflict");

	return {
		status: "ok",
		target: {
			target_version: 1,
			misconception_id: item.misconception_id,
			concept_id: item.concept_id,
			course_id: courseId,
			description: item.description,
			profile_version: deps.profile.version,
			confirmed_at: deps.now.toISOString(),
			source: deps.source,
			purpose,
			// P02: freeze the cycle this target was confirmed in, so a later
			// re-check can tell that the record restarted and the target is stale.
			cycle: repairCycleIdentityOf(item),
		},
	};
}

/**
 * Opaque, deterministic handle for one confirmed target.
 *
 * It binds the target to the session that confirmed it, so an offer from one
 * conversation cannot be replayed into another. It is not a bearer token: the
 * server always compares it with its own stored offer, so guessing it gains
 * nothing.
 */
export function repairOfferId(sessionId: string, target: MisconceptionRepairTarget): string {
	const payload = JSON.stringify([
		"misconception-repair-offer-1",
		sessionId,
		target.misconception_id,
		target.concept_id,
		target.course_id,
		canonicalizeMisconceptionDescription(target.description),
		target.profile_version,
		target.confirmed_at,
		// A review offer and a repair offer are different invitations even when
		// they name the same record at the same instant.
		target.purpose ?? "repair",
	]);
	return `rto_${createHash("sha256").update(payload, "utf8").digest("hex").slice(0, 24)}`;
}

export function withRepairOffer(sessionId: string, target: MisconceptionRepairTarget): MisconceptionRepairOffer {
	return { ...target, offer_id: repairOfferId(sessionId, target) };
}

/**
 * E5.2-B1-Final F02 — handle of a verification invitation produced by one
 * completed teaching turn.
 *
 * The execution id is part of the digest, so two teaching turns about the same
 * misconception in the same conversation get different invitations: re-running
 * a lesson never looks like the old invitation still being valid.
 */
export function teachingOfferId(
	sessionId: string,
	executionId: string,
	target: MisconceptionRepairTarget,
): string {
	const payload = JSON.stringify([
		"teaching-verification-offer-1",
		sessionId,
		executionId,
		target.misconception_id,
		target.concept_id,
		target.course_id,
		canonicalizeMisconceptionDescription(target.description),
		target.profile_version,
		target.confirmed_at,
		target.purpose ?? "repair",
	]);
	return `rto_${createHash("sha256").update(payload, "utf8").digest("hex").slice(0, 24)}`;
}

export function withTeachingOffer(
	sessionId: string,
	executionId: string,
	target: MisconceptionRepairTarget,
): TeachingVerificationClaim {
	return {
		...target,
		offer_id: teachingOfferId(sessionId, executionId, target),
		teaching_execution_id: executionId,
		teaching_session_id: sessionId,
	};
}

/**
 * E5.2-B3-P2-R1 — whether a target of this purpose is backed by a teaching
 * invitation.
 *
 * A repair target is only accepted from a completed teaching turn, so its
 * invitation must still be the current one. A review target is built directly
 * from a closed record — there is nothing left to teach — so it has none.
 * Targets written before P2 carry no `purpose` and keep the repair rule.
 *
 * This is the single source of the purpose branch: the generation gate, the
 * post-generation recheck and the commit all read it instead of repeating
 * `purpose === "review"` and drifting apart.
 */
export function requiresTeachingInvitation(purpose: MisconceptionRepairTarget["purpose"]): boolean {
	return (purpose ?? "repair") !== "review";
}

/**
 * The one rule for "this request may still publish under this offer".
 *
 * Used inside the record's write boundary and by the server's post-generation
 * recheck: the pending target must be the one the request echoes, and a target
 * that requires a teaching invitation must still be covered by it.
 */
export function isCurrentRepairOffer(input: {
	pending: MisconceptionRepairOffer | undefined;
	teaching: { offer_id: string } | undefined;
	/** The handle the request echoed; absent on a request that carries none. */
	expectedOfferId: string | undefined;
}): boolean {
	if (!input.expectedOfferId) return false;
	if (!input.pending || input.pending.offer_id !== input.expectedOfferId) return false;
	if (!requiresTeachingInvitation(input.pending.purpose)) return true;
	return input.teaching?.offer_id === input.expectedOfferId;
}

/**
 * E5.3-A P00 (F02) — whether a frozen offer still belongs to the record's cycle.
 *
 * A target written before R2 carries no `cycle`, so it cannot prove which
 * repair round it belongs to. Such an invitation stays usable only while the
 * record has never restarted its cycle (`started_by_seq` and `manual_edit` both
 * null). Once a human reset the status or a target negative restarted the
 * period, an unfrozen invitation is refused instead of trusted — otherwise a
 * manual `active` → `repairing` round trip would silently resurrect it.
 *
 * Deliberately conservative: an unprovable invitation costs one new lesson,
 * while honouring a stale one would credit the wrong cycle.
 */
export function frozenCycleMatchesCurrent(
	live: MisconceptionRepairCycleIdentity | undefined,
	frozen: MisconceptionRepairCycleIdentity | undefined,
): boolean {
	if (!frozen) {
		if (!live) return true;
		return live.started_by_seq === null && live.manual_edit === null;
	}
	if (!live) return false;
	return sameRepairCycle(live, frozen);
}

/** The frozen snapshot still describes the same record and the same meaning. */
export function sameRepairTarget(a: MisconceptionRepairTarget | undefined, b: MisconceptionRepairTarget | undefined): boolean {
	if (!a || !b) return false;
	return a.misconception_id === b.misconception_id
		&& a.concept_id === b.concept_id
		&& a.course_id === b.course_id
		&& canonicalizeMisconceptionDescription(a.description) === canonicalizeMisconceptionDescription(b.description)
		// A review offer must not be satisfied by a repair target of the same
		// record: the two ask different questions of the learner.
		&& (a.purpose ?? "repair") === (b.purpose ?? "repair")
		// P02/F02: `a` is the live target re-resolved from the profile, `b` the
		// frozen one the request echoes. A frozen cycle that no longer matches
		// (or none at all on a restarted record) is a different target.
		&& frozenCycleMatchesCurrent(a.cycle, b.cycle);
}

export interface RevalidateRepairTargetDeps {
	profile: LearnerProfile;
	events: readonly LearningEvent[];
	/** The target as confirmed (an offer handle is not needed to re-resolve it). */
	offer: MisconceptionRepairTarget;
	/** Course of the session performing the verification, from the binding. */
	course_id: string | null;
	now: Date;
}

/**
 * Re-check a previously confirmed offer against the live profile.
 *
 * Used twice: before the model is asked to write the question, and again after
 * generation, immediately before the question is committed. The second call
 * narrows the window; it is not a cross-store transaction (the L1 profile and
 * the per-session record have separate owners).
 */
export function revalidateRepairTarget(deps: RevalidateRepairTargetDeps): RepairTargetResolution {
	const courseId = typeof deps.course_id === "string" ? deps.course_id.trim() : "";
	if (!courseId || courseId !== deps.offer.course_id) return refusal("course_mismatch");
	const resolution = resolveRepairTarget({
		profile: deps.profile,
		events: deps.events,
		concept_id: deps.offer.concept_id,
		course_id: courseId,
		candidate_id: deps.offer.misconception_id,
		source: deps.offer.source,
		// The purpose travels with the offer: re-checking a review offer as a
		// repair (or the reverse) would silently change what the question asks.
		purpose: deps.offer.purpose ?? "repair",
		now: deps.now,
	});
	if (resolution.status === "refused") return resolution;
	if (!sameRepairTarget(resolution.target, deps.offer)) return refusal("target_changed");
	return resolution;
}

/**
 * The one-line learner-facing summary of what a verification checks.
 *
 * It is built from the frozen description, never from a model response, and it
 * deliberately carries no ids or trust vocabulary.
 */
export function repairTargetSummary(target: MisconceptionRepairTarget, maxChars = 240): string {
	const description = target.description.trim().replace(/\s+/gu, " ");
	return description.length > maxChars ? `${description.slice(0, maxChars)}…` : description;
}

/**
 * E5.2-B2-R1 / B3 readiness — the evidence-qualification prototype.
 *
 * `qualifyMisconceptionEvidence` decides what a single B2 diagnosis is allowed
 * to do to a misconception's state. It is a pure function of server-side facts;
 * it never reads a gold label, never trusts a model-claimed identity, and when
 * it cannot decide it fails closed with a reason.
 *
 * The checks are ordered so the reason a record is refused names the *first*
 * thing that failed, which is what the review table needs.
 *
 * Important limitation (G03): quote truth and quote-target relevance are
 * *structural* checks here. The substring test proves a quote came from the
 * answer; nothing offline can prove the quote semantically supports the
 * judgment. That remains a model-quality limit, not a qualification rule.
 */

import type { AttemptContext, QualifiedEvidence, QualificationClass } from "./types.js";

export const QUALIFICATION_CLASSES: readonly QualificationClass[] = [
  "eligible_independent_positive",
  "eligible_guided_positive",
  "eligible_negative",
  "partial",
  "insufficient",
  "conflicting",
  "invalid",
] as const;

/**
 * Whether two question versions of the same question are "the same item" for
 * repeat-detection. Only an identical `question_id` + `question_version` is a
 * repeat; a different version is treated as a different rendering, which this
 * prototype does not claim to be a transfer.
 */
function sameItem(a: { question_id: string; question_version: string }, b: { question_id: string; question_version: string }): boolean {
  return a.question_id === b.question_id && a.question_version === b.question_version;
}

/**
 * Whether the attempt's own question is the question its frozen plan was built
 * for, and whether the plan targets the misconception being updated. Both must
 * hold; a diagnosis against another target is not evidence for this one.
 */
function planBound(ctx: AttemptContext): boolean {
  return ctx.plan_question_id === ctx.question_id && ctx.plan_misconception_id === ctx.misconception_id;
}

function hintMissing(ctx: AttemptContext): boolean {
  return ctx.hint === null;
}

function independent(ctx: AttemptContext): boolean {
  return ctx.hint !== null && ctx.hint.hint_level === 0 && ctx.hint.answer_revealed === false;
}

function answerRevealed(ctx: AttemptContext): boolean {
  return ctx.hint !== null && (ctx.hint.answer_revealed === true || ctx.hint.hint_level === 3);
}

/**
 * Classify one diagnosis. The order is deliberate: identity and integrity first
 * (a broken record is `invalid` regardless of what it says), then semantic
 * conflict, then the positive/negative classes.
 */
export function qualifyMisconceptionEvidence(ctx: AttemptContext): QualifiedEvidence {
  const checks: Array<{ name: string; ok: boolean; detail: string }> = [];
  const fail = (name: string, detail: string): QualifiedEvidence => {
    checks.push({ name, ok: false, detail });
    const cls: QualificationClass = name.startsWith("identity") || name.startsWith("integrity") || name === "plan_binding" || name === "revoked"
      ? "invalid"
      : name === "material_conflict" || name === "unresolved_contradiction"
        ? "conflicting"
        : "insufficient";
    return { class: cls, reason: `${name}: ${detail}`, checks, advances: false, independent: false, guided: false };
  };
  const pass = (name: string, detail: string) => checks.push({ name, ok: true, detail });

  // --- identity (G01) ------------------------------------------------------
  if (!ctx.learner_id || !ctx.learner_id.trim()) return fail("identity_learner", "missing learner id");
  if (!ctx.course_id || !ctx.course_id.trim()) return fail("identity_course", "missing course id");
  if (!ctx.concept_id || !ctx.concept_id.trim()) return fail("identity_concept", "missing concept id");
  if (!ctx.misconception_id || !ctx.misconception_id.trim()) return fail("identity_misconception", "missing misconception id");
  if (!ctx.attempt_id || !ctx.attempt_id.trim()) return fail("identity_attempt", "missing attempt id");
  if (!ctx.answer_sha256 || !/^[0-9a-f]{64}$/u.test(ctx.answer_sha256)) return fail("identity_answer_hash", "answer hash is not a sha256");
  pass("identity", "learner/course/concept/misconception/attempt present, answer hashed");

  // --- integrity ----------------------------------------------------------
  if (ctx.revoked === true) return fail("revoked", "the evidence behind this diagnosis was withdrawn");
  pass("integrity", "not withdrawn");

  // --- plan binding -------------------------------------------------------
  if (!planBound(ctx)) {
    return fail("plan_binding", `plan is for ${String(ctx.plan_question_id)}/${String(ctx.plan_misconception_id)}, attempt is for ${ctx.question_id}/${ctx.misconception_id}`);
  }
  pass("plan_binding", "plan question and target match the attempt");

  // --- course ownership (E04) ---------------------------------------------
  // Evidence recorded in another course must never advance this record. A
  // record with no course cannot be matched either: fail closed.
  if (ctx.profile_course_id === null) return fail("identity_course_owner", "the stored misconception has no course; it cannot be matched");
  if (ctx.profile_course_id !== ctx.course_id) {
    return fail("identity_course_owner", `attempt is in ${ctx.course_id}, record belongs to ${ctx.profile_course_id}`);
  }
  pass("course_owner", "attempt course matches the stored record");

  // --- semantic conflict --------------------------------------------------
  if (ctx.material_conflict) return fail("material_conflict", "the evidence groups contradict each other materially");
  if (ctx.unresolved_contradiction) return fail("unresolved_contradiction", "an indicator carries an unresolved contradiction");
  pass("consistency", "no material conflict");

  // --- verdict ------------------------------------------------------------
  if (ctx.verdict === "insufficient_evidence") {
    checks.push({ name: "verdict", ok: true, detail: "insufficient_evidence" });
    return { class: "insufficient", reason: "verdict: insufficient_evidence", checks, advances: false, independent: false, guided: false };
  }
  if (ctx.verdict === "partial_understanding") {
    checks.push({ name: "verdict", ok: true, detail: "partial_understanding" });
    return { class: "partial", reason: "verdict: partial_understanding", checks, advances: false, independent: false, guided: false };
  }

  // --- negative evidence ---------------------------------------------------
  // A negative does not depend on hint state: a hint cannot fabricate a
  // misconception, and a guided failure is still a failure. It is checked
  // before the hint gate for exactly that reason.
  if (ctx.verdict === "misconception_present") {
    if (ctx.hint === null) {
      checks.push({ name: "hint", ok: true, detail: "snapshot missing, irrelevant for a negative" });
    } else {
      pass("hint", `hint_level ${ctx.hint.hint_level}`);
    }
    return { class: "eligible_negative", reason: "target misconception observed", checks, advances: true, independent: false, guided: false };
  }

  // --- hint qualification (G02) -------------------------------------------
  // A missing hint record is NOT "independent": the record cannot prove the
  // attempt was unguided, so a *positive* can only count as guided progress at
  // best — and with no snapshot at all, not even that.
  if (hintMissing(ctx)) {
    checks.push({ name: "hint", ok: false, detail: "no hint snapshot on the attempt" });
    return {
      class: "insufficient",
      reason: "hint: snapshot missing; independence cannot be established",
      checks,
      advances: false,
      independent: false,
      guided: false,
    };
  }

  if (answerRevealed(ctx)) {
    checks.push({ name: "hint", ok: false, detail: "answer revealed" });
    // A revealed answer is teaching progress at most; it can never be an
    // independent repair proof.
    return {
      class: "eligible_guided_positive",
      reason: "answer revealed: positive is guided only",
      checks,
      advances: true,
      independent: false,
      guided: true,
    };
  }

  if (!independent(ctx)) {
    pass("hint", `hint_level ${ctx.hint!.hint_level}`);
    return { class: "eligible_guided_positive", reason: "hints were used: positive is guided only", checks, advances: true, independent: false, guided: true };
  }

  // --- repeat detection (G02) ---------------------------------------------
  const repeat = ctx.prior_attempts.find((prior) => (
    sameItem(prior, ctx) && prior.answer_sha256 === ctx.answer_sha256
  ));
  if (repeat) {
    checks.push({ name: "repeat", ok: false, detail: `same answer already recorded in ${repeat.attempt_id}` });
    return {
      class: "eligible_independent_positive",
      reason: `duplicate of ${repeat.attempt_id}: not a new observation`,
      checks,
      advances: false,
      independent: false,
      guided: false,
    };
  }
  pass("repeat", "first submission of this answer");

  pass("hint", "no hints, answer not revealed");
  pass("verdict", "correct_understanding");
  return { class: "eligible_independent_positive", reason: "unguided correct understanding", checks, advances: true, independent: true, guided: false };
}

/**
 * Whether the item counts as a *different* item for the multi-item rule (P2).
 * Only a different question id, or a different version of the same id, counts.
 * This says nothing about transfer: a different question is not evidence of
 * transfer, only of a second observation.
 */
export function distinctItem(a: { question_id: string; question_version: string }, b: { question_id: string; question_version: string }): boolean {
  return !sameItem(a, b);
}

/**
 * Whether the project can currently prove two questions test the same
 * misconception *mechanism* (i.e. a real transfer). It cannot: the only fields
 * are ids and a version. Reported explicitly so P3 is not silently assumed.
 */
export function transferProvable(): { provable: false; reason: string } {
  return {
    provable: false,
    reason: "No server-side field states transfer distance or mechanism equivalence; different question ids and versions cannot prove a transfer.",
  };
}

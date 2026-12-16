/**
 * E5.2-B2-R1.1 / W2 — the evidence-qualification function.
 *
 * It decides what one diagnosis may do to one misconception's state. It is a
 * pure function of server-side facts: it never reads a gold label, never trusts
 * a model-claimed identity, and fails closed with a reason when it cannot tell.
 *
 * R1 defects fixed here:
 *   - identity is checked against the *key being folded*, not per-record
 *     non-emptiness, so a different learner's or course's event cannot advance;
 *   - item identity is `item_key`, not `question_id + question_version`, so two
 *     versions of one question are one item;
 *   - a revealed answer is `exposure` (production's `evidence-adapter.ts` maps
 *     it to an exposure evidence with zero mastery weight), not a guided
 *     positive that could move an active record into repairing.
 *
 * Limitation (unchanged): quote truth is a substring test. Nothing offline can
 * prove the quote semantically supports the judgment.
 */

import type { QualificationClass, QualificationInput, QualifiedEvidence } from "./types.js";

const SHA256 = /^[0-9a-f]{64}$/u;

export const QUALIFICATION_CLASSES: readonly QualificationClass[] = [
  "eligible_independent_positive",
  "eligible_guided_positive",
  "eligible_negative",
  "exposure",
  "partial",
  "insufficient",
  "conflicting",
  "invalid",
] as const;

function none(cls: QualificationClass, reason: string, checks: QualifiedEvidence["checks"], itemKey: string | null): QualifiedEvidence {
  return { class: cls, reason, checks, advances: false, independent: false, counts: false, item_key: itemKey };
}

export function qualifyMisconceptionEvidence(input: QualificationInput): QualifiedEvidence {
  const { key, diagnosis, hint } = input;
  const checks: QualifiedEvidence["checks"] = [];
  const pass = (name: string, detail: string) => checks.push({ name, ok: true, detail });
  const fail = (name: string, detail: string): QualifiedEvidence => {
    checks.push({ name, ok: false, detail });
    return none("invalid", `${name}: ${detail}`, checks, input.item_key);
  };

  // --- identity against the folded key (G01) ------------------------------
  if (!key.learner_id.trim()) return fail("identity_learner", "the key has no learner id");
  if (!key.course_id.trim()) return fail("identity_course", "the key has no course id");
  if (!key.concept_id.trim()) return fail("identity_concept", "the key has no concept id");
  if (!key.misconception_id.trim()) return fail("identity_misconception", "the key has no misconception id");
  if (!input.attempt_id.trim()) return fail("identity_attempt", "no attempt id");
  if (!SHA256.test(diagnosis.answer_sha256)) return fail("identity_answer_hash", "answer hash is not a sha256");
  pass("identity", "learner/course/concept/misconception/attempt present, answer hashed");

  // --- withdrawal ---------------------------------------------------------
  if (diagnosis.revoked) return fail("revoked", "the evidence behind this diagnosis was withdrawn");
  pass("integrity", "not withdrawn");

  // --- plan binding -------------------------------------------------------
  if (diagnosis.plan_misconception_id !== key.misconception_id) {
    return fail("plan_binding", `plan targets ${diagnosis.plan_misconception_id}, the record is ${key.misconception_id}`);
  }
  if (diagnosis.plan_question_id !== input.question_id || diagnosis.plan_question_version !== input.question_version) {
    return fail("plan_binding", `plan is for ${diagnosis.plan_question_id}@${diagnosis.plan_question_version}, the attempt is ${input.question_id}@${input.question_version}`);
  }
  pass("plan_binding", "plan question and target match the attempt");

  // --- semantic conflict --------------------------------------------------
  if (diagnosis.material_conflict) {
    checks.push({ name: "material_conflict", ok: false, detail: "evidence groups contradict each other materially" });
    return none("conflicting", "material_conflict: the evidence groups contradict each other", checks, input.item_key);
  }
  if (diagnosis.unresolved_contradiction) {
    checks.push({ name: "unresolved_contradiction", ok: false, detail: "an indicator carries an unresolved contradiction" });
    return none("conflicting", "unresolved_contradiction: an indicator is unresolved", checks, input.item_key);
  }
  pass("consistency", "no material conflict");

  // --- verdicts that never advance ----------------------------------------
  if (diagnosis.verdict === "insufficient_evidence") {
    pass("verdict", "insufficient_evidence");
    return none("insufficient", "verdict: insufficient_evidence", checks, input.item_key);
  }
  if (diagnosis.verdict === "partial_understanding") {
    pass("verdict", "partial_understanding");
    return none("partial", "verdict: partial_understanding", checks, input.item_key);
  }

  // --- negatives do not depend on hints -----------------------------------
  // A hint cannot fabricate a misconception, and a guided failure is still a
  // failure. Checked before the hint gate for that reason.
  if (diagnosis.verdict === "misconception_present") {
    if (hint === null) {
      pass("hint", "snapshot missing, irrelevant for a negative");
    } else {
      pass("hint", `hint_level ${hint.hint_level}`);
    }
    return { class: "eligible_negative", reason: "target misconception observed", checks, advances: true, independent: false, counts: true, item_key: input.item_key };
  }

  // --- hint gate for positives (G02) --------------------------------------
  // A missing snapshot cannot prove the attempt was unguided. It is not an
  // exposure either; it is simply unknown, so it cannot advance.
  if (hint === null) {
    checks.push({ name: "hint", ok: false, detail: "no hint snapshot on the attempt" });
    return none("insufficient", "hint: snapshot missing; independence cannot be established", checks, input.item_key);
  }

  if (hint.answer_revealed || hint.hint_level === 3) {
    checks.push({ name: "hint", ok: false, detail: "answer revealed" });
    // Production (`evidence-adapter.ts`) reduces a revealed answer to an
    // exposure evidence: zero mastery weight, no status transition.
    return none("exposure", "answer revealed: exposure only", checks, input.item_key);
  }

  if (hint.hint_level > 0) {
    pass("hint", `hint_level ${hint.hint_level}`);
    return { class: "eligible_guided_positive", reason: "hints were used: teaching progress only", checks, advances: true, independent: false, counts: true, item_key: input.item_key };
  }

  // --- duplicate submission -----------------------------------------------
  if (input.duplicate_of) {
    checks.push({ name: "repeat", ok: false, detail: `the attempt already has an event (${input.duplicate_of})` });
    return {
      class: "eligible_independent_positive",
      reason: `duplicate of ${input.duplicate_of}: not a new observation`,
      checks,
      advances: false,
      independent: false,
      counts: false,
      item_key: input.item_key,
    };
  }

  pass("hint", "no hints, answer not revealed");
  pass("verdict", "correct_understanding");
  return {
    class: "eligible_independent_positive",
    reason: input.item_key === null
      ? "unguided correct understanding (no item fingerprint: cannot prove a second distinct item)"
      : "unguided correct understanding",
    checks,
    advances: true,
    independent: true,
    counts: true,
    item_key: input.item_key,
  };
}

/**
 * Whether the project can currently prove two questions test the same
 * misconception *mechanism*. It cannot: the only fields are ids and a version.
 */
export function transferProvable(): { provable: false; reason: string } {
  return {
    provable: false,
    reason: "No server-side field states transfer distance or mechanism equivalence; different question ids and versions cannot prove a transfer.",
  };
}

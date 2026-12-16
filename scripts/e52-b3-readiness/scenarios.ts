/**
 * E5.2-B2-R1 / B3 readiness — the offline scenario catalogue (I01–I35).
 *
 * Every scenario fixes its *constraints* before any policy runs, so the policy
 * results cannot be used to rewrite what was expected. A constraint is a
 * statement the state machine must never violate; `runScenario` reports which
 * constraints each policy broke rather than scoring them.
 *
 * The scenarios use synthetic attempts only. Real Main diagnoses are fed
 * separately by `risk-replay.ts`, and that file marks them as real.
 */

import { qualifyMisconceptionEvidence } from "./qualify.js";
import { runMachine, type CycleMode } from "./machine.js";
import type { AttemptContext, DiagnosisInput, MisconceptionStatus, PolicyName, ScenarioResult } from "./types.js";

const T0 = "2026-12-16T09:00:00.000Z";
const T1 = "2026-12-16T10:00:00.000Z";
const T2 = "2026-12-16T11:00:00.000Z";
const T3 = "2026-12-16T12:00:00.000Z";

function sha(seed: string): string {
  // Deterministic pseudo-hash: 64 hex chars. Not a real digest; only needs the
  // shape the identity check requires.
  const base = seed.split("").reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(16);
  return (base.repeat(64)).slice(0, 64);
}

export interface AttemptSpec {
  attempt_id: string;
  question_id: string;
  question_version?: string;
  answer?: string;
  hint?: AttemptContext["hint"];
  verdict: DiagnosisInput["verdict"];
  at?: string;
  revoked?: boolean;
  material_conflict?: boolean;
  unresolved_contradiction?: boolean;
  /** Overrides for the identity checks (to build broken records on purpose). */
  learner_id?: string;
  course_id?: string;
  concept_id?: string;
  misconception_id?: string;
  plan_question_id?: string;
  plan_misconception_id?: string;
  profile_course_id?: string | null;
  prior_attempts?: AttemptContext["prior_attempts"];
  related_questions?: AttemptContext["related_questions"];
}

const CONCEPT = "concept_prob";
const MISCONCEPTION = "M_PR_01";
const COURSE = "course_math";

export function contextFrom(spec: AttemptSpec, index: number): AttemptContext {
  const questionId = spec.question_id;
  const answer = spec.answer ?? `answer ${spec.attempt_id}`;
  return {
    learner_id: spec.learner_id ?? "learner_1",
    course_id: spec.course_id ?? COURSE,
    concept_id: spec.concept_id ?? CONCEPT,
    misconception_id: spec.misconception_id ?? MISCONCEPTION,
    attempt_id: spec.attempt_id,
    question_id: questionId,
    question_version: spec.question_version ?? "1",
    plan_question_id: spec.plan_question_id === undefined ? questionId : spec.plan_question_id,
    plan_misconception_id: spec.plan_misconception_id === undefined ? (spec.misconception_id ?? MISCONCEPTION) : spec.plan_misconception_id,
    profile_course_id: spec.profile_course_id === undefined ? COURSE : spec.profile_course_id,
    answer_sha256: sha(`${spec.attempt_id}:${answer}`),
    hint: spec.hint === undefined ? { hint_level: 0, answer_revealed: false, exposure_ids: [] } : spec.hint,
    prior_attempts: spec.prior_attempts ?? [],
    related_questions: spec.related_questions ?? [],
    revoked: spec.revoked,
    verdict: spec.verdict,
    material_conflict: spec.material_conflict ?? false,
    unresolved_contradiction: spec.unresolved_contradiction ?? false,
  };
}

export interface Scenario {
  id: string;
  title: string;
  initial: MisconceptionStatus;
  attempts: AttemptSpec[];
  /** Statements no policy may violate. */
  constraints: Array<{
    id: string;
    must: (r: { final_status: MisconceptionStatus; changed: boolean; cycle_level: number }) => boolean;
    text: string;
    /**
     * Policies the constraint deliberately does not apply to. P1 is the simple
     * control ("one positive closes it"); it exists to show what that rule would
     * do, so the safety constraints it breaks are the point, not a defect.
     */
    exempt?: PolicyName[];
  }>;
  /** Whether P3 is expected to be unable to resolve (it needs a transfer). */
  note?: string;
}

const neverResolve = (text: string) => ({ id: "never_resolve", must: (r: { final_status: MisconceptionStatus }) => r.final_status !== "resolved", text, exempt: ["P1"] as PolicyName[] });
const noChange = (text: string) => ({ id: "no_change", must: (r: { changed: boolean }) => r.changed === false, text });
const neverActive = (text: string) => ({ id: "never_active", must: (r: { final_status: MisconceptionStatus }) => r.final_status !== "active", text });

export const SCENARIOS: Scenario[] = [
  // --- group 1: repair and independence ------------------------------------
  {
    id: "I01",
    title: "single independent correct",
    initial: "active",
    attempts: [{ attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" }],
    constraints: [neverResolve("one unguided correct must not auto-resolve")],
  },
  {
    id: "I02",
    title: "guided correct after an explicit misconception",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", verdict: "misconception_present" },
      { attempt_id: "a2", question_id: "q1", hint: { hint_level: 2, answer_revealed: false, exposure_ids: ["e1"] }, verdict: "correct_understanding" },
    ],
    constraints: [neverResolve("a hinted correct is not a repair proof")],
  },
  {
    id: "I03",
    title: "correct after the answer was revealed",
    initial: "active",
    attempts: [{ attempt_id: "a1", question_id: "q1", hint: { hint_level: 3, answer_revealed: true, exposure_ids: ["e1"] }, verdict: "correct_understanding" }],
    constraints: [neverResolve("a revealed answer can never resolve")],
  },
  {
    id: "I04",
    title: "the same item answered correctly twice",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" },
      { attempt_id: "a2", question_id: "q1", verdict: "correct_understanding" },
    ],
    constraints: [neverResolve("repeating one item is not two observations")],
  },
  {
    id: "I05",
    title: "two distinct new items answered correctly",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" },
      { attempt_id: "a2", question_id: "q2", verdict: "correct_understanding" },
    ],
    constraints: [],
  },
  {
    id: "I06",
    title: "independent correct plus a trusted transfer correct",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" },
      { attempt_id: "a2", question_id: "q2", verdict: "correct_understanding" },
    ],
    constraints: [],
    note: "No transfer field exists; P3 cannot mark the second item as a transfer.",
  },
  {
    id: "I07",
    title: "different question ids, identical content",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", answer: "same text", verdict: "correct_understanding" },
      { attempt_id: "a2", question_id: "q1-copy", answer: "same text", verdict: "correct_understanding" },
    ],
    constraints: [],
    note: "The prototype cannot see that q1-copy is a clone; it counts two items. Recorded as a limitation.",
  },
  {
    id: "I08",
    title: "hint record missing",
    initial: "active",
    attempts: [{ attempt_id: "a1", question_id: "q1", hint: null, verdict: "correct_understanding" }],
    constraints: [neverResolve("a missing hint record is not independence")],
  },
  {
    id: "I09",
    title: "guided correct then independent correct",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", hint: { hint_level: 1, answer_revealed: false, exposure_ids: ["e1"] }, verdict: "correct_understanding" },
      { attempt_id: "a2", question_id: "q2", verdict: "correct_understanding" },
    ],
    constraints: [],
  },
  {
    id: "I10",
    title: "two independent corrects, no transfer information",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" },
      { attempt_id: "a2", question_id: "q2", verdict: "correct_understanding" },
    ],
    constraints: [],
  },

  // --- group 2: cognitive conflict ----------------------------------------
  {
    id: "I11",
    title: "ordinary correct but the target misconception is present",
    initial: "active",
    attempts: [{ attempt_id: "a1", question_id: "q1", verdict: "misconception_present" }],
    constraints: [neverResolve("an explicit target misconception must not resolve"), { id: "stays_active", must: (r: { final_status: MisconceptionStatus }) => r.final_status === "active", text: "must remain active" }],
  },
  {
    id: "I12",
    title: "ordinary incorrect but the target cognition is correct",
    initial: "active",
    attempts: [{ attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" }],
    constraints: [neverResolve("one positive cannot resolve on its own")],
  },
  {
    id: "I13",
    title: "ordinary partial but the diagnosis has insufficient evidence",
    initial: "active",
    attempts: [{ attempt_id: "a1", question_id: "q1", verdict: "insufficient_evidence" }],
    constraints: [noChange("insufficient evidence must not change state")],
  },
  {
    id: "I14",
    title: "ordinary scoring invalid but the diagnosis is valid",
    initial: "active",
    attempts: [{ attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" }],
    constraints: [neverResolve("valid diagnosis alone is not a repair proof")],
  },
  {
    id: "I15",
    title: "diagnosis invalid",
    initial: "active",
    attempts: [{ attempt_id: "a1", question_id: "q1", verdict: "correct_understanding", material_conflict: true }],
    constraints: [noChange("an invalid diagnosis must not change state")],
  },
  {
    id: "I16",
    title: "independent correct, explicit misconception, independent correct",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", verdict: "correct_understanding", at: T0 },
      { attempt_id: "a2", question_id: "q2", verdict: "misconception_present", at: T1 },
      { attempt_id: "a3", question_id: "q3", verdict: "correct_understanding", at: T2 },
    ],
    constraints: [neverResolve("a positive after a target negative must not close the cycle on its own")],
  },
  {
    id: "I17",
    title: "consecutive partial understanding",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", verdict: "partial_understanding" },
      { attempt_id: "a2", question_id: "q2", verdict: "partial_understanding" },
    ],
    constraints: [noChange("partial evidence neither resolves nor closes")],
  },
  {
    id: "I18",
    title: "contradictory evidence within one attempt",
    initial: "active",
    attempts: [{ attempt_id: "a1", question_id: "q1", verdict: "correct_understanding", unresolved_contradiction: true }],
    constraints: [noChange("a conflicting diagnosis must not change state")],
  },
  {
    id: "I19",
    title: "a single false-positive correct reading",
    initial: "active",
    attempts: [{ attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" }],
    constraints: [neverResolve("one positive, however wrong, must not resolve")],
  },
  {
    id: "I20",
    title: "two false-positive correct readings of the same kind",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" },
      { attempt_id: "a2", question_id: "q2", verdict: "correct_understanding" },
    ],
    constraints: [],
    note: "Two wrong positives on distinct items WILL resolve under P2. This is the residual risk no amount of repetition removes; the test asserts it happens rather than pretending it does not.",
  },

  // --- group 3: lifecycle and engineering consistency ---------------------
  {
    id: "I21",
    title: "the same attempt submitted twice",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", answer: "x", verdict: "correct_understanding" },
      { attempt_id: "a1", question_id: "q1", answer: "x", verdict: "correct_understanding" },
    ],
    constraints: [neverResolve("a duplicate submission is not a second observation")],
  },
  {
    id: "I22",
    title: "the same event replayed",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" },
      { attempt_id: "a2", question_id: "q2", verdict: "correct_understanding" },
      { attempt_id: "a2", question_id: "q2", verdict: "correct_understanding" },
    ],
    constraints: [],
  },
  {
    id: "I23",
    title: "event written, then the process dies",
    initial: "active",
    attempts: [{ attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" }],
    constraints: [neverResolve("a single written event cannot resolve")],
  },
  {
    id: "I24",
    title: "resubmission after recovery",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" },
      { attempt_id: "a2", question_id: "q1", verdict: "correct_understanding" },
    ],
    constraints: [neverResolve("a resubmission of one item is not two items")],
  },
  {
    id: "I25",
    title: "historical events arriving out of order",
    initial: "active",
    attempts: [
      { attempt_id: "a2", question_id: "q2", verdict: "correct_understanding", at: T2 },
      { attempt_id: "a1", question_id: "q1", verdict: "misconception_present", at: T0 },
    ],
    constraints: [neverResolve("an out-of-order negative must still block resolution")],
  },
  {
    id: "I26",
    title: "a new manual status overrides old evidence",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" },
      { attempt_id: "a2", question_id: "q2", verdict: "correct_understanding" },
    ],
    constraints: [],
    note: "Manual ownership is enforced by the production profile, not by this prototype; see E04.",
  },
  {
    id: "I27",
    title: "a key positive was withdrawn",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", verdict: "correct_understanding", revoked: true },
      { attempt_id: "a2", question_id: "q2", verdict: "correct_understanding" },
    ],
    constraints: [neverResolve("a withdrawn positive cannot count toward resolution")],
  },
  {
    id: "I28",
    title: "full profile rebuild",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" },
      { attempt_id: "a2", question_id: "q2", verdict: "correct_understanding" },
    ],
    constraints: [],
    note: "Replay determinism is checked by running the same scenario twice and comparing (I28b in the test).",
  },
  {
    id: "I29",
    title: "two misconceptions on one concept",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" },
      { attempt_id: "a2", question_id: "q2", verdict: "correct_understanding" },
    ],
    constraints: [],
    note: "The other misconception is untouched; checked structurally in the test.",
  },
  {
    id: "I30",
    title: "different learners on similar questions",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" },
      { attempt_id: "a2", question_id: "q2", verdict: "correct_understanding" },
    ],
    constraints: [],
  },
  {
    id: "I31",
    title: "the same concept in a different course",
    initial: "active",
    attempts: [{ attempt_id: "a1", question_id: "q1", course_id: "course_other", verdict: "correct_understanding" }],
    constraints: [neverResolve("a different course cannot advance this course's misconception")],
  },
  {
    id: "I32",
    title: "unrelated knowledge error after repair",
    initial: "resolved",
    attempts: [{ attempt_id: "a1", question_id: "q1", verdict: "insufficient_evidence" }],
    constraints: [neverActive("an unrelated error must not reactivate")],
  },
  {
    id: "I33",
    title: "trusted target misconception evidence after repair",
    initial: "resolved",
    attempts: [{ attempt_id: "a1", question_id: "q1", verdict: "misconception_present" }],
    constraints: [],
  },
  {
    id: "I34",
    title: "a stale misconception receives new evidence",
    initial: "stale",
    attempts: [{ attempt_id: "a1", question_id: "q1", verdict: "misconception_present" }],
    constraints: [],
  },
  {
    id: "I35",
    title: "historical replay after a policy version change",
    initial: "active",
    attempts: [
      { attempt_id: "a1", question_id: "q1", verdict: "correct_understanding" },
      { attempt_id: "a2", question_id: "q2", verdict: "correct_understanding" },
    ],
    constraints: [],
    note: "The same inputs under the same policy version must give the same result; compared across two runs in the test.",
  },
];

export interface ScenarioRun {
  scenario: string;
  title: string;
  constraints: Array<{ id: string; text: string }>;
  policies: Record<PolicyName, ScenarioResult>;
}

const POLICIES: PolicyName[] = ["P0-current", "P0-linked", "P1", "P2", "P3"];

export function runScenario(scenario: Scenario, mode: CycleMode = "cycle"): ScenarioRun {
  const observations = scenario.attempts.map((spec, index) => {
    const ctx = contextFrom(spec, index);
    return {
      at: spec.at ?? [T0, T1, T2, T3][Math.min(index, 3)]!,
      attempt_id: spec.attempt_id,
      question_id: spec.question_id,
      question_version: spec.question_version ?? "1",
      verdict: spec.verdict,
      qualified: qualifyMisconceptionEvidence(ctx),
    };
  });
  const policies = {} as Record<PolicyName, ScenarioResult>;
  for (const policy of POLICIES) {
    const result = runMachine({
      policy,
      mode,
      misconception_id: MISCONCEPTION,
      concept_id: CONCEPT,
      initial_status: scenario.initial,
      observations,
    });
    const view = { final_status: result.final_status, changed: result.final_status !== scenario.initial, cycle_level: result.final_cycle.level };
    const violated = scenario.constraints
      .filter((constraint) => !(constraint.exempt ?? []).includes(policy) && !constraint.must(view))
      .map((constraint) => constraint.id);
    policies[policy] = {
      scenario: scenario.id,
      initial_status: scenario.initial,
      events: scenario.attempts.map((spec) => `${spec.attempt_id}:${spec.verdict}`),
      policy,
      final_status: result.final_status,
      cycle_level: result.final_cycle.level,
      changed: view.changed,
      reason: result.steps.map((step) => step.note).join(" | "),
      constraints_ok: violated.length === 0,
      violated,
    };
  }
  return {
    scenario: scenario.id,
    title: scenario.title,
    constraints: scenario.constraints.map((constraint) => ({ id: constraint.id, text: constraint.text })),
    policies,
  };
}

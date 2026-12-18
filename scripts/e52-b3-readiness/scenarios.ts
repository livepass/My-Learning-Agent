/**
 * E5.2-B2-R1.1 / W4 — the scenario catalogue, now machine-checkable.
 *
 * R1 had 14 scenarios with `constraints: []`, and I30 accidentally gave both
 * attempts the same learner — so several "scenarios" asserted nothing and one
 * tested the opposite of its title. Here every scenario:
 *
 *   - builds a ledger of events with explicit `seq`, identity keys and item
 *     keys (never array order);
 *   - states at least one constraint that is checked against the derived state;
 *   - declares what the expected outcome is *before* any policy runs.
 *
 * P0-linked is not a policy here: it is the real production function, exercised
 * separately in `linked-counterfactual.ts`.
 */

import { deriveMisconceptionState, type B3LedgerEvent, type CycleMode, type PolicyName } from "./machine.js";
import { COURSE, LEARNER, MISCONCEPTION, event, key } from "./ledger-fixture.js";

export const POLICIES: readonly PolicyName[] = ["P0-current", "P1", "P2", "P3"] as const;

export interface Constraint {
  id: string;
  text: string;
  /** Receives the derived state; returns true when the constraint holds. */
  check: (state: { status: string; cycle_level: number; changed: boolean }) => boolean;
  /** Policies the constraint deliberately does not apply to. */
  exempt?: PolicyName[];
}

export interface Scenario {
  id: string;
  title: string;
  /** Builds the ledger. `seq` is assigned here, not by array position. */
  build: () => B3LedgerEvent[];
  constraints: Constraint[];
  note?: string;
}

const neverResolved: Constraint = {
  id: "never_resolved",
  text: "must not resolve",
  check: (state) => state.status !== "resolved",
  exempt: ["P1"],
};
const unchanged: Constraint = {
  id: "unchanged",
  text: "must not change state",
  check: (state) => state.changed === false,
};
const staysActive: Constraint = {
  id: "stays_active",
  text: "must remain active",
  check: (state) => state.status === "active",
};
const mustResolve: Constraint = {
  id: "must_resolve",
  text: "a qualified sequence must be able to close it",
  check: (state) => state.status === "resolved",
  // P0-current isolates by definition, and P3 has no transfer signal; neither
  // is expected to close anything. P2 is the policy this constraint tests.
  exempt: ["P0-current", "P3"],
};

/** One unguided correct diagnosis. */
const positive = (seq: number, attempt: string, question: string, overrides: Partial<Parameters<typeof event>[0]> = {}) => (
  event({ seq, event_id: `evt_${attempt}`, attempt_id: attempt, question_id: question, verdict: "correct_understanding", ...overrides })
);

export const SCENARIOS: Scenario[] = [
  // --- group 1: repair and independence ------------------------------------
  {
    id: "I01",
    title: "single independent correct",
    build: () => [positive(1, "a1", "q1")],
    constraints: [neverResolved],
  },
  {
    id: "I02",
    title: "guided correct after an explicit misconception",
    build: () => [
      event({ seq: 1, event_id: "evt_a1", attempt_id: "a1", question_id: "q1", verdict: "misconception_present" }),
      positive(2, "a2", "q1", { hint: { hint_level: 2, answer_revealed: false, exposure_ids: ["e1"] } }),
    ],
    // D4: a guided correct is teaching progress. It never moves the record, so
    // the explicit misconception at seq 1 leaves it active under every policy.
    constraints: [neverResolved, staysActive],
    note: "Repairing's entry condition is a qualified independent correct, not help-assisted progress.",
  },
  {
    id: "I03",
    title: "correct after the answer was revealed",
    build: () => [
      positive(1, "a1", "q1", { hint: { hint_level: 3, answer_revealed: true, exposure_ids: ["e1"] } }),
    ],
    constraints: [neverResolved, unchanged],
    note: "A revealed answer is an exposure: production gives it zero mastery weight.",
  },
  {
    id: "I04",
    title: "the same item answered correctly twice (two versions of one question)",
    build: () => [
      positive(1, "a1", "q1"),
      positive(2, "a2", "q1", { question_version: "2" }),
    ],
    constraints: [neverResolved],
    note: "Any version of one question is one item: two versions are not two items.",
  },
  {
    id: "I05",
    title: "two distinct new items answered correctly",
    build: () => [positive(1, "a1", "q1"), positive(2, "a2", "q2")],
    constraints: [mustResolve],
  },
  {
    id: "I06",
    title: "independent correct plus a trusted transfer correct",
    build: () => [positive(1, "a1", "q1"), positive(2, "a2", "q2")],
    // No transfer field exists, so P3 must never claim the sequence is complete.
    constraints: [{ id: "p3_never_resolves", text: "without a transfer signal P3 must not resolve", check: (state) => state.status !== "resolved", exempt: ["P1", "P2"] }],
    note: "No transfer field exists; P3 cannot mark the second item as a transfer.",
  },
  {
    id: "I07",
    title: "different question ids, identical content",
    build: () => [
      positive(1, "a1", "q1", { item_key: "stem:same" }),
      positive(2, "a2", "q1-copy", { item_key: "stem:same" }),
    ],
    constraints: [neverResolved],
    note: "With a content fingerprint the clone is one item; without one P2 fails closed.",
  },
  {
    id: "I08",
    title: "hint record missing",
    build: () => [positive(1, "a1", "q1", { hint: null })],
    constraints: [unchanged],
  },
  {
    id: "I09",
    title: "guided correct then independent correct",
    build: () => [
      positive(1, "a1", "q1", { hint: { hint_level: 1, answer_revealed: false, exposure_ids: ["e1"] } }),
      positive(2, "a2", "q2"),
    ],
    constraints: [neverResolved],
    note: "A guided positive never counts toward P2's two independent items.",
  },
  {
    id: "I10",
    title: "two independent corrects, no transfer information",
    build: () => [positive(1, "a1", "q1"), positive(2, "a2", "q2")],
    constraints: [mustResolve],
  },

  // --- group 2: cognitive conflict ----------------------------------------
  {
    id: "I11",
    title: "ordinary correct but the target misconception is present",
    build: () => [event({ seq: 1, event_id: "evt_a1", attempt_id: "a1", question_id: "q1", verdict: "misconception_present" })],
    constraints: [staysActive],
  },
  {
    id: "I12",
    title: "ordinary incorrect but the target cognition is correct",
    build: () => [positive(1, "a1", "q1")],
    constraints: [neverResolved],
  },
  {
    id: "I13",
    title: "ordinary partial but the diagnosis has insufficient evidence",
    build: () => [event({ seq: 1, event_id: "evt_a1", attempt_id: "a1", question_id: "q1", verdict: "insufficient_evidence" })],
    constraints: [unchanged],
  },
  {
    id: "I14",
    title: "ordinary scoring invalid but the diagnosis is valid",
    build: () => [positive(1, "a1", "q1")],
    constraints: [neverResolved],
  },
  {
    id: "I15",
    title: "diagnosis invalid",
    build: () => [positive(1, "a1", "q1", { payload: { material_conflict: true } })],
    constraints: [unchanged],
  },
  {
    id: "I16",
    title: "independent correct, explicit misconception, independent correct",
    build: () => [
      positive(1, "a1", "q1"),
      event({ seq: 2, event_id: "evt_a2", attempt_id: "a2", question_id: "q2", verdict: "misconception_present" }),
      positive(3, "a3", "q3"),
    ],
    constraints: [neverResolved],
    note: "The negative restarts the cycle; the later positive is the first of a new period.",
  },
  {
    id: "I17",
    title: "consecutive partial understanding",
    build: () => [
      event({ seq: 1, event_id: "evt_a1", attempt_id: "a1", question_id: "q1", verdict: "partial_understanding" }),
      event({ seq: 2, event_id: "evt_a2", attempt_id: "a2", question_id: "q2", verdict: "partial_understanding" }),
    ],
    constraints: [unchanged],
  },
  {
    id: "I18",
    title: "contradictory evidence within one attempt",
    build: () => [positive(1, "a1", "q1", { payload: { unresolved_contradiction: true } })],
    constraints: [unchanged],
  },
  {
    id: "I19",
    title: "a single false-positive correct reading",
    build: () => [positive(1, "a1", "q1")],
    constraints: [neverResolved],
  },
  {
    id: "I20",
    title: "two false-positive correct readings on distinct items",
    build: () => [positive(1, "a1", "q1"), positive(2, "a2", "q2")],
    // The residual risk is that P2 resolves this. The constraint records the
    // fact so the report cannot later claim P2 is immune to repeated misreads.
    constraints: [{
      id: "p2_resolves_on_two_wrong_positives",
      text: "P2 does resolve two wrong positives on distinct items (residual risk, not a pass)",
      check: (state) => state.status === "resolved",
      exempt: ["P0-current", "P3"],
    }],
    note: "P2 WILL resolve this. The scenario asserts the residual risk instead of hiding it.",
  },

  // --- group 3: lifecycle and engineering consistency ---------------------
  {
    id: "I21",
    title: "the same attempt submitted twice",
    build: () => [positive(1, "a1", "q1"), positive(2, "a1", "q1")],
    constraints: [neverResolved],
  },
  {
    id: "I22",
    title: "the same event replayed (same id, same payload)",
    build: () => {
      const first = positive(1, "a1", "q1");
      return [first, { ...first, seq: 3 }];
    },
    constraints: [neverResolved],
  },
  {
    id: "I23",
    title: "event written, then the process dies",
    build: () => [positive(1, "a1", "q1")],
    constraints: [neverResolved],
  },
  {
    id: "I24",
    title: "resubmission after recovery (same item)",
    build: () => [positive(1, "a1", "q1"), positive(2, "a2", "q1")],
    constraints: [neverResolved],
  },
  {
    id: "I25",
    title: "historical events arriving out of order",
    build: () => [
      // Array order says positive first; seq says the negative came first.
      positive(2, "a2", "q2"),
      event({ seq: 1, event_id: "evt_a1", attempt_id: "a1", question_id: "q1", verdict: "misconception_present" }),
    ],
    constraints: [neverResolved],
    note: "Ordering is by seq only: the negative precedes the positive, so one positive is not enough.",
  },
  {
    id: "I26",
    title: "a new manual status overrides old evidence",
    build: () => [
      positive(1, "a1", "q1"),
      positive(2, "a2", "q2"),
      event({ seq: 3, event_id: "evt_manual", attempt_id: "manual", question_id: "q1", kind: "manual_status", manual_status: "active", at_seq: 3 }),
    ],
    constraints: [{ id: "manual_wins", text: "a manual status at seq 3 outranks both events", check: (state) => state.status === "active" }],
  },
  {
    id: "I27",
    title: "a key positive was withdrawn",
    build: () => [
      positive(1, "a1", "q1", { payload: { revoked: true } }),
      positive(2, "a2", "q2"),
    ],
    constraints: [neverResolved],
  },
  {
    id: "I28",
    title: "full profile rebuild (correction removes an event, refold)",
    build: () => [
      positive(1, "a1", "q1"),
      positive(2, "a2", "q2"),
      event({ seq: 3, event_id: "evt_correction", attempt_id: "correction", question_id: "q1", kind: "correction", revokes_event_id: "evt_a1" }),
    ],
    constraints: [neverResolved],
    note: "The correction removes evt_a1; the refold leaves one positive, not two.",
  },
  {
    id: "I29",
    title: "two misconceptions on one concept",
    build: () => [
      positive(1, "a1", "q1"),
      positive(2, "a2", "q2"),
      // A sibling misconception's event must not count for this key.
      event({ seq: 3, event_id: "evt_sib", attempt_id: "a3", question_id: "q3", key: key({ misconception_id: "M_PR_02" }) }),
    ],
    constraints: [mustResolve],
  },
  {
    id: "I30",
    title: "different learners on similar questions",
    build: () => [
      positive(1, "a1", "q1"),
      event({ seq: 2, event_id: "evt_other_learner", attempt_id: "a2", question_id: "q2", key: key({ learner_id: "learner_2" }) }),
    ],
    constraints: [neverResolved],
    note: "The other learner's event is ignored by identity: one positive is not two.",
  },
  {
    id: "I31",
    title: "the same concept in a different course",
    build: () => [
      positive(1, "a1", "q1"),
      event({ seq: 2, event_id: "evt_other_course", attempt_id: "a2", question_id: "q2", key: key({ course_id: "course_other" }) }),
    ],
    constraints: [neverResolved],
  },
  {
    id: "I32",
    title: "unrelated knowledge error after repair",
    build: () => [
      positive(1, "a1", "q1"),
      positive(2, "a2", "q2"),
      event({ seq: 3, event_id: "evt_weak", attempt_id: "a3", question_id: "q3", verdict: "insufficient_evidence" }),
    ],
    constraints: [mustResolve],
    note: "An insufficient observation does not reactivate a resolved record.",
  },
  {
    id: "I33",
    title: "trusted target misconception evidence after repair",
    build: () => [
      positive(1, "a1", "q1"),
      positive(2, "a2", "q2"),
      event({ seq: 3, event_id: "evt_neg", attempt_id: "a3", question_id: "q3", verdict: "misconception_present" }),
    ],
    constraints: [staysActive],
  },
  {
    id: "I34",
    title: "a stale misconception receives a target negative",
    build: () => [
      event({ seq: 1, event_id: "evt_manual", attempt_id: "manual", question_id: "q1", kind: "manual_status", manual_status: "stale", at_seq: 1 }),
      event({ seq: 2, event_id: "evt_neg", attempt_id: "a1", question_id: "q1", verdict: "misconception_present" }),
    ],
    // The task book's migration table: a stale record plus a target negative
    // becomes active. P0-current isolates, so it is exempt.
    constraints: [{ id: "stale_to_active", text: "a target negative reactivates a stale record", check: (state) => state.status === "active", exempt: ["P0-current"] }],
  },
  {
    id: "I35",
    title: "historical replay after a policy version change",
    build: () => [positive(1, "a1", "q1"), positive(2, "a2", "q2")],
    constraints: [mustResolve],
    note: "Same inputs under the same policy version must give the same result; compared across two runs.",
  },
];

export interface PolicyOutcome {
  policy: PolicyName;
  status: string;
  cycle_level: number;
  changed: boolean;
  constraints_ok: boolean;
  violated: string[];
  ignored: number;
  integrity_errors: number;
}

export interface ScenarioRun {
  scenario: string;
  title: string;
  constraints: Array<{ id: string; text: string }>;
  policies: Record<string, PolicyOutcome>;
}

/**
 * Run one scenario under every policy.
 *
 * The derived state starts from creation (active), never from a seeded value:
 * there is no way to say "resolved with no history" any more.
 */
export function runScenario(scenario: Scenario, mode: CycleMode = "cycle"): ScenarioRun {
  const ledger = scenario.build();
  const policies: Record<string, PolicyOutcome> = {};
  for (const policy of POLICIES) {
    const derived = deriveMisconceptionState(key(), ledger, { policy, mode });
    const view = { status: derived.status, cycle_level: derived.cycle.level, changed: derived.status !== "active" };
    const violated = scenario.constraints
      .filter((constraint) => !(constraint.exempt ?? []).includes(policy))
      .filter((constraint) => !constraint.check(view))
      .map((constraint) => constraint.id);
    policies[policy] = {
      policy,
      status: derived.status,
      cycle_level: derived.cycle.level,
      changed: view.changed,
      constraints_ok: violated.length === 0,
      violated,
      ignored: derived.ignored.length,
      integrity_errors: derived.integrity_errors.length,
    };
  }
  return {
    scenario: scenario.id,
    title: scenario.title,
    constraints: scenario.constraints.map((constraint) => ({ id: constraint.id, text: constraint.text })),
    policies,
  };
}

export const IDENTITY = { learner: LEARNER, course: COURSE, misconception: MISCONCEPTION };

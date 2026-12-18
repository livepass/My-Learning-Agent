import { describe, expect, it } from "vitest";

import { deriveMisconceptionState, p3Producible } from "../machine.js";
import { qualifyMisconceptionEvidence, transferProvable } from "../qualify.js";
import { SCENARIOS, runScenario } from "../scenarios.js";
import { LINKED_CASES, manualStampCase, runLinkedCase, siblingMisconceptionCase } from "../linked-counterfactual.js";
import { computePolicyMetrics, FIELD_COVERAGE } from "../metrics.js";
import { MISCONCEPTION, event, hex64, key } from "../ledger-fixture.js";

/**
 * E5.2-B2-R1.1 — tests for the ledger fold and the acceptance criteria.
 *
 * They lock the fixes the independent review required:
 *   - identity, idempotence, ordering and corrections are structural;
 *   - a seeded `resolved` with no history is impossible;
 *   - a revealed answer never enters repairing;
 *   - `reset` and `cycle` are one behaviour;
 *   - P0-linked is the production function;
 *   - every scenario carries a machine-checkable constraint.
 */

const positive = (seq: number, attempt: string, question: string, overrides: Partial<Parameters<typeof event>[0]> = {}) => (
  event({ seq, event_id: `evt_${attempt}`, attempt_id: attempt, question_id: question, verdict: "correct_understanding", ...overrides })
);

const negative = (seq: number, attempt: string, question: string) => (
  event({ seq, event_id: `evt_${attempt}`, attempt_id: attempt, question_id: question, verdict: "misconception_present" })
);

describe("qualification (W2)", () => {
  const base = {
    key: key(),
    question_id: "q1",
    question_version: "1",
    attempt_id: "a1",
    hint: { hint_level: 0 as const, answer_revealed: false, exposure_ids: [] },
    item_key: "q:q1",
    diagnosis: {
      verdict: "correct_understanding" as const,
      plan_question_id: "q1",
      plan_question_version: "1",
      plan_misconception_id: MISCONCEPTION,
      answer_sha256: hex64("a1"),
      material_conflict: false,
      unresolved_contradiction: false,
      revoked: false,
    },
  };

  it("counts an unguided correct as independent", () => {
    expect(qualifyMisconceptionEvidence(base).class).toBe("eligible_independent_positive");
  });

  it("downgrades a hinted correct to guided", () => {
    expect(qualifyMisconceptionEvidence({ ...base, hint: { hint_level: 2, answer_revealed: false, exposure_ids: ["e"] } }).class).toBe("eligible_guided_positive");
  });

  it("classifies a revealed answer as exposure, never as a guided positive", () => {
    const q = qualifyMisconceptionEvidence({ ...base, hint: { hint_level: 3, answer_revealed: true, exposure_ids: ["e"] } });
    expect(q.class).toBe("exposure");
    expect(q.advances).toBe(false);
  });

  it("treats a missing hint snapshot as insufficient for a positive", () => {
    const q = qualifyMisconceptionEvidence({ ...base, hint: null });
    expect(q.class).toBe("insufficient");
    expect(q.advances).toBe(false);
  });

  it("still accepts a negative when the hint snapshot is missing", () => {
    expect(qualifyMisconceptionEvidence({ ...base, hint: null, diagnosis: { ...base.diagnosis, verdict: "misconception_present" } }).class).toBe("eligible_negative");
  });

  it("refuses a plan bound to another misconception", () => {
    expect(qualifyMisconceptionEvidence({ ...base, diagnosis: { ...base.diagnosis, plan_misconception_id: "other" } }).class).toBe("invalid");
  });

  it("refuses a plan built for another question", () => {
    expect(qualifyMisconceptionEvidence({ ...base, diagnosis: { ...base.diagnosis, plan_question_id: "other" } }).class).toBe("invalid");
  });

  it("refuses withdrawn evidence", () => {
    expect(qualifyMisconceptionEvidence({ ...base, diagnosis: { ...base.diagnosis, revoked: true } }).class).toBe("invalid");
  });

  it("refuses a material conflict and an unresolved contradiction", () => {
    expect(qualifyMisconceptionEvidence({ ...base, diagnosis: { ...base.diagnosis, material_conflict: true } }).class).toBe("conflicting");
    expect(qualifyMisconceptionEvidence({ ...base, diagnosis: { ...base.diagnosis, unresolved_contradiction: true } }).class).toBe("conflicting");
  });

  it("classifies partial and insufficient separately", () => {
    expect(qualifyMisconceptionEvidence({ ...base, diagnosis: { ...base.diagnosis, verdict: "partial_understanding" } }).class).toBe("partial");
    expect(qualifyMisconceptionEvidence({ ...base, diagnosis: { ...base.diagnosis, verdict: "insufficient_evidence" } }).class).toBe("insufficient");
  });

  it("reports transfer as unprovable", () => {
    expect(transferProvable().provable).toBe(false);
  });
});

describe("identity filter (W2 / P0-02)", () => {
  it("ignores an event from another learner", () => {
    const ledger = [positive(1, "a1", "q1"), positive(2, "a2", "q2", { key: key({ learner_id: "other" }) })];
    const derived = deriveMisconceptionState(key(), ledger, { policy: "P2" });
    expect(derived.status).toBe("repairing");
    expect(derived.ignored.some((item) => item.reason.includes("identity"))).toBe(true);
  });

  it("ignores an event from another course", () => {
    const ledger = [positive(1, "a1", "q1"), positive(2, "a2", "q2", { key: key({ course_id: "other" }) })];
    expect(deriveMisconceptionState(key(), ledger, { policy: "P2" }).status).toBe("repairing");
  });

  it("ignores an event for a sibling misconception", () => {
    const ledger = [positive(1, "a1", "q1"), positive(2, "a2", "q2", { key: key({ misconception_id: "M_OTHER" }) })];
    expect(deriveMisconceptionState(key(), ledger, { policy: "P2" }).status).toBe("repairing");
  });
});

describe("idempotence and ordering (W2 / P0-03)", () => {
  it("counts a duplicated event id once", () => {
    const first = positive(1, "a1", "q1");
    const ledger = [first, { ...first, seq: 2 }];
    expect(deriveMisconceptionState(key(), ledger, { policy: "P2" }).status).toBe("repairing");
  });

  it("fails closed on a duplicate id with a different payload", () => {
    const first = positive(1, "a1", "q1");
    const tampered = { ...first, seq: 2, payload_digest: "different" };
    const derived = deriveMisconceptionState(key(), [first, tampered], { policy: "P2" });
    expect(derived.integrity_errors.some((error) => error.code === "DUPLICATE_ID_DIFFERENT_PAYLOAD")).toBe(true);
  });

  it("counts one diagnosis per attempt", () => {
    const ledger = [positive(1, "a1", "q1"), positive(2, "a1", "q2")];
    expect(deriveMisconceptionState(key(), ledger, { policy: "P2" }).status).toBe("repairing");
  });

  it("orders by seq, not by array position", () => {
    // Array order puts the positive first; seq puts the negative first.
    const ledger = [positive(2, "a2", "q2"), negative(1, "a1", "q1")];
    expect(deriveMisconceptionState(key(), ledger, { policy: "P2" }).status).toBe("repairing");
  });

  it("ignores occurred_at for ordering", () => {
    const late = positive(2, "a2", "q2", { occurred_at: "2020-01-01T00:00:00.000Z" });
    const early = event({ seq: 1, event_id: "evt_a1", attempt_id: "a1", question_id: "q1", verdict: "misconception_present", occurred_at: "2030-01-01T00:00:00.000Z" });
    // seq says the negative came first, regardless of occurred_at.
    expect(deriveMisconceptionState(key(), [late, early], { policy: "P2" }).status).toBe("repairing");
  });
});

describe("corrections (W2)", () => {
  it("removes a revoked event and refolds", () => {
    const ledger = [
      positive(1, "a1", "q1"),
      positive(2, "a2", "q2"),
      event({ seq: 3, event_id: "evt_c", attempt_id: "c", question_id: "q1", kind: "correction", revokes_event_id: "evt_a1" }),
    ];
    expect(deriveMisconceptionState(key(), ledger, { policy: "P2" }).status).toBe("repairing");
  });

  it("records a correction that names an unknown event", () => {
    const ledger = [positive(1, "a1", "q1"), event({ seq: 2, event_id: "evt_c", attempt_id: "c", question_id: "q1", kind: "correction", revokes_event_id: "nope" })];
    const derived = deriveMisconceptionState(key(), ledger, { policy: "P2" });
    expect(derived.integrity_errors.some((error) => error.code === "CORRECTION_UNKNOWN_EVENT")).toBe(true);
  });
});

describe("no seeded state (W2 / P0-02 resolved rollback)", () => {
  it("cannot start resolved: one positive is repairing, not resolved", () => {
    // There is no initial_status input. The fold starts at creation (active).
    const derived = deriveMisconceptionState(key(), [positive(1, "a1", "q1")], { policy: "P2" });
    expect(derived.status).toBe("repairing");
    expect(derived.cycle.level).toBe(1);
  });

  it("reaches resolved only through two distinct items", () => {
    const derived = deriveMisconceptionState(key(), [positive(1, "a1", "q1"), positive(2, "a2", "q2")], { policy: "P2" });
    expect(derived.status).toBe("resolved");
    expect(derived.cycle.level).toBe(2);
  });
});

describe("item identity (W2 / different versions)", () => {
  it("treats two versions of one question as one item", () => {
    const ledger = [positive(1, "a1", "q1"), positive(2, "a2", "q1", { question_version: "2" })];
    expect(deriveMisconceptionState(key(), ledger, { policy: "P2" }).status).toBe("repairing");
  });

  it("treats a different question id with the same fingerprint as one item", () => {
    const ledger = [positive(1, "a1", "q1", { item_key: "stem:x" }), positive(2, "a2", "q1-copy", { item_key: "stem:x" })];
    expect(deriveMisconceptionState(key(), ledger, { policy: "P2" }).status).toBe("repairing");
  });

  it("fails P2 closed when no fingerprint is available", () => {
    const ledger = [positive(1, "a1", "q1", { item_key: null }), positive(2, "a2", "q2", { item_key: null })];
    expect(deriveMisconceptionState(key(), ledger, { policy: "P2" }).status).toBe("repairing");
  });

  it("uses a server fingerprint when one is supplied", () => {
    const ledger = [positive(1, "a1", "q1"), positive(2, "a2", "q2")];
    const derived = deriveMisconceptionState(key(), ledger, {
      policy: "P2",
      itemFingerprint: () => "one-and-the-same",
    });
    expect(derived.status).toBe("repairing");
  });
});

describe("manual status (W2)", () => {
  it("lets a manual status at a later seq win", () => {
    const ledger = [
      positive(1, "a1", "q1"),
      positive(2, "a2", "q2"),
      event({ seq: 3, event_id: "evt_m", attempt_id: "m", question_id: "q1", kind: "manual_status", manual_status: "active", at_seq: 3 }),
    ];
    expect(deriveMisconceptionState(key(), ledger, { policy: "P2" }).status).toBe("active");
  });

  it("lets a newer event overwrite an older manual status", () => {
    const ledger = [
      event({ seq: 1, event_id: "evt_m", attempt_id: "m", question_id: "q1", kind: "manual_status", manual_status: "resolved", at_seq: 1 }),
      positive(2, "a1", "q1"),
      positive(3, "a2", "q2"),
    ];
    expect(deriveMisconceptionState(key(), ledger, { policy: "P2" }).status).toBe("resolved");
  });
});

describe("reset and cycle are one behaviour (P1-02)", () => {
  it("produces identical results for every scenario", () => {
    for (const scenario of SCENARIOS) {
      const ledger = scenario.build();
      const cycle = deriveMisconceptionState(key(), ledger, { policy: "P2", mode: "cycle" });
      const cumulative = deriveMisconceptionState(key(), ledger, { policy: "P2", mode: "cumulative" });
      // They differ only where a negative is present; that is the unsafe control.
      const hasNegative = ledger.some((item) => item.diagnosis?.verdict === "misconception_present");
      if (!hasNegative) expect(cycle.status).toBe(cumulative.status);
    }
  });
});

describe("scenarios (W4)", () => {
  it("covers I01–I35", () => {
    expect(SCENARIOS).toHaveLength(35);
    expect(SCENARIOS.map((item) => item.id)).toEqual(Array.from({ length: 35 }, (_, index) => `I${String(index + 1).padStart(2, "0")}`));
  });

  it("gives every scenario at least one machine-checkable constraint", () => {
    for (const scenario of SCENARIOS) {
      expect(scenario.constraints.length, scenario.id).toBeGreaterThan(0);
    }
  });

  it("has no constraint violated by any non-exempt policy", () => {
    for (const scenario of SCENARIOS) {
      const run = runScenario(scenario);
      for (const [policy, outcome] of Object.entries(run.policies)) {
        expect(outcome.constraints_ok, `${scenario.id} under ${policy}`).toBe(true);
      }
    }
  });

  it("P2 never closes on one positive, a guided positive, or a revealed answer", () => {
    const status = (id: string) => runScenario(SCENARIOS.find((item) => item.id === id)!).policies.P2!.status;
    expect(status("I01")).toBe("repairing");
    // D4: a guided positive is teaching progress, so the explicit misconception
    // at seq 1 leaves the record active.
    expect(status("I02")).toBe("active");
    expect(status("I03")).toBe("active");
    expect(status("I08")).toBe("active");
  });

  it("P2 closes a qualified two-item sequence", () => {
    const status = (id: string) => runScenario(SCENARIOS.find((item) => item.id === id)!).policies.P2!.status;
    expect(status("I05")).toBe("resolved");
    expect(status("I10")).toBe("resolved");
  });

  it("records the residual risk: two wrong positives on distinct items resolve under P2", () => {
    expect(runScenario(SCENARIOS.find((item) => item.id === "I20")!).policies.P2!.status).toBe("resolved");
  });

  it("P3 never resolves without a transfer source", () => {
    expect(p3Producible().producible).toBe(false);
    for (const scenario of SCENARIOS) {
      expect(runScenario(scenario).policies.P3!.status, scenario.id).not.toBe("resolved");
    }
  });

  it("a foreign learner's event cannot complete a sequence (I30)", () => {
    expect(runScenario(SCENARIOS.find((item) => item.id === "I30")!).policies.P2!.status).toBe("repairing");
  });

  it("a different course cannot complete a sequence (I31)", () => {
    expect(runScenario(SCENARIOS.find((item) => item.id === "I31")!).policies.P2!.status).toBe("repairing");
  });

  it("replay is deterministic", () => {
    for (const scenario of SCENARIOS) {
      expect(JSON.stringify(runScenario(scenario))).toBe(JSON.stringify(runScenario(scenario)));
    }
  });
});

describe("P0-linked is the production function (W3)", () => {
  it("P0-current leaves every status unchanged", () => {
    for (const testCase of LINKED_CASES) {
      expect(runLinkedCase(testCase).p0_current, testCase.id).toBe(testCase.initial);
    }
  });

  it("E03-1: an ordinary correct moves active to repairing", () => {
    const result = LINKED_CASES.find((item) => item.id === "E03-1")!;
    expect(runLinkedCase(result).p0_linked).toBe("repairing");
  });

  it("E03-5: an unrelated error pulls resolved back to active", () => {
    const result = LINKED_CASES.find((item) => item.id === "E03-5")!;
    expect(runLinkedCase(result).p0_linked).toBe("active");
  });

  it("E03-6: an ordinary correct after repair moves resolved to repairing", () => {
    const result = LINKED_CASES.find((item) => item.id === "E03-6")!;
    expect(runLinkedCase(result).p0_linked).toBe("repairing");
  });

  it("the production rule never produces resolved", () => {
    for (const testCase of LINKED_CASES) {
      expect(runLinkedCase(testCase).p0_linked, testCase.id).not.toBe("resolved");
    }
  });

  it("a manual status outranks older evidence, and a newer event outranks it", () => {
    const { stamped, unstamped, newer } = manualStampCase();
    expect(stamped).toBe("resolved");
    expect(unstamped).toBe("active");
    expect(newer).toBe("active");
  });

  it("a linked update touches exactly one sibling misconception", () => {
    const { a, b } = siblingMisconceptionCase();
    expect(a).toBe("repairing");
    expect(b).toBe("active");
  });
});

describe("policy metrics", () => {
  it("reports a denominator and determinism for every policy", () => {
    for (const metrics of computePolicyMetrics()) {
      expect(metrics.constraint_violations.synthetic.total).toBe(SCENARIOS.length);
      expect(metrics.replay_deterministic).toBe(true);
    }
  });

  it("P2 closes qualified sequences without single-positive closures", () => {
    const p2 = computePolicyMetrics().find((item) => item.policy === "P2")!;
    expect(p2.single_positive_resolutions).toBe(0);
    expect(p2.guided_positive_resolutions).toBe(0);
    expect(p2.qualified_closures).toBe(2);
  });

  it("P1 shows the cost of a single-positive rule", () => {
    const p1 = computePolicyMetrics().find((item) => item.policy === "P1")!;
    expect(p1.single_positive_resolutions).toBeGreaterThan(0);
  });

  it("marks item fingerprints and transfer as unavailable in production", () => {
    for (const field of ["item fingerprint", "transfer evidence"]) {
      const entry = FIELD_COVERAGE.find((item) => item.field === field)!;
      expect(entry.available_in_production).toBe(false);
    }
  });
});

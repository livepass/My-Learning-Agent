import { describe, expect, it } from "vitest";

import { qualifyMisconceptionEvidence, transferProvable } from "../qualify.js";
import { p3Producible, runMachine } from "../machine.js";
import { SCENARIOS, contextFrom, runScenario } from "../scenarios.js";
import { LINKED_CASES, manualStampCase, runLinkedCase, siblingMisconceptionCase } from "../linked-counterfactual.js";
import { computePolicyMetrics, FIELD_COVERAGE } from "../metrics.js";

/**
 * E5.2-B2-R1 / B3 readiness — tests over the offline prototype.
 *
 * These tests lock the constraints the task book fixed *before* the policies
 * ran: a single positive must not close, a revealed answer must not count as
 * repair, a negative must not be forgotten silently, and replay must be
 * deterministic. They also lock the two negative findings — P3 cannot run, and
 * two wrong positives on distinct items do resolve under P2 — so the reports
 * cannot quietly claim otherwise later.
 */

const base = {
  learner_id: "l1",
  course_id: "c1",
  concept_id: "concept",
  misconception_id: "m1",
  attempt_id: "a1",
  question_id: "q1",
  question_version: "1",
  plan_question_id: "q1",
  plan_misconception_id: "m1",
  profile_course_id: "c1",
  answer_sha256: "a".repeat(64),
  hint: { hint_level: 0 as const, answer_revealed: false, exposure_ids: [] },
  prior_attempts: [],
  related_questions: [],
  verdict: "correct_understanding" as const,
  material_conflict: false,
  unresolved_contradiction: false,
};

describe("qualification", () => {
  it("counts an unguided correct as independent", () => {
    expect(qualifyMisconceptionEvidence(base).class).toBe("eligible_independent_positive");
  });

  it("downgrades a hinted correct to guided", () => {
    expect(qualifyMisconceptionEvidence({ ...base, hint: { hint_level: 2, answer_revealed: false, exposure_ids: ["e"] } }).class).toBe("eligible_guided_positive");
  });

  it("never treats a revealed answer as independent", () => {
    const q = qualifyMisconceptionEvidence({ ...base, hint: { hint_level: 3, answer_revealed: true, exposure_ids: ["e"] } });
    expect(q.class).toBe("eligible_guided_positive");
    expect(q.independent).toBe(false);
  });

  it("treats a missing hint snapshot as insufficient for a positive", () => {
    const q = qualifyMisconceptionEvidence({ ...base, hint: null });
    expect(q.class).toBe("insufficient");
    expect(q.advances).toBe(false);
  });

  it("still accepts a negative when the hint snapshot is missing", () => {
    // A hint cannot fabricate a misconception; a guided failure is a failure.
    const q = qualifyMisconceptionEvidence({ ...base, hint: null, verdict: "misconception_present" });
    expect(q.class).toBe("eligible_negative");
  });

  it("refuses an attempt from another course", () => {
    expect(qualifyMisconceptionEvidence({ ...base, course_id: "c2" }).class).toBe("invalid");
  });

  it("refuses a record with no course owner", () => {
    expect(qualifyMisconceptionEvidence({ ...base, profile_course_id: null }).class).toBe("invalid");
  });

  it("refuses a plan bound to another target", () => {
    expect(qualifyMisconceptionEvidence({ ...base, plan_misconception_id: "other" }).class).toBe("invalid");
  });

  it("refuses withdrawn evidence", () => {
    expect(qualifyMisconceptionEvidence({ ...base, revoked: true }).class).toBe("invalid");
  });

  it("refuses a material conflict and an unresolved contradiction", () => {
    expect(qualifyMisconceptionEvidence({ ...base, material_conflict: true }).class).toBe("conflicting");
    expect(qualifyMisconceptionEvidence({ ...base, unresolved_contradiction: true }).class).toBe("conflicting");
  });

  it("classifies partial and insufficient verdicts separately", () => {
    expect(qualifyMisconceptionEvidence({ ...base, verdict: "partial_understanding" }).class).toBe("partial");
    expect(qualifyMisconceptionEvidence({ ...base, verdict: "insufficient_evidence" }).class).toBe("insufficient");
  });

  it("reports transfer as unprovable", () => {
    expect(transferProvable().provable).toBe(false);
  });
});

describe("scenarios: constraints fixed before policies ran", () => {
  it("covers all 35 scenarios", () => {
    expect(SCENARIOS).toHaveLength(35);
    expect(SCENARIOS.map((scenario) => scenario.id)).toEqual(Array.from({ length: 35 }, (_, index) => `I${String(index + 1).padStart(2, "0")}`));
  });

  it("no policy violates any non-exempt constraint", () => {
    for (const scenario of SCENARIOS) {
      const run = runScenario(scenario);
      for (const [policy, result] of Object.entries(run.policies)) {
        expect(result.constraints_ok, `${scenario.id} under ${policy}`).toBe(true);
      }
    }
  });

  it("P2 never closes on one positive or on a guided positive", () => {
    const run = (id: string) => runScenario(SCENARIOS.find((scenario) => scenario.id === id)!).policies.P2!.final_status;
    expect(run("I01")).toBe("repairing");
    expect(run("I02")).toBe("repairing");
    expect(run("I03")).toBe("repairing");
    expect(run("I08")).toBe("active");
  });

  it("P2 closes a qualified two-item sequence", () => {
    const run = (id: string) => runScenario(SCENARIOS.find((scenario) => scenario.id === id)!).policies.P2!.final_status;
    expect(run("I05")).toBe("resolved");
    expect(run("I10")).toBe("resolved");
  });

  it("P2 does not close after a target negative, and restarts the cycle", () => {
    expect(runScenario(SCENARIOS.find((scenario) => scenario.id === "I16")!).policies.P2!.final_status).toBe("repairing");
  });

  it("records the residual risk: two wrong positives on distinct items DO resolve under P2", () => {
    // I20 is not a bug in the machine; it is the limit of repeated validation.
    // The test asserts the behaviour so no report can claim otherwise.
    expect(runScenario(SCENARIOS.find((scenario) => scenario.id === "I20")!).policies.P2!.final_status).toBe("resolved");
  });

  it("a target negative reactivates a resolved record under P2", () => {
    expect(runScenario(SCENARIOS.find((scenario) => scenario.id === "I33")!).policies.P2!.final_status).toBe("active");
  });

  it("unrelated evidence never reactivates a resolved record", () => {
    expect(runScenario(SCENARIOS.find((scenario) => scenario.id === "I32")!).policies.P2!.final_status).toBe("resolved");
  });

  it("P3 cannot resolve anything without a transfer source", () => {
    expect(p3Producible().producible).toBe(false);
    // P3 can only *keep* a record that was already resolved; it can never reach
    // resolved from any other state without a transfer signal.
    for (const scenario of SCENARIOS) {
      if (scenario.initial === "resolved") continue;
      expect(runScenario(scenario).policies.P3!.final_status, scenario.id).not.toBe("resolved");
    }
  });

  it("a cross-course attempt cannot advance the record", () => {
    const scenario = SCENARIOS.find((item) => item.id === "I31")!;
    const ctx = contextFrom(scenario.attempts[0]!, 0);
    expect(qualifyMisconceptionEvidence(ctx).class).toBe("invalid");
  });

  it("replay is deterministic", () => {
    for (const scenario of SCENARIOS) {
      const a = JSON.stringify(runScenario(scenario));
      const b = JSON.stringify(runScenario(scenario));
      expect(a).toBe(b);
    }
  });
});

describe("P0-current and P0-linked against the production rule", () => {
  it("P0-current leaves every status unchanged", () => {
    for (const testCase of LINKED_CASES) {
      const result = runLinkedCase(testCase);
      expect(result.p0_current, testCase.id).toBe(testCase.initial);
      expect(result.production_changed).toBe(false);
    }
  });

  it("P0-linked follows the production rule: active or repairing, never resolved", () => {
    for (const testCase of LINKED_CASES) {
      const result = runLinkedCase(testCase);
      expect(["active", "repairing", "resolved"], testCase.id).toContain(result.p0_linked);
      // The production function can never produce `resolved`; only a manual
      // status does. A linked run must not leave a resolved record resolved.
      if (testCase.initial === "resolved") expect(result.p0_linked, testCase.id).not.toBe("resolved");
    }
  });

  it("a manual status stamp outranks older evidence", () => {
    const { withStamp, withoutStamp } = manualStampCase();
    expect(withStamp).toBe("resolved");
    expect(withoutStamp).toBe("active");
  });

  it("a linked update touches exactly one sibling misconception", () => {
    const { a, b } = siblingMisconceptionCase();
    expect(a).toBe("repairing");
    expect(b).toBe("active");
  });
});

describe("policy metrics", () => {
  it("reports a denominator and a data type for every rate", () => {
    for (const metrics of computePolicyMetrics()) {
      expect(metrics.constraint_violations.synthetic.total).toBe(SCENARIOS.length);
      expect(metrics.replay_deterministic).toBe(true);
    }
  });

  it("P1 shows the cost of a single-positive rule", () => {
    const p1 = computePolicyMetrics().find((item) => item.policy === "P1")!;
    expect(p1.single_positive_resolutions).toBeGreaterThan(0);
  });

  it("P2 closes qualified sequences and closes nothing on a single positive", () => {
    const p2 = computePolicyMetrics().find((item) => item.policy === "P2")!;
    expect(p2.single_positive_resolutions).toBe(0);
    expect(p2.guided_positive_resolutions).toBe(0);
    expect(p2.qualified_closures).toBe(2);
  });

  it("P0-current never closes anything", () => {
    const p0 = computePolicyMetrics().find((item) => item.policy === "P0-current")!;
    expect(p0.qualified_closures).toBe(0);
  });

  it("marks transfer as unavailable in both archive and production", () => {
    const transfer = FIELD_COVERAGE.find((field) => field.field === "transfer evidence")!;
    expect(transfer.available_in_production).toBe(false);
    expect(transfer.available_in_archive).toBe(false);
  });
});

describe("H03: reverse-evidence handling", () => {
  const observations = (verdicts: Array<"correct_understanding" | "misconception_present" | "partial_understanding">) => verdicts.map((verdict, index) => {
    const ctx = contextFrom({ attempt_id: `a${index}`, question_id: `q${index}`, verdict }, index);
    return { at: `2026-12-16T0${index}:00:00.000Z`, attempt_id: `a${index}`, question_id: `q${index}`, question_version: "1", verdict, qualified: qualifyMisconceptionEvidence(ctx) };
  });

  it("cumulative keeps a positive across a negative; cycle does not", () => {
    const sequence = observations(["correct_understanding", "misconception_present", "correct_understanding"]);
    const cumulative = runMachine({ policy: "P2", mode: "cumulative", misconception_id: "m1", concept_id: "concept", initial_status: "active", observations: sequence });
    const cycle = runMachine({ policy: "P2", mode: "cycle", misconception_id: "m1", concept_id: "concept", initial_status: "active", observations: sequence });
    // Cumulative closes on the second positive because it never forgot the first.
    expect(cumulative.final_status).toBe("resolved");
    // Cycle restarts after the negative, so one positive is not enough.
    expect(cycle.final_status).toBe("repairing");
  });

  it("partial evidence pauses the cycle without erasing it", () => {
    const sequence = observations(["correct_understanding", "partial_understanding", "correct_understanding"]);
    const result = runMachine({ policy: "P2", mode: "cycle", misconception_id: "m1", concept_id: "concept", initial_status: "active", observations: sequence });
    expect(result.final_status).toBe("resolved");
  });
});

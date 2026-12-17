import { describe, expect, it } from "vitest";

import { deriveMisconceptionState } from "../machine.js";
import { event, key } from "../ledger-fixture.js";

/**
 * E5.2-B2-R1.1-F / F1 — the four fold defects the follow-up review named.
 *
 * Each defect gets a test that fails against the R1.1 machine:
 *   D1  an integrity error did not freeze the fold; later events kept advancing.
 *   D2  a manual status left the old cycle in place, so one correct could close
 *       a record the owner had just reset.
 *   D3  an independent positive could move a resolved record.
 *   D4  a guided positive moved active to repairing, so teaching progress read
 *       as independent repair.
 */

const positive = (seq: number, attempt: string, question: string, overrides: Partial<Parameters<typeof event>[0]> = {}) => (
  event({ seq, event_id: `evt_${attempt}`, attempt_id: attempt, question_id: question, verdict: "correct_understanding", ...overrides })
);

const negative = (seq: number, attempt: string, question: string) => (
  event({ seq, event_id: `evt_${attempt}`, attempt_id: attempt, question_id: question, verdict: "misconception_present" })
);

const manual = (seq: number, status: "active" | "repairing" | "resolved" | "stale", atSeq = seq) => (
  event({ seq, event_id: `evt_manual_${seq}`, attempt_id: `manual_${seq}`, question_id: "q1", kind: "manual_status", manual_status: status, at_seq: atSeq })
);

describe("D1: an integrity error freezes the fold", () => {
  it("freezes at the value derived before the first error seq and ignores every later event", () => {
    const first = positive(1, "a1", "q1");
    const tampered = { ...first, seq: 2, payload_digest: "different" };
    const later = positive(3, "a3", "q3");
    const derived = deriveMisconceptionState(key(), [first, tampered, later], { policy: "P2" });

    expect(derived.fail_closed).toBe(true);
    // Only seq 1 was folded; the second positive at seq 3 must not apply.
    expect(derived.status).toBe("repairing");
    expect(derived.cycle.level).toBe(1);
    expect(derived.ignored).toContainEqual({
      event_id: "evt_a3",
      seq: 3,
      reason: "fail-closed after integrity error at seq 2",
    });
    expect(derived.steps.map((step) => step.seq)).toEqual([1]);
  });

  it("freezes on a correction that names an unknown event", () => {
    const ledger = [
      positive(1, "a1", "q1"),
      event({ seq: 2, event_id: "evt_c", attempt_id: "c", question_id: "q1", kind: "correction", revokes_event_id: "nope" }),
      positive(3, "a3", "q3"),
    ];
    const derived = deriveMisconceptionState(key(), ledger, { policy: "P2" });

    expect(derived.fail_closed).toBe(true);
    expect(derived.status).toBe("repairing");
    expect(derived.ignored).toContainEqual({
      event_id: "evt_a3",
      seq: 3,
      reason: "fail-closed after integrity error at seq 2",
    });
  });

  it("reports fail_closed even when the error is the last event", () => {
    const ledger = [
      positive(1, "a1", "q1"),
      event({ seq: 2, event_id: "evt_c", attempt_id: "c", question_id: "q1", kind: "correction", revokes_event_id: "nope" }),
    ];
    const derived = deriveMisconceptionState(key(), ledger, { policy: "P2" });
    expect(derived.fail_closed).toBe(true);
    expect(derived.status).toBe("repairing");
  });

  it("leaves fail_closed false without an integrity error", () => {
    const derived = deriveMisconceptionState(key(), [positive(1, "a1", "q1"), positive(2, "a2", "q2")], { policy: "P2" });
    expect(derived.fail_closed).toBe(false);
    expect(derived.status).toBe("resolved");
  });

  it("covers the whole payload in the digest, not just verdict, item and hint", () => {
    const base = event({ seq: 1, event_id: "evt_x", attempt_id: "a1", question_id: "q1", item_key: "stem:x" });
    const variants = [
      event({ seq: 1, event_id: "evt_x", attempt_id: "a1", question_id: "q2", item_key: "stem:x" }),
      event({ seq: 1, event_id: "evt_x", attempt_id: "a1", question_id: "q1", question_version: "2", item_key: "stem:x" }),
      event({ seq: 1, event_id: "evt_x", attempt_id: "a2", question_id: "q1", item_key: "stem:x" }),
      event({ seq: 1, event_id: "evt_x", attempt_id: "a1", question_id: "q1", item_key: "stem:x", key: key({ learner_id: "learner_2" }) }),
      event({ seq: 1, event_id: "evt_x", attempt_id: "a1", question_id: "q1", item_key: "stem:x", key: key({ concept_id: "concept_other" }) }),
    ];
    for (const variant of variants) {
      expect(variant.payload_digest, `${variant.question_id}/${variant.question_version}/${variant.attempt_id}`).not.toBe(base.payload_digest);
    }
  });

  it("detects a duplicate id whose payload differs only in the question id", () => {
    const first = event({ seq: 1, event_id: "evt_x", attempt_id: "a1", question_id: "q1", item_key: "stem:x" });
    const other = event({ seq: 2, event_id: "evt_x", attempt_id: "a1", question_id: "q2", item_key: "stem:x" });
    const derived = deriveMisconceptionState(key(), [first, other], { policy: "P2" });
    expect(derived.integrity_errors.some((error) => error.code === "DUPLICATE_ID_DIFFERENT_PAYLOAD")).toBe(true);
    expect(derived.fail_closed).toBe(true);
  });
});

describe("D2: a manual status starts a new cycle", () => {
  it("clears the cycle and names the manual event as its start", () => {
    const ledger = [positive(1, "a1", "q1"), positive(2, "a2", "q2"), manual(3, "repairing")];
    const derived = deriveMisconceptionState(key(), ledger, { policy: "P2" });

    expect(derived.status).toBe("repairing");
    expect(derived.cycle.independent_positives).toHaveLength(0);
    expect(derived.cycle.level).toBe(0);
    expect(derived.cycle.started_by).toEqual({ event_id: "evt_manual_3", seq: 3 });
  });

  it("makes one correct after resolved -> stale only the first of a new cycle", () => {
    const ledger = [
      positive(1, "a1", "q1"),
      positive(2, "a2", "q2"),
      manual(3, "stale"),
      positive(4, "a4", "q3"),
    ];
    const derived = deriveMisconceptionState(key(), ledger, { policy: "P2" });

    expect(derived.status).toBe("repairing");
    expect(derived.cycle.level).toBe(1);
    expect(derived.cycle.started_by).toEqual({ event_id: "evt_manual_3", seq: 3 });
    const last = derived.steps[derived.steps.length - 1]!;
    expect(last.seq).toBe(4);
    expect(last.before).toBe("stale");
    expect(last.after).toBe("repairing");
  });

  it("lets a second distinct item close it again after the manual reset", () => {
    const ledger = [
      positive(1, "a1", "q1"),
      positive(2, "a2", "q2"),
      manual(3, "stale"),
      positive(4, "a4", "q3"),
      positive(5, "a5", "q4"),
    ];
    expect(deriveMisconceptionState(key(), ledger, { policy: "P2" }).status).toBe("resolved");
  });

  it("clears the cycle for a manual resolved as well", () => {
    const ledger = [positive(1, "a1", "q1"), manual(2, "resolved")];
    const derived = deriveMisconceptionState(key(), ledger, { policy: "P2" });
    expect(derived.status).toBe("resolved");
    expect(derived.cycle.level).toBe(0);
    expect(derived.cycle.started_by).toEqual({ event_id: "evt_manual_2", seq: 2 });
  });
});

describe("D3: only a negative or a manual status may move resolved", () => {
  it("records an independent positive after resolution as a confirmation", () => {
    const ledger = [positive(1, "a1", "q1"), positive(2, "a2", "q2"), positive(3, "a3", "q3")];
    const derived = deriveMisconceptionState(key(), ledger, { policy: "P2" });

    expect(derived.status).toBe("resolved");
    const last = derived.steps[derived.steps.length - 1]!;
    expect(last.before).toBe("resolved");
    expect(last.after).toBe("resolved");
    expect(last.note).toMatch(/confirmation/);
    // The cycle may record it, but the status does not move.
    expect(derived.cycle.independent_positives.map((item) => item.item_key)).toContain("q:q3");
  });

  it("keeps resolved under P1 when a second positive arrives", () => {
    const ledger = [positive(1, "a1", "q1"), positive(2, "a2", "q2")];
    const derived = deriveMisconceptionState(key(), ledger, { policy: "P1" });
    expect(derived.status).toBe("resolved");
    expect(derived.steps[1]!.after).toBe("resolved");
  });

  it("still lets a target negative move resolved back to active", () => {
    const ledger = [positive(1, "a1", "q1"), positive(2, "a2", "q2"), negative(3, "a3", "q3")];
    const derived = deriveMisconceptionState(key(), ledger, { policy: "P2" });
    expect(derived.status).toBe("active");
  });

  it("still lets a manual status move resolved", () => {
    const ledger = [positive(1, "a1", "q1"), positive(2, "a2", "q2"), manual(3, "active")];
    expect(deriveMisconceptionState(key(), ledger, { policy: "P2" }).status).toBe("active");
  });
});

describe("D4: a guided positive is teaching progress, never a state change", () => {
  const guided = (seq: number, attempt: string, question: string) => (
    positive(seq, attempt, question, { hint: { hint_level: 2, answer_revealed: false, exposure_ids: ["e1"] } })
  );

  it("leaves active active and records teaching progress", () => {
    const derived = deriveMisconceptionState(key(), [guided(1, "a1", "q1")], { policy: "P2" });
    expect(derived.status).toBe("active");
    expect(derived.steps[0]!.before).toBe("active");
    expect(derived.steps[0]!.after).toBe("active");
    expect(derived.steps[0]!.note).toMatch(/teaching progress/);
  });

  it("leaves repairing repairing", () => {
    const derived = deriveMisconceptionState(key(), [positive(1, "a1", "q1"), guided(2, "a2", "q2")], { policy: "P2" });
    expect(derived.status).toBe("repairing");
    expect(derived.steps[1]!.before).toBe("repairing");
    expect(derived.steps[1]!.after).toBe("repairing");
  });

  it("never resolves under P1 or P2 on guided evidence alone", () => {
    const ledger = [guided(1, "a1", "q1"), guided(2, "a2", "q2")];
    for (const policy of ["P1", "P2", "P3"] as const) {
      expect(deriveMisconceptionState(key(), ledger, { policy }).status, policy).toBe("active");
    }
  });

  it("never moves a resolved record", () => {
    const ledger = [positive(1, "a1", "q1"), positive(2, "a2", "q2"), guided(3, "a3", "q3")];
    expect(deriveMisconceptionState(key(), ledger, { policy: "P2" }).status).toBe("resolved");
  });
});

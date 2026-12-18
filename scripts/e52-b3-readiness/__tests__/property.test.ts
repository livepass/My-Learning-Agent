import { describe, expect, it } from "vitest";

import { deriveMisconceptionState, type B3LedgerEvent, type DerivedState } from "../machine.js";
import { SCENARIOS } from "../scenarios.js";
import { event, key } from "../ledger-fixture.js";

/**
 * E5.2-B2-R1.1-F / F2 — the fold's structural properties.
 *
 * Fixed seed, hand-written PRNG (mulberry32), no new dependency. For every one
 * of the 35 scenario ledgers under P2, 50 runs each of:
 *
 *   1. permutation invariance — array order never decides anything;
 *   2. duplicate injection — a second copy of an event with the same payload
 *      leaves the derived state unchanged;
 *   3. foreign identity — an event for another learner/course/concept/
 *      misconception leaves the derived state unchanged;
 *   4. monotonicity — inserting an eligible independent positive (new item)
 *      anywhere never lowers the status level;
 *   5. prefix equivalence — folding any prefix equals the full fold's state at
 *      that point, i.e. the fold really is a left fold over `seq`.
 */

const RUNS = 50;
const SEED = 0x5eed_1f;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const randInt = (rand: () => number, max: number) => Math.floor(rand() * max);
const pick = <T>(rand: () => number, items: readonly T[]): T => items[randInt(rand, items.length)]!;

function shuffled<T>(rand: () => number, items: readonly T[]): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = randInt(rand, index + 1);
    [copy[index], copy[swap]] = [copy[swap]!, copy[index]!];
  }
  return copy;
}

/**
 * The ledger after corrections: revoked events and the corrections themselves
 * are removed. A correction is retroactive by definition, so the fold's left
 * fold runs over this effective sequence, not over the raw array.
 */
function effective(ledger: readonly B3LedgerEvent[]): B3LedgerEvent[] {
  const revoked = new Set(ledger.filter((item) => item.kind === "correction" && item.revokes_event_id).map((item) => item.revokes_event_id!));
  return ledger.filter((item) => item.kind !== "correction" && !revoked.has(item.event_id)).sort((a, b) => a.seq - b.seq);
}

/**
 * Insert an event at a random rank *without moving the existing events*: the
 * new event receives a `seq` between its neighbours. Renumbering the existing
 * events would rewrite history, and a fold that respects `seq` must react to
 * that — so it is not what "an extra observation at some point in history"
 * means.
 */
function insertAtRank(rand: () => number, ledger: readonly B3LedgerEvent[], added: B3LedgerEvent): B3LedgerEvent[] {
  // Rank is chosen among the *effective* events: placing an event before a
  // revoked one or between a correction and its target has no defined meaning.
  const base = effective(ledger);
  const seqs = base.map((item) => item.seq);
  const rank = randInt(rand, seqs.length + 1);
  const seq = rank === 0
    ? seqs[0]! - 1
    : rank === seqs.length
      ? seqs[seqs.length - 1]! + 1
      : (seqs[rank - 1]! + seqs[rank]!) / 2;
  return [...ledger, { ...added, seq }];
}

const fold = (ledger: readonly B3LedgerEvent[]): DerivedState => deriveMisconceptionState(key(), ledger, { policy: "P2" });
const view = (state: DerivedState) => ({ status: state.status, level: state.cycle.level, fail_closed: state.fail_closed });

const LEVEL: Record<string, number> = { active: 0, stale: 0, repairing: 1, resolved: 2 };

/** The state the full fold reports immediately after `seq`, or "active" before any step. */
function stateAt(state: DerivedState, seq: number): { status: string; level: number } {
  let status = "active";
  let level = 0;
  for (const step of state.steps) {
    if (step.seq > seq) break;
    status = step.after;
    level = step.cycle_after;
  }
  return { status, level };
}

describe("property 1: permutation invariance", () => {
  it("never depends on array order", () => {
    const rand = mulberry32(SEED);
    let runs = 0;
    for (const scenario of SCENARIOS) {
      const ledger = scenario.build();
      const expected = view(fold(ledger));
      for (let run = 0; run < RUNS; run += 1) {
        expect(view(fold(shuffled(rand, ledger))), `${scenario.id} run ${run}`).toEqual(expected);
        runs += 1;
      }
    }
    expect(runs).toBe(SCENARIOS.length * RUNS);
  });
});

describe("property 2: duplicate injection is idempotent", () => {
  /**
   * A duplicate is a *replay*: the same event_id and payload written again at a
   * later position. The fold keeps the earliest occurrence, so the replay is
   * dropped and nothing moves.
   *
   * A copy inserted *before* the original cannot be invariant: `seq` is the
   * ordering authority, so moving an event earlier genuinely reorders the
   * history. That case is not a replay; it is detected as a duplicate id and
   * the earliest copy wins deterministically, which is asserted separately.
   */
  it("ignores a replayed copy of an event with the same payload", () => {
    const rand = mulberry32(SEED + 1);
    let runs = 0;
    for (const scenario of SCENARIOS) {
      const ledger = scenario.build();
      const expected = view(fold(ledger));
      for (let run = 0; run < RUNS; run += 1) {
        const original = pick(rand, ledger);
        const copy = { ...original, seq: original.seq + 1 + randInt(rand, 10) / 10 };
        expect(view(fold([...ledger, copy])), `${scenario.id} run ${run} replay of ${original.event_id}`).toEqual(expected);
        runs += 1;
      }
    }
    expect(runs).toBe(SCENARIOS.length * RUNS);
  });

  it("picks the earliest occurrence deterministically when a copy precedes the original", () => {
    const rand = mulberry32(SEED + 11);
    for (const scenario of SCENARIOS) {
      const ledger = scenario.build();
      for (let run = 0; run < RUNS; run += 1) {
        const original = pick(rand, ledger);
        const copy = { ...original, seq: original.seq - 0.5 };
        const withCopy = [...ledger, copy];
        const first = view(fold(withCopy));
        expect(view(fold(shuffled(rand, withCopy))), `${scenario.id} run ${run}`).toEqual(first);
      }
    }
  });
});

describe("property 3: a foreign identity cannot change anything", () => {
  it("ignores another learner, course, concept or misconception", () => {
    const rand = mulberry32(SEED + 2);
    const foreign: Array<Partial<ReturnType<typeof key>>> = [
      { learner_id: "learner_other" },
      { course_id: "course_other" },
      { concept_id: "concept_other" },
      { misconception_id: "M_OTHER" },
    ];
    let runs = 0;
    for (const scenario of SCENARIOS) {
      const ledger = scenario.build();
      const expected = view(fold(ledger));
      for (let run = 0; run < RUNS; run += 1) {
        const base = pick(rand, ledger);
        const added = event({
          seq: ledger.length + 1,
          event_id: `evt_foreign_${run}`,
          attempt_id: `foreign_${run}`,
          question_id: "q_foreign",
          verdict: base.diagnosis?.verdict ?? "correct_understanding",
          key: key(pick(rand, foreign)),
        });
        expect(view(fold(insertAtRank(rand, ledger, added))), `${scenario.id} run ${run}`).toEqual(expected);
        runs += 1;
      }
    }
    expect(runs).toBe(SCENARIOS.length * RUNS);
  });
});

describe("property 4: an independent positive never lowers the status", () => {
  it("keeps or raises the level when a new-item positive is inserted anywhere", () => {
    const rand = mulberry32(SEED + 3);
    let runs = 0;
    for (const scenario of SCENARIOS) {
      const ledger = scenario.build();
      const before = fold(ledger);
      for (let run = 0; run < RUNS; run += 1) {
        const added = event({
          seq: ledger.length + 1,
          event_id: `evt_inserted_${run}`,
          attempt_id: `inserted_${run}`,
          question_id: `q_inserted_${run}`,
          verdict: "correct_understanding",
        });
        const after = fold(insertAtRank(rand, ledger, added));
        const label = `${scenario.id} run ${run}: ${before.status} -> ${after.status}`;
        if (before.status === "stale") {
          // The task book's rule: a stale record may only become repairing or
          // resolved. It may stay stale when a later manual status re-stamps it.
          expect(["stale", "repairing", "resolved"], label).toContain(after.status);
        } else {
          expect(LEVEL[after.status]!, label).toBeGreaterThanOrEqual(LEVEL[before.status]!);
        }
        runs += 1;
      }
    }
    expect(runs).toBe(SCENARIOS.length * RUNS);
  });
});

describe("property 5: prefix equivalence", () => {
  it("folding any prefix equals the full fold's state at that seq", () => {
    const rand = mulberry32(SEED + 4);
    let runs = 0;
    for (const scenario of SCENARIOS) {
      const ledger = scenario.build();
      const full = fold(ledger);
      // Corrections are retroactive, so the left fold runs over the effective
      // sequence; a raw prefix that drops a correction would instead ask
      // "what if the owner had never withdrawn that evidence", which is a
      // different ledger, not a prefix of this one.
      const ordered = effective(ledger);
      for (let run = 0; run < RUNS; run += 1) {
        const k = randInt(rand, ordered.length + 1);
        const prefix = ordered.slice(0, k);
        const lastSeq = k === 0 ? 0 : prefix[k - 1]!.seq;
        const expected = stateAt(full, lastSeq);
        const actual = fold(prefix);
        expect({ status: actual.status, level: actual.cycle.level }, `${scenario.id} run ${run} prefix ${k}`).toEqual(expected);
        runs += 1;
      }
    }
    expect(runs).toBe(SCENARIOS.length * RUNS);
  });
});

describe("explicit lifecycle cases (D2 / D3), asserting intermediate steps", () => {
  const positive = (seq: number, attempt: string, question: string) => (
    event({ seq, event_id: `evt_${attempt}`, attempt_id: attempt, question_id: question, verdict: "correct_understanding" })
  );
  const manual = (seq: number, status: "active" | "repairing" | "resolved" | "stale") => (
    event({ seq, event_id: `evt_manual_${seq}`, attempt_id: `manual_${seq}`, question_id: "q1", kind: "manual_status", manual_status: status, at_seq: seq })
  );

  it("resolved -> stale -> one correct walks through repairing, not back to resolved", () => {
    const derived = fold([positive(1, "a1", "q1"), positive(2, "a2", "q2"), manual(3, "stale"), positive(4, "a4", "q3")]);
    expect(derived.steps.map((step) => `${step.seq}:${step.before}->${step.after}`)).toEqual([
      "1:active->repairing",
      "2:repairing->resolved",
      "3:resolved->stale",
      "4:stale->repairing",
    ]);
    expect(derived.status).toBe("repairing");
    expect(derived.cycle.level).toBe(1);
  });

  it("manual resolved, then a correct: resolved is confirmed, not moved", () => {
    const derived = fold([manual(1, "resolved"), positive(2, "a1", "q1")]);
    expect(derived.steps.map((step) => `${step.seq}:${step.before}->${step.after}`)).toEqual([
      "1:active->resolved",
      "2:resolved->resolved",
    ]);
    expect(derived.status).toBe("resolved");
    expect(derived.steps[1]!.note).toMatch(/confirmation/);
  });

  it("a target negative after a manual resolved still reactivates", () => {
    const derived = fold([
      manual(1, "resolved"),
      event({ seq: 2, event_id: "evt_neg", attempt_id: "a2", question_id: "q2", verdict: "misconception_present" }),
    ]);
    expect(derived.steps.map((step) => `${step.seq}:${step.before}->${step.after}`)).toEqual([
      "1:active->resolved",
      "2:resolved->active",
    ]);
  });
});

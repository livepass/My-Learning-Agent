/**
 * E5.2-B2-R1 / B3 readiness — E02/E03: the P0-current and P0-linked replays.
 *
 * P0-current: production as it is. A B2 diagnosis is stored on the attempt, and
 * the ordinary evidence the adapter builds carries no `misconception_id`, so
 * `applyEvidenceToLinkedMisconception` returns false and the status never moves.
 *
 * P0-linked: the counterfactual. In an *offline copy* the same evidence gains
 * the verified `misconception_id` and is fed to the real production function.
 * The point is to see what the production rule would do — it maps a linked
 * incorrect/partial to `active` and a linked unguided correct to `repairing`,
 * and it can never produce `resolved` or `stale`.
 */

import { applyEvidenceToLinkedMisconception } from "../../apps/learning-agent/src/memory/learner/state-engine.js";
import type { LearnerProfile, LearningEvidence } from "../../apps/learning-agent/src/memory/learner/types.js";
import { evidence, misconception, profile, statusOf } from "./profile-fixture.js";
import type { MisconceptionStatus } from "./types.js";

export interface LinkedCase {
  id: string;
  title: string;
  ordinary: { result: "correct" | "partial" | "incorrect" | "unknown"; kind: LearningEvidence["kind"]; hint_level: 0 | 1 | 2 | 3; evaluator_confidence?: number };
  /** What the B2 diagnosis said for the same attempt. */
  diagnosis: "correct_understanding" | "misconception_present" | "partial_understanding" | "insufficient_evidence";
  initial: MisconceptionStatus;
}

export const LINKED_CASES: LinkedCase[] = [
  { id: "E03-1", title: "ordinary correct but the target misconception is present", ordinary: { result: "correct", kind: "application", hint_level: 0 }, diagnosis: "misconception_present", initial: "active" },
  { id: "E03-2", title: "ordinary incorrect but the target cognition is correct", ordinary: { result: "incorrect", kind: "application", hint_level: 0 }, diagnosis: "correct_understanding", initial: "active" },
  { id: "E03-3", title: "ordinary partial but the diagnosis is insufficient", ordinary: { result: "partial", kind: "application", hint_level: 0 }, diagnosis: "insufficient_evidence", initial: "active" },
  { id: "E03-4", title: "ordinary correct after a hint", ordinary: { result: "correct", kind: "guided_recall", hint_level: 2 }, diagnosis: "correct_understanding", initial: "active" },
  { id: "E03-5", title: "unrelated knowledge error after repair", ordinary: { result: "incorrect", kind: "application", hint_level: 0 }, diagnosis: "insufficient_evidence", initial: "resolved" },
  { id: "E03-6", title: "ordinary correct again after repair", ordinary: { result: "correct", kind: "application", hint_level: 0 }, diagnosis: "correct_understanding", initial: "resolved" },
  { id: "E03-7", title: "one of two misconceptions on the same concept", ordinary: { result: "correct", kind: "application", hint_level: 0 }, diagnosis: "correct_understanding", initial: "active" },
  { id: "E03-8", title: "a manual status then an old evidence replay", ordinary: { result: "correct", kind: "application", hint_level: 0 }, diagnosis: "correct_understanding", initial: "resolved" },
];

export interface LinkedResult {
  id: string;
  title: string;
  initial: MisconceptionStatus;
  p0_current: MisconceptionStatus;
  p0_linked: MisconceptionStatus;
  production_changed: boolean;
  /** The production rule's own report of whether it wrote anything. */
  wrote: boolean;
}

function buildProfile(initial: MisconceptionStatus, extra?: (p: LearnerProfile) => void): LearnerProfile {
  const base = profile({
    misconceptions: [misconception({ status: initial, evidence_ids: [] })],
    knowledge_states: [{
      concept_id: "concept_test",
      concept_name: "test concept",
      domain: "test",
      mastery: 0.5,
      confidence: 0.5,
      stability: 0.5,
      evidence_ids: [],
      origin: "derived",
      diagnosis: "",
      next_actions: [],
    }],
  });
  extra?.(base);
  return base;
}

/** Run one case through both the isolated and the linked path. */
export function runLinkedCase(testCase: LinkedCase, seq = 10): LinkedResult {
  // P0-current: no misconception link on the evidence.
  const currentProfile = buildProfile(testCase.initial);
  const plain = evidence({ evidence_id: `evd_${testCase.id}_current`, ...testCase.ordinary, evaluator_confidence: testCase.ordinary.evaluator_confidence ?? 0.8 });
  applyEvidenceToLinkedMisconception(currentProfile, plain, { eventSeq: seq });

  // P0-linked: the counterfactual link.
  const linkedProfile = buildProfile(testCase.initial);
  const linked = evidence({ evidence_id: `evd_${testCase.id}_linked`, ...testCase.ordinary, evaluator_confidence: testCase.ordinary.evaluator_confidence ?? 0.8, misconception_id: "M_TEST_01" });
  const wrote = applyEvidenceToLinkedMisconception(linkedProfile, linked, { eventSeq: seq });

  return {
    id: testCase.id,
    title: testCase.title,
    initial: testCase.initial,
    p0_current: statusOf(currentProfile.misconceptions)!,
    p0_linked: statusOf(linkedProfile.misconceptions)!,
    production_changed: statusOf(currentProfile.misconceptions) !== testCase.initial,
    wrote,
  };
}

/**
 * E03-8 detail: a manual status stamp outranks older evidence. The production
 * function yields to a manual status whose `at_seq` is not older than the
 * evidence's sequence.
 */
export function manualStampCase(): { withStamp: MisconceptionStatus; withoutStamp: MisconceptionStatus } {
  const mk = (withStamp: boolean) => {
    const p = buildProfile("resolved", (base) => {
      if (withStamp) base.misconceptions[0]!.manual = { status: { at_seq: 20, edit: 1 } };
    });
    applyEvidenceToLinkedMisconception(p, evidence({
      evidence_id: `evd_manual_${String(withStamp)}`,
      result: "incorrect",
      kind: "application",
      hint_level: 0,
      misconception_id: "M_TEST_01",
    }), { eventSeq: 10 });
    return statusOf(p.misconceptions)!;
  };
  return { withStamp: mk(true), withoutStamp: mk(false) };
}

/**
 * E03-7 detail: two misconceptions on one concept. A linked update must touch
 * exactly one of them.
 */
export function siblingMisconceptionCase(): { a: MisconceptionStatus; b: MisconceptionStatus } {
  const p = profile({
    misconceptions: [
      misconception({ misconception_id: "M_TEST_01", status: "active" }),
      misconception({ misconception_id: "M_TEST_02", status: "active", description: "sibling" }),
    ],
  });
  applyEvidenceToLinkedMisconception(p, evidence({
    evidence_id: "evd_sibling",
    result: "correct",
    kind: "application",
    hint_level: 0,
    misconception_id: "M_TEST_01",
  }), { eventSeq: 5 });
  return { a: statusOf(p.misconceptions, "M_TEST_01")!, b: statusOf(p.misconceptions, "M_TEST_02")! };
}

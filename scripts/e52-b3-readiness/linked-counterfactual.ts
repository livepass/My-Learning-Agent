/**
 * E5.2-B2-R1.1 / W3 — P0-linked uses the real production function.
 *
 * R1's machine had a hand-written P0-linked branch that imitated
 * `applyEvidenceToLinkedMisconception`, so the control arm and the real rule
 * could drift apart. This module removes the imitation: P0-linked here builds
 * an actual `LearningEvidence` and calls the production function, in `seq`
 * order (equivalent to `applyEvidenceTransitions`).
 *
 * What it demonstrates is why ordinary evidence linking cannot carry B3:
 *   - a resolved record is pulled back to `repairing` by an unrelated correct;
 *   - the production rule can never produce `resolved`;
 *   - a partial/incorrect link reactivates a resolved record regardless of
 *     whether the error was about the target misconception.
 */

import { applyEvidenceToLinkedMisconception } from "../../apps/learning-agent/src/memory/learner/state-engine.js";
import type { LearnerProfile } from "../../apps/learning-agent/src/memory/learner/types.js";
import { evidence, misconception, profile, statusOf } from "./profile-fixture.js";
import type { MisconceptionStatus } from "./machine.js";

export interface LinkedCase {
  id: string;
  title: string;
  /** Ordinary rubric outcome for the same attempt. */
  ordinary: { result: "correct" | "partial" | "incorrect" | "unknown"; kind: "application" | "guided_recall" | "exposure"; hint_level: 0 | 1 | 2 | 3 };
  /** What the B2 diagnosis said. */
  diagnosis: "correct_understanding" | "misconception_present" | "partial_understanding" | "insufficient_evidence";
  /** Where the record starts. `resolved`/`stale` are produced by a manual stamp. */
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
  wrote: boolean;
}

/**
 * Build the profile a production path would have.
 *
 * A `resolved`/`stale` record only exists through a manual stamp, so the fixture
 * stamps it exactly as `profile-updater.ts` would (field `status`, `at_seq`
 * before any evidence).
 */
function buildProfile(initial: MisconceptionStatus): LearnerProfile {
  const record = misconception({
    status: initial,
    evidence_ids: [],
    ...(initial === "resolved" || initial === "stale"
      ? { manual: { status: { at_seq: 0, edit: 1 } } }
      : {}),
  });
  return profile({
    misconceptions: [record],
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
}

/**
 * P0-current: the diagnosis never reaches the evidence. The profile is loaded,
 * nothing is linked, nothing changes.
 */
function runCurrent(testCase: LinkedCase): LinkedResult {
  const current = buildProfile(testCase.initial);
  const plain = evidence({
    evidence_id: `evd_${testCase.id}_current`,
    result: testCase.ordinary.result,
    kind: testCase.ordinary.kind,
    hint_level: testCase.ordinary.hint_level,
    evaluator_confidence: 0.8,
  });
  // No `misconception_id`: this is what `buildEvidenceFromAssessment` produces.
  applyEvidenceToLinkedMisconception(current, plain, { eventSeq: 10 });
  return {
    id: testCase.id,
    title: testCase.title,
    initial: testCase.initial,
    p0_current: statusOf(current.misconceptions)!,
    p0_linked: statusOf(current.misconceptions)!,
    wrote: false,
  };
}

/** P0-linked: the real production function with a verified link. */
export function runLinkedCase(testCase: LinkedCase, seq = 10): LinkedResult {
  const base = runCurrent(testCase);
  const linkedProfile = buildProfile(testCase.initial);
  const linked = evidence({
    evidence_id: `evd_${testCase.id}_linked`,
    result: testCase.ordinary.result,
    kind: testCase.ordinary.kind,
    hint_level: testCase.ordinary.hint_level,
    evaluator_confidence: 0.8,
    misconception_id: "M_TEST_01",
  });
  const wrote = applyEvidenceToLinkedMisconception(linkedProfile, linked, { eventSeq: seq });
  return { ...base, p0_linked: statusOf(linkedProfile.misconceptions)!, wrote };
}

/**
 * A manual status stamp outranks older evidence, and a newer event can still
 * overwrite it. Both branches use the production function.
 */
export function manualStampCase(): { stamped: MisconceptionStatus; unstamped: MisconceptionStatus; newer: MisconceptionStatus } {
  const mk = (stamp: number | null, eventSeq: number) => {
    const p = buildProfile("active");
    if (stamp !== null) {
      p.misconceptions[0]!.manual = { status: { at_seq: stamp, edit: 1 } };
      p.misconceptions[0]!.status = "resolved";
    }
    applyEvidenceToLinkedMisconception(p, evidence({
      evidence_id: `evd_manual_${String(stamp)}_${String(eventSeq)}`,
      result: "incorrect",
      kind: "application",
      hint_level: 0,
      misconception_id: "M_TEST_01",
    }), { eventSeq });
    return statusOf(p.misconceptions)!;
  };
  return {
    stamped: mk(20, 10),     // manual at seq 20, evidence at 10 -> manual wins
    unstamped: mk(null, 10), // no manual -> evidence applies
    newer: mk(10, 11),       // manual at 10, evidence at 11 -> evidence wins
  };
}

/** Two misconceptions on one concept: a linked update must touch exactly one. */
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

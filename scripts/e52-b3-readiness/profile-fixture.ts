/**
 * E5.2-B2-R1 / B3 readiness — offline profile fixtures.
 *
 * These build a real `LearnerProfile` shape so the prototype can call the
 * production `applyEvidenceToLinkedMisconception` and `projectLearnerKnowledge`
 * instead of re-implementing them. Nothing is written to a real data directory:
 * the profile is an in-memory object.
 */

import type { LearnerProfile, LearningEvidence, Misconception } from "../../apps/learning-agent/src/memory/learner/types.js";
import type { MisconceptionStatus } from "./machine.js";

const NOW = "2026-12-16T00:00:00.000Z";

export function misconception(overrides: Partial<Misconception> = {}): Misconception {
  return {
    misconception_id: "M_TEST_01",
    concept_id: "concept_test",
    description: "test misconception",
    status: "active",
    severity: 0.6,
    confidence: 0.7,
    first_seen_at: NOW,
    last_seen_at: NOW,
    evidence_ids: [],
    repair_strategy: "verify with a new question",
    ...overrides,
  };
}

export function profile(overrides: Partial<LearnerProfile> = {}): LearnerProfile {
  return {
    learner_id: "learner_test",
    version: 1,
    updated_at: NOW,
    goals: [],
    knowledge_states: [],
    misconceptions: [],
    preferences: {},
    profile_summary: "",
    ...overrides,
  } as LearnerProfile;
}

/** An ordinary rubric evidence record, as the production adapter builds one. */
export function evidence(overrides: Partial<LearningEvidence> & { evidence_id: string }): LearningEvidence {
  return {
    event_id: `evt_${overrides.evidence_id}`,
    learner_id: "learner_test",
    concept_id: "concept_test",
    occurred_at: NOW,
    kind: "application",
    result: "correct",
    hint_level: 0,
    evaluator: "rubric",
    evaluator_confidence: 0.8,
    ...overrides,
  } as LearningEvidence;
}

export function statusOf(items: Misconception[], id = "M_TEST_01"): MisconceptionStatus | undefined {
  return items.find((item) => item.misconception_id === id)?.status;
}

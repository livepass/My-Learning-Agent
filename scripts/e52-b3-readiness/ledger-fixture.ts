/**
 * E5.2-B2-R1.1 / W2 — builders for the B3 ledger used by scenarios and replays.
 *
 * Every event carries a full identity key, a `seq`, an `item_key` and a payload
 * digest. Scenarios therefore cannot accidentally rely on array order, and a
 * different learner or course is a different event, not a different array.
 */

import type { B3LedgerEvent, DiagnosisPayload, DiagnosisVerdict, HintSnapshot, MisconceptionKey } from "./machine.js";

export const LEARNER = "learner_1";
export const COURSE = "course_math";
export const CONCEPT = "concept_prob";
export const MISCONCEPTION = "M_PR_01";

export function key(overrides: Partial<MisconceptionKey> = {}): MisconceptionKey {
  return {
    learner_id: LEARNER,
    course_id: COURSE,
    concept_id: CONCEPT,
    misconception_id: MISCONCEPTION,
    ...overrides,
  };
}

/** A deterministic 64-hex digest, so tests do not depend on crypto. */
export function hex64(seed: string): string {
  const base = seed.split("").reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(16);
  return base.repeat(64).slice(0, 64);
}

export interface EventSpec {
  seq: number;
  event_id: string;
  attempt_id: string;
  question_id: string;
  question_version?: string;
  /** Defaults to `q:<question_id>`; `null` explicitly means "no fingerprint". */
  item_key?: string | null;
  hint?: HintSnapshot | null;
  verdict?: DiagnosisVerdict;
  kind?: "diagnosis" | "correction" | "manual_status";
  revokes_event_id?: string;
  manual_status?: B3LedgerEvent["manual_status"];
  at_seq?: number;
  occurred_at?: string;
  /** Identity overrides, to build a foreign event on purpose. */
  key?: MisconceptionKey;
  /** Payload overrides, to build a broken record on purpose. */
  payload?: Partial<DiagnosisPayload>;
  /** Override the digest, to build a duplicate id with different content. */
  payload_digest?: string;
}

const NO_HINT: HintSnapshot = { hint_level: 0, answer_revealed: false, exposure_ids: [] };

export function diagnosisPayload(spec: EventSpec): DiagnosisPayload {
  return {
    verdict: spec.verdict ?? "correct_understanding",
    plan_question_id: spec.question_id,
    plan_question_version: spec.question_version ?? "1",
    plan_misconception_id: (spec.key ?? key()).misconception_id,
    answer_sha256: hex64(`${spec.event_id}:${spec.question_id}`),
    material_conflict: false,
    unresolved_contradiction: false,
    revoked: false,
    ...spec.payload,
  };
}

export function event(spec: EventSpec): B3LedgerEvent {
  const identity = spec.key ?? key();
  const itemKey = spec.item_key === undefined ? `q:${spec.question_id}` : spec.item_key;
  const hint = spec.hint === undefined ? NO_HINT : spec.hint;
  const kind = spec.kind ?? "diagnosis";
  const payload = kind === "diagnosis" ? diagnosisPayload(spec) : undefined;
  return {
    seq: spec.seq,
    event_id: spec.event_id,
    attempt_id: spec.attempt_id,
    key: identity,
    question_id: spec.question_id,
    question_version: spec.question_version ?? "1",
    item_key: itemKey,
    occurred_at: spec.occurred_at ?? `2026-12-16T0${Math.min(spec.seq, 9)}:00:00.000Z`,
    hint,
    ...(payload ? { diagnosis: payload } : {}),
    kind,
    ...(spec.revokes_event_id ? { revokes_event_id: spec.revokes_event_id } : {}),
    ...(spec.manual_status ? { manual_status: spec.manual_status } : {}),
    ...(spec.at_seq === undefined ? {} : { at_seq: spec.at_seq }),
    // D1: the digest must cover every field a fold decision reads. When it only
    // covered {kind, verdict, itemKey, hint}, a duplicate id whose event pointed
    // at another question, version, attempt or identity key looked identical.
    payload_digest: spec.payload_digest ?? hex64(JSON.stringify({
      kind,
      key: [identity.learner_id, identity.course_id, identity.concept_id, identity.misconception_id],
      attempt_id: spec.attempt_id,
      question_id: spec.question_id,
      question_version: spec.question_version ?? "1",
      verdict: payload?.verdict ?? null,
      hint,
      item_key: itemKey,
    })),
  };
}

/** Build a sequence of events from concise specs, numbering seq from `start`. */
export function sequence(specs: Array<Omit<EventSpec, "seq"> & { seq?: number }>, start = 1): B3LedgerEvent[] {
  return specs.map((spec, index) => event({ seq: spec.seq ?? start + index, ...spec }));
}

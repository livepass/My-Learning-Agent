/**
 * E5.2-B2-R1.1 / W2 — the B3 ledger and the pure fold over it.
 *
 * R1's machine took `initial_status` and a hand-ordered array, which made three
 * defects possible: a `resolved` record with no history could be passed in, a
 * different learner's events could be folded in, and array order (not `seq`)
 * decided the outcome. This module removes all three structurally:
 *
 *   - state is derived from the misconception's creation, never seeded;
 *   - every event carries the four-part identity key and is filtered by it;
 *   - events are sorted by `seq` (the writer's monotonic counter), and array
 *     order and `occurred_at` never participate;
 *   - corrections are applied by removing the revoked events and refolding,
 *     never by patching the result.
 *
 * It mirrors the production projection (`memory/learner/projection.ts`): reset
 * to active, replay in `seq` order, yield to a manual status stamp.
 */

import { qualifyMisconceptionEvidence } from "./qualify.js";
import type { QualifiedEvidence } from "./types.js";

export type MisconceptionStatus = "active" | "repairing" | "resolved" | "stale";

/** The identity of one misconception record. Every event must match all four. */
export interface MisconceptionKey {
  learner_id: string;
  course_id: string;
  concept_id: string;
  misconception_id: string;
}

export type DiagnosisVerdict =
  | "correct_understanding"
  | "misconception_present"
  | "partial_understanding"
  | "insufficient_evidence";

/** Server hint snapshot. `null` means the record has none — not "no help". */
export interface HintSnapshot {
  hint_level: 0 | 1 | 2 | 3;
  answer_revealed: boolean;
  exposure_ids: string[];
}

export interface DiagnosisPayload {
  verdict: DiagnosisVerdict;
  /** The frozen plan this diagnosis was derived under. */
  plan_question_id: string;
  plan_question_version: string;
  plan_misconception_id: string;
  /** Hash of the answer the diagnosis was derived from. */
  answer_sha256: string;
  /** Whether any group carried a material conflict. */
  material_conflict: boolean;
  /** Whether an indicator carried an unresolved contradiction. */
  unresolved_contradiction: boolean;
  /** Whether a correction withdrew the diagnosis behind this event. */
  revoked: boolean;
}

export interface B3LedgerEvent {
  /** Monotonic position in the owner's ledger. The only ordering authority. */
  seq: number;
  event_id: string;
  attempt_id: string;
  key: MisconceptionKey;
  question_id: string;
  question_version: string;
  /**
   * Identity of the *item*: any version of one question, or a different
   * question with the same normalised prompt, shares an item_key. `null` means
   * no content fingerprint was available; a P2 second positive then fails
   * closed because "different item" cannot be proven.
   */
  item_key: string | null;
  occurred_at: string;
  hint: HintSnapshot | null;
  diagnosis?: DiagnosisPayload;
  kind: "diagnosis" | "correction" | "manual_status";
  /** For `correction`: the event it withdraws. */
  revokes_event_id?: string;
  /** For `manual_status`: the status the owner set. */
  manual_status?: MisconceptionStatus;
  /** For `manual_status`: the ledger position the owner had observed. */
  at_seq?: number;
  /** A payload digest, so a duplicate id with different content is detectable. */
  payload_digest: string;
}

export type PolicyName = "P0-current" | "P1" | "P2" | "P3";

/** Reverse-evidence handling. `reset` and `cycle` are the same behaviour. */
export type CycleMode = "cumulative" | "cycle";

export interface RepairCycle {
  /** Independent positives in the current cycle, one per item_key. */
  independent_positives: Array<{ event_id: string; attempt_id: string; item_key: string; seq: number }>;
  /** The negative that started this cycle, if one did. */
  started_by: { event_id: string; seq: number } | null;
  /** Whether a transfer positive has been observed (never true in this data model). */
  transfer_verified: boolean;
  /** 0 = no positives, 1 = one item, 2 = two distinct items, 3 = plus transfer. */
  level: 0 | 1 | 2 | 3;
}

export interface FoldStep {
  seq: number;
  event_id: string;
  attempt_id: string;
  class: QualifiedEvidence["class"];
  before: MisconceptionStatus;
  after: MisconceptionStatus;
  cycle_before: 0 | 1 | 2 | 3;
  cycle_after: 0 | 1 | 2 | 3;
  note: string;
}

export interface IgnoredEvent {
  event_id: string;
  seq: number;
  reason: string;
}

export interface IntegrityError {
  event_id: string;
  seq: number;
  code: "DUPLICATE_ID_DIFFERENT_PAYLOAD" | "DUPLICATE_SEQ" | "CORRECTION_UNKNOWN_EVENT" | "MISSING_ITEM_KEY";
  detail: string;
}

export interface DerivedState {
  key: MisconceptionKey;
  policy: PolicyName;
  mode: CycleMode;
  status: MisconceptionStatus;
  cycle: RepairCycle;
  steps: FoldStep[];
  ignored: IgnoredEvent[];
  integrity_errors: IntegrityError[];
  /** True when the fold stopped advancing because of an integrity error. */
  fail_closed: boolean;
  rule: string;
}

export interface DeriveOptions {
  policy: PolicyName;
  mode?: CycleMode;
  /**
   * Server-issued item fingerprints, when the caller has them. Absent entries
   * fall back to the event's own `item_key`; a `null` there fails P2 closed.
   */
  itemFingerprint?: (question_id: string, question_version: string) => string | null;
}

const RULES: Record<PolicyName, string> = {
  "P0-current": "B2 stays isolated: a diagnosis never changes the misconception status.",
  P1: "One eligible independent positive closes the misconception (unsafe control).",
  P2: "Two eligible independent positives on distinct items, with no target negative in between, close it.",
  P3: "P2 plus a trusted transfer positive. Transfer is not provable from current fields.",
};

function keyOf(event: B3LedgerEvent): string {
  return [event.key.learner_id, event.key.course_id, event.key.concept_id, event.key.misconception_id].join("\u0000");
}

function sameKey(a: MisconceptionKey, b: MisconceptionKey): boolean {
  return a.learner_id === b.learner_id
    && a.course_id === b.course_id
    && a.concept_id === b.concept_id
    && a.misconception_id === b.misconception_id;
}

function emptyCycle(): RepairCycle {
  return { independent_positives: [], started_by: null, transfer_verified: false, level: 0 };
}

function levelOf(cycle: RepairCycle): 0 | 1 | 2 | 3 {
  const items = new Set(cycle.independent_positives.map((item) => item.item_key));
  if (items.size >= 2) return cycle.transfer_verified ? 3 : 2;
  if (items.size === 1) return 1;
  return 0;
}

function withLevel(cycle: RepairCycle): RepairCycle {
  return { ...cycle, level: levelOf(cycle) };
}

/**
 * Collapse duplicate `event_id`s. The first occurrence by `seq` wins; a later
 * one with a different payload is an integrity error, not a silent overwrite.
 */
function dedupeByIdentity(events: readonly B3LedgerEvent[]): {
  kept: B3LedgerEvent[];
  errors: IntegrityError[];
  duplicates: Array<{ event_id: string; seq: number }>;
} {
  const byId = new Map<string, B3LedgerEvent>();
  const errors: IntegrityError[] = [];
  const duplicates: Array<{ event_id: string; seq: number }> = [];
  for (const event of [...events].sort((a, b) => a.seq - b.seq)) {
    const existing = byId.get(event.event_id);
    if (!existing) {
      byId.set(event.event_id, event);
      continue;
    }
    duplicates.push({ event_id: event.event_id, seq: event.seq });
    if (existing.payload_digest !== event.payload_digest) {
      errors.push({
        event_id: event.event_id,
        seq: event.seq,
        code: "DUPLICATE_ID_DIFFERENT_PAYLOAD",
        detail: `seq ${existing.seq} and ${event.seq} share an id with different payloads`,
      });
    }
  }
  return { kept: [...byId.values()].sort((a, b) => a.seq - b.seq), errors, duplicates };
}

/** The same attempt appearing twice: only the smallest seq is the real event. */
function dedupeByAttempt(events: readonly B3LedgerEvent[]): { kept: B3LedgerEvent[]; ignored: IgnoredEvent[] } {
  const byAttempt = new Map<string, B3LedgerEvent>();
  const ignored: IgnoredEvent[] = [];
  for (const event of events) {
    if (event.kind !== "diagnosis") {
      continue;
    }
    const existing = byAttempt.get(event.attempt_id);
    if (!existing) {
      byAttempt.set(event.attempt_id, event);
      continue;
    }
    const loser = existing.seq <= event.seq ? event : existing;
    if (loser === existing) byAttempt.set(event.attempt_id, event);
    ignored.push({
      event_id: loser.event_id,
      seq: loser.seq,
      reason: `attempt ${event.attempt_id} already has event ${(loser === existing ? event : existing).event_id} at an earlier seq`,
    });
  }
  const nonDiagnosis = events.filter((event) => event.kind !== "diagnosis");
  return { kept: [...byAttempt.values(), ...nonDiagnosis].sort((a, b) => a.seq - b.seq), ignored };
}

/**
 * Remove revoked events; the fold then restarts from creation.
 *
 * A correction beyond the fail-closed boundary cannot apply: it would rewrite
 * the history the fold already refused to advance past (D1). Such corrections
 * are reported as ignored instead of silently rewriting the frozen state.
 */
function applyCorrections(
  events: readonly B3LedgerEvent[],
  errors: IntegrityError[],
  boundary: number,
  ignored: IgnoredEvent[],
): B3LedgerEvent[] {
  const known = new Set(events.map((event) => event.event_id));
  const revoked = new Set<string>();
  for (const event of events) {
    if (event.kind !== "correction") continue;
    if (event.seq > boundary) {
      ignored.push({ event_id: event.event_id, seq: event.seq, reason: `fail-closed after integrity error at seq ${boundary}` });
      continue;
    }
    const target = event.revokes_event_id;
    if (!target || !known.has(target)) {
      errors.push({
        event_id: event.event_id,
        seq: event.seq,
        code: "CORRECTION_UNKNOWN_EVENT",
        detail: `correction names ${String(target)}, which is not in the ledger`,
      });
      continue;
    }
    revoked.add(target);
  }
  return events.filter((event) => !revoked.has(event.event_id) || event.kind === "correction");
}

function firstErrorSeq(errors: readonly IntegrityError[]): number {
  return errors.length === 0 ? Number.POSITIVE_INFINITY : Math.min(...errors.map((error) => error.seq));
}

/** Resolve an event's item key, preferring a server fingerprint when supplied. */
function itemKeyFor(event: B3LedgerEvent, options: DeriveOptions): string | null {
  const supplied = options.itemFingerprint?.(event.question_id, event.question_version);
  if (supplied) return supplied;
  return event.item_key;
}

/**
 * Fold the whole ledger for one misconception into a status.
 *
 * P0-current folds nothing: it reports `active` plus the events it ignored, so
 * the isolation baseline is visible rather than implied.
 */
export function deriveMisconceptionState(
  key: MisconceptionKey,
  ledger: readonly B3LedgerEvent[],
  options: DeriveOptions,
): DerivedState {
  const mode: CycleMode = options.mode ?? "cycle";
  const ignored: IgnoredEvent[] = [];
  const integrity_errors: IntegrityError[] = [];
  const steps: FoldStep[] = [];

  // 1. identity filter ------------------------------------------------------
  const own = ledger.filter((event) => {
    if (sameKey(event.key, key)) return true;
    ignored.push({ event_id: event.event_id, seq: event.seq, reason: `identity ${keyOf(event)} does not match ${keyOf({ ...event, key })}` });
    return false;
  });

  // 2. idempotent dedupe ----------------------------------------------------
  const deduped = dedupeByIdentity(own);
  integrity_errors.push(...deduped.errors);
  for (const duplicate of deduped.duplicates) {
    ignored.push({ event_id: duplicate.event_id, seq: duplicate.seq, reason: "duplicate event id: only the first occurrence is counted" });
  }

  // 3. one diagnosis per attempt -------------------------------------------
  const byAttempt = dedupeByAttempt(deduped.kept);
  ignored.push(...byAttempt.ignored);

  // 4. corrections ---------------------------------------------------------
  // A correction beyond an already-detected error cannot apply (D1): it would
  // rewrite history the fold has refused to advance past.
  const boundaryBeforeCorrections = firstErrorSeq(integrity_errors);
  const effective = applyCorrections(byAttempt.kept, integrity_errors, boundaryBeforeCorrections, ignored);

  // D1: the first integrity error freezes the fold. Status is the value derived
  // from the events strictly before that seq; everything at or after it is
  // ignored rather than folded, so a broken record cannot be partly trusted.
  const boundary = firstErrorSeq(integrity_errors);
  const failClosed = boundary !== Number.POSITIVE_INFINITY;

  // 5. order by seq ---------------------------------------------------------
  const ordered = [...effective].sort((a, b) => a.seq - b.seq);

  // 6. fold ----------------------------------------------------------------
  let status: MisconceptionStatus = "active";
  let cycle = emptyCycle();
  let manual: { status: MisconceptionStatus; at_seq: number } | null = null;

  for (const event of ordered) {
    if (event.seq >= boundary) {
      if (!ignored.some((item) => item.event_id === event.event_id)) {
        ignored.push({ event_id: event.event_id, seq: event.seq, reason: `fail-closed after integrity error at seq ${boundary}` });
      }
      continue;
    }
    if (event.kind === "correction") {
      // Corrections were already applied by removal; they never transition.
      continue;
    }
    if (event.kind === "manual_status") {
      const at = typeof event.at_seq === "number" ? event.at_seq : event.seq;
      if (!manual || at >= manual.at_seq) {
        manual = { status: event.manual_status ?? status, at_seq: at };
        const before = status;
        const cycleBefore = cycle.level;
        status = manual.status;
        // D2: a manual status is the owner starting over. The old cycle is
        // discarded and the manual event becomes the cycle's start, so one
        // correct afterwards cannot complete a sequence the owner just reset.
        cycle = withLevel({ independent_positives: [], started_by: { event_id: event.event_id, seq: event.seq }, transfer_verified: false, level: 0 });
        steps.push({
          seq: event.seq, event_id: event.event_id, attempt_id: event.attempt_id, class: "invalid",
          before, after: status, cycle_before: cycleBefore, cycle_after: cycle.level,
          note: `manual status set to ${status} at seq ${at}; cycle cleared`,
        });
      }
      continue;
    }

    const diagnosis = event.diagnosis;
    if (!diagnosis) {
      ignored.push({ event_id: event.event_id, seq: event.seq, reason: "diagnosis event without a payload" });
      continue;
    }
    // A manual status observed at or beyond this event's position wins.
    if (manual && event.seq <= manual.at_seq) {
      ignored.push({ event_id: event.event_id, seq: event.seq, reason: `manual status at seq ${manual.at_seq} already observed this event` });
      continue;
    }

    const qualified = qualifyMisconceptionEvidence({
      key,
      question_id: event.question_id,
      question_version: event.question_version,
      attempt_id: event.attempt_id,
      hint: event.hint,
      diagnosis,
      item_key: itemKeyFor(event, options),
    });

    if (options.policy === "P0-current") {
      ignored.push({ event_id: event.event_id, seq: event.seq, reason: `isolated (P0-current); would have been ${qualified.class}` });
      continue;
    }

    if (qualified.class === "invalid" || qualified.class === "conflicting") {
      // A broken or contradictory record may not advance, but it also may not be
      // silently dropped: it is recorded as ignored with its reason.
      ignored.push({ event_id: event.event_id, seq: event.seq, reason: qualified.reason });
      continue;
    }

    const before = status;
    const cycleBefore = cycle.level;
    let note = "";

    if (qualified.class === "insufficient") {
      note = "insufficient evidence: no state change";
    } else if (qualified.class === "partial") {
      note = "partial understanding: paused, cycle kept";
    } else if (qualified.class === "eligible_negative") {
      status = "active";
      // `cumulative` is the unsafe control: it keeps the positives a negative
      // would otherwise clear. `cycle` (the recommended mode) restarts the
      // period, so a later positive has to be earned again.
      const carried = mode === "cumulative" ? cycle.independent_positives : [];
      cycle = withLevel({ independent_positives: carried, started_by: { event_id: event.event_id, seq: event.seq }, transfer_verified: false, level: 0 });
      note = mode === "cumulative"
        ? "target misconception: active, positives carried (cumulative control)"
        : "target misconception: active, cycle restarted";
    } else if (qualified.class === "exposure") {
      // Revealed answer: exposure only. Production maps it to an exposure
      // evidence with zero mastery weight, so it cannot even enter repairing.
      note = "answer revealed: exposure, no state change";
    } else if (qualified.class === "eligible_guided_positive") {
      // D4: a guided correct shows teaching is making progress, not that the
      // learner repaired the misconception unaided. Its entry condition into
      // `repairing` is the same as everywhere else — a qualified independent
      // correct — so a guided positive never changes the status.
      note = "guided positive: teaching progress, no state change";
    } else if (qualified.class === "eligible_independent_positive") {
      if (qualified.counts === false) {
        note = `independent positive not counted: ${qualified.reason}`;
      } else {
        const item = qualified.item_key;
        // Without a fingerprint the first positive still counts (the record is
        // no longer untouched), but a *second* one cannot be proven distinct, so
        // P2 fails closed rather than closing on two possibly-identical items.
        const unknownItem = item === null;
        const fallback = `unknown:${event.event_id}`;
        if (unknownItem && cycle.independent_positives.length > 0) {
          note = "no item fingerprint: a second distinct item cannot be proven (P2 fails closed)";
        } else if (cycle.independent_positives.some((entry) => entry.item_key === (unknownItem ? fallback : item))) {
          note = "this item already counted in the cycle: not a second observation";
        } else {
          cycle = withLevel({
            ...cycle,
            independent_positives: [...cycle.independent_positives, { event_id: event.event_id, attempt_id: event.attempt_id, item_key: unknownItem ? fallback : item, seq: event.seq }],
          });
          if (status === "resolved") {
            // D3: once resolved, only a target negative or a manual status may
            // move the record. A further independent correct is corroboration,
            // so it is recorded in the cycle but the status stays resolved.
            note = "confirmation: independent positive after resolution, status unchanged";
          } else if (options.policy === "P1") {
            status = "resolved";
            note = "one independent positive -> resolved (P1)";
          } else if (options.policy === "P2") {
            if (cycle.level >= 2) {
              status = "resolved";
              note = `two distinct items -> resolved (P2, ${cycle.independent_positives.length})`;
            } else {
              status = "repairing";
              note = "first independent positive -> repairing";
            }
          } else {
            // P3 never resolves: there is no transfer signal to satisfy it.
            status = "repairing";
            note = "P3: transfer not verifiable, cannot resolve";
          }
        }
      }
    }

    steps.push({
      seq: event.seq, event_id: event.event_id, attempt_id: event.attempt_id, class: qualified.class,
      before, after: status, cycle_before: cycleBefore, cycle_after: cycle.level, note,
    });
  }

  return {
    key,
    policy: options.policy,
    mode,
    status,
    cycle,
    steps,
    ignored,
    integrity_errors,
    fail_closed: failClosed,
    rule: RULES[options.policy],
  };
}

export function p3Producible(): { producible: false; reason: string } {
  return { producible: false, reason: "No trusted transfer source exists in the current data model, so P3 cannot resolve anything in production." };
}

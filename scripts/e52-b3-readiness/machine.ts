/**
 * E5.2-B2-R1 / B3 readiness — the offline state machine and the policies.
 *
 * The machine consumes qualified diagnoses and produces a misconception status
 * drawn from the four existing states. It never invents a fifth: verification
 * progress lives in a derived `RepairCycle`, which is bookkeeping, not state.
 *
 * Reverse-evidence policy is a parameter (`CycleMode`) so H03 can compare the
 * three candidate rules on the same scenarios instead of arguing about them.
 */

import type {
  DiagnosisInput,
  MisconceptionStatus,
  PolicyName,
  QualifiedEvidence,
  RepairCycle,
} from "./types.js";
import { distinctItem } from "./qualify.js";

/**
 * How a negative affects the accumulated positives (H03).
 *
 * - `cumulative`: positives are never forgotten; a negative only blocks the
 *   transition that would have been made on its own.
 * - `reset`: any negative clears the cycle.
 * - `cycle` (recommended): a negative resets the cycle only when it is a
 *   *material* target negative; partial and insufficient evidence pause the
 *   cycle without erasing it, and an unrelated error never touches it.
 */
export type CycleMode = "cumulative" | "reset" | "cycle";

export interface MachineInput {
  policy: PolicyName;
  mode: CycleMode;
  misconception_id: string;
  concept_id: string;
  initial_status: MisconceptionStatus;
  initial_cycle?: RepairCycle | null;
  /** The sequence of qualified diagnoses, in occurrence order. */
  observations: Array<{ at: string; attempt_id: string; question_id: string; question_version: string; verdict: DiagnosisInput["verdict"]; qualified: QualifiedEvidence }>;
}

export interface MachineStep {
  at: string;
  attempt_id: string;
  class: string;
  before: MisconceptionStatus;
  after: MisconceptionStatus;
  cycle_before: number;
  cycle_after: number;
  note: string;
}

export interface MachineResult {
  policy: PolicyName;
  mode: CycleMode;
  final_status: MisconceptionStatus;
  final_cycle: RepairCycle;
  steps: MachineStep[];
  /** Human-readable statement of the rule the policy applied. */
  rule: string;
}

function emptyCycle(misconception_id: string, concept_id: string): RepairCycle {
  return { misconception_id, concept_id, independent_positives: [], last_reset: null, transfer_verified: false, level: 0 };
}

function cloneCycle(cycle: RepairCycle): RepairCycle {
  return {
    ...cycle,
    independent_positives: cycle.independent_positives.map((item) => ({ ...item })),
    last_reset: cycle.last_reset ? { ...cycle.last_reset } : null,
  };
}

function levelFor(cycle: RepairCycle): 0 | 1 | 2 | 3 {
  if (cycle.independent_positives.length >= 2) return cycle.transfer_verified ? 3 : 2;
  if (cycle.independent_positives.length === 1) return 1;
  return 0;
}

function addPositive(cycle: RepairCycle, observation: MachineInput["observations"][number]): RepairCycle {
  const next = cloneCycle(cycle);
  // One positive per item: a second positive on the same item is not a second
  // independent observation.
  const already = next.independent_positives.some((item) => (
    !distinctItem(item, { question_id: observation.question_id, question_version: observation.question_version })
  ));
  if (!already) {
    next.independent_positives.push({
      attempt_id: observation.attempt_id,
      question_id: observation.question_id,
      question_version: observation.question_version,
      at: observation.at,
    });
  }
  next.level = levelFor(next);
  return next;
}

/** Apply a negative according to the cycle mode. */
function applyNegative(cycle: RepairCycle, observation: MachineInput["observations"][number], mode: CycleMode): { cycle: RepairCycle; note: string } {
  const verdict = observation.verdict;
  if (verdict !== "misconception_present") {
    // partial / insufficient: pause, never erase. Both keep the cycle so a later
    // positive still counts; the difference is only in what they permit.
    return { cycle, note: `${verdict}: cycle paused, not reset` };
  }
  if (mode === "cumulative") {
    return { cycle, note: "target misconception: cycle kept (cumulative mode)" };
  }
  const next = cloneCycle(cycle);
  next.independent_positives = [];
  next.transfer_verified = false;
  next.level = 0;
  next.last_reset = { reason: "target misconception observed", at: observation.at, attempt_id: observation.attempt_id };
  return { cycle: next, note: mode === "reset" ? "target misconception: cycle cleared" : "target misconception: cycle restarted" };
}

const RULES: Record<PolicyName, string> = {
  "P0-current": "B2 stays isolated: a diagnosis never changes the misconception status.",
  "P0-linked": "The diagnosis is attached as ordinary linked evidence and the production applyEvidenceToLinkedMisconception decides.",
  P1: "One eligible independent positive closes the misconception (control policy, not a production default).",
  P2: "Two eligible independent positives on distinct items, with no target negative in between, close it; one enters repairing.",
  P3: "P2 plus a trusted transfer positive. Transfer is not provable from current fields, so P3 cannot run in production.",
};

export function runMachine(input: MachineInput): MachineResult {
  let status = input.initial_status;
  let cycle = input.initial_cycle ? cloneCycle(input.initial_cycle) : emptyCycle(input.misconception_id, input.concept_id);
  const steps: MachineStep[] = [];

  for (const observation of input.observations) {
    const before = status;
    const cycleBefore = cycle.level;
    const q = observation.qualified;
    let note = "";

    // P0-current: the isolation baseline. Nothing moves, but the record of what
    // *would* have happened is not kept either — that is what "isolated" means.
    if (input.policy === "P0-current") {
      note = "isolated: diagnosis ignored";
      steps.push({ at: observation.at, attempt_id: observation.attempt_id, class: q.class, before, after: status, cycle_before: cycleBefore, cycle_after: cycle.level, note });
      continue;
    }

    // P0-linked: mirror the production rule exactly, using only eligible
    // negative/positive evidence and the hint/confidence gates the production
    // function applies. The production rule maps a linked incorrect/partial to
    // `active` and an unguided reliable correct to `repairing` — never resolved.
    if (input.policy === "P0-linked") {
      if (q.class === "invalid" || q.class === "conflicting") {
        note = "ineligible: no state change";
      } else if (observation.verdict === "misconception_present") {
        status = "active";
        note = "linked target misconception -> active";
      } else if (observation.verdict === "partial_understanding") {
        status = "active";
        note = "linked partial -> active";
      } else if (observation.verdict === "correct_understanding" && q.independent) {
        status = "repairing";
        note = "linked unguided correct -> repairing (never resolved by this rule)";
      } else {
        note = "linked but guided/insufficient: no status change";
      }
      steps.push({ at: observation.at, attempt_id: observation.attempt_id, class: q.class, before, after: status, cycle_before: cycleBefore, cycle_after: cycle.level, note });
      continue;
    }

    // P1 / P2 / P3.
    if (q.class === "invalid" || q.class === "conflicting") {
      note = "ineligible: no state change";
    } else if (q.class === "insufficient") {
      note = "insufficient evidence: no state change";
    } else if (q.class === "partial") {
      const applied = applyNegative(cycle, observation, input.mode);
      cycle = applied.cycle;
      note = applied.note;
    } else if (q.class === "eligible_negative") {
      const applied = applyNegative(cycle, observation, input.mode);
      cycle = applied.cycle;
      if (status === "repairing" || status === "resolved" || status === "stale") status = "active";
      note = applied.note;
    } else if (q.class === "eligible_guided_positive") {
      // Guided positives are teaching progress only: they may move an active
      // misconception into repairing, but never resolve it.
      if (status === "active") {
        status = "repairing";
        note = "guided positive -> repairing (teaching progress only)";
      } else {
        note = "guided positive: no further change";
      }
    } else if (q.class === "eligible_independent_positive") {
      if (q.advances) {
        cycle = addPositive(cycle, observation);
        if (input.policy === "P1") {
          status = "resolved";
          note = "one independent positive -> resolved (P1)";
        } else if (input.policy === "P2") {
          if (cycle.independent_positives.length >= 2) {
            status = "resolved";
            note = `two distinct-item independent positives -> resolved (P2, ${cycle.independent_positives.length})`;
          } else {
            status = "repairing";
            note = "first independent positive -> repairing";
          }
        } else {
          // P3
          const needed = cycle.transfer_verified ? 1 : 2;
          if (cycle.independent_positives.length >= 2 && cycle.transfer_verified) {
            status = "resolved";
            note = "P2 sequence plus verified transfer -> resolved (P3)";
          } else if (cycle.independent_positives.length >= 1) {
            status = "repairing";
            note = `P3: ${cycle.independent_positives.length} independent positive(s), transfer not verified (needs ${needed}) -> repairing`;
          }
        }
      } else {
        note = `independent positive not counted: ${q.reason}`;
      }
    }

    steps.push({ at: observation.at, attempt_id: observation.attempt_id, class: q.class, before, after: status, cycle_before: cycleBefore, cycle_after: cycle.level, note });
  }

  return {
    policy: input.policy,
    mode: input.mode,
    final_status: status,
    final_cycle: cycle,
    steps,
    rule: RULES[input.policy],
  };
}

/** P3 can never resolve anything without a transfer signal; expose that as data. */
export function p3Producible(): { producible: false; reason: string } {
  return { producible: false, reason: "No trusted transfer source exists in the current data model, so P3 cannot be a production policy yet." };
}

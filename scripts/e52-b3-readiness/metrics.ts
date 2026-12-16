/**
 * E5.2-B2-R1 / B3 readiness — stage K: policy metrics over the scenario set.
 *
 * The counts are computed from the fixed scenario catalogue and the risk replay,
 * not chosen. Every rate reports its denominator and the data type (synthetic
 * scenario vs real diagnosis), because the two must never be read as one number.
 */

import { SCENARIOS, runScenario } from "./scenarios.js";
import type { PolicyName } from "./types.js";

export interface PolicyMetrics {
  policy: PolicyName;
  /** Scenarios (synthetic) where a constraint was violated. */
  constraint_violations: { synthetic: { total: number; violated: number } };
  /** Safety: how often a single correct closes a misconception. */
  single_positive_resolutions: number;
  /** Safety: how often a guided/answer-revealed positive closes it. */
  guided_positive_resolutions: number;
  /** Safety: how often a target negative fails to prevent resolution. */
  resolved_despite_negative: number;
  /** Safety: how often an unrelated/insufficient observation reactivates. */
  unrelated_reactivations: number;
  /** Usability: qualified repair sequences that did close. */
  qualified_closures: number;
  /** Usability: qualified repair sequences that did not close. */
  qualified_non_closures: number;
  /** Efficiency: observations needed to close, averaged over closed sequences. */
  mean_observations_to_close: number | null;
  /** Determinism: re-running every scenario gives the same result. */
  replay_deterministic: boolean;
}

const POLICIES: PolicyName[] = ["P0-current", "P0-linked", "P1", "P2", "P3"];

export function computePolicyMetrics(): PolicyMetrics[] {
  return POLICIES.map((policy) => {
    let violated = 0;
    let singlePositive = 0;
    let guidedPositive = 0;
    let resolvedDespiteNegative = 0;
    let unrelatedReactivation = 0;
    let qualifiedClosures = 0;
    let qualifiedNonClosures = 0;
    let observationsToClose = 0;
    let closedCount = 0;

    for (const scenario of SCENARIOS) {
      const run = runScenario(scenario);
      const result = run.policies[policy]!;
      if (!result.constraints_ok) violated += 1;

      // Re-run to inspect steps: the machine is deterministic, so the second
      // run is the same run.
      const observations = scenario.attempts;
      const positives = observations.filter((attempt) => attempt.verdict === "correct_understanding" && attempt.hint?.hint_level !== 2 && attempt.hint?.hint_level !== 3 && attempt.hint !== null);
      const guided = observations.filter((attempt) => attempt.verdict === "correct_understanding" && (attempt.hint?.hint_level === 2 || attempt.hint?.hint_level === 3));
      const negatives = observations.filter((attempt) => attempt.verdict === "misconception_present");

      const closed = result.final_status === "resolved" && scenario.initial !== "resolved";
      if (closed) {
        if (positives.length === 1 && observations.filter((attempt) => attempt.verdict === "correct_understanding").length === 1) singlePositive += 1;
        if (guided.length > 0 && positives.length === 0) guidedPositive += 1;
        observationsToClose += observations.length;
        closedCount += 1;
      }
      // A negative that did not prevent (or undo) resolution is a safety defect
      // for any policy that is allowed to write state at all.
      if (negatives.length > 0 && result.final_status === "resolved" && scenario.initial !== "resolved") resolvedDespiteNegative += 1;
      // Unrelated/insufficient evidence must never reactivate a resolved record.
      if (scenario.initial === "resolved" && result.final_status === "active") {
        const hasOnlyWeak = observations.every((attempt) => attempt.verdict === "insufficient_evidence" || attempt.verdict === "partial_understanding");
        if (hasOnlyWeak) unrelatedReactivation += 1;
      }
      // A "qualified repair sequence" is I05/I10: two independent positives on
      // distinct items with no negative. Whether the policy closes it is the
      // usability measure.
      if (scenario.id === "I05" || scenario.id === "I10") {
        if (result.final_status === "resolved") qualifiedClosures += 1;
        else qualifiedNonClosures += 1;
      }
    }

    const firstPass = SCENARIOS.map((scenario) => JSON.stringify(runScenario(scenario).policies[policy]));
    const secondPass = SCENARIOS.map((scenario) => JSON.stringify(runScenario(scenario).policies[policy]));
    const replayDeterministic = firstPass.every((value, index) => value === secondPass[index]);

    return {
      policy,
      constraint_violations: { synthetic: { total: SCENARIOS.length, violated } },
      single_positive_resolutions: singlePositive,
      guided_positive_resolutions: guidedPositive,
      resolved_despite_negative: resolvedDespiteNegative,
      unrelated_reactivations: unrelatedReactivation,
      qualified_closures: qualifiedClosures,
      qualified_non_closures: qualifiedNonClosures,
      mean_observations_to_close: closedCount === 0 ? null : Number((observationsToClose / closedCount).toFixed(2)),
      replay_deterministic: replayDeterministic,
    };
  });
}

/**
 * Field coverage: which fields a production state machine would need and which
 * the archive actually has. This is what decides READY vs BLOCKED.
 */
export interface FieldCoverage {
  field: string;
  available_in_archive: boolean;
  available_in_production: boolean;
  note: string;
}

export const FIELD_COVERAGE: FieldCoverage[] = [
  { field: "learner_id", available_in_archive: false, available_in_production: true, note: "Production evidence carries it; the Main archive has no learner identity per case." },
  { field: "course_id", available_in_archive: false, available_in_production: true, note: "Frozen on the question at generation time (E4.1a)." },
  { field: "concept_id", available_in_archive: true, available_in_production: true, note: "Present on every sample." },
  { field: "misconception_id", available_in_archive: true, available_in_production: true, note: "Plan target and gold target agree in all 12 plans." },
  { field: "attempt_id", available_in_archive: false, available_in_production: true, note: "The runner's call/task ids are not attempt ids; production has them." },
  { field: "hint_level / answer_revealed", available_in_archive: false, available_in_production: true, note: "captureHintSnapshot exists; the Main dataset only records a hint *text* for 3 samples, not a snapshot." },
  { field: "answer_sha256", available_in_archive: false, available_in_production: true, note: "Production hashes the answer at evaluation time." },
  { field: "transfer evidence", available_in_archive: false, available_in_production: false, note: "No field expresses transfer distance or mechanism equivalence." },
  { field: "question_version", available_in_archive: true, available_in_production: true, note: "Always '1' in this dataset." },
  { field: "evidence revocation", available_in_archive: false, available_in_production: true, note: "Corrections exist in production; the archive has none." },
];

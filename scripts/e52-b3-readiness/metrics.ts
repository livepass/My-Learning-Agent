/**
 * E5.2-B2-R1.1 / W4 — policy metrics over the machine-checkable scenarios.
 *
 * Every rate reports its denominator and its data type. The scenario set is
 * synthetic; the risk replay is real diagnoses in synthetic sequences. The two
 * are never added together.
 */

import { SCENARIOS, runScenario } from "./scenarios.js";
import type { PolicyName } from "./machine.js";

export interface PolicyMetrics {
  policy: PolicyName;
  constraint_violations: { synthetic: { total: number; violated: number; scenarios: string[] } };
  /** Scenarios that closed on a single positive. */
  single_positive_resolutions: number;
  /** Scenarios that closed with only a guided/revealed positive. */
  guided_positive_resolutions: number;
  /** Scenarios that closed despite a target negative. */
  resolved_despite_negative: number;
  /** Scenarios where weak evidence reactivated a resolved record. */
  unrelated_reactivations: number;
  /** Qualified two-item sequences that closed / did not. */
  qualified_closures: number;
  qualified_non_closures: number;
  /** Mean observations (diagnosis events) across scenarios that closed. */
  mean_observations_to_close: number | null;
  replay_deterministic: boolean;
}

const POLICIES: PolicyName[] = ["P0-current", "P1", "P2", "P3"];

function diagnosisCount(scenarioId: string): number {
  const scenario = SCENARIOS.find((item) => item.id === scenarioId)!;
  return scenario.build().filter((event) => event.kind === "diagnosis").length;
}

export function computePolicyMetrics(): PolicyMetrics[] {
  return POLICIES.map((policy) => {
    let violated = 0;
    const violatedIds: string[] = [];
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
      if (!result.constraints_ok) {
        violated += 1;
        violatedIds.push(scenario.id);
      }

      const ledger = scenario.build();
      const diagnoses = ledger.filter((event) => event.kind === "diagnosis");
      const positives = diagnoses.filter((event) => event.diagnosis?.verdict === "correct_understanding" && (event.hint?.hint_level ?? 0) === 0 && event.hint?.answer_revealed !== true);
      const guided = diagnoses.filter((event) => event.diagnosis?.verdict === "correct_understanding" && ((event.hint?.hint_level ?? 0) > 0 || event.hint === null));
      const negatives = diagnoses.filter((event) => event.diagnosis?.verdict === "misconception_present");
      const closed = result.status === "resolved" && scenario.id !== "I32" && scenario.id !== "I35";

      if (closed) {
        if (positives.length === 1 && diagnoses.filter((event) => event.diagnosis?.verdict === "correct_understanding").length === 1) singlePositive += 1;
        if (guided.length > 0 && positives.length === 0) guidedPositive += 1;
        observationsToClose += diagnosisCount(scenario.id);
        closedCount += 1;
      }
      if (negatives.length > 0 && result.status === "resolved") resolvedDespiteNegative += 1;

      if (scenario.id === "I05" || scenario.id === "I10") {
        if (result.status === "resolved") qualifiedClosures += 1;
        else qualifiedNonClosures += 1;
      }

      // Weak evidence must not reactivate a record that was resolved. P0-current
      // never resolves anything, so it cannot "reactivate" either; it is excluded
      // rather than counted as a pass.
      if (scenario.id === "I32" && policy !== "P0-current") {
        const weakOnly = diagnoses.every((event) => event.diagnosis?.verdict !== "misconception_present");
        if (weakOnly && result.status === "active") unrelatedReactivation += 1;
      }
    }

    const firstPass = SCENARIOS.map((scenario) => JSON.stringify(runScenario(scenario).policies[policy]));
    const secondPass = SCENARIOS.map((scenario) => JSON.stringify(runScenario(scenario).policies[policy]));

    return {
      policy,
      constraint_violations: { synthetic: { total: SCENARIOS.length, violated, scenarios: violatedIds } },
      single_positive_resolutions: singlePositive,
      guided_positive_resolutions: guidedPositive,
      resolved_despite_negative: resolvedDespiteNegative,
      unrelated_reactivations: unrelatedReactivation,
      qualified_closures: qualifiedClosures,
      qualified_non_closures: qualifiedNonClosures,
      mean_observations_to_close: closedCount === 0 ? null : Number((observationsToClose / closedCount).toFixed(2)),
      replay_deterministic: firstPass.every((value, index) => value === secondPass[index]),
    };
  });
}

/** Which fields a state machine needs, and whether each source actually has them. */
export interface FieldCoverage {
  field: string;
  available_in_archive: boolean;
  available_in_production: boolean;
  note: string;
}

export const FIELD_COVERAGE: FieldCoverage[] = [
  { field: "learner_id", available_in_archive: false, available_in_production: true, note: "Production evidence carries it; the Main archive has no learner identity per case." },
  { field: "course_id", available_in_archive: false, available_in_production: true, note: "Frozen on the question as MisconceptionRepairTarget.course_id; the profile's Misconception record has no course field, so the key must come from the target or the origin event." },
  { field: "concept_id", available_in_archive: true, available_in_production: true, note: "Present on every sample." },
  { field: "misconception_id", available_in_archive: true, available_in_production: true, note: "Plan target and gold target agree in all 12 plans." },
  { field: "attempt_id", available_in_archive: false, available_in_production: true, note: "The runner's call/task ids are not attempt ids; production has them." },
  { field: "hint_level / answer_revealed", available_in_archive: false, available_in_production: true, note: "captureHintSnapshot exists; the Main dataset records only a hint text for 3 samples." },
  { field: "answer_sha256", available_in_archive: false, available_in_production: true, note: "Production hashes the answer at evaluation time." },
  { field: "item fingerprint", available_in_archive: false, available_in_production: false, note: "No field expresses a normalised prompt hash. P2's 'distinct item' check must fail closed until one exists." },
  { field: "transfer evidence", available_in_archive: false, available_in_production: false, note: "No field expresses transfer distance or mechanism equivalence." },
  { field: "event seq", available_in_archive: false, available_in_production: true, note: "The event log assigns a monotonic seq; the experiment archive has none." },
  { field: "question_version", available_in_archive: true, available_in_production: true, note: "Always '1' in this dataset." },
  { field: "evidence revocation", available_in_archive: false, available_in_production: true, note: "Corrections exist in production; the archive has none." },
];

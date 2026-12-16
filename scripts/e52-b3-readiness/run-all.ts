/**
 * E5.2-B2-R1.1 — the one offline command.
 *
 *   node_modules/.bin/tsx scripts/e52-b3-readiness/run-all.ts [--out <dir>]
 *
 * R1's version wrote into the R1 asset directory. That directory is now a
 * historical record, so the output path is a parameter and defaults to the R1.1
 * directory; writing back into R1 requires passing it explicitly.
 *
 * Sends no request and reads the archive read-only.
 */

import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { SCENARIOS, runScenario } from "./scenarios.js";
import { computePolicyMetrics, FIELD_COVERAGE } from "./metrics.js";
import { LINKED_CASES, manualStampCase, runLinkedCase, siblingMisconceptionCase } from "./linked-counterfactual.js";
import { transferProvable } from "./qualify.js";
import { p3Producible } from "./machine.js";

const ROOT = resolve(process.cwd());
const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const OUT = resolve(argValue("--out") ?? join(ROOT, "docs", "e5", "E5.2-B2-R1.1-B3-Prototype-Acceptance", "assets"));

async function main(): Promise<void> {
  await mkdir(OUT, { recursive: true });

  const scenarioRuns = SCENARIOS.map((scenario) => runScenario(scenario));
  await writeFile(join(OUT, "scenario-results.json"), JSON.stringify({
    generated_at: new Date().toISOString(),
    data_type: "synthetic scenarios (not real learners)",
    scenarios: scenarioRuns,
  }, null, 2) + "\n", "utf-8");

  const metrics = computePolicyMetrics();
  await writeFile(join(OUT, "policy-metrics.json"), JSON.stringify({
    generated_at: new Date().toISOString(),
    denominators: { synthetic_scenarios: SCENARIOS.length },
    policies: metrics,
    field_coverage: FIELD_COVERAGE,
    limitations: { transfer: transferProvable(), p3: p3Producible() },
  }, null, 2) + "\n", "utf-8");

  const linked = LINKED_CASES.map((testCase) => runLinkedCase(testCase));
  await writeFile(join(OUT, "linked-counterfactual.json"), JSON.stringify({
    generated_at: new Date().toISOString(),
    cases: linked,
    manual_stamp: manualStampCase(),
    siblings: siblingMisconceptionCase(),
  }, null, 2) + "\n", "utf-8");

  console.log(JSON.stringify({
    out: OUT,
    scenarios: scenarioRuns.length,
    metrics: metrics.map((item) => ({
      policy: item.policy,
      violations: item.constraint_violations.synthetic.violated,
      violated_scenarios: item.constraint_violations.synthetic.scenarios,
      single_positive: item.single_positive_resolutions,
      guided_positive: item.guided_positive_resolutions,
      resolved_despite_negative: item.resolved_despite_negative,
      unrelated_reactivations: item.unrelated_reactivations,
      qualified_closures: item.qualified_closures,
      qualified_non_closures: item.qualified_non_closures,
      mean_observations_to_close: item.mean_observations_to_close,
      deterministic: item.replay_deterministic,
    })),
    linked: linked.map((item) => ({ id: item.id, initial: item.initial, p0_current: item.p0_current, p0_linked: item.p0_linked })),
    transfer: transferProvable(),
    p3: p3Producible(),
  }, null, 2));
}

await main();

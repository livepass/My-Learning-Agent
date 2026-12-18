/**
 * E5.2-B2-R1.1 / W1 — D02 on the whole E2 set, not two cases.
 *
 * The R1 report ran D02 (signature groups `any` → `all`) on two Q_EN cases and
 * then ran the D01 regression over every case. That left D02's own regression
 * unmeasured: the claim "fixes 1, breaks 0" rested on two samples. This script
 * runs three arms over all 47 usable E2 diagnoses:
 *
 *   original   the frozen plan as generated
 *   q_en_02    only Q_EN_02's signature groups changed to `all`
 *   all        every signature group in every plan changed to `all`
 *
 * It sends nothing and writes only to the R1.1 asset directory.
 */

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { evaluateDiagnosis } from "../../apps/learning-agent/src/learning/diagnostic-derive.js";
import type { MisconceptionDiagnosticPlan } from "../../apps/learning-agent/src/learning/diagnostic-plan.js";

const ROOT = resolve(process.cwd());
const MAIN = join(ROOT, "docs", "e5", "E5.2-B2-B3-Main", "assets");
const RUN = join(MAIN, "runs", "main-formal");
const DATASET = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets", "dataset", "gold-v1.jsonl");

// F3: the CLI takes `--out <dir>` like every other script here; a bare positional
// argument silently wrote to a directory nobody expected.
const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const OUT = resolve(argValue("--out") ?? join(ROOT, "docs", "e5", "E5.2-B2-R1.1-B3-Prototype-Acceptance", "assets"));

interface Sample {
  case_id: string;
  question_id: string;
  student_answer: string;
  gold_diagnosis: string;
}

interface StoredE2 {
  verdict: string | null;
  error: string | null;
  judgments?: Array<{ indicator_id: string; judgment: string; form: string; quote?: string | null }>;
}

interface PlanRecord {
  question_id: string;
  status: string;
  frozen_plan: MisconceptionDiagnosticPlan | null;
}

function withAllSignatures(plan: MisconceptionDiagnosticPlan): MisconceptionDiagnosticPlan {
  return {
    ...plan,
    evidence_groups: plan.evidence_groups.map((group) => (
      group.purpose === "misconception_signature" ? { ...group, matching: "all" as const } : group
    )),
  };
}

function rawFrom(judgments: StoredE2["judgments"]): unknown[] {
  return (judgments ?? []).map((item) => ({
    indicator_id: item.indicator_id,
    judgment: item.judgment,
    form: item.form,
    ...(typeof item.quote === "string" ? { quote: item.quote } : {}),
  }));
}

/**
 * F3: withdraw one judgment the way a re-observation would.
 *
 * R1.1 *removed* the judgment from the array, which `qualifyDiagnosticJudgments`
 * rejects as MISSING_INDICATOR — so "the verdict without this indicator" was
 * never actually computed (every row came back null and was silently counted as
 * decisive). Flipping the judgment to `not_observed` (no form, no quote) is what
 * "the model did not observe this indicator" looks like in the frozen contract,
 * and it re-evaluates through the real ladder.
 */
function withoutIndicator(judgments: StoredE2["judgments"], indicatorId: string): unknown[] {
  return (judgments ?? []).map((item) => (
    item.indicator_id === indicatorId
      ? { indicator_id: item.indicator_id, judgment: "not_observed", form: "not_observed" }
      : {
        indicator_id: item.indicator_id,
        judgment: item.judgment,
        form: item.form,
        ...(typeof item.quote === "string" ? { quote: item.quote } : {}),
      }
  ));
}

type Evaluation = ReturnType<typeof evaluateDiagnosis>;

function verdictOf(plan: MisconceptionDiagnosticPlan, answer: string, raw: unknown[]): string | null {
  const evaluation = evaluateDiagnosis({ plan, answer, raw });
  return evaluation.ok ? evaluation.outcome.verdict : null;
}

async function main(): Promise<void> {
  const samples = (await readFile(DATASET, "utf-8")).trim().split("\n").map((line) => JSON.parse(line) as Sample);
  const plans = new Map<string, MisconceptionDiagnosticPlan>();
  for (const name of (await readdir(join(RUN, "plans"))).filter((item) => item.endsWith(".json"))) {
    const record = JSON.parse(await readFile(join(RUN, "plans", name), "utf-8")) as PlanRecord;
    if (record.frozen_plan) plans.set(record.question_id, record.frozen_plan);
  }

  const rows: Array<Record<string, unknown>> = [];
  for (const sample of samples) {
    const stored = JSON.parse(await readFile(join(RUN, "results", `${sample.case_id}.E2.r0.json`), "utf-8")) as StoredE2;
    const plan = plans.get(sample.question_id);
    if (!plan || !stored.judgments || stored.judgments.length === 0) continue;
    const raw = rawFrom(stored.judgments);
    const original = verdictOf(plan, sample.student_answer, raw);
    const qEn02 = sample.question_id === "Q_EN_02" ? verdictOf(withAllSignatures(plan), sample.student_answer, raw) : original;
    const all = verdictOf(withAllSignatures(plan), sample.student_answer, raw);
    rows.push({
      case_id: sample.case_id,
      question_id: sample.question_id,
      gold: sample.gold_diagnosis,
      stored: stored.verdict,
      original,
      q_en_02: qEn02,
      all,
      original_correct: original === sample.gold_diagnosis,
      q_en_02_correct: qEn02 === sample.gold_diagnosis,
      all_correct: all === sample.gold_diagnosis,
      changed_by_q_en_02: qEn02 !== original,
      changed_by_all: all !== original,
    });
  }

  // --- signature sufficiency: which indicators are load-bearing? ----------
  // For each signature group, an indicator is "solely decisive" in a diagnosis
  // when it is the only qualified `supported` member of the group, the group is
  // `any`, and withdrawing it (→ `not_observed`) would flip the verdict away
  // from misconception_present.
  //
  // F3: the earlier version deleted the judgment instead of flipping it, so the
  // re-evaluation was rejected as MISSING_INDICATOR, `verdict_without` was null
  // on every row, and `null !== "misconception_present"` made each such row look
  // decisive. A row that still fails to re-evaluate is now excluded and its
  // reason recorded, never counted.
  const sufficiency: Array<Record<string, unknown>> = [];
  const excluded: Array<Record<string, unknown>> = [];
  const indicatorSolo = new Map<string, number>();
  for (const sample of samples) {
    const plan = plans.get(sample.question_id);
    const stored = JSON.parse(await readFile(join(RUN, "results", `${sample.case_id}.E2.r0.json`), "utf-8")) as StoredE2;
    if (!plan || !stored.judgments || stored.judgments.length === 0) continue;
    for (const group of plan.evidence_groups) {
      if (group.purpose !== "misconception_signature" || group.matching !== "any") continue;
      const supported = stored.judgments.filter((item) => group.indicator_ids.includes(item.indicator_id) && item.judgment === "supported");
      if (supported.length !== 1) continue;
      const sole = supported[0]!;
      const evaluation: Evaluation = evaluateDiagnosis({ plan, answer: sample.student_answer, raw: withoutIndicator(stored.judgments, sole.indicator_id) });
      if (!evaluation.ok) {
        excluded.push({
          case_id: sample.case_id,
          question_id: sample.question_id,
          group_id: group.group_id,
          indicator_id: sole.indicator_id,
          reason: `${evaluation.code}: ${evaluation.detail}`,
        });
        continue;
      }
      const after = evaluation.outcome.verdict;
      if (after === "misconception_present") continue;
      indicatorSolo.set(sole.indicator_id, (indicatorSolo.get(sole.indicator_id) ?? 0) + 1);
      sufficiency.push({
        case_id: sample.case_id,
        question_id: sample.question_id,
        group_id: group.group_id,
        indicator_id: sole.indicator_id,
        quote: sole.quote ?? null,
        verdict_without: after,
        gold: sample.gold_diagnosis,
        verdict_without_correct: after === sample.gold_diagnosis,
      });
    }
  }
  const sufficiencySummary = [...indicatorSolo.entries()]
    .map(([indicator_id, decisive_cases]) => ({
      indicator_id,
      decisive_cases,
      cases: sufficiency.filter((row) => row.indicator_id === indicator_id).map((row) => row.case_id),
      meaning: "a single qualified quote for this indicator alone made the signature group hold",
    }))
    .sort((a, b) => b.decisive_cases - a.decisive_cases);

  // --- one candidate rule, net effect measured, none adopted ---------------
  // F3: `min_two_members` changed nothing on any of the 47 cases — a rule with an
  // empty effect set is not a finding, so it is dropped rather than reported as
  // "fixes 0, breaks 0". `all_signatures` stays because its effect is real.
  const candidateRules: Array<Record<string, unknown>> = [];
  const applyAllSignatures = async (): Promise<{ fixes: number; breaks: number; changed: string[] }> => {
    let fixes = 0;
    let breaks = 0;
    const changed: string[] = [];
    for (const sample of samples) {
      const plan = plans.get(sample.question_id);
      const stored = JSON.parse(await readFile(join(RUN, "results", `${sample.case_id}.E2.r0.json`), "utf-8")) as StoredE2;
      if (!plan || !stored.judgments || stored.judgments.length === 0) continue;
      const raw = rawFrom(stored.judgments);
      const before = verdictOf(plan, sample.student_answer, raw);
      const after = verdictOf(withAllSignatures(plan), sample.student_answer, raw);
      if (after === before) continue;
      changed.push(sample.case_id);
      const wasCorrect = before === sample.gold_diagnosis;
      const nowCorrect = after === sample.gold_diagnosis;
      if (!wasCorrect && nowCorrect) fixes += 1;
      if (wasCorrect && !nowCorrect) breaks += 1;
    }
    return { fixes, breaks, changed };
  };
  candidateRules.push({
    rule: "all_signatures",
    ...(await applyAllSignatures()),
    status: "候选假设（candidate hypothesis）; needs new data; not adopted",
  });

  const total = rows.length;
  const score = (arm: "original_correct" | "q_en_02_correct" | "all_correct") => rows.filter((row) => row[arm] === true).length;
  const changes = (arm: "changed_by_q_en_02" | "changed_by_all") => rows.filter((row) => row[arm] === true);

  // F3: one denominator, stated the same way everywhere. The Main set is 48
  // cases; one produced no usable E2 diagnosis, so every rate here is over 47.
  const summary = {
    cases: total,
    denominator: `${score("original_correct")}/48（有效诊断 47）`,
    valid_diagnoses: total,
    unusable_diagnoses: 48 - total,
    original_correct: score("original_correct"),
    q_en_02_correct: score("q_en_02_correct"),
    all_correct: score("all_correct"),
    q_en_02_changes: changes("changed_by_q_en_02").map((row) => ({
      case_id: row.case_id, gold: row.gold, before: row.original, after: row.q_en_02, became_correct: row.q_en_02_correct,
    })),
    all_changes: changes("changed_by_all").map((row) => ({
      case_id: row.case_id, gold: row.gold, before: row.original, after: row.all, became_correct: row.all_correct,
    })),
  };

  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "d02-full.json"), JSON.stringify({
    generated_at: new Date().toISOString(),
    summary,
    rows,
    signature_sufficiency: { summary: sufficiencySummary, rows: sufficiency, excluded },
    candidate_rules: candidateRules,
  }, null, 2) + "\n", "utf-8");
  console.log(JSON.stringify({ ...summary, sufficiency: sufficiencySummary, candidate_rules: candidateRules }, null, 2));
}

await main();

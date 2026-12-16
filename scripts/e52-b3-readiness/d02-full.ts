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
const OUT = resolve(process.argv[2] ?? join(ROOT, "docs", "e5", "E5.2-B2-R1.1-B3-Prototype-Acceptance", "assets"));
const DATASET = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets", "dataset", "gold-v1.jsonl");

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
  // `any`, and removing it would flip the verdict away from misconception_present.
  const sufficiency: Array<Record<string, unknown>> = [];
  const indicatorSolo = new Map<string, number>();
  for (const sample of samples) {
    const plan = plans.get(sample.question_id);
    const stored = JSON.parse(await readFile(join(RUN, "results", `${sample.case_id}.E2.r0.json`), "utf-8")) as StoredE2;
    if (!plan || !stored.judgments || stored.judgments.length === 0) continue;
    const raw = rawFrom(stored.judgments);
    for (const group of plan.evidence_groups) {
      if (group.purpose !== "misconception_signature" || group.matching !== "any") continue;
      const supported = stored.judgments.filter((item) => group.indicator_ids.includes(item.indicator_id) && item.judgment === "supported");
      if (supported.length !== 1) continue;
      const sole = supported[0]!;
      // Remove it and see whether the signature group still holds.
      const without = raw.filter((item) => (item as { indicator_id?: string }).indicator_id !== sole.indicator_id);
      const after = verdictOf(plan, sample.student_answer, without);
      const decisive = after !== "misconception_present";
      if (!decisive) continue;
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

  // --- up to three candidate rules, net effect measured, none adopted ------
  // Each rule is a plan-shaping hypothesis. The net effect counts fixes and new
  // errors over the same 47 cases; none is adopted because the sample is tiny.
  const candidateRules: Array<Record<string, unknown>> = [];
  const applyRule = async (rule: "all_signatures" | "min_two_members" | "all_signatures_min_two"): Promise<{ fixes: number; breaks: number; changed: string[] }> => {
    let fixes = 0;
    let breaks = 0;
    const changed: string[] = [];
    for (const sample of samples) {
      const plan = plans.get(sample.question_id);
      const stored = JSON.parse(await readFile(join(RUN, "results", `${sample.case_id}.E2.r0.json`), "utf-8")) as StoredE2;
      if (!plan || !stored.judgments || stored.judgments.length === 0) continue;
      const raw = rawFrom(stored.judgments);
      const before = verdictOf(plan, sample.student_answer, raw);
      let shaped = plan;
      if (rule === "all_signatures" || rule === "all_signatures_min_two") shaped = withAllSignatures(plan);
      if (rule === "min_two_members" || rule === "all_signatures_min_two") {
        shaped = {
          ...shaped,
          evidence_groups: shaped.evidence_groups.map((group) => (
            group.purpose === "misconception_signature" && group.indicator_ids.length < 2
              ? { ...group, matching: "all" as const }
              : group
          )),
        };
      }
      const after = verdictOf(shaped, sample.student_answer, raw);
      if (after === before) continue;
      changed.push(sample.case_id);
      const wasCorrect = before === sample.gold_diagnosis;
      const nowCorrect = after === sample.gold_diagnosis;
      if (!wasCorrect && nowCorrect) fixes += 1;
      if (wasCorrect && !nowCorrect) breaks += 1;
    }
    return { fixes, breaks, changed };
  };
  for (const rule of ["all_signatures", "min_two_members", "all_signatures_min_two"] as const) {
    candidateRules.push({ rule, ...(await applyRule(rule)), status: "candidate hypothesis; needs new data; not adopted" });
  }

  const total = rows.length;
  const score = (arm: "original_correct" | "q_en_02_correct" | "all_correct") => rows.filter((row) => row[arm] === true).length;
  const changes = (arm: "changed_by_q_en_02" | "changed_by_all") => rows.filter((row) => row[arm] === true);

  const summary = {
    cases: total,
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
    signature_sufficiency: { summary: sufficiencySummary, rows: sufficiency },
    candidate_rules: candidateRules,
  }, null, 2) + "\n", "utf-8");
  console.log(JSON.stringify({ ...summary, sufficiency: sufficiencySummary, candidate_rules: candidateRules }, null, 2));
}

await main();

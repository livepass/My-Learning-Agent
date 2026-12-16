/**
 * E5.2-B2-R1 / B3 readiness — offline audit of the formal Main run.
 *
 * Recomputes the formal baseline from the archived artefacts (C01), builds the
 * per-case failure review (C02), audits the frozen plans (C03) and every
 * indicator observation (C04), and runs the offline counterfactuals (D00–D05).
 *
 * It reads the archive; it never writes into it. All output goes to
 * `docs/e5/E5.2-B2-R1-B3-Readiness/assets/`.
 */

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { evaluateDiagnosis } from "../../apps/learning-agent/src/learning/diagnostic-derive.js";
import type { MisconceptionDiagnosticPlan } from "../../apps/learning-agent/src/learning/diagnostic-plan.js";
import { sha256 } from "../b2b3/hash.js";
import { computeMetrics, computeRisks, LABELS, type Prediction } from "../b2b3/metrics.js";
import { summarizeQuotes, type RawQuote } from "../b2b3/quotes.js";

const ROOT = resolve(process.cwd());
const MAIN = join(ROOT, "docs", "e5", "E5.2-B2-B3-Main", "assets");
const RUN = join(MAIN, "runs", "main-formal");
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-R1-B3-Readiness", "assets");
const DATASET = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets", "dataset", "gold-v1.jsonl");

interface Sample {
  case_id: string;
  domain: string;
  concept: string;
  target_id: string;
  target_description: string;
  question_id: string;
  question: string;
  reference_answer: string;
  student_answer: string;
  gold_diagnosis: string;
  gold_ordinary_result: string;
  gold_evidence: string[];
  gold_explanation: string;
  case_attributes: string[];
  ambiguity: boolean;
  hint_context: string | null;
}

interface StoredArm {
  ordinary_result: string | null;
  ordinary_score: number | null;
  ordinary_error: string | null;
  verdict: string | null;
  error: string | null;
  raw_quotes?: RawQuote[];
  quotes?: Array<{ indicator_id: string | null; quote: string; in_answer: boolean }>;
  judgments?: Array<{ indicator_id: string; side: string; judgment: string; form: string; provenance?: string; quote?: string | null }>;
  basis?: Record<string, unknown>;
  path?: string[];
  raw_reply?: string | null;
}

interface PlanRecord {
  question_id: string;
  target_id: string;
  status: string;
  validation_result: { ok: boolean; errors?: string[] } | null;
  frozen_plan: MisconceptionDiagnosticPlan | null;
  reason: string | null;
}

async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, "utf-8")) as T;
  } catch {
    return undefined;
  }
}

/** D04: the minimal syntactic repair needed to parse an E1 reply, if any. */
function repairJson(text: string): { repaired: string | null; change: string | null } {
  const trimmed = text.trim();
  const candidates: Array<{ value: string; change: string }> = [];
  // 1) Close one missing brace at the end (the observed failure mode).
  const opens = (trimmed.match(/\{/gu) ?? []).length;
  const closes = (trimmed.match(/\}/gu) ?? []).length;
  if (opens > closes) candidates.push({ value: trimmed + "}".repeat(opens - closes), change: `append ${opens - closes} "}"` });
  // 2) Drop a trailing unterminated member and close.
  const lastComma = trimmed.lastIndexOf(",");
  if (lastComma > 0) {
    for (const suffix of ["}]}", "}}", "}]}}"]) {
      candidates.push({ value: trimmed.slice(0, lastComma) + suffix, change: `truncate at last comma + "${suffix}"` });
    }
  }
  for (const candidate of candidates) {
    try {
      JSON.parse(candidate.value);
      return { repaired: candidate.value, change: candidate.change };
    } catch {
      // try the next one
    }
  }
  return { repaired: null, change: null };
}

async function main(): Promise<void> {
  const datasetRaw = await readFile(DATASET, "utf-8");
  const samples = datasetRaw.trim().split("\n").map((line) => JSON.parse(line) as Sample);

  // --- plans -------------------------------------------------------------
  const planNames = (await readdir(join(RUN, "plans"))).filter((name) => name.endsWith(".json"));
  const plans = new Map<string, PlanRecord>();
  for (const name of planNames) {
    const record = await readJson<PlanRecord>(join(RUN, "plans", name));
    if (record) plans.set(record.question_id, record);
  }

  // --- results -----------------------------------------------------------
  const stored = new Map<string, StoredArm>();
  for (const name of (await readdir(join(RUN, "results"))).filter((item) => item.endsWith(".json"))) {
    const match = /^(.*)\.(E[012])\.r0\.json$/u.exec(name);
    if (!match) continue;
    const record = await readJson<StoredArm>(join(RUN, "results", name));
    if (record) stored.set(`${match[1]}:${match[2]}`, record);
  }

  // --- C01: recompute the formal baseline --------------------------------
  const labelSet = new Set<string>(LABELS);
  const predictions: Record<"E1" | "E2", Prediction[]> = { E1: [], E2: [] };
  const ordinary: Record<"E0" | "E1" | "E2", Array<{ case_id: string; gold: string; result: string | null }>> = { E0: [], E1: [], E2: [] };
  const quotes: RawQuote[] = [];
  for (const sample of samples) {
    for (const arm of ["E0", "E1", "E2"] as const) {
      const record = stored.get(`${sample.case_id}:${arm}`);
      ordinary[arm].push({ case_id: sample.case_id, gold: sample.gold_ordinary_result, result: record?.ordinary_result ?? null });
      if (arm === "E0") continue;
      const verdict = record?.verdict && labelSet.has(record.verdict) ? record.verdict as Prediction["predicted"] : null;
      let outcome: Prediction["outcome"];
      const planStatus = plans.get(sample.question_id)?.status;
      if (arm === "E2" && planStatus !== "valid") outcome = "plan_unavailable";
      else if (!record) outcome = "not_executed";
      else if (verdict) outcome = "executed_valid";
      else outcome = "executed_invalid";
      predictions[arm].push({ case_id: sample.case_id, gold: sample.gold_diagnosis as Prediction["gold"], predicted: verdict, error: record?.error ?? null, outcome });
      if (arm === "E2") quotes.push(...(record?.raw_quotes ?? []));
    }
  }
  const expected = samples.map((sample) => ({ case_id: sample.case_id, gold: sample.gold_diagnosis as Prediction["gold"] }));
  const attributes = new Map(samples.map((sample) => [sample.case_id, sample.case_attributes]));
  const metrics = {
    E1: computeMetrics(predictions.E1, expected),
    E2: computeMetrics(predictions.E2, expected),
    risks: { E1: computeRisks(predictions.E1, attributes), E2: computeRisks(predictions.E2, attributes) },
    quotes: summarizeQuotes(quotes),
    ordinary: Object.fromEntries((["E0", "E1", "E2"] as const).map((arm) => {
      const rows = ordinary[arm];
      const correct = rows.filter((row) => row.result !== null && row.result === row.gold).length;
      const valid = rows.filter((row) => row.result !== null).length;
      return [arm, { correct, valid, total: rows.length, accuracy: correct / rows.length, coverage: valid / rows.length }];
    })),
  };
  const pairedFor = (caseId: string) => ({
    e1: predictions.E1.find((item) => item.case_id === caseId)?.predicted ?? null,
    e2: predictions.E2.find((item) => item.case_id === caseId)?.predicted ?? null,
  });
  const paired = {
    both_correct: samples.filter((sample) => pairedFor(sample.case_id).e1 === sample.gold_diagnosis && pairedFor(sample.case_id).e2 === sample.gold_diagnosis).length,
    e1_only: samples.filter((sample) => pairedFor(sample.case_id).e1 === sample.gold_diagnosis && pairedFor(sample.case_id).e2 !== sample.gold_diagnosis).length,
    e2_only: samples.filter((sample) => pairedFor(sample.case_id).e1 !== sample.gold_diagnosis && pairedFor(sample.case_id).e2 === sample.gold_diagnosis).length,
    both_wrong: samples.filter((sample) => pairedFor(sample.case_id).e1 !== sample.gold_diagnosis && pairedFor(sample.case_id).e2 !== sample.gold_diagnosis).length,
  };

  // --- D00: re-derive every usable E2 verdict -----------------------------
  const rederivation: Array<{ case_id: string; stored: string | null; recomputed: string | null; basis_equal: boolean | null; ok: boolean; error?: string }> = [];
  for (const sample of samples) {
    const record = stored.get(`${sample.case_id}:E2`);
    const plan = plans.get(sample.question_id)?.frozen_plan;
    if (!record?.verdict || !plan || !record.judgments) {
      rederivation.push({ case_id: sample.case_id, stored: record?.verdict ?? null, recomputed: null, basis_equal: null, ok: false, error: record?.error ?? "no judgments" });
      continue;
    }
    const raw = record.judgments.map((item) => ({
      indicator_id: item.indicator_id,
      judgment: item.judgment,
      form: item.form,
      ...(typeof item.quote === "string" ? { quote: item.quote } : {}),
    }));
    const evaluation = evaluateDiagnosis({ plan, answer: sample.student_answer, raw });
    rederivation.push({
      case_id: sample.case_id,
      stored: record.verdict,
      recomputed: evaluation.ok ? evaluation.outcome.verdict : null,
      basis_equal: evaluation.ok ? JSON.stringify(evaluation.outcome.basis) === JSON.stringify(record.basis) : null,
      ok: evaluation.ok && evaluation.outcome.verdict === record.verdict,
      ...(evaluation.ok ? {} : { error: evaluation.code }),
    });
  }

  // --- C02: failure review ------------------------------------------------
  const failures: Array<Record<string, unknown>> = [];
  for (const sample of samples) {
    for (const arm of ["E1", "E2"] as const) {
      const record = stored.get(`${sample.case_id}:${arm}`);
      const predicted = predictions[arm].find((item) => item.case_id === sample.case_id)!.predicted;
      const wrong = predicted !== sample.gold_diagnosis;
      if (!wrong) continue;
      const plan = plans.get(sample.question_id);
      const judgments = (record?.judgments ?? []).filter((item) => item.judgment !== "not_observed");
      const attribution: string[] = [];
      if (record?.error === "invalid_json") attribution.push("json_contract");
      else if (record?.error?.startsWith("invalid:")) attribution.push("output_contract");
      if (record?.verdict) {
        if (predicted === "correct_understanding" && sample.gold_diagnosis !== "correct_understanding") {
          // Did the plan's required groups get satisfied by a quote that the answer later qualifies?
          attribution.push("observation_sufficiency");
        }
        if (plan?.frozen_plan && arm === "E2") attribution.push("plan_semantics_candidate");
      }
      if (sample.ambiguity) attribution.push("annotation_boundary");
      if (sample.case_attributes.includes("contradictory_answer") || sample.case_attributes.includes("self_correction")) attribution.push("observation_sufficiency");
      failures.push({
        case_id: sample.case_id,
        arm,
        question_id: sample.question_id,
        target_id: sample.target_id,
        gold: sample.gold_diagnosis,
        predicted,
        gold_ordinary: sample.gold_ordinary_result,
        ordinary_result: record?.ordinary_result ?? null,
        error: record?.error ?? null,
        attributes: sample.case_attributes,
        ambiguity: sample.ambiguity,
        answer: sample.student_answer,
        hint_context: sample.hint_context,
        plan_status: plan?.status ?? null,
        plan_target: plan?.frozen_plan?.misconception_id ?? null,
        judgments: judgments.map((item) => ({ indicator_id: item.indicator_id, side: item.side, judgment: item.judgment, quote: item.quote ?? null })),
        basis: record?.basis ?? null,
        attribution,
      });
    }
  }

  // --- C03: plan audit ----------------------------------------------------
  const planAudit = [...plans.values()].map((record) => {
    const plan = record.frozen_plan;
    const sample = samples.find((item) => item.question_id === record.question_id)!;
    const groups = plan?.evidence_groups ?? [];
    const ids = plan ? [
      ...plan.correct_understanding_indicators.map((item) => item.indicator_id),
      ...plan.misconception_indicators.map((item) => item.indicator_id),
    ] : [];
    const inGroup = new Set(groups.flatMap((group) => group.indicator_ids));
    // "Dead" indicators never participate in any group, so they cannot affect a verdict.
    const dead = ids.filter((id) => !inGroup.has(id));
    // Groups that mix both sides would let a misconception indicator satisfy a
    // correct-understanding group, or vice versa.
    const mixedGroups = groups.filter((group) => {
      const sides = new Set(group.indicator_ids.map((id) => (
        plan!.correct_understanding_indicators.some((item) => item.indicator_id === id) ? "correct" : "misconception"
      )));
      return sides.size > 1;
    }).map((group) => group.group_id);
    // A signature group with `all` and more than one member needs every one of
    // them; a single quote then cannot trigger it.
    const signatureGroups = groups.filter((group) => group.purpose === "misconception_signature");
    return {
      question_id: record.question_id,
      target_id: record.target_id,
      target_matches_question: plan?.misconception_id === sample.target_id,
      status: record.status,
      correct_indicators: plan?.correct_understanding_indicators.length ?? 0,
      misconception_indicators: plan?.misconception_indicators.length ?? 0,
      groups: groups.length,
      required_groups: groups.filter((group) => group.purpose === "required_correct_understanding").length,
      supporting_groups: groups.filter((group) => group.purpose === "supporting_correct_understanding").length,
      signature_groups: signatureGroups.length,
      dead_indicators: dead,
      mixed_groups: mixedGroups,
      signature_matching: signatureGroups.map((group) => group.matching),
      signature_size: signatureGroups.map((group) => group.indicator_ids.length),
      // A plan whose required group is a single indicator makes one quote enough
      // to declare full understanding — the structural risk behind the two
      // high-risk E2 errors.
      required_min_size: Math.min(...groups.filter((group) => group.purpose === "required_correct_understanding").map((group) => group.indicator_ids.length), Number.POSITIVE_INFINITY),
      description_chars: (plan?.correct_understanding_indicators ?? []).map((item) => item.description.length),
    };
  });

  // --- C04: evidence audit ------------------------------------------------
  const indicatorRows: Array<Record<string, unknown>> = [];
  for (const sample of samples) {
    const record = stored.get(`${sample.case_id}:E2`);
    const plan = plans.get(sample.question_id)?.frozen_plan;
    for (const judgment of record?.judgments ?? []) {
      const indicator = plan ? [...plan.correct_understanding_indicators, ...plan.misconception_indicators].find((item) => item.indicator_id === judgment.indicator_id) : undefined;
      const quote = typeof judgment.quote === "string" ? judgment.quote : null;
      indicatorRows.push({
        case_id: sample.case_id,
        question_id: sample.question_id,
        indicator_id: judgment.indicator_id,
        side: judgment.side,
        judgment: judgment.judgment,
        form: judgment.form,
        provenance: judgment.provenance ?? null,
        quote,
        quote_in_answer: quote === null ? null : sample.student_answer.includes(quote),
        quote_length: quote?.length ?? 0,
        indicator_description: indicator?.description ?? null,
        // Structural only: whether the quote is present. Semantic support is not decidable offline.
        semantic_support: "NOT_ASSESSED_OFFLINE",
        answer_has_hedging: /(不确定|可能|也许|好像|不太|大概|我觉得|不过|但是|但)/u.test(sample.student_answer),
      });
    }
  }

  // --- D01/D02: counterfactuals on the two Q_EN cases ---------------------
  // D01 keeps the plan and re-runs the derivation with one observation flipped:
  // the quote's own sentence is a hedge, so `supported` is not a sound reading.
  const d01: Array<Record<string, unknown>> = [];
  // D02 narrows the plan: the required group must require both indicators
  // (`all` already) and the signature group must require both signature
  // indicators so a single supporting quote cannot satisfy it.
  const d02: Array<Record<string, unknown>> = [];
  for (const caseId of ["M_EN_01-Q_EN_02-A03", "M_EN_02-Q_EN_03-A04"]) {
    const sample = samples.find((item) => item.case_id === caseId)!;
    const record = stored.get(`${caseId}:E2`);
    const plan = plans.get(sample.question_id)?.frozen_plan;
    if (!record?.judgments || !plan) continue;
    // D01: flip the correct-side judgment whose quote is a hedge or is
    // syntactically the wrong answer, to not_observed.
    const flipped = record.judgments.map((item) => {
      const hedge = typeof item.quote === "string" && /(不确定|可能|也许|好像|不太|不过|但是|但)/u.test(item.quote);
      if (item.judgment === "supported" && item.side === "correct_understanding" && hedge) {
        return { indicator_id: item.indicator_id, judgment: "not_observed", form: "not_observed" };
      }
      return { indicator_id: item.indicator_id, judgment: item.judgment, form: item.form, ...(typeof item.quote === "string" ? { quote: item.quote } : {}) };
    });
    const afterD01 = evaluateDiagnosis({ plan, answer: sample.student_answer, raw: flipped });
    d01.push({
      case_id: caseId,
      gold: sample.gold_diagnosis,
      stored_verdict: record.verdict,
      after: afterD01.ok ? afterD01.outcome.verdict : null,
      changed: afterD01.ok ? afterD01.outcome.verdict !== record.verdict : null,
      note: "Only the hedge-quoted positive observation was flipped; plan and other observations unchanged.",
    });
    // D02: require every signature member and keep the required group `all`.
    const narrowed: MisconceptionDiagnosticPlan = {
      ...plan,
      evidence_groups: plan.evidence_groups.map((group) => group.purpose === "misconception_signature" ? { ...group, matching: "all" as const } : group),
    };
    const rawOriginal = record.judgments.map((item) => ({
      indicator_id: item.indicator_id,
      judgment: item.judgment,
      form: item.form,
      ...(typeof item.quote === "string" ? { quote: item.quote } : {}),
    }));
    const afterD02 = evaluateDiagnosis({ plan: narrowed, answer: sample.student_answer, raw: rawOriginal });
    d02.push({
      case_id: caseId,
      gold: sample.gold_diagnosis,
      stored_verdict: record.verdict,
      after: afterD02.ok ? afterD02.outcome.verdict : null,
      changed: afterD02.ok ? afterD02.outcome.verdict !== record.verdict : null,
      note: "Signature groups changed from any to all; indicator meanings unchanged, so the original observations stay valid.",
    });
  }

  // --- D03: execution coupling -------------------------------------------
  // When the ordinary track fails, the whole evaluation is rejected, so no
  // `verdict` is stored. The question this answers: was a valid diagnosis
  // nevertheless *present* in the reply and derivable on its own? If so, the
  // failure is coupling, not a missing observation.
  const d03: Array<Record<string, unknown>> = [];
  for (const sample of samples) {
    for (const arm of ["E0", "E1", "E2"] as const) {
      const record = stored.get(`${sample.case_id}:${arm}`);
      if (!record) continue;
      const ordinaryValid = record.ordinary_result !== null;
      if (ordinaryValid) continue;
      if (arm === "E0") {
        d03.push({ case_id: sample.case_id, arm, ordinary_valid: false, json_parses: null, diagnosis_derivable: false, note: "E0 has no diagnosis by design." });
        continue;
      }
      const plan = plans.get(sample.question_id)?.frozen_plan;
      let jsonParses: boolean | null = null;
      let derivable: string | null = null;
      let derivableError: string | null = null;
      if (record.raw_reply) {
        try {
          const parsed = JSON.parse(record.raw_reply) as { diagnostic_observations?: { judgments?: unknown } };
          jsonParses = true;
          const judgments = parsed.diagnostic_observations?.judgments;
          if (plan && Array.isArray(judgments)) {
            const evaluation = evaluateDiagnosis({ plan, answer: sample.student_answer, raw: judgments });
            if (evaluation.ok) derivable = evaluation.outcome.verdict;
            else derivableError = evaluation.code;
          }
        } catch {
          jsonParses = false;
        }
      }
      d03.push({
        case_id: sample.case_id,
        arm,
        ordinary_valid: false,
        error: record.error,
        json_parses: jsonParses,
        diagnosis_derivable: derivable !== null,
        derived_verdict: derivable,
        derivation_error: derivableError,
        gold: sample.gold_diagnosis,
        note: derivable === null
          ? "No independently derivable diagnosis."
          : derivable === sample.gold_diagnosis
            ? "Diagnosis was present and correct; the ordinary track rejected the whole evaluation."
            : "Diagnosis was present but wrong; the ordinary track also failed.",
      });
    }
  }

  // --- D04: E1 JSON repair -----------------------------------------------
  const d04: Array<Record<string, unknown>> = [];
  for (const sample of samples) {
    const record = stored.get(`${sample.case_id}:E1`);
    if (!record || record.error !== "invalid_json" || !record.raw_reply) continue;
    const repair = repairJson(record.raw_reply);
    let diagnosis: string | null = null;
    if (repair.repaired) {
      try {
        const parsed = JSON.parse(repair.repaired) as { diagnosis?: { verdict?: string } };
        diagnosis = parsed.diagnosis?.verdict ?? null;
      } catch {
        diagnosis = null;
      }
    }
    d04.push({
      case_id: sample.case_id,
      gold: sample.gold_diagnosis,
      repair_change: repair.change,
      repaired_parses: repair.repaired !== null,
      diagnosis_after_repair: diagnosis,
      matches_gold: diagnosis === sample.gold_diagnosis,
      note: "Repair is syntactic only; the repaired text is NOT counted in the formal score.",
    });
  }

  // --- D05: regression of the D01/D02 rules on compatible samples ---------
  // The rule "a supported correct-side observation whose quote contains a hedge
  // is not sufficient" is applied to every E2 case, not only the two failures.
  const d05: Array<Record<string, unknown>> = [];
  for (const sample of samples) {
    const record = stored.get(`${sample.case_id}:E2`);
    const plan = plans.get(sample.question_id)?.frozen_plan;
    if (!record?.verdict || !record.judgments || !plan) continue;
    const flipped = record.judgments.map((item) => {
      const hedge = typeof item.quote === "string" && /(不确定|可能|也许|好像|不太|不过|但是|但)/u.test(item.quote);
      if (item.judgment === "supported" && item.side === "correct_understanding" && hedge) {
        return { indicator_id: item.indicator_id, judgment: "not_observed", form: "not_observed" };
      }
      return { indicator_id: item.indicator_id, judgment: item.judgment, form: item.form, ...(typeof item.quote === "string" ? { quote: item.quote } : {}) };
    });
    const evaluation = evaluateDiagnosis({ plan, answer: sample.student_answer, raw: flipped });
    if (!evaluation.ok) continue;
    const after = evaluation.outcome.verdict;
    if (after === record.verdict) continue;
    d05.push({
      case_id: sample.case_id,
      gold: sample.gold_diagnosis,
      before: record.verdict,
      after,
      became_correct: after === sample.gold_diagnosis,
      became_wrong: record.verdict === sample.gold_diagnosis,
    });
  }

  const report = {
    generated_at: new Date().toISOString(),
    dataset_sha256: sha256(datasetRaw),
    source_run: RUN,
    C01_baseline: { metrics, paired, rederivation_summary: { total: rederivation.length, reproduced: rederivation.filter((item) => item.ok).length } },
    C02_failures: failures,
    C03_plans: planAudit,
    C04_indicators: indicatorRows,
    D01_observations: d01,
    D02_plans: d02,
    D03_coupling: d03,
    D04_json_repair: d04,
    D05_regression: d05,
  };
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "b2-audit.json"), JSON.stringify(report, null, 2) + "\n", "utf-8");
  await writeFile(join(OUT, "indicator-audit.json"), JSON.stringify(indicatorRows, null, 2) + "\n", "utf-8");
  await writeFile(join(OUT, "failure-review.json"), JSON.stringify(failures, null, 2) + "\n", "utf-8");
  console.log(JSON.stringify({
    E1: { accuracy: metrics.E1.overall_accuracy, f1: metrics.E1.macro_f1 },
    E2: { accuracy: metrics.E2.overall_accuracy, f1: metrics.E2.macro_f1 },
    paired,
    failures: failures.length,
    plans: planAudit.length,
    indicators: indicatorRows.length,
    rederivation: `${rederivation.filter((item) => item.ok).length}/${rederivation.length}`,
    d01, d02, d04,
  }, null, 2));
}

await main();

/**
 * E5.2-B2-R1 / B3 readiness — J01/J02: replay the real Main diagnoses through
 * the state machine.
 *
 * What is real here: the verdict, the misconception identity and the question
 * each diagnosis came from — all read from the archived formal run.
 *
 * What is NOT real: any longitudinal sequence. The 48 Main samples are
 * independent cases from 48 different learners' answers as far as this system
 * knows; nothing records who answered them or in what order. Every multi-step
 * sequence below is therefore *synthetic*, and is labelled as such. Treating
 * the archive as one learner's timeline would invent evidence that does not
 * exist.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { qualifyMisconceptionEvidence } from "./qualify.js";
import { runMachine, type CycleMode } from "./machine.js";
import type { AttemptContext, MisconceptionStatus, PolicyName } from "./types.js";

const ROOT = resolve(process.cwd());
const MAIN = join(ROOT, "docs", "e5", "E5.2-B2-B3-Main", "assets");
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-R1-B3-Readiness", "assets");

interface Sample {
  case_id: string;
  question_id: string;
  target_id: string;
  concept: string;
  gold_diagnosis: string;
  student_answer: string;
}

interface StoredE2 {
  verdict: string | null;
  error: string | null;
}

function sha(seed: string): string {
  const base = seed.split("").reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) >>> 0, 7).toString(16);
  return base.repeat(64).slice(0, 64);
}

/** The real E2 cases worth replaying: wrong verdicts and unusable outputs. */
const REAL_CASES = [
  "M_PY_01-Q_PY_02-A03", // partial -> correct (high-risk false positive)
  "M_PR_01-Q_PR_02-A03", // partial -> correct (high-risk false positive)
  "M_EN_01-Q_EN_02-A03", // correct -> misconception
  "M_EN_02-Q_EN_03-A04", // insufficient -> partial
  "M_PR_02-Q_PR_03-A03", // invalid: result contradicts rubric judgments
  "M_PY_01-Q_PY_01-A03", // correct, E1 was wrong here
];

const POLICIES: PolicyName[] = ["P0-current", "P0-linked", "P1", "P2", "P3"];

async function main(): Promise<void> {
  const samples = (await readFile(join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets", "dataset", "gold-v1.jsonl"), "utf-8"))
    .trim().split("\n").map((line) => JSON.parse(line) as Sample);
  const byCase = new Map(samples.map((sample) => [sample.case_id, sample]));

  const real: Array<Record<string, unknown>> = [];
  for (const caseId of REAL_CASES) {
    const sample = byCase.get(caseId);
    if (!sample) continue;
    const record = JSON.parse(await readFile(join(MAIN, "runs", "main-formal", "results", `${caseId}.E2.r0.json`), "utf-8")) as StoredE2;
    real.push({
      case_id: caseId,
      question_id: sample.question_id,
      misconception_id: sample.target_id,
      concept_id: sample.concept,
      gold: sample.gold_diagnosis,
      verdict: record.verdict,
      error: record.error,
      // The archive carries no hint snapshot or attempt order for these cases.
      hint: "UNKNOWN",
      learner: "UNKNOWN",
      order: "UNKNOWN",
    });
  }

  // --- J01b: what if the archive's missing hint snapshot were unguided? -----
  // The archive cannot tell us. Treating it as `hint_level 0` is a *synthetic
  // assumption*; it shows what the two high-risk false positives would do if
  // they were in fact unguided positives.
  const j01b: Array<Record<string, unknown>> = [];
  for (const entry of real) {
    if (entry.verdict !== "correct_understanding") continue;
    const ctx: AttemptContext = {
      learner_id: "SYNTHETIC_LEARNER",
      course_id: "SYNTHETIC_COURSE",
      concept_id: String(entry.concept_id),
      misconception_id: String(entry.misconception_id),
      attempt_id: `real-${String(entry.case_id)}-assumed-unguided`,
      question_id: String(entry.question_id),
      question_version: "1",
      plan_question_id: String(entry.question_id),
      plan_misconception_id: String(entry.misconception_id),
      profile_course_id: "SYNTHETIC_COURSE",
      answer_sha256: sha(`${String(entry.case_id)}-assumed`),
      hint: { hint_level: 0, answer_revealed: false, exposure_ids: [] },
      prior_attempts: [],
      related_questions: [],
      verdict: "correct_understanding",
      material_conflict: false,
      unresolved_contradiction: false,
    };
    const qualified = qualifyMisconceptionEvidence(ctx);
    const row: Record<string, unknown> = {
      case_id: entry.case_id,
      gold: entry.gold,
      assumption: "hint snapshot missing in the archive; assumed unguided (SYNTHETIC)",
      class: qualified.class,
    };
    for (const policy of POLICIES) {
      row[policy] = runMachine({
        policy,
        mode: "cycle",
        misconception_id: String(entry.misconception_id),
        concept_id: String(entry.concept_id),
        initial_status: "active",
        observations: [{
          at: "2026-12-15T09:00:00.000Z",
          attempt_id: ctx.attempt_id,
          question_id: ctx.question_id,
          question_version: "1",
          verdict: "correct_understanding",
          qualified,
        }],
      }).final_status;
    }
    j01b.push(row);
  }

  // --- J01: one real wrong diagnosis against each initial status ----------
  const j01: Array<Record<string, unknown>> = [];
  for (const entry of real) {
    if (!entry.verdict) continue; // an unusable output cannot be replayed as a verdict
    for (const initial of ["active", "repairing", "resolved", "stale"] as MisconceptionStatus[]) {
      const ctx: AttemptContext = {
        learner_id: "SYNTHETIC_LEARNER",
        course_id: "SYNTHETIC_COURSE",
        concept_id: String(entry.concept_id),
        misconception_id: String(entry.misconception_id),
        attempt_id: `real-${String(entry.case_id)}`,
        question_id: String(entry.question_id),
        question_version: "1",
        plan_question_id: String(entry.question_id),
        plan_misconception_id: String(entry.misconception_id),
        profile_course_id: "SYNTHETIC_COURSE",
        answer_sha256: sha(String(entry.case_id)),
        // The archive does not record hint usage for these cases. Marking it
        // unknown is the honest reading: it cannot count as independent.
        hint: null,
        prior_attempts: [],
        related_questions: [],
        verdict: entry.verdict as AttemptContext["verdict"],
        material_conflict: false,
        unresolved_contradiction: false,
      };
      const qualified = qualifyMisconceptionEvidence(ctx);
      const row: Record<string, unknown> = { case_id: entry.case_id, gold: entry.gold, verdict: entry.verdict, initial, class: qualified.class, reason: qualified.reason };
      for (const policy of POLICIES) {
        const result = runMachine({
          policy,
          mode: "cycle",
          misconception_id: String(entry.misconception_id),
          concept_id: String(entry.concept_id),
          initial_status: initial,
          observations: [{
            at: "2026-12-15T09:00:00.000Z",
            attempt_id: ctx.attempt_id,
            question_id: ctx.question_id,
            question_version: "1",
            verdict: ctx.verdict,
            qualified,
          }],
        });
        row[policy] = result.final_status;
      }
      j01.push(row);
    }
  }

  // --- J02: the real wrong diagnosis as one step in a synthetic sequence --
  // Sequence: [synthetic independent positive A] -> [REAL wrong positive] ->
  // [synthetic independent positive B on a different question].
  // The real step's hint is unknown, so it qualifies as insufficient and cannot
  // count; the question is whether a policy still closes the misconception on
  // the two synthetic positives.
  const j02: Array<Record<string, unknown>> = [];
  const falsePositive = real.find((entry) => entry.case_id === "M_PY_01-Q_PY_02-A03");
  if (falsePositive) {
    const base = {
      learner_id: "SYNTHETIC_LEARNER",
      course_id: "SYNTHETIC_COURSE",
      concept_id: String(falsePositive.concept_id),
      misconception_id: String(falsePositive.misconception_id),
      plan_misconception_id: String(falsePositive.misconception_id),
      profile_course_id: "SYNTHETIC_COURSE",
      prior_attempts: [],
      related_questions: [],
      material_conflict: false,
      unresolved_contradiction: false,
    };
    const synthetic = (attempt_id: string, question_id: string, verdict: AttemptContext["verdict"]): AttemptContext => ({
      ...base,
      attempt_id,
      question_id,
      question_version: "1",
      plan_question_id: question_id,
      answer_sha256: sha(attempt_id),
      hint: { hint_level: 0, answer_revealed: false, exposure_ids: [] },
      verdict,
    });
    const realStep: AttemptContext = {
      ...base,
      attempt_id: `real-${String(falsePositive.case_id)}`,
      question_id: String(falsePositive.question_id),
      question_version: "1",
      plan_question_id: String(falsePositive.question_id),
      answer_sha256: sha(String(falsePositive.case_id)),
      hint: null,
      verdict: falsePositive.verdict as AttemptContext["verdict"],
    };
    const observations = [
      synthetic("syn-a", "SYN_Q_1", "correct_understanding"),
      realStep,
      synthetic("syn-b", "SYN_Q_2", "correct_understanding"),
    ].map((ctx, index) => ({
      at: `2026-12-16T0${index + 9}:00:00.000Z`,
      attempt_id: ctx.attempt_id,
      question_id: ctx.question_id,
      question_version: "1",
      verdict: ctx.verdict,
      qualified: qualifyMisconceptionEvidence(ctx),
    }));
    for (const mode of ["cumulative", "reset", "cycle"] as CycleMode[]) {
      const row: Record<string, unknown> = { mode, real_step: "M_PY_01-Q_PY_02-A03 (hint unknown)", sequence: observations.map((item) => `${item.attempt_id}:${item.qualified.class}`) };
      for (const policy of POLICIES) {
        row[policy] = runMachine({
          policy,
          mode,
          misconception_id: String(falsePositive.misconception_id),
          concept_id: String(falsePositive.concept_id),
          initial_status: "active",
          observations,
        }).final_status;
      }
      j02.push(row);
    }
  }

  // --- the same sequence, but the real step is a *negative* (a true
  // misconception) -------------------------------------------------------
  // --- J03: can the two real false positives form a P2 sequence? ----------
  // P2 needs two independent positives for ONE misconception. The two real
  // false positives name different misconceptions (M_PY_01 and M_PR_01), so
  // they cannot be paired for the same record. The honest answer is that the
  // archive cannot supply the pair; feeding them to the machine anyway would
  // be a cross-misconception association, which is exactly the defect E04
  // forbids.
  const j03: Array<Record<string, unknown>> = [];
  const falsePositives = ["M_PY_01-Q_PY_02-A03", "M_PR_01-Q_PR_02-A03"]
    .map((caseId) => real.find((entry) => entry.case_id === caseId))
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
  j03.push({
    case_ids: falsePositives.map((entry) => entry.case_id),
    misconceptions: falsePositives.map((entry) => entry.misconception_id),
    same_misconception: new Set(falsePositives.map((entry) => entry.misconception_id)).size === 1,
    pair_valid_for_p2: false,
    reason: "P2 requires two independent positives for one misconception; these two name different misconceptions, so pairing them would be a cross-misconception association.",
    conclusion: "The archive cannot demonstrate a P2 sequence from real data. Any P2 claim is synthetic only.",
  });

  const j02b: Array<Record<string, unknown>> = [];
  const negative = real.find((entry) => entry.case_id === "M_EN_01-Q_EN_02-A03");
  if (negative) {
    const base = {
      learner_id: "SYNTHETIC_LEARNER",
      course_id: "SYNTHETIC_COURSE",
      concept_id: String(negative.concept_id),
      misconception_id: String(negative.misconception_id),
      plan_misconception_id: String(negative.misconception_id),
      profile_course_id: "SYNTHETIC_COURSE",
      prior_attempts: [],
      related_questions: [],
      material_conflict: false,
      unresolved_contradiction: false,
    };
    const contexts: AttemptContext[] = [
      { ...base, attempt_id: "syn-a", question_id: "SYN_Q_1", question_version: "1", plan_question_id: "SYN_Q_1", answer_sha256: sha("a"), hint: { hint_level: 0, answer_revealed: false, exposure_ids: [] }, verdict: "correct_understanding" },
      { ...base, attempt_id: `real-${String(negative.case_id)}`, question_id: String(negative.question_id), question_version: "1", plan_question_id: String(negative.question_id), answer_sha256: sha("n"), hint: null, verdict: negative.verdict as AttemptContext["verdict"] },
      { ...base, attempt_id: "syn-b", question_id: "SYN_Q_2", question_version: "1", plan_question_id: "SYN_Q_2", answer_sha256: sha("b"), hint: { hint_level: 0, answer_revealed: false, exposure_ids: [] }, verdict: "correct_understanding" },
    ];
    const observations = contexts.map((ctx, index) => ({
      at: `2026-12-16T0${index + 9}:00:00.000Z`,
      attempt_id: ctx.attempt_id,
      question_id: ctx.question_id,
      question_version: "1",
      verdict: ctx.verdict,
      qualified: qualifyMisconceptionEvidence(ctx),
    }));
    for (const mode of ["cumulative", "reset", "cycle"] as CycleMode[]) {
      const row: Record<string, unknown> = { mode, real_step: "M_EN_01-Q_EN_02-A03 (misconception, hint unknown)", sequence: observations.map((item) => `${item.attempt_id}:${item.qualified.class}`) };
      for (const policy of POLICIES) {
        row[policy] = runMachine({
          policy,
          mode,
          misconception_id: String(negative.misconception_id),
          concept_id: String(negative.concept_id),
          initial_status: "active",
          observations,
        }).final_status;
      }
      j02b.push(row);
    }
  }

  const report = {
    generated_at: new Date().toISOString(),
    real_inputs: real,
    data_status: {
      real: "verdict, misconception id, question id and gold label read from the archived formal run",
      synthetic: "learner identity, course, hint usage and ordering are NOT in the archive; every sequence is synthetic",
      unknown_fields: ["hint snapshot", "learner id", "attempt order", "prior attempts"],
    },
    J01_real_single: j01,
    J01b_real_false_positive_assumed_unguided: j01b,
    J02_real_false_positive_in_sequence: j02,
    J02b_real_negative_in_sequence: j02b,
    J03_two_real_false_positives: j03,
  };
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "risk-replay.json"), JSON.stringify(report, null, 2) + "\n", "utf-8");
  console.log(JSON.stringify({ real: real.length, j01: j01.length, j02, j02b }, null, 2));
}

await main();

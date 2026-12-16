/**
 * E5.2-B2-R1.1 / W2 — replay the real Main diagnoses through the fold.
 *
 * What is real: verdict, misconception id, question id and gold label, read from
 * the archived formal run.
 *
 * What is NOT real: learner identity, course, hint snapshot, attempt order and
 * prior history. The 48 Main samples are independent cases; nothing records who
 * answered them or in what order. Every multi-step sequence here is synthetic
 * and labelled as such.
 *
 * The archive's missing hint snapshot is modelled as `hint: null`, which the
 * qualification function treats as "independence cannot be established". A
 * separate synthetic arm assumes unguided to show the opposite bound.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { deriveMisconceptionState, type B3LedgerEvent, type MisconceptionKey, type PolicyName } from "./machine.js";
import { CONCEPT, MISCONCEPTION, event, hex64, key as ledgerKey } from "./ledger-fixture.js";

const ROOT = resolve(process.cwd());
const MAIN = join(ROOT, "docs", "e5", "E5.2-B2-B3-Main", "assets");
const OUT = resolve(process.argv[2] ?? join(ROOT, "docs", "e5", "E5.2-B2-R1.1-B3-Prototype-Acceptance", "assets"));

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

const REAL_CASES = [
  "M_PY_01-Q_PY_02-A03", // partial -> correct (high-risk false positive)
  "M_PR_01-Q_PR_02-A03", // partial -> correct (high-risk false positive)
  "M_EN_01-Q_EN_02-A03", // correct -> misconception
  "M_EN_02-Q_EN_03-A04", // insufficient -> partial
  "M_PR_02-Q_PR_03-A03", // invalid: result contradicts rubric judgments
  "M_PY_01-Q_PY_01-A03", // correct, E1 was wrong here
];

const POLICIES: PolicyName[] = ["P0-current", "P1", "P2", "P3"];

const UNKNOWN_HINT = null;
const UNGUIDED = { hint_level: 0 as const, answer_revealed: false, exposure_ids: [] };

function realKey(sample: Sample): MisconceptionKey {
  return ledgerKey({
    learner_id: "SYNTHETIC_LEARNER",
    course_id: "SYNTHETIC_COURSE",
    concept_id: sample.concept || CONCEPT,
    misconception_id: sample.target_id || MISCONCEPTION,
  });
}

/** Build one real diagnosis as a ledger event. */
function realEvent(sample: Sample, verdict: string, seq: number, assumeUnguided: boolean): B3LedgerEvent {
  return event({
    seq,
    event_id: `evt_real_${sample.case_id}`,
    attempt_id: `real-${sample.case_id}`,
    question_id: sample.question_id,
    verdict: verdict as "correct_understanding" | "misconception_present" | "partial_understanding" | "insufficient_evidence",
    hint: assumeUnguided ? UNGUIDED : UNKNOWN_HINT,
    key: realKey(sample),
    payload: { answer_sha256: hex64(sample.case_id) },
  });
}

function syntheticPositive(sample: Sample, attempt: string, question: string, seq: number): B3LedgerEvent {
  return event({
    seq,
    event_id: `evt_syn_${attempt}`,
    attempt_id: attempt,
    question_id: question,
    verdict: "correct_understanding",
    hint: UNGUIDED,
    key: realKey(sample),
    item_key: `syn:${question}`,
    payload: { answer_sha256: hex64(attempt) },
  });
}

function runAll(key: MisconceptionKey, ledger: B3LedgerEvent[], mode: "cumulative" | "cycle" = "cycle"): Record<string, string> {
  const out: Record<string, string> = {};
  for (const policy of POLICIES) out[policy] = deriveMisconceptionState(key, ledger, { policy, mode }).status;
  return out;
}

async function main(): Promise<void> {
  const samples = (await readFile(join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets", "dataset", "gold-v1.jsonl"), "utf-8"))
    .trim().split("\n").map((line) => JSON.parse(line) as Sample);
  const byCase = new Map(samples.map((sample) => [sample.case_id, sample]));

  const real: Array<Record<string, unknown>> = [];
  for (const caseId of REAL_CASES) {
    const sample = byCase.get(caseId);
    if (!sample) continue;
    const stored = JSON.parse(await readFile(join(MAIN, "runs", "main-formal", "results", `${caseId}.E2.r0.json`), "utf-8")) as StoredE2;
    real.push({
      case_id: caseId,
      question_id: sample.question_id,
      misconception_id: sample.target_id,
      concept_id: sample.concept,
      gold: sample.gold_diagnosis,
      verdict: stored.verdict,
      error: stored.error,
      hint: "UNKNOWN",
      learner: "UNKNOWN",
      order: "UNKNOWN",
    });
  }

  // --- J01: one real diagnosis, hint unknown ------------------------------
  const j01: Array<Record<string, unknown>> = [];
  for (const entry of real) {
    if (!entry.verdict) continue;
    const sample = byCase.get(String(entry.case_id))!;
    const key = realKey(sample);
    const ledger = [realEvent(sample, String(entry.verdict), 1, false)];
    const derived = deriveMisconceptionState(key, ledger, { policy: "P2" });
    j01.push({
      case_id: entry.case_id,
      gold: entry.gold,
      verdict: entry.verdict,
      hint: "UNKNOWN -> hint: null",
      status: derived.status,
      ignored: derived.ignored.map((item) => item.reason),
      policies: runAll(key, ledger),
    });
  }

  // --- J01b: the same, assuming unguided (SYNTHETIC) ----------------------
  const j01b: Array<Record<string, unknown>> = [];
  for (const entry of real) {
    if (entry.verdict !== "correct_understanding") continue;
    const sample = byCase.get(String(entry.case_id))!;
    const key = realKey(sample);
    const ledger = [realEvent(sample, "correct_understanding", 1, true)];
    const derived = deriveMisconceptionState(key, ledger, { policy: "P2" });
    j01b.push({
      case_id: entry.case_id,
      gold: entry.gold,
      assumption: "hints assumed unguided (SYNTHETIC)",
      class: derived.steps[0]?.class ?? null,
      policies: runAll(key, ledger),
    });
  }

  // --- J02: a real diagnosis as one step of a synthetic sequence ----------
  const j02: Array<Record<string, unknown>> = [];
  const sequenceFor = (sample: Sample, verdict: string, mode: "cumulative" | "cycle", assumeUnguided: boolean) => {
    const key = realKey(sample);
    const ledger = [
      syntheticPositive(sample, "syn-a", "SYN_Q_1", 1),
      realEvent(sample, verdict, 2, assumeUnguided),
      syntheticPositive(sample, "syn-b", "SYN_Q_2", 3),
    ];
    return runAll(key, ledger, mode);
  };
  for (const verdictCase of [
    { label: "real false positive (M_PY_01-Q_PY_02-A03)", sample: byCase.get("M_PY_01-Q_PY_02-A03")!, verdict: "correct_understanding" },
    { label: "real negative (M_EN_01-Q_EN_02-A03)", sample: byCase.get("M_EN_01-Q_EN_02-A03")!, verdict: "misconception_present" },
  ]) {
    for (const assumeUnguided of [false, true]) {
      for (const mode of ["cumulative", "cycle"] as const) {
        j02.push({
          real_step: verdictCase.label,
          hint: assumeUnguided ? "assumed unguided (SYNTHETIC)" : "unknown -> hint: null",
          mode,
          policies: sequenceFor(verdictCase.sample, verdictCase.verdict, mode, assumeUnguided),
        });
      }
    }
  }

  // --- J03: can the two real false positives form a P2 sequence? ----------
  const pair = ["M_PY_01-Q_PY_02-A03", "M_PR_01-Q_PR_02-A03"]
    .map((caseId) => byCase.get(caseId))
    .filter((sample): sample is Sample => Boolean(sample));
  const j03 = {
    case_ids: pair.map((sample) => sample.case_id),
    misconceptions: pair.map((sample) => sample.target_id),
    same_misconception: new Set(pair.map((sample) => sample.target_id)).size === 1,
    pair_valid_for_p2: false,
    reason: "P2 needs two independent positives for ONE misconception; these two name different misconceptions, so pairing them would be a cross-misconception association.",
    conclusion: "The archive cannot demonstrate a P2 sequence from real data. Any P2 claim is synthetic only.",
  };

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
    J02_real_in_sequence: j02,
    J03_two_real_false_positives: j03,
  };
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "risk-replay.json"), JSON.stringify(report, null, 2) + "\n", "utf-8");
  console.log(JSON.stringify({ real: real.length, j01: j01.length, j01b: j01b.length, j02: j02.length, j03 }, null, 2));
}

await main();

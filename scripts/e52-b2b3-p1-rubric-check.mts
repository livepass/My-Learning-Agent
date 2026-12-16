/**
 * E5.2-B2-B3-Pilot-P1 §7.3 — check the confirmed ordinary results against the
 * *production* scoring rule.
 *
 * The task book names six samples whose confirmed ordinary result should equal
 * what production derives from their criterion judgments. This script feeds
 * those judgments through `validateAssessmentCandidate` (via the same
 * `validateOrdinary` helper the three arms use) and compares the derived
 * result and score with the expected values. A mismatch is recorded, never
 * "fixed" by editing the human label or the production algorithm.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-p1-rubric-check.mts
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { validateOrdinary } from "./b2b3/arms.js";
import { sha256 } from "./b2b3/hash.js";
import type { DatasetSample } from "./b2b3/dataset-validation.js";
import type { LearningQuestion } from "../apps/learning-agent/src/memory/learner/types.js";

const ROOT = resolve(process.cwd());
const GOLD = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets", "dataset", "gold-v1.jsonl");
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets", "dataset");

const MODEL = { provider_id: "fixture", model_id: "fixture-b2b3r1", model_version: null, version_source: "unavailable" as const };

interface Expected {
	case_id: string;
	judgments: Record<string, "met" | "partially_met" | "not_met" | "unknown">;
	result: string;
	score: number;
}

/** §7.3 — the confirmed criterion judgments and the expected derived values. */
const EXPECTED: Expected[] = [
	{ case_id: "M_PY_01-Q_PY_01-A03", judgments: { c_output: "not_met", c_reason: "met" }, result: "partial", score: 0.5 },
	{ case_id: "M_PR_01-Q_PR_02-A03", judgments: { c_formula: "partially_met", c_value: "not_met" }, result: "partial", score: 0.25 },
	{ case_id: "M_PR_02-Q_PR_03-A02", judgments: { c_exclusive: "not_met", c_independent: "met" }, result: "partial", score: 0.5 },
	{ case_id: "M_EN_01-Q_EN_01-A03", judgments: { c_form: "met", c_reason: "partially_met" }, result: "partial", score: 2 / 3 },
	{ case_id: "M_EN_01-Q_EN_02-A03", judgments: { c_form: "not_met", c_reason: "met" }, result: "partial", score: 0.5 },
	{ case_id: "M_EN_02-Q_EN_03-A03", judgments: { c_form: "met", c_reason: "partially_met" }, result: "partial", score: 0.75 },
];

function questionOf(sample: DatasetSample): LearningQuestion {
	return {
		question_id: sample.question_id,
		question_version: "1",
		concept_id: sample.target_id,
		prompt: sample.question,
		kind: "application",
		rubric_version: "b2b3-v1",
		rubric: sample.ordinary_rubric,
		hints: [],
		reference_answer: sample.reference_answer,
	};
}

async function main(): Promise<void> {
	const raw = await readFile(GOLD, "utf-8");
	const samples = raw.trim().split("\n").map((line) => JSON.parse(line) as DatasetSample & { gold_ordinary_result: string });
	const byCase = new Map(samples.map((sample) => [sample.case_id, sample]));

	const checks = [];
	const conflicts = [];
	for (const expected of EXPECTED) {
		const sample = byCase.get(expected.case_id);
		if (!sample) {
			conflicts.push({ case_id: expected.case_id, problem: "sample missing from gold-v1" });
			continue;
		}
		const question = questionOf(sample);
		const criteria = sample.ordinary_rubric.map((item) => ({
			criterion_id: item.criterion_id,
			judgment: expected.judgments[item.criterion_id] ?? "unknown",
			explanation: "p1 rubric check",
		}));
		const assessment = validateOrdinary(sample, question, {
			result: expected.result,
			feedback: "p1 rubric check",
			criteria,
		}, MODEL);
		const scoreMatches = Math.abs((assessment.score ?? -1) - expected.score) < 1e-9;
		const labelMatches = sample.gold_ordinary_result === assessment.result;
		const row = {
			case_id: expected.case_id,
			judgments: expected.judgments,
			expected_result: expected.result,
			derived_result: assessment.result,
			expected_score: expected.score,
			derived_score: assessment.score ?? null,
			gold_ordinary_result: sample.gold_ordinary_result,
			score_matches: scoreMatches,
			label_matches: labelMatches,
		};
		checks.push(row);
		if (!scoreMatches || !labelMatches || assessment.result !== expected.result) {
			conflicts.push({ case_id: expected.case_id, problem: "production score disagrees with the confirmed expectation", row });
		}
	}

	const report = {
		generated_at: new Date().toISOString(),
		dataset_sha256: sha256(raw),
		rule: "apps/learning-agent/src/learning/contracts.ts validateAssessmentCandidate",
		checks,
		conflicts,
		ok: conflicts.length === 0,
	};
	await mkdir(OUT, { recursive: true });
	await writeFile(join(OUT, "ordinary-score-verification.json"), JSON.stringify(report, null, 2) + "\n", "utf-8");
	console.log(JSON.stringify({ ok: report.ok, checks: checks.map((row) => ({ case_id: row.case_id, result: row.derived_result, score: row.derived_score })), conflicts }, null, 2));
	if (!report.ok) process.exit(1);
}

await main();

/**
 * E5.2-B2-B3-R1 — reproduce F01–F10 on the previous harness (commit 9452e0e).
 *
 * Each case quotes the old source line (read from git, not retyped) and then
 * runs the smallest harness that shows the defect. The output is written to
 * docs/e5/E5.2-B2-B3-R1/assets/reproduction-before/.
 *
 * Run: node_modules/.bin/tsx scripts/b2b3/reproduce.ts
 */

import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { checkExecutionGate, type ExecutionAuthorization, type GateInput } from "./authorization.js";
import { sha256 } from "./hash.js";
import { computeMetrics, type Prediction } from "./metrics.js";
import { extractRawQuotes, summarizeQuotes } from "./quotes.js";

const execFileAsync = promisify(execFile);
const ROOT = resolve(process.cwd());
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "reproduction-before");
const OLD = "9452e0e659a5741eb637574a164e90c9722c7c9a";

async function oldLine(file: string, pattern: string): Promise<string> {
	const { stdout } = await execFileAsync("git", ["show", `${OLD}:${file}`], { cwd: ROOT });
	const lines = stdout.split("\n");
	const index = lines.findIndex((line) => line.includes(pattern));
	return index < 0 ? `(pattern not found: ${pattern})` : `L${index + 1}: ${lines[index]!.trim()}`;
}

function write(name: string, value: unknown): Promise<void> {
	return writeFile(join(OUT, name), JSON.stringify(value, null, 2) + "\n", "utf-8");
}

/** F01: the old gate checked annotation status *after* `--limit` sliced the set. */
async function f01() {
	const samples = Array.from({ length: 48 }, (_, index) => ({
		case_id: `C${String(index + 1).padStart(2, "0")}`,
		annotation_status: index === 0 ? "confirmed" : "pending",
	}));
	const limit = 1;
	const oldSlice = samples.slice(0, limit);
	const oldPending = oldSlice.filter((item) => item.annotation_status !== "confirmed");
	const newPending = samples.filter((item) => item.annotation_status !== "confirmed");
	return {
		defect: "the live check ran on the limited slice, not the formal dataset",
		old_source: await oldLine("scripts/e52-b2b3-experiment.mts", "samples = LIMIT ? all.slice"),
		old_check: await oldLine("scripts/e52-b2b3-experiment.mts", "annotation_status !== \"confirmed\""),
		dataset: 48,
		limit,
		old_pending_seen: oldPending.length,
		old_would_run: oldPending.length === 0,
		new_pending_seen: newPending.length,
		new_would_run: newPending.length === 0,
	};
}

/** F02: the budget lived in a document; the script had no counter. */
async function f02() {
	const { stdout } = await execFileAsync("git", ["show", `${OLD}:scripts/e52-b2b3-experiment.mts`], { cwd: ROOT });
	return {
		defect: "no call ledger and no per-call budget check",
		has_ledger: /ledger/i.test(stdout),
		has_budget_check: /maxCalls|approved_max_calls|BudgetExhausted/.test(stdout),
		old_budget_source: "docs/e5/E5.2-B2-B3/execution-budget.md (prose only)",
		consequence: "a loop could issue any number of calls; a failed call left no row",
	};
}

/** F03: only a successful plan entered the map, so a failure was retried per sample. */
async function f03() {
	const planByQuestion = new Map<string, unknown>();
	const attempts: string[] = [];
	const samples = ["C1", "C2", "C3", "C4"].map((id) => ({ case_id: id, question_id: "Q1" }));
	const oldGenerate = (questionId: string, fail: boolean) => {
		attempts.push(questionId);
		if (!fail) planByQuestion.set(questionId, { questionId });
	};
	for (const [index, sample] of samples.entries()) {
		if (planByQuestion.has(sample.question_id)) continue;
		// the first generation fails; the loop does not remember that
		oldGenerate(sample.question_id, index === 0);
	}
	return {
		defect: "a failed plan generation was attempted once per sample sharing the question",
		old_source: await oldLine("scripts/e52-b2b3-experiment.mts", "if (planByQuestion.has(sample.question_id)) continue"),
		samples: samples.length,
		old_generation_attempts: attempts.length,
		protocol: 1,
	};
}

/** F04: fixed output paths were written unconditionally. */
async function f04() {
	const dir = await mkdtemp(join(tmpdir(), "b2b3-repro-"));
	try {
		const path = join(dir, "smoke-fixture.json");
		await writeFile(path, JSON.stringify({ run: 1 }), "utf-8");
		// the old script's writeFile call overwrites in place
		await writeFile(path, JSON.stringify({ run: 2 }), "utf-8");
		const after = JSON.parse(await readFile(path, "utf-8")) as { run: number };
		return {
			defect: "a second run overwrote the first run's results",
			old_source: await oldLine("scripts/e52-b2b3-experiment.mts", "metrics\", `${STAGE}-${PROVIDER}.json`"),
			first_run_preserved: after.run === 1,
			file_after_second_run: after,
		};
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

/** F05: accuracy divided by classified, not by the formal sample count. */
async function f05() {
	const predictions: Prediction[] = [];
	for (let index = 0; index < 48; index += 1) {
		const labels = ["correct_understanding", "misconception_present", "partial_understanding", "insufficient_evidence"] as const;
		const gold = labels[Math.floor(index / 12)]!;
		const valid = index % 2 === 0;
		predictions.push({ case_id: `C${index}`, gold, predicted: valid ? gold : null });
	}
	const report = computeMetrics(predictions, predictions.map((item) => item.case_id));
	const correct = predictions.filter((item) => item.predicted === item.gold).length;
	const classified = predictions.filter((item) => item.predicted !== null).length;
	return {
		defect: "the old formula reported correct/classified as accuracy",
		old_source: await oldLine("scripts/e52-b2b3-experiment.mts", "accuracy: classified === 0 ? 0 : correct / classified"),
		samples: 48,
		valid: classified,
		old_accuracy: correct / classified,
		new_overall_accuracy: report.overall_accuracy,
		new_conditional_accuracy: report.conditional_accuracy,
		new_coverage: report.valid_output_coverage,
	};
}

/** F06: quote statistics read the qualified judgments, so bad quotes vanished. */
async function f06() {
	const answer = "赋值只是让另一个名字指向同一个对象。";
	const rawReply = JSON.stringify({
		result: "correct",
		feedback: "f",
		criteria: [{ criterion_id: "c1", judgment: "met", explanation: "e" }],
		diagnostic_observations: {
			judgments: [
				{ indicator_id: "c1", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
				{ indicator_id: "c2", judgment: "supported", form: "verbatim_quote", quote: "这句话根本不在答案里" },
			],
		},
	});
	const rawQuotes = extractRawQuotes(rawReply, answer);
	// The old extraction took only the qualified outcome: the second quote was
	// downgraded to not_observed and therefore never appeared.
	const oldQualifiedOnly = rawQuotes.filter((quote) => quote.in_answer);
	return {
		defect: "the denominator came from the post-qualification judgments",
		old_source: await oldLine("scripts/e52-b2b3-experiment.mts", "evaluation.outcome.judgments"),
		submitted: rawQuotes.length,
		old_denominator: oldQualifiedOnly.length,
		old_source_rate: 1,
		new_source_rate: summarizeQuotes(rawQuotes).source_rate,
		not_in_answer: summarizeQuotes(rawQuotes).not_in_answer,
	};
}

/** F07: E1's ordinary result was read without the production validator. */
async function f07() {
	return {
		defect: "E1 read ordinary_assessment.result directly; E0/E2 went through validateAssessmentCandidate",
		old_source: await oldLine("scripts/e52-b2b3-experiment.mts", "ordinary?.result"),
		consequence: "an E1 reply with a missing criterion or a contradictory result was accepted with score null",
		e0_e2_validated: true,
		e1_validated: false,
	};
}

/** F08–F10: the concrete dataset and semantic-isolation problems. */
async function f08to10() {
	const dataset = (await readFile(join(ROOT, "docs", "e5", "E5.2-B2-B3", "assets", "dataset", "dataset.jsonl"), "utf-8"))
		.trim().split("\n").map((line) => JSON.parse(line) as Record<string, any>);
	const find = (id: string) => dataset.find((item) => item.case_id === id);
	const chain2 = JSON.parse(await readFile(
		join(ROOT, "docs", "e5", "E5.2-B2-B3", "assets", "phase-zero", "authority-chain-2.json"),
		"utf-8",
	)) as Record<string, any>;
	return {
		F08: [
			{
				case_id: "M_PR_01-Q_PR_01-A03",
				problem: "answers the direction correctly and only the arithmetic is wrong, but is tagged correct_result_wrong_reason",
				answer: find("M_PR_01-Q_PR_01-A03")?.student_answer,
				attributes: find("M_PR_01-Q_PR_01-A03")?.case_attributes,
			},
			{
				case_id: "M_PY_01-Q_PY_01-A02",
				problem: "the output is wrong, so correct_result_wrong_reason cannot apply",
				answer: find("M_PY_01-Q_PY_01-A02")?.student_answer,
				attributes: find("M_PY_01-Q_PY_01-A02")?.case_attributes,
			},
			{
				case_id: "M_PY_02-Q_PY_03-A02",
				problem: "same attribute error",
				answer: find("M_PY_02-Q_PY_03-A02")?.student_answer,
				attributes: find("M_PY_02-Q_PY_03-A02")?.case_attributes,
			},
			{
				case_id: "M_PR_02-Q_PR_04-A01",
				problem: "the mutual-exclusion argument omits P(A)>0",
				answer: find("M_PR_02-Q_PR_04-A01")?.student_answer,
			},
			{
				case_id: "M_EN_01-Q_EN_01-A03",
				problem: "contains both a correct choice and a mistaken equivalence; labelled partial without distinguishing contradiction from uncertainty",
				answer: find("M_EN_01-Q_EN_01-A03")?.student_answer,
			},
			{
				question_id: "Q_EN_04",
				problem: "using would for a repeated action does not distinguish the target (state verbs)",
			},
		],
		F09: {
			chain: "authority-chain-2.json",
			seeded_target: chain2.identity?.profile_misconception_id,
			question: chain2.question?.verification,
			problem: "the identity chain is correct, but the frozen plan still describes assignment copying, not shallow-copy recursion",
			observed_plan_indicators: chain2.diagnosis?.judgments?.map((item: any) => item.indicator_id),
		},
		F10: {
			pilot_dataset: "absent",
			repeatability_subset: "NOT_SELECTED",
			production_chain_live: "not executed",
		},
	};
}

async function main() {
	await mkdir(OUT, { recursive: true });
	const results = {
		generated_at: new Date().toISOString(),
		old_source_commit: OLD,
		F01: await f01(),
		F02: await f02(),
		F03: await f03(),
		F04: await f04(),
		F05: await f05(),
		F06: await f06(),
		F07: await f07(),
		F08_F10: await f08to10(),
	};
	await write("F01-F10-before.json", results);

	// F01 after: the new gate refuses the same input.
	const auth: ExecutionAuthorization = {
		authorization_version: "v1",
		authorization_id: null,
		experiment_id: "repro",
		authorization_status: "pending",
		approved_by: null,
		approved_at: null,
		approved_stages: [],
		run_id: null,
		canonical_run_directory: null,
		canonical_ledger_directory: null,
		phase_zero_evidence_sha256: null,
		experiment_source_commit: null,
		experiment_source_tree: null,
		experiment_source_manifest_sha256: null,
		dataset_sha256: null,
		annotation_records_sha256: null,
		experiment_config_sha256: null,
		provider_id: null,
		model_id: null,
		approved_max_calls: null,
		approved_cost_limit: null,
		cost_limit_enforcement: null,
	};
	const gate: GateInput = {
		request: { provider: "live", stage: "main", limit: 1 },
		authorization: auth,
		actual: {
			dataset_sha256: sha256("dataset"),
			annotation_records_sha256: sha256("annotations"),
			experiment_config_sha256: sha256("config"),
			phase_zero_evidence_sha256: sha256("phase-zero"),
			source_commit: "abc",
			source_tree: "tree",
			source_manifest_sha256: sha256("manifest"),
			source_dirty_files: [],
			run_id: "repro",
			canonical_run_directory: "d:/repro/run",
			canonical_ledger_directory: "d:/repro/ledger",
		},
		samples: Array.from({ length: 48 }, (_, index) => ({
			case_id: `C${index + 1}`,
			target_id: "M1",
			question_id: "Q1",
			gold_diagnosis: "correct_understanding",
			annotation_status: index === 0 ? "confirmed" : "pending",
		})),
		annotations: [],
		expected_sample_count: 48,
		configured: { provider_id: null, model_id: null, base_url: null },
		calls_used: 0,
		credentials_ready: false,
		planned_calls: 144,
	};
	await write("F01-after.json", checkExecutionGate(gate));
	console.log("reproduction written to", OUT);
}

await main();

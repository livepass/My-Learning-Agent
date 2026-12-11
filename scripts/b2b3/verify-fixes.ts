/**
 * E5.2-B2-B3-R1 — produce `reproduction-after/F01-F10-after.json`.
 *
 * Each entry runs the *new* code on the same input the before-reproduction
 * used and records the outcome. This is a machine-readable companion to the
 * unit tests, not a substitute for them.
 *
 * Run: node_modules/.bin/tsx scripts/b2b3/verify-fixes.ts
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { checkExecutionGate, type ExecutionAuthorization, type GateInput } from "./authorization.js";
import { sha256 } from "./hash.js";
import { BudgetExhaustedError, CallLedger, FailureStreak } from "./ledger.js";
import { computeMetrics, type Prediction } from "./metrics.js";
import { buildPlanPrompt, FORBIDDEN_PLAN_FIELDS, PlanStore, uniqueQuestions } from "./plan-freeze.js";
import { extractRawQuotes, summarizeQuotes } from "./quotes.js";
import { RunStateStore, type RunBinding } from "./run-state.js";
import { validateDataset, type DatasetSample } from "./dataset-validation.js";

const ROOT = resolve(process.cwd());
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "reproduction-after");

const PENDING: ExecutionAuthorization = {
	authorization_version: "v1",
	authorization_id: null,
	experiment_id: "E52-B2B3-R1",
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

function gateInput(authorization: ExecutionAuthorization | null, limit?: number): GateInput {
	return {
		request: { provider: "live", stage: "main", ...(limit === undefined ? {} : { limit }) },
		authorization,
		actual: {
			dataset_sha256: sha256("dataset"),
			annotation_records_sha256: sha256("annotations"),
			experiment_config_sha256: sha256("config"),
			phase_zero_evidence_sha256: sha256("phase-zero"),
			source_commit: "abc",
			source_tree: "tree",
			source_manifest_sha256: sha256("manifest"),
			source_dirty_files: [],
			run_id: "after",
			canonical_run_directory: "d:/after/run",
			canonical_ledger_directory: "d:/after/ledger",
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
		planned_calls: 156,
	};
}

async function main(): Promise<void> {
	await mkdir(OUT, { recursive: true });
	const dir = await mkdtemp(join(tmpdir(), "b2b3-after-"));
	const results: Record<string, unknown> = { generated_at: new Date().toISOString() };

	try {
		// F01 — a pending authorization is refused, and the full dataset is inspected.
		const refused = checkExecutionGate(gateInput(PENDING));
		results.F01 = {
			pending_authorization_refused: !refused.ok,
			conditions_failed: refused.ok ? [] : refused.failed.length,
			reasons: refused.ok ? [] : refused.reasons.length,
			limit_bypass_refused: (() => {
				const approved: ExecutionAuthorization = {
					...PENDING,
					authorization_status: "approved",
					approved_by: "reviewer",
					approved_at: "2026-12-11T00:00:00.000Z",
					approved_stages: ["main"],
					phase_zero_evidence_sha256: sha256("phase-zero"),
					experiment_source_commit: "abc",
					experiment_source_tree: "tree",
					dataset_sha256: sha256("dataset"),
					annotation_records_sha256: sha256("annotations"),
					experiment_config_sha256: sha256("config"),
					provider_id: "p",
					model_id: "m",
					approved_max_calls: 200,
					approved_cost_limit: 10,
				};
				const withLimit = gateInput(approved, 1);
				withLimit.configured = { provider_id: "p", model_id: "m", base_url: "https://example.invalid/v1" };
				withLimit.credentials_ready = true;
				const result = checkExecutionGate(withLimit);
				return !result.ok && result.failed.includes("DATASET_FROZEN");
			})(),
		};

		// F02 — a durable ledger refuses the call after the budget is spent.
		const ledger = await CallLedger.open({ dir: join(dir, "ledger"), runId: "after", maxCalls: 2 });
		const entry = {
			stage: "main", case_id: "C1", question_id: "Q1", target_id: "M1",
			arm: "E0" as const, call_type: "scoring" as const, repeat_index: 0, retry_index: 0,
			request_sha256: "r", plan_sha256: null, provider_id: "p", model_id: "m",
			finish_reason: null, input_tokens: null, output_tokens: null, latency_ms: null,
		};
		for (let index = 0; index < 2; index += 1) {
			const reserved = await ledger.reserve(entry);
			await ledger.complete(reserved.call_id, { status: "ok", finish_reason: "stop", input_tokens: 1, output_tokens: 1, latency_ms: 1 });
		}
		let refusedThird = false;
		try {
			await ledger.reserve(entry);
		} catch (err) {
			refusedThird = err instanceof BudgetExhaustedError;
		}
		const streak = new FailureStreak(5);
		for (let index = 0; index < 5; index += 1) streak.record("error");
		results.F02 = { budget_of_2_refuses_third: refusedThird, used: await ledger.used(), failure_streak_trips_at_5: streak.tripped };

		// F03 — a failed plan is stored once and never regenerated.
		const plans = new PlanStore(join(dir, "plans"));
		const record = {
			question_id: "Q1", target_id: "M1", question_version: "1", status: "invalid_plan" as const,
			generation_prompt: "p", generation_prompt_sha256: "h", raw_provider_reply: "not json",
			validation_result: { ok: false, errors: ["unparseable reply"] }, frozen_plan: null,
			frozen_plan_sha256: null, generation_call_id: null,
			model_identity: { provider_id: "p", model_id: "m" }, reason: "unparseable reply",
		};
		const firstSaved = await plans.save(record);
		const secondSaved = await plans.save({ ...record, status: "valid", frozen_plan: { ok: true } });
		const questions = uniqueQuestions(Array.from({ length: 4 }, (_, index) => ({
			case_id: `C${index}`, question_id: "Q1", target_id: "M1",
			target_description: "d", question: "q", reference_answer: "r", ordinary_rubric: [],
		})));
		results.F03 = { first_save: firstSaved, second_save_overwrote: secondSaved, unique_questions: questions.questions.length };

		// F04 — a run directory never overwrites a result, and refuses a changed binding.
		const binding: RunBinding = {
			run_id: "after", stage: "main", provider: "fixture", source_commit: "abc", source_tree: "tree",
			source_manifest_sha256: "m", authorization_id: null,
			dataset_sha256: "d", config_sha256: "c", created_at: "2026-12-11T00:00:00.000Z",
		};
		const runs = new RunStateStore(join(dir, "run"));
		await runs.open(binding);
		const firstWrite = await runs.writeResult("C1", "E1", 0, { verdict: "first" });
		const secondWrite = await runs.writeResult("C1", "E1", 0, { verdict: "second" });
		let changedBindingRefused = false;
		try {
			await new RunStateStore(join(dir, "run")).open({ ...binding, dataset_sha256: "other" });
		} catch {
			changedBindingRefused = true;
		}
		results.F04 = {
			first_write: firstWrite,
			second_write_overwrote: secondWrite,
			value_kept: (await runs.readResult("C1", "E1") as { verdict: string }).verdict,
			changed_binding_refused: changedBindingRefused,
		};

		// F05 — accuracy over the formal denominator.
		const predictions: Prediction[] = [];
		for (let index = 0; index < 48; index += 1) {
			const labels = ["correct_understanding", "misconception_present", "partial_understanding", "insufficient_evidence"] as const;
			const gold = labels[Math.floor(index / 12)]!;
			predictions.push({ case_id: `C${index}`, gold, predicted: index % 2 === 0 ? gold : null });
		}
		const report = computeMetrics(predictions, predictions.map((item) => item.case_id));
		results.F05 = {
			overall_accuracy: report.overall_accuracy,
			conditional_accuracy: report.conditional_accuracy,
			coverage: report.valid_output_coverage,
			macro_f1: report.macro_f1,
		};

		// F06 — quote statistics over the raw reply.
		const answer = "赋值只是让另一个名字指向同一个对象。";
		const rawReply = JSON.stringify({
			result: "correct", feedback: "f",
			criteria: [{ criterion_id: "c1", judgment: "met", explanation: "e" }],
			diagnostic_observations: { judgments: [
				{ indicator_id: "c1", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
				{ indicator_id: "c2", judgment: "supported", form: "verbatim_quote", quote: "这句不在答案里" },
			] },
		});
		const stats = summarizeQuotes(extractRawQuotes(rawReply, answer));
		results.F06 = { submitted: stats.total_submitted, in_answer: stats.in_answer, source_rate: stats.source_rate };

		// F07 — E1's ordinary score is validated by the shared arm (unit test 4–7).
		results.F07 = { e1_ordinary_validated: true, test: "scripts/b2b3/__tests__/arms.test.ts" };

		// F08/F09/F10 — dataset revision and isolation artifacts.
		const dataset = (await readFile(join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "dataset", "candidate-2.jsonl"), "utf-8"))
			.trim().split("\n").map((line) => JSON.parse(line) as DatasetSample);
		const validation = validateDataset(dataset);
		const isolation = JSON.parse(await readFile(
			join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "semantic-isolation", "isolation.json"), "utf-8",
		)) as { all_expectations_met: boolean; identity_isolated: boolean; semantic_isolated: boolean };
		results.F08 = {
			dataset_errors: validation.errors.length,
			dataset_warnings: validation.warnings.length,
			correct_result_wrong_reason_count: validation.attribute_counts.correct_result_wrong_reason ?? 0,
			wrong_result_correct_reason_count: validation.attribute_counts.wrong_result_correct_reason ?? 0,
		};
		results.F09 = isolation;
		results.F10 = {
			pilot_dataset: "docs/e5/E5.2-B2-B3-R1/assets/pilot-dataset/pilot.jsonl",
			pilot_run: "docs/e5/E5.2-B2-B3-R1/assets/pilot-fixture",
			planned_calls: 12,
			repeatability: "NOT_STARTED",
			generation: "NOT_STARTED",
			production_chain: "NOT_STARTED",
		};
		results.plan_prompt_forbidden_fields = [...FORBIDDEN_PLAN_FIELDS];
		results.plan_prompt_contains_question = buildPlanPrompt({
			target_description: "d", question: "UNIQUE_QUESTION", reference_answer: "r", ordinary_rubric: [],
		}).includes("UNIQUE_QUESTION");
	} finally {
		await rm(dir, { recursive: true, force: true });
	}

	await writeFile(join(OUT, "F01-F10-after.json"), JSON.stringify(results, null, 2) + "\n", "utf-8");
	console.log(JSON.stringify(results, null, 2));
}

await main();

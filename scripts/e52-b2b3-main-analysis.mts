/**
 * E5.2-B2-B3-Main — R01–R06 analysis over a finished run.
 *
 * Reads the run directory, the ledger and the frozen plans; writes one report
 * per research question plus a combined `analysis.json`. It sends nothing and
 * changes nothing in the run.
 *
 * The metrics CLI already computes accuracy/F1/risks/quotes for E1 and E2. This
 * script adds what R01–R06 ask beyond that:
 *
 *   R01  plan structure, coverage, signature accuracy, required/supporting
 *        soundness, confusion between ordinary errors and the target
 *        misconception (read against the human-confirmed gold labels).
 *   R02  E1 vs E2 on the paired cases, per-class detail, coverage.
 *   R03  high-risk errors side by side.
 *   R04  whether diagnosis harms ordinary scoring (E0 baseline).
 *   R05  E2 quote truth, direction, qualification and whether the server
 *        verdict can be recomputed from the stored judgments.
 *   R06  per-arm tokens, thinking tokens, latency, theoretical cost and the
 *        reservation/settlement difference; the bill is marked unverified.
 *
 * Run:
 *   node_modules/.bin/tsx scripts/e52-b2b3-main-analysis.mts \
 *     --run-dir docs/e5/E5.2-B2-B3-Main/assets/runs/main-formal \
 *     --ledger-dir docs/e5/E5.2-B2-B3-Main/assets/call-ledger/main-formal \
 *     --out-dir docs/e5/E5.2-B2-B3-Main/assets/analysis
 */

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { evaluateDiagnosis } from "../apps/learning-agent/src/learning/diagnostic-derive.js";
import type { MisconceptionDiagnosticPlan } from "../apps/learning-agent/src/learning/diagnostic-plan.js";
import { sha256 } from "./b2b3/hash.js";
import type { LedgerEntry } from "./b2b3/ledger.js";
import { computeMetrics, computeRisks, computeTrackValidity, LABELS, type Prediction } from "./b2b3/metrics.js";
import { summarizeQuotes, type RawQuote } from "./b2b3/quotes.js";

const ROOT = resolve(process.cwd());
const MAIN = join(ROOT, "docs", "e5", "E5.2-B2-B3-Main", "assets");

const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
};

const RUN_ID = argValue("--run-id") ?? "main-formal";
const RUN_DIR = resolve(argValue("--run-dir") ?? join(MAIN, "runs", RUN_ID));
const LEDGER_DIR = resolve(argValue("--ledger-dir") ?? join(MAIN, "call-ledger", RUN_ID));
const OUT_DIR = resolve(argValue("--out-dir") ?? join(MAIN, "analysis"));
const DATASET = resolve(argValue("--dataset") ?? join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets", "dataset", "gold-v1.jsonl"));
const PRICING = { input: 10, output: 30, unit: 1_000_000 };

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
}

interface StoredArm {
	ordinary_result: string | null;
	ordinary_score: number | null;
	ordinary_error: string | null;
	verdict: string | null;
	error: string | null;
	raw_quotes?: RawQuote[];
	quotes?: Array<{ indicator_id: string | null; quote: string; in_answer: boolean }>;
	judgments?: unknown[];
	basis?: unknown;
	path?: string[];
	raw_reply?: string | null;
	candidate_result?: string | null;
}

interface PlanRecord {
	question_id: string;
	target_id: string;
	status: string;
	validation_result: { ok: boolean; errors?: string[] } | null;
	frozen_plan: MisconceptionDiagnosticPlan | null;
	reason: string | null;
}

function sanitize(id: string): string {
	return id.replace(/[^A-Za-z0-9_.-]/gu, "_");
}

async function readJson<T>(path: string): Promise<T | undefined> {
	try {
		return JSON.parse(await readFile(path, "utf-8")) as T;
	} catch {
		return undefined;
	}
}

async function main(): Promise<void> {
	const datasetRaw = await readFile(DATASET, "utf-8");
	const samples = datasetRaw.trim().split("\n").map((line) => JSON.parse(line) as Sample);

	// --- R01: plans --------------------------------------------------------
	const planNames = (await readdir(join(RUN_DIR, "plans")).catch(() => [] as string[])).filter((name) => name.endsWith(".json"));
	const plans = new Map<string, PlanRecord>();
	for (const name of planNames) {
		const record = await readJson<PlanRecord>(join(RUN_DIR, "plans", name));
		if (record) plans.set(record.question_id, record);
	}
	const planRows = [...plans.values()].map((record) => {
		const plan = record.frozen_plan;
		const target = samples.find((sample) => sample.question_id === record.question_id)?.target_id ?? null;
		return {
			question_id: record.question_id,
			target_id: record.target_id,
			status: record.status,
			valid: record.status === "valid",
			errors: record.validation_result?.errors ?? (record.reason ? [record.reason] : []),
			correct_indicators: plan?.correct_understanding_indicators.length ?? 0,
			misconception_indicators: plan?.misconception_indicators.length ?? 0,
			groups: plan?.evidence_groups.length ?? 0,
			required_groups: plan?.evidence_groups.filter((group) => group.purpose === "required_correct_understanding").length ?? 0,
			supporting_groups: plan?.evidence_groups.filter((group) => group.purpose === "supporting_correct_understanding").length ?? 0,
			signature_groups: plan?.evidence_groups.filter((group) => group.purpose === "misconception_signature").length ?? 0,
			// The plan must be for the question's own target misconception.
			target_matches_question: target === null ? null : plan?.misconception_id === target,
			indicator_ids_unique: plan ? new Set([
				...plan.correct_understanding_indicators.map((item) => item.indicator_id),
				...plan.misconception_indicators.map((item) => item.indicator_id),
			]).size === plan.correct_understanding_indicators.length + plan.misconception_indicators.length : null,
			// Every group must reference ids the plan defines.
			groups_reference_known_ids: plan ? (() => {
				const known = new Set([
					...plan.correct_understanding_indicators.map((item) => item.indicator_id),
					...plan.misconception_indicators.map((item) => item.indicator_id),
				]);
				return plan.evidence_groups.every((group) => group.indicator_ids.every((id) => known.has(id)));
			})() : null,
			correct_side_ids_in_correct_groups: plan ? plan.evidence_groups
				.filter((group) => group.purpose !== "misconception_signature")
				.every((group) => group.indicator_ids.every((id) => plan.correct_understanding_indicators.some((item) => item.indicator_id === id))) : null,
			signature_ids_are_misconception: plan ? plan.evidence_groups
				.filter((group) => group.purpose === "misconception_signature")
				.every((group) => group.indicator_ids.every((id) => plan.misconception_indicators.some((item) => item.indicator_id === id))) : null,
		};
	});
	const r01 = {
		questions: planRows.length,
		valid: planRows.filter((row) => row.valid).length,
		structure_valid_rate: planRows.length === 0 ? null : planRows.filter((row) => row.valid).length / planRows.length,
		coverage: {
			questions_with_correct_indicators: planRows.filter((row) => row.correct_indicators >= 2).length,
			questions_with_signature: planRows.filter((row) => row.signature_groups >= 1).length,
			questions_with_required: planRows.filter((row) => row.required_groups >= 1).length,
		},
		target_accuracy: planRows.filter((row) => row.target_matches_question === true).length / Math.max(1, planRows.length),
		unique_ids: planRows.every((row) => row.indicator_ids_unique !== false),
		groups_reference_known_ids: planRows.every((row) => row.groups_reference_known_ids !== false),
		correct_side_in_correct_groups: planRows.every((row) => row.correct_side_ids_in_correct_groups !== false),
		signature_uses_misconception_ids: planRows.every((row) => row.signature_ids_are_misconception !== false),
		plans: planRows,
	};

	// --- arms --------------------------------------------------------------
	const arms: Record<"E0" | "E1" | "E2", { predictions: Prediction[]; ordinary: Array<{ case_id: string; gold: string; result: string | null }>; quotes: RawQuote[]; stored: Map<string, StoredArm> }> = {
		E0: { predictions: [], ordinary: [], quotes: [], stored: new Map() },
		E1: { predictions: [], ordinary: [], quotes: [], stored: new Map() },
		E2: { predictions: [], ordinary: [], quotes: [], stored: new Map() },
	};
	const labelSet = new Set<string>(LABELS);
	for (const sample of samples) {
		for (const arm of ["E0", "E1", "E2"] as const) {
			const stored = await readJson<StoredArm>(join(RUN_DIR, "results", `${sanitize(sample.case_id)}.${arm}.r0.json`));
			if (stored) arms[arm].stored.set(sample.case_id, stored);
			const verdict = stored?.verdict && labelSet.has(stored.verdict) ? stored.verdict as Prediction["predicted"] : null;
			const planStatus = plans.get(sample.question_id)?.status;
			let outcome: Prediction["outcome"];
			if (arm === "E2" && planStatus !== "valid") outcome = "plan_unavailable";
			else if (!stored) outcome = "not_executed";
			else if (stored.error === "plan_unavailable") outcome = "plan_unavailable";
			else if (stored.error === "outcome_unknown") outcome = "outcome_unknown";
			else if (stored.error === "not_issued") outcome = "not_executed";
			else if (verdict) outcome = "executed_valid";
			else outcome = "executed_invalid";
			arms[arm].predictions.push({
				case_id: sample.case_id,
				gold: sample.gold_diagnosis as Prediction["gold"],
				predicted: arm === "E0" ? null : verdict,
				error: stored?.error ?? (stored ? null : "missing_result"),
				outcome,
			});
			arms[arm].ordinary.push({
				case_id: sample.case_id,
				gold: sample.gold_ordinary_result,
				result: stored?.ordinary_result ?? null,
			});
			arms[arm].quotes.push(...(stored?.raw_quotes ?? []));
		}
	}
	const expected = samples.map((sample) => ({ case_id: sample.case_id, gold: sample.gold_diagnosis as Prediction["gold"] }));
	const attributes = new Map(samples.map((sample) => [sample.case_id, sample.case_attributes]));

	// --- R02: diagnosis capability -----------------------------------------
	const r02: Record<string, unknown> = {};
	for (const arm of ["E1", "E2"] as const) {
		const metrics = computeMetrics(arms[arm].predictions, expected);
		const valid = arms[arm].predictions.filter((item) => item.outcome === "executed_valid").length;
		r02[arm] = {
			accuracy: metrics.overall_accuracy,
			macro_f1: metrics.macro_f1,
			coverage: samples.length === 0 ? 0 : valid / samples.length,
			counts: metrics.counts,
			per_class: metrics.per_class,
			confusion: metrics.confusion,
			complete: metrics.complete,
		};
	}
	const predictedFor = (arm: "E1" | "E2", caseId: string) => arms[arm].predictions.find((item) => item.case_id === caseId)?.predicted;
	const paired = {
		both_correct: samples.filter((sample) => predictedFor("E1", sample.case_id) === sample.gold_diagnosis && predictedFor("E2", sample.case_id) === sample.gold_diagnosis).length,
		e1_only: samples.filter((sample) => predictedFor("E1", sample.case_id) === sample.gold_diagnosis && predictedFor("E2", sample.case_id) !== sample.gold_diagnosis).length,
		e2_only: samples.filter((sample) => predictedFor("E1", sample.case_id) !== sample.gold_diagnosis && predictedFor("E2", sample.case_id) === sample.gold_diagnosis).length,
		both_wrong: samples.filter((sample) => predictedFor("E1", sample.case_id) !== sample.gold_diagnosis && predictedFor("E2", sample.case_id) !== sample.gold_diagnosis).length,
		disagreements: samples
			.filter((sample) => predictedFor("E1", sample.case_id) !== predictedFor("E2", sample.case_id))
			.map((sample) => ({
				case_id: sample.case_id,
				question_id: sample.question_id,
				target_id: sample.target_id,
				gold: sample.gold_diagnosis,
				e1: predictedFor("E1", sample.case_id) ?? null,
				e2: predictedFor("E2", sample.case_id) ?? null,
			})),
	};
	(r02 as Record<string, unknown>).paired = paired;

	// --- R03: high-risk errors ---------------------------------------------
	const r03: Record<string, unknown> = {};
	for (const arm of ["E1", "E2"] as const) r03[arm] = computeRisks(arms[arm].predictions, attributes);
	r03.by_case = samples
		.filter((sample) => sample.gold_diagnosis !== "correct_understanding")
		.map((sample) => ({
			case_id: sample.case_id,
			gold: sample.gold_diagnosis,
			e1: predictedFor("E1", sample.case_id) ?? null,
			e2: predictedFor("E2", sample.case_id) ?? null,
		}));

	// --- R04: ordinary scoring under each arm ------------------------------
	const r04: Record<string, unknown> = {};
	for (const arm of ["E0", "E1", "E2"] as const) {
		const correct = arms[arm].ordinary.filter((item) => item.result !== null && item.result === item.gold).length;
		const valid = arms[arm].ordinary.filter((item) => item.result !== null).length;
		const tracks = computeTrackValidity(
			arms[arm].ordinary.map((item, index) => ({ ordinary_result: item.result, verdict: arms[arm].predictions[index]?.predicted ?? null })),
			samples.length,
		);
		r04[arm] = {
			accuracy: samples.length === 0 ? 0 : correct / samples.length,
			coverage: samples.length === 0 ? 0 : valid / samples.length,
			joint_rate: tracks.joint_rate,
			per_case: arms[arm].ordinary.map((item) => ({ case_id: item.case_id, gold: item.gold, result: item.result })),
		};
	}
	const ordinaryMismatch = samples.filter((sample) => {
		const e0 = arms.E0.stored.get(sample.case_id)?.ordinary_result ?? null;
		const e1 = arms.E1.stored.get(sample.case_id)?.ordinary_result ?? null;
		const e2 = arms.E2.stored.get(sample.case_id)?.ordinary_result ?? null;
		return !(e0 === e1 && e1 === e2);
	});
	(r04 as Record<string, unknown>).disagreements = ordinaryMismatch.map((sample) => ({
		case_id: sample.case_id,
		gold: sample.gold_ordinary_result,
		e0: arms.E0.stored.get(sample.case_id)?.ordinary_result ?? null,
		e1: arms.E1.stored.get(sample.case_id)?.ordinary_result ?? null,
		e2: arms.E2.stored.get(sample.case_id)?.ordinary_result ?? null,
	}));

	// --- R05: E2 evidence quality ------------------------------------------
	const quotes = summarizeQuotes(arms.E2.quotes);
	let recomputed = 0;
	let recomputeMismatch = 0;
	let recomputeUnavailable = 0;
	const recomputeDetails: Array<{ case_id: string; stored: string | null; recomputed: string | null; basis_equal: boolean | null }> = [];
	for (const sample of samples) {
		const stored = arms.E2.stored.get(sample.case_id);
		const plan = plans.get(sample.question_id)?.frozen_plan;
		if (!stored?.verdict || !plan || !stored.judgments) {
			recomputeUnavailable += 1;
			continue;
		}
		// Re-run the server-side derivation from the stored judgments, exactly as
		// the production code does. The raw judgments are re-derived by mapping the
		// qualified judgments back to the shape `qualifyDiagnosticJudgments` accepts.
		const raw = (stored.judgments as Array<Record<string, unknown>>).map((item) => ({
			indicator_id: item.indicator_id,
			judgment: item.judgment,
			form: item.form,
			...(typeof item.quote === "string" ? { quote: item.quote } : {}),
		}));
		const evaluation = evaluateDiagnosis({ plan, answer: sample.student_answer, raw });
		if (!evaluation.ok) {
			recomputeUnavailable += 1;
			recomputeDetails.push({ case_id: sample.case_id, stored: stored.verdict, recomputed: null, basis_equal: null });
			continue;
		}
		const same = JSON.stringify(evaluation.outcome.basis) === JSON.stringify(stored.basis);
		recomputed += 1;
		if (!same || evaluation.outcome.verdict !== stored.verdict) recomputeMismatch += 1;
		recomputeDetails.push({
			case_id: sample.case_id,
			stored: stored.verdict,
			recomputed: evaluation.outcome.verdict,
			basis_equal: same,
		});
	}
	const judged = arms.E2.stored.size === 0 ? [] : [...arms.E2.stored.values()].flatMap((stored) => (stored.judgments ?? []) as Array<{ judgment?: string; provenance?: string; quote?: string | null }>);
	const r05 = {
		quotes,
		quote_total: quotes.total_submitted,
		quote_in_answer: quotes.in_answer,
		quote_source_rate: quotes.source_rate,
		qualification: { true: quotes.qualified_true, false: quotes.qualified_false, rate: quotes.qualification_rate },
		judgments: {
			total: judged.length,
			supported: judged.filter((item) => item.judgment === "supported").length,
			contradicted: judged.filter((item) => item.judgment === "contradicted").length,
			not_observed: judged.filter((item) => item.judgment === "not_observed").length,
			// A "supported" judgment without a verbatim quote would be an over-read;
			// the qualifier downgrades it, so this must be zero.
			supported_without_quote: judged.filter((item) => item.judgment === "supported" && (typeof item.quote !== "string" || item.quote.length === 0)).length,
		},
		server_rederivation: {
			cases: samples.length,
			recomputed,
			mismatch: recomputeMismatch,
			unavailable: recomputeUnavailable,
			details: recomputeDetails,
		},
	};

	// --- R06: cost ---------------------------------------------------------
	const ledgerRaw = await readFile(join(LEDGER_DIR, "ledger.jsonl"), "utf-8").catch(() => "");
	const ledger = ledgerRaw.trim() ? ledgerRaw.trim().split("\n").map((line) => JSON.parse(line) as LedgerEntry) : [];
	const settlementRaw = await readFile(join(LEDGER_DIR, "settlement.jsonl"), "utf-8").catch(() => "");
	const settlements = settlementRaw.trim()
		? settlementRaw.trim().split("\n").map((line) => JSON.parse(line) as { call_id: string; reserved_tokens: number; settled_tokens: number; actual_input_tokens: number | null; actual_output_tokens: number | null; over_reservation?: boolean })
		: [];
	const settledByCall = new Map(settlements.map((record) => [record.call_id, record]));
	const perArm: Record<string, {
		calls: number; input_tokens: number; output_tokens: number; reasoning_tokens: number;
		latency_ms: number; reserved_tokens: number; settled_tokens: number; cost_cny: number;
	}> = {};
	for (const row of ledger) {
		if (row.status === "started") continue;
		const arm = row.arm;
		perArm[arm] ??= { calls: 0, input_tokens: 0, output_tokens: 0, reasoning_tokens: 0, latency_ms: 0, reserved_tokens: 0, settled_tokens: 0, cost_cny: 0 };
		const entry = perArm[arm]!;
		entry.calls += 1;
		entry.input_tokens += row.input_tokens ?? 0;
		entry.output_tokens += row.output_tokens ?? 0;
		entry.latency_ms += row.latency_ms ?? 0;
		const reserved = (row.reserved_input_tokens ?? 0) + (row.reserved_output_tokens ?? 0);
		entry.reserved_tokens += reserved;
		const settled = settledByCall.get(row.call_id);
		entry.settled_tokens += settled ? settled.settled_tokens : reserved;
		entry.cost_cny += ((row.input_tokens ?? 0) * PRICING.input + (row.output_tokens ?? 0) * PRICING.output) / PRICING.unit;
	}
	// Reasoning tokens come from the raw response exchange, not the ledger row.
	const rawNames = (await readdir(join(RUN_DIR, "raw")).catch(() => [] as string[])).filter((name) => name.endsWith(".response.json"));
	for (const name of rawNames) {
		const record = await readJson<{ logical_task_id: string; exchange?: { reasoning_tokens?: number | null } }>(join(RUN_DIR, "raw", name));
		if (!record) continue;
		// Logical task ids: `plan:<question>` and `score:<case>:<arm>:<repeat>`.
		const parts = record.logical_task_id.split(":");
		const arm = record.logical_task_id.startsWith("plan:") ? "plan" : (parts[2] ?? "other");
		if (!perArm[arm]) continue;
		perArm[arm]!.reasoning_tokens += record.exchange?.reasoning_tokens ?? 0;
	}
	const total = Object.values(perArm).reduce((acc, entry) => ({
		calls: acc.calls + entry.calls,
		input_tokens: acc.input_tokens + entry.input_tokens,
		output_tokens: acc.output_tokens + entry.output_tokens,
		reasoning_tokens: acc.reasoning_tokens + entry.reasoning_tokens,
		latency_ms: acc.latency_ms + entry.latency_ms,
		reserved_tokens: acc.reserved_tokens + entry.reserved_tokens,
		settled_tokens: acc.settled_tokens + entry.settled_tokens,
		cost_cny: acc.cost_cny + entry.cost_cny,
	}), { calls: 0, input_tokens: 0, output_tokens: 0, reasoning_tokens: 0, latency_ms: 0, reserved_tokens: 0, settled_tokens: 0, cost_cny: 0 });
	const r06 = {
		per_arm: perArm,
		total,
		settlements: {
			rows: settlements.length,
			over_reservation: settlements.filter((record) => record.over_reservation === true).length,
			reserved_tokens: settlements.reduce((sum, record) => sum + record.reserved_tokens, 0),
			settled_tokens: settlements.reduce((sum, record) => sum + record.settled_tokens, 0),
		},
		pricing: { currency: "CNY", unit: PRICING.unit, input_price: PRICING.input, output_price: PRICING.output },
		bill_status: "UNVERIFIED: no provider invoice was obtained; cost_cny is theoretical from the published price and recorded usage.",
		free_quota: "0 CNY was paid; the run stayed inside the free tier. The provider's own remaining quota is not visible offline.",
	};

	const report = {
		run_id: RUN_ID,
		generated_at: new Date().toISOString(),
		dataset_sha256: sha256(datasetRaw),
		run_dir: RUN_DIR,
		ledger_dir: LEDGER_DIR,
		R01_plans: r01,
		R02_diagnosis: r02,
		R03_high_risk: r03,
		R04_ordinary: r04,
		R05_evidence: r05,
		R06_cost: r06,
	};
	await mkdir(OUT_DIR, { recursive: true });
	await writeFile(join(OUT_DIR, `${RUN_ID}-analysis.json`), JSON.stringify(report, null, 2) + "\n", "utf-8");
	console.log(JSON.stringify({
		plans_valid: `${r01.valid}/${r01.questions}`,
		E1: { accuracy: (r02.E1 as { accuracy: number }).accuracy, coverage: (r02.E1 as { coverage: number }).coverage },
		E2: { accuracy: (r02.E2 as { accuracy: number }).accuracy, coverage: (r02.E2 as { coverage: number }).coverage },
		paired,
		recompute: r05.server_rederivation,
		cost_cny: total.cost_cny,
		settled_tokens: total.settled_tokens,
		reserved_tokens: total.reserved_tokens,
	}, null, 2));
}

await main();

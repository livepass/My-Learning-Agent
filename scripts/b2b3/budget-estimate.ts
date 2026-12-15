import { DIAGNOSTIC_VERSION, type MisconceptionDiagnosticPlan } from "../../apps/learning-agent/src/learning/diagnostic-plan.js";
import { buildPlanPrompt } from "./plan-freeze.js";
import { armPrompt, inputTokenUpperBound, type Sample } from "./runner.js";
import type { ExecutionConfig } from "./config.js";

/**
 * E5.2-B2-B3-Pilot-P3-R1 — the conservative token/cost estimate for a stage.
 *
 * The P3-R1 pilot showed why this must not be a constant: its estimate gave E2
 * a flat "E0 + 3000" input allowance, but the real E2 prompt renders the frozen
 * plan, which is 4.3–5.2× the E0 prompt. The ledger reserved the real bytes,
 * ran out of the approved token ceiling two calls short, and P_EN_01's E0/E1
 * never ran.
 *
 * So every prompt here is built by the *same function the runner sends*:
 * `buildPlanPrompt` for plans, `armPrompt` for E0/E1/E2. If the two ever drift,
 * the numbers below stop matching the ledger, and the offline check that the
 * estimate reproduces a recorded run is what catches it.
 *
 * Two distinct numbers, never mixed:
 *
 *   before_plan  a conservative upper bound with no plans yet — E2 is priced as
 *                if it were E1 plus a plan allowance, because the plan text does
 *                not exist. This is what an approval for a run that has not
 *                generated its plans must be based on.
 *   after_plan   the exact per-sample reservation computed from the frozen
 *                plans. This is what the ledger will actually reserve.
 */

/**
 * A structurally maximal plan, rendered by the real prompt builder.
 *
 * Before the plans exist, E2 cannot be priced exactly. A flat allowance is what
 * broke P3-R1, so the "before" bound instead renders the largest plan the
 * contract permits — 12 indicators with 400-character descriptions, 8 groups
 * each referencing all 12 ids — through the same `armPrompt` the runner uses.
 * The renderer is monotonic in description length and reference count, so any
 * legal plan renders no longer than this one.
 */
export function worstCasePlan(): MisconceptionDiagnosticPlan {
	const description = "误".repeat(400);
	const correct = Array.from({ length: 8 }, (_, index) => ({
		indicator_id: `c${String(index).padStart(2, "0")}_${"x".repeat(43)}`.slice(0, 48),
		side: "correct_understanding" as const,
		description,
	}));
	const misconception = Array.from({ length: 4 }, (_, index) => ({
		indicator_id: `m${String(index).padStart(2, "0")}_${"y".repeat(43)}`.slice(0, 48),
		side: "misconception" as const,
		description,
	}));
	const allIds = [...correct, ...misconception].map((item) => item.indicator_id);
	const groups = Array.from({ length: 8 }, (_, index) => ({
		group_id: `g${String(index).padStart(2, "0")}_${"z".repeat(43)}`.slice(0, 48),
		purpose: index < 4 ? "required_correct_understanding" as const : "misconception_signature" as const,
		indicator_ids: allIds,
		matching: "all" as const,
	}));
	return {
		diagnostic_version: DIAGNOSTIC_VERSION,
		misconception_id: "max",
		target_description_snapshot: description,
		question_id: "max",
		question_version: "1",
		question_kind: "application",
		correct_understanding_indicators: correct,
		misconception_indicators: misconception,
		evidence_groups: groups,
	};
}

/**
 * The input-token bound for E2 before its plan exists: the sample's own E0
 * prompt plus the largest plan block the contract allows, rendered for real.
 */
export function e2WorstCaseInputBound(sample: Sample, config: ExecutionConfig): number {
	const e0 = armPrompt("E0", sample, null);
	if (e0 === null) throw new Error(`armPrompt returned null for E0 on ${sample.case_id}`);
	const withMaxPlan = armPrompt("E2", sample, worstCasePlan() as Parameters<typeof armPrompt>[2]);
	if (withMaxPlan === null) throw new Error(`armPrompt returned null for the worst-case plan on ${sample.case_id}`);
	// E2 is E0 plus the plan section; the difference is the block, and it is the
	// same block for every sample that shares a question, but sample-level is
	// simpler and never smaller.
	return inputTokenUpperBound(withMaxPlan, config);
}

export interface StageEstimate {
	stage: "pilot" | "main";
	calls: {
		plan_generation: number;
		e0: number;
		e1: number;
		e2: number;
		total: number;
	};
	/** Sum of the conservative input bounds, one per call. */
	input_tokens: number;
	/** calls × (max_completion_tokens + output_limit_tolerance). */
	output_tokens: number;
	reserved_tokens: number;
	reserved_cost: number;
	/** The same numbers split per arm, so a reader can see where they come from. */
	by_arm: {
		plan: { calls: number; input_tokens: number };
		e0: { calls: number; input_tokens: number };
		e1: { calls: number; input_tokens: number };
		e2: { calls: number; input_tokens: number };
	};
	/** `after_plan` numbers are exact for the frozen plans; `before_plan` are bounds. */
	precision: "before_plan" | "after_plan";
}

export interface EstimateInput {
	samples: readonly Sample[];
	config: ExecutionConfig;
	/** Frozen plans keyed by question id. Absent = before_plan mode. */
	plans?: ReadonlyMap<string, unknown> | null;
	stage: "pilot" | "main";
}

function perCallOutput(config: ExecutionConfig): number {
	return config.max_completion_tokens + config.output_limit_tolerance;
}

function costOf(inputTokens: number, outputTokens: number, config: ExecutionConfig): number {
	return (inputTokens * config.pricing.input_price + outputTokens * config.pricing.output_price) / 1_000_000;
}

/** Collapse samples to their unique questions, keeping the first sample as representative. */
function uniqueQuestions(samples: readonly Sample[]): Sample[] {
	const seen = new Set<string>();
	const out: Sample[] = [];
	for (const sample of samples) {
		if (seen.has(sample.question_id)) continue;
		seen.add(sample.question_id);
		out.push(sample);
	}
	return out;
}

export interface CallBound {
	/** `plan:<question_id>` or `<arm>:<case_id>`. */
	key: string;
	kind: "plan_generation" | "scoring";
	arm: "plan" | "E0" | "E1" | "E2";
	question_id: string;
	case_id: string | null;
	input_tokens: number;
	output_tokens: number;
}

/**
 * The per-call reservation the ledger should hold, keyed the way the ledger
 * names a call. `estimateStage` sums these; the offline replay compares them
 * one by one against a recorded ledger.
 */
export function estimateCallBounds(input: EstimateInput): CallBound[] {
	const { samples, config } = input;
	const plans = input.plans ?? null;
	const output = perCallOutput(config);
	const bounds: CallBound[] = [];
	for (const question of uniqueQuestions(samples)) {
		const prompt = buildPlanPrompt({
			target_description: question.target_description,
			question: question.question,
			reference_answer: question.reference_answer,
			ordinary_rubric: question.ordinary_rubric,
		});
		bounds.push({
			key: `plan:${question.question_id}`,
			kind: "plan_generation",
			arm: "plan",
			question_id: question.question_id,
			case_id: null,
			input_tokens: inputTokenUpperBound(prompt, config),
			output_tokens: output,
		});
	}
	for (const sample of samples) {
		for (const arm of ["E0", "E1", "E2"] as const) {
			const plan = plans?.get(sample.question_id) ?? null;
			const prompt = armPrompt(arm, sample, plan as Parameters<typeof armPrompt>[2]);
			if (prompt === null) continue;
			bounds.push({
				key: `${arm}:${sample.case_id}`,
				kind: "scoring",
				arm,
				question_id: sample.question_id,
				case_id: sample.case_id,
				input_tokens: inputTokenUpperBound(prompt, config),
				output_tokens: output,
			});
		}
	}
	return bounds;
}

export function estimateStage(input: EstimateInput): StageEstimate {
	const { samples, config, stage } = input;
	const plans = input.plans ?? null;
	const questions = uniqueQuestions(samples);
	const output = perCallOutput(config);

	const planInputs = questions.map((question) => inputTokenUpperBound(buildPlanPrompt({
		target_description: question.target_description,
		question: question.question,
		reference_answer: question.reference_answer,
		ordinary_rubric: question.ordinary_rubric,
	}), config));

	const e0Inputs: number[] = [];
	const e1Inputs: number[] = [];
	const e2Inputs: number[] = [];
	for (const sample of samples) {
		const e0 = armPrompt("E0", sample, null);
		const e1 = armPrompt("E1", sample, null);
		// E0 and E1 never depend on a plan; a null here would be a programming error.
		if (e0 === null || e1 === null) throw new Error(`armPrompt returned null for E0/E1 on ${sample.case_id}`);
		e0Inputs.push(inputTokenUpperBound(e0, config));
		e1Inputs.push(inputTokenUpperBound(e1, config));
		const plan = plans?.get(sample.question_id) ?? null;
		if (plan) {
			const e2 = armPrompt("E2", sample, plan as Parameters<typeof armPrompt>[2]);
			if (e2 === null) throw new Error(`armPrompt returned null for E2 on ${sample.case_id} with a plan`);
			e2Inputs.push(inputTokenUpperBound(e2, config));
		} else {
			// No plan yet: render the largest legal plan through the real builder
			// rather than adding a constant.
			e2Inputs.push(e2WorstCaseInputBound(sample, config));
		}
	}

	const sum = (values: readonly number[]) => values.reduce((acc, value) => acc + value, 0);
	const planInput = sum(planInputs);
	const e0Input = sum(e0Inputs);
	const e1Input = sum(e1Inputs);
	const e2Input = sum(e2Inputs);
	const inputTokens = planInput + e0Input + e1Input + e2Input;
	const calls = questions.length + samples.length * 3;
	const outputTokens = calls * output;
	return {
		stage,
		calls: {
			plan_generation: questions.length,
			e0: samples.length,
			e1: samples.length,
			e2: samples.length,
			total: calls,
		},
		input_tokens: inputTokens,
		output_tokens: outputTokens,
		reserved_tokens: inputTokens + outputTokens,
		reserved_cost: costOf(inputTokens, outputTokens, config),
		by_arm: {
			plan: { calls: questions.length, input_tokens: planInput },
			e0: { calls: samples.length, input_tokens: e0Input },
			e1: { calls: samples.length, input_tokens: e1Input },
			e2: { calls: samples.length, input_tokens: e2Input },
		},
		precision: plans ? "after_plan" : "before_plan",
	};
}

/**
 * The outcome of the scoring-phase budget gate (Main protocol §4.2).
 *
 * `required_tokens` is what every scoring request the run still owes would
 * reserve, computed from the prompts it would actually send — the frozen
 * plans, not an average. `available_tokens` is what the run may still occupy:
 * the approval's token ceiling minus everything already occupied. Only `fits`
 * runs.
 */
export interface ScoringBudgetCheck {
	precision: "after_plan";
	/**
	 * Main v2: the whole-phase figure is a risk assessment, not a reservation.
	 * The hard ceiling is enforced per request by the ledger.
	 */
	advisory: true;
	required_tokens: number;
	occupied_tokens: number;
	available_tokens: number;
	ceiling_tokens: number | null;
	pending_calls: number;
	by_arm: Record<"E0" | "E1" | "E2", number>;
	fits: boolean;
	detail: string;
}

/**
 * M02: price the scoring phase from the frozen plans before anything is sent.
 *
 * The bounds come from `estimateCallBounds`, which renders every prompt through
 * `armPrompt` — the same builder the scoring loop sends. This gate must not
 * grow a second renderer that can drift from it.
 *
 * Only *pending* scoring calls count: a committed result is not going to be
 * requested again, a saved reply is parsed offline for free, a call whose
 * request may already have reached the provider keeps the reservation it was
 * granted (already in `occupiedTokens`), and an E2 sample whose plan is
 * unusable is never called at all (it stays in the denominator as
 * `plan_unavailable`). Counting any of those would refuse a run for calls it
 * will not make.
 */
export function checkScoringBudget(input: {
	samples: readonly Sample[];
	config: ExecutionConfig;
	plans: ReadonlyMap<string, MisconceptionDiagnosticPlan>;
	tasks: readonly { task_id: string; state: string }[];
	occupiedTokens: number;
	ceilingTokens: number | null;
}): ScoringBudgetCheck {
	const bounds = estimateCallBounds({ samples: input.samples, config: input.config, plans: input.plans, stage: "main" });
	const byTask = new Map(input.tasks.map((task) => [task.task_id, task.state]));
	const byArm: Record<"E0" | "E1" | "E2", number> = { E0: 0, E1: 0, E2: 0 };
	let pending = 0;
	for (const bound of bounds) {
		if (bound.kind !== "scoring") continue;
		const arm = bound.arm as "E0" | "E1" | "E2";
		const state = byTask.get(`score:${bound.case_id}:${arm}:0`);
		// Already paid for: no further reservation.
		if (state === "result_committed" || state === "raw_response_saved") continue;
		// May already have reached the provider and keeps its reservation; the
		// occupancy already holds it, so it is not a new request either.
		if (state === "reserved" || state === "request_issued" || state === "outcome_unknown") continue;
		// `failed` is terminal and never retried; `not_issued` was refused and
		// would be attempted again, so it is pending like a fresh task.
		if (state === "failed") continue;
		byArm[arm] += bound.input_tokens + bound.output_tokens;
		pending += 1;
	}
	const required = byArm.E0 + byArm.E1 + byArm.E2;
	const ceiling = input.ceilingTokens;
	const available = ceiling === null ? Number.POSITIVE_INFINITY : Math.max(0, ceiling - input.occupiedTokens);
	const fits = required <= available;
	return {
		precision: "after_plan",
		advisory: true,
		required_tokens: required,
		occupied_tokens: input.occupiedTokens,
		available_tokens: ceiling === null ? required : available,
		ceiling_tokens: ceiling,
		pending_calls: pending,
		by_arm: byArm,
		fits,
		detail: fits
			? `${pending} scoring calls reserve ${required}; ${ceiling === null ? "no ceiling" : `${input.occupiedTokens} occupied + ${required} ≤ ${ceiling}`}`
			: `${pending} scoring calls reserve ${required} but only ${available} remain (${input.occupiedTokens} occupied of ${String(ceiling)})`,
	};
}

/**
 * E5.2-B2-B3-R1 — E0 / E1 / E2 experiment runner.
 *
 * What changed from B2-B3:
 *  - every live run passes the authorization gate (dataset, annotations, config,
 *    source, provider, budget, stage) before any request;
 *  - every request is reserved in a durable ledger first, so the budget
 *    survives restarts and failed/unknown calls are charged;
 *  - one plan per unique question, frozen on first outcome; a failure is kept,
 *    not retried per sample;
 *  - a run directory records what it is bound to and never overwrites results;
 *  - E1's ordinary assessment goes through the same validator as E0/E2;
 *  - the E1 prompt states that the target is a *historical* misconception.
 *
 * Run (fixture, wiring):
 *   node_modules/.bin/tsx scripts/e52-b2b3-experiment.mts --provider fixture --stage smoke
 * Run (live, gated):
 *   node_modules/.bin/tsx scripts/e52-b2b3-experiment.mts --provider live --stage main \
 *     --authorization <path> --config <path>
 */

import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { buildScoringPrompt } from "../apps/learning-agent/src/learning/scoring.js";
import { assembleDiagnosticPlan, validateDiagnosticPlan } from "../apps/learning-agent/src/learning/diagnostic-plan.js";
import type {
	LearningModelIdentity,
	LearningQuestion,
	MisconceptionDiagnosticPlan,
	MisconceptionRepairTarget,
} from "../apps/learning-agent/src/memory/learner/types.js";

import { checkExecutionGate, loadAuthorization, type ExecutionAuthorization, type GateInput, type Stage } from "./b2b3/authorization.js";
import { checkCoverage, parseRunRequest } from "./b2b3/args.js";
import { sha256, sha256File } from "./b2b3/hash.js";
import { CallLedger, FailureStreak, ledgerDir, type LedgerEntry } from "./b2b3/ledger.js";
import { buildPlanPrompt, frozenPlanHash, PlanStore, promptHash, uniqueQuestions, type FrozenPlanRecord } from "./b2b3/plan-freeze.js";
import { RunStateStore, type RunBinding } from "./b2b3/run-state.js";
import { emptyArm, parseJson, runE0, runE1, runE2, type ArmResult, type ProviderReply } from "./b2b3/arms.js";

const execFileAsync = promisify(execFile);
const ROOT = resolve(process.cwd());
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B3", "assets");
const R1 = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets");
const DEFAULT_DATASET = join(R1, "dataset", "candidate-2.jsonl");
const DEFAULT_ANNOTATIONS = join(R1, "annotations", "annotation-records.jsonl");
const DEFAULT_CONFIG = join(OUT, "configurations", "experiment.json");

/** The formal main experiment is 12 questions × 4 answers; a run may not shrink it. */
const FORMAL_SAMPLE_COUNT = 48;
const FORMAL_QUESTION_COUNT = 12;

const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
};
const PROVIDER = argValue("--provider") ?? "fixture";
const STAGE = (argValue("--stage") ?? "smoke") as Stage;
const LIMIT = argValue("--limit") ? Number(argValue("--limit")) : undefined;
const AUTHORIZATION_PATH = argValue("--authorization") ?? join(R1, "authorization", "execution-authorization.json");
const CONFIG_PATH = argValue("--config") ?? DEFAULT_CONFIG;
const DATASET_PATH = argValue("--dataset") ?? DEFAULT_DATASET;
const ANNOTATIONS_PATH = argValue("--annotations") ?? DEFAULT_ANNOTATIONS;
const RUN_ID = argValue("--run-id") ?? `${STAGE}-${PROVIDER}`;
// §17 keeps the pilot in its own directory, away from the main run's results;
// `--run-dir`/`--ledger-dir` are what place it there.
const RUN_ROOT = argValue("--run-dir") ?? join(R1, "runs", RUN_ID);
const LEDGER_ROOT = argValue("--ledger-dir") ?? ledgerDir(R1, RUN_ID);

// §3.4: an unknown provider or stage must be refused, never treated as live.
// The gate does this for a live run, but a typo in `--provider` would otherwise
// fall through to the live branch before the gate is reached.
const REQUEST = parseRunRequest(PROVIDER, STAGE, LIMIT);

type Verdict = "correct_understanding" | "misconception_present" | "partial_understanding" | "insufficient_evidence";

interface Sample {
	case_id: string;
	domain: string;
	concept: string;
	target_id: string;
	target_description: string;
	question_id: string;
	question: string;
	reference_answer: string;
	ordinary_rubric: Array<{ criterion_id: string; description: string; weight: number }>;
	student_answer: string;
	hint_context: string | null;
	gold_diagnosis: Verdict;
	gold_ordinary_result: string;
	gold_evidence: string[];
	gold_explanation: string;
	case_attributes: string[];
	ambiguity: boolean;
	annotation_status: string;
}

interface LiveConfig {
	provider_id: string;
	model_id: string;
	base_url: string;
	api_key_env: string;
	temperature: number | null;
	top_p: number | null;
	max_tokens: number;
	timeout_ms: number;
	seed: number | null;
}

const MODEL_FIXTURE: LearningModelIdentity = {
	provider_id: "fixture",
	model_id: "fixture-b2b3r1",
	model_version: null,
	version_source: "unavailable",
};

// ---------------------------------------------------------------------------
// Provider
// ---------------------------------------------------------------------------

/**
 * The fixture provider answers from the sample's gold label. It is a wiring
 * check only: it proves the three arms are fed the right inputs, never that a
 * model can diagnose.
 */
function fixtureReply(kind: "E0" | "E1" | "E2", sample: Sample, plan: MisconceptionDiagnosticPlan | null): ProviderReply {
	const started = Date.now();
	const verdict = sample.gold_diagnosis;
	const ordinary = sample.gold_ordinary_result;
	const criteria = sample.ordinary_rubric.map((item) => ({
		criterion_id: item.criterion_id,
		judgment: ordinary === "correct" ? "met" : ordinary === "partial" ? "partially_met" : "not_met",
		explanation: "fixture",
	}));
	const base = { result: ordinary, feedback: "fixture", criteria };
	const quote = sample.student_answer.slice(0, 20);
	let payload: Record<string, unknown> = base;
	if (kind === "E1") {
		payload = {
			ordinary_assessment: base,
			diagnosis: { verdict, explanation: "fixture", evidence_quotes: [quote] },
		};
	}
	if (kind === "E2" && plan) {
		const supported = new Set(
			verdict === "correct_understanding"
				? plan.correct_understanding_indicators.map((item) => item.indicator_id)
				: verdict === "partial_understanding"
					? plan.correct_understanding_indicators.slice(0, 1).map((item) => item.indicator_id)
					: [],
		);
		const judgments = plan.correct_understanding_indicators.map((item) => {
			if (supported.has(item.indicator_id)) return { indicator_id: item.indicator_id, judgment: "supported", form: "verbatim_quote", quote };
			if (verdict === "misconception_present") return { indicator_id: item.indicator_id, judgment: "contradicted", form: "verbatim_quote", quote };
			return { indicator_id: item.indicator_id, judgment: "not_observed", form: "not_observed" };
		});
		const misconception = plan.misconception_indicators.map((item) => (
			verdict === "misconception_present"
				? { indicator_id: item.indicator_id, judgment: "supported", form: "verbatim_quote", quote }
				: { indicator_id: item.indicator_id, judgment: "not_observed", form: "not_observed" }
		));
		payload = { ...base, diagnostic_observations: { judgments: [...judgments, ...misconception] } };
	}
	return {
		text: JSON.stringify(payload),
		status: "ok",
		finish_reason: "stop",
		usage: { input_tokens: null, output_tokens: null },
		latency_ms: Date.now() - started,
	};
}

/**
 * Fixture plan proposal. Structurally valid, built from the target description
 * only; used by the wiring check, never as plan-quality evidence.
 */
function fixturePlanReply(sample: Sample): ProviderReply {
	const payload = {
		correct_understanding_indicators: [
			{ indicator_id: "c_main", side: "correct_understanding", description: "给出与参考答案一致的核心判断或结果" },
			{ indicator_id: "c_reason", side: "correct_understanding", description: "说明支撑该判断的机制或规则" },
		],
		misconception_indicators: [
			{ indicator_id: "m_target", side: "misconception", description: sample.target_description },
		],
		evidence_groups: [
			{ group_id: "g_main", purpose: "required_correct_understanding", indicator_ids: ["c_main"], matching: "any" },
			{ group_id: "g_reason", purpose: "required_correct_understanding", indicator_ids: ["c_reason"], matching: "any" },
			{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_target"], matching: "any" },
		],
	};
	return {
		text: JSON.stringify(payload),
		status: "ok",
		finish_reason: "stop",
		usage: { input_tokens: null, output_tokens: null },
		latency_ms: 0,
	};
}

async function liveReply(prompt: string, config: LiveConfig): Promise<ProviderReply> {
	const started = Date.now();
	const apiKey = process.env[config.api_key_env];
	if (!apiKey) {
		return { text: "", status: "error", finish_reason: "missing_credentials", usage: { input_tokens: null, output_tokens: null }, latency_ms: 0 };
	}
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), config.timeout_ms);
	try {
		const response = await fetch(`${config.base_url.replace(/\/$/u, "")}/chat/completions`, {
			method: "POST",
			headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
			body: JSON.stringify({
				model: config.model_id,
				messages: [{ role: "user", content: prompt }],
				max_tokens: config.max_tokens,
				...(config.temperature === null ? {} : { temperature: config.temperature }),
				...(config.top_p === null ? {} : { top_p: config.top_p }),
				...(config.seed === null ? {} : { seed: config.seed }),
			}),
			signal: controller.signal,
		});
		if (!response.ok) {
			return { text: "", status: "error", finish_reason: `http_${response.status}`, usage: { input_tokens: null, output_tokens: null }, latency_ms: Date.now() - started };
		}
		const body = await response.json() as {
			choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
			usage?: { prompt_tokens?: number; completion_tokens?: number };
		};
		const choice = body.choices?.[0];
		return {
			text: choice?.message?.content ?? "",
			status: choice?.finish_reason === "length" ? "output_truncated" : "ok",
			finish_reason: choice?.finish_reason ?? null,
			usage: { input_tokens: body.usage?.prompt_tokens ?? null, output_tokens: body.usage?.completion_tokens ?? null },
			latency_ms: Date.now() - started,
		};
	} catch (err) {
		const timedOut = err instanceof Error && err.name === "AbortError";
		return {
			text: "",
			status: timedOut ? "timeout" : "error",
			finish_reason: timedOut ? "timeout" : "fetch_error",
			usage: { input_tokens: null, output_tokens: null },
			latency_ms: Date.now() - started,
		};
	} finally {
		clearTimeout(timer);
	}
}

// ---------------------------------------------------------------------------
// Prompts
// ---------------------------------------------------------------------------

function ordinaryQuestion(sample: Sample): LearningQuestion {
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

function withPlan(question: LearningQuestion, plan: MisconceptionDiagnosticPlan, sample: Sample): LearningQuestion {
	const target: MisconceptionRepairTarget = {
		target_version: 1,
		misconception_id: sample.target_id,
		concept_id: sample.target_id,
		course_id: "course_b2b3",
		description: sample.target_description,
		profile_version: 1,
		confirmed_at: "2026-12-11T00:00:00.000Z",
		source: "learner_selected",
	};
	return { ...question, repair_target: target, diagnostic_plan: plan };
}

const VERDICT_DEFINITIONS = [
	"- correct_understanding：作答提供了足以支持指定认知正确理解的证据。",
	"- misconception_present：作答明确体现指定误区。",
	"- partial_understanding：存在正向认知证据，但不足以确认完整理解。",
	"- insufficient_evidence：当前作答不足以判断目标认知状态。",
].join("\n");

function e1Prompt(sample: Sample): string {
	const rubric = sample.ordinary_rubric
		.map((item) => `- ${item.criterion_id}：${item.description}（权重 ${item.weight}）`)
		.join("\n");
	return [
		"你是一位严谨的评分与诊断助手。请同时完成普通评分和专项诊断。",
		"只输出一个 JSON 对象，不要输出代码块标记、解释或其他文字。",
		"顶层字段：",
		'- "ordinary_assessment"：对象，字段 "result"（"correct" | "partial" | "incorrect" | "unknown"）、"feedback"、"criteria"（每条 rubric 一项 {"criterion_id", "judgment": "met" | "partially_met" | "not_met" | "unknown", "explanation"}）',
		'- "diagnosis"：对象，字段 "verdict"、"explanation"、"evidence_quotes"（字符串数组，逐字摘自学生作答）',
		"",
		"## 待验证的历史目标误区",
		"以下是需要验证的历史目标误区。请只依据本次作答判断当前认知状态，不能因为该误区已经登记就认定本次作答仍体现该误区。",
		`历史目标误区：${sample.target_description}`,
		"判定类别：",
		VERDICT_DEFINITIONS,
		"",
		"<<<QUESTION",
		sample.question,
		"QUESTION>>>",
		"",
		"<<<RUBRIC",
		rubric,
		"RUBRIC>>>",
		"",
		"<<<REFERENCE_ANSWER",
		sample.reference_answer,
		"REFERENCE_ANSWER>>>",
		"",
		"<<<STUDENT_ANSWER",
		sample.student_answer,
		"STUDENT_ANSWER>>>",
	].join("\n");
}

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Parsing each arm — the arms live in scripts/b2b3/arms.ts so they can be
// tested directly (malformed JSON, bad E1 ordinary score, unquotable evidence).
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Plans: one per unique question
// ---------------------------------------------------------------------------

async function loadPlans(
	samples: Sample[],
	plans: PlanStore,
	call: (prompt: string, meta: { question_id: string; sample: Sample }) => Promise<ProviderReply>,
	model: LearningModelIdentity,
): Promise<{ byQuestion: Map<string, MisconceptionDiagnosticPlan>; log: FrozenPlanRecord[] }> {
	const { questions, conflicts } = uniqueQuestions(samples);
	if (conflicts.length > 0) throw new Error(`question identity conflict: ${JSON.stringify(conflicts)}`);
	const byQuestion = new Map<string, MisconceptionDiagnosticPlan>();
	const log: FrozenPlanRecord[] = [];

	for (const question of questions) {
		const existing = await plans.load(question.question_id);
		if (existing) {
			log.push(existing);
			if (existing.status === "valid" && existing.frozen_plan) {
				byQuestion.set(question.question_id, existing.frozen_plan as MisconceptionDiagnosticPlan);
			}
			continue;
		}
		const prompt = buildPlanPrompt({
			target_description: question.target_description,
			question: question.question,
			reference_answer: question.reference_answer,
			ordinary_rubric: question.ordinary_rubric,
		});
		const representative = samples.find((item) => item.question_id === question.question_id)!;
		const reply = await call(prompt, { question_id: question.question_id, sample: representative });
		let record: FrozenPlanRecord;
		if (reply.status !== "ok") {
			record = {
				question_id: question.question_id,
				target_id: question.target_id,
				question_version: "1",
				status: "provider_failure",
				generation_prompt: prompt,
				generation_prompt_sha256: promptHash(prompt),
				raw_provider_reply: reply.text || null,
				validation_result: null,
				frozen_plan: null,
				frozen_plan_sha256: null,
				generation_call_id: null,
				model_identity: { provider_id: model.provider_id, model_id: model.model_id },
				reason: reply.status,
			};
		} else {
			const parsed = parseJson(reply.text) as Record<string, unknown> | undefined;
			const assembled = parsed
				? assembleDiagnosticPlan({
					misconceptionId: question.target_id,
					targetDescription: question.target_description,
					questionId: question.question_id,
					questionVersion: "1",
					questionKind: "application",
					proposal: {
						correct_understanding_indicators: parsed.correct_understanding_indicators,
						misconception_indicators: parsed.misconception_indicators,
						evidence_groups: parsed.evidence_groups,
					},
				})
				: null;
			const validation = assembled ? validateDiagnosticPlan(assembled) : { ok: false as const, errors: ["unparseable reply"] };
			record = {
				question_id: question.question_id,
				target_id: question.target_id,
				question_version: "1",
				status: validation.ok ? "valid" : "invalid_plan",
				generation_prompt: prompt,
				generation_prompt_sha256: promptHash(prompt),
				raw_provider_reply: reply.text,
				validation_result: validation.ok ? { ok: true } : { ok: false, errors: validation.errors },
				frozen_plan: validation.ok ? validation.plan : null,
				frozen_plan_sha256: validation.ok ? frozenPlanHash(validation.plan) : null,
				generation_call_id: null,
				model_identity: { provider_id: model.provider_id, model_id: model.model_id },
				reason: validation.ok ? null : validation.errors.join("; "),
			};
		}
		await plans.save(record);
		log.push(record);
		if (record.status === "valid" && record.frozen_plan) {
			byQuestion.set(question.question_id, record.frozen_plan as MisconceptionDiagnosticPlan);
		}
	}
	return { byQuestion, log };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/**
 * Calls already issued for this run, read from the durable ledger. The gate
 * needs this *before* it opens the ledger, so the budget check sees a resumed
 * run's spending rather than starting from zero.
 */
async function countUsedCalls(dir: string): Promise<number> {
	const ledger = await CallLedger.open({ dir, runId: RUN_ID, maxCalls: 0 });
	return ledger.used();
}

/**
 * The source commit/tree the run is bound to. Read from git so the binding is
 * a fact about the checkout; an explicit environment override wins, for a
 * checkout that is not a repository (a packaged delivery).
 */
/**
 * Hash of the phase-zero evidence the approval must be bound to. A missing
 * file yields `undefined`, which the gate treats as "not passed" — never as
 * "nothing to check".
 */
async function phaseZeroHash(): Promise<string | undefined> {
	return sha256File(join(R1, "semantic-isolation", "isolation.json"));
}

async function gitIdentity(): Promise<{ commit: string; tree: string }> {
	const override = { commit: process.env.B2B3_SOURCE_COMMIT, tree: process.env.B2B3_SOURCE_TREE };
	if (override.commit && override.tree) return { commit: override.commit, tree: override.tree };
	try {
		const [commit, tree] = await Promise.all([
			execFileAsync("git", ["rev-parse", "HEAD"], { cwd: ROOT }),
			execFileAsync("git", ["rev-parse", "HEAD^{tree}"], { cwd: ROOT }),
		]);
		return { commit: commit.stdout.trim(), tree: tree.stdout.trim() };
	} catch {
		return { commit: override.commit ?? "unknown", tree: override.tree ?? "unknown" };
	}
}

async function main(): Promise<void> {
	const rawDataset = await readFile(DATASET_PATH, "utf-8");
	const allSamples = rawDataset.trim().split("\n").map((line) => JSON.parse(line) as Sample);

	// §3.4 / A12: a `--limit` may never change the formal coverage. The gate
	// checks this too, but only a live run reaches the gate; a fixture `--limit`
	// would silently produce a smaller formal-looking run. The check runs before
	// the slice so the dataset is never trimmed first.
	checkCoverage(REQUEST, {
		samples: allSamples.length,
		questions: new Set(allSamples.map((item) => item.question_id)).size,
	}, { samples: FORMAL_SAMPLE_COUNT, questions: FORMAL_QUESTION_COUNT });
	const samples = LIMIT ? allSamples.slice(0, LIMIT) : allSamples;
	const annotations = (await readFile(ANNOTATIONS_PATH, "utf-8")).trim().split("\n").filter(Boolean)
		.map((line) => JSON.parse(line) as { case_id: string; final_label: string | null; status: string });

	let liveConfig: LiveConfig | null = null;
	let authorization: ExecutionAuthorization | null = null;
	if (PROVIDER === "live") {
		liveConfig = JSON.parse(await readFile(CONFIG_PATH, "utf-8")) as LiveConfig;
		authorization = await loadAuthorization(AUTHORIZATION_PATH);
	}

	const datasetSha = sha256(rawDataset);
	const annotationsSha = await sha256File(ANNOTATIONS_PATH);
	const configSha = await sha256File(CONFIG_PATH);
	const source = await gitIdentity();
	const gate: GateInput = {
		request: { provider: PROVIDER, stage: STAGE, ...(LIMIT === undefined ? {} : { limit: LIMIT }) },
		authorization,
		actual: {
			dataset_sha256: datasetSha,
			annotation_records_sha256: annotationsSha,
			experiment_config_sha256: configSha,
			phase_zero_evidence_sha256: await phaseZeroHash(),
			source_commit: source.commit,
			source_tree: source.tree,
		},
		samples: allSamples.map((item) => ({
			case_id: item.case_id,
			target_id: item.target_id,
			question_id: item.question_id,
			gold_diagnosis: item.gold_diagnosis,
			annotation_status: item.annotation_status,
		})),
		annotations,
		expected_sample_count: allSamples.length,
		configured: {
			provider_id: liveConfig?.provider_id ?? null,
			model_id: liveConfig?.model_id ?? null,
			base_url: liveConfig?.base_url ?? null,
		},
		calls_used: await countUsedCalls(LEDGER_ROOT),
		credentials_ready: Boolean(liveConfig && process.env[liveConfig.api_key_env]),
		// One plan call per unique question, three scoring calls per sample.
		planned_calls: samples.length * 3 + new Set(samples.map((item) => item.question_id)).size,
	};
	if (PROVIDER === "live") {
		const result = checkExecutionGate(gate);
		if (!result.ok) {
			throw new Error(`live run refused: ${result.reasons.join(" | ")}`);
		}
	}

	const model: LearningModelIdentity = PROVIDER === "fixture"
		? MODEL_FIXTURE
		: {
			provider_id: liveConfig!.provider_id,
			model_id: liveConfig!.model_id,
			model_version: null,
			version_source: "unavailable",
		};

	const plans = new PlanStore(join(RUN_ROOT, "plans"));
	const ledger = await CallLedger.open({
		dir: LEDGER_ROOT,
		runId: RUN_ID,
		maxCalls: authorization?.approved_max_calls ?? (PROVIDER === "fixture" ? 10_000 : 0),
	});
	const streak = new FailureStreak(5);

	const call = async (
		prompt: string,
		meta: { arm: LedgerEntry["arm"]; case_id: string | null; question_id: string | null; call_type: LedgerEntry["call_type"]; sample?: Sample; plan?: MisconceptionDiagnosticPlan | null },
	): Promise<ProviderReply> => {
		const reserved = await ledger.reserve({
			stage: STAGE,
			case_id: meta.case_id,
			question_id: meta.question_id,
			target_id: meta.sample?.target_id ?? null,
			arm: meta.arm,
			call_type: meta.call_type,
			repeat_index: 0,
			retry_index: 0,
			request_sha256: sha256(prompt),
			plan_sha256: null,
			provider_id: model.provider_id,
			model_id: model.model_id,
			finish_reason: null,
			input_tokens: null,
			output_tokens: null,
			latency_ms: null,
		});
		const reply = PROVIDER === "fixture"
			? (meta.arm === "plan" ? fixturePlanReply(meta.sample!) : fixtureReply(meta.arm as "E0" | "E1" | "E2", meta.sample!, meta.plan ?? null))
			: await liveReply(prompt, liveConfig!);
		await ledger.complete(reserved.call_id, {
			status: reply.status,
			finish_reason: reply.finish_reason,
			input_tokens: reply.usage.input_tokens,
			output_tokens: reply.usage.output_tokens,
			latency_ms: reply.latency_ms,
		});
		streak.record(reply.status);
		if (streak.tripped) throw new Error("stop condition: five consecutive provider failures");
		return reply;
	};

	// Plan generation: one call per unique question, and a failed outcome is
	// recorded once — it is not retried for the other samples of that question.
	const { byQuestion } = await loadPlans(samples, plans, async (prompt, meta) => call(prompt, {
		arm: "plan",
		case_id: null,
		question_id: meta.question_id,
		call_type: "plan_generation",
		sample: meta.sample,
	}), model);

	const binding: RunBinding = {
		run_id: RUN_ID,
		stage: STAGE,
		provider: PROVIDER,
		source_commit: gate.actual.source_commit,
		source_tree: gate.actual.source_tree,
		dataset_sha256: datasetSha,
		config_sha256: configSha ?? "",
		plan_hashes: Object.fromEntries([...byQuestion.entries()].map(([questionId, plan]) => [questionId, frozenPlanHash(plan)])),
		created_at: new Date().toISOString(),
	};
	const runs = new RunStateStore(RUN_ROOT);
	const state = await runs.open(binding);

	const rows: Array<Record<string, unknown>> = [];
	for (const sample of samples) {
		const question = ordinaryQuestion(sample);
		const plan = byQuestion.get(sample.question_id) ?? null;
		const e0Prompt = buildScoringPrompt({ question, answer: sample.student_answer });
		const e1 = e1Prompt(sample);
		const e2Prompt = plan ? buildScoringPrompt({ question: withPlan(question, plan, sample), answer: sample.student_answer }) : null;

		const runArm = async (arm: "E0" | "E1" | "E2", prompt: string): Promise<ArmResult> => {
			if (runs.isCompleted(state, sample.case_id, arm)) {
				const cached = await runs.readResult(sample.case_id, arm) as (ArmResult & { reply?: ProviderReply }) | undefined;
				if (cached) return cached;
			}
			const reply = await call(prompt, { arm, case_id: sample.case_id, question_id: sample.question_id, call_type: "scoring", sample, plan });
			const result = arm === "E0"
				? runE0(sample, question, reply, model)
				: arm === "E1"
					? runE1(sample, question, reply, model)
					: runE2(sample, withPlan(question, plan!, sample), reply, model);
			await runs.writeResult(sample.case_id, arm, 0, { ...result, reply, prompt_sha256: sha256(prompt) });
			await runs.markCompleted(sample.case_id, arm);
			return result;
		};

		const e0 = await runArm("E0", e0Prompt);
		const e1Result = await runArm("E1", e1);
		const e2Result = e2Prompt
			? await runArm("E2", e2Prompt)
			: { ...emptyArm(), ordinary_error: "no_plan", error: "plan_unavailable" };

		rows.push({
			case_id: sample.case_id,
			domain: sample.domain,
			target_id: sample.target_id,
			question_id: sample.question_id,
			gold: sample.gold_diagnosis,
			gold_ordinary: sample.gold_ordinary_result,
			case_attributes: sample.case_attributes,
			E0: e0,
			E1: e1Result,
			E2: e2Result,
		});
	}

	const summary = await ledger.summary();
	console.log(JSON.stringify({ run: RUN_ID, cases: rows.length, calls: summary.calls, byStatus: summary.byStatus }, null, 2));
}

await main();

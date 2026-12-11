/**
 * E5.2-B2-B1-R1 — deterministic experiments for the three fixes.
 *
 * Contract level: F01-01…F01-12, F02-01…F02-15, the 32-combination verdict
 * space, and the reachable-combination analysis (which boolean shapes an actual
 * plan can produce — boolean exclusivity alone does not prove the system).
 *
 * Service level: real generation → frozen plan → answer → one scoring call →
 * dual-track assessment, with provider input/output capture, persistence
 * snapshots, T12 isolation, and recovery.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b1r1-experiments.mts
 *
 * Everything lives in a fresh mkdtemp directory; nothing touches real learner
 * data. The provider is a deterministic fixture: this proves wiring and rules,
 * not model capability.
 */

import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import { SessionMetaStore } from "../apps/learning-agent/src/shared/session-meta-store.js";
import { LearningRecordStore } from "../apps/learning-agent/src/learning/record-store.js";
import { generateAndCommitQuestion, type QuestionServiceDeps, type QuestionRequestGate } from "../apps/learning-agent/src/learning/question-service.js";
import { evaluateAttempt, finalizeAttempt, saveAnswer, type AnswerServiceDeps } from "../apps/learning-agent/src/learning/answer-service.js";
import { parseQuestionRequest } from "../apps/learning-agent/src/learning/question-request.js";
import { DIAGNOSTIC_PLAN_PROPOSAL } from "../apps/learning-agent/src/learning/diagnostic-fixture.js";
import { evaluateDiagnosis, deriveDiagnosis, qualifyDiagnosticJudgments, verdictFromBasis } from "../apps/learning-agent/src/learning/diagnostic-derive.js";
import { assembleDiagnosticPlan, validateDiagnosticPlan } from "../apps/learning-agent/src/learning/diagnostic-plan.js";
import { mutateProfile, recordEventAndUpdateProfile } from "../apps/learning-agent/src/memory/learner/profile-store.js";
import type { ModelCompletion, ModelCompletionOutcome } from "../apps/learning-agent/src/shared/model-completion.js";
import {
	createLearningEvent,
	type LearningModelIdentity,
	type MisconceptionDiagnosticPlan,
	type MisconceptionRepairTarget,
} from "../apps/learning-agent/src/memory/learner/types.js";

const ROOT = resolve(process.cwd());
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B1-R1", "assets");
const DIRS = {
	contract: join(OUT, "contract-tests"),
	decision: join(OUT, "decision-tables"),
	providerInput: join(OUT, "provider-input"),
	providerOutput: join(OUT, "provider-output"),
	questions: join(OUT, "question-snapshots"),
	attempts: join(OUT, "attempt-snapshots"),
	assessments: join(OUT, "assessment-snapshots"),
	recovery: join(OUT, "recovery"),
	evidence: join(OUT, "evidence-events"),
	profiles: join(OUT, "profile-snapshots"),
	http: join(OUT, "http-tests"),
};

const MODEL: LearningModelIdentity = {
	provider_id: "fixture",
	model_id: "dummy",
	model_version: null,
	version_source: "unavailable",
};

const ANSWER_TEXT = "赋值只是让另一个名字指向同一个对象，修改其中一个会影响另一个；复制会创建新的对象。";

const TARGET: MisconceptionRepairTarget = {
	target_version: 1,
	misconception_id: "misc_v2_fixture_target",
	concept_id: "concept_assign",
	course_id: "course_python",
	description: "认为赋值会创建与原对象完全独立的副本",
	profile_version: 3,
	confirmed_at: "2026-11-02T00:00:00.000Z",
	source: "learner_selected",
};

const QUESTION_REPLY = {
	prompt: "请解释 Python 中赋值与复制的区别。",
	kind: "application",
	reference_answer: "赋值绑定名字到同一对象，复制创建新对象。",
	rubric: [{ criterion_id: "c1", description: "指出赋值不复制对象", weight: 1 }],
	hints: ["想想两个名字指向什么"],
};

async function writeJson(dir: string, name: string, value: unknown): Promise<void> {
	await writeFile(join(dir, name), JSON.stringify(value, null, 2) + "\n", "utf-8");
}

async function writeText(dir: string, name: string, value: string): Promise<void> {
	await writeFile(join(dir, name), value, "utf-8");
}

function log(label: string, rows: unknown): void {
	console.log(`\n=== ${label}`);
	console.log(JSON.stringify(rows, null, 2).slice(0, 4000));
}

// ---------------------------------------------------------------------------
// Plan fixtures
// ---------------------------------------------------------------------------

/** Two required groups, one supporting, one two-member `all` signature group. */
const PLAN_TWO_MEMBER: MisconceptionDiagnosticPlan = {
	diagnostic_version: "d1",
	misconception_id: "misc_f01",
	target_description_snapshot: "认为赋值创建独立副本",
	question_id: "q_f01",
	question_version: "1",
	question_kind: "application",
	correct_understanding_indicators: [
		{ indicator_id: "c_one", side: "correct_understanding", description: "赋值只是绑定名字" },
		{ indicator_id: "c_two", side: "correct_understanding", description: "复制创建新对象" },
		{ indicator_id: "c_alt", side: "correct_understanding", description: "用等价说法解释别名" },
	],
	misconception_indicators: [
		{ indicator_id: "m_a", side: "misconception", description: "认为赋值创建独立副本" },
		{ indicator_id: "m_b", side: "misconception", description: "认为修改互不影响" },
		{ indicator_id: "m_aux", side: "misconception", description: "非关键笼统答错" },
	],
	evidence_groups: [
		{ group_id: "g_one", purpose: "required_correct_understanding", indicator_ids: ["c_one"], matching: "any" },
		{ group_id: "g_two", purpose: "required_correct_understanding", indicator_ids: ["c_two"], matching: "any" },
		{ group_id: "g_alt", purpose: "supporting_correct_understanding", indicator_ids: ["c_alt"], matching: "any" },
		{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_a", "m_b"], matching: "all" },
	],
};

/** One `any` required group that can hold both support and denial. */
const PLAN_ANY_CONFLICT: MisconceptionDiagnosticPlan = {
	diagnostic_version: "d1",
	misconception_id: "misc_any",
	target_description_snapshot: "认为内层也被复制",
	question_id: "q_any",
	question_version: "1",
	question_kind: "application",
	correct_understanding_indicators: [
		{ indicator_id: "c1", side: "correct_understanding", description: "外层独立" },
		{ indicator_id: "c2", side: "correct_understanding", description: "内层共享" },
	],
	misconception_indicators: [{ indicator_id: "m_sig", side: "misconception", description: "关键误区" }],
	evidence_groups: [
		{ group_id: "g_any", purpose: "required_correct_understanding", indicator_ids: ["c1", "c2"], matching: "any" },
		{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_sig"], matching: "any" },
	],
};

type J = { id: string; j: "supported" | "contradicted" | "not_observed"; f?: "verbatim_quote" | "semantic_paraphrase" | "model_inference" | "not_observed"; q?: string };

const raw = (judgments: J[]) => judgments.map(({ id, j, f, q }) => ({
	indicator_id: id,
	judgment: j,
	form: f ?? (j === "not_observed" ? "not_observed" : "verbatim_quote"),
	...(q ? { quote: q } : {}),
}));

const N = (id: string): J => ({ id, j: "not_observed" });
const SUP = (id: string, q = "赋值只是让另一个名字指向同一个对象"): J => ({ id, j: "supported", q });
const CON = (id: string, q = "修改其中一个会影响另一个"): J => ({ id, j: "contradicted", q });

const BASE: J[] = [N("c_one"), N("c_two"), N("c_alt"), N("m_a"), N("m_b"), N("m_aux")];
const withOverrides = (overrides: J[]): J[] => {
	const map = new Map(overrides.map((item) => [item.id, item]));
	return BASE.map((item) => map.get(item.id) ?? item);
};

function evalPlan(plan: MisconceptionDiagnosticPlan, judgments: J[], answer = ANSWER_TEXT) {
	const result = evaluateDiagnosis({ plan, answer, raw: raw(judgments) });
	return result.ok
		? {
			ok: true,
			verdict: result.outcome.verdict,
			basis: result.outcome.basis,
			path: result.outcome.path,
			judgments: result.outcome.judgments,
		}
		: { ok: false, code: result.code, detail: result.detail, path: result.path };
}

// ---------------------------------------------------------------------------
// A: F01 verdict cases
// ---------------------------------------------------------------------------

async function experimentF01(): Promise<void> {
	const cases: Array<{ id: string; plan: MisconceptionDiagnosticPlan; judgments: J[]; expected: string; note?: string }> = [
		{ id: "F01-01", plan: PLAN_TWO_MEMBER, judgments: withOverrides([SUP("c_one"), SUP("c_two", "复制会创建新的对象")]), expected: "correct_understanding" },
		{ id: "F01-02", plan: PLAN_TWO_MEMBER, judgments: withOverrides([SUP("c_one"), SUP("c_two", "复制会创建新的对象"), SUP("m_a", "修改其中一个会影响另一个")]), expected: "partial_understanding" },
		{ id: "F01-03", plan: PLAN_TWO_MEMBER, judgments: withOverrides([SUP("c_one"), SUP("c_two", "复制会创建新的对象"), SUP("m_a", "修改其中一个会影响另一个"), SUP("m_b", "修改其中一个会影响另一个")]), expected: "misconception_present" },
		{ id: "F01-04", plan: PLAN_TWO_MEMBER, judgments: withOverrides([SUP("c_one")]), expected: "partial_understanding" },
		{ id: "F01-05", plan: PLAN_TWO_MEMBER, judgments: withOverrides([SUP("m_a", "修改其中一个会影响另一个")]), expected: "insufficient_evidence" },
		{ id: "F01-06", plan: PLAN_TWO_MEMBER, judgments: withOverrides([SUP("c_one"), SUP("c_two", "复制会创建新的对象"), { id: "m_a", j: "supported", f: "semantic_paraphrase" }]), expected: "correct_understanding" },
		{ id: "F01-07", plan: PLAN_TWO_MEMBER, judgments: withOverrides([SUP("c_one"), SUP("c_two", "复制会创建新的对象"), SUP("m_aux", "修改其中一个会影响另一个")]), expected: "correct_understanding" },
		{ id: "F01-08", plan: PLAN_ANY_CONFLICT, judgments: [{ id: "c1", j: "supported", q: "赋值只是让另一个名字指向同一个对象" }, CON("c2"), N("m_sig")], expected: "partial_understanding" },
		{ id: "F01-09", plan: PLAN_TWO_MEMBER, judgments: withOverrides([SUP("c_one"), SUP("c_two", "复制会创建新的对象")]), expected: "correct_understanding", note: "另一种合法说法未被使用，不算否认" },
		{ id: "F01-10", plan: PLAN_ANY_CONFLICT, judgments: [{ id: "c1", j: "supported", q: "赋值只是让另一个名字指向同一个对象" }, CON("c2"), { id: "m_sig", j: "supported", q: "修改其中一个会影响另一个" }], expected: "misconception_present" },
		{ id: "F01-11", plan: PLAN_TWO_MEMBER, judgments: withOverrides([SUP("m_aux", "修改其中一个会影响另一个")]), expected: "insufficient_evidence" },
		{ id: "F01-12", plan: PLAN_TWO_MEMBER, judgments: withOverrides([SUP("c_one"), SUP("c_two", "复制会创建新的对象"), { id: "m_a", j: "supported", q: "这句话不在作答中" }]), expected: "correct_understanding", note: "反向引文不来自当前作答" },
	];

	const rows = cases.map((item) => {
		const evaluation = evalPlan(item.plan, item.judgments);
		return {
			id: item.id,
			expected: item.expected,
			actual: evaluation.ok ? evaluation.verdict : `REJECTED:${evaluation.code}`,
			pass: evaluation.ok && evaluation.verdict === item.expected,
			basis: evaluation.ok ? evaluation.basis : undefined,
			path: evaluation.path,
			judgments: raw(item.judgments),
			...(item.note ? { note: item.note } : {}),
		};
	});
	await writeJson(DIRS.contract, "F01-verdicts.json", rows);
	log("F01", rows.map((row) => `${row.id} ${row.actual} ${row.pass ? "PASS" : "FAIL"}`));
}

// ---------------------------------------------------------------------------
// B: F02 schema cases
// ---------------------------------------------------------------------------

const PLAN_F02: MisconceptionDiagnosticPlan = {
	diagnostic_version: "d1",
	misconception_id: "misc_f02",
	target_description_snapshot: "认为赋值创建独立副本",
	question_id: "q_f02",
	question_version: "1",
	question_kind: "application",
	correct_understanding_indicators: [{ indicator_id: "c_one", side: "correct_understanding", description: "赋值只是绑定名字" }],
	misconception_indicators: [{ indicator_id: "m_a", side: "misconception", description: "认为赋值创建独立副本" }],
	evidence_groups: [
		{ group_id: "g_one", purpose: "required_correct_understanding", indicator_ids: ["c_one"], matching: "any" },
		{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_a"], matching: "any" },
	],
};

function f02Base(): Array<Record<string, unknown>> {
	return [
		{ indicator_id: "c_one", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
		{ indicator_id: "m_a", judgment: "not_observed", form: "not_observed" },
	];
}

async function experimentF02(): Promise<void> {
	const cases: Array<{ id: string; expected: "accept" | "reject"; code?: string; mutate: (obs: Array<Record<string, unknown>>) => void }> = [
		{ id: "F02-01", expected: "reject", code: "MALFORMED_OUTPUT", mutate: (o) => { o[0].unexpected_field = true; } },
		{ id: "F02-02", expected: "reject", code: "MALFORMED_OUTPUT", mutate: (o) => { o[0].misconception_id = "another_target"; } },
		{ id: "F02-03", expected: "reject", code: "MALFORMED_OUTPUT", mutate: (o) => { o[0].provenance = "qualified"; } },
		{ id: "F02-04", expected: "reject", code: "VERDICT_MISMATCH", mutate: (o) => { o[0].verdict = "correct_understanding"; } },
		{ id: "F02-05", expected: "reject", code: "MALFORMED_OUTPUT", mutate: (o) => { o[0].side = "misconception"; } },
		{ id: "F02-06", expected: "reject", code: "MALFORMED_OUTPUT", mutate: (o) => { o[0].material_conflict = false; } },
		{ id: "F02-07", expected: "reject", code: "MALFORMED_OUTPUT", mutate: (o) => { o[0].quote = 123; } },
		{ id: "F02-08", expected: "reject", code: "MALFORMED_OUTPUT", mutate: (o) => { o[0].quote = null; } },
		{ id: "F02-09", expected: "reject", code: "MALFORMED_OUTPUT", mutate: (o) => { o[0].quote = ["赋值只是让另一个名字指向同一个对象"]; } },
		{ id: "F02-10", expected: "reject", code: "NOT_OBSERVED_WITH_QUOTE", mutate: (o) => { o[1].quote = "赋值只是让另一个名字指向同一个对象"; } },
		{ id: "F02-11", expected: "reject", code: "INVALID_FORM", mutate: (o) => { o[0] = { indicator_id: "c_one", judgment: "supported", form: "semantic_paraphrase", quote: "赋值只是让另一个名字指向同一个对象" }; } },
		{ id: "F02-12", expected: "accept", mutate: () => undefined },
		{ id: "F02-13", expected: "accept", mutate: (o) => { o[0].quote = "这句话不在作答里"; } },
		{ id: "F02-14", expected: "accept", mutate: (o) => { o[0].quote = ANSWER_TEXT.repeat(40); } },
	];

	const rows = cases.map((item) => {
		const observations = f02Base();
		item.mutate(observations);
		const result = evaluateDiagnosis({ plan: PLAN_F02, answer: ANSWER_TEXT, raw: observations });
		const accepted = result.ok;
		const pass = item.expected === "accept" ? accepted : (!accepted && result.code === item.code);
		return {
			id: item.id,
			expected: item.expected,
			expected_code: item.code,
			actual: result.ok ? `accepted:${result.outcome.verdict}` : `rejected:${result.code}`,
			pass,
			observations,
			detail: result.ok ? undefined : result.detail,
			judgments: result.ok ? result.outcome.judgments : undefined,
		};
	});
	await writeJson(DIRS.contract, "F02-schema.json", rows);
	log("F02", rows.map((row) => `${row.id} ${row.actual} ${row.pass ? "PASS" : "FAIL"}`));
}

// ---------------------------------------------------------------------------
// C: decision table + reachable combinations
// ---------------------------------------------------------------------------

async function experimentDecisionTable(): Promise<void> {
	const rows: Array<Record<string, unknown>> = [];
	const verdicts = new Map<string, number>();
	for (const signature of [false, true]) {
		for (const allRequired of [false, true]) {
			for (const positive of [false, true]) {
				for (const conflict of [false, true]) {
					for (const incomplete of [false, true]) {
						const basis = {
							signature_satisfied: signature,
							all_required_satisfied: allRequired,
							positive_progress: positive,
							satisfied_groups: [],
							unsatisfied_required_groups: [],
							positive_sources: [],
							conflict_groups: conflict ? ["g"] : [],
							material_conflict: conflict,
							incomplete_signature_support: incomplete,
							incomplete_signature_groups: incomplete ? ["g_sig"] : [],
						};
						const { verdict, path } = verdictFromBasis(basis);
						const key = `${signature}|${allRequired}|${positive}|${conflict}|${incomplete}`;
						verdicts.set(verdict, (verdicts.get(verdict) ?? 0) + 1);
						rows.push({ key, verdict, path });
					}
				}
			}
		}
	}
	await writeJson(DIRS.decision, "boolean-space-r1.json", {
		combinations: rows.length,
		counts: Object.fromEntries(verdicts),
		rows,
	});

	// Reachable analysis: which boolean shapes can an actual plan produce?
	// Exhaust every legal judgement vector over a 5-indicator plan, then record
	// the distinct (signature, allRequired, positive, conflict, incomplete) tuples.
	const plan: MisconceptionDiagnosticPlan = {
		diagnostic_version: "d1",
		misconception_id: "misc_reach",
		target_description_snapshot: "认为赋值创建独立副本",
		question_id: "q_reach",
		question_version: "1",
		question_kind: "application",
		correct_understanding_indicators: [
			{ indicator_id: "c1", side: "correct_understanding", description: "必要 A" },
			{ indicator_id: "c2", side: "correct_understanding", description: "必要 B" },
			{ indicator_id: "c3", side: "correct_understanding", description: "辅助 C" },
		],
		misconception_indicators: [
			{ indicator_id: "m1", side: "misconception", description: "关键 1" },
			{ indicator_id: "m2", side: "misconception", description: "关键 2" },
		],
		evidence_groups: [
			{ group_id: "g_any", purpose: "required_correct_understanding", indicator_ids: ["c1", "c2"], matching: "any" },
			{ group_id: "g_sup", purpose: "supporting_correct_understanding", indicator_ids: ["c3"], matching: "any" },
			{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m1", "m2"], matching: "all" },
		],
	};
	const option = (id: string, index: number) => {
		switch (index) {
			case 0: return { indicator_id: id, judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" };
			case 1: return { indicator_id: id, judgment: "supported", form: "semantic_paraphrase" };
			case 2: return { indicator_id: id, judgment: "contradicted", form: "verbatim_quote", quote: "修改其中一个会影响另一个" };
			default: return { indicator_id: id, judgment: "not_observed", form: "not_observed" };
		}
	};
	const reachable = new Map<string, { count: number; verdicts: Set<string> }>();
	let vectors = 0;
	for (let a = 0; a < 4; a += 1) {
		for (let b = 0; b < 4; b += 1) {
			for (let c = 0; c < 4; c += 1) {
				for (let d = 0; d < 4; d += 1) {
					for (let e = 0; e < 4; e += 1) {
						vectors += 1;
						const result = evaluateDiagnosis({
							plan,
							answer: ANSWER_TEXT,
							raw: [option("c1", a), option("c2", b), option("c3", c), option("m1", d), option("m2", e)],
						});
						if (!result.ok) throw new Error(`unexpected rejection: ${result.code}`);
						const basis = result.outcome.basis;
						const key = [
							basis.signature_satisfied,
							basis.all_required_satisfied,
							basis.positive_progress,
							basis.material_conflict,
							basis.incomplete_signature_support,
						].join("|");
						const entry = reachable.get(key) ?? { count: 0, verdicts: new Set<string>() };
						entry.count += 1;
						entry.verdicts.add(result.outcome.verdict);
						reachable.set(key, entry);
					}
				}
			}
		}
	}
	await writeJson(DIRS.decision, "reachable-combinations.json", {
		plan,
		judgement_vectors: vectors,
		reachable_shapes: [...reachable.entries()].map(([key, value]) => ({
			key,
			count: value.count,
			verdicts: [...value.verdicts],
		})).sort((left, right) => left.key.localeCompare(right.key)),
		unreachable_shapes: rows
			.map((row) => row.key as string)
			.filter((key) => !reachable.has(key)),
		note: "布尔空间 32 组合互斥；可达组合由真实计划穷举得到，二者分开登记。",
	});
	log("DECISION", {
		combinations: rows.length,
		counts: Object.fromEntries(verdicts),
		reachable: reachable.size,
		vectors,
	});
}

// ---------------------------------------------------------------------------
// D: service-level cycles (F01-02 / F01-03 / F01-09), provider capture
// ---------------------------------------------------------------------------

interface Env {
	dataDir: string;
	meta: SessionMetaStore;
	store: LearningRecordStore;
	offerId: string;
	prompts: Array<{ call: number; kind: "generation" | "scoring"; prompt: string }>;
	replies: Array<{ call: number; text: string }>;
	providerCalls: number;
}

const envs: Env[] = [];

async function makeEnv(label: string): Promise<Env> {
	const dataDir = await mkdtemp(join(tmpdir(), `inno-b2b1r1-${label}-`));
	await mkdir(join(dataDir, "learner"), { recursive: true });
	const learnerDir = join(dataDir, "learner");
	// A real L1 profile, so `finalizeAttempt` can run its real write path.
	await mutateProfile(learnerDir, (profile) => {
		profile.knowledge_states = [{
			concept_id: TARGET.concept_id,
			concept_name: "Python 变量赋值与复制",
			domain: "python",
			course_id: TARGET.course_id,
			mastery: 0.4,
			confidence: 0.5,
			stability: 0.2,
			evidence_ids: [],
			diagnosis: "",
			next_actions: [],
			origin: "derived",
			state_label: "misconception",
		}];
		profile.misconceptions = [];
	});
	await recordEventAndUpdateProfile(learnerDir, createLearningEvent(
		"default",
		"concept_explained",
		{ concept_ids: [TARGET.concept_id], session_id: `seed_${label}` },
		{ concept: TARGET.concept_id },
		{ misconception_candidates: [TARGET.description] },
	));
	const meta = new SessionMetaStore({ dataDir });
	const store = new LearningRecordStore({ dataDir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
	await store.create("s1.jsonl");
	const executionId = "exec_r1";
	await store.beginTeachingTarget("s1.jsonl", { executionId, target: TARGET });
	await store.completeTeachingTarget("s1.jsonl", executionId);
	const offer = (await store.get("s1.jsonl"))!.teaching_offer!;
	await store.setPendingRepairTarget("s1.jsonl", offer);
	const env: Env = { dataDir, meta, store, offerId: offer.offer_id, prompts: [], replies: [], providerCalls: 0 };
	envs.push(env);
	return env;
}

async function closeAllEnvs(): Promise<void> {
	for (const env of envs) {
		await env.store.close();
		await env.meta.close();
		const real = await realpath(env.dataDir);
		if (dirname(real) !== resolve(tmpdir()) || !basename(real).startsWith("inno-b2b1r1-")) {
			throw new Error(`refusing to remove ${real}`);
		}
		await rm(real, { recursive: true, force: true });
	}
}

function questionDeps(env: Env, proposal: unknown): QuestionServiceDeps {
	return {
		learningRecordStore: env.store,
		l2DataDir: join(env.dataDir, "l2"),
		l2Enabled: false,
		search: null,
		complete: async (request) => {
			env.providerCalls += 1;
			env.prompts.push({ call: env.providerCalls, kind: "generation", prompt: request.prompt });
			const text = JSON.stringify({ ...QUESTION_REPLY, diagnostic_plan_proposal: proposal });
			env.replies.push({ call: env.providerCalls, text });
			return { status: "ok", text, model: MODEL };
		},
		currentModel: () => MODEL,
		sessionExists: () => true,
		now: () => new Date("2026-11-02T00:00:00.000Z"),
		validateRequest: async (): Promise<QuestionRequestGate> => ({ ok: true, repairTarget: TARGET, repairOfferId: env.offerId }),
	};
}

function answerDeps(env: Env, observations: unknown[]): AnswerServiceDeps {
	const complete: ModelCompletion = async (request): Promise<ModelCompletionOutcome> => {
		env.providerCalls += 1;
		env.prompts.push({ call: env.providerCalls, kind: "scoring", prompt: request.prompt });
		const text = JSON.stringify({
			result: "correct",
			feedback: "答案正确。",
			criteria: [{ criterion_id: "c1", judgment: "met", explanation: "说明了指向同一对象" }],
			diagnostic_observations: { judgments: observations },
		});
		env.replies.push({ call: env.providerCalls, text });
		return { status: "ok", text, model: MODEL };
	};
	return {
		learningRecordStore: env.store,
		complete,
		processRunId: "run_r1",
		maxEvaluationAttempts: 3,
		sessionExists: () => true,
		learnerDataDir: join(env.dataDir, "learner"),
		now: () => new Date("2026-11-02T00:00:00.000Z"),
	};
}

async function cycle(
	env: Env,
	tag: string,
	proposal: unknown,
	observations: Array<Record<string, unknown>>,
) {
	const generated = await generateAndCommitQuestion(
		questionDeps(env, proposal),
		"s1.jsonl",
		parseQuestionRequest({
			concept: "Python 赋值与复制",
			concept_id: "concept_assign",
			request_id: `req_${tag}`,
			expected_revision: 1,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: env.offerId,
		}),
	);
	if (!generated.ok) throw new Error(`generation failed: ${generated.error} ${generated.message}`);
	const attemptId = `att_${tag}`;
	const saved = await saveAnswer(answerDeps(env, observations), "s1.jsonl", {
		attempt_id: attemptId,
		question_id: generated.question.question_id,
		question_version: generated.question.question_version,
		expected_revision: generated.record.checkpoint.revision,
		answer: ANSWER_TEXT,
	});
	if (!saved.ok) throw new Error(`save failed: ${saved.error}`);
	const evaluated = await evaluateAttempt(answerDeps(env, observations), "s1.jsonl", attemptId, saved.record.checkpoint.revision);
	if (!evaluated.ok) throw new Error(`evaluate failed: ${evaluated.error}`);
	return { generated, evaluated, attemptId };
}

async function experimentServiceCycles(): Promise<void> {
	// A signature group with two members so "partially supported" is expressible
	// through the real generation → scoring chain.
	const TWO_MEMBER_PROPOSAL = {
		correct_understanding_indicators: [
			{ indicator_id: "c_assign", side: "correct_understanding", description: "说明赋值只是把名字绑定到同一个对象" },
			{ indicator_id: "c_copy", side: "correct_understanding", description: "说明复制会创建新的对象" },
			{ indicator_id: "c_alias", side: "correct_understanding", description: "能说明修改一个名字会影响另一个" },
		],
		misconception_indicators: [
			{ indicator_id: "m_independent", side: "misconception", description: "认为赋值后两个变量互不影响" },
			{ indicator_id: "m_no_effect", side: "misconception", description: "认为修改原对象不会影响副本" },
		],
		evidence_groups: [
			{ group_id: "g_assign", purpose: "required_correct_understanding", indicator_ids: ["c_assign"], matching: "any" },
			{ group_id: "g_copy", purpose: "required_correct_understanding", indicator_ids: ["c_copy"], matching: "any" },
			{ group_id: "g_alias", purpose: "supporting_correct_understanding", indicator_ids: ["c_alias"], matching: "any" },
			{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_independent", "m_no_effect"], matching: "all" },
		],
	} as const;

	const observationsFor = (signature: "partial" | "full" | "none") => [
		{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
		{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制会创建新的对象" },
		{ indicator_id: "c_alias", judgment: "supported", form: "verbatim_quote", quote: "修改其中一个会影响另一个" },
		{ indicator_id: "m_independent", judgment: signature === "none" ? "not_observed" : "supported", ...(signature === "none" ? { form: "not_observed" } : { form: "verbatim_quote", quote: "修改其中一个会影响另一个" }) },
		{ indicator_id: "m_no_effect", judgment: signature === "full" ? "supported" : "not_observed", ...(signature === "full" ? { form: "verbatim_quote", quote: "修改其中一个会影响另一个" } : { form: "not_observed" }) },
	];

	const cases: Array<{ tag: string; signature: "partial" | "full" | "none"; expected: string }> = [
		{ tag: "F01-02", signature: "partial", expected: "partial_understanding" },
		{ tag: "F01-03", signature: "full", expected: "misconception_present" },
		{ tag: "F01-09", signature: "none", expected: "correct_understanding" },
	];

	const rows: Array<Record<string, unknown>> = [];
	const allPrompts: Array<Record<string, unknown>> = [];
	const allReplies: Array<Record<string, unknown>> = [];
	for (const item of cases) {
		// One fresh session per case: a session holds one question at a time.
		const env = await makeEnv(`service-${item.tag}`);
		const result = await cycle(env, item.tag, TWO_MEMBER_PROPOSAL, observationsFor(item.signature));
		const assessment = result.evaluated.assessment;
		const diagnosis = assessment.diagnosis!;
		const record = (await env.store.get("s1.jsonl"))!;
		const question = record.questions.find((candidate) => candidate.question_id === result.generated.question.question_id)!;
		const attempt = record.attempts.find((candidate) => candidate.attempt_id === result.attemptId)!;

		await writeJson(DIRS.questions, `${item.tag}.frozen.json`, question);
		await writeJson(DIRS.attempts, `${item.tag}.attempt.json`, attempt);
		await writeJson(DIRS.assessments, `${item.tag}.assessment.json`, assessment);
		await writeJson(DIRS.providerInput, `${item.tag}-calls.json`, env.prompts);
		for (const prompt of env.prompts) {
			await writeText(DIRS.providerInput, `${item.tag}-call${String(prompt.call).padStart(2, "0")}-${prompt.kind}.prompt.txt`, prompt.prompt);
		}
		await writeJson(DIRS.providerOutput, `${item.tag}-replies.json`, env.replies);
		for (const reply of env.replies) {
			await writeText(DIRS.providerOutput, `${item.tag}-call${String(reply.call).padStart(2, "0")}.reply.json`, reply.text);
		}
		allPrompts.push(...env.prompts.map((prompt) => ({ case: item.tag, ...prompt })));
		allReplies.push(...env.replies.map((reply) => ({ case: item.tag, ...reply })));

		rows.push({
			id: item.tag,
			expected: item.expected,
			verdict: diagnosis.verdict,
			pass: diagnosis.verdict === item.expected,
			ordinary_result: assessment.result,
			ordinary_score: assessment.score,
			basis: diagnosis.basis,
			incomplete_signature_groups: diagnosis.basis.incomplete_signature_groups,
			plan_present: question.diagnostic_plan !== undefined,
			plan_question_kind: question.diagnostic_plan?.question_kind,
			question_kind: question.kind,
		});
	}

	await writeJson(DIRS.http, "service-cycles.json", rows);
	await writeJson(DIRS.providerInput, "all-calls.json", allPrompts);
	await writeJson(DIRS.providerOutput, "all-replies.json", allReplies);
	log("SERVICE", rows.map((row) => `${row.id} ${row.verdict} ${row.pass ? "PASS" : "FAIL"}`));
}

// ---------------------------------------------------------------------------
// E: T12 isolation with the new audit fields
// ---------------------------------------------------------------------------

/**
 * A two-member signature group so the partial case is expressible: one signature
 * member supported, the other not observed.
 */
const T12_PROPOSAL = {
	correct_understanding_indicators: [
		{ indicator_id: "c_assign", side: "correct_understanding", description: "说明赋值只是把名字绑定到同一个对象" },
		{ indicator_id: "c_copy", side: "correct_understanding", description: "说明复制会创建新的对象" },
	],
	misconception_indicators: [
		{ indicator_id: "m_independent", side: "misconception", description: "认为赋值后两个变量互不影响" },
		{ indicator_id: "m_no_effect", side: "misconception", description: "认为修改原对象不会影响副本" },
	],
	evidence_groups: [
		{ group_id: "g_assign", purpose: "required_correct_understanding", indicator_ids: ["c_assign"], matching: "any" },
		{ group_id: "g_copy", purpose: "required_correct_understanding", indicator_ids: ["c_copy"], matching: "any" },
		{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_independent", "m_no_effect"], matching: "all" },
	],
} as const;

async function experimentIsolation(): Promise<void> {
	const rows: Array<Record<string, unknown>> = [];
	const cases: Array<{ tag: string; observations: Array<Record<string, unknown>> }> = [
		{
			tag: "T12-CORRECT",
			observations: [
				{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
				{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制会创建新的对象" },
				{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed" },
				{ indicator_id: "m_no_effect", judgment: "not_observed", form: "not_observed" },
			],
		},
		{
			tag: "T12-PARTIAL",
			observations: [
				{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
				{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制会创建新的对象" },
				{ indicator_id: "m_independent", judgment: "supported", form: "verbatim_quote", quote: "修改其中一个会影响另一个" },
				{ indicator_id: "m_no_effect", judgment: "not_observed", form: "not_observed" },
			],
		},
		{
			tag: "T12-MISCONCEPTION",
			observations: [
				{ indicator_id: "c_assign", judgment: "not_observed", form: "not_observed" },
				{ indicator_id: "c_copy", judgment: "not_observed", form: "not_observed" },
				{ indicator_id: "m_independent", judgment: "supported", form: "verbatim_quote", quote: "修改其中一个会影响另一个" },
				{ indicator_id: "m_no_effect", judgment: "supported", form: "verbatim_quote", quote: "修改其中一个会影响另一个" },
			],
		},
		{
			tag: "T12-INSUFFICIENT",
			observations: [
				{ indicator_id: "c_assign", judgment: "not_observed", form: "not_observed" },
				{ indicator_id: "c_copy", judgment: "not_observed", form: "not_observed" },
				{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed" },
				{ indicator_id: "m_no_effect", judgment: "not_observed", form: "not_observed" },
			],
		},
	];

	for (const item of cases) {
		// One fresh session per verdict: each case must finalize its own attempt.
		const env = await makeEnv(`isolation-${item.tag}`);
		const result = await cycle(env, item.tag, T12_PROPOSAL, item.observations);
		const record = (await env.store.get("s1.jsonl"))!;
		const attempt = record.attempts.find((candidate) => candidate.attempt_id === result.attemptId)!;
		const finalized = await finalizeAttempt(answerDeps(env, item.observations), "s1.jsonl", result.attemptId, record.checkpoint.revision);
		if (!finalized.ok) throw new Error(`finalize failed: ${finalized.error}`);
		const after = (await env.store.get("s1.jsonl"))!;
		const completed = after.attempts.find((candidate) => candidate.attempt_id === result.attemptId)!;
		const stage = completed.progress.stage;
		if (stage !== "completed") throw new Error(`unexpected stage ${stage}`);
		const evidence = completed.progress.event.evidence!;
		await writeJson(DIRS.evidence, `${item.tag}.event.json`, completed.progress.event);
		rows.push({
			id: item.tag,
			verdict: attempt.progress.stage === "evaluated" ? attempt.progress.assessment.diagnosis?.verdict : null,
			finalized: true,
			evidence_has_misconception_id: Object.prototype.hasOwnProperty.call(evidence, "misconception_id"),
			evidence_kind: evidence.kind,
			diagnosis_misconception_id: attempt.progress.stage === "evaluated"
				? attempt.progress.assessment.diagnosis?.misconception_id
				: undefined,
		});
	}
	await writeJson(DIRS.http, "t12-isolation.json", rows);
	log("T12", rows);
}

// ---------------------------------------------------------------------------
// F: recovery — a malformed observation fails cleanly and a retry succeeds
// ---------------------------------------------------------------------------

async function experimentRecovery(): Promise<void> {
	const env = await makeEnv("recovery");
	const rows: Array<Record<string, unknown>> = [];

	// F-R1-INJECTED: a model-supplied misconception_id fails the evaluation.
	const generated = await generateAndCommitQuestion(
		questionDeps(env, DIAGNOSTIC_PLAN_PROPOSAL),
		"s1.jsonl",
		parseQuestionRequest({
			concept: "Python 赋值与复制",
			concept_id: "concept_assign",
			request_id: "req_recovery",
			expected_revision: 1,
			allow_model_fallback: true,
			intent: "misconception_verification",
			repair_offer_id: env.offerId,
		}),
	);
	if (!generated.ok) throw new Error("generation failed");
	const attemptId = "att_recovery";
	const saved = await saveAnswer(answerDeps(env, []), "s1.jsonl", {
		attempt_id: attemptId,
		question_id: generated.question.question_id,
		question_version: generated.question.question_version,
		expected_revision: generated.record.checkpoint.revision,
		answer: ANSWER_TEXT,
	});
	if (!saved.ok) throw new Error("save failed");

	const bad = [
		{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象", misconception_id: "x" },
		{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制会创建新的对象" },
		{ indicator_id: "c_alias", judgment: "supported", form: "verbatim_quote", quote: "修改其中一个会影响另一个" },
		{ indicator_id: "m_independent", judgment: "not_observed", form: "not_observed" },
	];
	const failed = await evaluateAttempt(answerDeps(env, bad), "s1.jsonl", attemptId, saved.record.checkpoint.revision);
	const afterFailure = (await env.store.get("s1.jsonl"))!;
	const failedAttempt = afterFailure.attempts[0]!;
	await writeJson(DIRS.recovery, "failed-attempt.json", failedAttempt);
	rows.push({
		id: "R-INJECTED",
		ok: failed.ok,
		status: failed.ok ? undefined : failed.status,
		error: failed.ok ? undefined : failed.error,
		answer_preserved: failedAttempt.answer === ANSWER_TEXT,
		stage: failedAttempt.progress.stage,
		assessment_written: failedAttempt.progress.stage === "evaluated",
		attempt_rows: afterFailure.attempts.length,
	});

	const good = bad.map(({ misconception_id: _drop, ...rest }) => rest);
	const retried = await evaluateAttempt(answerDeps(env, good), "s1.jsonl", attemptId, afterFailure.checkpoint.revision, { retry: true });
	const afterRetry = (await env.store.get("s1.jsonl"))!;
	const retriedAttempt = afterRetry.attempts[0]!;
	await writeJson(DIRS.recovery, "retried-attempt.json", retriedAttempt);
	rows.push({
		id: "R-RETRY",
		ok: retried.ok,
		verdict: retried.ok ? retried.assessment.diagnosis?.verdict : undefined,
		stage: retriedAttempt.progress.stage,
		attempt_rows: afterRetry.attempts.length,
		evaluation_attempts: retriedAttempt.evaluation_attempts,
	});

	// Idempotent replay: no second diagnosis, no second model call.
	const callsBefore = env.providerCalls;
	const replay = await evaluateAttempt(answerDeps(env, good), "s1.jsonl", attemptId, afterRetry.checkpoint.revision);
	rows.push({
		id: "R-DUPLICATE",
		replayed: replay.ok ? replay.replayed : false,
		model_calls_second: env.providerCalls - callsBefore,
		diagnosis_rows: (await env.store.get("s1.jsonl"))!.attempts.filter((item) => item.progress.stage === "evaluated").length,
	});

	// Restart: a fresh store reads the same diagnosis.
	await env.store.close();
	const restartedMeta = new SessionMetaStore({ dataDir: env.dataDir });
	const restarted = new LearningRecordStore({ dataDir: env.dataDir, metaStore: restartedMeta, now: () => new Date("2026-11-02T00:00:00.000Z") });
	const afterRestart = (await restarted.get("s1.jsonl"))!;
	const restartedAttempt = afterRestart.attempts[0]!;
	rows.push({
		id: "R-RESTART",
		stage: restartedAttempt.progress.stage,
		verdict: restartedAttempt.progress.stage === "evaluated"
			? restartedAttempt.progress.assessment.diagnosis?.verdict
			: undefined,
	});
	await restarted.close();
	await restartedMeta.close();
	// The env was already closed above; drop it so closeAllEnvs skips it.
	envs.splice(envs.indexOf(env), 1);

	await writeJson(DIRS.recovery, "recovery.json", rows);
	log("RECOVERY", rows);
}

// ---------------------------------------------------------------------------
// G: ordinary-question isolation (F02-15)
// ---------------------------------------------------------------------------

async function experimentOrdinary(): Promise<void> {
	const env = await makeEnv("ordinary");
	const ordinaryDeps: QuestionServiceDeps = {
		...questionDeps(env, DIAGNOSTIC_PLAN_PROPOSAL),
		validateRequest: async () => ({ ok: true }),
		complete: async () => ({ status: "ok", text: JSON.stringify(QUESTION_REPLY), model: MODEL }),
	};
	const ordinary = await generateAndCommitQuestion(
		ordinaryDeps,
		"s1.jsonl",
		parseQuestionRequest({
			concept: "Python 赋值与复制",
			concept_id: "concept_assign",
			request_id: "req_ordinary",
			expected_revision: 1,
			allow_model_fallback: true,
		}),
	);
	if (!ordinary.ok) throw new Error("ordinary generation failed");

	const saved = await saveAnswer(answerDeps(env, []), "s1.jsonl", {
		attempt_id: "att_ordinary",
		question_id: ordinary.question.question_id,
		question_version: ordinary.question.question_version,
		expected_revision: ordinary.record.checkpoint.revision,
		answer: ANSWER_TEXT,
	});
	if (!saved.ok) throw new Error("ordinary save failed");

	const extraField = await evaluateAttempt({
		...answerDeps(env, []),
		complete: async () => ({
			status: "ok",
			text: JSON.stringify({
				result: "correct",
				feedback: "答案正确。",
				criteria: [{ criterion_id: "c1", judgment: "met", explanation: "说明" }],
				diagnostic_observations: { judgments: [] },
			}),
			model: MODEL,
		}),
	}, "s1.jsonl", "att_ordinary", saved.record.checkpoint.revision);

	const rows = [{
		id: "F02-15",
		plan_present: ordinary.question.diagnostic_plan !== undefined,
		extra_field_result: extraField.ok ? "accepted" : `${extraField.status} ${extraField.error}`,
		pass: !extraField.ok && extraField.status === 422 && extraField.error === "invalid_assessment",
	}];
	await writeJson(DIRS.contract, "ordinary-question.json", rows);
	log("ORDINARY", rows);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
	for (const dir of Object.values(DIRS)) await mkdir(dir, { recursive: true });
	try {
		await experimentF01();
		await experimentF02();
		await experimentDecisionTable();
		await experimentServiceCycles();
		await experimentIsolation();
		await experimentRecovery();
		await experimentOrdinary();
	} finally {
		await closeAllEnvs();
	}
	const summary = {
		generated_at: new Date().toISOString(),
		note: "确定性 fixture 实验：证明工程接线与判定规则，不证明真实模型能力。",
	};
	await writeJson(OUT, "summary.json", summary);
	console.log(`\nassets written to ${OUT}`);
}

await main();

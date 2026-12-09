/**
 * E5.2-B2-B1 — deterministic diagnostic experiments (T10/T11/T12).
 *
 * Two halves, both against production code:
 *
 *  - **contract level**: `validateDiagnosticPlan` / `assembleDiagnosticPlan`,
 *    `qualifyDiagnosticJudgments`, `deriveDiagnosis` / `evaluateDiagnosis` are
 *    pure functions, so A/B/C are enumerated directly.
 *  - **service level**: the sessions routes, the record store, the answer
 *    service and the frozen question are driven end to end against a
 *    deterministic provider fixture (D, E, recovery, history, B3 isolation).
 *
 * What it proves: the wiring, the contracts and the decision table.
 * What it does not prove: that a real model would produce these judgments.
 * The fixture is scripted, so no row here is teaching-effectiveness evidence.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b1-diagnostic-experiments.mts
 *
 * All learner data lives in a fresh `mkdtemp` directory and is removed with a
 * realpath guard that refuses anything outside the OS temp root.
 */

import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { PassThrough } from "node:stream";

import { CourseStore } from "../apps/learning-agent/src/courses/course-store.js";
import { evaluateAttempt, finalizeAttempt, saveAnswer } from "../apps/learning-agent/src/learning/answer-service.js";
import { deriveDiagnosis, evaluateDiagnosis, qualifyDiagnosticJudgments, verdictFromBasis } from "../apps/learning-agent/src/learning/diagnostic-derive.js";
import { assembleDiagnosticPlan, validateDiagnosticPlan } from "../apps/learning-agent/src/learning/diagnostic-plan.js";
import { LearningRecordError, LearningRecordStore } from "../apps/learning-agent/src/learning/record-store.js";
import { deriveConceptId } from "../apps/learning-agent/src/learning/question-request.js";
import { resolveRepairTarget } from "../apps/learning-agent/src/learning/repair-target.js";
import { buildScoringPrompt } from "../apps/learning-agent/src/learning/scoring.js";
import { loadEvents, loadProfile, mutateProfile, recordEventAndUpdateProfile } from "../apps/learning-agent/src/memory/learner/profile-store.js";
import {
	createLearningEvent,
	type LearningModelIdentity,
	type LearningQuestion,
	type MisconceptionRepairTarget,
} from "../apps/learning-agent/src/memory/learner/types.js";
import { safeJoinReal } from "../apps/learning-agent/src/server/file-helpers.js";
import { handleSessionsRoutes, type SessionsRouteContext } from "../apps/learning-agent/src/server/routes/sessions.js";
import { SessionMetaStore } from "../apps/learning-agent/src/shared/session-meta-store.js";
import type { ModelCompletion, ModelCompletionOutcome } from "../apps/learning-agent/src/shared/model-completion.js";

// ---------------------------------------------------------------------------
// Output layout
// ---------------------------------------------------------------------------

const REPO_ROOT = resolve(process.cwd());
const OUT = join(REPO_ROOT, "docs", "e5", "E5.2-B2-B1", "assets");
const DIRS = {
	contract: join(OUT, "contract-tests"),
	decision: join(OUT, "decision-tables"),
	providerInput: join(OUT, "provider-input"),
	providerOutput: join(OUT, "provider-output"),
	questions: join(OUT, "question-snapshots"),
	assessments: join(OUT, "assessment-snapshots"),
	attempts: join(OUT, "attempt-snapshots"),
	evidence: join(OUT, "evidence-events"),
	profiles: join(OUT, "profile-snapshots"),
	http: join(OUT, "http-tests"),
	concurrency: join(OUT, "concurrency"),
};

const MODEL: LearningModelIdentity = {
	provider_id: "fixture",
	model_id: "scripted-diagnostic",
	model_version: null,
	version_source: "unavailable",
};

const startedAt = new Date();
const journal: Array<Record<string, unknown>> = [];
let providerCalls = 0;

function log(label: string, value: unknown): void {
	process.stdout.write(`\n[${label}] ${JSON.stringify(value)}\n`);
}

function note(entry: Record<string, unknown>): void {
	journal.push({ at: new Date().toISOString(), ...entry });
}

async function writeJson(path: string, value: unknown): Promise<void> {
	await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf-8");
}

async function ensureDirs(): Promise<void> {
	for (const dir of Object.values(DIRS)) await mkdir(dir, { recursive: true });
}

// ---------------------------------------------------------------------------
// Contract-level fixtures (A / B / C)
// ---------------------------------------------------------------------------

const PLAN_BASE = {
	diagnostic_version: "d1",
	misconception_id: "misc_v2_script",
	target_description_snapshot: "认为浅拷贝会递归复制所有嵌套对象",
	question_id: "q_script",
	question_version: "1",
	question_kind: "application",
	correct_understanding_indicators: [
		{ indicator_id: "c_outer", side: "correct_understanding", description: "外层是新对象" },
		{ indicator_id: "c_inner", side: "correct_understanding", description: "内层被共享" },
		{ indicator_id: "c_predict", side: "correct_understanding", description: "能预测修改效果" },
	],
	misconception_indicators: [
		{ indicator_id: "m_recursive", side: "misconception", description: "认为内层也被复制" },
		{ indicator_id: "m_aux", side: "misconception", description: "据此推导修改互不影响" },
	],
	evidence_groups: [
		{ group_id: "g_outer", purpose: "required_correct_understanding", indicator_ids: ["c_outer"], matching: "any" },
		{ group_id: "g_inner", purpose: "required_correct_understanding", indicator_ids: ["c_inner"], matching: "any" },
		{ group_id: "g_predict", purpose: "supporting_correct_understanding", indicator_ids: ["c_predict"], matching: "any" },
		{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_recursive"], matching: "any" },
	],
};

/** An `any` required group over two indicators, so a real intra-group conflict is expressible. */
const PLAN_CONFLICT = {
	...structuredClone(PLAN_BASE),
	correct_understanding_indicators: [
		{ indicator_id: "c_outer", side: "correct_understanding", description: "外层是新对象" },
		{ indicator_id: "c_inner", side: "correct_understanding", description: "内层被共享" },
		{ indicator_id: "c_predict", side: "correct_understanding", description: "能预测修改效果" },
	],
	evidence_groups: [
		{ group_id: "g_outer_inner", purpose: "required_correct_understanding", indicator_ids: ["c_outer", "c_inner"], matching: "any" },
		{ group_id: "g_predict", purpose: "supporting_correct_understanding", indicator_ids: ["c_predict"], matching: "any" },
		{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_recursive"], matching: "any" },
	],
};

// Every quote the C cases use must be a literal substring of this answer: §6.5
// downgrades a quote the answer does not contain, which would empty the evidence.
const ANSWER_TEXT = "外层是新的列表对象；内层是同一个列表；修改 b[0] 会影响 a；我认为内层也被复制；所以修改互不影响。";

const planError = (value: unknown): string[] => {
	const result = validateDiagnosticPlan(value);
	return result.ok ? [] : result.errors;
};

/** A01–A15: the structural surface of a frozen plan. */
async function experimentA(): Promise<void> {
	const clone = () => structuredClone(PLAN_BASE) as Record<string, unknown>;
	const cases: Array<{ id: string; mutate: (plan: Record<string, unknown>) => unknown; expect: "accept" | "reject"; reason: string }> = [
		{ id: "A01", mutate: (plan) => plan, expect: "accept", reason: "基线计划完整合法" },
		{ id: "A02", mutate: () => [PLAN_BASE], expect: "reject", reason: "数组不是计划对象" },
		{ id: "A03", mutate: (plan) => ({ ...plan, diagnostic_version: "d2" }), expect: "reject", reason: "不支持的诊断版本" },
		{ id: "A04", mutate: (plan) => ({ ...plan, extra_field: 1 }), expect: "reject", reason: "计划层未知字段" },
		{ id: "A05", mutate: (plan) => ({ ...plan, correct_understanding_indicators: [{ ...PLAN_BASE.correct_understanding_indicators[0], note: "x" }] }), expect: "reject", reason: "指标层未知字段" },
		{ id: "A06", mutate: (plan) => ({ ...plan, misconception_indicators: [PLAN_BASE.misconception_indicators[0], PLAN_BASE.misconception_indicators[0]] }), expect: "reject", reason: "指标 ID 重复" },
		{ id: "A07", mutate: (plan) => ({ ...plan, correct_understanding_indicators: [{ ...PLAN_BASE.correct_understanding_indicators[0], side: "misconception" }] }), expect: "reject", reason: "指标侧别与数组不一致" },
		{ id: "A08", mutate: (plan) => ({ ...plan, evidence_groups: [{ ...PLAN_BASE.evidence_groups[0], indicator_ids: ["c_missing"] }] }), expect: "reject", reason: "组引用不存在的指标" },
		{ id: "A09", mutate: (plan) => ({ ...plan, evidence_groups: [{ ...PLAN_BASE.evidence_groups[0], indicator_ids: ["c_outer", "m_recursive"] }] }), expect: "reject", reason: "同一组混合两侧指标" },
		{ id: "A10", mutate: (plan) => ({ ...plan, evidence_groups: [...PLAN_BASE.evidence_groups, { group_id: "g_dup", purpose: "supporting_correct_understanding", indicator_ids: ["c_outer"], matching: "any" }] }), expect: "reject", reason: "指标属于两个组" },
		{ id: "A11", mutate: (plan) => ({ ...plan, evidence_groups: PLAN_BASE.evidence_groups.filter((group) => group.purpose !== "required_correct_understanding") }), expect: "reject", reason: "缺少必要正确理解组" },
		{ id: "A12", mutate: (plan) => ({ ...plan, evidence_groups: PLAN_BASE.evidence_groups.filter((group) => group.purpose !== "misconception_signature") }), expect: "reject", reason: "缺少误区关键证据组" },
		{ id: "A13", mutate: (plan) => ({ ...plan, evidence_groups: PLAN_BASE.evidence_groups.filter((group) => group.group_id !== "g_predict") }), expect: "reject", reason: "正确理解指标不属于任何组" },
		{ id: "A14", mutate: (plan) => ({
			...plan,
			correct_understanding_indicators: Array.from({ length: 13 }, (_, index) => ({ indicator_id: `c_${index}`, side: "correct_understanding", description: `指标 ${index}` })),
			evidence_groups: [
				{ group_id: "g_all", purpose: "required_correct_understanding", indicator_ids: Array.from({ length: 13 }, (_, index) => `c_${index}`), matching: "any" },
				{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_recursive"], matching: "any" },
			],
		}), expect: "reject", reason: "指标数量超过上限" },
		{ id: "A15", mutate: (plan) => ({ ...plan, correct_understanding_indicators: [{ indicator_id: "c_outer", side: "correct_understanding", description: "x".repeat(401) }] }), expect: "reject", reason: "指标描述超过长度上限" },
	];

	const rows = cases.map((item) => {
		const errors = planError(item.mutate(clone()));
		const accepted = errors.length === 0;
		return {
			id: item.id,
			expect: item.expect,
			accepted,
			pass: (item.expect === "accept") === accepted,
			reason: item.reason,
			errors,
		};
	});

	const assembled = assembleDiagnosticPlan({
		misconceptionId: "misc_v2_server_owned",
		targetDescription: "服务端写入的目标描述",
		questionId: "q_server",
		questionVersion: "7",
		questionKind: "application",
		proposal: {
			correct_understanding_indicators: PLAN_BASE.correct_understanding_indicators,
			misconception_indicators: PLAN_BASE.misconception_indicators,
			evidence_groups: PLAN_BASE.evidence_groups,
		},
	}) as Record<string, unknown>;
	const assembledValidation = validateDiagnosticPlan(assembled);
	const identity = {
		misconception_id: assembled.misconception_id,
		question_id: assembled.question_id,
		question_version: assembled.question_version,
		question_kind: assembled.question_kind,
		target_description_snapshot: assembled.target_description_snapshot,
		proposal_supplied_identity_ignored: true,
		valid: assembledValidation.ok,
	};

	await writeJson(join(DIRS.contract, "A-plan-validation.json"), { cases: rows, identity });
	log("A", { passed: rows.filter((row) => row.pass).length, total: rows.length });
	note({ kind: "experiment", id: "A", passed: rows.filter((row) => row.pass).length, total: rows.length });
}

const judgment = (indicator_id: string, j: "supported" | "contradicted" | "not_observed", form?: string, quote?: string) => ({
	indicator_id,
	judgment: j,
	...(form ? { form } : {}),
	...(quote ? { quote } : {}),
});

const ALL_INDICATORS = ["c_outer", "c_inner", "c_predict", "m_recursive", "m_aux"];
const allNotObserved = () => ALL_INDICATORS.map((id) => judgment(id, "not_observed", "not_observed"));

/** B01–B10: what the server accepts as evidence. */
async function experimentB(): Promise<void> {
	const withOne = (override: Record<string, unknown>) =>
		allNotObserved().map((item) => (item.indicator_id === override.indicator_id ? override : item));

	const cases: Array<{ id: string; raw: unknown; expectOk: boolean; reason: string }> = [
		{ id: "B01", raw: withOne(judgment("c_outer", "supported", "verbatim_quote", "外层是新的列表对象")), expectOk: true, reason: "引文确实出现在作答中" },
		{ id: "B02", raw: withOne(judgment("c_outer", "supported", "verbatim_quote", "作答里没有这句话")), expectOk: true, reason: "引文不在作答中 → 降级 not_observed" },
		{ id: "B03", raw: withOne(judgment("c_outer", "supported", "verbatim_quote", "外".repeat(201))), expectOk: true, reason: "引文超长 → 降级 not_observed" },
		{ id: "B04", raw: withOne(judgment("c_outer", "supported", "semantic_paraphrase")), expectOk: true, reason: "语义概括 → weak" },
		{ id: "B05", raw: withOne(judgment("c_outer", "supported", "model_inference")), expectOk: true, reason: "模型推断 → weak" },
		{ id: "B06", raw: withOne({ ...judgment("c_outer", "supported", "verbatim_quote", "外层是新的列表对象"), provenance: "qualified" }), expectOk: false, reason: "模型不得声明 provenance" },
		{ id: "B07", raw: withOne({ ...judgment("c_outer", "supported", "verbatim_quote", "外层是新的列表对象"), verdict: "correct_understanding" }), expectOk: false, reason: "模型不得声明 verdict" },
		{ id: "B08", raw: [...allNotObserved(), judgment("c_ghost", "supported", "verbatim_quote", "外层是新的列表对象")], expectOk: false, reason: "未知指标" },
		{ id: "B09", raw: allNotObserved().filter((item) => item.indicator_id !== "m_aux"), expectOk: false, reason: "缺少指标判定" },
		{ id: "B10", raw: withOne({ ...judgment("c_outer", "not_observed", "verbatim_quote", "外层是新的列表对象") }), expectOk: false, reason: "not_observed 携带引文" },
	];

	const plan = validateDiagnosticPlan(PLAN_BASE);
	if (!plan.ok) throw new Error("base plan invalid");
	const rows = cases.map((item) => {
		const evaluation = evaluateDiagnosis({ plan: plan.plan, answer: ANSWER_TEXT, raw: item.raw });
		const ok = evaluation.ok;
		const qualified = qualifyDiagnosticJudgments(plan.plan, ANSWER_TEXT, item.raw);
		return {
			id: item.id,
			reason: item.reason,
			expected_ok: item.expectOk,
			ok,
			pass: ok === item.expectOk,
			rejection: ok ? null : evaluation.code,
			detail: ok ? null : evaluation.detail,
			qualification_notes: qualified.notes,
			qualified: qualified.qualified.map((row) => ({
				indicator_id: row.indicator_id,
				judgment: row.judgment,
				provenance: row.provenance,
				qualification: row.qualification,
			})),
		};
	});

	await writeJson(join(DIRS.contract, "B-evidence-qualification.json"), { answer: ANSWER_TEXT, cases: rows });
	log("B", { passed: rows.filter((row) => row.pass).length, total: rows.length });
	note({ kind: "experiment", id: "B", passed: rows.filter((row) => row.pass).length, total: rows.length });
}

/** C01–C12: the verdict ladder, including the material-conflict guard. */
async function experimentC(): Promise<void> {
	const planBase = validateDiagnosticPlan(PLAN_BASE);
	const planConflict = validateDiagnosticPlan(PLAN_CONFLICT);
	if (!planBase.ok || !planConflict.ok) throw new Error("C fixtures invalid");

	const judge = (id: string, j: "supported" | "contradicted" | "not_observed", form: string, quote?: string) => judgment(id, j, form, quote);
	const q = {
		outer: "外层是新的列表对象",
		inner: "内层是同一个列表",
		predict: "会影响 a",
		recursive: "内层也被复制",
		aux: "修改互不影响",
	};

	const cases: Array<{ id: string; plan: typeof PLAN_BASE; judgments: ReturnType<typeof judgment>[]; expect: string; reason: string }> = [
		{ id: "C01", plan: PLAN_BASE, judgments: [judge("m_recursive", "supported", "verbatim_quote", q.recursive), ...allNotObserved().filter((x) => x.indicator_id !== "m_recursive")], expect: "misconception_present", reason: "仅 signature 成立" },
		{ id: "C02", plan: PLAN_BASE, judgments: [judge("c_outer", "supported", "verbatim_quote", q.outer), judge("c_inner", "supported", "verbatim_quote", q.inner), judge("c_predict", "not_observed", "not_observed"), judge("m_recursive", "not_observed", "not_observed"), judge("m_aux", "not_observed", "not_observed")], expect: "correct_understanding", reason: "全部必要组满足且无矛盾" },
		{ id: "C03", plan: PLAN_BASE, judgments: [judge("c_outer", "supported", "verbatim_quote", q.outer), judge("c_inner", "not_observed", "not_observed"), judge("c_predict", "not_observed", "not_observed"), judge("m_recursive", "not_observed", "not_observed"), judge("m_aux", "not_observed", "not_observed")], expect: "partial_understanding", reason: "必要组不完整但有正确侧合格证据" },
		{ id: "C04", plan: PLAN_BASE, judgments: allNotObserved(), expect: "insufficient_evidence", reason: "没有任何证据" },
		{ id: "C05", plan: PLAN_BASE, judgments: [judge("c_outer", "supported", "verbatim_quote", q.outer), judge("c_inner", "supported", "verbatim_quote", q.inner), judge("c_predict", "not_observed", "not_observed"), judge("m_recursive", "supported", "verbatim_quote", q.recursive), judge("m_aux", "not_observed", "not_observed")], expect: "misconception_present", reason: "signature 优先于全部正确证据" },
		{ id: "C06", plan: PLAN_BASE, judgments: [judge("c_outer", "not_observed", "not_observed"), judge("c_inner", "not_observed", "not_observed"), judge("c_predict", "supported", "verbatim_quote", q.predict), judge("m_recursive", "not_observed", "not_observed"), judge("m_aux", "not_observed", "not_observed")], expect: "partial_understanding", reason: "仅辅助正确证据" },
		{ id: "C07", plan: PLAN_CONFLICT, judgments: [judge("c_outer", "supported", "verbatim_quote", q.outer), judge("c_inner", "contradicted", "verbatim_quote", q.inner), judge("c_predict", "not_observed", "not_observed"), judge("m_recursive", "not_observed", "not_observed"), judge("m_aux", "not_observed", "not_observed")], expect: "partial_understanding", reason: "同一 any 必要组内同时支持与否定 → 实质矛盾，不判正确理解" },
		{ id: "C08", plan: PLAN_CONFLICT, judgments: [judge("c_outer", "supported", "verbatim_quote", q.outer), judge("c_inner", "contradicted", "verbatim_quote", q.inner), judge("c_predict", "not_observed", "not_observed"), judge("m_recursive", "supported", "verbatim_quote", q.recursive), judge("m_aux", "not_observed", "not_observed")], expect: "misconception_present", reason: "实质矛盾时 signature 仍优先" },
		{ id: "C09", plan: PLAN_CONFLICT, judgments: [judge("c_outer", "supported", "verbatim_quote", q.outer), judge("c_inner", "contradicted", "semantic_paraphrase"), judge("c_predict", "not_observed", "not_observed"), judge("m_recursive", "not_observed", "not_observed"), judge("m_aux", "not_observed", "not_observed")], expect: "correct_understanding", reason: "弱证据的否定不构成实质矛盾" },
		{ id: "C10", plan: PLAN_BASE, judgments: [judge("c_outer", "not_observed", "not_observed"), judge("c_inner", "not_observed", "not_observed"), judge("c_predict", "not_observed", "not_observed"), judge("m_recursive", "not_observed", "not_observed"), judge("m_aux", "supported", "verbatim_quote", q.aux)], expect: "insufficient_evidence", reason: "误区侧支持不产生正面进展" },
		{ id: "C11", plan: PLAN_BASE, judgments: [judge("c_outer", "contradicted", "verbatim_quote", q.outer), judge("c_inner", "not_observed", "not_observed"), judge("c_predict", "not_observed", "not_observed"), judge("m_recursive", "not_observed", "not_observed"), judge("m_aux", "not_observed", "not_observed")], expect: "insufficient_evidence", reason: "正确侧 contradicted 不计入正面证据" },
		{ id: "C12", plan: PLAN_CONFLICT, judgments: [judge("c_outer", "supported", "verbatim_quote", q.outer), judge("c_inner", "not_observed", "not_observed"), judge("c_predict", "not_observed", "not_observed"), judge("m_recursive", "not_observed", "not_observed"), judge("m_aux", "not_observed", "not_observed")], expect: "correct_understanding", reason: "any 组由一条合格证据满足，且无矛盾成员" },
	];

	const rows = cases.map((item) => {
		const plan = validateDiagnosticPlan(item.plan);
		if (!plan.ok) throw new Error(`C plan invalid: ${item.id}`);
		const evaluation = evaluateDiagnosis({ plan: plan.plan, answer: ANSWER_TEXT, raw: item.judgments });
		const verdict = evaluation.ok ? evaluation.outcome.verdict : `REJECTED:${evaluation.code}`;
		return {
			id: item.id,
			reason: item.reason,
			expected: item.expect,
			verdict,
			pass: verdict === item.expect,
			basis: evaluation.ok ? evaluation.outcome.basis : null,
			path: evaluation.ok ? evaluation.outcome.path : evaluation.path,
		};
	});

	// Exhaustive boolean space: the four inputs verdictFromBasis reads.
	const booleanRows: Array<Record<string, unknown>> = [];
	for (const signature of [false, true]) {
		for (const allRequired of [false, true]) {
			for (const conflict of [false, true]) {
				for (const positive of [false, true]) {
					const verdict = verdictFromBasis({
						signature_satisfied: signature,
						all_required_satisfied: allRequired,
						positive_progress: positive,
						satisfied_groups: [],
						unsatisfied_required_groups: [],
						positive_sources: [],
						conflict_groups: conflict ? ["g_conflict"] : [],
						material_conflict: conflict,
					}).verdict;
					booleanRows.push({ signature, all_required: allRequired, material_conflict: conflict, positive, verdict });
				}
			}
		}
	}
	const verdictCounts = booleanRows.reduce<Record<string, number>>((acc, row) => {
		const key = String(row.verdict);
		acc[key] = (acc[key] ?? 0) + 1;
		return acc;
	}, {});

	await writeJson(join(DIRS.contract, "C-verdict-cases.json"), rows);
	await writeJson(join(DIRS.decision, "boolean-space.json"), { rows: booleanRows, counts: verdictCounts });
	log("C", { passed: rows.filter((row) => row.pass).length, total: rows.length, boolean: verdictCounts });
	note({ kind: "experiment", id: "C", passed: rows.filter((row) => row.pass).length, total: rows.length, boolean: verdictCounts });
}

// ---------------------------------------------------------------------------
// Service-level harness
// ---------------------------------------------------------------------------

type ResponseFixture = {
	status?: number;
	body?: string;
	destroyed: boolean;
	writableEnded: boolean;
	writeHead: (status: number, headers?: Record<string, string>) => unknown;
	setHeader: () => void;
	end: (payload?: string) => unknown;
};

function makeResponse(): ResponseFixture {
	const res: ResponseFixture = {
		status: undefined,
		body: undefined,
		destroyed: false,
		writableEnded: false,
		writeHead(status: number) { res.status = status; return res; },
		setHeader() { /* no-op */ },
		end(payload?: string) { res.body = payload; res.writableEnded = true; return res; },
	};
	return res;
}

function bodyOf(res: ResponseFixture): Record<string, unknown> {
	return typeof res.body === "string" && res.body ? JSON.parse(res.body) as Record<string, unknown> : {};
}

function requestFixture(body?: unknown) {
	const req = new PassThrough() as PassThrough & IncomingMessage;
	req.headers = {};
	if (body !== undefined) req.end(JSON.stringify(body));
	else req.end();
	return req;
}

async function routeCall(
	ctx: SessionsRouteContext,
	method: string,
	url: string,
	body?: unknown,
): Promise<{ status?: number; body: Record<string, unknown> }> {
	const res = makeResponse();
	const req = requestFixture(body);
	await handleSessionsRoutes(req, res as unknown as ServerResponse, method, url, ctx);
	return { status: res.status, body: bodyOf(res) };
}

// --- scripted content -------------------------------------------------------

interface IndicatorSpec { indicator_id: string; description: string }
interface GroupSpec { group_id: string; purpose: string; indicator_ids: string[]; matching: "any" | "all" }

interface DomainSpec {
	key: string;
	conceptLabel: string;
	domain: string;
	misconception: string;
	question: {
		prompt: string;
		kind: "free_recall" | "application" | "transfer";
		reference_answer: string;
		rubric: Array<{ criterion_id: string; description: string; weight: number }>;
		hints: string[];
	};
	correct: IndicatorSpec[];
	misconceptionIndicators: IndicatorSpec[];
	groups: GroupSpec[];
}

const DOMAINS: Record<string, DomainSpec> = {
	python: {
		key: "python",
		conceptLabel: "Python 浅拷贝",
		domain: "python",
		misconception: "认为 Python 浅拷贝会递归复制所有嵌套对象",
		question: {
			prompt: [
				"阅读下面的代码：",
				"",
				"a = [[1, 2], [3, 4]]",
				"b = a.copy()",
				"b[0].append(5)",
				"print(a)",
				"",
				"请写出输出，并解释为什么。",
			].join("\n"),
			kind: "application",
			reference_answer: "输出 [[1, 2, 5], [3, 4]]。a.copy() 只创建新的最外层列表，b[0] 与 a[0] 指向同一个内层列表对象。",
			rubric: [
				{ criterion_id: "c1", description: "指出 b 与 a 的最外层列表是两个独立对象", weight: 1 },
				{ criterion_id: "c2", description: "指出 b[0] 与 a[0] 指向同一个内层列表对象", weight: 2 },
				{ criterion_id: "c3", description: "输出为 [[1, 2, 5], [3, 4]]", weight: 1 },
			],
			hints: ["想想 a.copy() 复制到了哪一层"],
		},
		correct: [
			{ indicator_id: "c_outer", description: "说明外层是新列表对象" },
			{ indicator_id: "c_inner", description: "说明内层列表被共享" },
			{ indicator_id: "c_predict", description: "能预测修改 b[0] 会影响 a" },
		],
		misconceptionIndicators: [
			{ indicator_id: "m_recursive", description: "认为浅拷贝递归复制了内层" },
			{ indicator_id: "m_aux", description: "据此认为修改互不影响" },
		],
		groups: [
			{ group_id: "g_outer", purpose: "required_correct_understanding", indicator_ids: ["c_outer"], matching: "any" },
			{ group_id: "g_inner", purpose: "required_correct_understanding", indicator_ids: ["c_inner"], matching: "any" },
			{ group_id: "g_predict", purpose: "supporting_correct_understanding", indicator_ids: ["c_predict"], matching: "any" },
			{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_recursive"], matching: "any" },
		],
	},
	probability: {
		key: "probability",
		conceptLabel: "条件概率方向",
		domain: "math",
		misconception: "认为 P(A|B) 与 P(B|A) 总是相等",
		question: {
			prompt: "已知某地区下雨（B）的概率是 0.3，地面湿（A）的概率是 0.5，下雨时地面湿的概率是 0.9。请计算地面湿时下雨的概率，并说明你用的是哪一个条件概率。",
			kind: "application",
			reference_answer: "P(B|A) = P(A|B)P(B)/P(A) = 0.9 × 0.3 / 0.5 = 0.54。这里用 P(A|B)（下雨时地面湿）而不是 P(B|A)。",
			rubric: [
				{ criterion_id: "c1", description: "正确识别已知的是 P(A|B)", weight: 2 },
				{ criterion_id: "c2", description: "使用贝叶斯公式或等价推导", weight: 1 },
				{ criterion_id: "c3", description: "结果 0.54", weight: 1 },
			],
			hints: ["题目给的是「下雨时地面湿」，这是哪一个条件概率？"],
		},
		correct: [
			{ indicator_id: "c_direction", description: "区分 P(A|B) 与 P(B|A)" },
			{ indicator_id: "c_formula", description: "使用贝叶斯公式" },
			{ indicator_id: "c_value", description: "结果为 0.54" },
		],
		misconceptionIndicators: [
			{ indicator_id: "m_equal", description: "认为两个方向的条件概率相等" },
		],
		groups: [
			{ group_id: "g_direction", purpose: "required_correct_understanding", indicator_ids: ["c_direction"], matching: "any" },
			{ group_id: "g_formula", purpose: "required_correct_understanding", indicator_ids: ["c_formula"], matching: "any" },
			{ group_id: "g_value", purpose: "supporting_correct_understanding", indicator_ids: ["c_value"], matching: "any" },
			{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_equal"], matching: "any" },
		],
	},
	english: {
		key: "english",
		conceptLabel: "英语一般过去时与现在完成时",
		domain: "english",
		misconception: "认为一般过去时和现在完成时表示过去事件时可以无条件互换",
		question: {
			prompt: "选择最合适的时态并说明理由：\"I ___ (live) in Beijing for ten years, and I still do.\"",
			kind: "application",
			reference_answer: "have lived。现在完成时表示从过去持续到现在并仍在继续的状态，与 \"and I still do\" 一致。",
			rubric: [
				{ criterion_id: "c1", description: "选择 have lived", weight: 1 },
				{ criterion_id: "c2", description: "说明现在完成时表示持续到现在", weight: 2 },
				{ criterion_id: "c3", description: "指出一般过去时不能表达持续到现在", weight: 1 },
			],
			hints: ["句尾的 and I still do 说明了什么？"],
		},
		correct: [
			{ indicator_id: "c_form", description: "选择现在完成时" },
			{ indicator_id: "c_duration", description: "说明持续到现在" },
			{ indicator_id: "c_contrast", description: "指出一般过去时不能表持续" },
		],
		misconceptionIndicators: [
			{ indicator_id: "m_interchange", description: "认为两种时态可无条件互换" },
		],
		groups: [
			{ group_id: "g_form", purpose: "required_correct_understanding", indicator_ids: ["c_form"], matching: "any" },
			{ group_id: "g_duration", purpose: "required_correct_understanding", indicator_ids: ["c_duration"], matching: "any" },
			{ group_id: "g_contrast", purpose: "supporting_correct_understanding", indicator_ids: ["c_contrast"], matching: "any" },
			{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_interchange"], matching: "any" },
		],
	},
};

/** M2 shares the Python concept but is a different misconception identity. */
const PY_M2: DomainSpec = {
	key: "python_m2",
	conceptLabel: DOMAINS.python.conceptLabel,
	domain: "python",
	misconception: "认为浅拷贝之后修改嵌套列表不会影响原列表",
	question: DOMAINS.python.question,
	correct: [
		{ indicator_id: "c_outer", description: "说明外层是新列表对象" },
		{ indicator_id: "c_inner", description: "说明内层列表被共享" },
		{ indicator_id: "c_predict", description: "能预测修改 b[0] 会影响 a" },
	],
	misconceptionIndicators: [
		{ indicator_id: "m_no_effect", description: "认为修改嵌套列表不影响原列表" },
	],
	groups: [
		{ group_id: "g_outer", purpose: "required_correct_understanding", indicator_ids: ["c_outer"], matching: "any" },
		{ group_id: "g_inner", purpose: "required_correct_understanding", indicator_ids: ["c_inner"], matching: "any" },
		{ group_id: "g_predict", purpose: "supporting_correct_understanding", indicator_ids: ["c_predict"], matching: "any" },
		{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_no_effect"], matching: "any" },
	],
};

const proposalFor = (spec: DomainSpec) => ({
	correct_understanding_indicators: spec.correct.map((item) => ({ ...item, side: "correct_understanding" })),
	misconception_indicators: spec.misconceptionIndicators.map((item) => ({ ...item, side: "misconception" })),
	evidence_groups: spec.groups,
});

interface ScriptedCase {
	tag: string;
	answer: string;
	criteria: Array<{ criterion_id: string; judgment: "met" | "partially_met" | "not_met" | "unknown"; explanation: string }>;
	observations: Array<Record<string, unknown>>;
	feedback: string;
	/** When set, the fixture returns this raw text for scoring instead. */
	raw?: string;
}

const obs = (indicator_id: string, j: "supported" | "contradicted" | "not_observed", quote?: string) =>
	(j === "not_observed"
		? { indicator_id, judgment: j, form: "not_observed" }
		: { indicator_id, judgment: j, form: "verbatim_quote", quote });

/** All indicators of a spec not otherwise named, as `not_observed`. */
function observationsFor(spec: DomainSpec, named: Array<Record<string, unknown>>): Array<Record<string, unknown>> {
	const all = [...spec.correct, ...spec.misconceptionIndicators].map((item) => item.indicator_id);
	const covered = new Set(named.map((item) => String(item.indicator_id)));
	return [...named, ...all.filter((id) => !covered.has(id)).map((id) => obs(id, "not_observed"))];
}

function pythonCases(): ScriptedCase[] {
	const spec = DOMAINS.python;
	const good = "输出是 [[1, 2, 5], [3, 4]]。a.copy() 只复制最外层，外层是新的列表对象；内层是同一个列表，所以修改 b[0] 会影响 a。";
	return [
		{
			tag: "P_CORRECT",
			answer: good,
			criteria: [
				{ criterion_id: "c1", judgment: "met", explanation: "指出外层独立。" },
				{ criterion_id: "c2", judgment: "met", explanation: "指出内层共享。" },
				{ criterion_id: "c3", judgment: "met", explanation: "输出正确。" },
			],
			observations: observationsFor(spec, [
				obs("c_outer", "supported", "外层是新的列表对象"),
				obs("c_inner", "supported", "内层是同一个列表"),
				obs("c_predict", "supported", "修改 b[0] 会影响 a"),
			]),
			feedback: "理解正确：区分了外层复制与内层共享。",
		},
		{
			tag: "P_MISCONCEPTION",
			answer: "输出是 [[1, 2], [3, 4]]。浅拷贝会递归复制所有嵌套对象，内层也被复制，所以修改互不影响。",
			criteria: [
				{ criterion_id: "c1", judgment: "met", explanation: "提到了外层。" },
				{ criterion_id: "c2", judgment: "not_met", explanation: "声称内层也被复制。" },
				{ criterion_id: "c3", judgment: "not_met", explanation: "输出错误。" },
			],
			observations: observationsFor(spec, [
				obs("c_outer", "supported", "浅拷贝会递归复制所有嵌套对象"),
				obs("m_recursive", "supported", "内层也被复制"),
				obs("m_aux", "supported", "修改互不影响"),
			]),
			feedback: "需要重新理解浅拷贝的复制深度。",
		},
		{
			tag: "P_PARTIAL",
			answer: "输出是 [[1, 2, 5], [3, 4]]。外层是新的列表对象，但内层我不确定。",
			criteria: [
				{ criterion_id: "c1", judgment: "met", explanation: "指出外层独立。" },
				{ criterion_id: "c2", judgment: "not_met", explanation: "没有说明内层。" },
				{ criterion_id: "c3", judgment: "met", explanation: "输出正确。" },
			],
			observations: observationsFor(spec, [obs("c_outer", "supported", "外层是新的列表对象")]),
			feedback: "方向正确，但内层关系没有说明。",
		},
		{
			tag: "P_INSUFFICIENT",
			answer: "我运行了一下，输出是 [[1, 2, 5], [3, 4]]。",
			criteria: [
				{ criterion_id: "c1", judgment: "not_met", explanation: "未解释。" },
				{ criterion_id: "c2", judgment: "not_met", explanation: "未解释。" },
				{ criterion_id: "c3", judgment: "met", explanation: "输出正确。" },
			],
			observations: observationsFor(spec, []),
			feedback: "输出正确，但缺少机制解释。",
		},
	];
}

function probabilityCases(): ScriptedCase[] {
	const spec = DOMAINS.probability;
	return [
		{
			tag: "Q_CORRECT",
			answer: "P(B|A) = 0.9 × 0.3 / 0.5 = 0.54。题目给的是 P(A|B)，即下雨时地面湿，方向和所求不同。",
			criteria: [
				{ criterion_id: "c1", judgment: "met", explanation: "正确识别 P(A|B)。" },
				{ criterion_id: "c2", judgment: "met", explanation: "使用贝叶斯公式。" },
				{ criterion_id: "c3", judgment: "met", explanation: "结果 0.54。" },
			],
			observations: observationsFor(spec, [
				obs("c_direction", "supported", "方向和所求不同"),
				obs("c_formula", "supported", "0.9 × 0.3 / 0.5"),
				obs("c_value", "supported", "= 0.54"),
			]),
			feedback: "正确。",
		},
		{
			tag: "Q_MISCONCEPTION",
			answer: "两个条件概率相等，所以 P(B|A) 就是 P(A|B) = 0.9。",
			criteria: [
				{ criterion_id: "c1", judgment: "not_met", explanation: "把两个方向当成相等。" },
				{ criterion_id: "c2", judgment: "not_met", explanation: "没有使用公式。" },
				{ criterion_id: "c3", judgment: "not_met", explanation: "结果错误。" },
			],
			observations: observationsFor(spec, [obs("m_equal", "supported", "两个条件概率相等")]),
			feedback: "需要区分 P(A|B) 与 P(B|A)。",
		},
		{
			tag: "Q_PARTIAL",
			answer: "应该用贝叶斯公式 P(B|A) = P(A|B)P(B)/P(A)，但具体数值我不确定。",
			criteria: [
				{ criterion_id: "c1", judgment: "partially_met", explanation: "公式方向正确但未点明条件。" },
				{ criterion_id: "c2", judgment: "met", explanation: "使用贝叶斯公式。" },
				{ criterion_id: "c3", judgment: "not_met", explanation: "没有算出结果。" },
			],
			observations: observationsFor(spec, [obs("c_formula", "supported", "应该用贝叶斯公式")]),
			feedback: "公式方向正确，可再确认条件概率的方向。",
		},
		{
			tag: "Q_INSUFFICIENT",
			answer: "我需要再想想这道题。",
			criteria: [
				{ criterion_id: "c1", judgment: "not_met", explanation: "未作答。" },
				{ criterion_id: "c2", judgment: "not_met", explanation: "未作答。" },
				{ criterion_id: "c3", judgment: "not_met", explanation: "未作答。" },
			],
			observations: observationsFor(spec, []),
			feedback: "还没有形成可评估的作答。",
		},
	];
}

function englishCases(): ScriptedCase[] {
	const spec = DOMAINS.english;
	return [
		{
			tag: "E_CORRECT",
			answer: "have lived。现在完成时表示从过去持续到现在，and I still do 说明还在继续；一般过去时不能表达持续到现在。",
			criteria: [
				{ criterion_id: "c1", judgment: "met", explanation: "选择正确。" },
				{ criterion_id: "c2", judgment: "met", explanation: "说明持续到现在。" },
				{ criterion_id: "c3", judgment: "met", explanation: "指出一般过去时的限制。" },
			],
			observations: observationsFor(spec, [
				obs("c_form", "supported", "have lived"),
				obs("c_duration", "supported", "从过去持续到现在"),
				obs("c_contrast", "supported", "一般过去时不能表达持续到现在"),
			]),
			feedback: "正确。",
		},
		{
			tag: "E_MISCONCEPTION",
			answer: "lived。两种时态可以无条件互换，这里都一样。",
			criteria: [
				{ criterion_id: "c1", judgment: "not_met", explanation: "时态选择错误。" },
				{ criterion_id: "c2", judgment: "not_met", explanation: "没有说明持续。" },
				{ criterion_id: "c3", judgment: "not_met", explanation: "声称两者可互换。" },
			],
			observations: observationsFor(spec, [obs("m_interchange", "supported", "两种时态可以无条件互换")]),
			feedback: "需要区分两种时态的时间含义。",
		},
		{
			tag: "E_PARTIAL",
			answer: "have lived。我觉得应该用现在完成时，因为句子在说过去到现在。",
			criteria: [
				{ criterion_id: "c1", judgment: "met", explanation: "选择正确。" },
				{ criterion_id: "c2", judgment: "partially_met", explanation: "提到过去到现在但未展开。" },
				{ criterion_id: "c3", judgment: "not_met", explanation: "未对比一般过去时。" },
			],
			observations: observationsFor(spec, [
				obs("c_form", "supported", "have lived"),
				obs("c_duration", "supported", "句子在说过去到现在"),
			]),
			feedback: "选择正确，可补充与一般过去时的对比。",
		},
		{
			tag: "E_INSUFFICIENT",
			answer: "我选 have lived。",
			criteria: [
				{ criterion_id: "c1", judgment: "met", explanation: "选择正确。" },
				{ criterion_id: "c2", judgment: "not_met", explanation: "没有理由。" },
				{ criterion_id: "c3", judgment: "not_met", explanation: "没有理由。" },
			],
			observations: observationsFor(spec, [obs("c_form", "supported", "have lived")]),
			feedback: "选择正确，但缺少理由。",
		},
	];
}

// --- provider ---------------------------------------------------------------

interface TraceCall {
	index: number;
	kind: "generation" | "scoring" | "teaching";
	domain: string;
	prompt: string;
	maxTokens: number;
	timeoutMs: number;
	raw_reply?: string;
}

interface ProviderOptions {
	/** Domain spec used for generation, keyed by the concept label in the prompt. */
	domains: DomainSpec[];
	cases: Map<string, ScriptedCase>;
}

/** Mutable control surface so a test can force the next scoring call to fail. */
interface ProviderControl {
	failNextScoring?: { status: "error" | "timeout" | "not_ready" };
}

function makeProvider(options: ProviderOptions): { complete: ModelCompletion; trace: TraceCall[]; control: ProviderControl } {
	const trace: TraceCall[] = [];
	const control: ProviderControl = {};
	const complete: ModelCompletion = async (request) => {
		providerCalls += 1;
		const prompt = request.prompt;
		const index = trace.length + 1;
		const isGeneration = prompt.includes("你是一位严谨的出题助手");
		const isScoring = prompt.includes("你是一位严谨的评分助手");

		if (isGeneration) {
			const spec = options.domains.find((item) => prompt.includes(item.conceptLabel)) ?? options.domains[0];
			const verification = prompt.includes("本次针对性验证");
			const raw = JSON.stringify({
				...spec.question,
				...(verification ? { diagnostic_plan_proposal: proposalFor(spec) } : {}),
			});
			trace.push({ index, kind: "generation", domain: spec.key, prompt, maxTokens: request.maxTokens, timeoutMs: request.timeoutMs, raw_reply: raw });
			return { status: "ok", text: raw, model: MODEL } as ModelCompletionOutcome;
		}
		if (isScoring) {
			const tag = /\[case:([A-Za-z0-9_]+)\]/.exec(prompt)?.[1];
			const spec = tag ? options.cases.get(tag) : undefined;
			if (control.failNextScoring) {
				const forced = control.failNextScoring;
				control.failNextScoring = undefined;
				trace.push({ index, kind: "scoring", domain: "forced", prompt, maxTokens: request.maxTokens, timeoutMs: request.timeoutMs, raw_reply: `<forced ${forced.status}>` });
				return forced.status === "not_ready"
					? { status: "not_ready", message: "forced not ready" }
					: forced.status === "timeout"
						? { status: "timeout" }
						: { status: "error", message: "forced provider error" };
			}
			if (!spec) {
				trace.push({ index, kind: "scoring", domain: "missing", prompt, maxTokens: request.maxTokens, timeoutMs: request.timeoutMs, raw_reply: "<no case>" });
				return { status: "error", message: `no scripted case for tag ${String(tag)}` };
			}
			// Only a question with a frozen plan accepts `diagnostic_observations`;
			// returning it for an ordinary question would be an invalid reply by design.
			const planned = prompt.includes("<<<DIAGNOSTIC_PLAN");
			const raw = spec.raw ?? JSON.stringify({
				result: spec.criteria.some((item) => item.judgment === "unknown") ? "unknown"
					: spec.criteria.every((item) => item.judgment === "met") ? "correct"
						: spec.criteria.every((item) => item.judgment === "not_met") ? "incorrect"
							: "partial",
				feedback: spec.feedback,
				criteria: spec.criteria,
				...(planned ? { diagnostic_observations: { judgments: spec.observations } } : {}),
			});
			trace.push({ index, kind: "scoring", domain: "scripted", prompt, maxTokens: request.maxTokens, timeoutMs: request.timeoutMs, raw_reply: raw });
			return { status: "ok", text: raw, model: MODEL } as ModelCompletionOutcome;
		}
		trace.push({ index, kind: "teaching", domain: "unknown", prompt, maxTokens: request.maxTokens, timeoutMs: request.timeoutMs, raw_reply: "<unrecognised>" });
		return { status: "error", message: "unrecognised prompt" };
	};
	return { complete, trace, control };
}

async function dumpTrace(label: string, trace: TraceCall[]): Promise<void> {
	await writeJson(join(DIRS.providerInput, `${label}-calls.json`), trace.map((call) => ({
		index: call.index,
		kind: call.kind,
		domain: call.domain,
		prompt_chars: call.prompt.length,
		maxTokens: call.maxTokens,
		timeoutMs: call.timeoutMs,
	})));
	for (const call of trace) {
		const stem = `${label}-call${String(call.index).padStart(2, "0")}-${call.kind}`;
		await writeFile(join(DIRS.providerInput, `${stem}.prompt.txt`), call.prompt, "utf-8");
		if (call.raw_reply !== undefined) {
			await writeFile(join(DIRS.providerOutput, `${stem}.reply.txt`), call.raw_reply, "utf-8");
		}
	}
}

// --- environment ------------------------------------------------------------

interface Env {
	dataDir: string;
	courseId: string;
	conceptId: string;
	learnerDir: string;
	metaStore: SessionMetaStore;
	recordStore: LearningRecordStore;
	courseStore: CourseStore;
	provider: { complete: ModelCompletion; trace: TraceCall[]; control: ProviderControl };
	ctx: SessionsRouteContext;
	label: string;
	spec: DomainSpec;
}

const activeEnvs: Env[] = [];
let envSeq = 0;
let sessionSeq = 0;

function routeContext(env: Omit<Env, "ctx">, completeModel: ModelCompletion): SessionsRouteContext {
	return {
		dataDir: env.dataDir,
		paths: { learnerDataDir: env.learnerDir } as unknown as SessionsRouteContext["paths"],
		courseStore: env.courseStore,
		learningRecordStore: env.recordStore,
		sessionMetaStore: env.metaStore,
		l2DataDir: join(env.dataDir, "l2"),
		l2Enabled: false,
		searchL2: null,
		completeModel,
		checkModelReady: async () => true,
		currentModel: () => MODEL,
		sessionFileFromId: (sessionDir: string, id: string) => {
			const fileName = basename(id);
			if (fileName !== id || !fileName.endsWith(".jsonl")) return null;
			return safeJoinReal(sessionDir, fileName);
		},
		releaseQueueFromQuestionBlockedTurn: () => undefined,
		runQueueOpWithTimeout: (async () => null) as unknown as SessionsRouteContext["runQueueOpWithTimeout"],
	} as unknown as SessionsRouteContext;
}

interface EnvInput {
	label: string;
	spec: DomainSpec;
	cases: ScriptedCase[];
	/**
	 * D needs two misconception identities **on the same concept**. Each
	 * environment keeps its own course store, so the concept id is pinned
	 * explicitly; the two runs then differ only in the misconception they verify.
	 */
	conceptId?: string;
}

async function makeEnv(input: EnvInput): Promise<Env> {
	envSeq += 1;
	const dataDir = await mkdtemp(join(tmpdir(), "inno-e52b2b1-"));
	await mkdir(join(dataDir, "sessions"), { recursive: true });
	await mkdir(join(dataDir, "learning"), { recursive: true });
	await mkdir(join(dataDir, "learner"), { recursive: true });
	await mkdir(join(dataDir, "l2"), { recursive: true });

	const metaStore = new SessionMetaStore({ dataDir });
	const recordStore = new LearningRecordStore({ dataDir, metaStore });
	const courseStore = new CourseStore({ dataDir });
	const courseId = (await courseStore.createCourse({ title: `E5.2-B2-B1 ${input.label}` })).course_id;
	const conceptId = input.conceptId ?? deriveConceptId(input.spec.conceptLabel, { courseId });
	const learnerDir = join(dataDir, "learner");

	const provider = makeProvider({
		domains: [input.spec],
		cases: new Map(input.cases.map((item) => [item.tag, item])),
	});
	const partial = {
		dataDir,
		courseId,
		conceptId,
		learnerDir,
		metaStore,
		recordStore,
		courseStore,
		provider,
		label: input.label,
		spec: input.spec,
	};
	const env: Env = { ...partial, ctx: routeContext(partial, provider.complete) };
	activeEnvs.push(env);

	await mutateProfile(learnerDir, (profile) => {
		profile.knowledge_states = [{
			concept_id: conceptId,
			concept_name: input.spec.conceptLabel,
			domain: input.spec.domain,
			course_id: courseId,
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
		{ concept_ids: [conceptId], session_id: `seed_${input.label}` },
		{ concept: conceptId },
		{ misconception_candidates: [input.spec.misconception] },
	));
	return env;
}

interface SessionHandle { sessionId: string }

async function newSession(env: Env, tag: string): Promise<SessionHandle> {
	sessionSeq += 1;
	const sessionId = `s${envSeq}_${tag}_${sessionSeq}.jsonl`;
	await writeFile(join(env.dataDir, "sessions", sessionId), "");
	await env.courseStore.bindSession({ courseId: env.courseId, sessionId });
	await env.recordStore.create(sessionId);
	return { sessionId };
}

async function seedVerificationTarget(env: Env, session: SessionHandle, description = ""): Promise<{ offerId: string; target: MisconceptionRepairTarget }> {
	const profile = await loadProfile(env.learnerDir);
	const events = await loadEvents(env.learnerDir);
	const wanted = description || env.label;
	const misconception = profile.misconceptions.find((item) => item.description === wanted)
		?? profile.misconceptions[0];
	if (!misconception) throw new Error("seeded misconception not found");
	const resolved = resolveRepairTarget({
		profile,
		events,
		concept_id: env.conceptId,
		course_id: env.courseId,
		candidate_id: misconception.misconception_id,
		source: "learner_selected",
		now: new Date(),
	});
	if (resolved.status !== "ok") throw new Error(`verification target refused: ${resolved.code}`);

	const executionId = `exec_${session.sessionId}`;
	await env.recordStore.beginTeachingTarget(session.sessionId, { executionId, target: resolved.target });
	const completed = await env.recordStore.completeTeachingTarget(session.sessionId, executionId);
	const offerId = completed?.teaching_offer?.offer_id;
	if (!offerId) throw new Error("teaching offer missing");

	const accepted = await routeCall(env.ctx, "POST", `/api/sessions/${encodeURIComponent(session.sessionId)}/learning/repair-target`, { teaching_offer_id: offerId });
	if (accepted.status !== 200) throw new Error(`repair-target refused: ${accepted.status} ${JSON.stringify(accepted.body)}`);
	return { offerId, target: resolved.target };
}

interface GeneratedQuestion { questionId: string; questionVersion: string; revision: number; raw: Record<string, unknown> }

async function generateQuestionViaRoute(env: Env, session: SessionHandle, requestId: string, offerId?: string): Promise<GeneratedQuestion> {
	const record = await env.recordStore.get(session.sessionId);
	const revision = record!.checkpoint.revision;
	const generated = await routeCall(env.ctx, "POST", `/api/sessions/${encodeURIComponent(session.sessionId)}/learning/questions/generate`, {
		concept: env.spec.conceptLabel,
		concept_id: env.conceptId,
		request_id: requestId,
		expected_revision: revision,
		allow_model_fallback: true,
		...(offerId ? { intent: "misconception_verification", repair_offer_id: offerId } : {}),
	});
	if (generated.status !== 200) throw new Error(`generation refused: ${generated.status} ${JSON.stringify(generated.body)}`);
	const question = generated.body.question as { question_id: string; question_version: string };
	const after = await env.recordStore.get(session.sessionId);
	return { questionId: question.question_id, questionVersion: question.question_version, revision: after!.checkpoint.revision, raw: generated.body };
}

interface AttemptOutcome {
	saveStatus?: number;
	evaluateStatus?: number;
	finalizeStatus?: number;
	saveBody: Record<string, unknown>;
	evaluateBody: Record<string, unknown>;
	finalizeBody: Record<string, unknown>;
	attempt?: Record<string, unknown>;
	assessment?: Record<string, unknown>;
	evidence?: Record<string, unknown>;
	profileMisconceptionStatus?: string;
	profileMisconceptionId?: string;
}

async function runAnswerCycle(
	env: Env,
	session: SessionHandle,
	question: GeneratedQuestion,
	answer: string,
	attemptId: string,
	options: { skipFinalize?: boolean } = {},
): Promise<AttemptOutcome> {
	const before = await env.recordStore.get(session.sessionId);
	const saved = await routeCall(env.ctx, "POST", `/api/sessions/${encodeURIComponent(session.sessionId)}/learning/attempts`, {
		attempt_id: attemptId,
		question_id: question.questionId,
		question_version: question.questionVersion,
		expected_revision: before!.checkpoint.revision,
		answer,
	});
	const outcome: AttemptOutcome = { saveStatus: saved.status, saveBody: saved.body };
	if (saved.status !== 200) return outcome;

	const afterSave = await env.recordStore.get(session.sessionId);
	const evaluated = await routeCall(
		env.ctx,
		"POST",
		`/api/sessions/${encodeURIComponent(session.sessionId)}/learning/attempts/${encodeURIComponent(attemptId)}/evaluate`,
		{ revision: afterSave!.checkpoint.revision },
	);
	outcome.evaluateStatus = evaluated.status;
	outcome.evaluateBody = evaluated.body;
	// The route publishes the diagnosis as a sibling of `assessment` (two distinct
	// evaluation dimensions). Re-join them here so the snapshot matches the stored
	// attempt, while the HTTP body keeps them separate.
	const published = evaluated.body.assessment as Record<string, unknown> | undefined;
	const diagnosis = evaluated.body.diagnosis as Record<string, unknown> | undefined;
	outcome.assessment = published
		? { ...published, ...(diagnosis ? { diagnosis } : {}) }
		: undefined;
	if (evaluated.status !== 200 || options.skipFinalize) return outcome;

	const afterEvaluate = await env.recordStore.get(session.sessionId);
	const finalized = await routeCall(
		env.ctx,
		"POST",
		`/api/sessions/${encodeURIComponent(session.sessionId)}/learning/attempts/${encodeURIComponent(attemptId)}/finalize`,
		{ revision: afterEvaluate!.checkpoint.revision },
	);
	outcome.finalizeStatus = finalized.status;
	outcome.finalizeBody = finalized.body;

	const finalRecord = await env.recordStore.get(session.sessionId);
	const attempt = finalRecord!.attempts.find((item) => item.attempt_id === attemptId);
	outcome.attempt = attempt as unknown as Record<string, unknown>;
	const progress = attempt?.progress as { stage: string; event?: { evidence?: Record<string, unknown> } } | undefined;
	if (progress?.event?.evidence) outcome.evidence = progress.event.evidence;

	const profile = await loadProfile(env.learnerDir);
	const linked = profile.misconceptions.find((item) => item.concept_id === env.conceptId);
	outcome.profileMisconceptionStatus = linked?.status;
	outcome.profileMisconceptionId = linked?.misconception_id;
	return outcome;
}

function answerFor(spec: ScriptedCase): string {
	return `${spec.answer.replace(/\[case:[A-Za-z0-9_]+\]/g, "").trimEnd()} [case:${spec.tag}]`;
}

/** M2 has its own signature indicator, so it needs its own scripted answer. */
function m2Cases(): ScriptedCase[] {
	const spec = PY_M2;
	const answer = "输出是 [[1, 2, 5], [3, 4]]。外层是新的列表对象，但修改 b[0] 不会影响原列表。";
	return [{
		tag: "M2_SIGNATURE",
		answer,
		criteria: [
			{ criterion_id: "c1", judgment: "met", explanation: "指出外层独立。" },
			{ criterion_id: "c2", judgment: "not_met", explanation: "否认内层共享。" },
			{ criterion_id: "c3", judgment: "met", explanation: "输出正确。" },
		],
		observations: observationsFor(spec, [
			obs("c_outer", "supported", "外层是新的列表对象"),
			obs("m_no_effect", "supported", "修改 b[0] 不会影响原列表"),
		]),
		feedback: "输出正确，但对内层关系的说明需要修正。",
	}];
}

// ---------------------------------------------------------------------------
// D: two misconception identities on one concept
// ---------------------------------------------------------------------------

async function experimentD(): Promise<void> {
	const cases = pythonCases();
	const envM1 = await makeEnv({ label: "M1", spec: DOMAINS.python, cases });
	// Same course ⇒ same concept id; only the misconception identity differs.
	const envM2 = await makeEnv({ label: "M2", spec: PY_M2, cases: m2Cases(), conceptId: envM1.conceptId });

	const s1 = await newSession(envM1, "D_M1");
	const o1 = await seedVerificationTarget(envM1, s1, DOMAINS.python.misconception);
	const q1 = await generateQuestionViaRoute(envM1, s1, "req_D_M1", o1.offerId);

	const s2 = await newSession(envM2, "D_M2");
	const o2 = await seedVerificationTarget(envM2, s2, PY_M2.misconception);
	const q2 = await generateQuestionViaRoute(envM2, s2, "req_D_M2", o2.offerId);

	const recordM1 = await envM1.recordStore.get(s1.sessionId);
	const recordM2 = await envM2.recordStore.get(s2.sessionId);
	const frozenM1 = recordM1!.questions.find((item) => item.question_id === q1.questionId)!;
	const frozenM2 = recordM2!.questions.find((item) => item.question_id === q2.questionId)!;

	// The same answer, scored against each frozen plan: a signature that belongs
	// to M2 must not be able to move M1's verdict, and vice versa.
	const m1Answer = answerFor(cases.find((item) => item.tag === "P_MISCONCEPTION")!);
	const m2Answer = answerFor(m2Cases()[0]);

	const m1Outcome = await runAnswerCycle(envM1, s1, q1, m1Answer, "att_D_M1");
	const m2Outcome = await runAnswerCycle(envM2, s2, q2, m2Answer, "att_D_M2");

	const generationPrompts = [...envM1.provider.trace, ...envM2.provider.trace]
		.filter((call) => call.kind === "generation")
		.map((call) => call.prompt);
	const scoringPrompts = [...envM1.provider.trace, ...envM2.provider.trace]
		.filter((call) => call.kind === "scoring")
		.map((call) => call.prompt);

	const row = {
		concept: DOMAINS.python.conceptLabel,
		m1: {
			misconception_id: o1.target.misconception_id,
			description: o1.target.description,
			plan_misconception_id: frozenM1.diagnostic_plan?.misconception_id,
			plan_signature_indicators: frozenM1.diagnostic_plan?.evidence_groups.find((g) => g.purpose === "misconception_signature")?.indicator_ids,
			verdict: m1Outcome.assessment?.diagnosis,
			ordinary_result: m1Outcome.assessment?.result,
		},
		m2: {
			misconception_id: o2.target.misconception_id,
			description: o2.target.description,
			plan_misconception_id: frozenM2.diagnostic_plan?.misconception_id,
			plan_signature_indicators: frozenM2.diagnostic_plan?.evidence_groups.find((g) => g.purpose === "misconception_signature")?.indicator_ids,
			verdict: m2Outcome.assessment?.diagnosis,
			ordinary_result: m2Outcome.assessment?.result,
		},
		identities_distinct: o1.target.misconception_id !== o2.target.misconception_id,
		plans_bound_to_their_own_target: frozenM1.diagnostic_plan?.misconception_id === o1.target.misconception_id
			&& frozenM2.diagnostic_plan?.misconception_id === o2.target.misconception_id,
		// Different courses produce different concept ids; the point is that the two
		// identities are distinct and each plan is bound to its own target.
		same_concept_id: envM1.conceptId === envM2.conceptId,
		generation_prompts: {
			count: generationPrompts.length,
			m1_prompt_contains_m1: generationPrompts.some((prompt) => prompt.includes(DOMAINS.python.misconception)),
			m1_prompt_contains_m2: generationPrompts.some((prompt) => prompt.includes(PY_M2.misconception) && prompt.includes(DOMAINS.python.misconception)),
			distinct: new Set(generationPrompts).size === generationPrompts.length,
		},
		scoring_prompts: {
			count: scoringPrompts.length,
			contains_plan_section: scoringPrompts.every((prompt) => prompt.includes("<<<DIAGNOSTIC_PLAN")),
			m1_contains_m1_target: scoringPrompts.some((prompt) => prompt.includes(DOMAINS.python.misconception)),
			m1_contains_m2_target: scoringPrompts.some((prompt) => prompt.includes(PY_M2.misconception) && !prompt.includes(DOMAINS.python.misconception)),
			distinct: new Set(scoringPrompts).size === scoringPrompts.length,
		},
		// The two plans are not interchangeable: each names indicators the other
		// does not define, so a swapped observation set is rejected outright.
		plans_not_interchangeable: (() => {
			const planM1 = frozenM1.diagnostic_plan;
			const planM2 = frozenM2.diagnostic_plan;
			if (!planM1 || !planM2) return false;
			const ids = (plan: typeof planM1) => new Set([
				...plan.correct_understanding_indicators.map((item) => item.indicator_id),
				...plan.misconception_indicators.map((item) => item.indicator_id),
			]);
			const idsM1 = ids(planM1);
			const idsM2 = ids(planM2);
			const m2Only = [...idsM2].filter((id) => !idsM1.has(id));
			const m1Only = [...idsM1].filter((id) => !idsM2.has(id));
			// Score M1's answer with M2's observations against M1's plan.
			const swapped = evaluateDiagnosis({
				plan: planM1,
				answer: m1Answer,
				raw: m2Cases()[0].observations,
			});
			return {
				m2_only_indicators: m2Only,
				m1_only_indicators: m1Only,
				swapped_observations_accepted: swapped.ok,
				swapped_rejection: swapped.ok ? null : swapped.code,
			};
		})(),
	};

	await writeJson(join(DIRS.contract, "D-two-identities.json"), row);
	await writeJson(join(DIRS.questions, "D_M1.frozen.json"), frozenM1);
	await writeJson(join(DIRS.questions, "D_M2.frozen.json"), frozenM2);
	await dumpTrace("D-M1", envM1.provider.trace);
	await dumpTrace("D-M2", envM2.provider.trace);
	log("D", row);
	note({ kind: "experiment", id: "D", ...row });
}

// ---------------------------------------------------------------------------
// E: three domains, four cases each
// ---------------------------------------------------------------------------

async function experimentE(): Promise<void> {
	const families: Array<{ key: string; spec: DomainSpec; cases: ScriptedCase[] }> = [
		{ key: "E-PY", spec: DOMAINS.python, cases: pythonCases() },
		{ key: "E-PROB", spec: DOMAINS.probability, cases: probabilityCases() },
		{ key: "E-EN", spec: DOMAINS.english, cases: englishCases() },
	];

	const rows: Array<Record<string, unknown>> = [];
	for (const family of families) {
		const env = await makeEnv({ label: family.key, spec: family.spec, cases: family.cases });
		for (const spec of family.cases) {
			const session = await newSession(env, spec.tag);
			const { offerId } = await seedVerificationTarget(env, session, family.spec.misconception);
			const question = await generateQuestionViaRoute(env, session, `req_${spec.tag}`, offerId);
			const outcome = await runAnswerCycle(env, session, question, answerFor(spec), `att_${spec.tag}`);
			const record = await env.recordStore.get(session.sessionId);
			const frozen = record!.questions.find((item) => item.question_id === question.questionId);
			const row = {
				family: family.key,
				case: spec.tag,
				concept: family.spec.conceptLabel,
				save_status: outcome.saveStatus,
				evaluate_status: outcome.evaluateStatus,
				finalize_status: outcome.finalizeStatus,
				ordinary_result: outcome.assessment?.result,
				ordinary_score: outcome.assessment?.score,
				diagnosis: outcome.assessment?.diagnosis ?? null,
				plan_present: frozen?.diagnostic_plan !== undefined,
				evidence_has_misconception_id: outcome.evidence ? outcome.evidence.misconception_id !== undefined : undefined,
				profile_misconception_status: outcome.profileMisconceptionStatus ?? null,
			};
			rows.push(row);
			await writeJson(join(DIRS.questions, `${spec.tag}.frozen.json`), frozen ?? null);
			await writeJson(join(DIRS.assessments, `${spec.tag}.assessment.json`), outcome.assessment ?? null);
			await writeJson(join(DIRS.attempts, `${spec.tag}.attempt.json`), outcome.attempt ?? null);
			await writeJson(join(DIRS.evidence, `${spec.tag}.event.json`), {
				stage: (outcome.attempt as { progress?: { stage?: string } } | undefined)?.progress?.stage ?? null,
				evidence: outcome.evidence ?? null,
				profile_misconception_status: outcome.profileMisconceptionStatus ?? null,
			});
		}
		await dumpTrace(family.key, env.provider.trace);
	}

	const byVerdict = rows.reduce<Record<string, number>>((acc, row) => {
		const verdict = String((row.diagnosis as { verdict?: string } | null)?.verdict ?? "none");
		acc[verdict] = (acc[verdict] ?? 0) + 1;
		return acc;
	}, {});
	await writeJson(join(DIRS.contract, "E-cross-domain.json"), { rows, verdict_counts: byVerdict });
	log("E", { cases: rows.length, verdicts: byVerdict });
	note({ kind: "experiment", id: "E", cases: rows.length, verdicts: byVerdict });
}

// ---------------------------------------------------------------------------
// T11: recovery and history
// ---------------------------------------------------------------------------

async function experimentRecovery(): Promise<void> {
	const cases = pythonCases();
	const env = await makeEnv({ label: "RECOVERY", spec: DOMAINS.python, cases });
	const rows: Array<Record<string, unknown>> = [];

	const providerError = async (label: string, forced: "error" | "timeout") => {
		const session = await newSession(env, label);
		const { offerId } = await seedVerificationTarget(env, session, DOMAINS.python.misconception);
		const question = await generateQuestionViaRoute(env, session, `req_${label}`, offerId);
		env.provider.control.failNextScoring = { status: forced };
		const outcome = await runAnswerCycle(env, session, question, answerFor(cases[0]), `att_${label}`, { skipFinalize: true });
		const record = await env.recordStore.get(session.sessionId);
		const attempt = record!.attempts.find((item) => item.attempt_id === `att_${label}`);
		rows.push({
			id: label,
			evaluate_status: outcome.evaluateStatus,
			evaluate_error: outcome.evaluateBody.error,
			stage: (attempt?.progress as { stage?: string } | undefined)?.stage,
			failure_code: (attempt?.progress as { failure?: { code?: string } } | undefined)?.failure?.code,
			diagnosis_written: (attempt?.progress as { assessment?: { diagnosis?: unknown } } | undefined)?.assessment?.diagnosis !== undefined,
		});
	};

	await providerError("R-PROVIDER", "error");
	await providerError("R-TIMEOUT", "timeout");

	// Invalid model output (unparseable) and an invalid assessment.
	for (const [label, raw] of [
		["R-INVALID-JSON", "这不是 JSON"],
		["R-INVALID-ASSESSMENT", JSON.stringify({ result: "correct", feedback: "", criteria: [] })],
	] as const) {
		const session = await newSession(env, label);
		const { offerId } = await seedVerificationTarget(env, session, DOMAINS.python.misconception);
		const question = await generateQuestionViaRoute(env, session, `req_${label}`, offerId);
		const spec = cases[0];
		const broken: ScriptedCase = { ...spec, raw };
		const outcome = await runAnswerCycleWithRaw(env, session, question, answerFor(spec), `att_${label}`, broken);
		const record = await env.recordStore.get(session.sessionId);
		const attempt = record!.attempts.find((item) => item.attempt_id === `att_${label}`);
		rows.push({
			id: label,
			evaluate_status: outcome.evaluateStatus,
			evaluate_error: outcome.evaluateBody.error,
			stage: (attempt?.progress as { stage?: string } | undefined)?.stage,
			failure_code: (attempt?.progress as { failure?: { code?: string } } | undefined)?.failure?.code,
			diagnosis_written: (attempt?.progress as { assessment?: { diagnosis?: unknown } } | undefined)?.assessment?.diagnosis !== undefined,
		});
	}

	// Missing diagnostic observations on a planned question.
	{
		const session = await newSession(env, "R-MISSING-OBS");
		const { offerId } = await seedVerificationTarget(env, session, DOMAINS.python.misconception);
		const question = await generateQuestionViaRoute(env, session, "req_R-MISSING-OBS", offerId);
		const spec = cases[0];
		const broken: ScriptedCase = { ...spec, raw: JSON.stringify({ result: "correct", feedback: "ok", criteria: spec.criteria }) };
		const outcome = await runAnswerCycleWithRaw(env, session, question, answerFor(spec), "att_R-MISSING-OBS", broken);
		const record = await env.recordStore.get(session.sessionId);
		const attempt = record!.attempts.find((item) => item.attempt_id === "att_R-MISSING-OBS");
		rows.push({
			id: "R-MISSING-OBS",
			evaluate_status: outcome.evaluateStatus,
			evaluate_error: outcome.evaluateBody.error,
			stage: (attempt?.progress as { stage?: string } | undefined)?.stage,
			failure_code: (attempt?.progress as { failure?: { code?: string } } | undefined)?.failure?.code,
			diagnosis_written: (attempt?.progress as { assessment?: { diagnosis?: unknown } } | undefined)?.assessment?.diagnosis !== undefined,
		});
	}

	// Retry after failure re-uses the same frozen question and plan and records
	// exactly one diagnosis.
	{
		const session = await newSession(env, "R-RETRY");
		const { offerId } = await seedVerificationTarget(env, session, DOMAINS.python.misconception);
		const question = await generateQuestionViaRoute(env, session, "req_R-RETRY", offerId);
		const spec = cases[0];
		env.provider.control.failNextScoring = { status: "error" };
		const first = await runAnswerCycle(env, session, question, answerFor(spec), "att_R-RETRY", { skipFinalize: true });
		const afterFirst = await env.recordStore.get(session.sessionId);
		const retried = await routeCall(
			env.ctx,
			"POST",
			`/api/sessions/${encodeURIComponent(session.sessionId)}/learning/attempts/att_R-RETRY/evaluate`,
			{ revision: afterFirst!.checkpoint.revision, retry: true },
		);
		const afterRetry = await env.recordStore.get(session.sessionId);
		const attempt = afterRetry!.attempts.find((item) => item.attempt_id === "att_R-RETRY");
		const progress = attempt?.progress as { stage?: string; assessment?: { diagnosis?: unknown } } | undefined;
		rows.push({
			id: "R-RETRY",
			first_status: first.evaluateStatus,
			first_error: first.evaluateBody.error,
			retry_status: retried.status,
			retry_error: retried.body.error,
			stage: progress?.stage,
			diagnosis_present: progress?.assessment?.diagnosis !== undefined,
			plan_still_frozen: afterRetry!.questions.find((item) => item.question_id === question.questionId)?.diagnostic_plan !== undefined,
			attempt_count: afterRetry!.attempts.filter((item) => item.attempt_id === "att_R-RETRY").length,
		});
	}

	// Duplicate evaluation request: the second call replays without a model call.
	{
		const session = await newSession(env, "R-DUPLICATE");
		const { offerId } = await seedVerificationTarget(env, session, DOMAINS.python.misconception);
		const question = await generateQuestionViaRoute(env, session, "req_R-DUPLICATE", offerId);
		const before = await env.recordStore.get(session.sessionId);
		const saved = await routeCall(env.ctx, "POST", `/api/sessions/${encodeURIComponent(session.sessionId)}/learning/attempts`, {
			attempt_id: "att_R-DUPLICATE",
			question_id: question.questionId,
			question_version: question.questionVersion,
			expected_revision: before!.checkpoint.revision,
			answer: answerFor(cases[0]),
		});
		const afterSave = await env.recordStore.get(session.sessionId);
		const callsBefore = providerCalls;
		const first = await routeCall(env.ctx, "POST", `/api/sessions/${encodeURIComponent(session.sessionId)}/learning/attempts/att_R-DUPLICATE/evaluate`, { revision: afterSave!.checkpoint.revision });
		const callsAfterFirst = providerCalls;
		const afterFirst = await env.recordStore.get(session.sessionId);
		const second = await routeCall(env.ctx, "POST", `/api/sessions/${encodeURIComponent(session.sessionId)}/learning/attempts/att_R-DUPLICATE/evaluate`, { revision: afterFirst!.checkpoint.revision });
		const callsAfterSecond = providerCalls;
		rows.push({
			id: "R-DUPLICATE",
			save_status: saved.status,
			first_status: first.status,
			second_status: second.status,
			second_replayed: second.body.replayed,
			model_calls_first: callsAfterFirst - callsBefore,
			model_calls_second: callsAfterSecond - callsAfterFirst,
			attempt_count: afterFirst!.attempts.length,
		});
	}

	// Persistence failure: the write that would commit the evaluation is refused.
	{
		const session = await newSession(env, "R-PERSIST");
		const { offerId } = await seedVerificationTarget(env, session, DOMAINS.python.misconception);
		const question = await generateQuestionViaRoute(env, session, "req_R-PERSIST", offerId);
		const record = await env.recordStore.get(session.sessionId);
		const saved = await saveAnswer({
			learningRecordStore: env.recordStore,
			complete: env.provider.complete,
			processRunId: "run_script",
			maxEvaluationAttempts: 3,
			sessionExists: () => true,
		}, session.sessionId, {
			attempt_id: "att_R-PERSIST",
			question_id: question.questionId,
			question_version: question.questionVersion,
			expected_revision: record!.checkpoint.revision,
			answer: answerFor(cases[0]),
		});
		// The write of the evaluated progress fails. `evaluateAttempt` maps a
		// LearningRecordError to the existing read-only failure path, leaving the
		// attempt in `evaluating` (recoverable), never half-scored.
		const failing = Object.create(env.recordStore) as LearningRecordStore;
		(failing as unknown as { completeEvaluation: () => Promise<never> }).completeEvaluation = async () => {
			throw new LearningRecordError("RECORD_WRITER_LOCK", "模拟写入失败");
		};
		const afterSave = await env.recordStore.get(session.sessionId);
		const evaluated = await evaluateAttempt({
			learningRecordStore: failing,
			complete: env.provider.complete,
			processRunId: "run_script",
			maxEvaluationAttempts: 3,
			sessionExists: () => true,
		}, session.sessionId, "att_R-PERSIST", afterSave!.checkpoint.revision);
		const afterFail = await env.recordStore.get(session.sessionId);
		const attempt = afterFail!.attempts.find((item) => item.attempt_id === "att_R-PERSIST");
		rows.push({
			id: "R-PERSIST",
			save_status: saved.ok ? 200 : saved.status,
			evaluate_ok: evaluated.ok,
			evaluate_error: evaluated.ok ? null : evaluated.error,
			stage: (attempt?.progress as { stage?: string } | undefined)?.stage,
			diagnosis_persisted: (attempt?.progress as { assessment?: { diagnosis?: unknown } } | undefined)?.assessment?.diagnosis !== undefined,
		});
	}

	// Process restart: a second store on the same directory reads the same record.
	{
		const session = await newSession(env, "R-RESTART");
		const { offerId } = await seedVerificationTarget(env, session, DOMAINS.python.misconception);
		const question = await generateQuestionViaRoute(env, session, "req_R-RESTART", offerId);
		const outcome = await runAnswerCycle(env, session, question, answerFor(cases[0]), "att_R-RESTART", { skipFinalize: true });
		const restartedMeta = new SessionMetaStore({ dataDir: env.dataDir });
		const restarted = new LearningRecordStore({ dataDir: env.dataDir, metaStore: restartedMeta });
		const state = await restarted.recoverState(session.sessionId, { processRunId: "run_other", maxEvaluationAttempts: 3 });
		const view = state?.attempts?.find((item) => item.attempt_id === "att_R-RESTART");
		rows.push({
			id: "R-RESTART",
			evaluate_status: outcome.evaluateStatus,
			public_diagnosis: view?.diagnosis ?? null,
			plan_in_record: (await restarted.get(session.sessionId))?.questions.find((item) => item.question_id === question.questionId)?.diagnostic_plan !== undefined,
			attempts_after_restart: (await restarted.get(session.sessionId))?.attempts.length,
		});
		await restarted.close();
		await restartedMeta.close();
	}

	await writeJson(join(DIRS.http, "recovery.json"), rows);
	log("RECOVERY", rows);
	note({ kind: "experiment", id: "RECOVERY", rows });
}

/** One answer cycle whose scoring reply is a fixed raw text. */
async function runAnswerCycleWithRaw(
	env: Env,
	session: SessionHandle,
	question: GeneratedQuestion,
	answer: string,
	attemptId: string,
	rawCase: ScriptedCase,
): Promise<AttemptOutcome> {
	// Layer a fixed raw reply over the environment provider for the scoring call.
	const original = env.provider.complete;
	const layered: ModelCompletion = async (request) => {
		if (request.prompt.includes("你是一位严谨的评分助手")) {
			providerCalls += 1;
			env.provider.trace.push({
				index: env.provider.trace.length + 1,
				kind: "scoring",
				domain: "raw",
				prompt: request.prompt,
				maxTokens: request.maxTokens,
				timeoutMs: request.timeoutMs,
				raw_reply: rawCase.raw,
			});
			return { status: "ok", text: rawCase.raw!, model: MODEL } as ModelCompletionOutcome;
		}
		return original(request);
	};
	env.ctx.completeModel = layered;
	const outcome = await runAnswerCycle(env, session, question, answer, attemptId, { skipFinalize: true });
	env.ctx.completeModel = original;
	return outcome;
}

// ---------------------------------------------------------------------------
// T11: history compatibility
// ---------------------------------------------------------------------------

async function experimentHistory(): Promise<void> {
	const rows: Array<Record<string, unknown>> = [];

	// H01/H02: an ordinary question keeps working without a plan.
	{
		const cases = pythonCases();
		const env = await makeEnv({ label: "HISTORY", spec: DOMAINS.python, cases });
		const session = await newSession(env, "H-ORDINARY");
		const question = await generateQuestionViaRoute(env, session, "req_H-ORDINARY");
		const record = await env.recordStore.get(session.sessionId);
		const frozen = record!.questions.find((item) => item.question_id === question.questionId);
		const outcome = await runAnswerCycle(env, session, question, answerFor(cases[0]), "att_H-ORDINARY");
		rows.push({
			id: "H01-H02",
			plan_present: frozen?.diagnostic_plan !== undefined,
			evaluate_status: outcome.evaluateStatus,
			ordinary_result: outcome.assessment?.result,
			diagnosis: outcome.assessment?.diagnosis ?? null,
		});

		// H03: a verification question with a plan.
		const vsession = await newSession(env, "H-VERIFY");
		const { offerId } = await seedVerificationTarget(env, vsession, DOMAINS.python.misconception);
		const vquestion = await generateQuestionViaRoute(env, vsession, "req_H-VERIFY", offerId);
		const vrecord = await env.recordStore.get(vsession.sessionId);
		const vfrozen = vrecord!.questions.find((item) => item.question_id === vquestion.questionId);
		const voutcome = await runAnswerCycle(env, vsession, vquestion, answerFor(cases[0]), "att_H-VERIFY");
		rows.push({
			id: "H03",
			plan_present: vfrozen?.diagnostic_plan !== undefined,
			evaluate_status: voutcome.evaluateStatus,
			diagnosis: voutcome.assessment?.diagnosis ?? null,
		});

		// H04: reload / recoverState keeps the diagnosis in the public view.
		const state = await env.recordStore.recoverState(vsession.sessionId, { processRunId: "run_other", maxEvaluationAttempts: 3 });
		rows.push({
			id: "H05",
			public_diagnosis: state?.attempts?.find((item) => item.attempt_id === "att_H-VERIFY")?.diagnosis ?? null,
		});

		// H06/H07: a record whose plan no longer matches its question, or whose
		// version is unsupported, is refused on read rather than read as "no plan".
		const recordPath = join(env.dataDir, "learning", `${vsession.sessionId}.json`);
		const current = (await env.recordStore.get(vsession.sessionId))!;

		const tampered = structuredClone(current);
		const target = tampered.questions.find((item) => item.question_id === vquestion.questionId)!;
		target.diagnostic_plan = { ...target.diagnostic_plan!, question_version: "999" };
		await writeFile(recordPath, JSON.stringify(tampered, null, 2), "utf-8");
		let mismatch = "not-thrown";
		try {
			await env.recordStore.get(vsession.sessionId);
		} catch (err) {
			mismatch = err instanceof LearningRecordError ? err.code : String(err);
		}
		rows.push({ id: "H06", read_result: mismatch });

		const unsupported = structuredClone(current);
		const uTarget = unsupported.questions.find((item) => item.question_id === vquestion.questionId)!;
		uTarget.diagnostic_plan = { ...uTarget.diagnostic_plan!, diagnostic_version: "d9" };
		await writeFile(recordPath, JSON.stringify(unsupported, null, 2), "utf-8");
		let version = "not-thrown";
		try {
			await env.recordStore.get(vsession.sessionId);
		} catch (err) {
			version = err instanceof LearningRecordError ? err.code : String(err);
		}
		rows.push({ id: "H07", read_result: version });
	}

	await writeJson(join(DIRS.http, "history.json"), rows);
	log("HISTORY", rows);
	note({ kind: "experiment", id: "HISTORY", rows });
}

// ---------------------------------------------------------------------------
// T12: B3 isolation — the diagnosis never reaches the evidence or the profile
// ---------------------------------------------------------------------------

async function experimentIsolation(): Promise<void> {
	const cases = pythonCases();
	const env = await makeEnv({ label: "ISOLATION", spec: DOMAINS.python, cases });
	const rows: Array<Record<string, unknown>> = [];

	const profileBefore = await loadProfile(env.learnerDir);
	const statusBefore = profileBefore.misconceptions.find((item) => item.concept_id === env.conceptId)?.status;

	for (const spec of cases) {
		const session = await newSession(env, spec.tag);
		const { offerId } = await seedVerificationTarget(env, session, DOMAINS.python.misconception);
		const question = await generateQuestionViaRoute(env, session, `req_ISO_${spec.tag}`, offerId);
		const outcome = await runAnswerCycle(env, session, question, answerFor(spec), `att_ISO_${spec.tag}`);
		const record = await env.recordStore.get(session.sessionId);
		const attempt = record!.attempts.find((item) => item.attempt_id === `att_ISO_${spec.tag}`);
		const progress = attempt?.progress as { assessment?: { diagnosis?: { misconception_id?: string; verdict?: string } }; event?: { evidence?: { misconception_id?: string } } } | undefined;
		const profile = await loadProfile(env.learnerDir);
		const statusAfter = profile.misconceptions.find((item) => item.concept_id === env.conceptId)?.status;
		rows.push({
			case: spec.tag,
			verdict: progress?.assessment?.diagnosis?.verdict,
			diagnosis_misconception_id: progress?.assessment?.diagnosis?.misconception_id,
			evidence_misconception_id: progress?.event?.evidence?.misconception_id ?? null,
			evidence_has_field: progress?.event?.evidence !== undefined
				? Object.prototype.hasOwnProperty.call(progress.event.evidence, "misconception_id")
				: null,
			profile_status_before: statusBefore,
			profile_status_after: statusAfter,
			profile_unchanged: statusBefore === statusAfter,
			finalize_status: outcome.finalizeStatus,
		});
	}

	const summary = {
		core_assertion: "专项诊断不能直接推进误区状态",
		verdicts_covered: rows.map((row) => row.verdict),
		any_evidence_misconception_id: rows.some((row) => row.evidence_misconception_id !== null && row.evidence_misconception_id !== undefined),
		any_profile_change: rows.some((row) => row.profile_unchanged === false),
		hint_level_note: "hint_level = 0 只表示本次没有记录提示曝光，不代表独立完成；生产提示曝光来源尚待核查",
		rows,
	};
	await writeJson(join(DIRS.evidence, "T12-isolation.json"), summary);
	await writeJson(join(DIRS.profiles, "T12-profile-before-after.json"), { status_before: statusBefore, rows });
	log("ISOLATION", { verdicts: summary.verdicts_covered, anyEvidenceId: summary.any_evidence_misconception_id, anyProfileChange: summary.any_profile_change });
	note({ kind: "experiment", id: "T12", ...summary, rows: undefined });
}

// ---------------------------------------------------------------------------
// Concurrency: two evaluations of the same attempt
// ---------------------------------------------------------------------------

async function experimentConcurrency(): Promise<void> {
	const cases = pythonCases();
	const env = await makeEnv({ label: "CONCURRENCY", spec: DOMAINS.python, cases });
	const session = await newSession(env, "CONC");
	const { offerId } = await seedVerificationTarget(env, session, DOMAINS.python.misconception);
	const question = await generateQuestionViaRoute(env, session, "req_CONC", offerId);
	const record = await env.recordStore.get(session.sessionId);
	const saved = await routeCall(env.ctx, "POST", `/api/sessions/${encodeURIComponent(session.sessionId)}/learning/attempts`, {
		attempt_id: "att_CONC",
		question_id: question.questionId,
		question_version: question.questionVersion,
		expected_revision: record!.checkpoint.revision,
		answer: answerFor(cases[0]),
	});
	const afterSave = await env.recordStore.get(session.sessionId);
	const revision = afterSave!.checkpoint.revision;
	const callsBefore = providerCalls;
	const [a, b] = await Promise.all([
		routeCall(env.ctx, "POST", `/api/sessions/${encodeURIComponent(session.sessionId)}/learning/attempts/att_CONC/evaluate`, { revision }),
		routeCall(env.ctx, "POST", `/api/sessions/${encodeURIComponent(session.sessionId)}/learning/attempts/att_CONC/evaluate`, { revision }),
	]);
	const finalRecord = await env.recordStore.get(session.sessionId);
	const attempts = finalRecord!.attempts.filter((item) => item.attempt_id === "att_CONC");
	const progress = attempts[0]?.progress as { stage?: string; assessment?: { diagnosis?: unknown } } | undefined;
	const row = {
		save_status: saved.status,
		statuses: [a.status, b.status],
		errors: [a.body.error ?? null, b.body.error ?? null],
		model_calls: providerCalls - callsBefore,
		attempt_count: attempts.length,
		stage: progress?.stage,
		diagnosis_count: attempts.filter((item) => (item.progress as { assessment?: { diagnosis?: unknown } }).assessment?.diagnosis !== undefined).length,
	};
	await writeJson(join(DIRS.concurrency, "two-evaluations.json"), row);
	log("CONCURRENCY", row);
	note({ kind: "experiment", id: "CONCURRENCY", ...row });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function cleanup(): Promise<void> {
	const root = resolve(tmpdir());
	const skipped: string[] = [];
	for (const env of activeEnvs.reverse()) {
		const target = resolve(env.dataDir);
		if (dirname(target) !== root || !basename(target).startsWith("inno-e52b2b1-")) {
			skipped.push(target);
			continue;
		}
		let canonical: string;
		try {
			canonical = await realpath(target);
		} catch {
			continue;
		}
		if (resolve(canonical).toLowerCase() !== target.toLowerCase()) {
			skipped.push(target);
			continue;
		}
		await env.recordStore.close().catch(() => undefined);
		await env.metaStore.close().catch(() => undefined);
		await env.courseStore.close().catch(() => undefined);
		await rm(target, { recursive: true, force: true }).catch(() => undefined);
	}
	if (skipped.length > 0) log("cleanup skipped (junction/realpath mismatch)", skipped);
}

async function main(): Promise<void> {
	await ensureDirs();
	log("output", OUT);

	await experimentA();
	await experimentB();
	await experimentC();
	await experimentD();
	await experimentE();
	await experimentRecovery();
	await experimentHistory();
	await experimentIsolation();
	await experimentConcurrency();

	await writeJson(join(OUT, "journal.json"), journal);
	await writeJson(join(OUT, "summary.json"), {
		started_at: startedAt.toISOString(),
		finished_at: new Date().toISOString(),
		provider: "deterministic fixture — engineering check, not a real model",
		experiments: ["A01-A15", "B01-B10", "C01-C12", "D", "E", "RECOVERY", "HISTORY", "T12", "CONCURRENCY"],
		provider_calls: providerCalls,
		environments: activeEnvs.map((env) => ({ label: env.label, concept_id: env.conceptId, course_id: env.courseId })),
	});
	log("provider calls", providerCalls);

	await cleanup();
}

void main().catch(async (err: unknown) => {
	process.stderr.write(`\nEXPERIMENT FAILED: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
	await cleanup().catch(() => undefined);
	process.exitCode = 1;
});

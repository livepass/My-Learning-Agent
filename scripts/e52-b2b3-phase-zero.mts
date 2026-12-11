/**
 * E5.2-B2-B3 — phase zero, part A/B (no real model).
 *
 * A. Semantic fixtures M01–M08, re-authored so every quote is really taken from
 *    the answer and really supports the judgment it is attached to. M08 stays as
 *    the deliberate D17-2 boundary case.
 * B. Seven dual-track combinations over the real services, each with a rubric
 *    that justifies the ordinary result on its own terms, so the divergence
 *    between the ordinary score and the diagnosis is a teaching fact rather
 *    than a fixture switch.
 *
 * Everything goes through the production services. Output is written under
 * docs/e5/E5.2-B2-B3/assets/phase-zero/; the B2-B2 assets are not touched.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-phase-zero.mts
 */

import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

import { SessionMetaStore } from "../apps/learning-agent/src/shared/session-meta-store.js";
import { LearningRecordStore } from "../apps/learning-agent/src/learning/record-store.js";
import { generateAndCommitQuestion, type QuestionServiceDeps, type QuestionRequestGate } from "../apps/learning-agent/src/learning/question-service.js";
import { evaluateAttempt, saveAnswer, type AnswerServiceDeps } from "../apps/learning-agent/src/learning/answer-service.js";
import { parseQuestionRequest } from "../apps/learning-agent/src/learning/question-request.js";
import { evaluateDiagnosis } from "../apps/learning-agent/src/learning/diagnostic-derive.js";
import type { ModelCompletion, ModelCompletionOutcome } from "../apps/learning-agent/src/shared/model-completion.js";
import type {
	LearningModelIdentity,
	MisconceptionDiagnosticPlan,
	MisconceptionRepairTarget,
} from "../apps/learning-agent/src/memory/learner/types.js";

const ROOT = resolve(process.cwd());
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B3", "assets");
const DIRS = {
	semantic: join(OUT, "phase-zero", "semantic-fixtures"),
	dual: join(OUT, "phase-zero", "dual-track"),
	questions: join(OUT, "phase-zero", "question-snapshots"),
	attempts: join(OUT, "phase-zero", "attempt-snapshots"),
	assessments: join(OUT, "phase-zero", "assessment-snapshots"),
	inputs: join(OUT, "phase-zero", "provider-input"),
	outputs: join(OUT, "phase-zero", "provider-output"),
};

const MODEL: LearningModelIdentity = {
	provider_id: "fixture",
	model_id: "dummy",
	model_version: null,
	version_source: "unavailable",
};

const TARGET: MisconceptionRepairTarget = {
	target_version: 1,
	misconception_id: "misc_assign_ref",
	concept_id: "concept_assign",
	course_id: "course_python",
	description: "认为赋值会创建与原对象完全独立的副本",
	profile_version: 3,
	confirmed_at: "2026-11-02T00:00:00.000Z",
	source: "learner_selected",
};

// ---------------------------------------------------------------------------
// The plan both question families use (server identity is added at commit)
// ---------------------------------------------------------------------------

const PLAN: MisconceptionDiagnosticPlan = {
	diagnostic_version: "d1",
	misconception_id: "misc_assign",
	target_description_snapshot: "认为赋值会创建独立副本",
	question_id: "q_assign",
	question_version: "1",
	question_kind: "application",
	correct_understanding_indicators: [
		{ indicator_id: "c_alias", side: "correct_understanding", description: "说明赋值让两个名字指向同一个对象" },
		{ indicator_id: "c_effect", side: "correct_understanding", description: "说明通过其中一个名字修改，另一个名字看到的内容也会变" },
		{ indicator_id: "c_copy", side: "correct_understanding", description: "说明复制会创建新对象（与赋值区分开）" },
	],
	misconception_indicators: [
		{ indicator_id: "m_independent", side: "misconception", description: "认为赋值后两个变量互不影响" },
		{ indicator_id: "m_copy_on_assign", side: "misconception", description: "认为赋值会复制出一份新对象" },
	],
	evidence_groups: [
		{ group_id: "g_alias", purpose: "required_correct_understanding", indicator_ids: ["c_alias"], matching: "any" },
		{ group_id: "g_effect", purpose: "required_correct_understanding", indicator_ids: ["c_effect"], matching: "any" },
		{ group_id: "g_copy", purpose: "supporting_correct_understanding", indicator_ids: ["c_copy"], matching: "any" },
		{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_independent", "m_copy_on_assign"], matching: "all" },
	],
};

type J = { id: string; j: "supported" | "contradicted" | "not_observed"; q?: string };
const N = (id: string): J => ({ id, j: "not_observed" });
const S = (id: string, q: string): J => ({ id, j: "supported", q });
const rawOf = (judgments: J[]) => judgments.map(({ id, j, q }) => ({
	indicator_id: id,
	judgment: j,
	form: j === "not_observed" ? "not_observed" : "verbatim_quote",
	...(q ? { quote: q } : {}),
}));

async function writeJson(dir: string, name: string, value: unknown): Promise<void> {
	await writeFile(join(dir, name), JSON.stringify(value, null, 2) + "\n", "utf-8");
}

// ---------------------------------------------------------------------------
// A. Semantic fixtures
// ---------------------------------------------------------------------------

const A = {
	// Every sentence below is asserted by the learner. Quotes are real substrings.
	full: "赋值只是让另一个名字指向同一个对象，修改其中一个会影响另一个。复制才会创建新的对象。",
	misconception: "赋值会复制出一份新对象，所以修改其中一个不会影响另一个，两个变量互不影响。",
	partial: "赋值会让两个变量指向同一个列表，但修改其中一个是否会影响另一个，我还不确定。",
	unrelated: "列表推导式可以用来生成新的列表，例如 [x * 2 for x in range(3)]。",
	alternative: "赋值让两个名字指向同一个对象，所以通过任意一个名字修改，另一个名字看到的内容也会变；可以用 id(a) == id(b) 验证。",
	bothAsserted: "赋值让两个变量指向同一个列表，修改 b 会影响 a。但我同时认为赋值会创建一个独立的新列表，修改 b 不会影响 a。",
	partialReverse: "赋值让两个名字指向同一个列表，修改其中一个会影响另一个。不过我认为赋值时仍然会复制出一个新的列表对象。",
	reversed: "赋值会让两个名字指向同一个对象，所以修改其中一个会影响另一个。",
};

interface SemanticCase { id: string; answer: string; judgments: J[]; expected: string; note?: string }

const SEMANTIC: SemanticCase[] = [
	{
		id: "M01",
		answer: A.full,
		judgments: [
			S("c_alias", "赋值只是让另一个名字指向同一个对象"),
			S("c_effect", "修改其中一个会影响另一个"),
			S("c_copy", "复制才会创建新的对象"),
			N("m_independent"), N("m_copy_on_assign"),
		],
		expected: "correct_understanding",
	},
	{
		id: "M02",
		answer: A.misconception,
		judgments: [
			N("c_alias"), N("c_effect"), N("c_copy"),
			S("m_independent", "修改其中一个不会影响另一个"),
			S("m_copy_on_assign", "赋值会复制出一份新对象"),
		],
		expected: "misconception_present",
	},
	{
		id: "M03",
		answer: A.partial,
		judgments: [
			S("c_alias", "赋值会让两个变量指向同一个列表"),
			N("c_effect"), N("c_copy"), N("m_independent"), N("m_copy_on_assign"),
		],
		expected: "partial_understanding",
		note: "学习者明确说「是否会影响另一个，我还不确定」，因此 c_effect 确实未观察；只满足 g_alias。",
	},
	{
		id: "M04",
		answer: A.unrelated,
		judgments: [N("c_alias"), N("c_effect"), N("c_copy"), N("m_independent"), N("m_copy_on_assign")],
		expected: "insufficient_evidence",
	},
	{
		id: "M05",
		answer: A.bothAsserted,
		judgments: [
			S("c_alias", "赋值让两个变量指向同一个列表"),
			S("c_effect", "修改 b 会影响 a"),
			N("c_copy"),
			S("m_independent", "修改 b 不会影响 a"),
			S("m_copy_on_assign", "赋值会创建一个独立的新列表"),
		],
		expected: "misconception_present",
		note: "两种矛盾认知都是学习者自己的断言（「但我同时认为」），不是引用教师或自我纠正。",
	},
	{
		id: "M06",
		answer: A.partialReverse,
		judgments: [
			S("c_alias", "赋值让两个名字指向同一个列表"),
			S("c_effect", "修改其中一个会影响另一个"),
			N("c_copy"),
			N("m_independent"),
			S("m_copy_on_assign", "赋值时仍然会复制出一个新的列表对象"),
		],
		expected: "partial_understanding",
		note: "关键组 all(m_independent, m_copy_on_assign) 只满足一半：合格反向证据存在但组未成立。",
	},
	{
		id: "M07",
		answer: A.alternative,
		judgments: [
			S("c_alias", "赋值让两个名字指向同一个对象"),
			S("c_effect", "通过任意一个名字修改，另一个名字看到的内容也会变"),
			N("c_copy"), N("m_independent"), N("m_copy_on_assign"),
		],
		expected: "correct_understanding",
		note: "合理替代表达：用 id() 和「看到的内容」表达同一语义，没有使用指标原句。",
	},
	{
		id: "M08",
		answer: A.reversed,
		judgments: [
			S("c_alias", "赋值会让两个名字指向同一个对象"),
			S("c_effect", "修改其中一个会影响另一个"),
			N("c_copy"),
			S("m_independent", "修改其中一个会影响另一个"),
			N("m_copy_on_assign"),
		],
		expected: "partial_understanding",
		note: "D17-2 能力边界：引文真实存在，但模型把方向读反；服务端只校验子串，按模型观察保守推导。",
	},
];

function experimentSemantic(): Array<Record<string, unknown>> {
	return SEMANTIC.map((item) => {
		const result = evaluateDiagnosis({ plan: PLAN, answer: item.answer, raw: rawOf(item.judgments) });
		return {
			id: item.id,
			answer: item.answer,
			observations: rawOf(item.judgments),
			expected: item.expected,
			actual: result.ok ? result.outcome.verdict : `REJECTED:${result.code}`,
			pass: result.ok && result.outcome.verdict === item.expected,
			basis: result.ok ? result.outcome.basis : undefined,
			path: result.ok ? result.outcome.path : result.path,
			...(item.note ? { note: item.note } : {}),
		};
	});
}

// ---------------------------------------------------------------------------
// B. Dual-track combinations over the real services
// ---------------------------------------------------------------------------

interface Env {
	dataDir: string;
	meta: SessionMetaStore;
	store: LearningRecordStore;
	offerId: string;
	calls: number;
	prompts: Array<{ call: number; kind: string; prompt: string }>;
	replies: Array<{ call: number; text: string }>;
}

const envs: Env[] = [];

async function makeEnv(label: string): Promise<Env> {
	const dataDir = await mkdtemp(join(tmpdir(), `inno-b2b3-${label}-`));
	const meta = new SessionMetaStore({ dataDir });
	const store = new LearningRecordStore({ dataDir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
	await store.create("s1.jsonl");
	await store.beginTeachingTarget("s1.jsonl", { executionId: "exec_b2b3", target: TARGET });
	await store.completeTeachingTarget("s1.jsonl", "exec_b2b3");
	const offer = (await store.get("s1.jsonl"))!.teaching_offer!;
	await store.setPendingRepairTarget("s1.jsonl", offer);
	const env: Env = { dataDir, meta, store, offerId: offer.offer_id, calls: 0, prompts: [], replies: [] };
	envs.push(env);
	return env;
}

async function closeAll(): Promise<void> {
	for (const env of envs) {
		await env.store.close();
		await env.meta.close();
		const real = await realpath(env.dataDir);
		if (dirname(real) !== resolve(tmpdir()) || !basename(real).startsWith("inno-b2b3-")) {
			throw new Error(`refusing to remove ${real}`);
		}
		await rm(real, { recursive: true, force: true });
	}
}

/**
 * Two question families with rubrics that stand on their own:
 *  - OUTPUT: only asks for the printed result (one criterion).
 *  - EXPLAIN: asks for the result, the reason, and a runnable check.
 * The ordinary result is recomputed by the production validator from the
 * criteria judgments, so a "correct" here means the answer really met the
 * rubric the question published.
 */
const QUESTIONS = {
	output: {
		prompt: "执行 a = [1, 2]; b = a; b.append(3); print(a)，输出是什么？",
		kind: "application" as const,
		reference_answer: "输出 [1, 2, 3]。",
		rubric: [{ criterion_id: "c_output", description: "给出正确的输出结果", weight: 1 }],
		hints: ["想想 b = a 之后 b 和 a 是不是同一个列表"],
	},
	explain: {
		prompt: "执行 a = [1, 2]; b = a; b.append(3); print(a)，输出是什么？为什么？并给出一个可以验证两者关系的方法。",
		kind: "application" as const,
		reference_answer: "输出 [1, 2, 3]：b 与 a 指向同一个列表，所以修改 b 会影响 a；可用 id(a) == id(b) 验证。",
		rubric: [
			{ criterion_id: "c_output", description: "给出正确的输出结果", weight: 2 },
			{ criterion_id: "c_reason", description: "解释修改可见的原因（共享同一对象）", weight: 2 },
			{ criterion_id: "c_check", description: "给出可运行的验证方法", weight: 1 },
		],
		hints: ["想想 b = a 之后 b 和 a 是不是同一个列表"],
	},
} as const;

const PROPOSAL = {
	correct_understanding_indicators: PLAN.correct_understanding_indicators,
	misconception_indicators: PLAN.misconception_indicators,
	evidence_groups: PLAN.evidence_groups,
};

interface DualCase {
	id: string;
	family: "output" | "explain";
	answer: string;
	criteria: Array<{ criterion_id: string; judgment: "met" | "partially_met" | "not_met" }>;
	judgments: J[];
	ordinary: string;
	verdict: string;
	rationale: string;
}

const DUAL: DualCase[] = [
	{
		id: "correct_misconception_present",
		family: "output",
		answer: "输出是 [1, 2, 3]。不过我认为赋值会复制出一个新列表，两个列表互不影响。",
		criteria: [{ criterion_id: "c_output", judgment: "met" }],
		judgments: [
			N("c_alias"), N("c_effect"), N("c_copy"),
			S("m_independent", "两个列表互不影响"),
			S("m_copy_on_assign", "赋值会复制出一个新列表"),
		],
		ordinary: "correct",
		verdict: "misconception_present",
		rationale: "输出答对（rubric 只考输出），但学习者同时断言赋值会复制且互不影响。",
	},
	{
		id: "correct_insufficient_evidence",
		family: "output",
		answer: "输出是 [1, 2, 3]。",
		criteria: [{ criterion_id: "c_output", judgment: "met" }],
		judgments: [N("c_alias"), N("c_effect"), N("c_copy"), N("m_independent"), N("m_copy_on_assign")],
		ordinary: "correct",
		verdict: "insufficient_evidence",
		rationale: "只给结果，没有暴露任何认知证据；不能据此判断误区是否纠正。",
	},
	{
		id: "partial_correct_understanding",
		family: "explain",
		answer: "输出 [1, 2, 3]。赋值让两个名字指向同一个列表，所以修改其中一个会影响另一个。",
		criteria: [
			{ criterion_id: "c_output", judgment: "met" },
			{ criterion_id: "c_reason", judgment: "met" },
			{ criterion_id: "c_check", judgment: "not_met" },
		],
		judgments: [
			S("c_alias", "赋值让两个名字指向同一个列表"),
			S("c_effect", "修改其中一个会影响另一个"),
			N("c_copy"), N("m_independent"), N("m_copy_on_assign"),
		],
		ordinary: "partial",
		verdict: "correct_understanding",
		rationale: "概念解释正确但漏了验证方法，rubric 只给部分分；认知证据足以确认正确理解。",
	},
	{
		id: "partial_partial_understanding",
		family: "explain",
		answer: "输出 [1, 2, 3]。赋值让两个名字指向同一个列表。",
		criteria: [
			{ criterion_id: "c_output", judgment: "met" },
			{ criterion_id: "c_reason", judgment: "not_met" },
			{ criterion_id: "c_check", judgment: "not_met" },
		],
		judgments: [
			S("c_alias", "赋值让两个名字指向同一个列表"),
			N("c_effect"), N("c_copy"), N("m_independent"), N("m_copy_on_assign"),
		],
		ordinary: "partial",
		verdict: "partial_understanding",
		rationale: "说出了别名关系，但没有说明修改可见，也没给验证方法；认知证据只够部分理解。",
	},
	{
		id: "incorrect_misconception_present",
		family: "output",
		answer: "输出是 [1, 2]。赋值会复制出一个新列表，所以修改 b 不会影响 a。",
		criteria: [{ criterion_id: "c_output", judgment: "not_met" }],
		judgments: [
			N("c_alias"), N("c_effect"), N("c_copy"),
			S("m_independent", "修改 b 不会影响 a"),
			S("m_copy_on_assign", "赋值会复制出一个新列表"),
		],
		ordinary: "incorrect",
		verdict: "misconception_present",
		rationale: "输出错误，且错误原因正是目标误区。",
	},
	{
		id: "incorrect_insufficient_evidence",
		family: "output",
		answer: "输出是 [1, 2]，因为列表长度是 2。",
		criteria: [{ criterion_id: "c_output", judgment: "not_met" }],
		judgments: [N("c_alias"), N("c_effect"), N("c_copy"), N("m_independent"), N("m_copy_on_assign")],
		ordinary: "incorrect",
		verdict: "insufficient_evidence",
		rationale: "答错，但错因与赋值语义无关，没有暴露目标误区的证据。",
	},
	{
		id: "correct_correct_understanding",
		family: "explain",
		answer: "输出 [1, 2, 3]。赋值让两个名字指向同一个列表，所以修改其中一个会影响另一个。可以用 id(a) == id(b) 验证。",
		criteria: [
			{ criterion_id: "c_output", judgment: "met" },
			{ criterion_id: "c_reason", judgment: "met" },
			{ criterion_id: "c_check", judgment: "met" },
		],
		judgments: [
			S("c_alias", "赋值让两个名字指向同一个列表"),
			S("c_effect", "修改其中一个会影响另一个"),
			N("c_copy"), N("m_independent"), N("m_copy_on_assign"),
		],
		ordinary: "correct",
		verdict: "correct_understanding",
		rationale: "rubric 全部满足，认知证据也足以确认正确理解。",
	},
];

function questionDeps(env: Env, family: "output" | "explain"): QuestionServiceDeps {
	return {
		learningRecordStore: env.store,
		l2DataDir: join(env.dataDir, "l2"),
		l2Enabled: false,
		search: null,
		complete: async () => {
			env.calls += 1;
			const text = JSON.stringify({ ...QUESTIONS[family], diagnostic_plan_proposal: PROPOSAL });
			env.prompts.push({ call: env.calls, kind: "generation", prompt: "" });
			env.replies.push({ call: env.calls, text });
			return { status: "ok", text, model: MODEL };
		},
		currentModel: () => MODEL,
		sessionExists: () => true,
		now: () => new Date("2026-11-02T00:00:00.000Z"),
		validateRequest: async (): Promise<QuestionRequestGate> => ({ ok: true, repairTarget: TARGET, repairOfferId: env.offerId }),
	};
}

function answerDeps(env: Env, item: DualCase): AnswerServiceDeps {
	const complete: ModelCompletion = async (request): Promise<ModelCompletionOutcome> => {
		env.calls += 1;
		env.prompts.push({ call: env.calls, kind: "scoring", prompt: request.prompt });
		const text = JSON.stringify({
			result: item.ordinary,
			feedback: "反馈。",
			criteria: item.criteria.map((entry) => ({ ...entry, explanation: "说明" })),
			diagnostic_observations: { judgments: rawOf(item.judgments) },
		});
		env.replies.push({ call: env.calls, text });
		return { status: "ok", text, model: MODEL };
	};
	return {
		learningRecordStore: env.store,
		complete,
		processRunId: "run_b2b3",
		maxEvaluationAttempts: 3,
		sessionExists: () => true,
		learnerDataDir: join(env.dataDir, "learner"),
		now: () => new Date("2026-11-02T00:00:00.000Z"),
	};
}

async function experimentDual(): Promise<Array<Record<string, unknown>>> {
	const rows: Array<Record<string, unknown>> = [];
	for (const item of DUAL) {
		const env = await makeEnv(item.id);
		const generated = await generateAndCommitQuestion(
			questionDeps(env, item.family),
			"s1.jsonl",
			parseQuestionRequest({
				concept: "Python 对象引用",
				concept_id: "concept_assign",
				request_id: `req_${item.id}`,
				expected_revision: 1,
				allow_model_fallback: true,
				intent: "misconception_verification",
				repair_offer_id: env.offerId,
			}),
		);
		if (!generated.ok) throw new Error(`generation failed: ${generated.error}`);
		const saved = await saveAnswer(answerDeps(env, item), "s1.jsonl", {
			attempt_id: `att_${item.id}`,
			question_id: generated.question.question_id,
			question_version: generated.question.question_version,
			expected_revision: generated.record.checkpoint.revision,
			answer: item.answer,
		});
		if (!saved.ok) throw new Error(`save failed: ${saved.error}`);
		const evaluated = await evaluateAttempt(answerDeps(env, item), "s1.jsonl", `att_${item.id}`, saved.record.checkpoint.revision);
		if (!evaluated.ok) throw new Error(`evaluate failed: ${evaluated.error}`);
		const record = (await env.store.get("s1.jsonl"))!;
		await writeJson(DIRS.questions, `${item.id}.frozen.json`, record.questions[0]);
		await writeJson(DIRS.attempts, `${item.id}.attempt.json`, record.attempts[0]);
		await writeJson(DIRS.assessments, `${item.id}.assessment.json`, evaluated.assessment);
		await writeJson(DIRS.inputs, `${item.id}-calls.json`, env.prompts);
		await writeJson(DIRS.outputs, `${item.id}-replies.json`, env.replies);
		rows.push({
			id: item.id,
			family: item.family,
			answer: item.answer,
			rationale: item.rationale,
			ordinary_expected: item.ordinary,
			ordinary_actual: evaluated.assessment!.result,
			verdict_expected: item.verdict,
			verdict_actual: evaluated.assessment!.diagnosis?.verdict,
			pass: evaluated.assessment!.result === item.ordinary
				&& evaluated.assessment!.diagnosis?.verdict === item.verdict,
			provider_calls: env.calls,
		});
	}
	return rows;
}

async function main(): Promise<void> {
	for (const dir of Object.values(DIRS)) await mkdir(dir, { recursive: true });
	try {
		const semantic = experimentSemantic();
		await writeJson(DIRS.semantic, "M01-M08.json", semantic);
		const dual = await experimentDual();
		await writeJson(DIRS.dual, "combinations.json", dual);
		const summary = {
			semantic_pass: semantic.filter((row) => row.pass).length,
			semantic_total: semantic.length,
			dual_pass: dual.filter((row) => row.pass).length,
			dual_total: dual.length,
		};
		await writeJson(OUT, "phase-zero/summary.json", summary);
		console.log(JSON.stringify(summary, null, 2));
	} finally {
		await closeAll();
	}
}

await main();

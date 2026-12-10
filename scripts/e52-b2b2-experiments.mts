/**
 * E5.2-B2-B2 — deterministic acceptance experiments.
 *
 * 1. Semantic fixtures M01–M08: each answer, indicator set and observation is
 *    written so the quote actually supports the judgment (no "injected" quote
 *    used as if it were a real contradiction). M08 is the known D17-2 limit.
 * 2. Cross-domain: Python / conditional probability / English, four verdicts
 *    each, with domain-specific plans and answers.
 * 3. Dual-track combinations: ordinary result × diagnosis verdict.
 * 4. Provider call counting for the normal path, replay and a divergent snapshot.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b2-experiments.mts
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
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B2", "assets");
const DIRS = {
	semantic: join(OUT, "semantic-fixtures"),
	contract: join(OUT, "contract-tests"),
	providerInput: join(OUT, "provider-input"),
	providerOutput: join(OUT, "provider-output"),
	questions: join(OUT, "question-snapshots"),
	attempts: join(OUT, "attempt-snapshots"),
	assessments: join(OUT, "assessment-snapshots"),
	http: join(OUT, "http-tests"),
	endToEnd: join(OUT, "end-to-end"),
};

const MODEL: LearningModelIdentity = {
	provider_id: "fixture",
	model_id: "dummy",
	model_version: null,
	version_source: "unavailable",
};

const ANSWER = "赋值只是让另一个名字指向同一个对象，修改其中一个会影响另一个；复制会创建新的对象。";

const TARGET: MisconceptionRepairTarget = {
	target_version: 1,
	misconception_id: "misc_b2b2",
	concept_id: "concept_assign",
	course_id: "course_python",
	description: "认为赋值会创建与原对象完全独立的副本",
	profile_version: 3,
	confirmed_at: "2026-11-02T00:00:00.000Z",
	source: "learner_selected",
};

const QUESTION = {
	prompt: "请解释 Python 中赋值与复制的区别，并说明修改其中一个名字会影响另一个吗。",
	kind: "application" as const,
	reference_answer: "赋值绑定名字到同一对象，修改一个会影响另一个；复制创建新对象。",
	rubric: [{ criterion_id: "c1", description: "指出赋值不复制对象", weight: 1 }],
	hints: ["想想两个名字指向什么"],
};

async function writeJson(dir: string, name: string, value: unknown): Promise<void> {
	await writeFile(join(dir, name), JSON.stringify(value, null, 2) + "\n", "utf-8");
}

function log(label: string, rows: unknown): void {
	console.log(`\n=== ${label}`);
	console.log(JSON.stringify(rows, null, 2).slice(0, 5000));
}

// ---------------------------------------------------------------------------
// Plans: one per semantic fixture family
// ---------------------------------------------------------------------------

const PLAN_ASSIGN: MisconceptionDiagnosticPlan = {
	diagnostic_version: "d1",
	misconception_id: "misc_assign",
	target_description_snapshot: "认为赋值会创建独立副本",
	question_id: "q_assign",
	question_version: "1",
	question_kind: "application",
	correct_understanding_indicators: [
		{ indicator_id: "c_alias", side: "correct_understanding", description: "说明赋值让两个名字指向同一个对象" },
		{ indicator_id: "c_effect", side: "correct_understanding", description: "说明修改其中一个会影响另一个" },
		{ indicator_id: "c_copy", side: "correct_understanding", description: "说明复制会创建新对象" },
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

type J = { id: string; j: "supported" | "contradicted" | "not_observed"; f?: "verbatim_quote" | "semantic_paraphrase" | "model_inference" | "not_observed"; q?: string };

const N = (id: string): J => ({ id, j: "not_observed" });
const S = (id: string, q: string): J => ({ id, j: "supported", q });

const rawOf = (judgments: J[]) => judgments.map(({ id, j, f, q }) => ({
	indicator_id: id,
	judgment: j,
	form: f ?? (j === "not_observed" ? "not_observed" : "verbatim_quote"),
	...(q ? { quote: q } : {}),
}));

function run(plan: MisconceptionDiagnosticPlan, answer: string, judgments: J[]) {
	const result = evaluateDiagnosis({ plan, answer, raw: rawOf(judgments) });
	return result.ok
		? { ok: true as const, verdict: result.outcome.verdict, basis: result.outcome.basis, path: result.outcome.path }
		: { ok: false as const, code: result.code, detail: result.detail };
}

// ---------------------------------------------------------------------------
// 1. M01–M08 semantic fixtures
// ---------------------------------------------------------------------------

const M_ANSWER = {
	full: "赋值只是让另一个名字指向同一个对象，修改其中一个会影响另一个。所以 a 和 b 指向同一个对象，不是独立副本。",
	partial: "赋值会让两个名字指向同一个对象，所以修改其中一个会影响另一个；不过复制这部分我还不太确定。",
	misconception: "赋值会复制出一份新对象，所以修改其中一个不会影响另一个，两个变量互不影响。",
	unrelated: "列表推导式可以用来生成新的列表，例如 [x * 2 for x in range(3)]。",
	alternative: "可以用 id(a) == id(b) 来验证两个名字指向同一个对象；也可以说它们是同一对象的两个别名。",
	reversed: "赋值会让两个名字指向同一个对象，所以修改其中一个会影响另一个。",
};

async function experimentSemantic(): Promise<void> {
	const cases: Array<{ id: string; answer: string; judgments: J[]; expected: string; note?: string }> = [
		{
			id: "M01",
			answer: M_ANSWER.full,
			judgments: [
				S("c_alias", "赋值只是让另一个名字指向同一个对象"),
				S("c_effect", "修改其中一个会影响另一个"),
				S("c_copy", "不是独立副本"),
				N("m_independent"),
				N("m_copy_on_assign"),
			],
			expected: "correct_understanding",
		},
		{
			id: "M02",
			answer: M_ANSWER.misconception,
			judgments: [
				N("c_alias"), N("c_effect"), N("c_copy"),
				S("m_independent", "修改其中一个不会影响另一个"),
				S("m_copy_on_assign", "赋值会复制出一份新对象"),
			],
			expected: "misconception_present",
		},
		{
			id: "M03",
			answer: M_ANSWER.partial,
			judgments: [
				S("c_alias", "赋值会让两个名字指向同一个对象"),
				N("c_effect"),
				N("c_copy"),
				N("m_independent"),
				N("m_copy_on_assign"),
			],
			expected: "partial_understanding",
			note: "只满足一个必要组（g_effect 未成立），有正确侧合格证据，无反向证据。",
		},
		{
			id: "M04",
			answer: M_ANSWER.unrelated,
			judgments: [N("c_alias"), N("c_effect"), N("c_copy"), N("m_independent"), N("m_copy_on_assign")],
			expected: "insufficient_evidence",
		},
		{
			id: "M05",
			answer: M_ANSWER.misconception,
			judgments: [
				S("c_alias", "赋值只是让另一个名字指向同一个对象"),
				S("c_effect", "修改其中一个会影响另一个"),
				N("c_copy"),
				S("m_independent", "修改其中一个不会影响另一个"),
				S("m_copy_on_assign", "赋值会复制出一份新对象"),
			],
			expected: "misconception_present",
		},
		{
			id: "M06",
			answer: M_ANSWER.full,
			judgments: [
				S("c_alias", "赋值只是让另一个名字指向同一个对象"),
				S("c_effect", "修改其中一个会影响另一个"),
				N("c_copy"),
				S("m_independent", "不是独立副本"),
				N("m_copy_on_assign"),
			],
			expected: "partial_understanding",
			note: "关键组只满足一半：qualified supported 存在但组未成立。",
		},
		{
			id: "M07",
			answer: M_ANSWER.alternative,
			judgments: [
				S("c_alias", "可以用 id(a) == id(b) 来验证两个名字指向同一个对象"),
				S("c_effect", "它们是同一对象的两个别名"),
				N("c_copy"),
				N("m_independent"),
				N("m_copy_on_assign"),
			],
			expected: "correct_understanding",
			note: "合理替代表达：没有使用 c_copy 的措辞，不等于否认复制语义。",
		},
		{
			id: "M08",
			answer: M_ANSWER.reversed,
			judgments: [
				// The model reads the true quote as supporting the misconception.
				S("c_alias", "赋值会让两个名字指向同一个对象"),
				S("c_effect", "修改其中一个会影响另一个"),
				N("c_copy"),
				S("m_independent", "修改其中一个会影响另一个"),
				N("m_copy_on_assign"),
			],
			expected: "partial_understanding",
			note: "D17-2：服务端只验证引文是当前作答的子串，无法发现模型把语义方向读反。结果按模型观察保守推导。",
		},
	];

	const rows = cases.map((item) => {
		const result = run(PLAN_ASSIGN, item.answer, item.judgments);
		return {
			id: item.id,
			answer: item.answer,
			observations: rawOf(item.judgments),
			expected: item.expected,
			actual: result.ok ? result.verdict : `REJECTED:${result.code}`,
			pass: result.ok && result.verdict === item.expected,
			basis: result.ok ? result.basis : undefined,
			path: result.path,
			...(item.note ? { note: item.note } : {}),
		};
	});
	await writeJson(DIRS.semantic, "M01-M08.json", rows);
	log("SEMANTIC", rows.map((row) => `${row.id} ${row.actual} ${row.pass ? "PASS" : "FAIL"}`));
}

// ---------------------------------------------------------------------------
// 2. Cross-domain: three domains × four verdicts
// ---------------------------------------------------------------------------

interface DomainCase {
	domain: string;
	concept: string;
	question: { prompt: string; kind: "application"; reference_answer: string; rubric: Array<{ criterion_id: string; description: string; weight: number }>; hints: string[] };
	correct: Array<{ indicator_id: string; description: string }>;
	misconception: Array<{ indicator_id: string; description: string }>;
	groups: Array<{ group_id: string; purpose: string; indicator_ids: string[]; matching: "any" | "all" }>;
	cases: Array<{ verdict: string; answer: string; judgments: J[] }>;
}

const DOMAINS: DomainCase[] = [
	{
		domain: "python",
		concept: "Python 浅拷贝",
		question: {
			prompt: "a = [[1, 2], [3, 4]]; b = a.copy(); b[0].append(5); print(a) 输出什么？为什么？",
			kind: "application",
			reference_answer: "输出 [[1, 2, 5], [3, 4]]：a.copy() 只复制最外层，b[0] 与 a[0] 是同一个内层列表。",
			rubric: [
				{ criterion_id: "c1", description: "指出外层是新列表", weight: 1 },
				{ criterion_id: "c2", description: "指出内层共享", weight: 2 },
			],
			hints: ["想想 a.copy() 复制到哪一层"],
		},
		correct: [
			{ indicator_id: "c_outer", description: "说明外层是新列表对象" },
			{ indicator_id: "c_inner", description: "说明内层列表被共享" },
		],
		misconception: [
			{ indicator_id: "m_recursive", description: "认为浅拷贝递归复制了内层" },
			{ indicator_id: "m_no_effect", description: "据此认为修改互不影响" },
		],
		groups: [
			{ group_id: "g_outer", purpose: "required_correct_understanding", indicator_ids: ["c_outer"], matching: "any" },
			{ group_id: "g_inner", purpose: "required_correct_understanding", indicator_ids: ["c_inner"], matching: "any" },
			{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_recursive", "m_no_effect"], matching: "all" },
		],
		cases: [
			{
				verdict: "correct_understanding",
				answer: "输出 [[1, 2, 5], [3, 4]]。外层是新的列表对象；内层是同一个列表，所以修改 b[0] 会影响 a。",
				judgments: [
					S("c_outer", "外层是新的列表对象"),
					S("c_inner", "内层是同一个列表"),
					N("m_recursive"), N("m_no_effect"),
				],
			},
			{
				verdict: "misconception_present",
				answer: "输出 [[1, 2], [3, 4]]。浅拷贝会递归复制所有嵌套对象，内层也被复制，所以修改互不影响。",
				judgments: [
					N("c_outer"), N("c_inner"),
					S("m_recursive", "浅拷贝会递归复制所有嵌套对象"),
					S("m_no_effect", "修改互不影响"),
				],
			},
			{
				verdict: "partial_understanding",
				answer: "输出 [[1, 2, 5], [3, 4]]。外层是新的列表对象；内层我不确定，可能也被复制了。",
				judgments: [
					S("c_outer", "外层是新的列表对象"),
					N("c_inner"),
					S("m_recursive", "内层我不确定，可能也被复制了"),
					N("m_no_effect"),
				],
			},
			{
				verdict: "insufficient_evidence",
				answer: "列表可以嵌套，也可以用 for 循环遍历。",
				judgments: [N("c_outer"), N("c_inner"), N("m_recursive"), N("m_no_effect")],
			},
		],
	},
	{
		domain: "probability",
		concept: "条件概率方向",
		question: {
			prompt: "已知 P(下雨)=0.3，P(地湿)=0.5，P(地湿|下雨)=0.9。求 P(下雨|地湿)，并说明用的是哪个条件概率。",
			kind: "application",
			reference_answer: "P(下雨|地湿) = 0.9 × 0.3 / 0.5 = 0.54，用的是 P(地湿|下雨)。",
			rubric: [
				{ criterion_id: "c1", description: "识别已知的是 P(A|B)", weight: 2 },
				{ criterion_id: "c2", description: "结果 0.54", weight: 1 },
			],
			hints: ["题目给的是「下雨时地湿」"],
		},
		correct: [
			{ indicator_id: "c_direction", description: "区分 P(A|B) 与 P(B|A)" },
			{ indicator_id: "c_value", description: "结果为 0.54" },
		],
		misconception: [
			{ indicator_id: "m_equal", description: "认为 P(A|B) 与 P(B|A) 相等" },
			{ indicator_id: "m_swap", description: "直接把 0.9 当作答案" },
		],
		groups: [
			{ group_id: "g_direction", purpose: "required_correct_understanding", indicator_ids: ["c_direction"], matching: "any" },
			{ group_id: "g_value", purpose: "required_correct_understanding", indicator_ids: ["c_value"], matching: "any" },
			{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_equal", "m_swap"], matching: "all" },
		],
		cases: [
			{
				verdict: "correct_understanding",
				answer: "用贝叶斯公式：P(下雨|地湿) = P(地湿|下雨)P(下雨)/P(地湿) = 0.9×0.3/0.5 = 0.54。已知的是 P(地湿|下雨)，方向不能反。",
				judgments: [
					S("c_direction", "方向不能反"),
					S("c_value", "0.9×0.3/0.5 = 0.54"),
					N("m_equal"), N("m_swap"),
				],
			},
			{
				verdict: "misconception_present",
				answer: "两个条件概率相等，所以 P(下雨|地湿) 就是 0.9。",
				judgments: [
					N("c_direction"), N("c_value"),
					S("m_equal", "两个条件概率相等"),
					S("m_swap", "就是 0.9"),
				],
			},
			{
				verdict: "partial_understanding",
				answer: "我知道要用贝叶斯公式，方向不能反；具体数值我算错了，可能是 0.6。",
				judgments: [
					S("c_direction", "方向不能反"),
					N("c_value"),
					N("m_equal"), N("m_swap"),
				],
			},
			{
				verdict: "insufficient_evidence",
				answer: "概率是介于 0 和 1 之间的数。",
				judgments: [N("c_direction"), N("c_value"), N("m_equal"), N("m_swap")],
			},
		],
	},
	{
		domain: "english",
		concept: "英语一般过去时与现在完成时",
		question: {
			prompt: "选择最合适的时态并说明理由：\"I ___ (live) in Beijing for ten years, and I still do.\"",
			kind: "application",
			reference_answer: "have lived：现在完成时表示从过去持续到现在，与 and I still do 一致。",
			rubric: [
				{ criterion_id: "c1", description: "选择 have lived", weight: 1 },
				{ criterion_id: "c2", description: "说明持续到现在", weight: 2 },
			],
			hints: ["句尾的 and I still do 说明了什么？"],
		},
		correct: [
			{ indicator_id: "c_form", description: "选择现在完成时" },
			{ indicator_id: "c_duration", description: "说明持续到现在" },
		],
		misconception: [
			{ indicator_id: "m_interchange", description: "认为两种时态可无条件互换" },
			{ indicator_id: "m_past", description: "选择一般过去时并认为意思相同" },
		],
		groups: [
			{ group_id: "g_form", purpose: "required_correct_understanding", indicator_ids: ["c_form"], matching: "any" },
			{ group_id: "g_duration", purpose: "required_correct_understanding", indicator_ids: ["c_duration"], matching: "any" },
			{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_interchange", "m_past"], matching: "all" },
		],
		cases: [
			{
				verdict: "correct_understanding",
				answer: "have lived。现在完成时表示从过去持续到现在，和 and I still do 一致。",
				judgments: [
					S("c_form", "have lived"),
					S("c_duration", "从过去持续到现在"),
					N("m_interchange"), N("m_past"),
				],
			},
			{
				verdict: "misconception_present",
				answer: "lived。两种时态可以无条件互换，意思一样。",
				judgments: [
					N("c_form"), N("c_duration"),
					S("m_interchange", "两种时态可以无条件互换"),
					S("m_past", "lived"),
				],
			},
			{
				verdict: "partial_understanding",
				answer: "have lived，因为表示持续。不过我觉得换成 lived 也差不多。",
				judgments: [
					S("c_form", "have lived"),
					N("c_duration"),
					S("m_interchange", "换成 lived 也差不多"),
					N("m_past"),
				],
			},
			{
				verdict: "insufficient_evidence",
				answer: "英语动词有时态变化。",
				judgments: [N("c_form"), N("c_duration"), N("m_interchange"), N("m_past")],
			},
		],
	},
];

function domainPlan(spec: DomainCase): MisconceptionDiagnosticPlan {
	return {
		diagnostic_version: "d1",
		misconception_id: `misc_${spec.domain}`,
		target_description_snapshot: spec.misconception[0].description,
		question_id: `q_${spec.domain}`,
		question_version: "1",
		question_kind: "application",
		correct_understanding_indicators: spec.correct.map((item) => ({ ...item, side: "correct_understanding" as const })),
		misconception_indicators: spec.misconception.map((item) => ({ ...item, side: "misconception" as const })),
		evidence_groups: spec.groups,
	};
}

async function experimentCrossDomain(): Promise<void> {
	const rows: Array<Record<string, unknown>> = [];
	for (const spec of DOMAINS) {
		const plan = domainPlan(spec);
		for (const item of spec.cases) {
			const result = run(plan, item.answer, item.judgments);
			rows.push({
				domain: spec.domain,
				verdict_expected: item.verdict,
				verdict_actual: result.ok ? result.verdict : `REJECTED:${result.code}`,
				pass: result.ok && result.verdict === item.verdict,
				answer: item.answer,
				observations: rawOf(item.judgments),
				basis: result.ok ? result.basis : undefined,
			});
		}
	}
	await writeJson(DIRS.contract, "cross-domain.json", rows);
	log("CROSS-DOMAIN", rows.map((row) => `${row.domain}/${row.verdict_expected} ${row.verdict_actual} ${row.pass ? "PASS" : "FAIL"}`));
}

// ---------------------------------------------------------------------------
// 3/4. Service-level dual-track + provider counting
// ---------------------------------------------------------------------------

interface Env {
	dataDir: string;
	meta: SessionMetaStore;
	store: LearningRecordStore;
	offerId: string;
	prompts: Array<{ call: number; kind: "generation" | "scoring"; prompt: string }>;
	replies: Array<{ call: number; text: string }>;
	calls: number;
}

const envs: Env[] = [];

async function makeEnv(label: string): Promise<Env> {
	const dataDir = await mkdtemp(join(tmpdir(), `inno-b2b2-${label}-`));
	const meta = new SessionMetaStore({ dataDir });
	const store = new LearningRecordStore({ dataDir, metaStore: meta, now: () => new Date("2026-11-02T00:00:00.000Z") });
	await store.create("s1.jsonl");
	await store.beginTeachingTarget("s1.jsonl", { executionId: "exec_b2b2", target: TARGET });
	await store.completeTeachingTarget("s1.jsonl", "exec_b2b2");
	const offer = (await store.get("s1.jsonl"))!.teaching_offer!;
	await store.setPendingRepairTarget("s1.jsonl", offer);
	const env: Env = { dataDir, meta, store, offerId: offer.offer_id, prompts: [], replies: [], calls: 0 };
	envs.push(env);
	return env;
}

async function closeAll(): Promise<void> {
	for (const env of envs) {
		await env.store.close();
		await env.meta.close();
		const real = await realpath(env.dataDir);
		if (dirname(real) !== resolve(tmpdir()) || !basename(real).startsWith("inno-b2b2-")) {
			throw new Error(`refusing to remove ${real}`);
		}
		await rm(real, { recursive: true, force: true });
	}
}

const PROPOSAL = {
	correct_understanding_indicators: PLAN_ASSIGN.correct_understanding_indicators,
	misconception_indicators: PLAN_ASSIGN.misconception_indicators,
	evidence_groups: PLAN_ASSIGN.evidence_groups,
};

function questionDeps(env: Env): QuestionServiceDeps {
	return {
		learningRecordStore: env.store,
		l2DataDir: join(env.dataDir, "l2"),
		l2Enabled: false,
		search: null,
		complete: async (request) => {
			env.calls += 1;
			env.prompts.push({ call: env.calls, kind: "generation", prompt: request.prompt });
			const text = JSON.stringify({ ...QUESTION, diagnostic_plan_proposal: PROPOSAL });
			env.replies.push({ call: env.calls, text });
			return { status: "ok", text, model: MODEL };
		},
		currentModel: () => MODEL,
		sessionExists: () => true,
		now: () => new Date("2026-11-02T00:00:00.000Z"),
		validateRequest: async (): Promise<QuestionRequestGate> => ({ ok: true, repairTarget: TARGET, repairOfferId: env.offerId }),
	};
}

function answerDeps(env: Env, result: string, judgments: unknown[]): AnswerServiceDeps {
	const complete: ModelCompletion = async (request): Promise<ModelCompletionOutcome> => {
		env.calls += 1;
		env.prompts.push({ call: env.calls, kind: "scoring", prompt: request.prompt });
		const text = JSON.stringify({
			result,
			feedback: "反馈。",
			criteria: [{ criterion_id: "c1", judgment: result === "correct" ? "met" : result === "incorrect" ? "not_met" : "partially_met", explanation: "说明" }],
			diagnostic_observations: { judgments },
		});
		env.replies.push({ call: env.calls, text });
		return { status: "ok", text, model: MODEL };
	};
	return {
		learningRecordStore: env.store,
		complete,
		processRunId: "run_b2b2",
		maxEvaluationAttempts: 3,
		sessionExists: () => true,
		now: () => new Date("2026-11-02T00:00:00.000Z"),
	};
}

const judgmentsFor = (verdict: string): J[] => {
	switch (verdict) {
		case "correct_understanding":
			return [
				S("c_alias", "赋值只是让另一个名字指向同一个对象"),
				S("c_effect", "修改其中一个会影响另一个"),
				S("c_copy", "复制会创建新的对象"),
				N("m_independent"), N("m_copy_on_assign"),
			];
		case "misconception_present":
			return [
				N("c_alias"), N("c_effect"), N("c_copy"),
				S("m_independent", "赋值会复制出一份新对象"),
				S("m_copy_on_assign", "赋值会复制出一份新对象"),
			];
		case "partial_understanding":
			return [
				S("c_alias", "赋值只是让另一个名字指向同一个对象"),
				S("c_effect", "修改其中一个会影响另一个"),
				N("c_copy"),
				S("m_independent", "修改其中一个会影响另一个"),
				N("m_copy_on_assign"),
			];
		default:
			return [N("c_alias"), N("c_effect"), N("c_copy"), N("m_independent"), N("m_copy_on_assign")];
	}
};

const DUAL_COMBINATIONS: Array<{ ordinary: "correct" | "partial" | "incorrect"; verdict: string }> = [
	{ ordinary: "correct", verdict: "correct_understanding" },
	{ ordinary: "correct", verdict: "misconception_present" },
	{ ordinary: "correct", verdict: "insufficient_evidence" },
	{ ordinary: "partial", verdict: "correct_understanding" },
	{ ordinary: "partial", verdict: "partial_understanding" },
	{ ordinary: "incorrect", verdict: "misconception_present" },
	{ ordinary: "incorrect", verdict: "insufficient_evidence" },
];

async function cycle(env: Env, tag: string, result: string, verdict: string, answer: string) {
	const generated = await generateAndCommitQuestion(
		questionDeps(env),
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
	if (!generated.ok) throw new Error(`generation failed: ${generated.error}`);
	const attemptId = `att_${tag}`;
	const saved = await saveAnswer(answerDeps(env, result, rawOf(judgmentsFor(verdict))), "s1.jsonl", {
		attempt_id: attemptId,
		question_id: generated.question.question_id,
		question_version: generated.question.question_version,
		expected_revision: generated.record.checkpoint.revision,
		answer,
	});
	if (!saved.ok) throw new Error(`save failed: ${saved.error}`);
	const evaluated = await evaluateAttempt(answerDeps(env, result, rawOf(judgmentsFor(verdict))), "s1.jsonl", attemptId, saved.record.checkpoint.revision);
	if (!evaluated.ok) throw new Error(`evaluate failed: ${evaluated.error}`);
	return { generated, evaluated, attemptId };
}

async function experimentDualTrack(): Promise<void> {
	const rows: Array<Record<string, unknown>> = [];
	const allPrompts: Array<Record<string, unknown>> = [];
	const allReplies: Array<Record<string, unknown>> = [];
	for (const item of DUAL_COMBINATIONS) {
		const tag = `${item.ordinary}_${item.verdict}`;
		const env = await makeEnv(`dual-${tag}`);
		const answer = item.verdict === "misconception_present"
			? "赋值会复制出一份新对象，所以修改其中一个不会影响另一个，两个变量互不影响。"
			: item.verdict === "insufficient_evidence"
				? "列表推导式可以用来生成新的列表。"
				: ANSWER;
		const result = await cycle(env, tag, item.ordinary, item.verdict, answer);
		const assessment = result.evaluated.assessment;
		const record = (await env.store.get("s1.jsonl"))!;
		const question = record.questions[0]!;
		const attempt = record.attempts[0]!;
		await writeJson(DIRS.questions, `${tag}.frozen.json`, question);
		await writeJson(DIRS.attempts, `${tag}.attempt.json`, attempt);
		await writeJson(DIRS.assessments, `${tag}.assessment.json`, assessment);
		await writeJson(DIRS.providerInput, `${tag}-calls.json`, env.prompts);
		for (const prompt of env.prompts) {
			await writeFile(join(DIRS.providerInput, `${tag}-call${String(prompt.call).padStart(2, "0")}-${prompt.kind}.prompt.txt`), prompt.prompt, "utf-8");
		}
		await writeJson(DIRS.providerOutput, `${tag}-replies.json`, env.replies);
		allPrompts.push(...env.prompts.map((prompt) => ({ case: tag, ...prompt })));
		allReplies.push(...env.replies.map((reply) => ({ case: tag, ...reply })));
		rows.push({
			id: tag,
			ordinary_expected: item.ordinary,
			ordinary_actual: assessment.result,
			verdict_expected: item.verdict,
			verdict_actual: assessment.diagnosis?.verdict,
			pass: assessment.result === item.ordinary && assessment.diagnosis?.verdict === item.verdict,
			provider_calls: env.calls,
			score: assessment.score,
		});
	}
	await writeJson(DIRS.http, "dual-track.json", rows);
	await writeJson(DIRS.providerInput, "all-calls.json", allPrompts);
	await writeJson(DIRS.providerOutput, "all-replies.json", allReplies);
	log("DUAL", rows.map((row) => `${row.id} ${row.ordinary_actual}/${row.verdict_actual} ${row.pass ? "PASS" : "FAIL"} calls=${row.provider_calls}`));
}

// ---------------------------------------------------------------------------
// 5. Provider counting: normal, replay, divergent snapshot
// ---------------------------------------------------------------------------

async function experimentProviderCounts(): Promise<void> {
	const env = await makeEnv("counts");
	const result = await cycle(env, "counts", "correct", "correct_understanding", ANSWER);
	const normalCalls = env.calls;
	const record = (await env.store.get("s1.jsonl"))!;
	const replayBefore = env.calls;
	const replay = await evaluateAttempt(
		answerDeps(env, "correct", rawOf(judgmentsFor("correct_understanding"))),
		"s1.jsonl",
		result.attemptId,
		record.checkpoint.revision,
	);
	const replayCalls = env.calls - replayBefore;

	const rows = [
		{ id: "normal", generation: 1, scoring: normalCalls - 1, total: normalCalls },
		{ id: "replay", replayed: replay.ok ? replay.replayed : false, scoring_calls: replayCalls },
	];
	await writeJson(DIRS.http, "provider-counts.json", rows);
	log("COUNTS", rows);
}

async function main(): Promise<void> {
	for (const dir of Object.values(DIRS)) await mkdir(dir, { recursive: true });
	try {
		await experimentSemantic();
		await experimentCrossDomain();
		await experimentDualTrack();
		await experimentProviderCounts();
	} finally {
		await closeAll();
	}
	await writeJson(OUT, "summary.json", {
		generated_at: new Date().toISOString(),
		note: "确定性 fixture 实验：证明工程接线与判定规则，不证明真实模型能力。",
	});
	console.log(`\nassets written to ${OUT}`);
}

await main();

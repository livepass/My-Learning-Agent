/**
 * E5.2-B2-A1 确定性 fixture。
 *
 * 所有作答均为本轮人工构造的合成文本，不使用真实学习者数据。
 * 误区身份按仓库现有算法（`createMisconceptionId`）计算，可复算：
 *   misc_v2_<sha256(JSON.stringify(["misconception-v2", concept_id, canonical]))[:32]>
 */

import { createHash } from "node:crypto";
import type {
	AttemptView,
	DiagnosticPlan,
	RawModelOutput,
} from "./diagnostic-core.mts";

export function canonicalize(value: string): string {
	return value.normalize("NFC").replace(/\s+/gu, " ").trim();
}

export function createMisconceptionId(conceptId: string, description: string): string {
	const payload = JSON.stringify([
		"misconception-v2",
		conceptId.trim(),
		canonicalize(description),
	]);
	const digest = createHash("sha256").update(payload, "utf8").digest("hex");
	return `misc_v2_${digest.slice(0, 32)}`;
}

export function sha256(value: string): string {
	return createHash("sha256").update(value, "utf8").digest("hex");
}

export function attempt(id: string, answer: string): AttemptView {
	return { attempt_id: id, answer, answer_sha256: sha256(answer) };
}

// ---------------------------------------------------------------------------
// 环境：Python 浅拷贝。同一知识点、同一课程、两个独立误区身份。
// ---------------------------------------------------------------------------

export const PY_CONCEPT_ID = "concept_352e7e7feaf0";
export const PY_COURSE_ID = "course_2c9efb9f";
export const PY_QUESTION_ID = "q_py_shallow_copy_001";
export const PY_QUESTION_VERSION = "qv1";

export const M1_DESCRIPTION = "认为 Python 浅拷贝会递归复制所有嵌套对象";
export const M2_DESCRIPTION = "认为赋值操作会自动创建完全独立的对象副本";

export const M1_ID = createMisconceptionId(PY_CONCEPT_ID, M1_DESCRIPTION);
export const M2_ID = createMisconceptionId(PY_CONCEPT_ID, M2_DESCRIPTION);

/**
 * M1 计划。
 *
 * 设计说明（对应规范 T03 §5.1）：
 *   - C1/C2 是**必要**正确理解证据，二者都必须满足，且分别成组：
 *     只解释外层独立（C1）不足以确认理解，必须同时说明内层共享（C2）。
 *   - C3（正确预测修改结果）是**辅助**证据：它可能靠背结论得到，
 *     不能单独构成正确理解，只在不足以判定时提供“有进展”信号。
 *   - M1（明确认为内层也被复制）是**关键**误区表现，单独即可判定。
 *   - M2（由“对象独立”假设推出错误结果）只是**辅助**误区证据，
 *     可能来自其他错误（例如把赋值当浅拷贝），因此不进入 signature 组，
 *     只作为记录在案的观察。这正是“不把其他错误归因于指定误区”的结构保障。
 */
export const PY_PLAN_M1: DiagnosticPlan = {
	diagnostic_version: "d1",
	misconception_id: M1_ID,
	question_id: PY_QUESTION_ID,
	question_version: PY_QUESTION_VERSION,
	question_kind: "application",
	correct_understanding_indicators: [
		{
			indicator_id: "c_outer",
			side: "correct_understanding",
			description: "说明浅拷贝只创建新的外层容器，a 与 b 是不同的外层列表对象",
		},
		{
			indicator_id: "c_inner",
			side: "correct_understanding",
			description: "说明内层列表对象仍被两个外层列表共享（不是新对象）",
		},
		{
			indicator_id: "c_predict",
			side: "correct_understanding",
			description: "正确预测修改 b 的内层元素会同时反映到 a",
		},
	],
	misconception_indicators: [
		{
			indicator_id: "m_recursive",
			side: "misconception",
			description: "明确认为浅拷贝把内层嵌套对象也复制成了独立副本",
		},
		{
			indicator_id: "m_derive",
			side: "misconception",
			description: "基于“内层也独立”的假设推导出修改 b 不会影响 a",
		},
	],
	evidence_groups: [
		{ group_id: "g_outer", purpose: "required_correct_understanding", indicator_ids: ["c_outer"], matching: "any" },
		{ group_id: "g_inner", purpose: "required_correct_understanding", indicator_ids: ["c_inner"], matching: "any" },
		{ group_id: "g_predict", purpose: "supporting_correct_understanding", indicator_ids: ["c_predict"], matching: "any" },
		{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_recursive"], matching: "any" },
	],
};

/**
 * M2 计划（同一知识点，独立身份）。
 *
 * M2 的错误是“赋值 = 独立副本”，与 M1 的“浅拷贝递归复制”不是同一条。
 * 因此它的必要正确证据是“赋值只增加一个名字”，关键表现是“认为改 b 不影响 a”。
 */
export const PY_PLAN_M2: DiagnosticPlan = {
	diagnostic_version: "d1",
	misconception_id: M2_ID,
	question_id: "q_py_assignment_001",
	question_version: "qv1",
	question_kind: "application",
	correct_understanding_indicators: [
		{
			indicator_id: "c2_alias",
			side: "correct_understanding",
			description: "说明赋值 b = a 只是给同一个列表对象再加一个名字",
		},
		{
			indicator_id: "c2_effect",
			side: "correct_understanding",
			description: "说明通过 b 修改元素会同时反映到 a",
		},
	],
	misconception_indicators: [
		{
			indicator_id: "m2_independent",
			side: "misconception",
			description: "明确认为 b = a 会创建一个完全独立的列表副本",
		},
		{
			indicator_id: "m2_no_effect",
			side: "misconception",
			description: "认为修改 b 不会影响 a，因为两者是独立对象",
		},
	],
	evidence_groups: [
		{ group_id: "g2_alias", purpose: "required_correct_understanding", indicator_ids: ["c2_alias"], matching: "any" },
		{ group_id: "g2_effect", purpose: "required_correct_understanding", indicator_ids: ["c2_effect"], matching: "any" },
		{ group_id: "g2_signature", purpose: "misconception_signature", indicator_ids: ["m2_independent"], matching: "any" },
	],
};

// ---------------------------------------------------------------------------
// 作答文本（合成）
// ---------------------------------------------------------------------------

export const ANSWERS = {
	/** 完整正确：外层独立 + 内层共享 + 正确预测。 */
	full_correct:
		"b = copy.copy(a) 只创建了一个新的外层列表，a 和 b 是两个不同的列表对象。但内层列表还是同一个对象，被 a 和 b 共享，所以改 b 里面的内层列表会同时出现在 a 里。",
	/** 只说明外层独立（D13 用）。 */
	outer_only:
		"b = copy.copy(a) 之后 b 是一个新的列表对象，和 a 不是同一个列表。",
	/** 外层正确 + 内层误区同时存在（D14 用）。 */
	correct_plus_misconception:
		"b 是一个新的外层列表，但是里面的内层列表也被一起复制了一份，所以改 b 的内层不会影响 a。",
	/** 明确否认误区，但没有给出机制（D15 用）。 */
	deny_only:
		"我知道浅拷贝不是深拷贝，内层对象不会被复制。",
	/** 只表达误区。 */
	misconception_only:
		"浅拷贝会把嵌套列表也复制一份，所以 b 里的内层列表是独立的。",
	/** D11：明确不知道。 */
	dont_know: "我不知道。",
	/** D12：完全无关。 */
	irrelevant: "我觉得今天的天气不错。",
	/** M2 的正确理解。 */
	m2_correct:
		"b = a 只是又给同一个列表加了一个名字，它们指向同一个对象，所以改 b 的元素 a 也会变。",
	/** M2 的误区。 */
	m2_misconception:
		"b = a 会复制一份完全独立的列表，所以改 b 不会影响 a。",
	/** 两边都不是。 */
	neither:
		"我不太确定，可能是列表和元组的区别吧。",
} as const;

// ---------------------------------------------------------------------------
// 模型原始输出（确定性 fixture，不是真实模型结果）
// ---------------------------------------------------------------------------

function obs(
	indicator_id: string,
	judgment: "supported" | "contradicted" | "not_observed",
	quote?: string,
): RawModelOutput["judgments"][number] {
	if (judgment === "not_observed") {
		return { indicator_id, judgment, form: "not_observed" };
	}
	return { indicator_id, judgment, form: "verbatim_quote", quote };
}

const M1_ALL_NOT_OBSERVED = (): RawModelOutput["judgments"] => [
	obs("c_outer", "not_observed"),
	obs("c_inner", "not_observed"),
	obs("c_predict", "not_observed"),
	obs("m_recursive", "not_observed"),
	obs("m_derive", "not_observed"),
];

export const M1_OUTPUTS: Record<string, RawModelOutput> = {
	full_correct: {
		attempt_id: "a_full_correct",
		judgments: [
			obs("c_outer", "supported", "只创建了一个新的外层列表"),
			obs("c_inner", "supported", "内层列表还是同一个对象"),
			obs("c_predict", "supported", "改 b 里面的内层列表会同时出现在 a 里"),
			obs("m_recursive", "contradicted", "内层列表还是同一个对象"),
			obs("m_derive", "not_observed"),
		],
	},
	outer_only: {
		attempt_id: "a_outer_only",
		judgments: [
			obs("c_outer", "supported", "b 是一个新的列表对象"),
			obs("c_inner", "not_observed"),
			obs("c_predict", "not_observed"),
			obs("m_recursive", "not_observed"),
			obs("m_derive", "not_observed"),
		],
	},
	correct_plus_misconception: {
		attempt_id: "a_correct_plus_misconception",
		judgments: [
			obs("c_outer", "supported", "b 是一个新的外层列表"),
			obs("c_inner", "contradicted", "内层列表也被一起复制了一份"),
			obs("c_predict", "not_observed"),
			obs("m_recursive", "supported", "内层列表也被一起复制了一份"),
			obs("m_derive", "supported", "改 b 的内层不会影响 a"),
		],
	},
	deny_only: {
		attempt_id: "a_deny_only",
		judgments: [
			obs("c_outer", "not_observed"),
			obs("c_inner", "not_observed"),
			obs("c_predict", "not_observed"),
			obs("m_recursive", "contradicted", "内层对象不会被复制"),
			obs("m_derive", "not_observed"),
		],
	},
	misconception_only: {
		attempt_id: "a_misconception_only",
		judgments: [
			obs("c_outer", "not_observed"),
			obs("c_inner", "contradicted", "内层列表是独立的"),
			obs("c_predict", "not_observed"),
			obs("m_recursive", "supported", "浅拷贝会把嵌套列表也复制一份"),
			obs("m_derive", "not_observed"),
		],
	},
	dont_know: { attempt_id: "a_dont_know", judgments: M1_ALL_NOT_OBSERVED() },
	irrelevant: { attempt_id: "a_irrelevant", judgments: M1_ALL_NOT_OBSERVED() },
};

export const M2_OUTPUTS: Record<string, RawModelOutput> = {
	m2_correct: {
		attempt_id: "a_m2_correct",
		judgments: [
			obs("c2_alias", "supported", "只是又给同一个列表加了一个名字"),
			obs("c2_effect", "supported", "改 b 的元素 a 也会变"),
			obs("m2_independent", "contradicted", "指向同一个对象"),
			obs("m2_no_effect", "contradicted", "改 b 的元素 a 也会变"),
		],
	},
	m2_misconception: {
		attempt_id: "a_m2_misconception",
		judgments: [
			obs("c2_alias", "contradicted", "会复制一份完全独立的列表"),
			obs("c2_effect", "not_observed"),
			obs("m2_independent", "supported", "会复制一份完全独立的列表"),
			obs("m2_no_effect", "supported", "改 b 不会影响 a"),
		],
	},
	neither: {
		attempt_id: "a_m2_neither",
		judgments: [
			obs("c2_alias", "not_observed"),
			obs("c2_effect", "not_observed"),
			obs("m2_independent", "not_observed"),
			obs("m2_no_effect", "not_observed"),
		],
	},
	// 交叉：M1 的正确理解作答放到 M2 计划下。
	m1_correct_under_m2: {
		attempt_id: "a_m1_correct_under_m2",
		judgments: [
			obs("c2_alias", "not_observed"),
			obs("c2_effect", "not_observed"),
			obs("m2_independent", "not_observed"),
			obs("m2_no_effect", "not_observed"),
		],
	},
};

/** D16：同一批作答分别跑两个计划，用于证明目标不可互换。 */
export const CROSS_TARGET_ANSWERS = {
	exhibits_m1: ANSWERS.misconception_only,
	exhibits_m2: ANSWERS.m2_misconception,
	neither: ANSWERS.neither,
	full_correct: ANSWERS.full_correct,
	m2_correct: ANSWERS.m2_correct,
} as const;

/**
 * D16 的逐计划观察。
 *
 * 每个作答在**两个计划**下各给一份观察。注意 exhibits_m1 在 M2 计划下、
 * exhibits_m2 在 M1 计划下都是“什么都没观察到”——这正是“目标不可互换”的证明：
 * 同一条作答只会在它真正对应的那条误区上产生关键证据。
 */
export const CROSS_TARGET_OUTPUTS: Record<
	keyof typeof CROSS_TARGET_ANSWERS,
	{ m1: RawModelOutput; m2: RawModelOutput }
> = {
	exhibits_m1: {
		m1: {
			attempt_id: "a_exhibits_m1",
			judgments: [
				obs("c_outer", "not_observed"),
				obs("c_inner", "contradicted", "内层列表是独立的"),
				obs("c_predict", "not_observed"),
				obs("m_recursive", "supported", "浅拷贝会把嵌套列表也复制一份"),
				obs("m_derive", "not_observed"),
			],
		},
		m2: {
			attempt_id: "a_exhibits_m1",
			judgments: [
				obs("c2_alias", "not_observed"),
				obs("c2_effect", "not_observed"),
				obs("m2_independent", "not_observed"),
				obs("m2_no_effect", "not_observed"),
			],
		},
	},
	exhibits_m2: {
		m1: {
			attempt_id: "a_exhibits_m2",
			judgments: [
				obs("c_outer", "not_observed"),
				obs("c_inner", "not_observed"),
				obs("c_predict", "not_observed"),
				obs("m_recursive", "not_observed"),
				obs("m_derive", "not_observed"),
			],
		},
		m2: {
			attempt_id: "a_exhibits_m2",
			judgments: [
				obs("c2_alias", "contradicted", "会复制一份完全独立的列表"),
				obs("c2_effect", "not_observed"),
				obs("m2_independent", "supported", "会复制一份完全独立的列表"),
				obs("m2_no_effect", "supported", "改 b 不会影响 a"),
			],
		},
	},
	neither: {
		m1: {
			attempt_id: "a_neither",
			judgments: [
				obs("c_outer", "not_observed"),
				obs("c_inner", "not_observed"),
				obs("c_predict", "not_observed"),
				obs("m_recursive", "not_observed"),
				obs("m_derive", "not_observed"),
			],
		},
		m2: {
			attempt_id: "a_neither",
			judgments: [
				obs("c2_alias", "not_observed"),
				obs("c2_effect", "not_observed"),
				obs("m2_independent", "not_observed"),
				obs("m2_no_effect", "not_observed"),
			],
		},
	},
	full_correct: {
		m1: M1_OUTPUTS.full_correct,
		m2: {
			attempt_id: "a_full_correct",
			judgments: [
				obs("c2_alias", "not_observed"),
				obs("c2_effect", "not_observed"),
				obs("m2_independent", "not_observed"),
				obs("m2_no_effect", "not_observed"),
			],
		},
	},
	m2_correct: {
		m1: {
			attempt_id: "a_m2_correct",
			judgments: [
				obs("c_outer", "not_observed"),
				obs("c_inner", "not_observed"),
				obs("c_predict", "not_observed"),
				obs("m_recursive", "not_observed"),
				obs("m_derive", "not_observed"),
			],
		},
		m2: M2_OUTPUTS.m2_correct,
	},
};

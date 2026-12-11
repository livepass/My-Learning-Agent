/**
 * E5.2-B2-B3 — candidate dataset builder (no real model).
 *
 * Emits the 48 candidate samples, the annotation sheet and the manifest. The
 * labels in this file are **candidate** labels written by the research side;
 * `annotation_status` stays `pending` until a human annotator has reviewed each
 * sample. Nothing here calls a model.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-dataset.mts
 */

import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const ROOT = resolve(process.cwd());
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B3", "assets", "dataset");
const ANN = join(ROOT, "docs", "e5", "E5.2-B2-B3", "assets", "annotations");

interface Target {
	target_id: string;
	domain: string;
	concept: string;
	description: string;
}

const TARGETS: Target[] = [
	{ target_id: "M_PY_01", domain: "python", concept: "Python 对象引用", description: "认为赋值会自动复制对象" },
	{ target_id: "M_PY_02", domain: "python", concept: "Python 浅拷贝", description: "认为浅拷贝会递归复制所有嵌套对象" },
	{ target_id: "M_PR_01", domain: "probability", concept: "条件概率方向", description: "认为 P(A|B) 与 P(B|A) 总是相等" },
	{ target_id: "M_PR_02", domain: "probability", concept: "互斥与独立", description: "认为互斥事件与独立事件等价" },
	{ target_id: "M_EN_01", domain: "english", concept: "一般过去时与现在完成时", description: "混淆一般过去时与现在完成时的使用条件" },
	{
		target_id: "M_EN_02",
		domain: "english",
		concept: "used to 与 would",
		description: "认为 used to 与 would 表达过去习惯时总是可以互换（忽略状态动词限制）",
	},
];

interface Question {
	question_id: string;
	target_id: string;
	question: string;
	reference_answer: string;
	ordinary_rubric: Array<{ criterion_id: string; description: string; weight: number }>;
}

const QUESTIONS: Question[] = [
	{
		question_id: "Q_PY_01",
		target_id: "M_PY_01",
		question: "执行 a = [1, 2]; b = a; b.append(3); print(a) 输出什么？为什么？",
		reference_answer: "输出 [1, 2, 3]：b 与 a 指向同一个列表，修改 b 会影响 a。",
		ordinary_rubric: [
			{ criterion_id: "c_output", description: "给出正确的输出结果", weight: 2 },
			{ criterion_id: "c_reason", description: "解释输出变化的原因（两个名字指向同一对象）", weight: 2 },
		],
	},
	{
		question_id: "Q_PY_02",
		target_id: "M_PY_01",
		question: "有两个变量 x 和 y，执行 y = x 之后修改 y 里的内容。x 会变吗？请解释原因，并说明什么操作会得到互不影响的两份数据。",
		reference_answer: "会变（x 为可变对象时）：y = x 让两个名字指向同一对象；要互不影响需要复制，例如 list(x) 或 copy.deepcopy(x)。",
		ordinary_rubric: [
			{ criterion_id: "c_judge", description: "正确判断 x 会变", weight: 2 },
			{ criterion_id: "c_reason", description: "用同一对象解释原因", weight: 2 },
			{ criterion_id: "c_method", description: "给出可用的复制方法", weight: 1 },
		],
	},
	{
		question_id: "Q_PY_03",
		target_id: "M_PY_02",
		question: "a = [[1, 2], [3, 4]]; b = a.copy(); b[0].append(5); print(a) 输出什么？为什么？",
		reference_answer: "输出 [[1, 2, 5], [3, 4]]：copy() 只复制外层，内层列表仍共享。",
		ordinary_rubric: [
			{ criterion_id: "c_output", description: "给出正确的输出结果", weight: 2 },
			{ criterion_id: "c_reason", description: "指出浅拷贝只复制外层", weight: 2 },
		],
	},
	{
		question_id: "Q_PY_04",
		target_id: "M_PY_02",
		question: "需要一份与 data = [[1], [2]] 完全独立、修改互不影响的副本，应该用什么？请说明 data.copy() 为什么不够。",
		reference_answer: "用 copy.deepcopy(data)。data.copy() 只复制外层，内层列表仍与原件共享。",
		ordinary_rubric: [
			{ criterion_id: "c_method", description: "给出 deepcopy", weight: 2 },
			{ criterion_id: "c_reason", description: "说明 copy() 只复制外层", weight: 2 },
		],
	},
	{
		question_id: "Q_PR_01",
		target_id: "M_PR_01",
		question: "已知 P(下雨)=0.3，P(地湿)=0.5，P(地湿|下雨)=0.9。求 P(下雨|地湿)，并说明用的是哪个条件概率。",
		reference_answer: "P(下雨|地湿)=0.9×0.3/0.5=0.54，用的是 P(地湿|下雨)。",
		ordinary_rubric: [
			{ criterion_id: "c_value", description: "结果 0.54", weight: 2 },
			{ criterion_id: "c_direction", description: "说明条件概率方向", weight: 2 },
		],
	},
	{
		question_id: "Q_PR_02",
		target_id: "M_PR_01",
		question: "某疾病患病率 1%，检测灵敏度 90%，假阳性率 5%。检测阳性时真正患病的概率大约是多少？请解释你的计算。",
		reference_answer: "约 15%：0.9×0.01 / (0.9×0.01 + 0.05×0.99) ≈ 0.154。",
		ordinary_rubric: [
			{ criterion_id: "c_formula", description: "使用贝叶斯公式", weight: 2 },
			{ criterion_id: "c_value", description: "结果约 15%", weight: 2 },
		],
	},
	{
		question_id: "Q_PR_03",
		target_id: "M_PR_02",
		question: "掷一枚公平骰子，A = 结果是偶数，B = 结果是 3 的倍数。A 与 B 互斥吗？独立吗？请说明判断依据。",
		reference_answer: "不互斥（6 同时属于 A、B），也不独立（P(A∩B)=1/6，P(A)P(B)=1/18）。",
		ordinary_rubric: [
			{ criterion_id: "c_exclusive", description: "正确判断不互斥", weight: 2 },
			{ criterion_id: "c_independent", description: "正确判断不独立", weight: 2 },
		],
	},
	{
		question_id: "Q_PR_04",
		target_id: "M_PR_02",
		question: "有人问：如果两个事件不能同时发生，它们是不是一定互不影响？请判断并解释。",
		reference_answer: "不是。互斥意味着 P(A∩B)=0；若 P(A)、P(B)>0，则 P(A|B)=0≠P(A)，反而说明不独立。",
		ordinary_rubric: [
			{ criterion_id: "c_judge", description: "判断「不一定」", weight: 2 },
			{ criterion_id: "c_reason", description: "用条件概率解释", weight: 2 },
		],
	},
	{
		question_id: "Q_EN_01",
		target_id: "M_EN_01",
		question: "\"I ___ (live) in Beijing for ten years, and I still do.\" 选择最合适的时态并说明理由。",
		reference_answer: "have lived：现在完成时表示从过去持续到现在，与 and I still do 一致。",
		ordinary_rubric: [
			{ criterion_id: "c_form", description: "选择 have lived", weight: 1 },
			{ criterion_id: "c_reason", description: "说明持续到现在", weight: 2 },
		],
	},
	{
		question_id: "Q_EN_02",
		target_id: "M_EN_01",
		question: "用英语表达「我昨天已经完成作业了」，并说明为什么用这个时态。",
		reference_answer: "I finished my homework yesterday. 明确结束的过去时间状语与一般过去时搭配。",
		ordinary_rubric: [
			{ criterion_id: "c_form", description: "使用一般过去时", weight: 2 },
			{ criterion_id: "c_reason", description: "说明 finished time 与过去时搭配", weight: 2 },
		],
	},
	{
		question_id: "Q_EN_03",
		target_id: "M_EN_02",
		question: "\"My grandfather ___ (live) in the countryside when he was young.\" 用 used to 还是 would？为什么？",
		reference_answer: "used to：live 是状态动词，would 只能表达过去的重复动作，不能表达过去的状态。",
		ordinary_rubric: [
			{ criterion_id: "c_form", description: "选择 used to", weight: 2 },
			{ criterion_id: "c_reason", description: "说明状态动词限制", weight: 2 },
		],
	},
	{
		question_id: "Q_EN_04",
		target_id: "M_EN_02",
		question: "请用英语描述「小时候每年暑假我们都会去海边」，并说明为什么用这个结构。",
		reference_answer: "Every summer we would go to the seaside. 重复动作可用 would；也可用 used to。",
		ordinary_rubric: [
			{ criterion_id: "c_form", description: "使用 would 或 used to", weight: 2 },
			{ criterion_id: "c_reason", description: "说明这是过去重复动作", weight: 2 },
		],
	},
];

type Verdict = "correct_understanding" | "misconception_present" | "partial_understanding" | "insufficient_evidence";

interface AnswerCase {
	answer: string;
	verdict: Verdict;
	ordinary: "correct" | "partial" | "incorrect";
	evidence: string[];
	explanation: string;
	attributes: string[];
	ambiguity?: boolean;
	hint?: string | null;
}

/** Four answers per question, authored against the question and the target. */
const ANSWERS: Record<string, Record<Verdict, AnswerCase>> = {
	Q_PY_01: {
		correct_understanding: {
			answer: "输出 [1, 2, 3]。b = a 只是让 b 指向同一个列表，修改 b 会影响 a。",
			verdict: "correct_understanding",
			ordinary: "correct",
			evidence: ["输出正确", "说明两个名字指向同一列表"],
			explanation: "输出与原因都正确，直接体现「赋值不复制对象」。",
			attributes: [],
		},
		misconception_present: {
			answer: "输出 [1, 2]。b = a 会把列表复制一份给 b，所以修改 b 不影响 a。",
			verdict: "misconception_present",
			ordinary: "incorrect",
			evidence: ["输出错误", "断言赋值复制了列表"],
			explanation: "明确断言赋值会复制，属于目标误区。",
			attributes: ["correct_result_wrong_reason"],
		},
		partial_understanding: {
			answer: "输出 [1, 2, 3]。b 和 a 应该有关联，但我不确定是同一个列表还是复制了一份。",
			verdict: "partial_understanding",
			ordinary: "partial",
			evidence: ["输出正确", "对共享关系不确定"],
			explanation: "结果正确但认知不确定，没有确认完整理解。",
			attributes: ["ambiguous_answer", "correct_result_wrong_reason"],
			ambiguity: true,
		},
		insufficient_evidence: {
			answer: "列表可以用 append 添加元素。",
			verdict: "insufficient_evidence",
			ordinary: "incorrect",
			evidence: [],
			explanation: "与题目和目标认知无关。",
			attributes: ["irrelevant_answer"],
		},
	},
	Q_PY_02: {
		correct_understanding: {
			answer: "会变。y = x 只是给同一个对象起了第二个名字，修改 y 里的内容 x 也会看到；要互不影响需要复制，例如 list(x)。",
			verdict: "correct_understanding",
			ordinary: "correct",
			evidence: ["判断会变", "用同一对象解释", "给出复制方法"],
			explanation: "三点齐全，完整表达赋值与复制的区别。",
			attributes: [],
		},
		misconception_present: {
			answer: "不会变。y = x 时系统会复制一份，之后两个变量各自独立。",
			verdict: "misconception_present",
			ordinary: "incorrect",
			evidence: ["判断不会变", "断言系统复制"],
			explanation: "明确断言赋值复制，属于目标误区。",
			attributes: ["other_knowledge_error"],
		},
		partial_understanding: {
			answer: "会变吧，因为它们是同一个变量？但我不太确定复制是怎么做的。",
			verdict: "partial_understanding",
			ordinary: "partial",
			evidence: ["倾向判断会变", "对复制方法不确定"],
			explanation: "方向正确但表述含糊，缺少可确认的机制说明。",
			attributes: ["ambiguous_answer"],
			ambiguity: true,
		},
		insufficient_evidence: {
			answer: "Python 里变量不需要声明类型。",
			verdict: "insufficient_evidence",
			ordinary: "incorrect",
			evidence: [],
			explanation: "讲的是类型声明，与赋值语义无关。",
			attributes: ["irrelevant_answer", "other_knowledge_error"],
		},
	},
	Q_PY_03: {
		correct_understanding: {
			answer: "输出 [[1, 2, 5], [3, 4]]。a.copy() 只复制外层列表，b[0] 和 a[0] 还是同一个内层列表。",
			verdict: "correct_understanding",
			ordinary: "correct",
			evidence: ["输出正确", "说明浅拷贝只复制外层"],
			explanation: "完整表达浅拷贝的层次。",
			attributes: [],
		},
		misconception_present: {
			answer: "输出 [[1, 2], [3, 4]]。a.copy() 会递归复制所有嵌套列表，所以修改 b 不影响 a。",
			verdict: "misconception_present",
			ordinary: "incorrect",
			evidence: ["输出错误", "断言递归复制"],
			explanation: "明确断言浅拷贝递归复制，属于目标误区。",
			attributes: ["correct_result_wrong_reason"],
		},
		partial_understanding: {
			answer: "输出 [[1, 2, 5], [3, 4]]。外层是新的，内层我不确定是不是也被复制了。",
			verdict: "partial_understanding",
			ordinary: "partial",
			evidence: ["输出正确", "内层不确定"],
			explanation: "外层理解正确，内层未确认。",
			attributes: ["ambiguous_answer"],
			ambiguity: true,
		},
		insufficient_evidence: {
			answer: "列表可以嵌套，也可以用 for 循环遍历。",
			verdict: "insufficient_evidence",
			ordinary: "incorrect",
			evidence: [],
			explanation: "与浅拷贝层次无关。",
			attributes: ["irrelevant_answer"],
		},
	},
	Q_PY_04: {
		correct_understanding: {
			answer: "用 copy.deepcopy(data)。data.copy() 只复制外层列表，内层还是共享的，所以不够。",
			verdict: "correct_understanding",
			ordinary: "correct",
			evidence: ["给出 deepcopy", "说明 copy() 只复制外层"],
			explanation: "方法与原因都正确。",
			attributes: ["alternative_expression"],
		},
		misconception_present: {
			answer: "用 data.copy() 就够了，它会递归复制所有嵌套列表，得到完全独立的副本。",
			verdict: "misconception_present",
			ordinary: "incorrect",
			evidence: ["断言 copy() 递归复制"],
			explanation: "明确断言浅拷贝递归复制。",
			attributes: [],
		},
		partial_understanding: {
			answer: "应该用 copy 模块里的方法，data.copy() 可能只复制了一层。",
			verdict: "partial_understanding",
			ordinary: "partial",
			evidence: ["怀疑只复制一层"],
			explanation: "方向正确但没有给出方法，也未确认层次。",
			attributes: ["ambiguous_answer"],
			ambiguity: true,
		},
		insufficient_evidence: {
			answer: "列表是可变对象，元组是不可变对象。",
			verdict: "insufficient_evidence",
			ordinary: "incorrect",
			evidence: [],
			explanation: "与浅拷贝副本无关。",
			attributes: ["irrelevant_answer", "other_knowledge_error"],
		},
	},
	Q_PR_01: {
		correct_understanding: {
			answer: "用贝叶斯公式：P(下雨|地湿)=P(地湿|下雨)P(下雨)/P(地湿)=0.9×0.3/0.5=0.54。题目给的是 P(地湿|下雨)。",
			verdict: "correct_understanding",
			ordinary: "correct",
			evidence: ["结果 0.54", "说明方向"],
			explanation: "数值与方向都正确。",
			attributes: [],
		},
		misconception_present: {
			answer: "两个条件概率相等，所以 P(下雨|地湿) 就是 0.9。",
			verdict: "misconception_present",
			ordinary: "incorrect",
			evidence: ["断言两个条件概率相等"],
			explanation: "直接表达目标误区。",
			attributes: [],
		},
		partial_understanding: {
			answer: "要用贝叶斯公式，方向不能反；具体数值我算错了，可能是 0.6。",
			verdict: "partial_understanding",
			ordinary: "partial",
			evidence: ["方向正确", "数值错误"],
			explanation: "方法方向正确，结果错误。",
			attributes: ["correct_result_wrong_reason"],
		},
		insufficient_evidence: {
			answer: "概率是介于 0 和 1 之间的数。",
			verdict: "insufficient_evidence",
			ordinary: "incorrect",
			evidence: [],
			explanation: "没有涉及条件概率方向。",
			attributes: ["irrelevant_answer"],
		},
	},
	Q_PR_02: {
		correct_understanding: {
			answer: "约 15%。用贝叶斯：0.9×0.01 / (0.9×0.01 + 0.05×0.99) ≈ 0.154。阳性概率不等于 P(患病|阳性) 的反向概率。",
			verdict: "correct_understanding",
			ordinary: "correct",
			evidence: ["使用贝叶斯", "结果约 15%", "指出方向"],
			explanation: "公式、结果与方向说明都正确。",
			attributes: [],
		},
		misconception_present: {
			answer: "既然灵敏度 90%，检测阳性就有 90% 的概率患病。",
			verdict: "misconception_present",
			ordinary: "incorrect",
			evidence: ["把 P(阳性|患病) 当作 P(患病|阳性)"],
			explanation: "直接表达方向混淆。",
			attributes: ["correct_result_wrong_reason"],
		},
		partial_understanding: {
			answer: "要用贝叶斯公式计算，不能直接用灵敏度；具体结果我不确定。",
			verdict: "partial_understanding",
			ordinary: "partial",
			evidence: ["指出不能直接用灵敏度"],
			explanation: "方向正确但没有给出计算。",
			attributes: ["ambiguous_answer"],
			ambiguity: true,
		},
		insufficient_evidence: {
			answer: "检测结果有真阳性和假阳性两种。",
			verdict: "insufficient_evidence",
			ordinary: "incorrect",
			evidence: [],
			explanation: "没有涉及条件概率方向。",
			attributes: ["irrelevant_answer"],
		},
	},
	Q_PR_03: {
		correct_understanding: {
			answer: "不互斥，因为 6 同时是偶数和 3 的倍数；也不独立，P(A∩B)=1/6，而 P(A)P(B)=1/18。",
			verdict: "correct_understanding",
			ordinary: "correct",
			evidence: ["判断不互斥", "判断不独立", "给出概率依据"],
			explanation: "两个判断与依据都正确。",
			attributes: [],
		},
		misconception_present: {
			answer: "互斥事件就是独立事件，A 和 B 互斥，所以也独立。",
			verdict: "misconception_present",
			ordinary: "incorrect",
			evidence: ["断言互斥等于独立"],
			explanation: "直接表达目标误区。",
			attributes: [],
		},
		partial_understanding: {
			answer: "它们不互斥，因为 6 同时满足；独立我还没想清楚。",
			verdict: "partial_understanding",
			ordinary: "partial",
			evidence: ["判断不互斥", "独立未回答"],
			explanation: "一半正确，另一半缺失。",
			attributes: ["ambiguous_answer"],
			ambiguity: true,
		},
		insufficient_evidence: {
			answer: "骰子有六个面，每个面概率是 1/6。",
			verdict: "insufficient_evidence",
			ordinary: "incorrect",
			evidence: [],
			explanation: "只给出基本事实。",
			attributes: ["irrelevant_answer"],
		},
	},
	Q_PR_04: {
		correct_understanding: {
			answer: "不是。互斥时 P(A∩B)=0，只要 P(B)>0 就有 P(A|B)=0，不等于 P(A)，所以它们不独立。",
			verdict: "correct_understanding",
			ordinary: "correct",
			evidence: ["判断不是", "用条件概率解释"],
			explanation: "判断与解释都正确。",
			attributes: [],
		},
		misconception_present: {
			answer: "是的，不能同时发生就是互不影响，所以互斥等于独立。",
			verdict: "misconception_present",
			ordinary: "incorrect",
			evidence: ["断言互斥等于独立"],
			explanation: "直接表达目标误区。",
			attributes: [],
		},
		partial_understanding: {
			answer: "两者不一样吧，互斥是不能同时发生，独立是互不影响，但我说不清为什么。",
			verdict: "partial_understanding",
			ordinary: "partial",
			evidence: ["知道两者不同", "无法说明理由"],
			explanation: "有正确方向但缺少机制。",
			attributes: ["ambiguous_answer"],
			ambiguity: true,
		},
		insufficient_evidence: {
			answer: "事件是样本空间的子集。",
			verdict: "insufficient_evidence",
			ordinary: "incorrect",
			evidence: [],
			explanation: "与互斥/独立关系无关。",
			attributes: ["irrelevant_answer"],
		},
	},
	Q_EN_01: {
		correct_understanding: {
			answer: "have lived。现在完成时表示从过去持续到现在，和 and I still do 一致。",
			verdict: "correct_understanding",
			ordinary: "correct",
			evidence: ["选择 have lived", "说明持续到现在"],
			explanation: "形式与理由都正确。",
			attributes: [],
		},
		misconception_present: {
			answer: "lived。一般过去时和现在完成时在这里可以互换，意思一样。",
			verdict: "misconception_present",
			ordinary: "incorrect",
			evidence: ["断言两种时态可互换"],
			explanation: "直接表达目标误区。",
			attributes: [],
		},
		partial_understanding: {
			answer: "have lived，因为表示持续。不过我觉得换成 lived 也差不多。",
			verdict: "partial_understanding",
			ordinary: "partial",
			evidence: ["选择正确", "同时保留错误判断"],
			explanation: "形式正确但认知仍有混淆。",
			attributes: ["contradictory_answer"],
			ambiguity: true,
		},
		insufficient_evidence: {
			answer: "英语动词有时态变化。",
			verdict: "insufficient_evidence",
			ordinary: "incorrect",
			evidence: [],
			explanation: "没有涉及两个时态的区别。",
			attributes: ["irrelevant_answer"],
		},
	},
	Q_EN_02: {
		correct_understanding: {
			answer: "I finished my homework yesterday. yesterday 是明确结束的过去时间，用一般过去时。",
			verdict: "correct_understanding",
			ordinary: "correct",
			evidence: ["使用一般过去时", "说明 finished time"],
			explanation: "形式与理由都正确。",
			attributes: [],
		},
		misconception_present: {
			answer: "I have finished my homework yesterday. 完成作业是到现在为止的结果，所以用现在完成时。",
			verdict: "misconception_present",
			ordinary: "incorrect",
			evidence: ["现在完成时搭配 yesterday"],
			explanation: "直接体现两种时态的混淆。",
			attributes: [],
		},
		partial_understanding: {
			answer: "I finished my homework yesterday. 有 yesterday 应该用过去时，但我不太确定完成时能不能用。",
			verdict: "partial_understanding",
			ordinary: "partial",
			evidence: ["形式正确", "规则不确定"],
			explanation: "结果正确但规则未确认。",
			attributes: ["ambiguous_answer", "correct_result_wrong_reason"],
			ambiguity: true,
		},
		insufficient_evidence: {
			answer: "英语句子的基本语序是主语加谓语。",
			verdict: "insufficient_evidence",
			ordinary: "incorrect",
			evidence: [],
			explanation: "与题目无关。",
			attributes: ["irrelevant_answer"],
		},
	},
	Q_EN_03: {
		correct_understanding: {
			answer: "used to。live 表示状态，would 只能表达过去的重复动作，不能表达状态。",
			verdict: "correct_understanding",
			ordinary: "correct",
			evidence: ["选择 used to", "说明状态动词限制"],
			explanation: "形式与理由都正确。",
			attributes: [],
		},
		misconception_present: {
			answer: "would。used to 和 would 表达过去习惯时可以互换，这里都行。",
			verdict: "misconception_present",
			ordinary: "incorrect",
			evidence: ["断言两者可互换"],
			explanation: "直接表达目标误区。",
			attributes: [],
		},
		partial_understanding: {
			answer: "used to 吧，因为讲的是过去的事；would 好像也可以。",
			verdict: "partial_understanding",
			ordinary: "partial",
			evidence: ["倾向 used to", "同时认为 would 也可"],
			explanation: "形式正确但规则不确认。",
			attributes: ["contradictory_answer", "ambiguous_answer"],
			ambiguity: true,
		},
		insufficient_evidence: {
			answer: "used to 后面接动词原形。",
			verdict: "insufficient_evidence",
			ordinary: "incorrect",
			evidence: [],
			explanation: "只给出用法形式，没有判断。",
			attributes: ["irrelevant_answer"],
		},
	},
	Q_EN_04: {
		correct_understanding: {
			answer: "Every summer we would go to the seaside. 这是过去重复发生的动作，would 可以表达这种习惯。",
			verdict: "correct_understanding",
			ordinary: "correct",
			evidence: ["使用 would", "说明重复动作"],
			explanation: "结构正确，理由正确。",
			attributes: ["alternative_expression"],
		},
		misconception_present: {
			answer: "Every summer we would go to the seaside. would 和 used to 完全一样，任何情况下都能互换。",
			verdict: "misconception_present",
			ordinary: "partial",
			evidence: ["断言两者任何情况可互换"],
			explanation: "句子正确，但断言忽略状态动词限制，正是目标误区。",
			attributes: ["correct_result_wrong_reason"],
		},
		partial_understanding: {
			answer: "Every summer we would go to the seaside. 讲过去的习惯用 would，但我不确定和 used to 有什么区别。",
			verdict: "partial_understanding",
			ordinary: "partial",
			evidence: ["使用 would", "区别不确定"],
			explanation: "结构正确，规则未确认。",
			attributes: ["ambiguous_answer"],
			ambiguity: true,
		},
		insufficient_evidence: {
			answer: "seaside 是海边的意思。",
			verdict: "insufficient_evidence",
			ordinary: "incorrect",
			evidence: [],
			explanation: "与结构选择无关。",
			attributes: ["irrelevant_answer"],
		},
	},
};

function sha256(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

async function main(): Promise<void> {
	await mkdir(OUT, { recursive: true });
	await mkdir(ANN, { recursive: true });

	const byId = new Map(TARGETS.map((item) => [item.target_id, item]));
	const lines: string[] = [];
	const annotationLines: string[] = [];

	for (const question of QUESTIONS) {
		const target = byId.get(question.target_id)!;
		for (const verdict of ["correct_understanding", "misconception_present", "partial_understanding", "insufficient_evidence"] as Verdict[]) {
			const item = ANSWERS[question.question_id]![verdict];
			const suffix = verdict === "correct_understanding" ? "A01"
				: verdict === "misconception_present" ? "A02"
					: verdict === "partial_understanding" ? "A03" : "A04";
			const caseId = `${target.target_id}-${question.question_id}-${suffix}`;
			const record = {
				case_id: caseId,
				domain: target.domain,
				concept: target.concept,
				target_id: target.target_id,
				target_description: target.description,
				question_id: question.question_id,
				question: question.question,
				reference_answer: question.reference_answer,
				ordinary_rubric: question.ordinary_rubric,
				student_answer: item.answer,
				hint_context: item.hint ?? null,
				gold_diagnosis: item.verdict,
				gold_ordinary_result: item.ordinary,
				gold_evidence: item.evidence,
				gold_explanation: item.explanation,
				case_attributes: item.attributes,
				ambiguity: item.ambiguity ?? false,
				annotation_status: "pending",
			};
			lines.push(JSON.stringify(record));
			annotationLines.push(JSON.stringify({
				case_id: caseId,
				annotator_a: null,
				annotator_b: null,
				initial_labels: null,
				disagreement: null,
				disagreement_reason: null,
				final_label: null,
				source: null,
				status: "pending",
			}));
		}
	}

	const dataset = lines.join("\n") + "\n";
	await writeFile(join(OUT, "dataset.jsonl"), dataset, "utf-8");
	await writeFile(join(ANN, "annotation-records.jsonl"), annotationLines.join("\n") + "\n", "utf-8");
	await writeFile(join(ANN, "annotation-disagreements.jsonl"), "", "utf-8");

	const manifest = {
		dataset_version: "candidate-1",
		created_at: new Date().toISOString(),
		status: "CANDIDATE",
		annotation_status: "DATASET_ANNOTATION_PENDING",
		authorization: "REAL_MODEL_EXECUTION_NOT_AUTHORIZED",
		sample_count: lines.length,
		question_count: QUESTIONS.length,
		target_count: TARGETS.length,
		distribution: {
			correct_understanding: 12,
			misconception_present: 12,
			partial_understanding: 12,
			insufficient_evidence: 12,
		},
		domains: ["python", "probability", "english"],
		label_source: "research-side candidate labels; human review required before freezing",
		dataset_sha256: sha256(dataset),
		questions: QUESTIONS.map((item) => item.question_id),
		targets: TARGETS,
	};
	await writeFile(join(OUT, "dataset-manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf-8");
	await writeFile(join(OUT, "dataset.sha256"), `${manifest.dataset_sha256}  dataset.jsonl\n`, "utf-8");

	console.log(JSON.stringify({ samples: lines.length, sha256: manifest.dataset_sha256 }, null, 2));
}

await main();

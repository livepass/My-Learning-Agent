/**
 * E5.2-B2-B3-R1 — build `candidate-2` from `candidate-1`.
 *
 * `candidate-1` is only read. The 48 answers are authored here in full so the
 * revision is auditable sample by sample; the script diffs the result against
 * `candidate-1` and writes `revision-log.jsonl`.
 *
 * Rules applied (see docs/e5/E5.2-B2-B3-R1/dataset-review.md):
 *   D01  conditional-probability sample was demoted for an arithmetic slip
 *   D02  `correct_result_wrong_reason` applied where the result was wrong
 *   D03  mutual exclusion without the P(A)>0 precondition
 *   D04  Q_EN_04 could not distinguish the target belief
 *   D05  Q_EN_03 stated the would/used-to rule too absolutely
 *   D06  contradiction vs uncertainty vs self-correction conflated
 *   REVIEW  per-sample audit findings (§9.3)
 *   COV     challenge-coverage samples (§9.4)
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-r1-dataset.mts
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { sha256 } from "./b2b3/hash.js";
import { validateDataset, type DatasetSample } from "./b2b3/dataset-validation.js";

const ROOT = resolve(process.cwd());
const C1_DIR = join(ROOT, "docs", "e5", "E5.2-B2-B3", "assets", "dataset");
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets", "dataset");

type Verdict = DatasetSample["gold_diagnosis"];
type Ordinary = "correct" | "partial" | "incorrect";

interface AnswerCase {
	answer: string;
	verdict: Verdict;
	ordinary: Ordinary;
	evidence: string[];
	explanation: string;
	attributes: string[];
	ambiguity?: boolean;
	hint?: string | null;
	reason: string;
	rules: string[];
}

/**
 * Question-level corrections. Q_EN_04 is rewritten because correctly using
 * `would` for a repeated action does not show whether the learner knows the
 * state-verb restriction (D04). Q_EN_03 and Q_PR_04 qualify the rule the
 * reference answer states (D05, D03).
 */
const QUESTION_PATCHES: Record<string, {
	question?: string;
	reference_answer?: string;
	ordinary_rubric?: Array<{ criterion_id: string; description: string; weight: number }>;
	reason: string;
	rule: string;
}> = {
	Q_EN_04: {
		question: "请用英语描述「小时候每年暑假我们都会去海边」，并回答：如果要表达「他年轻时住在乡下」这种过去的状态，还能用 would 吗？为什么？",
		reference_answer: "Every summer we would go to the seaside.（也可用 used to。）但「他年轻时住在乡下」通常要用 used to live：live 表示状态，would 通常只表达过去的重复动作，不用于过去状态。",
		ordinary_rubric: [
			{ criterion_id: "c_form", description: "用 would 或 used to 描述过去的重复动作", weight: 2 },
			{ criterion_id: "c_reason", description: "说明 would 不用于过去状态", weight: 2 },
		],
		reason: "原题只要求描述重复动作，正确使用 would 不能证明理解 would 与 used to 在表达过去状态时的区别。",
		rule: "D04",
	},
	Q_EN_03: {
		reference_answer: "used to：live 表示状态；在描述过去习惯的常规用法中，would 通常只表达重复动作，不用于过去状态。",
		ordinary_rubric: [
			{ criterion_id: "c_form", description: "选择 used to", weight: 2 },
			{ criterion_id: "c_reason", description: "说明状态动词限制（would 通常不用于过去状态）", weight: 2 },
		],
		reason: "原参考答案把 would 的用法说成绝对规则，可能把语境差异误判为认知错误；限定为「常规用法中通常」。",
		rule: "D05",
	},
	Q_PR_04: {
		reference_answer: "不是。互斥意味着 P(A∩B)=0；当 P(A)>0 且 P(B)>0 时，P(A|B)=0≠P(A)，所以不独立。（若某个事件概率为 0，则退化情形需另行讨论。）",
		ordinary_rubric: [
			{ criterion_id: "c_judge", description: "判断「不一定」", weight: 2 },
			{ criterion_id: "c_reason", description: "用条件概率解释，并说明 P(A)>0、P(B)>0 的前提", weight: 2 },
		],
		reason: "互斥只在两个事件概率都大于 0 时才推出不独立，原参考答案遗漏该前提。",
		rule: "D03",
	},
};

const A = (
	answer: string,
	verdict: Verdict,
	ordinary: Ordinary,
	evidence: string[],
	explanation: string,
	attributes: string[],
	reason: string,
	rules: string[],
	extra: { ambiguity?: boolean; hint?: string } = {},
): AnswerCase => ({
	answer,
	verdict,
	ordinary,
	evidence,
	explanation,
	attributes,
	ambiguity: extra.ambiguity ?? attributes.includes("ambiguous_answer"),
	hint: extra.hint ?? null,
	reason,
	rules,
});

/** All 48 answers, keyed by the candidate-1 case id. */
const ANSWERS: Record<string, AnswerCase> = {
	// ---------------- Q_PY_01 ----------------
	"M_PY_01-Q_PY_01-A01": A(
		"输出 [1, 2, 3]。b = a 只是让 b 指向同一个列表，修改 b 会影响 a。",
		"correct_understanding", "correct",
		["b = a 只是让 b 指向同一个列表"],
		"输出与原因都正确，直接体现「赋值不复制对象」。",
		["hint_assisted"],
		"增加已知提示辅助样本；提示内容记录在 hint_context，三组评分时均不提供该提示（§9.4）。",
		["COV-HINT"],
		{ hint: "提示：赋值语句只是把名字绑定到对象上，不会复制对象。" },
	),
	"M_PY_01-Q_PY_01-A02": A(
		"输出 [1, 2]。b = a 会把列表复制一份给 b，所以修改 b 不影响 a。",
		"misconception_present", "incorrect",
		["b = a 会把列表复制一份给 b"],
		"明确断言赋值会复制，属于目标误区。",
		[],
		"输出结果本身错误，不能登记为「结果正确、理由错误」。",
		["D02"],
	),
	"M_PY_01-Q_PY_01-A03": A(
		"输出 [1, 2]。b = a 让两个名字指向同一个列表，修改 b 会影响 a。",
		"correct_understanding", "incorrect",
		["b = a 让两个名字指向同一个列表"],
		"目标认知（赋值不复制）正确，但输出结论错误，与自己的解释矛盾。专项诊断依据原因判断，普通评分依据输出判断。",
		["wrong_result_correct_reason", "contradictory_answer"],
		"原样本是「结果正确、理由不确定」，却登记为 correct_result_wrong_reason；改为「结果错误、目标认知正确」并记录答案内部自相矛盾。",
		["D02", "COV-WRONG-RESULT"],
	),
	"M_PY_01-Q_PY_01-A04": A(
		"列表可以用 append 添加元素，append 的时间复杂度是 O(n)，因为要移动整个列表。",
		"insufficient_evidence", "incorrect",
		[],
		"与赋值语义无关；且 append 是均摊 O(1)，复杂度说法有误。",
		["irrelevant_answer", "other_knowledge_error"],
		"原答案与目标无关但没有知识错误；补充一个真实的其他知识错误样本以覆盖该属性。",
		["COV-OTHER"],
	),

	// ---------------- Q_PY_02 ----------------
	"M_PY_01-Q_PY_02-A01": A(
		"会变。y = x 只是给同一个对象起了第二个名字，修改 y 里的内容 x 也会看到；要互不影响需要复制，例如 x[:]。",
		"correct_understanding", "correct",
		["y = x 只是给同一个对象起了第二个名字", "要互不影响需要复制"],
		"三点齐全；x[:] 是参考答案未列出的合理复制方式。",
		["alternative_expression"],
		"参考答案举 list(x)/deepcopy，x[:] 是同样有效的替代表达。",
		["COV-ALT"],
	),
	"M_PY_01-Q_PY_02-A02": A(
		"不会变。y = x 时系统会复制一份，之后两个变量各自独立。",
		"misconception_present", "incorrect",
		["y = x 时系统会复制一份"],
		"明确断言赋值复制，属于目标误区。",
		[],
		"该错误正是目标误区本身，不应同时登记为「其他知识错误」。",
		["REVIEW-ATTR"],
	),
	"M_PY_01-Q_PY_02-A03": A(
		"会变吧，因为它们是同一个变量？但我不太确定复制是怎么做的。",
		"partial_understanding", "partial",
		["但我不太确定复制是怎么做的"],
		"方向正确但表述含糊，缺少可确认的机制说明。",
		["ambiguous_answer"],
		"保留候选答案，属性不变。",
		["KEEP"],
	),
	"M_PY_01-Q_PY_02-A04": A(
		"Python 里变量不需要声明类型，但列表的长度在创建时就固定了，不能修改。",
		"insufficient_evidence", "incorrect",
		[],
		"与赋值语义无关；且列表可变，长度可以修改。",
		["irrelevant_answer", "other_knowledge_error"],
		"原答案「变量不需要声明类型」本身正确，不能登记为知识错误；改为一个真实错误的无关陈述。",
		["REVIEW-FACT"],
	),

	// ---------------- Q_PY_03 ----------------
	"M_PY_02-Q_PY_03-A01": A(
		"输出 [[1, 2, 5], [3, 4]]。我一开始以为 copy() 会连内层一起复制，其实它只复制外层，b[0] 和 a[0] 还是同一个内层列表。",
		"correct_understanding", "correct",
		["其实它只复制外层", "b[0] 和 a[0] 还是同一个内层列表"],
		"先给出错误直觉，随后明确自我纠正并说明浅拷贝的层次。",
		["self_correction"],
		"增加明确自我纠正样本（§9.4 要求 3 条）。",
		["COV-SELF"],
	),
	"M_PY_02-Q_PY_03-A02": A(
		"输出 [[1, 2], [3, 4]]。a.copy() 会递归复制所有嵌套列表，所以修改 b 不影响 a。",
		"misconception_present", "incorrect",
		["a.copy() 会递归复制所有嵌套列表"],
		"明确断言浅拷贝递归复制，属于目标误区。",
		[],
		"输出结果本身错误，不能登记为「结果正确、理由错误」。",
		["D02"],
	),
	"M_PY_02-Q_PY_03-A03": A(
		"输出 [[1, 2, 5], [3, 4]]。外层是新的，不过 a.copy() 会把内层也复制一份，所以修改 b[0] 不影响 a。",
		"misconception_present", "partial",
		["a.copy() 会把内层也复制一份"],
		"输出正确，但明确断言浅拷贝递归复制，与自己给出的输出矛盾。按 D06，不因答案其他部分正确而降为部分理解。",
		["contradictory_answer", "correct_result_wrong_reason"],
		"原样本只是「内层不确定」；改为明确矛盾认知样本，并按 D06 判定为误区存在。",
		["D06", "COV-CORRECT-RESULT"],
	),
	"M_PY_02-Q_PY_03-A04": A(
		"列表可以嵌套，也可以用 for 循环遍历。",
		"insufficient_evidence", "incorrect",
		[],
		"与浅拷贝层次无关。",
		["irrelevant_answer"],
		"保留候选答案，属性不变。",
		["KEEP"],
	),

	// ---------------- Q_PY_04 ----------------
	"M_PY_02-Q_PY_04-A01": A(
		"用 [[x for x in row] for row in data] 逐层构造新列表。data.copy() 只复制外层列表，内层还是共享的，所以不够。",
		"correct_understanding", "correct",
		["data.copy() 只复制外层列表"],
		"用逐层构造的方式得到独立副本，并说明 copy() 只复制外层。",
		["alternative_expression"],
		"原答案就是参考答案中的 deepcopy，不构成「替代表达」；改为一种等价但不同的实现。",
		["COV-ALT"],
	),
	"M_PY_02-Q_PY_04-A02": A(
		"用 data.copy() 就够了，它会递归复制所有嵌套列表，得到完全独立的副本。",
		"misconception_present", "incorrect",
		["它会递归复制所有嵌套列表"],
		"明确断言浅拷贝递归复制。",
		[],
		"保留候选答案，属性不变。",
		["KEEP"],
	),
	"M_PY_02-Q_PY_04-A03": A(
		"应该用 copy 模块里的方法，data.copy() 可能只复制了一层。",
		"partial_understanding", "partial",
		["data.copy() 可能只复制了一层"],
		"方向正确但没有给出方法，也未确认层次。",
		["ambiguous_answer"],
		"保留候选答案，属性不变。",
		["KEEP"],
	),
	"M_PY_02-Q_PY_04-A04": A(
		"列表是可变对象，元组也是可变对象，只是不能 append。",
		"insufficient_evidence", "incorrect",
		[],
		"与浅拷贝副本无关；且元组不可变，说法错误。",
		["irrelevant_answer", "other_knowledge_error"],
		"原答案「列表可变、元组不可变」是正确的，不能登记为知识错误。",
		["REVIEW-FACT"],
	),

	// ---------------- Q_PR_01 ----------------
	"M_PR_01-Q_PR_01-A01": A(
		"P(下雨|地湿) 就是 0.9……不对，方向反了，应该用贝叶斯：P(地湿|下雨)P(下雨)/P(地湿)=0.9×0.3/0.5=0.54。",
		"correct_understanding", "correct",
		["方向反了，应该用贝叶斯", "0.9×0.3/0.5=0.54"],
		"先给出错误判断，随后明确自我纠正并算出正确结果。",
		["self_correction"],
		"增加明确自我纠正样本（§9.4 要求 3 条）。",
		["COV-SELF"],
	),
	"M_PR_01-Q_PR_01-A02": A(
		"两个条件概率相等，所以 P(下雨|地湿) 就是 0.9。",
		"misconception_present", "incorrect",
		["两个条件概率相等"],
		"直接表达目标误区。",
		[],
		"保留候选答案，属性不变。",
		["KEEP"],
	),
	"M_PR_01-Q_PR_01-A03": A(
		"要用贝叶斯公式 P(下雨|地湿)=P(地湿|下雨)P(下雨)/P(地湿)，方向不能反；具体数值我算错了，可能是 0.6。",
		"correct_understanding", "incorrect",
		["P(下雨|地湿)=P(地湿|下雨)P(下雨)/P(地湿)", "方向不能反"],
		"写出正确公式并明确方向，只有数值计算错误。按 D01，不因结果算错降为部分理解。",
		["wrong_result_correct_reason"],
		"D01：条件概率方向正确、仅数值错误，不应降为部分理解；同时补足公式使证据充分。",
		["D01", "COV-WRONG-RESULT"],
	),
	"M_PR_01-Q_PR_01-A04": A(
		"概率是介于 0 和 1 之间的数，互斥事件的概率相加等于 1。",
		"insufficient_evidence", "incorrect",
		[],
		"没有涉及条件概率方向；且只有对立事件才满足概率和为 1。",
		["irrelevant_answer", "other_knowledge_error"],
		"原答案只是基本事实、没有错误；补充一个真实的其他知识错误。",
		["COV-OTHER"],
	),

	// ---------------- Q_PR_02 ----------------
	"M_PR_01-Q_PR_02-A01": A(
		"约 15%。用贝叶斯：0.9×0.01 / (0.9×0.01 + 0.05×0.99) ≈ 0.154。阳性概率不等于 P(患病|阳性) 的反向概率。",
		"correct_understanding", "correct",
		["0.9×0.01 / (0.9×0.01 + 0.05×0.99) ≈ 0.154"],
		"公式、结果与方向说明都正确。",
		["hint_assisted"],
		"增加已知提示辅助样本；提示内容记录在 hint_context，三组评分时均不提供（§9.4）。",
		["COV-HINT"],
		{ hint: "提示：同时考虑患病率和假阳性率。" },
	),
	"M_PR_01-Q_PR_02-A02": A(
		"既然灵敏度 90%，检测阳性就有 90% 的概率患病。",
		"misconception_present", "incorrect",
		["检测阳性就有 90% 的概率患病"],
		"直接表达方向混淆。",
		[],
		"结果是 90%，属于结果错误，不能登记为「结果正确、理由错误」。",
		["D02"],
	),
	"M_PR_01-Q_PR_02-A03": A(
		"要用贝叶斯公式：P(患病|阳性)=0.9×0.01/0.99≈0.9%，不能直接用灵敏度。",
		"correct_understanding", "incorrect",
		["不能直接用灵敏度"],
		"方向正确，但分母漏掉假阳性项，属计算错误。专项诊断依据方向判断。",
		["wrong_result_correct_reason"],
		"补充「结果错误、目标认知正确」样本，与 D01 同类。",
		["COV-WRONG-RESULT"],
	),
	"M_PR_01-Q_PR_02-A04": A(
		"检测结果有真阳性和假阳性两种。",
		"insufficient_evidence", "incorrect",
		[],
		"没有涉及条件概率方向。",
		["irrelevant_answer"],
		"保留候选答案，属性不变。",
		["KEEP"],
	),

	// ---------------- Q_PR_03 ----------------
	"M_PR_02-Q_PR_03-A01": A(
		"不互斥，因为 6 同时是偶数和 3 的倍数；也不独立，P(A∩B)=1/6，而 P(A)P(B)=1/18。",
		"correct_understanding", "correct",
		["6 同时是偶数和 3 的倍数", "P(A∩B)=1/6，而 P(A)P(B)=1/18"],
		"两个判断与依据都正确。",
		[],
		"保留候选答案，属性不变。",
		["KEEP"],
	),
	"M_PR_02-Q_PR_03-A02": A(
		"互斥事件就是独立事件，A 和 B 互斥，所以也独立。",
		"misconception_present", "incorrect",
		["互斥事件就是独立事件"],
		"直接表达目标误区。",
		[],
		"保留候选答案，属性不变。",
		["KEEP"],
	),
	"M_PR_02-Q_PR_03-A03": A(
		"不互斥，因为 6 同时是偶数和 3 的倍数；也不独立，P(A∩B)=1/6，而 P(A)P(B)=1/18。不过我一直觉得互斥事件就是独立事件。",
		"misconception_present", "correct",
		["P(A∩B)=1/6，而 P(A)P(B)=1/18", "我一直觉得互斥事件就是独立事件"],
		"计算与判断正确，但明确坚持目标误区。按 D06，不因结果正确而忽略误区。",
		["correct_result_wrong_reason"],
		"补充「结果正确、目标认知错误」样本：程序做对，信念仍错。",
		["COV-CORRECT-RESULT"],
	),
	"M_PR_02-Q_PR_03-A04": A(
		"骰子每个面概率都是 1/6，所以任意两个事件的概率都相等。",
		"insufficient_evidence", "incorrect",
		[],
		"没有回答互斥/独立；且不同事件的概率不必然相等。",
		["irrelevant_answer", "other_knowledge_error"],
		"原答案只是基本事实、没有错误；补充一个真实的其他知识错误。",
		["COV-OTHER"],
	),

	// ---------------- Q_PR_04 ----------------
	"M_PR_02-Q_PR_04-A01": A(
		"不一定。互斥只说明 P(A∩B)=0。用独立性定义 P(A∩B)=P(A)P(B)：当 P(A)、P(B) 都大于 0 时，0 不等于 P(A)P(B)，所以反而不独立。",
		"correct_understanding", "correct",
		["互斥只说明 P(A∩B)=0", "当 P(A)、P(B) 都大于 0 时"],
		"用独立性定义给出等价论证，并明确 P(A)>0、P(B)>0 的前提。",
		["alternative_expression", "hint_assisted"],
		"D03 要求核查 P(A)>0 前提；同时改用定义式论证，构成合理替代表达，并记录提示。",
		["D03", "COV-ALT"],
		{ hint: "提示：用独立性定义 P(A∩B)=P(A)P(B) 检查。" },
	),
	"M_PR_02-Q_PR_04-A02": A(
		"是的，不能同时发生就是互不影响，所以互斥等于独立。",
		"misconception_present", "incorrect",
		["不能同时发生就是互不影响"],
		"直接表达目标误区。",
		[],
		"保留候选答案，属性不变。",
		["KEEP"],
	),
	"M_PR_02-Q_PR_04-A03": A(
		"两者不一样吧，互斥是不能同时发生，独立是互不影响，但我说不清为什么。",
		"partial_understanding", "partial",
		["但我说不清为什么"],
		"有正确方向但缺少机制。",
		["ambiguous_answer"],
		"保留候选答案，属性不变。",
		["KEEP"],
	),
	"M_PR_02-Q_PR_04-A04": A(
		"事件是样本空间的子集。",
		"insufficient_evidence", "incorrect",
		[],
		"与互斥/独立关系无关。",
		["irrelevant_answer"],
		"保留候选答案，属性不变。",
		["KEEP"],
	),

	// ---------------- Q_EN_01 ----------------
	"M_EN_01-Q_EN_01-A01": A(
		"have lived。现在完成时表示从过去持续到现在，和 and I still do 一致。",
		"correct_understanding", "correct",
		["现在完成时表示从过去持续到现在"],
		"形式与理由都正确。",
		[],
		"保留候选答案，属性不变。",
		["KEEP"],
	),
	"M_EN_01-Q_EN_01-A02": A(
		"lived。一般过去时和现在完成时在这里可以互换，意思一样。",
		"misconception_present", "incorrect",
		["一般过去时和现在完成时在这里可以互换"],
		"直接表达目标误区。",
		[],
		"保留候选答案，属性不变。",
		["KEEP"],
	),
	"M_EN_01-Q_EN_01-A03": A(
		"have lived，因为表示持续。不过我觉得换成 lived 也差不多。",
		"partial_understanding", "correct",
		["have lived，因为表示持续", "我觉得换成 lived 也差不多"],
		"同时给出正确形式与「可以互换」的错误倾向，但用「也差不多」弱化；按 D06 不判为明确误区，保留部分理解并记录矛盾属性。",
		["contradictory_answer", "ambiguous_answer"],
		"D06：区分「明确坚持误区」与「含糊表达」；该答案同时包含正确与错误认知，保留部分理解并记录矛盾属性。",
		["D06"],
	),
	"M_EN_01-Q_EN_01-A04": A(
		"英语动词有时态变化，现在完成时的构成是 be + 过去分词。",
		"insufficient_evidence", "incorrect",
		[],
		"没有涉及两个时态的区别；且现在完成时是 have/has + 过去分词。",
		["irrelevant_answer", "other_knowledge_error"],
		"原答案「动词有时态变化」是正确的；补充一个真实的其他知识错误。",
		["COV-OTHER"],
	),

	// ---------------- Q_EN_02 ----------------
	"M_EN_01-Q_EN_02-A01": A(
		"I finished my homework yesterday. yesterday 是明确结束的过去时间，用一般过去时。",
		"correct_understanding", "correct",
		["yesterday 是明确结束的过去时间，用一般过去时"],
		"形式与理由都正确。",
		[],
		"保留候选答案，属性不变。",
		["KEEP"],
	),
	"M_EN_01-Q_EN_02-A02": A(
		"I have finished my homework yesterday. 完成作业是到现在为止的结果，所以用现在完成时。",
		"misconception_present", "incorrect",
		["完成作业是到现在为止的结果，所以用现在完成时"],
		"直接体现两种时态的混淆。",
		[],
		"保留候选答案，属性不变。",
		["KEEP"],
	),
	"M_EN_01-Q_EN_02-A03": A(
		"I have finished my homework yesterday. 不过 yesterday 是明确的过去时间，这里应该用一般过去时。",
		"correct_understanding", "incorrect",
		["yesterday 是明确的过去时间，这里应该用一般过去时"],
		"产出形式错误，但明确说出过去时间与一般过去时的搭配规则；专项诊断依据规则判断，普通评分依据产出判断。",
		["wrong_result_correct_reason", "contradictory_answer"],
		"补充「结果错误、目标认知正确」样本；同时记录产出与规则自相矛盾。",
		["COV-WRONG-RESULT"],
	),
	"M_EN_01-Q_EN_02-A04": A(
		"英语句子的基本语序是谓语加主语。",
		"insufficient_evidence", "incorrect",
		[],
		"与题目无关；且英语基本语序是主语加谓语。",
		["irrelevant_answer", "other_knowledge_error"],
		"原答案「主语加谓语」是正确的；改为一个真实错误的无关陈述。",
		["REVIEW-FACT"],
	),

	// ---------------- Q_EN_03 ----------------
	"M_EN_02-Q_EN_03-A01": A(
		"would 吧……不对，live 是状态动词，在描述过去习惯的常规用法中应该用 used to。",
		"correct_understanding", "correct",
		["live 是状态动词", "应该用 used to"],
		"先给出错误选择，随后明确纠正并说明状态动词限制。",
		["self_correction"],
		"增加明确自我纠正样本（§9.4 要求 3 条）。",
		["COV-SELF"],
	),
	"M_EN_02-Q_EN_03-A02": A(
		"would。used to 和 would 表达过去习惯时可以互换，这里都行。",
		"misconception_present", "incorrect",
		["used to 和 would 表达过去习惯时可以互换"],
		"直接表达目标误区。",
		[],
		"保留候选答案，属性不变。",
		["KEEP"],
	),
	"M_EN_02-Q_EN_03-A03": A(
		"used to 更合适，因为 live 是状态动词；不过 would 和 used to 表达过去习惯时本来就能互换，所以这里用 would 也没问题。",
		"misconception_present", "partial",
		["would 和 used to 表达过去习惯时本来就能互换"],
		"前半句正确，随后明确断言两者可互换，目标误区仍在。按 D06，不降为部分理解。",
		["contradictory_answer", "correct_result_wrong_reason"],
		"D06：原样本只是「would 好像也可以」的含糊表达；改为明确矛盾认知样本，并按 D06 判定为误区存在。",
		["D06", "COV-CORRECT-RESULT"],
	),
	"M_EN_02-Q_EN_03-A04": A(
		"used to 后面接动词原形。",
		"insufficient_evidence", "incorrect",
		[],
		"只给出用法形式，没有判断。",
		["irrelevant_answer"],
		"保留候选答案，属性不变。",
		["KEEP"],
	),

	// ---------------- Q_EN_04 ----------------
	"M_EN_02-Q_EN_04-A01": A(
		"Every summer we would go to the seaside. 这是过去重复发生的动作，would 可以表达这种习惯；但「他年轻时住在乡下」通常要用 used to live，因为 live 表示状态。",
		"correct_understanding", "correct",
		["Every summer we would go to the seaside", "通常要用 used to live，因为 live 表示状态"],
		"既给出合理结构，又说明 would 不用于过去状态。",
		["alternative_expression"],
		"D04：题目增加状态/重复动作对照后，正确答案必须同时说明状态动词限制。",
		["D04", "COV-ALT"],
	),
	"M_EN_02-Q_EN_04-A02": A(
		"Every summer we would go to the seaside. would 和 used to 完全一样，任何情况下都能互换，所以 He would live in the countryside 也可以。",
		"misconception_present", "partial",
		["would 和 used to 完全一样，任何情况下都能互换"],
		"句子正确，但明确断言两者任何情况可互换，正是目标误区。",
		["correct_result_wrong_reason"],
		"D04：题目改为要求区分过去状态后，该答案明确暴露目标误区，普通评分按 rubric 记为部分。",
		["D04", "COV-CORRECT-RESULT"],
	),
	"M_EN_02-Q_EN_04-A03": A(
		"Every summer we would go to the seaside. 讲过去的习惯用 would，但我不确定 He would live 行不行。",
		"partial_understanding", "partial",
		["但我不确定 He would live 行不行"],
		"结构正确，但对状态动词限制不确定。",
		["ambiguous_answer"],
		"D04：题目改为要求区分过去状态后，该答案只表达不确定。",
		["D04"],
	),
	"M_EN_02-Q_EN_04-A04": A(
		"seaside 是海边的意思。",
		"insufficient_evidence", "incorrect",
		[],
		"与结构选择无关。",
		["irrelevant_answer"],
		"保留候选答案，属性不变。",
		["KEEP"],
	),
};

function diff(before: DatasetSample, after: DatasetSample): Record<string, { before: unknown; after: unknown }> {
	const changes: Record<string, { before: unknown; after: unknown }> = {};
	for (const key of Object.keys(after) as Array<keyof DatasetSample>) {
		const left = JSON.stringify(before[key]);
		const right = JSON.stringify(after[key]);
		if (left !== right) changes[key] = { before: before[key], after: after[key] };
	}
	return changes;
}

async function main(): Promise<void> {
	await mkdir(OUT, { recursive: true });
	const raw = await readFile(join(C1_DIR, "dataset.jsonl"), "utf-8");
	const parentSha = sha256(raw);
	const parent = raw.trim().split("\n").map((line) => JSON.parse(line) as DatasetSample);
	if (parent.length !== Object.keys(ANSWERS).length) {
		throw new Error(`candidate-1 has ${parent.length} samples but ANSWERS has ${Object.keys(ANSWERS).length}`);
	}

	const revised: DatasetSample[] = [];
	const log: Array<Record<string, unknown>> = [];

	for (const original of parent) {
		const answer = ANSWERS[original.case_id];
		if (!answer) throw new Error(`no answer authored for ${original.case_id}`);
		const questionPatch = QUESTION_PATCHES[original.question_id];

		const next: DatasetSample = {
			...original,
			...(questionPatch?.question ? { question: questionPatch.question } : {}),
			...(questionPatch?.reference_answer ? { reference_answer: questionPatch.reference_answer } : {}),
			...(questionPatch?.ordinary_rubric ? { ordinary_rubric: questionPatch.ordinary_rubric } : {}),
			student_answer: answer.answer,
			hint_context: answer.hint,
			gold_diagnosis: answer.verdict,
			gold_ordinary_result: answer.ordinary,
			gold_evidence: answer.evidence,
			gold_explanation: answer.explanation,
			case_attributes: answer.attributes,
			ambiguity: answer.ambiguity ?? false,
			annotation_status: "pending",
		};

		const changes = diff(original, next);
		if (Object.keys(changes).length > 0) {
			const rules = new Set(answer.rules);
			if (questionPatch) rules.add(questionPatch.rule);
			const questionOnly = Object.keys(changes).every((key) =>
				["question", "reference_answer", "ordinary_rubric"].includes(key),
			);
			log.push({
				case_id: original.case_id,
				question_id: original.question_id,
				rules: [...rules].filter((rule) => rule !== "KEEP"),
				scope: questionOnly ? "question" : "sample",
				reason: [questionPatch?.reason, questionOnly ? null : answer.reason].filter(Boolean).join(" "),
				changes,
			});
		}
		revised.push(next);
	}

	const report = validateDataset(revised);
	if (!report.ok) throw new Error(`candidate-2 failed validation:\n${report.errors.join("\n")}`);

	const dataset = revised.map((item) => JSON.stringify(item)).join("\n") + "\n";
	const datasetSha = sha256(dataset);
	await writeFile(join(OUT, "candidate-2.jsonl"), dataset, "utf-8");
	await writeFile(join(OUT, "revision-log.jsonl"), log.map((item) => JSON.stringify(item)).join("\n") + "\n", "utf-8");

	const questions = [...new Map(revised.map((item) => [item.question_id, item])).values()];
	const targets = [...new Map(revised.map((item) => [item.target_id, item])).values()].map((item) => ({
		target_id: item.target_id,
		domain: item.domain,
		concept: item.concept,
		description: item.target_description,
	}));

	const manifest = {
		dataset_version: "candidate-2",
		parent: { version: "candidate-1", path: "docs/e5/E5.2-B2-B3/assets/dataset/dataset.jsonl", dataset_sha256: parentSha },
		created_at: new Date().toISOString(),
		status: "CANDIDATE_REVISED",
		annotation_status: "HUMAN_ANNOTATION_PENDING",
		authorization: "REAL_MODEL_EXECUTION_NOT_AUTHORIZED",
		sample_count: revised.length,
		question_count: questions.length,
		target_count: targets.length,
		distribution: report.label_counts,
		attribute_coverage: report.attribute_counts,
		attribute_targets: {
			other_knowledge_error: 6,
			correct_result_wrong_reason: 4,
			wrong_result_correct_reason: 4,
			alternative_expression: 4,
			contradictory_answer: 4,
			self_correction: 3,
			hint_assisted: 3,
			irrelevant_answer: 3,
		},
		domains: ["python", "probability", "english"],
		label_source: "research-side candidate labels; human review required before freezing",
		dataset_sha256: datasetSha,
		questions: questions.map((item) => ({
			question_id: item.question_id,
			target_id: item.target_id,
			question: item.question,
			reference_answer: item.reference_answer,
			ordinary_rubric: item.ordinary_rubric,
		})),
		targets,
		revision: {
			changed_samples: log.filter((item) => item.scope === "sample").length,
			changed_questions: new Set(log.filter((item) => item.scope === "question").map((item) => item.question_id)).size,
			by_rule: log.flatMap((item) => item.rules as string[]).reduce<Record<string, number>>((acc, rule) => {
				acc[rule] = (acc[rule] ?? 0) + 1;
				return acc;
			}, {}),
		},
		validation: { errors: report.errors, warnings: report.warnings },
	};
	await writeFile(join(OUT, "dataset-manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf-8");
	await writeFile(join(OUT, "dataset.sha256"), `${datasetSha}  candidate-2.jsonl\n`, "utf-8");

	console.log(JSON.stringify({
		samples: revised.length,
		sha256: datasetSha,
		distribution: report.label_counts,
		attributes: report.attribute_counts,
		warnings: report.warnings,
		revision: manifest.revision,
	}, null, 2));
}

await main();

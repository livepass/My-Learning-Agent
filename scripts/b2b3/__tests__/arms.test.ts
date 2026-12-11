import { describe, expect, it } from "vitest";

import { runE0, runE1, runE2, type ProviderReply } from "../arms.js";
import type { LearningModelIdentity, LearningQuestion, MisconceptionDiagnosticPlan } from "../../../apps/learning-agent/src/memory/learner/types.js";

/**
 * E5.2-B2-B3-R1 — §14 experiment-script faults.
 *
 * Twelve simulated failures. Structural illegality (unparseable JSON, a missing
 * group) is distinguished from semantic weakness (a plan that is valid but
 * about the wrong target), which no structural validator can catch.
 */

const QUESTION: LearningQuestion = {
	question_id: "Q1",
	question_version: "1",
	concept_id: "M1",
	prompt: "执行 a = [1, 2]; b = a; b.append(3); print(a) 输出什么？",
	kind: "application",
	rubric_version: "t",
	rubric: [
		{ criterion_id: "c_output", description: "输出正确", weight: 2 },
		{ criterion_id: "c_reason", description: "解释原因", weight: 2 },
	],
	hints: [],
	reference_answer: "[1, 2, 3]",
};

const PLAN: MisconceptionDiagnosticPlan = {
	diagnostic_version: "d1",
	misconception_id: "M1",
	target_description_snapshot: "认为赋值会自动复制对象",
	question_id: "Q1",
	question_version: "1",
	question_kind: "application",
	correct_understanding_indicators: [
		{ indicator_id: "c_assign", side: "correct_understanding", description: "说明赋值只是绑定名字" },
		{ indicator_id: "c_copy", side: "correct_understanding", description: "说明复制才会创建新对象" },
	],
	misconception_indicators: [
		{ indicator_id: "m_copy", side: "misconception", description: "认为赋值会复制对象" },
	],
	evidence_groups: [
		{ group_id: "g_assign", purpose: "required_correct_understanding", indicator_ids: ["c_assign"], matching: "any" },
		{ group_id: "g_copy", purpose: "required_correct_understanding", indicator_ids: ["c_copy"], matching: "any" },
		{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_copy"], matching: "any" },
	],
};

const WITH_PLAN: LearningQuestion = { ...QUESTION, diagnostic_plan: PLAN };
const MODEL: LearningModelIdentity = { provider_id: "fixture", model_id: "fixture", model_version: null, version_source: "unavailable" };
const ANSWER = "输出 [1, 2, 3]。b = a 只是让 b 指向同一个列表，赋值不会复制对象；复制才会创建新对象。";
const SAMPLE = { student_answer: ANSWER };

function reply(text: string, status: ProviderReply["status"] = "ok"): ProviderReply {
	return { text, status, finish_reason: status === "ok" ? "stop" : status, usage: { input_tokens: null, output_tokens: null }, latency_ms: 1 };
}

const GOOD_ORDINARY = {
	result: "correct",
	feedback: "f",
	criteria: [
		{ criterion_id: "c_output", judgment: "met", explanation: "e" },
		{ criterion_id: "c_reason", judgment: "met", explanation: "e" },
	],
};

describe("E0 ordinary scoring", () => {
	it("1: an unparseable reply is invalid, not a zero score", () => {
		const result = runE0(SAMPLE, QUESTION, reply("not json"), MODEL);
		expect(result.ordinary_result).toBeNull();
		expect(result.error).toContain("invalid");
	});

	it("2: a provider failure is recorded as the status", () => {
		expect(runE0(SAMPLE, QUESTION, reply("", "timeout"), MODEL).error).toBe("timeout");
	});

	it("3: a valid reply goes through the production validator", () => {
		const result = runE0(SAMPLE, QUESTION, reply(JSON.stringify(GOOD_ORDINARY)), MODEL);
		expect(result.ordinary_result).toBe("correct");
		expect(result.ordinary_score).toBeGreaterThan(0);
	});
});

describe("E1 ordinary scoring validation (F07)", () => {
	it("4: an E1 ordinary assessment missing a criterion is rejected, not accepted", () => {
		const text = JSON.stringify({
			ordinary_assessment: {
				result: "correct",
				feedback: "f",
				criteria: [{ criterion_id: "c_output", judgment: "met", explanation: "e" }],
			},
			diagnosis: { verdict: "correct_understanding", explanation: "e", evidence_quotes: [] },
		});
		const result = runE1(SAMPLE, QUESTION, reply(text), MODEL);
		expect(result.ordinary_result).toBeNull();
		expect(result.ordinary_error).toContain("invalid");
		// The diagnosis itself is still usable: the two layers stay separate.
		expect(result.verdict).toBe("correct_understanding");
	});

	it("5: an E1 reply with a contradictory result and judgments is rejected", () => {
		const text = JSON.stringify({
			ordinary_assessment: {
				result: "correct",
				feedback: "f",
				criteria: [
					{ criterion_id: "c_output", judgment: "not_met", explanation: "e" },
					{ criterion_id: "c_reason", judgment: "not_met", explanation: "e" },
				],
			},
			diagnosis: { verdict: "insufficient_evidence", explanation: "e", evidence_quotes: [] },
		});
		const result = runE1(SAMPLE, QUESTION, reply(text), MODEL);
		expect(result.ordinary_result).toBeNull();
		expect(result.ordinary_error).toContain("invalid");
	});

	it("6: a valid E1 reply yields both an ordinary score and a verdict", () => {
		const text = JSON.stringify({
			ordinary_assessment: GOOD_ORDINARY,
			diagnosis: { verdict: "correct_understanding", explanation: "e", evidence_quotes: [] },
		});
		const result = runE1(SAMPLE, QUESTION, reply(text), MODEL);
		expect(result.ordinary_result).toBe("correct");
		expect(result.verdict).toBe("correct_understanding");
	});

	it("7: a missing ordinary_assessment is reported, not silently scored", () => {
		const text = JSON.stringify({ diagnosis: { verdict: "correct_understanding", explanation: "e", evidence_quotes: [] } });
		expect(runE1(SAMPLE, QUESTION, reply(text), MODEL).ordinary_error).toBe("missing_ordinary_assessment");
	});
});

describe("E2 diagnostic observations", () => {
	const observations = (judgments: unknown[]) => JSON.stringify({
		...GOOD_ORDINARY,
		diagnostic_observations: { judgments },
	});

	it("8: an observation quoting text absent from the answer is downgraded, not rejected", () => {
		const text = observations([
			{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "这句不在作答里" },
			{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制才会创建新对象" },
			{ indicator_id: "m_copy", judgment: "not_observed", form: "not_observed" },
		]);
		const result = runE2(SAMPLE, WITH_PLAN, reply(text), MODEL);
		expect(result.error).toBeNull();
		// c_assign was downgraded to not_observed, so a required group is unmet.
		expect(result.verdict).toBe("partial_understanding");
		// The raw quote is kept so quote statistics can see the bad source.
		expect(result.raw_quotes.some((item) => item.in_answer === false)).toBe(true);
	});

	it("9: an empty quote string is not a source quote", () => {
		const text = observations([
			{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "" },
			{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制才会创建新对象" },
			{ indicator_id: "m_copy", judgment: "not_observed", form: "not_observed" },
		]);
		const result = runE2(SAMPLE, WITH_PLAN, reply(text), MODEL);
		expect(result.raw_quotes.find((item) => item.indicator_id === "c_assign")?.in_answer).toBe(false);
	});

	it("10: a missing indicator is a structural rejection with a code", () => {
		const text = observations([
			{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "b = a 只是让 b 指向同一个列表" },
		]);
		const result = runE2(SAMPLE, WITH_PLAN, reply(text), MODEL);
		expect(result.error).toContain("invalid_observation:");
		expect(result.verdict).toBeNull();
	});

	it("11: an unknown indicator id is a structural rejection", () => {
		const text = observations([
			{ indicator_id: "c_assign", judgment: "supported", form: "verbatim_quote", quote: "b = a 只是让 b 指向同一个列表" },
			{ indicator_id: "c_copy", judgment: "supported", form: "verbatim_quote", quote: "复制才会创建新对象" },
			{ indicator_id: "m_copy", judgment: "not_observed", form: "not_observed" },
			{ indicator_id: "c_extra", judgment: "not_observed", form: "not_observed" },
		]);
		expect(runE2(SAMPLE, WITH_PLAN, reply(text), MODEL).error).toContain("invalid_observation:");
	});

	it("12: a structurally valid plan about the wrong target passes validation — semantic review, not a validator, must catch it", () => {
		// This is the F09 shape: identity is right, the indicators describe another
		// misconception. `validateDiagnosticPlan` accepts it, so the experiment
		// reports it and the semantic-isolation check is what rejects it.
		const wrongTarget: MisconceptionDiagnosticPlan = {
			...PLAN,
			misconception_id: "M1",
			target_description_snapshot: "认为赋值会自动复制对象",
			correct_understanding_indicators: [
				{ indicator_id: "c_outer", side: "correct_understanding", description: "说明 copy() 复制了外层列表" },
				{ indicator_id: "c_inner", side: "correct_understanding", description: "说明内层列表仍共享" },
			],
			misconception_indicators: [
				{ indicator_id: "m_recursive", side: "misconception", description: "认为浅拷贝递归复制" },
			],
			evidence_groups: [
				{ group_id: "g_outer", purpose: "required_correct_understanding", indicator_ids: ["c_outer"], matching: "any" },
				{ group_id: "g_inner", purpose: "required_correct_understanding", indicator_ids: ["c_inner"], matching: "any" },
				{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_recursive"], matching: "any" },
			],
		};
		const text = observations([
			{ indicator_id: "c_outer", judgment: "supported", form: "verbatim_quote", quote: "b = a 只是让 b 指向同一个列表" },
			{ indicator_id: "c_inner", judgment: "supported", form: "verbatim_quote", quote: "复制才会创建新对象" },
			{ indicator_id: "m_recursive", judgment: "not_observed", form: "not_observed" },
		]);
		const result = runE2(SAMPLE, { ...QUESTION, diagnostic_plan: wrongTarget }, reply(text), MODEL);
		// The structural pipeline happily returns a verdict; only the semantic
		// isolation check knows the plan is about M2, not M1.
		expect(result.error).toBeNull();
		expect(result.verdict).toBe("correct_understanding");
	});
});

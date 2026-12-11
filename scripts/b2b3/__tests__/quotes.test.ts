import { describe, expect, it } from "vitest";

import { attachQualification, extractE1Quotes, extractRawQuotes, summarizeQuotes } from "../quotes.js";

/**
 * E5.2-B2-B3-R1 — raw quote statistics.
 *
 * The defect this guards: `answer.includes("")` is true, so an empty quote used
 * to look like a valid source quote. And a quote that qualification downgraded
 * used to disappear from the denominator.
 */

const ANSWER = "赋值只是让另一个名字指向同一个对象，修改其中一个会影响另一个。";

function e2Reply(judgments: Array<Record<string, unknown>>): string {
	return JSON.stringify({
		result: "correct",
		feedback: "f",
		criteria: [{ criterion_id: "c1", judgment: "met", explanation: "e" }],
		diagnostic_observations: { judgments },
	});
}

describe("raw quote extraction", () => {
	it("keeps a quote that qualification would downgrade", () => {
		const quotes = extractRawQuotes(e2Reply([
			{ indicator_id: "c1", judgment: "supported", form: "verbatim_quote", quote: "赋值只是让另一个名字指向同一个对象" },
			{ indicator_id: "c2", judgment: "supported", form: "verbatim_quote", quote: "这句不在答案里" },
		]), ANSWER);
		expect(quotes).toHaveLength(2);
		expect(quotes[1]!.in_answer).toBe(false);
		const stats = summarizeQuotes(quotes);
		expect(stats.total_submitted).toBe(2);
		expect(stats.source_rate).toBe(0.5);
	});

	it("an empty string is not a source quote", () => {
		const quotes = extractRawQuotes(e2Reply([
			{ indicator_id: "c1", judgment: "not_observed", form: "not_observed", quote: "" },
		]), ANSWER);
		expect(quotes[0]!.is_empty).toBe(true);
		expect(quotes[0]!.in_answer).toBe(false);
		expect(summarizeQuotes(quotes).empty_strings).toBe(1);
		expect(summarizeQuotes(quotes).source_rate).toBe(0);
	});

	it("a non-string quote is counted as a non-string value", () => {
		const quotes = extractRawQuotes(e2Reply([
			{ indicator_id: "c1", judgment: "supported", form: "verbatim_quote", quote: 42 },
		]), ANSWER);
		expect(quotes[0]!.is_string).toBe(false);
		expect(summarizeQuotes(quotes).non_string_values).toBe(1);
	});

	it("a too-long quote is counted", () => {
		const long = "很".repeat(201);
		const quotes = extractRawQuotes(e2Reply([
			{ indicator_id: "c1", judgment: "supported", form: "verbatim_quote", quote: long },
		]), ANSWER);
		expect(summarizeQuotes(quotes).too_long).toBe(1);
	});

	it("unparseable output yields no quotes rather than a fake zero-error row", () => {
		const quotes = extractRawQuotes("not json", ANSWER);
		expect(quotes).toEqual([]);
		expect(summarizeQuotes(quotes).source_rate).toBeNull();
	});

	it("attaches qualification outcomes and keeps the downgrade reason", () => {
		const quotes = extractRawQuotes(e2Reply([
			{ indicator_id: "c1", judgment: "supported", form: "verbatim_quote", quote: "这句不在答案里" },
			{ indicator_id: "c2", judgment: "supported", form: "verbatim_quote", quote: "修改其中一个会影响另一个" },
		]), ANSWER);
		const attached = attachQualification(quotes, [
			{ indicator_id: "c1", judgment: "not_observed", form: "verbatim_quote", provenance: "none", qualification: "引文不在当前作答中" },
			{ indicator_id: "c2", judgment: "supported", form: "verbatim_quote", provenance: "qualified", quote: "修改其中一个会影响另一个", qualification: "引文存在于当前作答" },
		]);
		expect(attached[0]!.qualified).toBe(false);
		expect(attached[0]!.downgrade_reason).toBe("引文不在当前作答中");
		expect(attached[1]!.qualified).toBe(true);
		const stats = summarizeQuotes(attached);
		expect(stats.qualification_rate).toBe(0.5);
		expect(stats.source_rate).toBe(0.5);
	});
});

describe("E1 quotes", () => {
	it("extracts evidence_quotes and treats an empty string as no source", () => {
		const reply = JSON.stringify({
			ordinary_assessment: { result: "correct", feedback: "f", criteria: [] },
			diagnosis: { verdict: "correct_understanding", explanation: "e", evidence_quotes: ["", "修改其中一个会影响另一个"] },
		});
		const quotes = extractE1Quotes(reply, ANSWER);
		expect(quotes).toHaveLength(2);
		expect(quotes[0]!.in_answer).toBe(false);
		expect(quotes[1]!.in_answer).toBe(true);
		expect(summarizeQuotes(quotes).source_rate).toBe(0.5);
	});

	it("a missing diagnosis yields no quotes", () => {
		expect(extractE1Quotes(JSON.stringify({ ordinary_assessment: {} }), ANSWER)).toEqual([]);
	});
});

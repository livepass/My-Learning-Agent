import { describe, expect, it } from "vitest";
import {
	deriveDiagnosis,
	evaluateDiagnosis,
	qualifyDiagnosticJudgments,
	verdictFromBasis,
} from "./diagnostic-derive.js";
import type { MisconceptionDiagnosticPlan } from "../memory/learner/types.js";

/**
 * R 计划：两个必要组，使“必要证据不完整”与“全部满足”可区分。
 * `m_aux` 不属于任何组，用来验证误区侧证据不能推进 partial。
 */
const PLAN: MisconceptionDiagnosticPlan = {
	diagnostic_version: "d1",
	misconception_id: "misc_v2_fixture",
	target_description_snapshot: "认为浅拷贝会递归复制所有嵌套对象",
	question_id: "q_r",
	question_version: "1",
	question_kind: "application",
	correct_understanding_indicators: [
		{ indicator_id: "c_req_a", side: "correct_understanding", description: "必要正确 A" },
		{ indicator_id: "c_req_b", side: "correct_understanding", description: "必要正确 B" },
		{ indicator_id: "c_sup", side: "correct_understanding", description: "辅助正确" },
	],
	misconception_indicators: [
		{ indicator_id: "m_sig", side: "misconception", description: "关键误区表现" },
		{ indicator_id: "m_aux", side: "misconception", description: "非关键误区表现" },
	],
	evidence_groups: [
		{ group_id: "g_req_a", purpose: "required_correct_understanding", indicator_ids: ["c_req_a"], matching: "any" },
		{ group_id: "g_req_b", purpose: "required_correct_understanding", indicator_ids: ["c_req_b"], matching: "any" },
		{ group_id: "g_sup", purpose: "supporting_correct_understanding", indicator_ids: ["c_sup"], matching: "any" },
		{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_sig"], matching: "any" },
	],
};

const ANSWER = "外层是新对象，内层是同一个对象。";

type Jud = { id: string; j: "supported" | "contradicted" | "not_observed"; f?: "verbatim_quote" | "semantic_paraphrase" | "model_inference" | "not_observed"; q?: string };

const n = (id: string): Jud => ({ id, j: "not_observed", f: "not_observed" });
const sup = (id: string, quote = "外层是新对象"): Jud => ({ id, j: "supported", f: "verbatim_quote", q: quote });
const con = (id: string, quote = "内层是同一个对象"): Jud => ({ id, j: "contradicted", f: "verbatim_quote", q: quote });

const allNotObserved = (): Jud[] => [n("c_req_a"), n("c_req_b"), n("c_sup"), n("m_sig"), n("m_aux")];

const withOverrides = (overrides: Jud[]): Jud[] => {
	const map = new Map(overrides.map((item) => [item.id, item]));
	return allNotObserved().map((item) => map.get(item.id) ?? item);
};

const raw = (judgments: Jud[]) => judgments.map(({ id, j, f, q }) => ({
	indicator_id: id,
	judgment: j,
	...(f ? { form: f } : {}),
	...(q ? { quote: q } : {}),
}));

const evaluate = (judgments: Jud[]) => evaluateDiagnosis({ plan: PLAN, answer: ANSWER, raw: raw(judgments) });

describe("R01–R08 fixed cases", () => {
	it("R01: only a non-signature misconception indicator supported -> insufficient_evidence", () => {
		const result = evaluate(withOverrides([sup("m_aux", "内层是同一个对象")]));
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.outcome.verdict).toBe("insufficient_evidence");
		expect(result.outcome.basis.positive_progress).toBe(false);
		expect(result.outcome.basis.positive_sources).toEqual([]);
	});

	it("R02: one of two required groups satisfied -> partial_understanding", () => {
		const result = evaluate(withOverrides([sup("c_req_a")]));
		expect(result.ok && result.outcome.verdict).toBe("partial_understanding");
	});

	it("R03: only signature supported -> misconception_present", () => {
		const result = evaluate(withOverrides([sup("m_sig", "内层是同一个对象")]));
		expect(result.ok && result.outcome.verdict).toBe("misconception_present");
	});

	it("R04: required groups + signature together -> misconception_present", () => {
		const result = evaluate(withOverrides([sup("c_req_a"), sup("c_req_b", "内层是同一个对象"), sup("m_sig", "内层是同一个对象")]));
		expect(result.ok && result.outcome.verdict).toBe("misconception_present");
	});

	it("R05: all required groups satisfied, signature contradicted -> correct_understanding", () => {
		const result = evaluate(withOverrides([sup("c_req_a"), sup("c_req_b", "内层是同一个对象"), con("m_sig")]));
		expect(result.ok && result.outcome.verdict).toBe("correct_understanding");
	});

	it("R06: only paraphrase correct evidence -> insufficient_evidence", () => {
		const result = evaluate(withOverrides([{ id: "c_req_a", j: "supported", f: "semantic_paraphrase" }]));
		expect(result.ok && result.outcome.verdict).toBe("insufficient_evidence");
	});

	it("R07: only supporting correct evidence -> partial_understanding", () => {
		const result = evaluate(withOverrides([sup("c_sup", "内层是同一个对象")]));
		expect(result.ok && result.outcome.verdict).toBe("partial_understanding");
	});

	it("R08: required contradicted, rest not observed -> insufficient_evidence", () => {
		const result = evaluate(withOverrides([con("c_req_a")]));
		expect(result.ok && result.outcome.verdict).toBe("insufficient_evidence");
	});

	it("never lets a misconception-side indicator appear in positive_sources", () => {
		for (const caseJudgments of [
			withOverrides([sup("m_aux", "内层是同一个对象")]),
			withOverrides([sup("m_sig", "内层是同一个对象")]),
			withOverrides([sup("c_req_a"), sup("m_sig", "内层是同一个对象")]),
		]) {
			const result = evaluate(caseJudgments);
			expect(result.ok).toBe(true);
			if (!result.ok) continue;
			expect(result.outcome.basis.positive_sources.some((id) => id.startsWith("m_"))).toBe(false);
		}
	});
});

describe("material conflict protection", () => {
	/** A single `any` required group that holds both qualified support and qualified denial. */
	const ANY_PLAN: MisconceptionDiagnosticPlan = {
		...PLAN,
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

	it("does not yield correct_understanding when a required group is satisfied by one indicator while another is denied", () => {
		const result = evaluateDiagnosis({
			plan: ANY_PLAN,
			answer: ANSWER,
			raw: [
				{ indicator_id: "c1", judgment: "supported", form: "verbatim_quote", quote: "外层是新对象" },
				{ indicator_id: "c2", judgment: "contradicted", form: "verbatim_quote", quote: "内层是同一个对象" },
				{ indicator_id: "m_sig", judgment: "not_observed", form: "not_observed" },
			],
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.outcome.verdict).not.toBe("correct_understanding");
		expect(result.outcome.basis.material_conflict).toBe(true);
		expect(result.outcome.basis.conflict_groups).toEqual(["g_any"]);
		// Original positive and negative evidence are both preserved.
		const kept = result.outcome.judgments.filter((item) => item.indicator_id === "c2");
		expect(kept[0].judgment).toBe("contradicted");
		expect(kept[0].provenance).toBe("qualified");
	});

	it("still prefers misconception_present over the conflict path", () => {
		const result = evaluateDiagnosis({
			plan: ANY_PLAN,
			answer: ANSWER,
			raw: [
				{ indicator_id: "c1", judgment: "supported", form: "verbatim_quote", quote: "外层是新对象" },
				{ indicator_id: "c2", judgment: "contradicted", form: "verbatim_quote", quote: "内层是同一个对象" },
				{ indicator_id: "m_sig", judgment: "supported", form: "verbatim_quote", quote: "内层是同一个对象" },
			],
		});
		expect(result.ok && result.outcome.verdict).toBe("misconception_present");
	});

	it("does not flag a conflict when only weak evidence is contradicted", () => {
		const result = evaluateDiagnosis({
			plan: ANY_PLAN,
			answer: ANSWER,
			raw: [
				{ indicator_id: "c1", judgment: "supported", form: "verbatim_quote", quote: "外层是新对象" },
				{ indicator_id: "c2", judgment: "contradicted", form: "semantic_paraphrase" },
				{ indicator_id: "m_sig", judgment: "not_observed", form: "not_observed" },
			],
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.outcome.basis.material_conflict).toBe(false);
		expect(result.outcome.verdict).toBe("correct_understanding");
	});
});

describe("evidence qualification", () => {
	it("downgrades a quote that is not in the current answer", () => {
		const { qualified, errors } = qualifyDiagnosticJudgments(
			PLAN,
			ANSWER,
			raw(withOverrides([{ id: "c_req_a", j: "supported", f: "verbatim_quote", q: "浅拷贝会复制整个对象图" }])),
		);
		expect(errors).toEqual([]);
		const item = qualified.find((entry) => entry.indicator_id === "c_req_a")!;
		expect(item.judgment).toBe("not_observed");
		expect(item.provenance).toBe("none");
	});

	it("downgrades an oversized quote", () => {
		const { qualified } = qualifyDiagnosticJudgments(
			PLAN,
			ANSWER,
			raw(withOverrides([{ id: "c_req_a", j: "supported", f: "verbatim_quote", q: ANSWER.repeat(50) }])),
		);
		expect(qualified.find((entry) => entry.indicator_id === "c_req_a")!.provenance).toBe("none");
	});

	it("marks paraphrase and inference as weak", () => {
		const { qualified } = qualifyDiagnosticJudgments(PLAN, ANSWER, raw(withOverrides([
			{ id: "c_req_a", j: "supported", f: "semantic_paraphrase" },
			{ id: "c_req_b", j: "supported", f: "model_inference" },
		])));
		expect(qualified.find((entry) => entry.indicator_id === "c_req_a")!.provenance).toBe("weak");
		expect(qualified.find((entry) => entry.indicator_id === "c_req_b")!.provenance).toBe("weak");
	});

	it("rejects a model that tries to declare provenance or a verdict", () => {
		const provenance = qualifyDiagnosticJudgments(PLAN, ANSWER, [{ indicator_id: "c_req_a", judgment: "supported", form: "verbatim_quote", quote: "外层是新对象", provenance: "qualified" }]);
		expect(provenance.errors).toContain("MALFORMED_OUTPUT");
		const verdict = qualifyDiagnosticJudgments(PLAN, ANSWER, [{ indicator_id: "c_req_a", judgment: "supported", form: "verbatim_quote", quote: "外层是新对象", verdict: "correct_understanding" }]);
		expect(verdict.errors).toContain("VERDICT_MISMATCH");
	});

	it("rejects not_observed carrying a quote", () => {
		const { errors } = qualifyDiagnosticJudgments(
			PLAN,
			ANSWER,
			raw(withOverrides([{ id: "c_req_a", j: "not_observed", f: "not_observed", q: "外层是新对象" }])),
		);
		expect(errors).toContain("NOT_OBSERVED_WITH_QUOTE");
	});

	it("rejects unknown, duplicate and missing indicators", () => {
		const unknown = qualifyDiagnosticJudgments(PLAN, ANSWER, [...raw(allNotObserved()), { indicator_id: "c_extra", judgment: "supported", form: "verbatim_quote", quote: "外层是新对象" }]);
		expect(unknown.errors).toContain("UNKNOWN_INDICATOR");
		const duplicate = qualifyDiagnosticJudgments(PLAN, ANSWER, [...raw(allNotObserved()), { indicator_id: "c_req_a", judgment: "not_observed", form: "not_observed" }]);
		expect(duplicate.errors).toContain("DUPLICATE_INDICATOR");
		const missing = qualifyDiagnosticJudgments(PLAN, ANSWER, raw(allNotObserved().slice(0, 4)));
		expect(missing.errors).toContain("MISSING_INDICATOR");
	});

	it("rejects a non-array payload", () => {
		expect(qualifyDiagnosticJudgments(PLAN, ANSWER, "nope").errors).toContain("MALFORMED_OUTPUT");
	});
});

describe("boolean space and judgement space", () => {
	it("maps all 8 boolean combinations to exactly one verdict", () => {
		const seen = new Map<string, string>();
		for (const signature of [false, true]) {
			for (const allRequired of [false, true]) {
				for (const positive of [false, true]) {
					for (const conflict of [false, true]) {
						const basis = {
							signature_satisfied: signature,
							all_required_satisfied: allRequired,
							positive_progress: positive,
							satisfied_groups: [],
							unsatisfied_required_groups: [],
							positive_sources: [],
							conflict_groups: conflict ? ["g"] : [],
							material_conflict: conflict,
						};
						const { verdict } = verdictFromBasis(basis);
						seen.set(`${signature}|${allRequired}|${positive}|${conflict}`, verdict);
					}
				}
			}
		}
		expect(seen.size).toBe(16);
		// The conflict flag only ever changes the "clean correct" branch.
		expect(seen.get("false|true|true|true")).toBe("partial_understanding");
		expect(seen.get("false|true|true|false")).toBe("correct_understanding");
		expect(seen.get("false|true|false|true")).toBe("insufficient_evidence");
		expect(seen.get("true|true|true|true")).toBe("misconception_present");
	});

	it("exhausts 64 legal judgement vectors with exactly one verdict each", () => {
		const options = (id: string, index: number) => {
			switch (index) {
				case 0: return { indicator_id: id, judgment: "supported" as const, form: "verbatim_quote" as const, quote: "外层是新对象" };
				case 1: return { indicator_id: id, judgment: "supported" as const, form: "semantic_paraphrase" as const };
				case 2: return { indicator_id: id, judgment: "contradicted" as const, form: "verbatim_quote" as const, quote: "内层是同一个对象" };
				default: return { indicator_id: id, judgment: "not_observed" as const, form: "not_observed" as const };
			}
		};
		const counts: Record<string, number> = {};
		let total = 0;
		for (let a = 0; a < 4; a += 1) {
			for (let b = 0; b < 4; b += 1) {
				for (let c = 0; c < 4; c += 1) {
					// 3-indicator plan: required c_req_a, supporting c_sup, signature m_sig.
					const plan: MisconceptionDiagnosticPlan = {
						...PLAN,
						correct_understanding_indicators: [
							{ indicator_id: "c_req_a", side: "correct_understanding", description: "必要" },
							{ indicator_id: "c_sup", side: "correct_understanding", description: "辅助" },
						],
						misconception_indicators: [{ indicator_id: "m_sig", side: "misconception", description: "关键" }],
						evidence_groups: [
							{ group_id: "g_req_a", purpose: "required_correct_understanding", indicator_ids: ["c_req_a"], matching: "any" },
							{ group_id: "g_sup", purpose: "supporting_correct_understanding", indicator_ids: ["c_sup"], matching: "any" },
							{ group_id: "g_sig", purpose: "misconception_signature", indicator_ids: ["m_sig"], matching: "any" },
						],
					};
					const result = evaluateDiagnosis({
						plan,
						answer: ANSWER,
						raw: [options("c_req_a", a), options("c_sup", b), options("m_sig", c)],
					});
					expect(result.ok).toBe(true);
					if (!result.ok) continue;
					total += 1;
					counts[result.outcome.verdict] = (counts[result.outcome.verdict] ?? 0) + 1;
				}
			}
		}
		expect(total).toBe(64);
		expect(Object.values(counts).reduce((sum, value) => sum + value, 0)).toBe(64);
		expect(counts.misconception_present).toBe(16);
	});

	it("derives satisfied_groups and unsatisfied_required_groups", () => {
		const { qualified } = qualifyDiagnosticJudgments(PLAN, ANSWER, raw(withOverrides([sup("c_req_a")])));
		const basis = deriveDiagnosis(PLAN, qualified);
		expect(basis.satisfied_groups).toEqual(["g_req_a"]);
		expect(basis.unsatisfied_required_groups).toEqual(["g_req_b"]);
	});
});

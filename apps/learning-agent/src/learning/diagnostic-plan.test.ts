import { describe, expect, it } from "vitest";
import {
	MAX_DIAGNOSTIC_INDICATORS,
	assembleDiagnosticPlan,
	validateDiagnosticPlan,
} from "./diagnostic-plan.js";
import type { MisconceptionDiagnosticPlan } from "../memory/learner/types.js";

const BASE: MisconceptionDiagnosticPlan = {
	diagnostic_version: "d1",
	misconception_id: "misc_v2_fixture",
	target_description_snapshot: "认为浅拷贝会递归复制所有嵌套对象",
	question_id: "q_fixture",
	question_version: "1",
	question_kind: "application",
	correct_understanding_indicators: [
		{ indicator_id: "c_outer", side: "correct_understanding", description: "外层是新对象" },
		{ indicator_id: "c_inner", side: "correct_understanding", description: "内层被共享" },
		{ indicator_id: "c_predict", side: "correct_understanding", description: "能预测修改效果" },
	],
	misconception_indicators: [
		{ indicator_id: "m_recursive", side: "misconception", description: "认为内层也被复制" },
		{ indicator_id: "m_derive", side: "misconception", description: "据此推导修改互不影响" },
	],
	evidence_groups: [
		{ group_id: "g_outer", purpose: "required_correct_understanding", indicator_ids: ["c_outer"], matching: "any" },
		{ group_id: "g_inner", purpose: "required_correct_understanding", indicator_ids: ["c_inner"], matching: "any" },
		{ group_id: "g_predict", purpose: "supporting_correct_understanding", indicator_ids: ["c_predict"], matching: "any" },
		{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_recursive"], matching: "any" },
	],
};

const clone = (): MisconceptionDiagnosticPlan => structuredClone(BASE);
const errorsOf = (value: unknown): string[] => {
	const result = validateDiagnosticPlan(value);
	return result.ok ? [] : result.errors;
};

describe("validateDiagnosticPlan", () => {
	it("accepts the baseline plan", () => {
		const result = validateDiagnosticPlan(clone());
		expect(result.ok).toBe(true);
	});

	it("rejects null, undefined, arrays and primitives", () => {
		expect(errorsOf(null)).toHaveLength(1);
		expect(errorsOf(undefined)).toHaveLength(1);
		expect(errorsOf([BASE])[0]).toContain("数组");
		expect(errorsOf("not a plan")[0]).toContain("string");
		expect(errorsOf(42)[0]).toContain("number");
	});

	it("rejects an unsupported diagnostic_version", () => {
		const plan = { ...clone(), diagnostic_version: "d2" };
		expect(errorsOf(plan).join()).toContain("diagnostic_version");
	});

	it("rejects unknown fields at every level", () => {
		expect(errorsOf({ ...clone(), extra: 1 }).join()).toContain("未知字段");
		const plan = clone();
		(plan.correct_understanding_indicators[0] as unknown as Record<string, unknown>).extra = 1;
		expect(errorsOf(plan).join()).toContain("未知字段");
		const plan2 = clone();
		(plan2.evidence_groups[0] as unknown as Record<string, unknown>).extra = 1;
		expect(errorsOf(plan2).join()).toContain("未知字段");
	});

	it("rejects wrong field types and empty/oversized descriptions", () => {
		expect(errorsOf({ ...clone(), misconception_id: 12345 }).join()).toContain("misconception_id");
		expect(errorsOf({ ...clone(), question_kind: "essay" }).join()).toContain("question_kind");
		const empty = clone();
		empty.correct_understanding_indicators[0].description = "   ";
		expect(errorsOf(empty).join()).toContain("描述");
		const long = clone();
		long.correct_understanding_indicators[0].description = "x".repeat(5000);
		expect(errorsOf(long).join()).toContain("描述");
	});

	it("rejects an illegal indicator side", () => {
		const plan = clone();
		// A misconception indicator declared as correct in the correct array.
		(plan.correct_understanding_indicators[0] as unknown as Record<string, unknown>).side = "misconception";
		expect(errorsOf(plan).join()).toContain("side");
	});

	it("rejects illegal purpose and matching", () => {
		const plan = clone();
		(plan.evidence_groups[0] as unknown as Record<string, unknown>).purpose = "bogus";
		expect(errorsOf(plan).join()).toContain("purpose");
		const plan2 = clone();
		(plan2.evidence_groups[0] as unknown as Record<string, unknown>).matching = "some";
		expect(errorsOf(plan2).join()).toContain("matching");
	});

	it("rejects duplicate indicator ids and duplicate group ids", () => {
		const plan = clone();
		plan.correct_understanding_indicators.push({ indicator_id: "c_outer", side: "correct_understanding", description: "重复" });
		expect(errorsOf(plan).join()).toContain("indicator_id 重复");
		const plan2 = clone();
		plan2.evidence_groups.push({ group_id: "g_outer", purpose: "supporting_correct_understanding", indicator_ids: ["c_predict"], matching: "any" });
		expect(errorsOf(plan2).join()).toContain("group_id 重复");
	});

	it("rejects duplicate refs inside one group and dangling refs", () => {
		const plan = clone();
		plan.evidence_groups[0].indicator_ids = ["c_outer", "c_outer"];
		expect(errorsOf(plan).join()).toContain("组内重复引用");
		const plan2 = clone();
		plan2.evidence_groups[0].indicator_ids = ["c_ghost"];
		expect(errorsOf(plan2).join()).toContain("悬空");
	});

	it("rejects a cross-side reference", () => {
		const plan = clone();
		plan.evidence_groups[0].indicator_ids = ["m_recursive"];
		expect(errorsOf(plan).join()).toContain("侧别冲突");
	});

	it("rejects a plan with no required group or no signature group", () => {
		const noRequired = clone();
		noRequired.evidence_groups = noRequired.evidence_groups.map((group) =>
			group.purpose === "required_correct_understanding"
				? { ...group, purpose: "supporting_correct_understanding" as const }
				: group,
		);
		expect(errorsOf(noRequired).join()).toContain("required_correct_understanding 组");

		const noSignature = clone();
		noSignature.evidence_groups = noSignature.evidence_groups.filter((group) => group.purpose !== "misconception_signature");
		expect(errorsOf(noSignature).join()).toContain("misconception_signature 组");
	});

	it("rejects a correct indicator that belongs to no group", () => {
		const plan = clone();
		plan.correct_understanding_indicators.push({ indicator_id: "c_dead", side: "correct_understanding", description: "不属于任何组" });
		expect(errorsOf(plan).join()).toContain("不属于任何组");
	});

	it("rejects one indicator shared by two groups", () => {
		const plan = clone();
		plan.evidence_groups.push({ group_id: "g_dup", purpose: "supporting_correct_understanding", indicator_ids: ["c_outer"], matching: "any" });
		expect(errorsOf(plan).join()).toContain("多个组");
	});

	it("rejects too many indicators", () => {
		const plan = clone();
		for (let i = 0; i < MAX_DIAGNOSTIC_INDICATORS; i += 1) {
			plan.correct_understanding_indicators.push({ indicator_id: `c_extra_${i}`, side: "correct_understanding", description: "多余" });
		}
		expect(errorsOf(plan).join()).toContain("上限");
	});
});

describe("assembleDiagnosticPlan", () => {
	it("writes every server-owned field and ignores a proposal's own identity", () => {
		const assembled = assembleDiagnosticPlan({
			misconceptionId: "misc_v2_server",
			targetDescription: "服务端快照",
			questionId: "q_server",
			questionVersion: "7",
			questionKind: "transfer",
			proposal: {
				correct_understanding_indicators: BASE.correct_understanding_indicators,
				misconception_indicators: BASE.misconception_indicators,
				evidence_groups: BASE.evidence_groups,
				// A proposal trying to overwrite server fields is simply ignored.
				...( { misconception_id: "misc_v2_forged" } as object),
			},
		});
		const result = validateDiagnosticPlan(assembled);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.plan.misconception_id).toBe("misc_v2_server");
		expect(result.plan.question_id).toBe("q_server");
		expect(result.plan.question_version).toBe("7");
		expect(result.plan.question_kind).toBe("transfer");
		expect(result.plan.target_description_snapshot).toBe("服务端快照");
	});

	it("fails validation when the proposal is structurally broken", () => {
		const assembled = assembleDiagnosticPlan({
			misconceptionId: "misc_v2_server",
			targetDescription: "快照",
			questionId: "q_server",
			questionVersion: "1",
			questionKind: "application",
			proposal: { correct_understanding_indicators: [], misconception_indicators: [], evidence_groups: [] },
		});
		expect(validateDiagnosticPlan(assembled).ok).toBe(false);
	});
});

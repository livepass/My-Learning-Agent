import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { assembleDiagnosticPlan, validateDiagnosticPlan } from "../../../apps/learning-agent/src/learning/diagnostic-plan.js";
import { buildPlanPrompt, INDICATOR_ID_RULE } from "../plan-freeze.js";

/**
 * E5.2-B2-B3-Pilot-P3-R1 — the plan-prompt alignment (F01–F09).
 *
 * The P3 run's three plans were rejected because the model wrote `CU1`/`M1`
 * while the validator requires `^[a-z0-9][a-z0-9_]*$`. The experiment prompt
 * never stated the format. These tests pin the fix and replay the real failed
 * replies against the real validator.
 *
 * Offline only: no provider, no network.
 */

const ROOT = resolve(process.cwd());
const P3_RUN = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P3", "assets", "runs", "pilot-real");
const PLAN_PROMPT_FILES = ["P_Q_PY_01", "P_Q_PR_01", "P_Q_EN_01"];

const SOURCE = {
	target_description: "认为字典赋值会自动复制字典",
	question: "执行 d = {'a': 1}; e = d; e['b'] = 2; print(d) 输出什么？为什么？",
	reference_answer: "输出 {'a': 1, 'b': 2}：e 与 d 指向同一个字典，赋值不复制字典。",
	ordinary_rubric: [
		{ criterion_id: "c_output", description: "给出正确的输出", weight: 2 },
		{ criterion_id: "c_reason", description: "说明两个名字指向同一个字典", weight: 2 },
	],
};

function prompt(): string {
	return buildPlanPrompt(SOURCE);
}

/** The real reply the model gave in P3, read from the archived run. */
async function archivedReply(questionId: string): Promise<Record<string, unknown>> {
	const record = JSON.parse(await readFile(join(P3_RUN, "plans", `${questionId}.json`), "utf-8")) as {
		raw_provider_reply: string;
		status: string;
		reason: string | null;
	};
	expect(record.status).toBe("invalid_plan");
	return JSON.parse(record.raw_provider_reply) as Record<string, unknown>;
}

/** Build a plan from a proposal exactly as the runner does. */
function assemble(proposal: Record<string, unknown>) {
	return assembleDiagnosticPlan({
		misconceptionId: "P_PY_M1",
		targetDescription: SOURCE.target_description,
		questionId: "P_Q_PY_01",
		questionVersion: "1",
		questionKind: "application",
		proposal: {
			correct_understanding_indicators: proposal.correct_understanding_indicators,
			misconception_indicators: proposal.misconception_indicators,
			evidence_groups: proposal.evidence_groups,
		},
	});
}

// ---------------------------------------------------------------------------
// F01–F03: the prompt states the id, group and reference rules
// ---------------------------------------------------------------------------
describe("F01–F03: the prompt states the identifier and reference rules", () => {
	it("F01: states the indicator_id format, length, uniqueness and examples", () => {
		const text = prompt();
		expect(text).toContain(INDICATOR_ID_RULE);
		expect(text).toContain("小写字母/数字/下划线");
		expect(text).toContain("不超过 48 个字符");
		expect(text).toContain("indicator_id 不得重复");
		// A legal and an illegal example, so the format is not merely described.
		expect(text).toContain("cu_core");
		expect(text).toContain("CU1（含大写）");
	});

	it("F02: states the group_id format and the group-count ceiling", () => {
		const text = prompt();
		expect(text).toContain("g_required");
		expect(text).toContain("g_signature");
		expect(text).toContain("证据组总数不超过 8 组");
		expect(text).toContain("指标总数不超过 12 条");
	});

	it("F03: states that group references must resolve and are single-owner", () => {
		const text = prompt();
		expect(text).toContain("必须逐字引用上面已声明的 indicator_id");
		expect(text).toContain("只能属于一个组");
		expect(text).toContain("正确理解组只能引用正确理解指标");
	});
});

// ---------------------------------------------------------------------------
// F04: the production semantic constraints are present
// ---------------------------------------------------------------------------
describe("F04: the production semantic constraints are carried over", () => {
	it("names each rule the production prompt states", () => {
		const text = prompt();
		expect(text).toContain("必要正确认知指标必须围绕题目指定的目标误区");
		expect(text).toContain("不要把普通答错、计算错误或无关知识错误写成误区特征");
		expect(text).toContain("不要把“缺少正确认知说明”直接当成“存在误区”的证据");
		expect(text).toContain("没有采用另一种同样正确的解法");
		expect(text).toContain("matching=all");
		expect(text).toContain("supporting 组只用于补充证据");
		expect(text).toContain("正确指标与误区指标不得混淆");
		expect(text).toContain("必须能通过学习者本次作答直接观察");
		expect(text).toContain("不要求与目标认知无关的普通评分项必须正确");
	});
});

// ---------------------------------------------------------------------------
// F05: the plan prompt still carries no answer or gold label
// ---------------------------------------------------------------------------
describe("F05: no learner answer or gold label reaches the plan prompt", () => {
	it("omits the student answer, hint and gold fields", () => {
		const text = prompt();
		for (const forbidden of ["student_answer", "gold_diagnosis", "gold_ordinary_result", "gold_evidence", "gold_explanation", "hint_context"]) {
			expect(text).not.toContain(`"${forbidden}"`);
		}
		expect(text).not.toContain("SENTINEL");
	});

	it("does not name any pilot case or gold label value", () => {
		const text = prompt();
		// `correct_understanding` legitimately appears as the `side` enum in the
		// schema; what must not appear is a gold label *field* or a gold value in
		// a label position, nor any case id.
		for (const token of ["P_PY_01", "P_PR_01", "P_EN_01", "gold_diagnosis", "gold_ordinary_result"]) {
			expect(text).not.toContain(token);
		}
		expect(text).not.toMatch(/诊断标签[：:]/u);
	});
});

// ---------------------------------------------------------------------------
// F06: a plan that follows the new prompt passes the real validator
// ---------------------------------------------------------------------------
describe("F06: a plan built to the new prompt passes validateDiagnosticPlan", () => {
	it("accepts lower-case ids with resolvable references", () => {
		const plan = assemble({
			correct_understanding_indicators: [
				{ indicator_id: "cu_core", side: "correct_understanding", description: "输出包含新增键 b" },
				{ indicator_id: "cu_support", side: "correct_understanding", description: "说明 e 与 d 指向同一字典" },
			],
			misconception_indicators: [
				{ indicator_id: "mis_core", side: "misconception", description: "声称 e = d 复制了字典" },
			],
			evidence_groups: [
				{ group_id: "g_required", purpose: "required_correct_understanding", indicator_ids: ["cu_core"], matching: "all" },
				{ group_id: "g_support", purpose: "supporting_correct_understanding", indicator_ids: ["cu_support"], matching: "any" },
				{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["mis_core"], matching: "any" },
			],
		});
		const validation = validateDiagnosticPlan(plan);
		expect(validation.ok).toBe(true);
	});

	it("accepts a joint-evidence signature group (matching=all)", () => {
		const plan = assemble({
			correct_understanding_indicators: [
				{ indicator_id: "cu_core", side: "correct_understanding", description: "输出正确" },
			],
			misconception_indicators: [
				{ indicator_id: "mis_a", side: "misconception", description: "声称赋值复制" },
				{ indicator_id: "mis_b", side: "misconception", description: "声称两份数据互不影响" },
			],
			evidence_groups: [
				{ group_id: "g_required", purpose: "required_correct_understanding", indicator_ids: ["cu_core"], matching: "all" },
				{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["mis_a", "mis_b"], matching: "all" },
			],
		});
		expect(validateDiagnosticPlan(plan).ok).toBe(true);
	});
});

// ---------------------------------------------------------------------------
// F07: the validator still refuses the illegal shapes
// ---------------------------------------------------------------------------
describe("F07: the validator still refuses illegal plans", () => {
	it("refuses an upper-case indicator id", () => {
		const plan = assemble({
			correct_understanding_indicators: [{ indicator_id: "CU1", side: "correct_understanding", description: "x" }],
			misconception_indicators: [{ indicator_id: "mis_core", side: "misconception", description: "y" }],
			evidence_groups: [
				{ group_id: "g_required", purpose: "required_correct_understanding", indicator_ids: ["CU1"], matching: "all" },
				{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["mis_core"], matching: "any" },
			],
		});
		const validation = validateDiagnosticPlan(plan);
		expect(validation.ok).toBe(false);
		if (!validation.ok) expect(validation.errors.join(" ")).toContain("CU1");
	});

	it("refuses a dangling group reference", () => {
		const plan = assemble({
			correct_understanding_indicators: [{ indicator_id: "cu_core", side: "correct_understanding", description: "x" }],
			misconception_indicators: [{ indicator_id: "mis_core", side: "misconception", description: "y" }],
			evidence_groups: [
				{ group_id: "g_required", purpose: "required_correct_understanding", indicator_ids: ["cu_missing"], matching: "all" },
				{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["mis_core"], matching: "any" },
			],
		});
		expect(validateDiagnosticPlan(plan).ok).toBe(false);
	});

	it("refuses a group that mixes sides", () => {
		const plan = assemble({
			correct_understanding_indicators: [{ indicator_id: "cu_core", side: "correct_understanding", description: "x" }],
			misconception_indicators: [{ indicator_id: "mis_core", side: "misconception", description: "y" }],
			evidence_groups: [
				{ group_id: "g_required", purpose: "required_correct_understanding", indicator_ids: ["cu_core", "mis_core"], matching: "all" },
				{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["mis_core"], matching: "any" },
			],
		});
		expect(validateDiagnosticPlan(plan).ok).toBe(false);
	});

	it("refuses a missing signature group", () => {
		const plan = assemble({
			correct_understanding_indicators: [{ indicator_id: "cu_core", side: "correct_understanding", description: "x" }],
			misconception_indicators: [{ indicator_id: "mis_core", side: "misconception", description: "y" }],
			evidence_groups: [
				{ group_id: "g_required", purpose: "required_correct_understanding", indicator_ids: ["cu_core"], matching: "all" },
			],
		});
		expect(validateDiagnosticPlan(plan).ok).toBe(false);
	});
});

// ---------------------------------------------------------------------------
// B01: replay the real P3 replies
// ---------------------------------------------------------------------------
describe("B01: the archived P3 replies are still refused for the recorded reason", () => {
	it("all three remain invalid_plan with upper-case ids", async () => {
		for (const questionId of PLAN_PROMPT_FILES) {
			const reply = await archivedReply(questionId);
			const validation = validateDiagnosticPlan(assemble(reply));
			expect(validation.ok, questionId).toBe(false);
			if (validation.ok) continue;
			// The recorded reason: the upper-case ids are rejected.
			const errors = validation.errors.join(" ");
			expect(errors, questionId).toMatch(/indicator_id 不合法/u);
		}
	});

	it("lower-casing the ids in memory leaves no other structural error", async () => {
		for (const questionId of PLAN_PROMPT_FILES) {
			const reply = await archivedReply(questionId);
			const normalized = normalizeIds(reply);
			const validation = validateDiagnosticPlan(assemble(normalized));
			// This is a diagnostic copy only; it must not be frozen or used for E2.
			expect(validation.ok, `${questionId}: ${validation.ok ? "" : validation.errors.join("; ")}`).toBe(true);
		}
	});
});

/**
 * A memory-only copy with lower-cased ids and matching group references. Used
 * solely to prove the only structural defect was the id casing. Never written
 * to disk, never frozen, never used for a real E2 call.
 */
function normalizeIds(reply: Record<string, unknown>): Record<string, unknown> {
	const map = new Map<string, string>();
	const lower = (value: unknown): string => {
		const original = String(value);
		if (!map.has(original)) map.set(original, original.toLowerCase());
		return map.get(original)!;
	};
	const indicators = (list: unknown) => (Array.isArray(list) ? list : []).map((item) => {
		const entry = { ...(item as Record<string, unknown>) };
		entry.indicator_id = lower(entry.indicator_id);
		return entry;
	});
	const groups = (list: unknown) => (Array.isArray(list) ? list : []).map((item) => {
		const entry = { ...(item as Record<string, unknown>) };
		entry.group_id = lower(entry.group_id);
		entry.indicator_ids = (Array.isArray(entry.indicator_ids) ? entry.indicator_ids : []).map((ref) => lower(ref));
		return entry;
	});
	return {
		correct_understanding_indicators: indicators(reply.correct_understanding_indicators),
		misconception_indicators: indicators(reply.misconception_indicators),
		evidence_groups: groups(reply.evidence_groups),
	};
}

// ---------------------------------------------------------------------------
// F08: E0/E1 prompts are unchanged
// ---------------------------------------------------------------------------
describe("F08: the scoring prompts were not touched", () => {
	it("the E0 prompt still has no diagnostic plan section", async () => {
		const { buildScoringPrompt } = await import("../arms.js");
		const text = buildScoringPrompt({
			question: {
				question_id: "Q1", question_version: "1", concept_id: "C", prompt: "p", kind: "application",
				rubric_version: "v1", rubric: SOURCE.ordinary_rubric, hints: [], reference_answer: SOURCE.reference_answer,
			},
			answer: "an answer",
		});
		expect(text).toContain("你是一位严谨的评分助手");
		expect(text).not.toContain("DIAGNOSTIC_PLAN");
		expect(text).not.toContain("indicator_id");
	});

	it("the E1 prompt still asks for diagnosis without a plan", async () => {
		const { readFile: read } = await import("node:fs/promises");
		const source = await read(join(ROOT, "scripts", "b2b3", "runner.ts"), "utf-8");
		const start = source.indexOf("function e1Prompt");
		const end = source.indexOf("\n}", start);
		const body = source.slice(start, end);
		expect(body).toContain("评分与诊断助手");
		expect(body).not.toContain("indicator_id");
		expect(body).not.toContain("DIAGNOSTIC_PLAN");
	});
});

// ---------------------------------------------------------------------------
// F09: no production file changed
// ---------------------------------------------------------------------------
describe("F09: the production directory is untouched", () => {
	it("git reports no change under the production source", async () => {
		const { spawn } = await import("node:child_process");
		const out = await new Promise<string>((yes, no) => {
			const child = spawn("git", ["diff", "--name-only", "HEAD", "--", "apps/learning-agent/src", "electron"], { cwd: ROOT });
			let text = "";
			child.stdout.on("data", (chunk) => { text += String(chunk); });
			child.on("close", (code) => code === 0 ? yes(text) : no(new Error("git diff failed")));
		});
		expect(out.trim()).toBe("");
	});
});

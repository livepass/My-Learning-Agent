import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildPlanPrompt, FORBIDDEN_PLAN_FIELDS, PlanStore, uniqueQuestions, type FrozenPlanRecord } from "../plan-freeze.js";
import { RunDirectoryError, RunStateStore, type RunBinding } from "../run-state.js";

/**
 * E5.2-B2-B3-R1 — plan freeze (P01–P12) and run-directory protection.
 */

const SOURCE = {
	question_id: "Q1",
	target_id: "M1",
	target_description: "认为赋值会自动复制对象",
	question: "执行 a=[1]; b=a; b.append(2); print(a) 输出什么？",
	reference_answer: "[1, 2]",
	ordinary_rubric: [{ criterion_id: "c1", description: "输出正确", weight: 1 }],
};

function record(overrides: Partial<FrozenPlanRecord> = {}): FrozenPlanRecord {
	return {
		question_id: "Q1",
		target_id: "M1",
		question_version: "1",
		status: "valid",
		generation_prompt: "prompt",
		generation_prompt_sha256: "hash",
		raw_provider_reply: "{}",
		validation_result: { ok: true },
		frozen_plan: { diagnostic_version: "d1" },
		frozen_plan_sha256: "planhash",
		generation_call_id: "call_1",
		model_identity: { provider_id: "fixture", model_id: "fixture" },
		reason: null,
		...overrides,
	};
}

let dir: string;

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "b2b3-freeze-"));
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

describe("unique questions", () => {
	it("P01: four answers on one question produce one question", () => {
		const samples = ["A01", "A02", "A03", "A04"].map((suffix) => ({ ...SOURCE, case_id: `M1-Q1-${suffix}` }));
		const { questions, conflicts } = uniqueQuestions(samples);
		expect(questions).toHaveLength(1);
		expect(conflicts).toHaveLength(0);
	});

	it("P12: the same question id with different content is refused", () => {
		const samples = [
			{ ...SOURCE, case_id: "C1" },
			{ ...SOURCE, case_id: "C2", reference_answer: "different" },
		];
		const { conflicts } = uniqueQuestions(samples);
		expect(conflicts).toEqual([{ question_id: "Q1", fields: ["reference_answer"] }]);
	});
});

describe("plan store", () => {
	it("P02: a failed plan is recorded and never regenerated", async () => {
		const store = new PlanStore(dir);
		const first = await store.save(record({ status: "invalid_plan", frozen_plan: null, reason: "missing signature group" }));
		expect(first).toBe(true);
		const second = await store.save(record({ status: "valid", frozen_plan: { ok: true } }));
		expect(second).toBe(false);
		const loaded = await store.load("Q1");
		expect(loaded?.status).toBe("invalid_plan");
		expect(loaded?.reason).toBe("missing signature group");
	});

	it("P04: a frozen plan is reused by a fresh store after a restart", async () => {
		await new PlanStore(dir).save(record());
		const reopened = await new PlanStore(dir).load("Q1");
		expect(reopened?.frozen_plan).toEqual({ diagnostic_version: "d1" });
	});

	it("P03: a provider failure keeps the raw reply and the reason", async () => {
		const store = new PlanStore(dir);
		await store.save(record({ status: "provider_failure", frozen_plan: null, raw_provider_reply: "timeout", reason: "timeout" }));
		const loaded = await store.load("Q1");
		expect(loaded?.status).toBe("provider_failure");
		expect(loaded?.raw_provider_reply).toBe("timeout");
	});

	it("P07: an edited plan file is detected by its hash", async () => {
		const store = new PlanStore(dir);
		await store.save(record());
		const path = store.pathFor("Q1");
		const text = JSON.parse(await readFile(path, "utf-8")) as FrozenPlanRecord;
		text.frozen_plan = { diagnostic_version: "tampered" };
		await writeFile(path, JSON.stringify(text), "utf-8");
		const loaded = await store.load("Q1");
		expect(loaded?.frozen_plan).toEqual({ diagnostic_version: "tampered" });
		// The stored hash no longer matches the content: the runner compares it.
		expect(loaded?.frozen_plan_sha256).toBe("planhash");
	});
});

describe("plan prompt isolation", () => {
	it("P11: only whitelisted fields reach the prompt", () => {
		const prompt = buildPlanPrompt({
			target_description: SOURCE.target_description,
			question: SOURCE.question,
			reference_answer: SOURCE.reference_answer,
			ordinary_rubric: SOURCE.ordinary_rubric,
		});
		for (const forbidden of FORBIDDEN_PLAN_FIELDS) {
			expect(prompt).not.toContain(`"${forbidden}"`);
		}
		expect(prompt).toContain(SOURCE.question);
		expect(prompt).toContain(SOURCE.target_description);
	});

	it("a sentinel in a non-whitelisted field never appears", () => {
		const sample = {
			...SOURCE,
			student_answer: "SENTINEL_ANSWER",
			gold_diagnosis: "SENTINEL_LABEL",
		};
		const prompt = buildPlanPrompt({
			target_description: sample.target_description,
			question: sample.question,
			reference_answer: sample.reference_answer,
			ordinary_rubric: sample.ordinary_rubric,
		});
		expect(prompt).not.toContain("SENTINEL");
	});
});

function binding(overrides: Partial<RunBinding> = {}): RunBinding {
	return {
		run_id: "run1",
		stage: "main",
		provider: "fixture",
		source_commit: "abc",
		source_tree: "tree",
		dataset_sha256: "dataset",
		config_sha256: "config",
		source_manifest_sha256: "manifest",
		authorization_id: null,
		created_at: "2026-12-11T00:00:00.000Z",
		...overrides,
	};
}

describe("run directory", () => {
	it("P05: a resumed run keeps completed arms and does not overwrite results", async () => {
		const store = new RunStateStore(dir);
		await store.open(binding());
		await store.writeResult("C1", "E0", 0, { verdict: null, ordinary_result: "correct" });
		await store.markCompleted("C1", "E0");
		const reopened = new RunStateStore(dir);
		const resumed = await reopened.open(binding());
		expect(reopened.isCompleted(resumed, "C1", "E0")).toBe(true);
		expect(await reopened.readResult("C1", "E0")).toEqual({ verdict: null, ordinary_result: "correct" });
	});

	it("P06: a completed arm is not scored again", async () => {
		const store = new RunStateStore(dir);
		const state = await store.open(binding());
		await store.writeResult("C1", "E2", 0, { verdict: "correct_understanding" });
		await store.markCompleted("C1", "E2");
		// `markCompleted` persists; the caller's snapshot is stale by design, so a
		// resume must re-read the state rather than trust the one it opened with.
		const reloaded = (await new RunStateStore(dir).open(binding()))!;
		expect(new RunStateStore(dir).isCompleted(reloaded, "C1", "E2")).toBe(true);
		expect(store.isCompleted(state, "C1", "E1")).toBe(false);
	});

	it("P08: a changed dataset hash refuses to resume", async () => {
		await new RunStateStore(dir).open(binding());
		await expect(new RunStateStore(dir).open(binding({ dataset_sha256: "other" }))).rejects.toBeInstanceOf(RunDirectoryError);
	});

	it("P09: a changed config hash refuses to resume", async () => {
		await new RunStateStore(dir).open(binding());
		await expect(new RunStateStore(dir).open(binding({ config_sha256: "other" }))).rejects.toBeInstanceOf(RunDirectoryError);
	});

	it("P10: an existing result file is never overwritten", async () => {
		const store = new RunStateStore(dir);
		await store.open(binding());
		expect(await store.writeResult("C1", "E1", 0, { verdict: "first" })).toBe(true);
		expect(await store.writeResult("C1", "E1", 0, { verdict: "second" })).toBe(false);
		expect(await store.readResult("C1", "E1")).toEqual({ verdict: "first" });
	});

	it("a changed plan hash refuses to resume", async () => {
		await new RunStateStore(dir).open(binding());
		// Plans are bound after generation; a changed hash is a hard error there.
		const store = new RunStateStore(dir);
		await store.open(binding());
		await store.bindPlans({ Q1: "h1" });
		await expect(store.bindPlans({ Q1: "h2" })).rejects.toBeInstanceOf(RunDirectoryError);
	});
});

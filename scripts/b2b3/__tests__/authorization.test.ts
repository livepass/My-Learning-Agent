import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	checkExecutionGate,
	loadAuthorization,
	type AnnotationRecord,
	type ExecutionAuthorization,
	type GateInput,
	type SampleRecord,
} from "../authorization.js";
import { sha256 } from "../hash.js";

/**
 * E5.2-B2-B3-R1 — the authorization gate (A01–A13).
 *
 * Every case builds a *fully approved* input and breaks exactly one condition.
 * A refusal is asserted on the failing condition, not just on `ok: false`, so a
 * gate that refused everything for the wrong reason would not pass.
 */

const SAMPLES: SampleRecord[] = [
	{ case_id: "C01", target_id: "M1", question_id: "Q1", gold_diagnosis: "correct_understanding", gold_ordinary_result: "correct", annotation_status: "confirmed" },
	{ case_id: "C02", target_id: "M1", question_id: "Q1", gold_diagnosis: "misconception_present", gold_ordinary_result: "incorrect", annotation_status: "confirmed" },
];

const ANNOTATIONS: AnnotationRecord[] = [
	{ case_id: "C01", final_label: "correct_understanding", final_ordinary_result: "correct", status: "confirmed", reviewer_type: "human", reviewer_id: "reviewer-1", label_source: "human_review" },
	{ case_id: "C02", final_label: "misconception_present", final_ordinary_result: "incorrect", status: "confirmed", reviewer_type: "human", reviewer_id: "reviewer-1", label_source: "human_review" },
];

function approved(overrides: Partial<ExecutionAuthorization> = {}): ExecutionAuthorization {
	return {
		authorization_version: "v1",
		authorization_id: "auth-r2-test",
		experiment_id: "E52-B2B3-R1",
		authorization_status: "approved",
		approved_by: "reviewer",
		approved_at: "2026-12-11T00:00:00.000Z",
		approved_stages: ["pilot", "main"],
		run_id: "run-r2",
		canonical_run_directory: "d:/tmp/run-r2",
		canonical_ledger_directory: "d:/tmp/ledger-r2",
		phase_zero_evidence_sha256: sha256("phase-zero"),
		experiment_source_commit: "abc123",
		experiment_source_tree: "tree456",
		experiment_source_manifest_sha256: sha256("manifest"),
		dataset_sha256: sha256("dataset"),
		annotation_records_sha256: sha256("annotations"),
		experiment_config_sha256: sha256("config"),
		provider_id: "provider-x",
		model_id: "model-y",
		approved_max_calls: 12,
		approved_cost_limit: 5,
		cost_limit_enforcement: "per-call token ceiling plus a pre-call estimate",
		cost_verification_sha256: sha256("cost-verification"),
		...overrides,
	};
}


function input(overrides: Partial<GateInput> = {}): GateInput {
	return {
		request: { provider: "live", stage: "pilot" },
		authorization: approved(),
		actual: {
			dataset_sha256: sha256("dataset"),
			annotation_records_sha256: sha256("annotations"),
			experiment_config_sha256: sha256("config"),
			phase_zero_evidence_sha256: sha256("phase-zero"),
			cost_verification_sha256: sha256("cost-verification"),
			cost_verification_max_cost: 5,
			source_commit: "abc123",
			source_tree: "tree456",
			source_manifest_sha256: sha256("manifest"),
			source_dirty_files: [],
			run_id: "run-r2",
			canonical_run_directory: "d:/tmp/run-r2",
			canonical_ledger_directory: "d:/tmp/ledger-r2",
		},
		samples: SAMPLES,
		annotations: ANNOTATIONS,
		expected_sample_count: 2,
		configured: { provider_id: "provider-x", model_id: "model-y", base_url: "https://example.invalid/v1" },
		calls_used: 0,
		credentials_ready: true,
		planned_calls: 2,
		cost_limit_verified: true,
		...overrides,
	};
}

describe("execution gate", () => {
	it("A01: refuses when the authorization is missing", () => {
		const result = checkExecutionGate(input({ authorization: null }));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.failed).toContain("STAGE_AUTHORIZED");
		expect(result.failed).toContain("DATASET_FROZEN");
	});

	it("A02: refuses when some samples are not confirmed", () => {
		const samples = SAMPLES.map((item) => item.case_id === "C02" ? { ...item, annotation_status: "pending" } : item);
		const result = checkExecutionGate(input({ samples }));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.failed).toEqual(["HUMAN_ANNOTATION_CONFIRMED"]);
		expect(result.reasons.join(" ")).toContain("1 samples are not confirmed");
	});

	it("A03: refuses when the dataset hash does not match", () => {
		const result = checkExecutionGate(input({ actual: { ...input().actual, dataset_sha256: sha256("tampered") } }));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.failed).toEqual(["DATASET_FROZEN"]);
	});

	it("A04: refuses when an annotation record disagrees with the dataset label", () => {
		const annotations = ANNOTATIONS.map((item) => item.case_id === "C02" ? { ...item, final_label: "partial_understanding" } : item);
		const result = checkExecutionGate(input({ annotations }));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.failed).toEqual(["HUMAN_ANNOTATION_CONFIRMED"]);
	});

	it("A05: refuses when the experiment config is not frozen", () => {
		const result = checkExecutionGate(input({ actual: { ...input().actual, experiment_config_sha256: sha256("edited") } }));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.failed).toEqual(["EXPERIMENT_CONFIG_FROZEN"]);
	});

	it("A06: refuses when the provider does not match the authorization", () => {
		const result = checkExecutionGate(input({
			configured: { provider_id: "other-provider", model_id: "model-y", base_url: "https://example.invalid/v1" },
		}));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.failed).toEqual(["PROVIDER_CONFIG_READY"]);
	});

	it("A07: refuses when the model does not match the authorization", () => {
		const result = checkExecutionGate(input({
			configured: { provider_id: "provider-x", model_id: "other-model", base_url: "https://example.invalid/v1" },
		}));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.failed).toEqual(["PROVIDER_CONFIG_READY"]);
	});

	it("A08: refuses when the budget is missing or exhausted", () => {
		const missing = checkExecutionGate(input({ authorization: approved({ approved_max_calls: null }) }));
		expect(missing.ok).toBe(false);
		if (!missing.ok) expect(missing.failed).toEqual(["CALL_BUDGET_APPROVED"]);

		const exhausted = checkExecutionGate(input({ calls_used: 11, planned_calls: 2 }));
		expect(exhausted.ok).toBe(false);
		if (!exhausted.ok) expect(exhausted.failed).toEqual(["CALL_BUDGET_APPROVED"]);
	});

	it("A09: refuses an unapproved stage", () => {
		const result = checkExecutionGate(input({ request: { provider: "live", stage: "main" }, authorization: approved({ approved_stages: ["pilot"] }) }));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.failed).toEqual(["STAGE_AUTHORIZED"]);
	});

	it("A10: refuses when no credential is available", () => {
		const result = checkExecutionGate(input({ credentials_ready: false }));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.failed).toEqual(["PROVIDER_CONFIG_READY"]);
	});

	it("A11: refuses an unknown provider or stage", () => {
		const provider = checkExecutionGate(input({ request: { provider: "openai-ish", stage: "pilot" } }));
		expect(provider.ok).toBe(false);
		const stage = checkExecutionGate(input({ request: { provider: "live", stage: "everything" } }));
		expect(stage.ok).toBe(false);
		if (!stage.ok) expect(stage.reasons.join(" ")).toContain("unknown stage");
	});

	it("A12: refuses --limit that would shrink the formal dataset", () => {
		const result = checkExecutionGate(input({ request: { provider: "live", stage: "pilot", limit: 1 } }));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.failed).toEqual(["DATASET_FROZEN"]);
	});

	it("A12b: accepts a limit equal to the full dataset", () => {
		const result = checkExecutionGate(input({ request: { provider: "live", stage: "pilot", limit: 2 } }));
		expect(result.ok).toBe(true);
	});

	it("A13: accepts a fully approved request", () => {
		const result = checkExecutionGate(input());
		expect(result.ok).toBe(true);
	});

	it("refuses when the phase-zero evidence hash does not match (PHASE_ZERO_EVIDENCE_PASS)", () => {
		const result = checkExecutionGate(input({ actual: { ...input().actual, phase_zero_evidence_sha256: sha256("other") } }));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.failed).toEqual(["PHASE_ZERO_EVIDENCE_PASS"]);
	});

	it("refuses when the authorization records no phase-zero evidence at all", () => {
		const result = checkExecutionGate(input({ authorization: approved({ phase_zero_evidence_sha256: null }) }));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.failed).toEqual(["PHASE_ZERO_EVIDENCE_PASS"]);
	});

	it("fixture runs do not require a live credential or provider match", () => {
		const result = checkExecutionGate(input({
			request: { provider: "fixture", stage: "smoke" },
			authorization: approved({ approved_stages: ["smoke"], provider_id: null, model_id: null }),
			configured: { provider_id: null, model_id: null, base_url: null },
			credentials_ready: false,
		}));
		expect(result.ok).toBe(true);
	});

	it("placeholder config can never reach a live call", () => {
		const result = checkExecutionGate(input({
			configured: { provider_id: "REPLACE_WITH_PROVIDER_ID", model_id: "model-y", base_url: "https://REPLACE_WITH_ENDPOINT/v1" },
		}));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.failed).toEqual(["PROVIDER_CONFIG_READY"]);
	});

	it("a revoked authorization is refused even when everything else matches", () => {
		const result = checkExecutionGate(input({ authorization: approved({ authorization_status: "revoked" }) }));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.failed).toEqual(["STAGE_AUTHORIZED"]);
	});

	it("a source commit mismatch is refused", () => {
		const result = checkExecutionGate(input({ actual: { ...input().actual, source_commit: "other" } }));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.failed).toEqual(["EXPERIMENT_SOURCE_FROZEN"]);
	});

	it("duplicate case ids are refused", () => {
		const samples = [...SAMPLES, { ...SAMPLES[0]! }];
		const result = checkExecutionGate(input({ samples, expected_sample_count: 3 }));
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.failed).toContain("DATASET_FROZEN");
	});
});

describe("authorization file", () => {
	let dir: string;

	beforeEach(async () => {
		dir = await mkdtemp(join(tmpdir(), "b2b3-auth-"));
	});

	afterEach(async () => {
		await rm(dir, { recursive: true, force: true });
	});

	it("a missing file is treated as not approved", async () => {
		expect(await loadAuthorization(join(dir, "absent.json"))).toBeNull();
	});

	it("a malformed file is treated as not approved", async () => {
		const path = join(dir, "bad.json");
		await writeFile(path, "{not json", "utf-8");
		expect(await loadAuthorization(path)).toBeNull();
	});

	it("a pending file is loaded but never authorizes a run", async () => {
		const path = join(dir, "pending.json");
		await writeFile(path, JSON.stringify(approved({ authorization_status: "pending", approved_by: null, approved_at: null })), "utf-8");
		const auth = await loadAuthorization(path);
		expect(auth?.authorization_status).toBe("pending");
		const result = checkExecutionGate(input({ authorization: auth }));
		expect(result.ok).toBe(false);
	});
});

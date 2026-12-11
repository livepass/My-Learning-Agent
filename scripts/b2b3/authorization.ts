import { readFile } from "node:fs/promises";

import { canonicalJson, sha256 } from "./hash.js";

/**
 * E5.2-B2-B3-R1 — the execution gate for a real-model run.
 *
 * A live run is refused unless every condition below is satisfied by *recorded
 * facts*: a signed-off authorization file, a human-confirmed dataset whose hash
 * matches the authorization, matching annotation records, a frozen experiment
 * config, the exact source commit, a provider/model that matches the
 * authorization, an approved budget that is not exhausted, and an approved
 * stage. The gate never fabricates an approval and never treats "the code can
 * call the API" as permission to do so.
 *
 * It is deliberately a pure function of files and environment so it can be
 * tested exhaustively with local fixtures and no network.
 */

export const PROVIDERS = ["fixture", "live"] as const;
export type ProviderMode = (typeof PROVIDERS)[number];

export const STAGES = ["smoke", "pilot", "main", "repeatability", "generation", "production-chain"] as const;
export type Stage = (typeof STAGES)[number];

/** Conditions the task book lists by name; every live run must satisfy all of them. */
export const REQUIRED_CONDITIONS = [
	"PHASE_ZERO_EVIDENCE_PASS",
	"HUMAN_ANNOTATION_CONFIRMED",
	"DATASET_FROZEN",
	"EXPERIMENT_CONFIG_FROZEN",
	"EXPERIMENT_SOURCE_FROZEN",
	"PROVIDER_CONFIG_READY",
	"CALL_BUDGET_APPROVED",
	"STAGE_AUTHORIZED",
] as const;
export type Condition = (typeof REQUIRED_CONDITIONS)[number];

export interface ExecutionAuthorization {
	authorization_version: string;
	experiment_id: string;
	authorization_status: "pending" | "approved" | "revoked";
	approved_by: string | null;
	approved_at: string | null;
	approved_stages: string[];
	/** Hash of the phase-zero evidence the approval was given against. */
	phase_zero_evidence_sha256: string | null;
	experiment_source_commit: string | null;
	experiment_source_tree: string | null;
	dataset_sha256: string | null;
	annotation_records_sha256: string | null;
	experiment_config_sha256: string | null;
	provider_id: string | null;
	model_id: string | null;
	approved_max_calls: number | null;
	approved_cost_limit: number | null;
}

export interface SampleRecord {
	case_id: string;
	target_id: string;
	question_id: string;
	gold_diagnosis: string;
	annotation_status: string;
}

export interface AnnotationRecord {
	case_id: string;
	final_label: string | null;
	status: string;
}

export interface GateInput {
	/** What the caller asked for. */
	request: { provider: ProviderMode | string; stage: Stage | string; limit?: number };
	authorization: ExecutionAuthorization | null;
	/** File hashes the caller measured right now. */
	actual: {
		dataset_sha256: string | undefined;
		annotation_records_sha256: string | undefined;
		experiment_config_sha256: string | undefined;
		/** Hash of the phase-zero evidence file(s); the approval is bound to it. */
		phase_zero_evidence_sha256: string | undefined;
		source_commit: string;
		source_tree: string;
	};
	/** The dataset and annotation records themselves, for the per-sample checks. */
	samples: SampleRecord[];
	annotations: AnnotationRecord[];
	/** Expected formal sample count; a `--limit` may never shrink it. */
	expected_sample_count: number;
	/** Provider/model read from the frozen config. */
	configured: { provider_id: string | null; model_id: string | null; base_url: string | null };
	/** Calls already recorded in the ledger for this experiment. */
	calls_used: number;
	/** Whether a credential is available in the environment (never the value). */
	credentials_ready: boolean;
	/** Names the run wants to consume; defaults to the sample count. */
	planned_calls: number;
}

export type GateResult =
	| { ok: true; conditions: Record<Condition, true> }
	| { ok: false; failed: Condition[]; reasons: string[] };

/**
 * Check every condition and return *all* failures, not the first one: an
 * operator fixing the gate should see everything that is missing at once.
 */
export function checkExecutionGate(input: GateInput): GateResult {
	const failed = new Set<Condition>();
	const reasons: string[] = [];
	const fail = (condition: Condition, reason: string) => {
		failed.add(condition);
		reasons.push(`${condition}: ${reason}`);
	};

	// --- request shape -------------------------------------------------------
	if (!(PROVIDERS as readonly string[]).includes(input.request.provider)) {
		reasons.push(`unknown provider "${input.request.provider}"`);
		return { ok: false, failed: [...REQUIRED_CONDITIONS], reasons };
	}
	if (!(STAGES as readonly string[]).includes(input.request.stage)) {
		reasons.push(`unknown stage "${input.request.stage}"`);
		return { ok: false, failed: [...REQUIRED_CONDITIONS], reasons };
	}

	// --- source --------------------------------------------------------------
	if (!input.authorization) {
		for (const condition of REQUIRED_CONDITIONS) fail(condition, "no authorization file");
		return { ok: false, failed: [...failed], reasons };
	}
	const auth = input.authorization;
	if (auth.authorization_status !== "approved") {
		fail("STAGE_AUTHORIZED", `authorization_status is "${auth.authorization_status}"`);
	}
	if (!auth.approved_by || !auth.approved_at) fail("STAGE_AUTHORIZED", "approved_by/approved_at missing");

	// --- phase-zero evidence --------------------------------------------------
	// §3.3 lists PHASE_ZERO_EVIDENCE_PASS as a condition in its own right. It
	// used to be reported as satisfied whenever the other checks passed, which
	// made the name decorative. It now requires the recorded evidence hash.
	if (!auth.phase_zero_evidence_sha256 || auth.phase_zero_evidence_sha256 !== input.actual.phase_zero_evidence_sha256) {
		fail("PHASE_ZERO_EVIDENCE_PASS", "phase-zero evidence hash does not match the authorization");
	}

	// --- dataset + annotations ----------------------------------------------
	if (!auth.dataset_sha256 || auth.dataset_sha256 !== input.actual.dataset_sha256) {
		fail("DATASET_FROZEN", "dataset hash does not match the authorization");
	}
	if (input.samples.length !== input.expected_sample_count) {
		fail("DATASET_FROZEN", `dataset has ${input.samples.length} samples, expected ${input.expected_sample_count}`);
	}
	const caseIds = input.samples.map((item) => item.case_id);
	if (new Set(caseIds).size !== caseIds.length) fail("DATASET_FROZEN", "duplicate case_id in dataset");
	const pending = input.samples.filter((item) => item.annotation_status !== "confirmed");
	if (pending.length > 0) {
		fail("HUMAN_ANNOTATION_CONFIRMED", `${pending.length} samples are not confirmed`);
	}
	if (!auth.annotation_records_sha256 || auth.annotation_records_sha256 !== input.actual.annotation_records_sha256) {
		fail("HUMAN_ANNOTATION_CONFIRMED", "annotation records hash does not match the authorization");
	}
	const byCase = new Map(input.annotations.map((item) => [item.case_id, item]));
	const missing = input.samples.filter((item) => !byCase.has(item.case_id));
	if (missing.length > 0) fail("HUMAN_ANNOTATION_CONFIRMED", `${missing.length} samples have no annotation record`);
	const mismatched = input.samples.filter((item) => {
		const record = byCase.get(item.case_id);
		return !record || record.status !== "confirmed" || record.final_label !== item.gold_diagnosis;
	});
	if (mismatched.length > 0) {
		fail("HUMAN_ANNOTATION_CONFIRMED", `${mismatched.length} annotation records do not match the dataset label`);
	}

	// --- config --------------------------------------------------------------
	if (!auth.experiment_config_sha256 || auth.experiment_config_sha256 !== input.actual.experiment_config_sha256) {
		fail("EXPERIMENT_CONFIG_FROZEN", "experiment config hash does not match the authorization");
	}

	// --- source freeze -------------------------------------------------------
	if (auth.experiment_source_commit !== input.actual.source_commit || auth.experiment_source_tree !== input.actual.source_tree) {
		fail("EXPERIMENT_SOURCE_FROZEN", "source commit/tree does not match the authorization");
	}

	// --- provider ------------------------------------------------------------
	const placeholder = (value: string | null) => !value || value.startsWith("REPLACE_WITH");
	if (input.request.provider === "live") {
		if (!input.credentials_ready) fail("PROVIDER_CONFIG_READY", "no credential in the environment");
		if (placeholder(input.configured.provider_id)) fail("PROVIDER_CONFIG_READY", "provider_id is a placeholder");
		if (placeholder(input.configured.model_id)) fail("PROVIDER_CONFIG_READY", "model_id is a placeholder");
		if (placeholder(input.configured.base_url)) fail("PROVIDER_CONFIG_READY", "base_url is a placeholder");
		if (auth.provider_id !== input.configured.provider_id) fail("PROVIDER_CONFIG_READY", "provider does not match the authorization");
		if (auth.model_id !== input.configured.model_id) fail("PROVIDER_CONFIG_READY", "model does not match the authorization");
	}

	// --- stage + budget ------------------------------------------------------
	if (!auth.approved_stages.includes(input.request.stage)) {
		fail("STAGE_AUTHORIZED", `stage "${input.request.stage}" is not approved`);
	}
	if (input.request.limit !== undefined && input.request.limit !== input.expected_sample_count) {
		fail("DATASET_FROZEN", `--limit ${input.request.limit} would shrink the formal dataset`);
	}
	if (typeof auth.approved_max_calls !== "number" || auth.approved_max_calls <= 0) {
		fail("CALL_BUDGET_APPROVED", "approved_max_calls missing");
	} else if (input.calls_used + input.planned_calls > auth.approved_max_calls) {
		fail("CALL_BUDGET_APPROVED", `budget exhausted: ${input.calls_used} used + ${input.planned_calls} planned > ${auth.approved_max_calls}`);
	}

	if (failed.size === 0) {
		return { ok: true, conditions: Object.fromEntries(REQUIRED_CONDITIONS.map((item) => [item, true])) as Record<Condition, true> };
	}
	return { ok: false, failed: [...failed], reasons };
}

/** Load the authorization file; a missing or malformed file is "not approved". */
export async function loadAuthorization(path: string): Promise<ExecutionAuthorization | null> {
	try {
		return JSON.parse(await readFile(path, "utf-8")) as ExecutionAuthorization;
	} catch {
		return null;
	}
}

/** The canonical hash of an authorization's binding fields (not its status). */
export function authorizationBinding(auth: ExecutionAuthorization): string {
	return sha256(canonicalJson({
		dataset_sha256: auth.dataset_sha256,
		annotation_records_sha256: auth.annotation_records_sha256,
		experiment_config_sha256: auth.experiment_config_sha256,
		experiment_source_commit: auth.experiment_source_commit,
		experiment_source_tree: auth.experiment_source_tree,
		provider_id: auth.provider_id,
		model_id: auth.model_id,
	}));
}

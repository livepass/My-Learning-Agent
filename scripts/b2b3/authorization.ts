import { readFile } from "node:fs/promises";

import { LABELS } from "./metrics.js";
import { ORDINARY_RESULTS } from "./dataset-validation.js";
import { isLoopbackUrl } from "./source-manifest.js";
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

export const STAGES = ["smoke", "test", "pilot", "main", "repeatability", "generation", "production-chain"] as const;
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
	/** Stable identity of this approval; a copied file keeps it, so it cannot buy budget. */
	authorization_id: string | null;
	experiment_id: string;
	authorization_status: "pending" | "approved" | "revoked";
	approved_by: string | null;
	approved_at: string | null;
	approved_stages: string[];
	/** The run this approval is for. A different `--run-id` is refused. */
	run_id: string | null;
	/** Canonical absolute paths; a different `--run-dir`/`--ledger-dir` is refused. */
	canonical_run_directory: string | null;
	canonical_ledger_directory: string | null;
	/** Hash of the phase-zero evidence the approval was given against. */
	phase_zero_evidence_sha256: string | null;
	experiment_source_commit: string | null;
	experiment_source_tree: string | null;
	/** Hash over the exact source files the experiment depends on. */
	experiment_source_manifest_sha256: string | null;
	dataset_sha256: string | null;
	annotation_records_sha256: string | null;
	experiment_config_sha256: string | null;
	provider_id: string | null;
	model_id: string | null;
	approved_max_calls: number | null;
	approved_cost_limit: number | null;
	/** How the cost limit is enforced; `null` with a non-null limit is refused. */
	cost_limit_enforcement: string | null;
	/**
	 * P1 (§14): hash of the cost-verification document the limit was derived
	 * from. A boolean flag cannot prove the limit; the approval is bound to the
	 * pricing evidence, and the gate re-checks that hash against the file.
	 */
	cost_verification_sha256?: string | null;
	/**
	 * P3: the approved free-tier token ceiling. When present, the verified token
	 * reservation must not exceed it; it is checked beside the cost limit so a
	 * paid-usage ceiling cannot stand in for the free-quota ceiling.
	 */
	approved_max_tokens?: number | null;
	/**
	 * Main: the approved quota-settlement strategy. `"actual_usage"` means a
	 * completed call whose usage is verified settles its token reservation at
	 * what it consumed; absent or any other value keeps the stricter
	 * reserve-and-never-release behaviour. It is a binding field, so it cannot be
	 * turned on by editing the authorization after approval.
	 */
	quota_settlement?: string | null;
	/**
	 * Main v2 (approved 2026-12-15): how the token ceiling is enforced.
	 * `"per_request_reservation"` means the ledger checks
	 * `occupiedTokens() + next reservation <= approved_max_tokens` before every
	 * request, while the whole-phase estimate is advisory only. It is a binding
	 * field, so the policy cannot be switched mid-run.
	 */
	budget_policy?: string | null;
}

export interface SampleRecord {
	case_id: string;
	target_id: string;
	question_id: string;
	gold_diagnosis: string;
	gold_ordinary_result?: string;
	annotation_status: string;
}

export interface AnnotationRecord {
	case_id: string;
	final_label: string | null;
	final_ordinary_result?: string | null;
	status: string;
	/** `human` only; AI-assisted review must never be registered as the human confirmation. */
	reviewer_type?: string;
	/** Non-empty for a formal main run; the reviewer is a named person, not a role. */
	reviewer_id?: string | null;
	/**
	 * `PILOT_REFERENCE_LABEL` marks research-side reference labels for the pilot.
	 * The pilot may use them; a formal main run may not.
	 */
	label_source?: string | null;
}

/** The only label source a pilot may use; a formal main run never accepts it. */
export const PILOT_REFERENCE_LABEL = "PILOT_REFERENCE_LABEL";

/** §17.1: 3 plan generations + 3×3 scoring = 12. A pilot never exceeds this. */
export const PILOT_MAX_CALLS = 12;

/** §17.2: 12 plan generations + 3 × 48 scoring = 156, authorised separately. */
export const MAIN_MAX_CALLS = 156;

/** The only quota-settlement strategy the gate accepts (approved 2026-12-14). */
export const QUOTA_SETTLEMENT_ACTUAL_USAGE = "actual_usage";

/** The only token-budget policy the gate accepts (approved 2026-12-15). */
export const BUDGET_POLICY_PER_REQUEST = "per_request_reservation";

/** The cumulative free-quota budget every stage stays under. */
export const LOCAL_QUOTA_BUDGET_TOKENS = 900_000;

/**
 * `approved_at` must be an ISO-8601 instant, and no later than the run it
 * authorizes. Two minutes of clock skew is allowed; anything beyond that means
 * the recorded approval did not exist when the run started.
 */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/u;
export const APPROVAL_CLOCK_SKEW_MS = 2 * 60_000;

export interface GateInput {
	/** What the caller asked for. */
	request: { provider: ProviderMode | string; stage: Stage | string; limit?: number };
	/**
	 * The execution clock, as an ISO instant. Absent means "now". Tests pass a
	 * fixed instant so an approval's timestamp can be checked deterministically.
	 */
	now?: string;
	authorization: ExecutionAuthorization | null;
	/** File hashes the caller measured right now. */
	actual: {
		dataset_sha256: string | undefined;
		annotation_records_sha256: string | undefined;
		experiment_config_sha256: string | undefined;
		/** Hash of the phase-zero evidence file(s); the approval is bound to it. */
		phase_zero_evidence_sha256: string | undefined;
		/** P1 (§14): hash of the cost-verification document, when one is required. */
		cost_verification_sha256?: string | undefined;
		/** P1 (§14): the conservative cost the verification computed. */
		cost_verification_max_cost?: number | undefined;
		/** P3: the conservative token reservation the verification computed. */
		cost_verification_max_tokens?: number | undefined;
		source_commit: string;
		source_tree: string;
		/** Hash over the exact source files the experiment depends on. */
		source_manifest_sha256: string;
		/** Files under the source manifest that differ from HEAD. */
		source_dirty_files: string[];
		/** Where this run is writing, canonicalized; must equal the authorization. */
		run_id: string;
		canonical_run_directory: string;
		canonical_ledger_directory: string;
	};
	/** The dataset and annotation records themselves, for the per-sample checks. */
	samples: SampleRecord[];
	annotations: AnnotationRecord[];
	/** Expected formal sample count; a `--limit` may never shrink it. */
	expected_sample_count: number;
	/** Provider/model read from the frozen config. */
	configured: { provider_id: string | null; model_id: string | null; base_url: string | null };
	/** Calls already recorded in the ledger for this experiment (including unknown outcomes). */
	calls_used: number;
	/** Whether a credential is available in the environment (never the value). */
	credentials_ready: boolean;
	/**
	 * Tasks that are still eligible and not yet executed — *not* the size of the
	 * whole experiment. A resumed run only asks for what is left, so 50 calls
	 * spent out of 156 with 106 tasks left is allowed, while re-planning the
	 * whole 156 is not.
	 *
	 * Pilot only: tasks whose reply is already saved are recovered offline and
	 * are not part of this number.
	 */
	planned_calls: number;
	/** Integration-test mode: allows a dirty tree, only with a loopback base URL. */
	test_source_identity?: boolean;
	/**
	 * Pilot runs may use research-side reference labels (`PILOT_REFERENCE_LABEL`).
	 * A main run must never set this: its labels must be human-confirmed.
	 */
	pilot_reference_labels?: boolean;
	/** Whether the cost limit is backed by an enforcement that can be checked. */
	cost_limit_verified?: boolean;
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
	// The approval must be a real, already-past timestamp. The P3-R1 approval was
	// written with `approved_at` 15 minutes after the run it authorized had
	// started, which no reader could tell from the file alone. A future-dated
	// approval is refused here rather than being trusted as evidence.
	if (auth.approved_at) {
		const approvedMs = Date.parse(auth.approved_at);
		if (!Number.isFinite(approvedMs) || !ISO_INSTANT.test(auth.approved_at)) {
			fail("STAGE_AUTHORIZED", `approved_at is not an ISO-8601 instant: ${auth.approved_at}`);
		} else if (approvedMs > (input.now ? Date.parse(input.now) : Date.now()) + APPROVAL_CLOCK_SKEW_MS) {
			fail("STAGE_AUTHORIZED", `approved_at ${auth.approved_at} is later than the execution time (clock skew allowance ${APPROVAL_CLOCK_SKEW_MS / 60_000} min)`);
		}
	}

	// --- authorization identity ----------------------------------------------
	// A copied authorization file must not buy a fresh budget: the run id and
	// both directories are part of the approval, and are compared canonicalized.
	if (!auth.authorization_id) fail("STAGE_AUTHORIZED", "authorization_id missing");
	if (!auth.run_id || auth.run_id !== input.actual.run_id) {
		fail("STAGE_AUTHORIZED", `run_id "${input.actual.run_id}" does not match the authorization (${auth.run_id ?? "none"})`);
	}
	if (!auth.canonical_run_directory || auth.canonical_run_directory !== input.actual.canonical_run_directory) {
		fail("STAGE_AUTHORIZED", "run directory does not match the authorization");
	}
	if (!auth.canonical_ledger_directory || auth.canonical_ledger_directory !== input.actual.canonical_ledger_directory) {
		fail("STAGE_AUTHORIZED", "ledger directory does not match the authorization");
	}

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
	// §5.3: not just `annotation_status = confirmed`. Records must be unique, must
	// name only formal cases, must be human-sourced, and both labels must be in
	// their legal enums. An empty record file fails here even if the dataset says
	// confirmed — a dataset cannot confirm itself.
	const annotationIds = input.annotations.map((item) => item.case_id);
	if (new Set(annotationIds).size !== annotationIds.length) {
		fail("HUMAN_ANNOTATION_CONFIRMED", "duplicate annotation record for one case");
	}
	const byCase = new Map(input.annotations.map((item) => [item.case_id, item]));
	const formal = new Set(input.samples.map((item) => item.case_id));
	const unknown = annotationIds.filter((id) => !formal.has(id));
	if (unknown.length > 0) fail("HUMAN_ANNOTATION_CONFIRMED", `${unknown.length} annotation records name unknown case ids`);
	const missing = input.samples.filter((item) => !byCase.has(item.case_id));
	if (missing.length > 0) fail("HUMAN_ANNOTATION_CONFIRMED", `${missing.length} samples have no annotation record`);
	const mismatched = input.samples.filter((item) => {
		const record = byCase.get(item.case_id);
		return !record || record.status !== "confirmed" || record.final_label !== item.gold_diagnosis;
	});
	if (mismatched.length > 0) {
		fail("HUMAN_ANNOTATION_CONFIRMED", `${mismatched.length} annotation records do not match the dataset label`);
	}
	const illegal = input.annotations.filter((item) => (
		item.final_label !== null && !(LABELS as readonly string[]).includes(item.final_label)
	) || (
		item.final_ordinary_result !== undefined
		&& item.final_ordinary_result !== null
		&& !(ORDINARY_RESULTS as readonly string[]).includes(item.final_ordinary_result)
	));
	if (illegal.length > 0) fail("HUMAN_ANNOTATION_CONFIRMED", `${illegal.length} annotation records use an illegal label`);
	// A formal main run requires a named human reviewer on every record. A pilot
	// may instead use research-side reference labels, registered as such; the two
	// qualifications are independent and never interchangeable.
	// §12: only the pilot may use research-side reference labels. A main run that
	// sets the flag — via the CLI or a copied option — is refused outright rather
	// than being allowed to skip the human-annotation gate.
	const pilotLabels = input.pilot_reference_labels === true;
	if (pilotLabels && input.request.stage !== "pilot") {
		fail("HUMAN_ANNOTATION_CONFIRMED", `${PILOT_REFERENCE_LABEL} is only valid for the pilot stage, not "${input.request.stage}"`);
	} else if (pilotLabels) {
		const reference = input.annotations.filter((item) => item.label_source === PILOT_REFERENCE_LABEL);
		if (reference.length !== input.annotations.length) {
			fail("HUMAN_ANNOTATION_CONFIRMED", `${input.annotations.length - reference.length} pilot records are not registered as ${PILOT_REFERENCE_LABEL}`);
		}
	} else {
		const notHuman = input.annotations.filter((item) => item.reviewer_type !== "human");
		if (notHuman.length > 0) {
			fail("HUMAN_ANNOTATION_CONFIRMED", `${notHuman.length} annotation records are not human-sourced`);
		}
		const noReviewer = input.annotations.filter((item) => typeof item.reviewer_id !== "string" || item.reviewer_id.trim().length === 0);
		if (noReviewer.length > 0) {
			fail("HUMAN_ANNOTATION_CONFIRMED", `${noReviewer.length} annotation records have no reviewer_id`);
		}
		const referenceLabels = input.annotations.filter((item) => item.label_source === PILOT_REFERENCE_LABEL);
		if (referenceLabels.length > 0) {
			fail("HUMAN_ANNOTATION_CONFIRMED", `${referenceLabels.length} main-run records use ${PILOT_REFERENCE_LABEL}`);
		}
		const missingOrdinary = input.annotations.filter((item) => typeof item.final_ordinary_result !== "string" || item.final_ordinary_result.length === 0);
		if (missingOrdinary.length > 0) {
			fail("HUMAN_ANNOTATION_CONFIRMED", `${missingOrdinary.length} annotation records have no final_ordinary_result`);
		}
	}
	const ordinaryMismatch = input.samples.filter((item) => {
		const record = byCase.get(item.case_id);
		return record?.final_ordinary_result !== undefined
			&& record.final_ordinary_result !== null
			&& record.final_ordinary_result !== item.gold_ordinary_result;
	});
	if (ordinaryMismatch.length > 0) {
		fail("HUMAN_ANNOTATION_CONFIRMED", `${ordinaryMismatch.length} annotation records disagree on the ordinary result`);
	}

	// --- config --------------------------------------------------------------
	if (!auth.experiment_config_sha256 || auth.experiment_config_sha256 !== input.actual.experiment_config_sha256) {
		fail("EXPERIMENT_CONFIG_FROZEN", "experiment config hash does not match the authorization");
	}

	// --- source freeze -------------------------------------------------------
	// The commit alone is not enough: the manifest hash covers the production
	// modules the experiment calls and the experiment scripts themselves.
	if (auth.experiment_source_commit !== input.actual.source_commit || auth.experiment_source_tree !== input.actual.source_tree) {
		fail("EXPERIMENT_SOURCE_FROZEN", "source commit/tree does not match the authorization");
	}
	if (!auth.experiment_source_manifest_sha256 || auth.experiment_source_manifest_sha256 !== input.actual.source_manifest_sha256) {
		fail("EXPERIMENT_SOURCE_FROZEN", "source manifest hash does not match the authorization");
	}
	// The test-only relaxation is honoured for a loopback endpoint only, so a
	// production endpoint can never run from an uncommitted tree.
	const loopback = input.configured.base_url !== null && isLoopbackUrl(input.configured.base_url);
	if (input.actual.source_dirty_files.length > 0 && !(input.test_source_identity && loopback)) {
		fail("EXPERIMENT_SOURCE_FROZEN", `working tree has uncommitted changes: ${input.actual.source_dirty_files.join(", ")}`);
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
		// `planned_calls` is what is *left* to execute, not the whole experiment:
		// a resumed run with 50 spent and 106 left fits a 156 approval.
		fail("CALL_BUDGET_APPROVED", `budget exhausted: ${input.calls_used} used + ${input.planned_calls} remaining > ${auth.approved_max_calls}`);
	}
	// §12/§17: each stage has its own ceiling. The pilot is 12; the formal main
	// run is 156. An approval that exceeds its stage's ceiling is refused, so a
	// copied or widened approval cannot turn one stage into a larger run.
	if (input.request.stage === "pilot" && typeof auth.approved_max_calls === "number" && auth.approved_max_calls > PILOT_MAX_CALLS) {
		fail("CALL_BUDGET_APPROVED", `pilot approval exceeds ${PILOT_MAX_CALLS} calls: ${auth.approved_max_calls}`);
	}
	if (input.request.stage === "main" && typeof auth.approved_max_calls === "number" && auth.approved_max_calls > MAIN_MAX_CALLS) {
		fail("CALL_BUDGET_APPROVED", `main approval exceeds ${MAIN_MAX_CALLS} calls: ${auth.approved_max_calls}`);
	}
	// A cost limit that exists but cannot be enforced is worse than none: the
	// field would look like a protection nobody applies. §5.6 goes further: a
	// real pilot must state an enforcement that can be checked, otherwise the
	// cost limit is COST_LIMIT_NOT_VERIFIED and the run is blocked.
	if (auth.approved_cost_limit !== null && auth.approved_cost_limit !== undefined && !auth.cost_limit_enforcement) {
		fail("CALL_BUDGET_APPROVED", "approved_cost_limit has no stated enforcement");
	}
	if (input.request.stage === "test" && input.request.provider === "live" && !loopback) {
		fail("STAGE_AUTHORIZED", "stage \"test\" is loopback-only");
	}
	// The cost check does not depend on the tree state: it is about the approval
	// itself, so the test-only dirty-tree relaxation cannot bypass it.
	if (input.request.provider === "live" && input.request.stage === "pilot") {
		if (auth.approved_cost_limit === null || auth.approved_cost_limit === undefined) {
			fail("CALL_BUDGET_APPROVED", "COST_LIMIT_NOT_VERIFIED: a real pilot needs an approved cost limit");
		} else if (input.cost_limit_verified !== true) {
			fail("CALL_BUDGET_APPROVED", "COST_LIMIT_NOT_VERIFIED: the stated cost enforcement cannot be checked");
		}
	}
	// P1 (§14): the boolean flag is an operator statement; the *evidence* is the
	// cost-verification document. A live run must bind the approval to that
	// document's hash and show the verified ceiling does not exceed the approved
	// limit. Editing either file after approval breaks the binding.
	if (input.request.provider === "live") {
		const required = auth.approved_cost_limit !== null && auth.approved_cost_limit !== undefined;
		if (required) {
			if (!auth.cost_verification_sha256) {
				fail("CALL_BUDGET_APPROVED", "COST_LIMIT_NOT_VERIFIED: approval is not bound to a cost-verification document");
			} else if (input.actual.cost_verification_sha256 !== auth.cost_verification_sha256) {
				fail("CALL_BUDGET_APPROVED", "COST_LIMIT_NOT_VERIFIED: cost-verification hash does not match the approval");
			}
			if (input.actual.cost_verification_max_cost === undefined) {
				fail("CALL_BUDGET_APPROVED", "COST_LIMIT_NOT_VERIFIED: cost verification reports no conservative ceiling");
			} else if (input.actual.cost_verification_max_cost > auth.approved_cost_limit!) {
				fail("CALL_BUDGET_APPROVED", `COST_LIMIT_NOT_VERIFIED: verified ceiling ${input.actual.cost_verification_max_cost} exceeds approved limit ${auth.approved_cost_limit}`);
			}
		}
		// P3: the free-quota ceiling, when the approval carries one. The same
		// document supplies both numbers; only the token one protects the quota.
		//
		// Main (approved settlement): a 156-call run's full reservation is larger
		// than the cumulative local budget by construction, so the "verified
		// reservation must fit the approval" rule cannot hold. What replaces it:
		// the approval must name the settlement strategy, and its token ceiling
		// must be the cumulative local budget the ledger enforces per request.
		// Without a named strategy the old rule stands unchanged.
		const settlement = auth.quota_settlement === QUOTA_SETTLEMENT_ACTUAL_USAGE;
		if (typeof auth.approved_max_tokens === "number") {
			if (input.actual.cost_verification_max_tokens === undefined) {
				fail("CALL_BUDGET_APPROVED", "FREE_QUOTA_NOT_VERIFIED: cost verification reports no token reservation");
			} else if (settlement) {
				if (auth.approved_max_tokens > LOCAL_QUOTA_BUDGET_TOKENS) {
					fail("CALL_BUDGET_APPROVED", `FREE_QUOTA_NOT_VERIFIED: settled token ceiling ${auth.approved_max_tokens} exceeds the local budget ${LOCAL_QUOTA_BUDGET_TOKENS}`);
				}
			} else if (input.actual.cost_verification_max_tokens > auth.approved_max_tokens) {
				fail("CALL_BUDGET_APPROVED", `FREE_QUOTA_NOT_VERIFIED: verified token reservation ${input.actual.cost_verification_max_tokens} exceeds approved ${auth.approved_max_tokens}`);
			}
		}
		// A settlement strategy the gate does not recognise is refused rather than
		// silently ignored: an approval that says "settle" must mean this one.
		if (auth.quota_settlement !== null && auth.quota_settlement !== undefined && !settlement) {
			fail("CALL_BUDGET_APPROVED", `unknown quota_settlement "${auth.quota_settlement}"`);
		}
		// Main v2: the per-request policy is what makes a 156-call run possible
		// under the local budget. An approval that names another policy (or none
		// while settling) is refused rather than run under an unclear rule.
		if (auth.budget_policy !== null && auth.budget_policy !== undefined
			&& auth.budget_policy !== BUDGET_POLICY_PER_REQUEST) {
			fail("CALL_BUDGET_APPROVED", `unknown budget_policy "${auth.budget_policy}"`);
		}
		if (settlement && auth.budget_policy !== BUDGET_POLICY_PER_REQUEST) {
			fail("CALL_BUDGET_APPROVED", "QUOTA_SETTLEMENT_WITHOUT_POLICY: actual_usage needs budget_policy \"per_request_reservation\"");
		}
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

/**
 * Every field a live request depends on. P2 (§B02) requires the per-request
 * guard to re-confirm all of them, not just status/id/stage/budget, so a change
 * to a cost limit, a data hash, a model or a run directory stops the next
 * request instead of being noticed only at the next process start.
 */
export const AUTHORIZATION_BINDING_FIELDS = [
	"authorization_id",
	"authorization_status",
	"approved_by",
	"approved_at",
	"approved_stages",
	"approved_max_calls",
	"approved_cost_limit",
	"cost_limit_enforcement",
	"cost_verification_sha256",
	"approved_max_tokens",
	"quota_settlement",
	"budget_policy",
	"run_id",
	"canonical_run_directory",
	"canonical_ledger_directory",
	"phase_zero_evidence_sha256",
	"experiment_source_commit",
	"experiment_source_tree",
	"experiment_source_manifest_sha256",
	"dataset_sha256",
	"annotation_records_sha256",
	"experiment_config_sha256",
	"provider_id",
	"model_id",
] as const;

export type AuthorizationBindingField = (typeof AUTHORIZATION_BINDING_FIELDS)[number];

/**
 * The canonical hash of an authorization's binding fields (not its status).
 *
 * This is a *fingerprint*, not a completeness proof: P2 compares the fields
 * themselves so a field added later cannot be silently omitted here.
 */
export function authorizationBinding(auth: ExecutionAuthorization): string {
	const projection: Record<string, unknown> = {};
	for (const field of AUTHORIZATION_BINDING_FIELDS) projection[field] = (auth as unknown as Record<string, unknown>)[field] ?? null;
	return sha256(canonicalJson(projection));
}

/**
 * Compare every binding field between the approval the run started under and
 * the file as it is right now. Returns one reason per changed field.
 *
 * `approved_at`/`approved_by` are compared as well: re-signing an approval is a
 * new approval, not a continuation of the old one.
 */
export function changedBindingFields(
	expected: ExecutionAuthorization,
	current: ExecutionAuthorization,
): Array<{ field: AuthorizationBindingField; before: unknown; after: unknown }> {
	const changes: Array<{ field: AuthorizationBindingField; before: unknown; after: unknown }> = [];
	for (const field of AUTHORIZATION_BINDING_FIELDS) {
		const before = (expected as unknown as Record<string, unknown>)[field] ?? null;
		const after = (current as unknown as Record<string, unknown>)[field] ?? null;
		if (canonicalJson(before) !== canonicalJson(after)) changes.push({ field, before, after });
	}
	return changes;
}

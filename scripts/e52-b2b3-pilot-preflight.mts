/**
 * E5.2-B2-B3-Pilot — §11.1 preflight.
 *
 * Reads the facts a real pilot would run on and writes a report of which
 * conditions hold *right now*. It sends no request and writes nothing outside
 * its output path, so it is safe to run before any approval exists.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-pilot-preflight.mts
 */

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { loadAuthorization, checkExecutionGate, type GateInput } from "./b2b3/authorization.js";
import { sha256, sha256File } from "./b2b3/hash.js";
import { CallLedger } from "./b2b3/ledger.js";
import { canonicalDir } from "./b2b3/runner.js";
import { computeSourceManifest, resolveSourceIdentity } from "./b2b3/source-manifest.js";
import { validateDataset, type DatasetSample } from "./b2b3/dataset-validation.js";

const ROOT = resolve(process.cwd());
const PILOT = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot", "assets");
const R1 = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets");
const OUT = join(PILOT, "preflight", "preflight-report.json");

const DATASET = join(R1, "pilot-dataset", "pilot.jsonl");
const ANNOTATIONS = join(PILOT, "annotations", "pilot-annotations.jsonl");
const CONFIG = join(PILOT, "configurations", "provider-configuration-proposal.json");
const AUTHORIZATION = join(PILOT, "authorization", "pilot-authorization.pending.json");
const PHASE_ZERO = join(R1, "semantic-isolation", "isolation.json");
const RUN_DIR = join(PILOT, "runs", "pilot-real");
const LEDGER_DIR = join(PILOT, "call-ledger", "pilot-real");

interface Check {
	condition: string;
	ok: boolean;
	detail: string;
}

async function main(): Promise<void> {
	const checks: Check[] = [];
	const add = (condition: string, ok: boolean, detail: string) => checks.push({ condition, ok, detail });

	// --- source ---------------------------------------------------------------
	const identity = await resolveSourceIdentity(ROOT);
	const manifest = await computeSourceManifest(ROOT);
	add("EXPERIMENT_SOURCE_CLEAN", identity.dirty_files.length === 0,
		identity.dirty_files.length === 0 ? "working tree clean for all manifest files" : `dirty: ${identity.dirty_files.join(", ")}`);
	add("EXPERIMENT_SOURCE_MANIFEST", manifest.missing_files.length === 0,
		`${manifest.manifest_sha256} over ${manifest.missing_files.length === 0 ? "all" : "missing"} files`);
	add("EXPERIMENT_SOURCE_COMMIT", identity.commit !== "unknown", `${identity.commit} / ${identity.tree}`);

	// --- pilot dataset ---------------------------------------------------------
	let datasetRaw = "";
	try {
		datasetRaw = await readFile(DATASET, "utf-8");
		const samples = datasetRaw.trim().split("\n").map((line) => JSON.parse(line) as DatasetSample);
		const report = validateDataset(samples);
		add("PILOT_DATASET_PRESENT", true, `${samples.length} samples / ${report.question_count} questions / sha256 ${sha256(datasetRaw)}`);
		add("PILOT_DATASET_VALID", report.ok, report.ok ? "no errors" : report.errors.join("; "));
	} catch {
		add("PILOT_DATASET_PRESENT", false, "pilot dataset missing");
	}

	// --- pilot annotations -----------------------------------------------------
	let annotationsRaw = "";
	try {
		annotationsRaw = await readFile(ANNOTATIONS, "utf-8");
		const rows = annotationsRaw.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as { label_source?: string });
		const reference = rows.filter((row) => row.label_source === "PILOT_REFERENCE_LABEL").length;
		add("PILOT_REFERENCE_LABELS_REVIEWED", reference === rows.length,
			`${reference}/${rows.length} records registered as PILOT_REFERENCE_LABEL`);
	} catch {
		add("PILOT_REFERENCE_LABELS_REVIEWED", false, "pilot annotation file missing");
	}

	// --- config ---------------------------------------------------------------
	let config: Record<string, unknown> | null = null;
	let configRaw = "";
	try {
		configRaw = await readFile(CONFIG, "utf-8");
		const proposal = JSON.parse(configRaw) as { status?: string; proposed?: Record<string, unknown> };
		// The proposal is read from its `proposed` block, and it only counts as
		// ready once the user has confirmed it — a filled-in suggestion is not an
		// approval.
		config = proposal.proposed ?? null;
		const placeholder = (value: unknown) => typeof value !== "string" || value.length === 0 || value.startsWith("REPLACE_WITH");
		const confirmed = proposal.status === "CONFIRMED";
		const filled = Boolean(config) && !placeholder(config!.provider_id) && !placeholder(config!.model_id) && !placeholder(config!.base_url);
		add("PROVIDER_CONFIGURATION_READY", confirmed && filled,
			!config ? "proposal has no `proposed` block" : confirmed ? `${String(config.provider_id)} / ${String(config.model_id)}` : `status=${proposal.status ?? "unknown"}; fields filled=${String(filled)}`);
		add("PROVIDER_CREDENTIAL_PRESENT", Boolean(config && typeof config.api_key_env === "string" && process.env[String(config.api_key_env)]),
			config && typeof config.api_key_env === "string" ? `env ${String(config.api_key_env)} ${process.env[String(config.api_key_env)] ? "present" : "absent"}` : "api_key_env missing");
	} catch {
		add("PROVIDER_CONFIGURATION_READY", false, "configuration proposal missing");
	}

	// --- authorization ---------------------------------------------------------
	const authorization = await loadAuthorization(AUTHORIZATION);
	const authorizationSha = await sha256File(AUTHORIZATION);
	add("PILOT_EXECUTION_AUTHORIZED", authorization?.authorization_status === "approved",
		authorization ? `authorization_status=${authorization.authorization_status}` : "authorization file missing");
	add("PILOT_COST_LIMIT_VERIFIED", Boolean(authorization?.approved_cost_limit && authorization?.cost_limit_enforcement),
		authorization ? `approved_cost_limit=${String(authorization.approved_cost_limit)} enforcement=${authorization.cost_limit_enforcement ? "stated" : "none"}` : "no authorization");

	// --- gate, evaluated with the facts above ---------------------------------
	let gateReasons: string[] = [];
	if (datasetRaw && annotationsRaw && config) {
		const ledger = await CallLedger.open({ dir: LEDGER_DIR, runId: "pilot-real", maxCalls: 0 });
		const input: GateInput = {
			request: { provider: "live", stage: "pilot" },
			authorization,
			actual: {
				dataset_sha256: sha256(datasetRaw),
				annotation_records_sha256: sha256(annotationsRaw),
				experiment_config_sha256: sha256(configRaw),
				phase_zero_evidence_sha256: await sha256File(PHASE_ZERO),
				source_commit: identity.commit,
				source_tree: identity.tree,
				source_manifest_sha256: identity.manifest_sha256,
				source_dirty_files: identity.dirty_files,
				run_id: "pilot-real",
				canonical_run_directory: await canonicalDir(RUN_DIR),
				canonical_ledger_directory: await canonicalDir(LEDGER_DIR),
			},
			samples: datasetRaw.trim().split("\n").map((line) => {
				const row = JSON.parse(line) as DatasetSample;
				return {
					case_id: row.case_id, target_id: row.target_id, question_id: row.question_id,
					gold_diagnosis: row.gold_diagnosis, gold_ordinary_result: row.gold_ordinary_result,
					annotation_status: row.annotation_status,
				};
			}),
			annotations: annotationsRaw.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as never),
			expected_sample_count: datasetRaw.trim().split("\n").length,
			configured: {
				provider_id: (config.provider_id as string) ?? null,
				model_id: (config.model_id as string) ?? null,
				base_url: (config.base_url as string) ?? null,
			},
			calls_used: await ledger.used(),
			credentials_ready: Boolean(config.api_key_env && process.env[String(config.api_key_env)]),
			planned_calls: 12,
			pilot_reference_labels: true,
			cost_limit_verified: Boolean(authorization?.approved_cost_limit && authorization?.cost_limit_enforcement),
		};
		const result = checkExecutionGate(input);
		gateReasons = result.ok ? [] : result.reasons;
		add("PILOT_GATE", result.ok, result.ok ? "all conditions hold" : result.reasons.join(" | "));
	}

	const report = {
		generated_at: new Date().toISOString(),
		sends_requests: false,
		source: {
			commit: identity.commit,
			tree: identity.tree,
			manifest_sha256: identity.manifest_sha256,
			dirty_files: identity.dirty_files,
		},
		dataset_sha256: datasetRaw ? sha256(datasetRaw) : null,
		annotations_sha256: annotationsRaw ? sha256(annotationsRaw) : null,
		config_sha256: configRaw ? sha256(configRaw) : null,
		authorization_sha256: authorizationSha ?? null,
		checks,
		gate_reasons: gateReasons,
		ready_for_real_calls: gateReasons.length === 0 && checks.every((check) => check.ok),
	};
	await mkdir(dirname(OUT), { recursive: true });
	await writeFile(OUT, JSON.stringify(report, null, 2) + "\n", "utf-8");
	console.log(JSON.stringify({ ready_for_real_calls: report.ready_for_real_calls, failed: checks.filter((c) => !c.ok).map((c) => c.condition) }, null, 2));
}

await main();

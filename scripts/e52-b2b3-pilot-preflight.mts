/**
 * E5.2-B2-B3 preflight — the pilot (P2 §P2-E) and the formal Main stage.
 *
 * Reads the facts a real pilot would run on and writes a report of which
 * conditions hold *right now*. It sends no request and writes nothing outside
 * its output path, so it is safe to run before any approval exists.
 *
 * P1 read fixed paths inside the P1 directory. P2 must run against its own
 * assets, so every path is a flag with a P2 default; the runner is driven with
 * the same paths, and the config/authorization/cost hashes are what bind them.
 *
 * Run:
 *   node_modules/.bin/tsx scripts/e52-b2b3-pilot-preflight.mts \
 *     --config docs/e5/E5.2-B2-B3-Pilot-P2/assets/configurations/pilot-execution-config.json \
 *     --authorization docs/e5/E5.2-B2-B3-Pilot-P2/assets/authorization/pilot-authorization.pending.json \
 *     --cost-verification docs/e5/E5.2-B2-B3-Pilot-P2/assets/authorization/pilot-cost-verification.json \
 *     --out docs/e5/E5.2-B2-B3-Pilot-P2/assets/preflight/preflight-report.json
 */

import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

import { checkExecutionGate, loadAuthorization, type GateInput } from "./b2b3/authorization.js";
import { loadExecutionConfig, type ExecutionConfig } from "./b2b3/config.js";
import { loadCostVerification } from "./b2b3/cost-verification.js";
import { sha256, sha256File } from "./b2b3/hash.js";
import { CallLedger } from "./b2b3/ledger.js";
import { canonicalDir } from "./b2b3/runner.js";
import { computeSourceManifest, resolveSourceIdentity } from "./b2b3/source-manifest.js";
import { validateDataset, type DatasetSample } from "./b2b3/dataset-validation.js";

const ROOT = resolve(process.cwd());
const P2 = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P2", "assets");
const R1 = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets");

const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
};

const DATASET = resolve(argValue("--dataset") ?? join(R1, "pilot-dataset", "pilot.jsonl"));
const ANNOTATIONS = resolve(argValue("--annotations") ?? join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot", "assets", "annotations", "pilot-annotations.jsonl"));
const CONFIG = resolve(argValue("--config") ?? join(P2, "configurations", "pilot-execution-config.json"));
const AUTHORIZATION = resolve(argValue("--authorization") ?? join(P2, "authorization", "pilot-authorization.pending.json"));
const COST_VERIFICATION = resolve(argValue("--cost-verification") ?? join(P2, "authorization", "pilot-cost-verification.json"));
const PHASE_ZERO = resolve(argValue("--phase-zero") ?? join(R1, "semantic-isolation", "isolation.json"));
const RUN_DIR = resolve(argValue("--run-dir") ?? join(P2, "runs", "pilot-real"));
const LEDGER_DIR = resolve(argValue("--ledger-dir") ?? join(P2, "call-ledger", "pilot-real"));
const RUN_ID = argValue("--run-id") ?? "pilot-real";
const OUT = resolve(argValue("--out") ?? join(P2, "preflight", "preflight-report.json"));
/**
 * M03: the same preflight serves the formal Main stage. Only the facts differ
 * — stage name, expected sample count, planned calls, and whether the
 * annotation records are human-confirmed — so it is one script and one gate,
 * not a second authorization framework.
 */
const STAGE = (argValue("--stage") ?? "pilot") as "pilot" | "main";
const EXPECTED_SAMPLES = Number(argValue("--expected-samples") ?? (STAGE === "main" ? 48 : 3));
const PLANNED_CALLS = Number(argValue("--planned-calls") ?? (STAGE === "main" ? 156 : 12));
const PILOT_LABELS = STAGE === "pilot";

interface Check {
	condition: string;
	ok: boolean;
	detail: string;
}

/**
 * M01/M03: the preflight reads the cost document through the same loader the
 * runner and the gate use, so it cannot report "ready" against a document the
 * live run would then refuse.
 */
const readCostVerification = () => loadCostVerification(COST_VERIFICATION);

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
		add("DATASET_PRESENT", true, `${samples.length} samples / ${report.question_count} questions / sha256 ${sha256(datasetRaw)}`);
		add("DATASET_VALID", report.ok, report.ok ? "no errors" : report.errors.join("; "));
		add("DATASET_COVERAGE", samples.length === EXPECTED_SAMPLES,
			`${samples.length} samples, ${STAGE} expects ${EXPECTED_SAMPLES}`);
	} catch {
		add("DATASET_PRESENT", false, "dataset missing");
	}

	// --- pilot annotations -----------------------------------------------------
	let annotationsRaw = "";
	try {
		annotationsRaw = await readFile(ANNOTATIONS, "utf-8");
		const rows = annotationsRaw.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as {
			label_source?: string | null; reviewer_type?: string; reviewer_id?: string | null; status?: string;
		});
		if (PILOT_LABELS) {
			const reference = rows.filter((row) => row.label_source === "PILOT_REFERENCE_LABEL").length;
			add("PILOT_REFERENCE_LABELS_REVIEWED", reference === rows.length,
				`${reference}/${rows.length} records registered as PILOT_REFERENCE_LABEL`);
		} else {
			// M03: the formal Main run never uses pilot reference labels. Every
			// record must be human-confirmed with a named reviewer, and the count
			// must cover the whole dataset — a short file would leave samples
			// unannotated and the gate refuses it, but the preflight says why.
			const human = rows.filter((row) => row.reviewer_type === "human" && typeof row.reviewer_id === "string" && row.reviewer_id.trim().length > 0 && row.status === "confirmed").length;
			const reference = rows.filter((row) => row.label_source === "PILOT_REFERENCE_LABEL").length;
			add("FORMAL_ANNOTATIONS_HUMAN_CONFIRMED", human === rows.length && rows.length === EXPECTED_SAMPLES && reference === 0,
				`${human}/${rows.length} human-confirmed records (${EXPECTED_SAMPLES} samples expected), ${reference} pilot reference labels`);
		}
	} catch {
		add(PILOT_LABELS ? "PILOT_REFERENCE_LABELS_REVIEWED" : "FORMAL_ANNOTATIONS_HUMAN_CONFIRMED", false, "annotation file missing");
	}

	// --- config (the one flat execution config) --------------------------------
	let config: ExecutionConfig | null = null;
	let configRaw = "";
	const loaded = await loadExecutionConfig(CONFIG);
	configRaw = loaded.raw;
	if (loaded.ok) {
		config = loaded.config;
		add("PROVIDER_CONFIGURATION_READY", true, `${config.provider_id} / ${config.model_id} / max_completion_tokens ${config.max_completion_tokens}`);
		add("PROVIDER_CREDENTIAL_PRESENT", Boolean(process.env[config.api_key_env]),
			`env ${config.api_key_env} ${process.env[config.api_key_env] ? "present" : "absent"}`);
	} else {
		add("PROVIDER_CONFIGURATION_READY", false, loaded.problems.map((item) => `${item.field}: ${item.message}`).join("; "));
		add("PROVIDER_CREDENTIAL_PRESENT", false, "config invalid");
	}

	// --- cost verification -----------------------------------------------------
	const cost = await readCostVerification();
	add("COST_VERIFICATION_PRESENT", cost.sha256 !== undefined && cost.maxCost !== undefined && cost.maxTokens !== undefined,
		cost.sha256 === undefined ? "cost verification missing" : `sha256 ${cost.sha256} cost ceiling ${String(cost.maxCost)} token ceiling ${String(cost.maxTokens)}`);

	// --- authorization ---------------------------------------------------------
	const authorization = await loadAuthorization(AUTHORIZATION);
	const authorizationSha = await sha256File(AUTHORIZATION);
	add("EXECUTION_AUTHORIZED", authorization?.authorization_status === "approved",
		authorization ? `authorization_status=${authorization.authorization_status}` : "authorization file missing");
	add("COST_LIMIT_VERIFIED", Boolean(authorization?.approved_cost_limit && authorization?.cost_limit_enforcement && authorization?.cost_verification_sha256),
		authorization
			? `approved_cost_limit=${String(authorization.approved_cost_limit)} enforcement=${authorization.cost_limit_enforcement ? "stated" : "none"} bound=${authorization.cost_verification_sha256 ? "yes" : "no"}`
			: "no authorization");

	// --- gate, evaluated with the facts above ---------------------------------
	let gateReasons: string[] = [];
	if (datasetRaw && annotationsRaw && config) {
		const ledger = await CallLedger.open({ dir: LEDGER_DIR, runId: RUN_ID, maxCalls: 0 });
		const input: GateInput = {
			request: { provider: "live", stage: STAGE },
			authorization,
			actual: {
				dataset_sha256: sha256(datasetRaw),
				annotation_records_sha256: sha256(annotationsRaw),
				experiment_config_sha256: sha256(configRaw),
				phase_zero_evidence_sha256: await sha256File(PHASE_ZERO),
				cost_verification_sha256: cost.sha256,
				cost_verification_max_cost: cost.maxCost,
				cost_verification_max_tokens: cost.maxTokens,
				source_commit: identity.commit,
				source_tree: identity.tree,
				source_manifest_sha256: identity.manifest_sha256,
				source_dirty_files: identity.dirty_files,
				run_id: RUN_ID,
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
			expected_sample_count: EXPECTED_SAMPLES,
			configured: {
				provider_id: config.provider_id,
				model_id: config.model_id,
				base_url: config.base_url,
			},
			calls_used: await ledger.used(),
			credentials_ready: Boolean(process.env[config.api_key_env]),
			planned_calls: PLANNED_CALLS,
			pilot_reference_labels: PILOT_LABELS,
			cost_limit_verified: Boolean(authorization?.approved_cost_limit && authorization?.cost_limit_enforcement && authorization?.cost_verification_sha256),
		};
		const result = checkExecutionGate(input);
		gateReasons = result.ok ? [] : result.reasons;
		add("EXECUTION_GATE", result.ok, result.ok ? "all conditions hold" : result.reasons.join(" | "));
	}

	const report = {
		generated_at: new Date().toISOString(),
		stage: STAGE,
		sends_requests: false,
		paths: {
			dataset: DATASET,
			annotations: ANNOTATIONS,
			config: CONFIG,
			authorization: AUTHORIZATION,
			cost_verification: COST_VERIFICATION,
			phase_zero: PHASE_ZERO,
			run_dir: RUN_DIR,
			ledger_dir: LEDGER_DIR,
			run_id: RUN_ID,
		},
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
		cost_verification_sha256: cost.sha256 ?? null,
		checks,
		gate_reasons: gateReasons,
		ready_for_real_calls: gateReasons.length === 0 && checks.every((check) => check.ok),
	};
	await mkdir(dirname(OUT), { recursive: true });
	await writeFile(OUT, JSON.stringify(report, null, 2) + "\n", "utf-8");
	console.log(JSON.stringify({ ready_for_real_calls: report.ready_for_real_calls, failed: checks.filter((c) => !c.ok).map((c) => c.condition) }, null, 2));
}

await main();

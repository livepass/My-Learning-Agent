/**
 * E5.2-B2-B3-R2 — E0 / E1 / E2 experiment entry point.
 *
 * This file is a thin CLI over `scripts/b2b3/runner.ts`. The runner is the same
 * code path for fixture runs, live runs and the integration tests: the tests
 * start a local HTTP provider and drive *this* script, so the authorization
 * check, ledger, plan freeze, recovery and parsing under test are the ones a
 * real run uses.
 *
 * Run (fixture, wiring):
 *   node_modules/.bin/tsx scripts/e52-b2b3-experiment.mts --provider fixture --stage smoke
 * Run (live, gated):
 *   node_modules/.bin/tsx scripts/e52-b2b3-experiment.mts --provider live --stage main \
 *     --authorization <path> --config <path>
 */

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { ArgumentError } from "./b2b3/args.js";
import { runExperiment, type RunOptions } from "./b2b3/runner.js";
import { assertStageImplemented } from "./b2b3/stages.js";
import { LockHeldError } from "./b2b3/lock.js";

const ROOT = resolve(process.cwd());
const R2 = join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets");
const R1 = join(ROOT, "docs", "e5", "E5.2-B2-B3-R1", "assets");
const B3 = join(ROOT, "docs", "e5", "E5.2-B2-B3", "assets");

const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
};
const hasFlag = (name: string): boolean => args.includes(name);

const PROVIDER = argValue("--provider") ?? "fixture";
const STAGE = argValue("--stage") ?? "smoke";
const LIMIT = argValue("--limit") ? Number(argValue("--limit")) : undefined;
const RUN_ID = argValue("--run-id") ?? `${STAGE}-${PROVIDER}`;
const CONFIG_PATH = argValue("--config") ?? join(B3, "configurations", "experiment.json");

/** The endpoint the stage router needs for its loopback-only rule; unreadable config means "not loopback". */
const configuredBaseUrl = (): string | null => {
	try {
		// eslint-disable-next-line @typescript-eslint/no-var-requires
		return (JSON.parse(readFileSync(CONFIG_PATH, "utf-8")) as { base_url?: string }).base_url ?? null;
	} catch {
		return null;
	}
};

// §5.5: a stage without an implementation is refused before the dataset is
// read, so renaming `--stage` cannot run the ordinary main loop.
try {
	assertStageImplemented({ provider: PROVIDER, stage: STAGE, base_url: configuredBaseUrl() });
} catch (err) {
	console.error(err instanceof Error ? err.message : String(err));
	process.exit(2);
}

const options: RunOptions = {
	root: ROOT,
	provider: PROVIDER,
	stage: STAGE,
	runId: RUN_ID,
	runDir: argValue("--run-dir") ?? join(R2, "runs", RUN_ID),
	ledgerDir: argValue("--ledger-dir") ?? join(R2, "call-ledger", RUN_ID),
	datasetPath: argValue("--dataset") ?? join(R2, "dataset", "candidate-3.jsonl"),
	annotationsPath: argValue("--annotations") ?? join(R2, "annotations", "annotation-records.jsonl"),
	configPath: CONFIG_PATH,
	authorizationPath: argValue("--authorization") ?? join(R2, "authorization", "execution-authorization.json"),
	phaseZeroPath: join(R1, "semantic-isolation", "isolation.json"),
	...(argValue("--cost-verification") ? { costVerificationPath: argValue("--cost-verification")! } : {}),
	...(LIMIT === undefined ? {} : { limit: LIMIT }),
	// Only the integration tests set this; the gate honours it for a loopback
	// endpoint alone, so a real endpoint can never run from a dirty tree.
	testSourceIdentity: process.env.B2B3_TEST_SOURCE_IDENTITY === "1",
	// §5.4: resuming a stopped run is a recorded decision, never a default.
	resumeAfterStop: hasFlag("--resume-after-stop"),
	// §5.1/§5.6: the pilot's label source and its checked cost limit are
	// explicit flags so a real run cannot claim them by accident.
	pilotReferenceLabels: hasFlag("--pilot-reference-labels"),
	// §14: the boolean is an operator statement only. The gate additionally
	// requires the approval to be bound to a cost-verification document whose
	// ceiling it can check, so this flag alone cannot unlock a live run.
	costLimitVerified: hasFlag("--cost-limit-verified"),
	// Main protocol §4.2: on by default for the formal Main stage, so the run
	// prices every scoring request from the frozen plans before sending one.
	// Every other stage keeps the older behaviour.
	scoringBudgetGate: STAGE === "main" || hasFlag("--scoring-budget-gate"),
};

try {
	const summary = await runExperiment(options);
	console.log(JSON.stringify(summary, null, 2));
} catch (err) {
	if (err instanceof ArgumentError || err instanceof LockHeldError) {
		console.error(err.message);
		process.exit(2);
	}
	console.error(err instanceof Error ? err.message : String(err));
	process.exit(1);
}

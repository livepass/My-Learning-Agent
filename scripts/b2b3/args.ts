/**
 * E5.2-B2-B3-R1 — argument guards that run before anything else.
 *
 * §3.4: an unknown `--provider` must never fall through to a live call, and a
 * `--limit` must never change the formal main-experiment coverage. These are
 * checked here, before the dataset is read, so a mistyped flag cannot produce a
 * smaller run that still looks formal.
 */

import { PROVIDERS, STAGES, type ProviderMode, type Stage } from "./authorization.js";

export class ArgumentError extends Error {
	constructor(message: string) {
		super(message);
		this.name = "ArgumentError";
	}
}

export interface RunRequest {
	provider: ProviderMode;
	stage: Stage;
	limit: number | undefined;
}

/** Validate provider and stage names. Throws on anything not in the closed sets. */
export function parseRunRequest(provider: string, stage: string, limit: number | undefined): RunRequest {
	if (!(PROVIDERS as readonly string[]).includes(provider)) {
		throw new ArgumentError(`unknown provider "${provider}"; expected ${PROVIDERS.join(" | ")}`);
	}
	if (!(STAGES as readonly string[]).includes(stage)) {
		throw new ArgumentError(`unknown stage "${stage}"; expected ${STAGES.join(" | ")}`);
	}
	if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
		throw new ArgumentError(`--limit must be a positive integer, got ${String(limit)}`);
	}
	return { provider: provider as ProviderMode, stage: stage as Stage, limit };
}

/**
 * Pilot coverage: 3 independent samples over 3 independent questions, 12 calls
 * at most. The formal 48-sample set is refused here, so renaming a stage cannot
 * turn the real pilot into a rehearsal of the main experiment (§5.2).
 *
 * `test` is the integration-test stage: the same runner, gate and ledger over a
 * small subset, but it is **loopback-only** (enforced in `stages.ts` and again
 * in the gate), so it can never be used for a real provider.
 */
export const PILOT_COVERAGE = { samples: 3, questions: 3, maxCalls: 12 } as const;

/**
 * The coverage the stage requires. A `--limit` equal to the full count is
 * allowed (it changes nothing); anything else is refused.
 */
export function checkCoverage(
	request: RunRequest,
	actual: { samples: number; questions: number },
	formal: { samples: number; questions: number },
): void {
	if (request.stage === "pilot") {
		if (actual.samples === formal.samples) {
			throw new ArgumentError("pilot experiment refuses the formal 48-sample dataset");
		}
		if (actual.samples > PILOT_COVERAGE.samples || actual.questions > PILOT_COVERAGE.questions) {
			throw new ArgumentError(
				`pilot experiment is limited to ${PILOT_COVERAGE.samples} samples over ${PILOT_COVERAGE.questions} questions, got ${actual.samples}/${actual.questions}`,
			);
		}
		if (actual.samples !== actual.questions) {
			throw new ArgumentError(`pilot experiment needs one sample per question, got ${actual.samples}/${actual.questions}`);
		}
		return;
	}
	if (request.stage === "test") {
		// The test stage exists for integration runs against a loopback provider;
		// it is capped well below the formal set so it cannot stand in for it.
		if (actual.samples > 8 || actual.questions > 4) {
			throw new ArgumentError(`test stage is limited to 8 samples over 4 questions, got ${actual.samples}/${actual.questions}`);
		}
		return;
	}
	if (request.stage !== "main") return;
	if (request.limit !== undefined && request.limit !== actual.samples) {
		throw new ArgumentError(`main experiment refuses --limit ${request.limit}: formal coverage is ${actual.samples} samples`);
	}
	if (actual.samples !== formal.samples || actual.questions !== formal.questions) {
		throw new ArgumentError(
			`main experiment needs ${formal.samples} samples over ${formal.questions} questions, got ${actual.samples}/${actual.questions}`,
		);
	}
}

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
 * The formal coverage the main stage requires. A `--limit` equal to the full
 * count is allowed (it changes nothing); anything else is refused.
 */
export function checkCoverage(
	request: RunRequest,
	actual: { samples: number; questions: number },
	formal: { samples: number; questions: number },
): void {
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

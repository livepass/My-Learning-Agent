/**
 * E5.2-B2-B3-R2 — which stages the runner actually implements.
 *
 * R1 accepted every stage name in the closed set, so `--stage repeatability`
 * silently ran the ordinary main loop. Only four combinations are implemented;
 * the rest are refused before the dataset is read, so a renamed stage cannot
 * produce calls.
 */

import { ArgumentError } from "./args.js";

export const IMPLEMENTED_STAGES = ["smoke", "pilot", "main"] as const;

export interface StageRequest {
	provider: string;
	stage: string;
}

/**
 * `smoke` is fixture-only (wiring check). `pilot` and `main` are implemented for
 * both providers. `repeatability`, `generation` and `production-chain` are
 * recognised names with no implementation.
 */
export function assertStageImplemented(request: StageRequest): void {
	if (request.stage === "repeatability" || request.stage === "generation" || request.stage === "production-chain") {
		throw new ArgumentError(`STAGE_NOT_IMPLEMENTED: stage "${request.stage}" has no implementation`);
	}
	if (request.stage === "smoke" && request.provider !== "fixture") {
		throw new ArgumentError(`STAGE_NOT_IMPLEMENTED: stage "smoke" is fixture-only`);
	}
	if (!(IMPLEMENTED_STAGES as readonly string[]).includes(request.stage)) {
		throw new ArgumentError(`STAGE_NOT_IMPLEMENTED: stage "${request.stage}"`);
	}
}

import { readFile } from "node:fs/promises";

import { sha256 } from "./hash.js";

/**
 * The cost-verification document, read the one way every caller reads it.
 *
 * M01: the Main document nested its ceilings under `before_plan`, while the
 * gate read them at the top level (where P3-R1's document had them). A live
 * Main run would have been refused with COST_LIMIT_NOT_VERIFIED against a
 * perfectly good document. The fix is not to teach the reader two shapes — that
 * is how the two drift again — but to keep one reader and one shape.
 *
 * The reader is deliberately strict: only a finite number at the document's top
 * level counts. A nested or missing value yields `undefined`, and the gate
 * refuses the run rather than inventing a ceiling.
 */
export interface CostVerification {
	sha256: string | undefined;
	maxCost: number | undefined;
	maxTokens: number | undefined;
}

export async function loadCostVerification(path: string | undefined): Promise<CostVerification> {
	if (!path) return { sha256: undefined, maxCost: undefined, maxTokens: undefined };
	const raw = await readFile(path, "utf-8").catch(() => undefined);
	if (raw === undefined) return { sha256: undefined, maxCost: undefined, maxTokens: undefined };
	let parsed: { conservative_max_cost?: unknown; conservative_max_tokens?: unknown; currency?: unknown } = {};
	try {
		parsed = JSON.parse(raw) as typeof parsed;
	} catch {
		return { sha256: sha256(raw), maxCost: undefined, maxTokens: undefined };
	}
	const maxCost = typeof parsed.conservative_max_cost === "number" && Number.isFinite(parsed.conservative_max_cost)
		? parsed.conservative_max_cost
		: undefined;
	// P3: the free-tier ceiling is stated in tokens; the same document carries it.
	const maxTokens = typeof parsed.conservative_max_tokens === "number" && Number.isFinite(parsed.conservative_max_tokens)
		? parsed.conservative_max_tokens
		: undefined;
	return { sha256: sha256(raw), maxCost, maxTokens };
}

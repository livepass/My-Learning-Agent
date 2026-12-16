/**
 * E5.2-B2-B3-R1 — quote statistics over the **raw** provider output.
 *
 * Qualification rewrites invalid quotes (downgrade to `not_observed`), so a
 * statistic taken from the qualified judgments can never see the bad quotes it
 * is supposed to measure. This module extracts quotes from the raw reply, before
 * any qualification, and then reports both layers separately:
 *
 *   1. raw provider output          — untouched text
 *   2. raw submitted quotes         — every string the model wrote in a quote field
 *   3. qualified judgments          — what the server accepted or downgraded
 *   4. human semantic review        — filled by a reviewer, never by a model
 */

export const MAX_QUOTE_CHARS = 200;

export interface RawQuote {
	indicator_id: string | null;
	/** The value exactly as submitted; `null` when the field was absent. */
	raw: unknown;
	is_string: boolean;
	is_empty: boolean;
	/** Length after trim, for the length rule. */
	length: number;
	/** Only meaningful for a non-empty string. */
	in_answer: boolean;
	/** `null` when the quote never reached qualification (e.g. malformed output). */
	qualified: boolean | null;
	/** Why the server downgraded or refused it, when it did. */
	downgrade_reason: string | null;
	judgment: string | null;
	form: string | null;
}

export interface QuoteLayerStats {
	total_submitted: number;
	non_empty_strings: number;
	in_answer: number;
	/** in_answer / total_submitted; `null` when nothing was submitted. */
	source_rate: number | null;
	/**
	 * `qualified / determined` where determined = qualified true + false.
	 * `null` when no quote reached qualification — never 0, which would read as
	 * "every quote failed".
	 */
	qualification_rate: number | null;
	qualified_true: number;
	qualified_false: number;
	/** Quotes that never reached qualification (`qualified === null`). */
	unqualified: number;
	empty_strings: number;
	non_string_values: number;
	too_long: number;
	not_in_answer: number;
	/** True when this arm has no per-indicator qualification mechanism (E1). */
	not_applicable?: boolean;
}

/**
 * Pull every quote field out of the raw reply, keeping the submitted value even
 * when it is not a string.
 */
export function extractRawQuotes(rawText: string, answer: string): RawQuote[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(stripFence(rawText));
	} catch {
		return [];
	}
	const record = parsed as Record<string, unknown>;
	const observations = (record.diagnostic_observations as Record<string, unknown> | undefined)?.judgments;
	if (!Array.isArray(observations)) return [];
	const quotes: RawQuote[] = [];
	for (const item of observations) {
		if (!item || typeof item !== "object" || Array.isArray(item)) continue;
		const entry = item as Record<string, unknown>;
		if (!Object.prototype.hasOwnProperty.call(entry, "quote")) continue;
		const value = entry.quote;
		const isString = typeof value === "string";
		const trimmed = isString ? (value as string).trim() : "";
		quotes.push({
			indicator_id: typeof entry.indicator_id === "string" ? entry.indicator_id : null,
			raw: value,
			is_string: isString,
			is_empty: isString ? trimmed.length === 0 : true,
			length: trimmed.length,
			in_answer: isString && trimmed.length > 0 ? answer.includes(trimmed) : false,
			qualified: null,
			downgrade_reason: null,
			judgment: typeof entry.judgment === "string" ? entry.judgment : null,
			form: typeof entry.form === "string" ? entry.form : null,
		});
	}
	return quotes;
}

/**
 * Attach what qualification actually did, matching by indicator id. A quote
 * with no matching qualified judgment was refused (not downgraded).
 */
export function attachQualification(
	quotes: RawQuote[],
	qualified: ReadonlyArray<{ indicator_id: string; judgment: string; form: string; provenance: string; quote?: string; qualification: string }>,
): RawQuote[] {
	const byIndicator = new Map(qualified.map((item) => [item.indicator_id, item]));
	return quotes.map((quote) => {
		if (!quote.indicator_id) return quote;
		const match = byIndicator.get(quote.indicator_id);
		if (!match) {
			return { ...quote, qualified: false, downgrade_reason: "not_qualified" };
		}
		const accepted = match.provenance === "qualified";
		return {
			...quote,
			qualified: accepted,
			downgrade_reason: accepted ? null : match.qualification,
			judgment: match.judgment,
			form: match.form,
		};
	});
}

export function summarizeQuotes(quotes: readonly RawQuote[]): QuoteLayerStats {
	const total = quotes.length;
	const nonEmpty = quotes.filter((quote) => quote.is_string && !quote.is_empty);
	const inAnswer = nonEmpty.filter((quote) => quote.in_answer);
	const qualifiedTrue = quotes.filter((quote) => quote.qualified === true);
	const qualifiedFalse = quotes.filter((quote) => quote.qualified === false);
	const determined = qualifiedTrue.length + qualifiedFalse.length;
	return {
		total_submitted: total,
		non_empty_strings: nonEmpty.length,
		in_answer: inAnswer.length,
		source_rate: total === 0 ? null : inAnswer.length / total,
		// `null` means "no qualification happened", not "all quotes were refused".
		qualification_rate: determined === 0 ? null : qualifiedTrue.length / determined,
		qualified_true: qualifiedTrue.length,
		qualified_false: qualifiedFalse.length,
		unqualified: quotes.filter((quote) => quote.qualified === null).length,
		empty_strings: quotes.filter((quote) => quote.is_string && quote.is_empty).length,
		non_string_values: quotes.filter((quote) => !quote.is_string).length,
		too_long: nonEmpty.filter((quote) => quote.length > MAX_QUOTE_CHARS).length,
		not_in_answer: nonEmpty.filter((quote) => !quote.in_answer).length,
	};
}

/** E1 quotes live under `diagnosis.evidence_quotes`; keep the same shape. */
export function extractE1Quotes(rawText: string, answer: string): RawQuote[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(stripFence(rawText));
	} catch {
		return [];
	}
	const diagnosis = (parsed as Record<string, unknown>).diagnosis as Record<string, unknown> | undefined;
	const list = diagnosis?.evidence_quotes;
	if (!Array.isArray(list)) return [];
	return list.map((value) => {
		const isString = typeof value === "string";
		const trimmed = isString ? value.trim() : "";
		return {
			indicator_id: null,
			raw: value,
			is_string: isString,
			is_empty: isString ? trimmed.length === 0 : true,
			length: trimmed.length,
			// An empty string is never a source quote, even though `answer.includes("")` is true.
			in_answer: isString && trimmed.length > 0 ? answer.includes(trimmed) : false,
			qualified: null,
			downgrade_reason: null,
			judgment: null,
			form: null,
		};
	});
}

function stripFence(text: string): string {
	const trimmed = text.trim();
	const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/u);
	const body = fenced ? fenced[1]!.trim() : trimmed;
	const start = body.indexOf("{");
	const end = body.lastIndexOf("}");
	return start >= 0 && end > start ? body.slice(start, end + 1) : body;
}

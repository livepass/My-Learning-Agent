/**
 * E5.2-B2-B3-R1 — reply parsing.
 *
 * A provider may wrap its JSON in a code fence or add prose around it. The
 * parser tolerates both, and returns `undefined` for anything it cannot parse,
 * so the caller records "unparseable reply" instead of a fabricated result.
 */

export function parseJson(raw: string): unknown {
	const trimmed = raw.trim();
	const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/u);
	const text = fenced ? fenced[1]!.trim() : trimmed;
	const start = text.indexOf("{");
	const end = text.lastIndexOf("}");
	if (start < 0 || end <= start) return undefined;
	try {
		return JSON.parse(text.slice(start, end + 1));
	} catch {
		return undefined;
	}
}

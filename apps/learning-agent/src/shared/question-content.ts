import { createHash } from "node:crypto";

/**
 * E5.2-B3-P1 — the content identity of a question.
 *
 * `generation.fingerprint` is a *request* identity: it answers "was this the
 * same generation request", so a retry maps to the same question. It is not a
 * *content* identity: two different requests can produce the same exercise, and
 * the same request can be edited. The misconception fold needs the latter — two
 * correct answers count as two observations only when they are two different
 * items.
 *
 * The normalisation removes only presentation differences that cannot change
 * what is being asked: surrounding whitespace, runs of whitespace, and
 * full-width/half-width variants of ASCII punctuation. It deliberately does not
 * lowercase or strip punctuation from the words themselves, because "A 与 B 互斥
 * 吗" and "A 与 B 独立吗" differ by one character and mean different things.
 */
export function questionContentFingerprint(prompt: string): string {
	const normalised = prompt
		.replace(/[！-～]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
		.replace(/[　\s]+/g, " ")
		.trim();
	return createHash("sha256").update(normalised, "utf8").digest("hex").slice(0, 32);
}

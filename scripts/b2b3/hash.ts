import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

/** SHA-256 of a UTF-8 string. */
export function sha256(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

/** SHA-256 of a file's bytes; `undefined` when the file does not exist. */
export async function sha256File(path: string): Promise<string | undefined> {
	try {
		const buffer = await readFile(path);
		return createHash("sha256").update(buffer).digest("hex");
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;
		throw err;
	}
}

/**
 * Canonical JSON: object keys sorted, `undefined` members dropped, arrays keep
 * their order. Two records that mean the same thing hash the same.
 */
export function canonicalJson(value: unknown): string {
	if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined";
	if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
	const entries = Object.entries(value as Record<string, unknown>)
		.filter(([, item]) => item !== undefined)
		.sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
	return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
}

/** SHA-256 over canonical JSON. */
export function sha256Json(value: unknown): string {
	return sha256(canonicalJson(value));
}

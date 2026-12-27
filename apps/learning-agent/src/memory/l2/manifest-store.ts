import { join, resolve } from "node:path";
import { resolveContainedPathAsync } from "../../utils/path-safety.js";
import { appendJsonl, readJsonl, parseJsonlStrict, readTextAsync, writeText, writeTextAsync } from "../../storage/file-store.js";
import type { ManifestEntry } from "./types.js";

// One queue per L2 directory. Serializing only the final write loses rows
// when course ingestion and archive tools read the same JSONL snapshot.
const archiveQueueTails = new Map<string, Promise<void>>();

export function enqueueArchive<T>(l2DataDir: string, task: () => Promise<T>): Promise<T> {
	const queueKey = resolve(l2DataDir);
	const previous = archiveQueueTails.get(queueKey) ?? Promise.resolve();
	const run = previous.then(task, task);
	const tail = run.then(
		() => undefined,
		() => undefined,
	);
	archiveQueueTails.set(queueKey, tail);

	return run.finally(() => {
		if (archiveQueueTails.get(queueKey) === tail) archiveQueueTails.delete(queueKey);
	});
}

const MANIFEST_FILE = "manifest.jsonl";

function getManifestPath(l2DataDir: string): string {
	return join(l2DataDir, MANIFEST_FILE);
}

export function appendManifest(l2DataDir: string, entry: ManifestEntry): void {
	appendJsonl(getManifestPath(l2DataDir), entry);
}

/** Insert a manifest entry or atomically replace the existing record with the same id. */
export function upsertManifest(l2DataDir: string, entry: ManifestEntry): void {
	const entries = readManifest(l2DataDir);
	const index = entries.findIndex((candidate) => candidate.id === entry.id);
	if (index >= 0) entries[index] = entry;
	else entries.push(entry);
	const lines = entries.map((candidate) => JSON.stringify(candidate)).join("\n");
	writeText(getManifestPath(l2DataDir), lines ? `${lines}\n` : "");
}

/** Async upsert for request paths (upload/retry). Same single-writer file. */
export async function upsertManifestAsync(l2DataDir: string, entry: ManifestEntry): Promise<void> {
	const entries = await readManifestAsync(l2DataDir);
	const index = entries.findIndex((candidate) => candidate.id === entry.id);
	if (index >= 0) entries[index] = entry;
	else entries.push(entry);
	const lines = entries.map((candidate) => JSON.stringify(candidate)).join("\n");
	await writeTextAsync(getManifestPath(l2DataDir), lines ? `${lines}\n` : "");
}

export function readManifest(l2DataDir: string): ManifestEntry[] {
	return readJsonl<ManifestEntry>(getManifestPath(l2DataDir));
}

/** Async variant for request paths (no sync file IO on the HTTP side). */
export async function readManifestAsync(l2DataDir: string): Promise<ManifestEntry[]> {
	// A permissive JSONL reader drops broken lines. Rewriting that partial
	// result during a retry would silently delete older sources. Accept a
	// complete legacy last row even when its final newline is missing.
	const path = await resolveContainedPathAsync(l2DataDir, MANIFEST_FILE, true);
	if (!path) throw new Error("Invalid L2 manifest path");
	const raw = await readTextAsync(path);
	const { records } = parseJsonlStrict<ManifestEntry>(raw && !raw.endsWith("\n") ? raw + "\n" : raw, path);
	const ids = new Set<string>();
	for (const row of records) {
		if (!row?.id || typeof row.id !== "string" || ids.has(row.id)) throw new Error("Invalid L2 manifest identity");
		ids.add(row.id);
	}
	return records;
}

/**
 * Remove a wiki page path from every manifest entry's `wikiPages` list.
 * Rewrites the JSONL file in place. Keeps entries even if their `wikiPages`
 * becomes empty (the source record is still valid).
 * Returns true if any entry was modified.
 */
export async function removeWikiPathFromManifest(l2DataDir: string, wikiPath: string): Promise<boolean> {
	const entries = await readManifestAsync(l2DataDir);
	let changed = false;
	for (const entry of entries) {
		if (entry.wikiPages.includes(wikiPath)) {
			entry.wikiPages = entry.wikiPages.filter((p) => p !== wikiPath);
			changed = true;
		}
	}
	if (changed) {
		const lines = entries.map((e) => JSON.stringify(e)).join("\n") + "\n";
		await writeTextAsync(getManifestPath(l2DataDir), lines);
	}
	return changed;
}

export function findManifestById(l2DataDir: string, id: string): ManifestEntry | undefined {
	return readManifest(l2DataDir).find((e) => e.id === id);
}

export function findManifestByTitle(l2DataDir: string, title: string): ManifestEntry[] {
	const lower = title.toLowerCase();
	return readManifest(l2DataDir).filter((e) => e.title.toLowerCase().includes(lower));
}

export function findManifestByHash(l2DataDir: string, contentHash: string): ManifestEntry | undefined {
	return readManifest(l2DataDir).find((e) => e.contentHash === contentHash);
}

export function findManifestBySourceIdentity(l2DataDir: string, identity: string): ManifestEntry | undefined {
	const normalized = identity.trim();
	if (!normalized) return undefined;
	return readManifest(l2DataDir).find((entry) => entry.source.identity?.trim() === normalized);
}

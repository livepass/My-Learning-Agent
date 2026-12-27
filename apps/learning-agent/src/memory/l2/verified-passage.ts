import { open } from "node:fs/promises";
import { resolveContainedPathAsync } from "../../utils/path-safety.js";
import { createHash } from "node:crypto";
import type { ManifestEntry } from "./types.js";
import { parseFrontmatter } from "./wiki-maintainer.js";

export function passageDigest(text: string): string {
	return createHash("sha256").update(text).digest("hex");
}

// Only the importer can seal a version. Never re-sign historical files on read.
export function sealedSource(entry: ManifestEntry): boolean {
	// Historical manifest entries may omit `source` or `rawPath`; treat them as unsealed instead of throwing.
	return entry.source?.origin === "user_upload" && /^l2src_[a-z0-9_-]+$/i.test(entry.id)
		&& /^[a-f0-9]{64}$/.test(entry.uploadHash ?? "") && /^[a-f0-9]{64}$/.test(entry.extractedHash ?? "")
		&& entry.extractedHash?.slice(0, 16) === entry.contentHash
		&& typeof entry.rawPath === "string"
		&& /^raw\/uploads\/[^/\\:]+[.](?:pdf|docx|txt|md|markdown|text)$/i.test(entry.rawPath)
		&& /^extracted\/[^/\\:]+\.md$/i.test(entry.extractedPath ?? "");
}

// Stream selected files. Never reuse a pre-call result after model generation.
export async function sourceIntact(dir: string, entry: ManifestEntry): Promise<boolean> {
	if (!sealedSource(entry)) return false;
	try {
		for (const [path, expected] of [[entry.rawPath, entry.uploadHash], [entry.extractedPath, entry.extractedHash]]) {
			if (!path || !expected) return false;
			const absolute = await resolveContainedPathAsync(dir, path, true);
			if (!absolute) return false;
			const handle = await open(absolute, "r");
			try {
				const info = await handle.stat();
				if (!info.isFile() || !info.size || info.size > 100 * 1024 * 1024) return false;
				const digest = createHash("sha256");
				for await (const chunk of handle.createReadStream({ autoClose: false, end: info.size - 1 })) digest.update(chunk);
				if (digest.digest("hex") !== expected || (await handle.stat()).size !== info.size) return false;
			} finally {
				await handle.close();
			}
		}
		return true;
	} catch {
		return false;
	}
}

// The indexer persists the first 16 hex characters of the page digest.
// This joins a hit to a sealed version. The disk read still checks all 64.
export function indexedPassage(entry: ManifestEntry, hit: { path: string; contentHash?: string }): boolean {
	const digest = entry.passageHashes?.[hit.path];
	return !!digest && digest.length === 64 && hit.contentHash === digest.slice(0, 16);
}

// Search also returns synthetic summary, title and graph hits. Only the imported
// body may serve as evidence. Older unsealed pages remain readable as history.
export function verifiedPassage(entry: ManifestEntry, path: string, page: string) {
	if (!sealedSource(entry)
		|| entry.status !== "indexed" || !entry.contentHash || !entry.passagePages?.includes(path)
		|| entry.passageHashes?.[path] !== passageDigest(page)) return null;
	const { frontmatter: fm, body } = parseFrontmatter(page);
	const p = fm?.passage;
	if (!fm || fm.type !== "passage" || !p || p.source_id !== entry.id
		|| path !== "wiki/passages/" + entry.id + "/p" + String(p.ordinal).padStart(4, "0") + ".md"
		|| fm.source_ids.length !== 1 || fm.source_ids[0] !== entry.id
		|| p.extracted_path !== (entry.extractedPath ?? entry.rawPath)
		|| fm.status === "outdated" || fm.contested || fm.contradictions?.length) return null;
	const range = p.page_start === undefined ? "" : p.page_end !== undefined && p.page_end !== p.page_start
		? `P${p.page_start}–${p.page_end}` : `P${p.page_start}`;
	const locator = [p.heading_path, range].filter(Boolean).join(" · ");
	const prefix = "# " + fm.title + "\n\n" + (locator ? "## 位置\n\n" + locator + "\n\n" : "");
	if (!body.startsWith(prefix)) return null;
	const text = body.slice(prefix.length).trim();
	return /[\p{L}\p{N}]/u.test(text) ? { text, locator: p } : null;
}

export function materialMatch(text: string, query: string): boolean {
	const term = query.trim();
	return /[\p{L}\p{N}].*[\p{L}\p{N}]/u.test(term) && text.toLowerCase().includes(term.toLowerCase());
}

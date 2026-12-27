import { createHash, randomUUID } from "node:crypto";
import { extname } from "node:path";
import { readFile, rm } from "node:fs/promises";
import { logger } from "../../logger.js";
import { readTextAsync, writeTextAsync } from "../../storage/file-store.js";
import { parseDocument, DocumentParseError } from "./document-parser.js";
import { convertToExtractedAsync } from "./source-converter.js";
import { saveRawBufferAsync } from "./raw-store.js";
import { resolveContainedPathAsync } from "../../utils/path-safety.js";
import { enqueueArchive, readManifestAsync, upsertManifestAsync } from "./manifest-store.js";
import { buildSourcePassages, PassageBuildError, type SourcePassage } from "./passage-builder.js";
import { extractDocxText, DocxExtractError } from "./docx-text.js";
import { createSourcePageAsync, serializeFrontmatter } from "./wiki-maintainer.js";
import { indexedPassage, passageDigest, sourceIntact, verifiedPassage } from "./verified-passage.js";
import { getL2Memory } from "./l2-memory.js";
import type { ManifestEntry, RawSourceType, WikiPageFrontmatter } from "./types.js";

/**
 * E4.2b — deterministic course-document ingest.
 *
 * Unlike the agent's `l2_archive` tool, this path never calls a model: an
 * upload must not sit behind an LLM summary to become searchable, and a failed
 * model call must not look like a successful archive. The pipeline is:
 *
 *   validate format → extract text → content hash (dedupe) → raw + extracted
 *   → passages (with page/heading locators) → manifest(extracted) → index
 *   → manifest(indexed)
 *
 * Status is only `indexed` after every page was handed to the index owner. Any
 * failure records `status: "error"` with a stable reason and keeps the source
 * retryable.
 */

const SUPPORTED: Record<string, { sourceType: RawSourceType; pageAware: boolean }> = {
	".md": { sourceType: "markdown", pageAware: false },
	".markdown": { sourceType: "markdown", pageAware: false },
	".txt": { sourceType: "text", pageAware: false },
	".text": { sourceType: "text", pageAware: false },
	".pdf": { sourceType: "pdf", pageAware: true },
	".docx": { sourceType: "word", pageAware: true },
};

const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
const MAX_TITLE_CHARS = 200;

export type CourseIngestErrorCode =
	| "unsupported_format"
	| "empty_document"
	| "file_too_large"
	| "parse_failed"
	| "passage_failed"
	| "index_failed"
	| "source_not_found"
	| "not_retryable";

export class CourseIngestError extends Error {
	readonly code: CourseIngestErrorCode;
	readonly sourceId?: string;
	readonly retryable: boolean;

	constructor(code: CourseIngestErrorCode, message: string, options: { sourceId?: string; retryable?: boolean } = {}) {
		super(message);
		this.name = "CourseIngestError";
		this.code = code;
		this.sourceId = options.sourceId;
		this.retryable = options.retryable ?? false;
	}
}

export interface IngestCourseDocumentInput {
	l2DataDir: string;
	fileName: string;
	mimeType?: string;
	data: Uint8Array;
	/** Display title; defaults to the file name without extension. */
	title?: string;
}

export interface IngestCourseDocumentResult {
	sourceId: string;
	title: string;
	status: "indexed";
	duplicate: boolean;
	passageCount: number;
	pageCount?: number;
	sourceType: RawSourceType;
}

function formatOf(fileName: string): { sourceType: RawSourceType; pageAware: boolean; ext: string } {
	const ext = extname(fileName).toLowerCase();
	const format = SUPPORTED[ext];
	if (!format) {
		throw new CourseIngestError(
			"unsupported_format",
			"当前版本仅支持 PDF、DOCX、Markdown、TXT。XLSX 与 PPTX 的入库链路尚未验证，暂不接受。",
		);
	}
	return { ...format, ext };
}

function defaultTitle(fileName: string): string {
	const base = fileName.replace(/\.[^.]+$/, "").trim();
	return (base || "未命名资料").slice(0, MAX_TITLE_CHARS);
}

function safeError(err: unknown): string {
	if (err instanceof DocumentParseError) {
		// Parser messages can embed an absolute path; the manifest/API must not.
		switch (err.code) {
			case "FILE_NOT_FOUND":
				return "文件不可读";
			case "UNSUPPORTED_FORMAT":
				return "不支持的文件格式";
			case "FILE_TOO_LARGE":
				return "文件超过解析上限";
			case "EMPTY_RESULT":
				return "没有提取到文字。暂不支持扫描件 OCR，请上传带文字层的 PDF 或文本。";
			default:
				return "文件解析失败";
		}
	}
	if (err instanceof PassageBuildError) return err.message.slice(0, 300);
	if (err instanceof CourseIngestError) return err.message.slice(0, 300);
	return "资料处理失败";
}

function contentHashOf(text: string): string {
	return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function passageTitle(sourceTitle: string, passage: SourcePassage): string {
	const range = passage.pageStart !== undefined
		? passage.pageEnd !== undefined && passage.pageEnd !== passage.pageStart
			? `P${passage.pageStart}–${passage.pageEnd}`
			: `P${passage.pageStart}`
		: "";
	return [sourceTitle.slice(0, 80), range, `片段 ${passage.ordinal}`].filter(Boolean).join(" · ");
}

async function writePassagePages(
	l2DataDir: string,
	entry: ManifestEntry,
	passages: SourcePassage[],
): Promise<string[]> {
	const created: string[] = [];
	if (!/^l2src_[a-z0-9_-]+$/i.test(entry.id)) throw new CourseIngestError("passage_failed", "资料标识无效");
	const hashes: Record<string, string> = {};
	const dir = `wiki/passages/${entry.id}`;
	for (const passage of passages) {
		const relative = `${dir}/p${String(passage.ordinal).padStart(4, "0")}.md`;
		const title = passageTitle(entry.title, passage);
		const fm: WikiPageFrontmatter = {
			title,
			created: new Date().toISOString().slice(0, 10),
			type: "passage",
			tags: [],
			sources: [entry.source.identity ?? entry.rawPath],
			source_ids: [entry.id],
			updated: new Date().toISOString().slice(0, 10),
			status: "draft",
			confidence: "medium",
			passage: {
				source_id: entry.id,
				ordinal: passage.ordinal,
				...(passage.headingPath ? { heading_path: passage.headingPath } : {}),
				...(passage.pageStart !== undefined ? { page_start: passage.pageStart } : {}),
				...(passage.pageEnd !== undefined ? { page_end: passage.pageEnd } : {}),
				extracted_path: entry.extractedPath ?? entry.rawPath,
			},
		};
		const pageRange = passage.pageStart !== undefined
			? passage.pageEnd !== undefined && passage.pageEnd !== passage.pageStart
				? `P${passage.pageStart}–${passage.pageEnd}`
				: `P${passage.pageStart}`
			: "";
		// The stored page retains the locator. Matching uses only the imported body.
		const locatorText = [passage.headingPath, pageRange].filter(Boolean).join(" · ");
		const location = locatorText ? `## 位置\n\n${locatorText}\n\n` : "";
		const body = `\n# ${title}\n\n${location}${passage.text}\n`;
		const serialized = serializeFrontmatter(fm) + body;
		const target = await resolveContainedPathAsync(l2DataDir, relative, true);
		if (!target) throw new CourseIngestError("passage_failed", "资料片段路径无效");
		await writeTextAsync(target, serialized);
		hashes[relative] = passageDigest(serialized);
		created.push(relative);
	}
	entry.passageHashes = hashes;
	return created;
}

/**
 * Finish an already-persisted source: passages → manifest(extracted) → index
 * → manifest(indexed). Shared by fresh uploads and retries.
 */
async function finishIngest(
	l2DataDir: string,
	entry: ManifestEntry,
	text: string,
	pages: Array<{ pageNumber: number; text: string }> | undefined,
	duplicate: boolean,
): Promise<IngestCourseDocumentResult> {
	if (!await sourceIntact(l2DataDir, entry)) {
		throw new CourseIngestError("not_retryable", "原件或提取文本无法校验，请重新上传原文件。");
	}
	const memory = getL2Memory(l2DataDir);

	let passages: SourcePassage[];
	try {
		passages = buildSourcePassages({ text, pages });
	} catch (err) {
		const message = safeError(err);
		await markError(l2DataDir, entry, message);
		throw new CourseIngestError("passage_failed", message, { sourceId: entry.id, retryable: true });
	}

	let passagePages: string[] = [];
	try {
		passagePages = await writePassagePages(l2DataDir, entry, passages);
	} catch (err) {
		logger.warn({ err, sourceId: entry.id }, "course ingest: failed to write passages");
		await markError(l2DataDir, entry, "片段写入失败");
		throw new CourseIngestError("index_failed", "片段写入失败", { sourceId: entry.id, retryable: true });
	}
	// Do not delete paths taken from a previous manifest. The active set is
	// defined by the new passage list and hashes, not by files left on disk.

	let summaryPath: string;
	try {
		summaryPath = await createSourcePageAsync(
			l2DataDir,
			entry,
			`## 摘要\n\n${text.slice(0, 1_200)}\n\n## 检索\n\n完整正文已分片为 ${passages.length} 段，可在课程内检索。`,
			entry.extractedPath,
			// File names repeat across courses. Do not share a mutable summary
			// path solely because two different uploads had the same name.
			entry.id,
		);
	} catch (err) {
		logger.warn({ err, sourceId: entry.id }, "course ingest: failed to write source summary");
		await markError(l2DataDir, entry, "来源页面写入失败");
		throw new CourseIngestError("index_failed", "来源页面写入失败", { sourceId: entry.id, retryable: true });
	}

	entry.wikiPages = [summaryPath];
	entry.passagePages = passagePages;
	entry.passageCount = passages.length;
	entry.status = "extracted";
	entry.error = undefined;
	entry.updatedAt = new Date().toISOString();
	await upsertManifestAsync(l2DataDir, entry);

	try {
		await memory.indexPagesByPaths([summaryPath, ...passagePages]);
	} catch (err) {
		logger.warn({ err, sourceId: entry.id }, "course ingest: index update failed");
		await markError(l2DataDir, entry, "检索索引更新失败");
		throw new CourseIngestError("index_failed", "检索索引更新失败，可重试", { sourceId: entry.id, retryable: true });
	}

	// The index owner can be unavailable (node:sqlite missing). A source is not
	// "indexed" unless the index actually accepted it and can return it.
	// An empty result or a synthetic summary alone does not establish retrievability.
	const term = passages.map(p => p.text.match(/[\p{L}\p{N}]{2,24}/u)?.[0]).find(Boolean);
	const probe = term ? await memory.search(term, 20, { sourceIds: [entry.id] }).catch(() => null) : null;
	if (!probe?.some(hit => hit.via.includes("lexical") && indexedPassage(entry, hit) && passagePages.includes(hit.path)
		&& hit.sourceIds.length === 1 && hit.sourceIds[0] === entry.id)) {
		await markError(l2DataDir, entry, "检索索引不可用");
		throw new CourseIngestError("index_failed", "检索索引不可用，已保留原文，可稍后重试", { sourceId: entry.id, retryable: true });
	}

	entry.status = "indexed";
	entry.indexedAt = new Date().toISOString();
	entry.updatedAt = entry.indexedAt;
	entry.error = undefined;
	await upsertManifestAsync(l2DataDir, entry);

	return {
		sourceId: entry.id,
		title: entry.title,
		status: "indexed",
		duplicate,
		passageCount: passages.length,
		...(entry.pageCount !== undefined ? { pageCount: entry.pageCount } : {}),
		sourceType: entry.sourceType,
	};
}

async function markError(l2DataDir: string, entry: ManifestEntry, message: string): Promise<void> {
	entry.status = "error";
	entry.error = message;
	entry.updatedAt = new Date().toISOString();
	await upsertManifestAsync(l2DataDir, entry).catch((err) => {
		logger.warn({ err, sourceId: entry.id }, "course ingest: failed to persist error status");
	});
}

async function extractText(input: IngestCourseDocumentInput, format: { sourceType: RawSourceType; pageAware: boolean; ext: string }): Promise<{
	text: string;
	pages?: Array<{ pageNumber: number; text: string }>;
	pageCount?: number;
	rawPath?: string;
}> {
	if (!format.pageAware) {
		const text = Buffer.from(input.data).toString("utf8").replace(/^\uFEFF/, "").trim();
		if (!text) throw new CourseIngestError("empty_document", "文件内容为空");
		return { text };
	}

	// DOCX is extracted in-process: LiteParse would require LibreOffice, which is
	// not part of this deployment. Word stores no page numbers, so none are
	// reported and the passage builder must not invent them.
	if (format.sourceType === "word") {
		try {
			return { text: extractDocxText(input.data) };
		} catch (err) {
			const message = err instanceof DocxExtractError ? err.message : "DOCX 解析失败";
			throw new CourseIngestError("parse_failed", message, { retryable: false });
		}
	}

	// Parsing needs a real file. The raw copy is the preserved original anyway;
	// a duplicate upload removes this extra copy below.
	const rawPath = await saveRawBufferAsync(
		input.l2DataDir,
		input.title ?? defaultTitle(input.fileName),
		input.data,
		format.sourceType,
		input.fileName,
	);
	const staged = await resolveContainedPathAsync(input.l2DataDir, rawPath, true);
	if (!staged) throw new CourseIngestError("parse_failed", "原件路径不可用");
	try {
		const parsed = await parseDocument(staged);
		if (!/[\p{L}\p{N}]/u.test(parsed.text)) {
			throw new CourseIngestError("empty_document", "未提取到有效文字，请上传带文字层的 PDF 或文本。");
		}
		return {
			text: parsed.text,
			pages: parsed.pages.filter((page) => page.text.trim()).map((page) => ({ pageNumber: page.pageNumber, text: page.text })),
			pageCount: parsed.pageCount,
			rawPath,
		};
	} catch (err) {
		// No manifest record exists yet, so this copy cannot be retried by id.
		// Removing it keeps a corrupt upload from accumulating orphan originals.
		await rm(staged, { force: true }).catch(() => undefined);
		throw new CourseIngestError("parse_failed", safeError(err), { retryable: false });
	}
}

// A stale manifest is insufficient for deduplication. An explicit re-upload
// must repair missing/tampered pages or a lost index without mutating history.
async function reusable(dir: string, entry: ManifestEntry): Promise<boolean> {
	if (!entry.passagePages?.length || entry.passagePages.length !== entry.passageCount || !await sourceIntact(dir, entry)) return false;
	let term: string | undefined;
	for (const path of entry.passagePages) {
		const absolute = await resolveContainedPathAsync(dir, path, true);
		if (!absolute) return false;
		const page = verifiedPassage(entry, path, await readTextAsync(absolute, ""));
		if (!page) return false;
		term ??= page.text.match(/[\p{L}\p{N}]{2,24}/u)?.[0];
	}
	if (!term) return false;
	const hits = await getL2Memory(dir).search(term, 20, { sourceIds: [entry.id] });
	return !!hits?.some(hit => hit.sourceIds.length === 1 && hit.sourceIds[0] === entry.id
		&& hit.via.includes("lexical") && indexedPassage(entry, hit) && entry.passagePages?.includes(hit.path));
}

export function ingestCourseDocument(input: IngestCourseDocumentInput): Promise<IngestCourseDocumentResult> {
	return enqueueArchive(input.l2DataDir, () => ingestLocked(input));
}

async function ingestLocked(input: IngestCourseDocumentInput): Promise<IngestCourseDocumentResult> {
	if (input.data.byteLength > MAX_UPLOAD_BYTES) {
		throw new CourseIngestError("file_too_large", "文件超过 100MB 上限");
	}
	if (!input.fileName.trim()) throw new CourseIngestError("unsupported_format", "缺少文件名");
	const format = formatOf(input.fileName.trim());
	const title = (input.title?.trim() || defaultTitle(input.fileName)).slice(0, MAX_TITLE_CHARS);

	const extracted = await extractText({ ...input, title, fileName: input.fileName.trim() }, format);
	const contentHash = contentHashOf(extracted.text);
	const manifest = await readManifestAsync(input.l2DataDir);
	// A deliberate re-upload can create a sealed source without replacing a legacy
	// source shared with another course or rewriting its historical citations.
	const uploadHash = createHash("sha256").update(input.data).digest("hex");
	for (const existing of [...manifest].reverse()) {
		if (existing.contentHash !== contentHash || existing.uploadHash !== uploadHash
			|| existing.source.identity !== input.fileName.trim() || existing.title !== title
			|| existing.sourceType !== format.sourceType || existing.status !== "indexed"
			|| !await reusable(input.l2DataDir, existing).catch(() => false)) continue;
		if (extracted.rawPath && !manifest.some(e => e.rawPath === extracted.rawPath)) {
			const staged = await resolveContainedPathAsync(input.l2DataDir, extracted.rawPath, true);
			if (staged) await rm(staged, { force: true }).catch(() => undefined);
		}
		return {
			sourceId: existing.id,
			title: existing.title,
			status: "indexed",
			duplicate: true,
			passageCount: existing.passageCount ?? existing.passagePages?.length ?? 0,
			...(existing.pageCount !== undefined ? { pageCount: existing.pageCount } : {}),
			sourceType: existing.sourceType,
		};
	}

	const id = "l2src_" + randomUUID().replaceAll("-", "");
	// Fresh uploads do not mutate incomplete or legacy sources owned by other courses.
	// Preserve the original bytes (including DOCX and text BOM). Extracted
	// markdown has a separate digest and cannot substitute for the original.
	const rawPath = extracted.rawPath ?? await saveRawBufferAsync(input.l2DataDir, title, input.data, format.sourceType, input.fileName.trim());
	const extractedPath = await convertToExtractedAsync(input.l2DataDir, title, extracted.text, format.sourceType);

	const entry: ManifestEntry = {
		id,
		title,
		sourceType: format.sourceType,
		rawPath,
		extractedPath,
		wikiPages: [],
		passagePages: [],
		tags: [],
		contentHash,
		uploadHash,
		extractedHash: passageDigest(extracted.text),
		status: "extracted",
		source: {
			origin: "user_upload",
			identity: input.fileName.trim(),
		},
		createdAt: new Date().toISOString(),
		updatedAt: new Date().toISOString(),
		...(extracted.pageCount !== undefined ? { pageCount: extracted.pageCount } : {}),
	};

	return finishIngest(input.l2DataDir, entry, extracted.text, extracted.pages, false);
}

/** Retry a failed source from its extracted text (or its preserved original). */
export function reingestSource(l2DataDir: string, sourceId: string, active?: () => Promise<boolean>): Promise<IngestCourseDocumentResult> {
	return enqueueArchive(l2DataDir, async () => {
		if (active && !await active()) throw new CourseIngestError("source_not_found", "资料关联已变化，请刷新。");
		const result = await retryLocked(l2DataDir, sourceId);
		// Indexing cannot reactivate a detached course binding.
		if (active && !await active()) throw new CourseIngestError("source_not_found", "资料关联已变化，请刷新。");
		return result;
	});
}

async function retryLocked(l2DataDir: string, sourceId: string): Promise<IngestCourseDocumentResult> {
	const manifest = await readManifestAsync(l2DataDir);
	const entry = manifest.find((candidate) => candidate.id === sourceId);
	if (!entry) throw new CourseIngestError("source_not_found", "资料来源不存在");
	if (entry.status === "indexed") {
		if (!await reusable(l2DataDir, entry).catch(() => false)) {
			throw new CourseIngestError("not_retryable", "旧版资料、缺页或索引不可用，请重新上传原文件。", { sourceId });
		}
		return {
			sourceId: entry.id,
			title: entry.title,
			status: "indexed",
			duplicate: true,
			passageCount: entry.passageCount!,
			...(entry.pageCount !== undefined ? { pageCount: entry.pageCount } : {}),
			sourceType: entry.sourceType,
		};
	}

	if (!await sourceIntact(l2DataDir, entry)) {
		throw new CourseIngestError("not_retryable", "原件或提取文本缺失、已改变或未记录指纹，请重新上传原文件。", { sourceId });
	}
	const raw = await resolveContainedPathAsync(l2DataDir, entry.rawPath, true);
	if (!raw) throw new CourseIngestError("not_retryable", "资料路径不可用", { sourceId });
	let text: string | undefined;
	let pages: Array<{ pageNumber: number; text: string }> | undefined;
	try {
		// Reconstruct PDF pages from the original. Flattened markdown would
		// silently lose the page numbers on an index retry.
		if (entry.sourceType === "pdf") {
			const parsed = await parseDocument(raw);
			text = parsed.text;
			pages = parsed.pages.filter(page => page.text.trim()).map(page => ({ pageNumber: page.pageNumber, text: page.text }));
			entry.pageCount = parsed.pageCount;
		} else if (entry.sourceType === "word") {
			text = extractDocxText(await readFile(raw));
		} else if (entry.sourceType === "text" || entry.sourceType === "markdown") {
			text = (await readTextAsync(raw)).replace(/^\uFEFF/, "").trim();
		}
	} catch (err) {
		throw new CourseIngestError("not_retryable", safeError(err), { sourceId });
	}
	if (!text) throw new CourseIngestError("not_retryable", "原始文件与提取文本均不可用，无法重试", { sourceId, retryable: false });

	if (passageDigest(text) !== entry.extractedHash) {
		throw new CourseIngestError("not_retryable", "提取内容已改变，请重新上传原文件。", { sourceId, retryable: false });
	}
	return finishIngest(l2DataDir, entry, text, pages, false);
}

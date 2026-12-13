/**
 * E5.2-B2-B3-Pilot-P1 §10 — freeze the formal dataset after human review.
 *
 * This is the P1 revision of the pilot freeze. It keeps the original rule —
 * no `gold-v1` unless every candidate-3 row has a confirmed human annotation
 * record — and closes the gaps the P1 review found:
 *
 *   - the annotation file, candidate file and output directory are arguments,
 *     so the freeze names exactly what it read;
 *   - the candidate hash is checked against the recorded value;
 *   - the confirmed rubric revisions are applied to *every* sample of the
 *     affected question, and a revision that would make a question's rubric
 *     differ between its samples is refused;
 *   - evidence quotes and explanations are taken from the annotation records,
 *     so a changed label cannot keep the candidate's old explanation;
 *   - a dataset validation error refuses the freeze — the old script wrote
 *     `gold-v1` and a `FORMAL_DATASET_FROZEN` manifest even when validation
 *     reported errors;
 *   - an existing frozen dataset is never overwritten.
 *
 * Run:
 *   node_modules/.bin/tsx scripts/e52-b2b3-gold-freeze.mts \
 *     --candidate docs/e5/E5.2-B2-B3-R2/assets/dataset/candidate-3.jsonl \
 *     --annotations docs/e5/E5.2-B2-B3-Pilot-P1/assets/annotations/annotation-records.jsonl \
 *     --rubric-revisions docs/e5/E5.2-B2-B3-Pilot-P1/assets/dataset/rubric-revisions.json \
 *     --out docs/e5/E5.2-B2-B3-Pilot-P1/assets/dataset
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { validateDataset, type DatasetSample } from "./b2b3/dataset-validation.js";
import { sha256 } from "./b2b3/hash.js";
import { LABELS } from "./b2b3/metrics.js";

const ROOT = resolve(process.cwd());
const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
};

const OUT = resolve(argValue("--out") ?? join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot", "assets", "dataset"));
const CANDIDATE = resolve(argValue("--candidate") ?? join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset", "candidate-3.jsonl"));
const RECORDS = resolve(argValue("--annotations") ?? join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "annotations", "annotation-records.jsonl"));
const REVISIONS = argValue("--rubric-revisions");
const EXPECTED_CANDIDATE_SHA256 = argValue("--expected-candidate-sha256");
const DATASET_VERSION = argValue("--dataset-version") ?? "gold-v1";
/** Only a deliberate `--replace` may overwrite a frozen set; P1 never passes it. */
const REPLACE = args.includes("--replace");

interface AnnotationRecord {
	blind_id?: string;
	case_id: string;
	final_label: string | null;
	final_ordinary_result?: string | null;
	status: string;
	reviewer_type?: string;
	reviewer_id?: string | null;
	label_source?: string | null;
	annotation_reason?: string | null;
	gold_evidence?: string[];
	gold_explanation?: string;
	case_attributes?: string[];
	ambiguity?: boolean;
	hint_context?: string | null;
}

interface RubricRevision {
	question_id: string;
	criterion_id: string;
	before: { description: string; weight: number };
	after: { description: string; weight: number };
	affected_cases: string[];
	reason: string;
	confirmation_source: string;
}

interface FreezeReport {
	ok: boolean;
	reasons: string[];
	human_annotation_status: string;
	sample_count: number;
	distribution: Record<string, number>;
}

const ORDINARY_RESULTS = ["correct", "partial", "incorrect"] as const;

function readJsonl<T>(raw: string): T[] {
	return raw.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as T);
}

async function main(): Promise<void> {
	const candidateRaw = await readFile(CANDIDATE, "utf-8");
	const samples = readJsonl<DatasetSample>(candidateRaw);
	const recordsRaw = await readFile(RECORDS, "utf-8").catch(() => "");
	const records = readJsonl<AnnotationRecord>(recordsRaw);
	const revisionsRaw = REVISIONS ? await readFile(REVISIONS, "utf-8").catch(() => "") : "";
	const revisions = revisionsRaw ? (JSON.parse(revisionsRaw) as { revisions: RubricRevision[] }).revisions : [];

	const reasons: string[] = [];
	const warnings: string[] = [];

	// --- candidate identity -----------------------------------------------------
	const candidateSha = sha256(candidateRaw);
	if (EXPECTED_CANDIDATE_SHA256 && candidateSha !== EXPECTED_CANDIDATE_SHA256) {
		reasons.push(`candidate hash ${candidateSha} does not match the expected ${EXPECTED_CANDIDATE_SHA256}`);
	}

	// --- annotation records -----------------------------------------------------
	const byCase = new Map<string, AnnotationRecord>();
	for (const record of records) {
		if (byCase.has(record.case_id)) reasons.push(`duplicate annotation record: ${record.case_id}`);
		byCase.set(record.case_id, record);
	}
	const missing = samples.filter((sample) => !byCase.has(sample.case_id));
	if (missing.length > 0) reasons.push(`${missing.length} samples have no human annotation record`);
	const unknown = [...byCase.keys()].filter((id) => !samples.some((sample) => sample.case_id === id));
	if (unknown.length > 0) reasons.push(`${unknown.length} annotation records name unknown case ids`);

	for (const sample of samples) {
		const record = byCase.get(sample.case_id);
		if (!record) continue;
		if (record.status !== "confirmed") reasons.push(`${sample.case_id}: status is ${record.status}`);
		if (record.reviewer_type !== "human") reasons.push(`${sample.case_id}: reviewer_type is ${record.reviewer_type ?? "missing"}`);
		if (!record.reviewer_id || record.reviewer_id.trim().length === 0) reasons.push(`${sample.case_id}: reviewer_id missing`);
		if (record.label_source === "PILOT_REFERENCE_LABEL") reasons.push(`${sample.case_id}: pilot reference label in a formal record`);
		if (!record.final_label || !(LABELS as readonly string[]).includes(record.final_label)) {
			reasons.push(`${sample.case_id}: final_label is not a legal diagnosis label`);
		}
		if (!record.final_ordinary_result || !(ORDINARY_RESULTS as readonly string[]).includes(record.final_ordinary_result)) {
			reasons.push(`${sample.case_id}: final_ordinary_result is not a legal ordinary result`);
		}
		// An annotation must not be silently re-decided by the freeze: the record's
		// own evidence has to be present in the answer it is quoted from.
		for (const quote of record.gold_evidence ?? []) {
			if (!quote.trim()) reasons.push(`${sample.case_id}: empty evidence quote`);
			else if (!sample.student_answer.includes(quote)) reasons.push(`${sample.case_id}: evidence quote not found in answer: ${quote}`);
		}
		if (record.gold_explanation !== undefined && !record.gold_explanation.trim()) {
			reasons.push(`${sample.case_id}: empty gold_explanation`);
		}
	}

	// --- rubric revisions -------------------------------------------------------
	// Every revision must target a real criterion and be applied to every sample
	// of its question; the resulting rubric must stay identical across samples.
	const rubricByCase = new Map<string, Array<{ criterion_id: string; description: string; weight: number }>>();
	for (const sample of samples) {
		rubricByCase.set(sample.case_id, sample.ordinary_rubric.map((item) => ({ ...item })));
	}
	const revisionByQuestionCriterion = new Map<string, RubricRevision>();
	for (const revision of revisions) {
		const key = `${revision.question_id}\u0000${revision.criterion_id}`;
		if (revisionByQuestionCriterion.has(key)) reasons.push(`duplicate rubric revision: ${revision.question_id}/${revision.criterion_id}`);
		revisionByQuestionCriterion.set(key, revision);
		const questionSamples = samples.filter((sample) => sample.question_id === revision.question_id);
		if (questionSamples.length === 0) {
			reasons.push(`rubric revision names unknown question ${revision.question_id}`);
			continue;
		}
		const affected = new Set(revision.affected_cases);
		const missingAffected = questionSamples.filter((sample) => !affected.has(sample.case_id));
		if (missingAffected.length > 0) {
			reasons.push(`rubric revision ${revision.question_id}/${revision.criterion_id} does not name ${missingAffected.length} of the question's samples`);
		}
		for (const sample of questionSamples) {
			const rubric = rubricByCase.get(sample.case_id)!;
			const criterion = rubric.find((item) => item.criterion_id === revision.criterion_id);
			if (!criterion) {
				reasons.push(`${sample.case_id}: revision names criterion ${revision.criterion_id} not present in the rubric`);
				continue;
			}
			// `before` names only the fields a revision may touch; the id is the key.
			if (criterion.description !== revision.before.description || criterion.weight !== revision.before.weight) {
				reasons.push(`${sample.case_id}: revision's "before" does not match the candidate rubric`);
			}
			criterion.description = revision.after.description;
			criterion.weight = revision.after.weight;
		}
	}

	// --- assemble the frozen rows ----------------------------------------------
	const goldRows = samples.map((sample) => {
		const record = byCase.get(sample.case_id);
		return {
			...sample,
			ordinary_rubric: rubricByCase.get(sample.case_id)!,
			gold_diagnosis: record?.final_label ?? null,
			gold_ordinary_result: record?.final_ordinary_result ?? null,
			candidate_diagnosis: sample.gold_diagnosis,
			candidate_ordinary_result: sample.gold_ordinary_result,
			...(record?.gold_evidence === undefined ? {} : { gold_evidence: record.gold_evidence }),
			...(record?.gold_explanation === undefined ? {} : { gold_explanation: record.gold_explanation }),
			...(record?.case_attributes === undefined ? {} : { case_attributes: record.case_attributes }),
			...(record?.ambiguity === undefined ? {} : { ambiguity: record.ambiguity }),
			...(record?.hint_context === undefined ? {} : { hint_context: record.hint_context }),
			annotation_status: "confirmed",
			label_source: "HUMAN_ANNOTATION_CONFIRMED",
			reviewer_id: record?.reviewer_id ?? null,
			blind_id: record?.blind_id ?? null,
			annotation_reason: record?.annotation_reason ?? null,
		};
	});

	// --- full dataset validation ------------------------------------------------
	const validation = validateDataset(goldRows as unknown as DatasetSample[]);
	if (validation.errors.length > 0) {
		reasons.push(`dataset validation failed with ${validation.errors.length} error(s)`);
	}
	warnings.push(...validation.warnings);

	// --- accept only when every hard check passes -------------------------------
	const report: FreezeReport = {
		ok: reasons.length === 0,
		reasons,
		human_annotation_status: reasons.length === 0 ? "HUMAN_ANNOTATION_CONFIRMED" : "HUMAN_ANNOTATION_PENDING",
		sample_count: samples.length,
		distribution: Object.fromEntries(LABELS.map((label) => [label, 0])),
	};
	await mkdir(OUT, { recursive: true });
	if (!report.ok) {
		await writeFile(join(OUT, "gold-freeze-refused.json"), JSON.stringify({
			...report,
			candidate_sha256: candidateSha,
			records_sha256: sha256(recordsRaw),
			revisions_sha256: revisionsRaw ? sha256(revisionsRaw) : null,
			validation_errors: validation.errors,
			at: new Date().toISOString(),
		}, null, 2) + "\n", "utf-8");
		console.log(JSON.stringify({ ok: false, reasons: reasons.slice(0, 10), total: reasons.length }, null, 2));
		process.exit(1);
	}

	// --- never overwrite a frozen set -------------------------------------------
	const existing = await readFile(join(OUT, `${DATASET_VERSION}.jsonl`), "utf-8").catch(() => undefined);
	if (existing !== undefined && !REPLACE) {
		await writeFile(join(OUT, "gold-freeze-refused.json"), JSON.stringify({
			ok: false,
			reasons: [`${DATASET_VERSION}.jsonl already exists; a frozen dataset is never overwritten`],
			candidate_sha256: candidateSha,
			at: new Date().toISOString(),
		}, null, 2) + "\n", "utf-8");
		console.log(JSON.stringify({ ok: false, reasons: ["frozen dataset already exists"] }, null, 2));
		process.exit(1);
	}

	for (const row of goldRows) {
		report.distribution[row.gold_diagnosis as string] = (report.distribution[row.gold_diagnosis as string] ?? 0) + 1;
	}
	const goldRaw = goldRows.map((row) => JSON.stringify(row)).join("\n") + "\n";
	const reviewers = [...new Set(records.map((record) => record.reviewer_id))].filter(Boolean);
	const domains = [...new Set(goldRows.map((row) => row.domain))];
	const hintAssisted = goldRows.filter((row) => row.case_attributes.includes("hint_assisted")).length;
	const annotationMethod = [...new Set(records.map((record) => (record as AnnotationRecord & { annotation_method?: string }).annotation_method))].filter(Boolean);

	const manifest = {
		dataset_version: DATASET_VERSION,
		candidate: {
			path: "docs/e5/E5.2-B2-B3-R2/assets/dataset/candidate-3.jsonl",
			dataset_sha256: candidateSha,
		},
		formal_dataset_sha256: sha256(goldRaw),
		annotation_records_sha256: sha256(recordsRaw),
		rubric_revisions_sha256: revisionsRaw ? sha256(revisionsRaw) : null,
		sample_count: goldRows.length,
		question_count: new Set(goldRows.map((row) => row.question_id)).size,
		target_count: new Set(goldRows.map((row) => row.target_id)).size,
		domain_count: domains.length,
		domains,
		diagnosis_distribution: report.distribution,
		ordinary_distribution: Object.fromEntries(["correct", "partial", "incorrect"].map((label) => [
			label, goldRows.filter((row) => row.gold_ordinary_result === label).length,
		])),
		label_changes: {
			ordinary: goldRows.filter((row) => row.candidate_ordinary_result !== row.gold_ordinary_result).length,
			diagnosis: goldRows.filter((row) => row.candidate_diagnosis !== row.gold_diagnosis).length,
			cases: goldRows.filter((row) => row.candidate_diagnosis !== row.gold_diagnosis || row.candidate_ordinary_result !== row.gold_ordinary_result).map((row) => row.case_id),
		},
		annotation_method: annotationMethod[0] ?? null,
		annotation_limitation: reviewers.length === 1 ? "single_annotator" : null,
		reviewer_ids: reviewers,
		hint_assisted_count: hintAssisted,
		rubric_revision_count: revisions.length,
		validation_errors: validation.errors,
		validation_warnings: validation.warnings,
		attribute_counts: validation.attribute_counts,
		freeze_timestamp: new Date().toISOString(),
		status: "FORMAL_DATASET_FROZEN",
	};

	await writeFile(join(OUT, `${DATASET_VERSION}.jsonl`), goldRaw, "utf-8");
	await writeFile(join(OUT, `${DATASET_VERSION}-manifest.json`), JSON.stringify(manifest, null, 2) + "\n", "utf-8");
	await writeFile(join(OUT, `${DATASET_VERSION}.sha256`), `${manifest.formal_dataset_sha256}  ${DATASET_VERSION}.jsonl\n`, "utf-8");
	await writeFile(join(OUT, "dataset-validation.json"), JSON.stringify({
		generated_at: new Date().toISOString(),
		dataset_version: DATASET_VERSION,
		dataset_sha256: manifest.formal_dataset_sha256,
		...validation,
	}, null, 2) + "\n", "utf-8");
	console.log(JSON.stringify({
		ok: true,
		dataset_sha256: manifest.formal_dataset_sha256,
		distribution: report.distribution,
		ordinary: manifest.ordinary_distribution,
		warnings: validation.warnings.length,
	}, null, 2));
}

await main();

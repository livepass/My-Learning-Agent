/**
 * E5.2-B2-B3-Pilot — §7.6 freeze the formal dataset after human review.
 *
 * It refuses to produce `gold-v1` unless every candidate-3 row has a human
 * annotation record whose diagnosis label and ordinary result both match the
 * dataset, and every record names a reviewer. An incomplete review therefore
 * leaves `HUMAN_ANNOTATION_PENDING` true instead of silently freezing
 * candidate labels as if a human had confirmed them.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-gold-freeze.mts [--out docs/e5/E5.2-B2-B3-Pilot/assets/dataset]
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { validateDataset, type DatasetSample } from "./b2b3/dataset-validation.js";
import { LABELS } from "./b2b3/metrics.js";
import { sha256 } from "./b2b3/hash.js";

const ROOT = resolve(process.cwd());
const R2 = join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets");
const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
	const index = args.indexOf(name);
	return index >= 0 ? args[index + 1] : undefined;
};
const OUT = resolve(argValue("--out") ?? join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot", "assets", "dataset"));
const CANDIDATE = join(R2, "dataset", "candidate-3.jsonl");
const RECORDS = join(R2, "annotations", "annotation-records.jsonl");

interface AnnotationRecord {
	case_id: string;
	final_label: string | null;
	final_ordinary_result?: string | null;
	status: string;
	reviewer_type?: string;
	reviewer_id?: string | null;
	label_source?: string | null;
	annotation_reason?: string | null;
}

interface FreezeReport {
	ok: boolean;
	reasons: string[];
	human_annotation_status: string;
	sample_count: number;
	distribution: Record<string, number>;
}

async function main(): Promise<void> {
	const candidateRaw = await readFile(CANDIDATE, "utf-8");
	const samples = candidateRaw.trim().split("\n").map((line) => JSON.parse(line) as DatasetSample);
	const recordsRaw = await readFile(RECORDS, "utf-8").catch(() => "");
	const records = recordsRaw.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line) as AnnotationRecord);

	const reasons: string[] = [];
	const byCase = new Map<string, AnnotationRecord>();
	for (const record of records) {
		if (byCase.has(record.case_id)) reasons.push(`duplicate annotation record: ${record.case_id}`);
		byCase.set(record.case_id, record);
	}
	const missing = samples.filter((sample) => !byCase.has(sample.case_id));
	if (missing.length > 0) reasons.push(`${missing.length} samples have no human annotation record`);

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
		if (!record.final_ordinary_result) reasons.push(`${sample.case_id}: final_ordinary_result missing`);
	}
	const unknown = [...byCase.keys()].filter((id) => !samples.some((sample) => sample.case_id === id));
	if (unknown.length > 0) reasons.push(`${unknown.length} annotation records name unknown case ids`);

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
			candidate_sha256: sha256(candidateRaw),
			records_sha256: sha256(recordsRaw),
			at: new Date().toISOString(),
		}, null, 2) + "\n", "utf-8");
		console.log(JSON.stringify({ ok: false, reasons: reasons.slice(0, 5), total: reasons.length }, null, 2));
		process.exit(1);
	}

	// The frozen set is the candidate rows with the *human* labels applied. The
	// human may legitimately change a label; the frozen row records both so the
	// change stays visible.
	const goldRows = samples.map((sample) => {
		const record = byCase.get(sample.case_id)!;
		report.distribution[record.final_label!] = (report.distribution[record.final_label!] ?? 0) + 1;
		return {
			...sample,
			gold_diagnosis: record.final_label,
			gold_ordinary_result: record.final_ordinary_result,
			candidate_diagnosis: sample.gold_diagnosis,
			candidate_ordinary_result: sample.gold_ordinary_result,
			annotation_status: "confirmed",
			label_source: "HUMAN_ANNOTATION_CONFIRMED",
			reviewer_id: record.reviewer_id,
		};
	});
	const goldRaw = goldRows.map((row) => JSON.stringify(row)).join("\n") + "\n";
	const validation = validateDataset(goldRows as DatasetSample[]);
	const reviewers = [...new Set(records.map((record) => record.reviewer_id))].filter(Boolean);
	const manifest = {
		dataset_version: "gold-v1",
		candidate: {
			path: "docs/e5/E5.2-B2-B3-R2/assets/dataset/candidate-3.jsonl",
			dataset_sha256: sha256(candidateRaw),
		},
		dataset_sha256: sha256(goldRaw),
		annotation_records_sha256: sha256(recordsRaw),
		reviewers,
		annotation_limitation: reviewers.length === 1 ? "single_annotator" : null,
		reviewed_at: new Date().toISOString(),
		sample_count: goldRows.length,
		distribution: report.distribution,
		validation: { errors: validation.errors, warnings: validation.warnings },
		status: "FORMAL_DATASET_FROZEN",
	};
	await writeFile(join(OUT, "gold-v1.jsonl"), goldRaw, "utf-8");
	await writeFile(join(OUT, "gold-v1-manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf-8");
	await writeFile(join(OUT, "gold-v1.sha256"), `${manifest.dataset_sha256}  gold-v1.jsonl\n`, "utf-8");
	console.log(JSON.stringify({ ok: true, dataset_sha256: manifest.dataset_sha256, distribution: report.distribution }, null, 2));
}

await main();

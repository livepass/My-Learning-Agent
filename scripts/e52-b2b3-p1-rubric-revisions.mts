/**
 * E5.2-B2-B3-Pilot-P1 §7.1 — the frozen rubric revisions.
 *
 * Q_PY_04's `c_method` accepted only "deepcopy". S32's confirmed answer
 * `[[x for x in row] for row in data]` is an equivalent way to get a copy that
 * cannot affect the original for the two-level integer list the question
 * gives, and the owner confirmed it as `correct`. The criterion is widened
 * accordingly — same id, same weight, same question, applied to all four
 * samples of Q_PY_04 in every arm.
 *
 * `before` is read from candidate-3 rather than retyped, so the freeze can
 * verify the revision still matches the file it claims to revise. §7.2's
 * Q_PY_02 note is recorded as an interpretation boundary, not a rubric change.
 *
 * Run: node_modules/.bin/tsx scripts/e52-b2b3-p1-rubric-revisions.mts
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import type { DatasetSample } from "./b2b3/dataset-validation.js";
import { sha256 } from "./b2b3/hash.js";

const ROOT = resolve(process.cwd());
const CANDIDATE = join(ROOT, "docs", "e5", "E5.2-B2-B3-R2", "assets", "dataset", "candidate-3.jsonl");
const OUT = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets", "dataset");

const CLARIFIED = "给出 deepcopy，或对题目给定的两层整数列表能够实现互不影响的等价复制方法";

async function main(): Promise<void> {
	const raw = await readFile(CANDIDATE, "utf-8");
	const samples = raw.trim().split("\n").map((line) => JSON.parse(line) as DatasetSample);

	const affected = samples.filter((sample) => sample.question_id === "Q_PY_04");
	if (affected.length !== 4) throw new Error(`Q_PY_04 has ${affected.length} samples, expected 4`);
	const first = affected[0]!;
	const criterion = first.ordinary_rubric.find((item) => item.criterion_id === "c_method");
	if (!criterion) throw new Error("Q_PY_04 has no c_method criterion");

	// The revision must be identical for every sample of the question, and the
	// "before" text must be the one the candidate actually holds.
	for (const sample of affected) {
		const item = sample.ordinary_rubric.find((entry) => entry.criterion_id === "c_method");
		if (!item) throw new Error(`${sample.case_id}: missing c_method`);
		if (item.description !== criterion.description || item.weight !== criterion.weight) {
			throw new Error(`${sample.case_id}: c_method differs from ${first.case_id}`);
		}
	}

	const document = {
		revision_version: "p1-v1",
		candidate_dataset: "docs/e5/E5.2-B2-B3-R2/assets/dataset/candidate-3.jsonl",
		candidate_dataset_sha256: sha256(raw),
		applies_to_arms: ["E0", "E1", "E2"],
		revisions: [{
			question_id: "Q_PY_04",
			criterion_id: "c_method",
			before: { description: criterion.description, weight: criterion.weight },
			after: { description: CLARIFIED, weight: criterion.weight },
			affected_cases: affected.map((sample) => sample.case_id),
			reason: "S32 给出 [[x for x in row] for row in data]，对题目给定的两层整数列表能实现互不影响；用户已确认普通评分为 correct。原 rubric 只接受 deepcopy，需澄清为等价方法。",
			confirmation_source: "project_owner（第 4.2 节 Q_PY_04 / S32 确认理由）",
		}],
		interpretation_notes: [{
			question_id: "Q_PY_02",
			case_id: "M_PY_01-Q_PY_02-A01",
			note: "S31 给出的 x[:] 对普通（非嵌套）列表是合理复制方法，维持 correct / correct_understanding。题目未明确限定对象类型，产生适用范围的歧义；浅拷贝不得解释为对所有嵌套对象都能产生完全独立副本。仅记录解释边界，不改变原题内容。",
			changes_rubric: false,
		}],
		frozen_at: new Date().toISOString(),
	};

	await mkdir(OUT, { recursive: true });
	const text = JSON.stringify(document, null, 2) + "\n";
	await writeFile(join(OUT, "rubric-revisions.json"), text, "utf-8");
	console.log(JSON.stringify({ ok: true, revisions: document.revisions.length, sha256: sha256(text) }, null, 2));
}

await main();

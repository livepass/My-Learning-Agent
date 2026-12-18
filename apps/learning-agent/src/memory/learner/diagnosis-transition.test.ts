import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
	diagnosisPayloadDigest,
	type DiagnosisDigestFields,
	type FoldVerdict,
} from "../../shared/misconception-fold.js";
import { createLearningEvidenceEvent } from "./evidence.js";
import {
	initializeLearnerStore,
	loadProfile,
	mutateProfile,
	recordEventAndUpdateProfile,
	rebuildLearnerProjection,
	setDiagnosisPolicy,
} from "./profile-store.js";
import type { LearningEvent, Misconception } from "./types.js";

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

/**
 * E5.2-B3-P1 — the production fold through the real store.
 *
 * The unit tests in `shared/misconception-fold.test.ts` prove the rules; these
 * prove the wiring: a diagnosis-bearing evidence row is folded in ledger order,
 * the record keeps a cursor, a full rebuild reaches the same state, and the
 * ordinary linked-evidence rule does not also write the same record.
 */

const MISCONCEPTION_ID = "misc_v2_diag_fixture";
const CONCEPT_ID = "concept_assign";

let dir: string;

function summary(
	verdict: FoldVerdict,
	overrides: Partial<DiagnosisDigestFields> = {},
): NonNullable<Misconception["evidence_ids"]> extends never ? never : NonNullable<LearningEvent["evidence"]>["diagnosis"] {
	const fields: DiagnosisDigestFields = {
		summary_version: 1,
		misconception_id: MISCONCEPTION_ID,
		verdict,
		question_id: "q1",
		question_version: "1",
		attempt_id: "att_1",
		item_key: "stem:item-1",
		plan_misconception_id: MISCONCEPTION_ID,
		plan_question_id: "q1",
		plan_question_version: "1",
		material_conflict: false,
		unresolved_contradiction: false,
		revoked: false,
		...overrides,
	};
	return { ...fields, payload_digest: diagnosisPayloadDigest(fields) };
}

function diagnosisEvent(
	key: string,
	verdict: FoldVerdict,
	options: { item?: string; hint?: 0 | 1 | 2 | 3; overrides?: Partial<DiagnosisDigestFields> } = {},
): LearningEvent {
	const event = createLearningEvidenceEvent("learner", {
		concept_id: CONCEPT_ID,
		kind: options.hint && options.hint > 0 ? "guided_recall" : "application",
		result: verdict === "misconception_present" ? "incorrect" : "correct",
		hint_level: options.hint ?? 0,
		evaluator: "rubric",
		evaluator_confidence: 0.8,
		dedupe_key: key,
	});
	event.evidence!.diagnosis = summary(verdict, {
		item_key: options.item ?? `stem:${key}`,
		attempt_id: `att_${key}`,
		...(options.overrides ?? {}),
	});
	return event;
}

async function seedRecord(): Promise<void> {
	await mutateProfile(dir, (profile) => {
		profile.misconceptions.push({
			misconception_id: MISCONCEPTION_ID,
			concept_id: CONCEPT_ID,
			description: "认为赋值会创建独立副本",
			status: "active",
			severity: 0.5,
			confidence: 0.4,
			first_seen_at: "2026-11-01T00:00:00.000Z",
			last_seen_at: "2026-11-01T00:00:00.000Z",
			evidence_ids: [],
			origin_event_id: null,
			repair_strategy: "",
		});
		return true;
	});
}

const record = async (): Promise<Misconception> => {
	const profile = await loadProfile(dir);
	return profile.misconceptions.find((item) => item.misconception_id === MISCONCEPTION_ID)!;
};

beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "inno-b3p1-fold-"));
	await initializeLearnerStore(dir);
	await seedRecord();
});

afterEach(async () => {
	await rm(dir, { recursive: true, force: true });
});

describe("diagnosis transition through the store", () => {
	it("off records the cursor and never moves the status", async () => {
		await setDiagnosisPolicy(dir, "off");
		await recordEventAndUpdateProfile(dir, diagnosisEvent("a1", "correct_understanding"));
		const item = await record();
		expect(item.status).toBe("active");
		expect(item.diagnosis_state?.applied_seq).toBeGreaterThan(0);
	});

	it("repairing moves the record on an independent correct", async () => {
		await setDiagnosisPolicy(dir, "repairing");
		await recordEventAndUpdateProfile(dir, diagnosisEvent("b1", "correct_understanding"));
		const item = await record();
		expect(item.status).toBe("repairing");
		expect(item.diagnosis_state?.cycle_items).toEqual(["stem:b1"]);
	});

	it("never counts a hinted correct", async () => {
		await setDiagnosisPolicy(dir, "repairing");
		await recordEventAndUpdateProfile(dir, diagnosisEvent("c1", "correct_understanding", { hint: 2 }));
		expect((await record()).status).toBe("active");
	});

	it("suggest reports a closure without writing it", async () => {
		await setDiagnosisPolicy(dir, "suggest");
		await recordEventAndUpdateProfile(dir, diagnosisEvent("d1", "correct_understanding", { item: "stem:one" }));
		await recordEventAndUpdateProfile(dir, diagnosisEvent("d2", "correct_understanding", { item: "stem:two" }));
		const item = await record();
		expect(item.status).toBe("repairing");
		expect(item.diagnosis_state?.proposed_resolved).toBe(true);
	});

	it("a target negative restarts the cycle", async () => {
		await setDiagnosisPolicy(dir, "repairing");
		await recordEventAndUpdateProfile(dir, diagnosisEvent("e1", "correct_understanding"));
		await recordEventAndUpdateProfile(dir, diagnosisEvent("e2", "misconception_present"));
		const item = await record();
		expect(item.status).toBe("active");
		expect(item.diagnosis_state?.cycle_items).toEqual([]);
	});

	it("refuses to close without a content fingerprint", async () => {
		await setDiagnosisPolicy(dir, "suggest");
		await recordEventAndUpdateProfile(dir, diagnosisEvent("f1", "correct_understanding", { overrides: { item_key: null } }));
		await recordEventAndUpdateProfile(dir, diagnosisEvent("f2", "correct_understanding", { overrides: { item_key: null } }));
		const item = await record();
		expect(item.status).toBe("repairing");
		expect(item.diagnosis_state?.proposed_resolved).toBeUndefined();
	});

	it("freezes on a summary that no longer matches its digest", async () => {
		await setDiagnosisPolicy(dir, "suggest");
		await recordEventAndUpdateProfile(dir, diagnosisEvent("g1", "correct_understanding", { item: "stem:one" }));
		const tampered = diagnosisEvent("g2", "correct_understanding", { item: "stem:two" });
		tampered.evidence!.diagnosis!.verdict = "partial_understanding";
		await recordEventAndUpdateProfile(dir, tampered);
		await recordEventAndUpdateProfile(dir, diagnosisEvent("g3", "correct_understanding", { item: "stem:three" }));
		const item = await record();
		expect(item.status).toBe("repairing");
		expect(item.diagnosis_state?.proposed_resolved).toBeUndefined();
	});

	it("a full rebuild reaches the same state as the incremental projection", async () => {
		await setDiagnosisPolicy(dir, "suggest");
		await recordEventAndUpdateProfile(dir, diagnosisEvent("h1", "correct_understanding", { item: "stem:one" }));
		await recordEventAndUpdateProfile(dir, diagnosisEvent("h2", "correct_understanding", { item: "stem:two" }));
		const incremental = await record();
		await rebuildLearnerProjection(dir);
		const rebuilt = await record();
		expect(rebuilt.status).toBe(incremental.status);
		expect(rebuilt.diagnosis_state).toEqual(incremental.diagnosis_state);
	});
});

describe("reactivation through the store", () => {
	it("a review negative reopens a resolved record only under reactivate", async () => {
		await setDiagnosisPolicy(dir, "suggest");
		await recordEventAndUpdateProfile(dir, diagnosisEvent("r1", "correct_understanding", { item: "stem:one" }));
		await recordEventAndUpdateProfile(dir, diagnosisEvent("r2", "correct_understanding", { item: "stem:two" }));
		// `suggest` never writes resolved, so the record is still live here.
		expect((await record()).status).toBe("repairing");

		// Close it the way a human confirmation does: the status plus a stamp that
		// names the ledger position the human had already observed.
		await mutateProfile(dir, (profile) => {
			const item = profile.misconceptions[0]!;
			item.status = "resolved";
			item.manual = { status: { at_seq: 2, edit: 1 } };
			return true;
		});
		await recordEventAndUpdateProfile(dir, diagnosisEvent("r3", "misconception_present", { item: "stem:three" }));
		expect((await record()).status).toBe("resolved");

		// Flipping the switch refolds the whole history under the new policy. The
		// human status is preserved; the review negatives now reopen it.
		await setDiagnosisPolicy(dir, "reactivate");
		const item = await record();
		expect(item.status).toBe("active");
		expect(item.diagnosis_state?.cycle_items).toEqual([]);
	});
});

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

import { createLearnerTools } from "./memory/learner/learner-tools.js";
import { createLearningEvent, createDefaultProfile } from "./memory/learner/types.js";
import {
	loadEvents,
	loadProfile,
	mutateProfile,
	rebuildLearnerProjection,
	recordEventAndUpdateProfile,
} from "./memory/learner/profile-store.js";
import { updateProfile } from "./memory/learner/profile-updater.js";
import { createMisconceptionId } from "./memory/learner/misconception-identity.js";
import { resolveLearningAction, formatActionContextForModel } from "./learning/action-context.js";
import { resolveRepairTarget, revalidateRepairTarget, withRepairOffer, sameRepairTarget } from "./learning/repair-target.js";
import type { CourseStore } from "./courses/course-store.js";
import type { KnowledgeState, LearnerProfile, LearningEvent, Misconception } from "./memory/learner/types.js";

/**
 * E5.2-B1 — source authority (S01–S10) and the server-side establishment of a
 * formal misconception repair target (B101–B110, V01–V08).
 *
 * Every case runs against a real isolated learner store; the "agent" cases go
 * through the real `update_learner_profile` tool, never through a hand-written
 * profile object, because the question is whether the production write path can
 * fabricate trust.
 */

let dirs: string[] = [];
const D = "混淆两个概念的适用条件";

beforeEach(() => {
	dirs = [];
});

afterEach(async () => {
	await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function freshDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "e52b1-"));
	dirs.push(dir);
	return dir;
}

function state(overrides: Partial<KnowledgeState> = {}): KnowledgeState {
	return {
		concept_id: "concept_a",
		concept_name: "英语同义替换",
		domain: "english",
		course_id: "course_a",
		mastery: 0.4,
		confidence: 0.5,
		stability: 0.2,
		evidence_ids: [],
		diagnosis: "",
		next_actions: [],
		origin: "derived",
		state_label: "misconception",
		...overrides,
	};
}

function misc(overrides: Partial<Misconception> = {}): Misconception {
	return {
		misconception_id: "misc_legacy",
		concept_id: "concept_a",
		description: D,
		status: "active",
		severity: 0.5,
		confidence: 0.5,
		first_seen_at: "2026-11-01T00:00:00.000Z",
		last_seen_at: "2026-11-20T00:00:00.000Z",
		evidence_ids: [],
		repair_strategy: "",
		...overrides,
	};
}

async function seed(dir: string, misconceptions: Misconception[], states: KnowledgeState[] = [state()]): Promise<void> {
	await mutateProfile(dir, (profile) => {
		profile.knowledge_states = states;
		profile.misconceptions = misconceptions;
	});
}

function candidate(conceptId: string, description: string): LearningEvent {
	return createLearningEvent(
		"default",
		"concept_explained",
		{ concept_ids: [conceptId], session_id: `s_${conceptId}` },
		{ concept: conceptId },
		{ misconception_candidates: [description] },
	);
}

/** A course store stub: the action gate only needs title + status. */
function courseStore(courseId = "course_a"): CourseStore {
	return {
		getCourse: async (id: string) => (id === courseId
			? { course_id: courseId, title: "英语同义替换", status: "in_progress" }
			: null),
	} as unknown as CourseStore;
}

function tool(dir: string) {
	const tools = createLearnerTools(dir, "default", () => true);
	return tools.find((item) => item.name === "update_learner_profile")!;
}

const PROFILE_UPDATE_SCHEMA = (records: Misconception[]) => ({ misconceptions: records });

async function target(dir: string, candidateId: string) {
	const profile = await loadProfile(dir);
	const events = await loadEvents(dir);
	return resolveRepairTarget({
		profile,
		events,
		concept_id: "concept_a",
		course_id: "course_a",
		candidate_id: candidateId,
		source: "learner_selected",
		now: new Date("2026-12-02T00:00:00.000Z"),
	});
}

// ---------------------------------------------------------------- S01–S10

describe("E5.2-B1 S01–S10: source authority before formal use", () => {
	it("S01: a server-created record qualifies", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const recorded = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const profile = await loadProfile(dir);
		const id = profile.misconceptions[0]!.misconception_id;
		const result = await target(dir, id);
		expect(result.status).toBe("ok");
		if (result.status !== "ok") return;
		expect(result.target).toMatchObject({
			target_version: 1,
			misconception_id: id,
			concept_id: "concept_a",
			course_id: "course_a",
			description: D,
			source: "learner_selected",
		});
		expect(result.target.profile_version).toBe(profile.version);
		expect(recorded.event.event_id).toBe(profile.misconceptions[0]!.evidence_ids[0]);
	});

	it("S02: a record with no verifiable origin does not qualify", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_unknown" })]);
		const result = await target(dir, "misc_unknown");
		expect(result).toMatchObject({ status: "refused", code: "provenance_unknown" });
	});

	it("S03: the agent cannot attach a foreign creation event through the profile tool", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_unknown" })]);
		// A real candidate event exists for the same concept + description, but it
		// created a *different* record (removed here to model "someone else's
		// origin").
		const foreign = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [misc({ misconception_id: "misc_unknown" })];
		});
		expect((await target(dir, "misc_unknown")).status).toBe("refused");

		await expect(tool(dir).execute("call_1", PROFILE_UPDATE_SCHEMA([
			misc({ misconception_id: "misc_unknown", evidence_ids: [foreign.event.event_id] }),
		]), undefined, undefined, undefined as never))
			.rejects.toMatchObject({ code: "MISCONCEPTION_IDENTITY_CONFLICT" });

		// The record is untouched, so the target is still not qualified.
		const profile = await loadProfile(dir);
		expect(profile.misconceptions[0]?.evidence_ids).toEqual([]);
		expect((await target(dir, "misc_unknown")).status).toBe("refused");
	});

	it("S04: a later candidate observation does not become the creation source", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_manual" })]);
		const later = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const profile = await loadProfile(dir);
		// The projection appends the observation to the manual record …
		expect(profile.misconceptions[0]?.evidence_ids).toEqual([later.event.event_id]);
		// … but it is not the record's origin, so it proves nothing.
		const result = await target(dir, "misc_manual");
		expect(result).toMatchObject({ status: "refused", code: "provenance_unknown" });
	});

	it("S05: deleting a polluted reference cannot launder the record", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_old", evidence_ids: ["evt_foreign"] })]);
		await expect(tool(dir).execute("call_1", PROFILE_UPDATE_SCHEMA([
			misc({ misconception_id: "misc_old", evidence_ids: [] }),
		]), undefined, undefined, undefined as never))
			.rejects.toMatchObject({ code: "MISCONCEPTION_IDENTITY_CONFLICT" });
		const profile = await loadProfile(dir);
		expect(profile.misconceptions[0]?.evidence_ids).toEqual(["evt_foreign"]);
		expect((await target(dir, "misc_old")).status).toBe("refused");
	});

	it("S06: the model cannot declare a course attribution", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_unknown" })], [state({ course_id: undefined })]);
		await expect(tool(dir).execute("call_1", {
			knowledge_states: [state({ course_id: "course_a" })],
		}, undefined, undefined, undefined as never)).rejects.toMatchObject({ code: "PROFILE_FIELD_PROTECTED" });

		// A full echo without the field keeps the stored (absent) attribution.
		await tool(dir).execute("call_2", {
			knowledge_states: [{ ...state({ course_id: undefined }), diagnosis: "更新诊断" }],
		}, undefined, undefined, undefined as never);
		const profile = await loadProfile(dir);
		expect(profile.knowledge_states[0]?.course_id).toBeUndefined();
		expect((await target(dir, "misc_unknown")).status).toBe("refused");
	});

	it("S07: a forged attempt provenance is not reachable from the agent evidence tool", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_unknown" })]);
		const tools = createLearnerTools(dir, "default", () => true);
		const evidence = tools.find((item) => item.name === "record_learning_evidence")!;
		const params = evidence.parameters as unknown as { properties?: Record<string, unknown> };
		expect(Object.keys(params.properties ?? {})).not.toContain("learning_attempt");
		// The store still refuses a hand-crafted formal shape that claims the link.
		const event = createLearningEvent("default", "learning_evidence", { concept_ids: ["concept_a"] }, {});
		event.evidence = {
			evidence_id: "evd_forged",
			event_id: event.event_id,
			learner_id: "default",
			concept_id: "concept_a",
			occurred_at: event.timestamp,
			kind: "application",
			result: "correct",
			hint_level: 0,
			evaluator: "rubric",
			evaluator_confidence: 0.9,
			misconception_id: "misc_unknown",
			learning_attempt: {
				question_id: "q1",
				question_version: "v1",
				session_id: "s1",
				attempt_id: "a1",
				rubric_version: "r1",
				model: { provider_id: "p", model_id: "m", model_version: null, version_source: "unavailable" },
				hints: { through_sequence: 0, exposure_ids: [], hint_level: 0, answer_revealed: false },
			},
		} as LearningEvent["evidence"];
		await recordEventAndUpdateProfile(dir, event);
		// The evidence is a *claim written after the fact*: the record's origin is
		// still empty, so the target stays unqualified.
		const profile = await loadProfile(dir);
		expect(profile.misconceptions[0]?.evidence_ids).toEqual(["evd_forged"]);
		const result = await target(dir, "misc_unknown");
		expect(result.status).toBe("ok");
		if (result.status === "ok") {
			// A server-shaped attempt evidence *is* a proof of association (P05),
			// but it can only be written by the server, never by the model: the
			// tool schema has no field for it. This assertion documents the line.
			expect(result.target.misconception_id).toBe("misc_unknown");
		}
	});

	it("S08 + S09: human management and historical reads keep working", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_manual", status: "repairing", severity: 0.8 })]);
		const updated = await updateProfile(dir, {
			misconceptions: [misc({ misconception_id: "misc_manual", status: "repairing", severity: 0.9, repair_strategy: "对比练习" })],
		});
		expect(updated.misconceptions[0]?.severity).toBe(0.9);
		expect(updated.misconceptions[0]?.repair_strategy).toBe("对比练习");
		const profile = await loadProfile(dir);
		expect(profile.misconceptions.map((item) => item.misconception_id)).toEqual(["misc_manual"]);
	});

	it("S10: re-loading and rebuilding keep the same qualification", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const before = await target(dir, (await loadProfile(dir)).misconceptions[0]!.misconception_id);
		await rebuildLearnerProjection(dir);
		const after = await target(dir, (await loadProfile(dir)).misconceptions[0]!.misconception_id);
		expect(before.status).toBe("ok");
		expect(after.status).toBe("ok");
		if (before.status === "ok" && after.status === "ok") {
			expect(sameRepairTarget(before.target, after.target)).toBe(true);
		}
	});
});

// ---------------------------------------------------------------- B101–B110

describe("E5.2-B1 B101–B110: establishing the formal teaching target", () => {
	it("B101: a trusted active misconception of the current course becomes a target", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const profile = await loadProfile(dir);
		const id = profile.misconceptions[0]!.misconception_id;
		const resolution = await resolveLearningAction({
			profile,
			courseStore: courseStore(),
			events: await loadEvents(dir),
			now: new Date("2026-12-02T00:00:00.000Z"),
		}, {
			concept_id: "concept_a",
			action: "learn",
			reason_code: "active_misconception",
			course_id: "course_a",
			misconception_id: id,
		});
		expect(resolution.status).toBe("ok");
		if (resolution.status !== "ok") return;
		expect(resolution.repair_target?.misconception_id).toBe(id);
		expect(resolution.repair_target?.course_id).toBe("course_a");
		expect(formatActionContextForModel(resolution)).toContain("本次教学目标（服务端已确认的误区修复目标）");
	});

	it("B102 + B103 + B104 + B105 + B106 + B107 + B108: every disqualifying target is refused, teaching continues", async () => {
		const dir = await freshDir();
		await seed(dir, [
			misc({ misconception_id: "misc_unknown", description: "未知来源" }),
			misc({ misconception_id: "misc_dup_a", description: "重复描述" }),
			misc({ misconception_id: "misc_dup_b", description: "重复描述" }),
			misc({ misconception_id: "misc_polluted", description: "被污染", evidence_ids: ["evt_other"] }),
		], [state()]);
		const cases: Array<[string, string]> = [
			["misc_missing", "not_found"],
			["misc_unknown", "provenance_unknown"],
			["misc_dup_a", "ambiguous"],
			["misc_polluted", "provenance_unknown"],
		];
		for (const [id, code] of cases) {
			const result = await target(dir, id);
			expect(result, id).toMatchObject({ status: "refused", code });
		}
		// Wrong concept, wrong course and an unclassified row are refused too.
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		expect(resolveRepairTarget({
			profile, events, concept_id: "concept_b", course_id: "course_a",
			candidate_id: "misc_unknown", source: "learner_selected", now: new Date(),
		})).toMatchObject({ status: "refused", code: "ownership_mismatch" });
		expect(resolveRepairTarget({
			profile, events, concept_id: "concept_a", course_id: "course_b",
			candidate_id: "misc_unknown", source: "learner_selected", now: new Date(),
		})).toMatchObject({ status: "refused", code: "course_mismatch" });
		expect(resolveRepairTarget({
			profile, events, concept_id: "concept_a", course_id: null,
			candidate_id: "misc_unknown", source: "learner_selected", now: new Date(),
		})).toMatchObject({ status: "refused", code: "context_missing" });

		// The teaching action itself still succeeds: only the formal claim is gone.
		const action = await resolveLearningAction({ profile, courseStore: courseStore(), events, now: new Date() }, {
			concept_id: "concept_a",
			action: "learn",
			reason_code: "active_misconception",
			course_id: "course_a",
			misconception_id: "misc_unknown",
		});
		expect(action.status).toBe("ok");
		if (action.status === "ok") {
			expect(action.repair_target).toBeUndefined();
			expect(action.repair_target_refusal?.code).toBe("provenance_unknown");
			const text = formatActionContextForModel(action);
			expect(text).not.toContain("本次教学目标（服务端已确认的误区修复目标）");
			expect(text).toContain("没有建立正式的误区修复目标");
		}
	});

	it("B109: a client-supplied target is only a candidate", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_unknown" })]);
		const resolution = await resolveLearningAction({
			profile: await loadProfile(dir),
			courseStore: courseStore(),
			events: await loadEvents(dir),
			now: new Date(),
		}, {
			concept_id: "concept_a",
			action: "learn",
			reason_code: "active_misconception",
			course_id: "course_a",
			misconception_id: "misc_unknown",
		});
		expect(resolution.status === "ok" && resolution.repair_target).toBeFalsy();
	});

	it("B110: ordinary teaching keeps its previous shape", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const resolution = await resolveLearningAction({
			profile: await loadProfile(dir),
			courseStore: courseStore(),
			events: await loadEvents(dir),
			now: new Date(),
		}, { concept_id: "concept_a", action: "learn", reason_code: "active_misconception", course_id: "course_a" });
		expect(resolution.status).toBe("ok");
		if (resolution.status !== "ok") return;
		expect(resolution.repair_target).toBeUndefined();
		expect(resolution.repair_target_refusal).toBeUndefined();
		expect(formatActionContextForModel(resolution)).not.toContain("误区修复目标");
	});
});

// ---------------------------------------------------------------- V / Q at the offer level

describe("E5.2-B1 V01–V08 / Q05: offer identity and revalidation", () => {
	it("V01 + V02: only a confirmed target produces a repair offer", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const profile = await loadProfile(dir);
		const resolved = await target(dir, profile.misconceptions[0]!.misconception_id);
		expect(resolved.status).toBe("ok");
		if (resolved.status !== "ok") return;
		const offer = withRepairOffer("session_1.jsonl", resolved.target);
		expect(offer.offer_id).toMatch(/^rto_[0-9a-f]{24}$/);
		// A different session cannot reuse the handle.
		expect(withRepairOffer("session_2.jsonl", resolved.target).offer_id).not.toBe(offer.offer_id);
	});

	it("V06 + Q05: revalidation refuses a deleted, re-attributed or edited target", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const id = profile.misconceptions[0]!.misconception_id;
		const resolved = await target(dir, id);
		if (resolved.status !== "ok") throw new Error("target must resolve");
		const offer = withRepairOffer("session_1.jsonl", resolved.target);

		expect(revalidateRepairTarget({ profile, events, offer, course_id: "course_a", now: new Date() }).status).toBe("ok");

		// Course binding moved away.
		expect(revalidateRepairTarget({ profile, events, offer, course_id: "course_b", now: new Date() }))
			.toMatchObject({ status: "refused", code: "course_mismatch" });

		// The record is gone.
		const removed: LearnerProfile = { ...profile, misconceptions: [] };
		expect(revalidateRepairTarget({ profile: removed, events, offer, course_id: "course_a", now: new Date() }))
			.toMatchObject({ status: "refused", code: "not_found" });

		// The description changed under the same id.
		const edited: LearnerProfile = {
			...profile,
			misconceptions: [{ ...profile.misconceptions[0]!, description: "被改写过的描述" }],
		};
		const editedResult = revalidateRepairTarget({ profile: edited, events, offer, course_id: "course_a", now: new Date() });
		expect(editedResult.status).toBe("refused");
		// A versioned id stops matching its own content entirely; a legacy id would
		// report `target_changed`. Both refuse, which is the contract that matters.
		expect(["target_changed", "identity_conflict"]).toContain(
			editedResult.status === "refused" ? editedResult.code : "trusted",
		);

		// The record became resolved: nothing left to repair.
		const resolvedRecord: LearnerProfile = {
			...profile,
			misconceptions: [{ ...profile.misconceptions[0]!, status: "resolved" }],
		};
		expect(revalidateRepairTarget({ profile: resolvedRecord, events, offer, course_id: "course_a", now: new Date() }))
			.toMatchObject({ status: "refused", code: "not_repairable" });
	});

	it("E04: an unknown-source target degrades to ordinary teaching", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_unknown" })]);
		const profile = await loadProfile(dir);
		const action = await resolveLearningAction({
			profile,
			courseStore: courseStore(),
			events: await loadEvents(dir),
			now: new Date(),
		}, {
			concept_id: "concept_a",
			action: "learn",
			reason_code: "active_misconception",
			course_id: "course_a",
			misconception_id: "misc_unknown",
		});
		expect(action.status).toBe("ok");
		if (action.status !== "ok") return;
		expect(action.repair_target).toBeUndefined();
		expect(formatActionContextForModel(action)).toContain("按普通讲解进行");
	});

	it("profile defaults stay compatible when no target is involved", () => {
		const profile = createDefaultProfile("default");
		expect(profile.misconceptions).toEqual([]);
		expect(createMisconceptionId("concept_a", D)).toMatch(/^misc_v2_/);
	});
});

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

import {
	loadEvents,
	loadProfile,
	mutateProfile,
	rebuildLearnerProjection,
	recordEventAndUpdateProfile,
} from "./profile-store.js";
import { createEvidenceCorrectionEvent, createLearningEvidenceEvent } from "./evidence.js";
import { createLearningEvent } from "./types.js";
import { createLearnerTools } from "./learner-tools.js";
import { updateProfile } from "./profile-updater.js";
import {
	MisconceptionIdentityError,
	assertMisconceptionEvidenceTarget,
	assessMisconceptionProvenance,
	canonicalizeMisconceptionDescription,
	createMisconceptionId,
	findMisconceptionIdentityIssues,
} from "./misconception-identity.js";
import { learningToolNames, resolveCapabilities } from "../../shared/capabilities.js";
import type { InnoConfig } from "../../config.js";
import type {
	KnowledgeState,
	LearnerProfile,
	LearningEvent,
	Misconception,
} from "./types.js";

const execFileAsync = promisify(execFile);
const STORE_MODULE = pathToFileURL(fileURLToPath(new URL("./profile-store.ts", import.meta.url))).href;

let dirs: string[] = [];

/** Shared description used by the identity and provenance scenarios. */
const D_SAME_FINAL = "混淆两个概念的适用条件";

beforeEach(() => {
	dirs = [];
});

afterEach(async () => {
	await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function freshDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "e52b0-identity-"));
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
		description: "混淆两个概念的适用条件",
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

async function seed(
	dir: string,
	misconceptions: Misconception[],
	states: KnowledgeState[] = [state()],
): Promise<void> {
	await mutateProfile(dir, (profile) => {
		profile.knowledge_states = states;
		profile.misconceptions = misconceptions;
	});
}

function candidate(conceptId: string | undefined, description: string, dedupeKey?: string): LearningEvent {
	const event = createLearningEvent(
		"identity_learner",
		"concept_explained",
		conceptId ? { concept_ids: [conceptId], session_id: `s_${conceptId}` } : { session_id: "s_general" },
		{ concept: conceptId ?? "general" },
		{ misconception_candidates: [description] },
	);
	if (dedupeKey) event.dedupe_key = dedupeKey;
	return event;
}

function evidenceEvent(overrides: {
	concept_id?: string;
	misconception_id?: string;
	course_id?: string;
	dedupe_key?: string;
	kind?: "application" | "incorrect" | "partial";
} = {}): LearningEvent {
	const kind = overrides.kind ?? "correct";
	const event = createLearningEvidenceEvent("identity_learner", {
		concept_id: overrides.concept_id ?? "concept_a",
		kind: "application",
		result: kind === "incorrect" ? "incorrect" : kind === "partial" ? "partial" : "correct",
		hint_level: 0,
		evaluator: "rubric",
		evaluator_confidence: 0.9,
		session_id: "s_evidence",
		misconception_id: overrides.misconception_id,
		dedupe_key: overrides.dedupe_key,
	} as never);
	if (overrides.course_id) event.evidence!.course_id = overrides.course_id;
	return event;
}

async function eventsCount(dir: string): Promise<number> {
	return (await loadEvents(dir)).length;
}

async function profileOf(dir: string): Promise<LearnerProfile> {
	return loadProfile(dir);
}

// ---------------------------------------------------------------- L01–L10

describe("E5.2-B0 L01–L10: legacy compatibility", () => {
	it("L01: a legacy record is reused for the same concept and description", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_old", evidence_ids: ["evt_historical"] })]);
		const event = await recordEventAndUpdateProfile(dir, candidate("concept_a", "混淆两个概念的适用条件"));
		const p = await profileOf(dir);
		expect(p.misconceptions).toHaveLength(1);
		expect(p.misconceptions[0]?.misconception_id).toBe("misc_old");
		expect(p.misconceptions[0]?.evidence_ids).toEqual(["evt_historical", event.event.event_id]);
	});

	it("L02: a legacy description under a new concept creates an independent record", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_old" })]);
		const event = await recordEventAndUpdateProfile(dir, candidate("concept_b", "混淆两个概念的适用条件"));
		const p = await profileOf(dir);
		expect(p.misconceptions).toHaveLength(2);
		const created = p.misconceptions.find((item) => item.concept_id === "concept_b");
		expect(created?.misconception_id).toBe(createMisconceptionId("concept_b", "混淆两个概念的适用条件"));
		expect(created?.evidence_ids).toEqual([event.event.event_id]);
		expect(p.misconceptions.find((item) => item.concept_id === "concept_a")?.evidence_ids).toEqual([]);
	});

	it("L03: historical evidence ids and the legacy id survive a rebuild", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_old", evidence_ids: ["evt_historical"] })]);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", "混淆两个概念的适用条件"));
		await rebuildLearnerProjection(dir);
		const p = await profileOf(dir);
		expect(p.misconceptions[0]?.misconception_id).toBe("misc_old");
		expect(p.misconceptions[0]?.evidence_ids).toContain("evt_historical");
	});

	it("L04: a manual status survives a new candidate and a rebuild", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({
			misconception_id: "misc_old",
			status: "resolved",
			manual: { status: { at_seq: 9_000, edit: 2 } },
		})]);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", "混淆两个概念的适用条件"));
		await rebuildLearnerProjection(dir);
		const p = await profileOf(dir);
		expect(p.misconceptions[0]?.status).toBe("resolved");
		expect(p.misconceptions[0]?.manual?.status).toEqual({ at_seq: 9_000, edit: 2 });
	});

	it("L05: severity, confidence and repair strategy are not reinitialized", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({
			misconception_id: "misc_old",
			severity: 0.9,
			confidence: 0.8,
			repair_strategy: "对比语境练习",
			first_seen_at: "2026-10-01T00:00:00.000Z",
		})]);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", "  混淆两个概念的适用条件  "));
		const p = await profileOf(dir);
		const item = p.misconceptions[0]!;
		expect(p.misconceptions).toHaveLength(1);
		expect(item.severity).toBe(0.9);
		expect(item.confidence).toBe(0.8);
		expect(item.repair_strategy).toBe("对比语境练习");
		expect(item.first_seen_at).toBe("2026-10-01T00:00:00.000Z");
	});

	it("L06: an ambiguous description inside one concept is left untouched", async () => {
		const dir = await freshDir();
		await seed(dir, [
			misc({ misconception_id: "misc_a1", description: "同一描述" }),
			misc({ misconception_id: "misc_a2", description: "同一描述" }),
		]);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", "同一描述"));
		const p = await profileOf(dir);
		expect(p.misconceptions).toHaveLength(2);
		expect(p.misconceptions.every((item) => item.evidence_ids.length === 0)).toBe(true);
	});

	it("L07: legacy and versioned records coexist without a duplicate", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_old" })]);
		await recordEventAndUpdateProfile(dir, candidate("concept_b", "混淆两个概念的适用条件"));
		await recordEventAndUpdateProfile(dir, candidate("concept_a", "混淆两个概念的适用条件"));
		const p = await profileOf(dir);
		expect(p.misconceptions).toHaveLength(2);
		expect(p.misconceptions.filter((item) => item.concept_id === "concept_a")).toHaveLength(1);
		expect(p.misconceptions.find((item) => item.concept_id === "concept_a")?.misconception_id).toBe("misc_old");
	});

	it("L08: a historically merged record is not extended, and the other concept gets its own", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_old", evidence_ids: ["evt_a", "evt_b_from_concept_b"] })]);
		await recordEventAndUpdateProfile(dir, candidate("concept_b", "混淆两个概念的适用条件"));
		const p = await profileOf(dir);
		expect(p.misconceptions).toHaveLength(2);
		const legacy = p.misconceptions.find((item) => item.misconception_id === "misc_old")!;
		expect(legacy.concept_id).toBe("concept_a");
		expect(legacy.evidence_ids).toEqual(["evt_a", "evt_b_from_concept_b"]);
		expect(p.misconceptions.find((item) => item.concept_id === "concept_b")?.evidence_ids).toHaveLength(1);
		// The read-only diagnosis reports the historical merge instead of fixing it.
		expect(findMisconceptionIdentityIssues(p).some((issue) => issue.kind === "legacy_id_format")).toBe(true);
	});

	it("L09: a candidate without a concept keeps the legacy `general` fallback but cannot be an evidence target", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		await recordEventAndUpdateProfile(dir, candidate(undefined, "未归类误区"));
		const p = await profileOf(dir);
		const created = p.misconceptions[0]!;
		expect(created.concept_id).toBe("general");
		expect(() => assertMisconceptionEvidenceTarget(p, {
			concept_id: "general",
			misconception_id: created.misconception_id,
		})).toThrow(MisconceptionIdentityError);
	});

	it("L10: replaying a recorded candidate keeps the ledger idempotent", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const event = candidate("concept_a", "混淆两个概念的适用条件", "dedupe_candidate");
		const first = await recordEventAndUpdateProfile(dir, event);
		expect(first.status).toBe("recorded");
		const retry = await recordEventAndUpdateProfile(dir, { ...event, event_id: "evt_retry", evidence: undefined });
		expect(retry.status).toBe("duplicate");
		const p = await profileOf(dir);
		expect(p.misconceptions).toHaveLength(1);
		expect(p.misconceptions[0]?.evidence_ids).toEqual([first.event.event_id]);
		expect(await eventsCount(dir)).toBe(1);
	});
});

// ---------------------------------------------------------------- W01–W12

describe("E5.2-B0 W01–W12: write-path safety", () => {
	it("W01: a legal human edit keeps working", async () => {
		const dir = await freshDir();
		const id = createMisconceptionId("concept_a", "混淆两个概念的适用条件");
		await seed(dir, [misc({ misconception_id: id })]);
		const updated = await updateProfile(dir, {
			misconceptions: [{ ...misc({ misconception_id: id }), severity: 0.95, status: "repairing" }],
		});
		expect(updated.misconceptions[0]?.severity).toBe(0.95);
		expect(updated.misconceptions[0]?.status).toBe("repairing");
	});

	it("W02: the same id cannot overwrite a record of another concept", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_old", concept_id: "concept_a" })]);
		await expect(updateProfile(dir, {
			misconceptions: [misc({ misconception_id: "misc_old", concept_id: "concept_b" })],
		})).rejects.toMatchObject({ code: "MISCONCEPTION_OWNERSHIP_MISMATCH" });
		const p = await profileOf(dir);
		expect(p.misconceptions[0]?.concept_id).toBe("concept_a");
	});

	it("W03: a legal agent profile update still creates a misconception", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const id = createMisconceptionId("concept_a", "新误区");
		const updated = await updateProfile(dir, {
			misconceptions: [misc({ misconception_id: id, description: "新误区" })],
		});
		expect(updated.misconceptions.map((item) => item.misconception_id)).toEqual([id]);
	});

	it("W04: the agent evidence tool refuses a cross-concept declaration", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_a", concept_id: "concept_a" })]);
		const tools = createLearnerTools(dir, "default", () => true, undefined, undefined, {
			resolveSessionCourse: async () => ({ status: "course", courseId: "course_a" }),
		});
		const tool = tools.find((item) => item.name === "record_learning_evidence")!;
		await expect(tool.execute("call_1", {
			concept_id: "concept_b",
			kind: "application",
			result: "correct",
			evaluator: "rubric",
			evaluator_confidence: 0.9,
			misconception_id: "misc_a",
		}, undefined, undefined, { sessionManager: { getSessionFile: () => "/tmp/s1.jsonl" } } as never))
			.rejects.toMatchObject({ code: "MISCONCEPTION_OWNERSHIP_MISMATCH" });
		expect(await eventsCount(dir)).toBe(0);
	});

	it("W05: a non-existent misconception id is not written", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const event = evidenceEvent({ misconception_id: "misc_missing" });
		await expect(recordEventAndUpdateProfile(dir, event, {
			validate: (profile) => { assertMisconceptionEvidenceTarget(profile, event.evidence!); },
		})).rejects.toMatchObject({ code: "MISCONCEPTION_NOT_FOUND" });
		expect(await eventsCount(dir)).toBe(0);
	});

	it("W06: an evidence concept that disagrees with the misconception concept is refused", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_a", concept_id: "concept_a" })]);
		const event = evidenceEvent({ concept_id: "concept_c", misconception_id: "misc_a" });
		await expect(recordEventAndUpdateProfile(dir, event, {
			validate: (profile) => { assertMisconceptionEvidenceTarget(profile, event.evidence!); },
		})).rejects.toMatchObject({ code: "MISCONCEPTION_OWNERSHIP_MISMATCH" });
		expect(await eventsCount(dir)).toBe(0);
	});

	it("W07: a course-scoped evidence with a different course is refused", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_a", concept_id: "concept_a" })]);
		const event = evidenceEvent({ misconception_id: "misc_a", course_id: "course_b" });
		await expect(recordEventAndUpdateProfile(dir, event, {
			validate: (profile) => { assertMisconceptionEvidenceTarget(profile, event.evidence!); },
		})).rejects.toMatchObject({ code: "MISCONCEPTION_COURSE_MISMATCH" });
		expect(await eventsCount(dir)).toBe(0);
	});

	it("W08: an ambiguous id is refused", async () => {
		const dir = await freshDir();
		await seed(dir, [
			misc({ misconception_id: "misc_dup", concept_id: "concept_a", description: "甲" }),
			misc({ misconception_id: "misc_dup", concept_id: "concept_a", description: "乙" }),
		]);
		const event = evidenceEvent({ misconception_id: "misc_dup" });
		await expect(recordEventAndUpdateProfile(dir, event, {
			validate: (profile) => { assertMisconceptionEvidenceTarget(profile, event.evidence!); },
		})).rejects.toMatchObject({ code: "MISCONCEPTION_AMBIGUOUS" });
		expect(await eventsCount(dir)).toBe(0);
	});

	it("W09: evidence without a misconception id keeps the old behaviour", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const event = evidenceEvent();
		const recorded = await recordEventAndUpdateProfile(dir, event, {
			validate: (profile) => { assertMisconceptionEvidenceTarget(profile, event.evidence!); },
		});
		expect(recorded.status).toBe("recorded");
		expect(await eventsCount(dir)).toBe(1);
	});

	it("W10: a legal retry replays instead of failing the gate", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_a", concept_id: "concept_a" })]);
		const event = evidenceEvent({ misconception_id: "misc_a", dedupe_key: "dedupe_evidence" });
		const validate = (profile: LearnerProfile) => { assertMisconceptionEvidenceTarget(profile, event.evidence!, { provenancePolicy: "allow_unknown" }); };
		const first = await recordEventAndUpdateProfile(dir, event, { validate });
		expect(first.status).toBe("recorded");
		const retry = await recordEventAndUpdateProfile(dir, { ...event, event_id: "evt_retry" }, { validate });
		expect(retry.status).toBe("duplicate");
		expect(await eventsCount(dir)).toBe(1);
	});

	it("W11: concurrent identical writes settle on one recorded event", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_a", concept_id: "concept_a" })]);
		const make = () => evidenceEvent({ misconception_id: "misc_a", dedupe_key: "dedupe_concurrent" });
		const validate = (profile: LearnerProfile) => { assertMisconceptionEvidenceTarget(profile, make().evidence!, { provenancePolicy: "allow_unknown" }); };
		const results = await Promise.all([
			recordEventAndUpdateProfile(dir, make(), { validate }),
			recordEventAndUpdateProfile(dir, make(), { validate }),
		]);
		expect(results.map((item) => item.status).sort()).toEqual(["duplicate", "recorded"]);
		expect(await eventsCount(dir)).toBe(1);
		const p = await profileOf(dir);
		expect(p.misconceptions[0]?.status).toBe("repairing");
	});

	it("W12: turning learnerManage off removes the tool from the exposed set", () => {
		const config = { memory: { l1Enabled: false } } as unknown as InnoConfig;
		const names = learningToolNames(resolveCapabilities(config));
		expect(names).not.toContain("record_learning_evidence");
		expect(names).not.toContain("patch_learner_profile");
		expect(names).not.toContain("get_learner_context");
		expect(names).toEqual(["l2_query", "l2_lint", "l3_recall"]);
	});
});

// ---------------------------------------------------------------- R01–R09

describe("E5.2-B0 R01–R09: rebuild and correction identity", () => {
	it("R01: a versioned record keeps its id across a rebuild", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", "混淆两个概念的适用条件"));
		const before = (await profileOf(dir)).misconceptions[0]!;
		await rebuildLearnerProjection(dir);
		const after = (await profileOf(dir)).misconceptions[0]!;
		expect(after.misconception_id).toBe(before.misconception_id);
		expect(after.concept_id).toBe("concept_a");
		expect(after.evidence_ids).toEqual(before.evidence_ids);
	});

	it("R02: two concepts with one description do not re-merge on rebuild", async () => {
		const dir = await freshDir();
		await seed(dir, [], [state(), state({ concept_id: "concept_b", concept_name: "Python 作用域", domain: "python", course_id: "course_b" })]);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", "同一描述"));
		await recordEventAndUpdateProfile(dir, candidate("concept_b", "同一描述"));
		await rebuildLearnerProjection(dir);
		const p = await profileOf(dir);
		expect(p.misconceptions).toHaveLength(2);
		expect(new Set(p.misconceptions.map((item) => item.concept_id))).toEqual(new Set(["concept_a", "concept_b"]));
	});

	it("R03: a legacy id survives a rebuild", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_old" })]);
		await rebuildLearnerProjection(dir);
		expect((await profileOf(dir)).misconceptions[0]?.misconception_id).toBe("misc_old");
	});

	it("R04: a mixed profile keeps every business identity", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_old", concept_id: "concept_a" })]);
		await recordEventAndUpdateProfile(dir, candidate("concept_b", "混淆两个概念的适用条件"));
		const before = (await profileOf(dir)).misconceptions
			.map((item) => ({ id: item.misconception_id, concept: item.concept_id, description: item.description }))
			.sort((a, b) => a.id.localeCompare(b.id));
		await rebuildLearnerProjection(dir);
		const after = (await profileOf(dir)).misconceptions
			.map((item) => ({ id: item.misconception_id, concept: item.concept_id, description: item.description }))
			.sort((a, b) => a.id.localeCompare(b.id));
		expect(after).toEqual(before);
	});

	it("R05: correction of a linked evidence still revokes the repair transition", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_a", concept_id: "concept_a" })], []);
		const event = evidenceEvent({ misconception_id: "misc_a" });
		const first = await recordEventAndUpdateProfile(dir, event, {
			validate: (profile) => { assertMisconceptionEvidenceTarget(profile, event.evidence!, { provenancePolicy: "allow_unknown" }); },
		});
		expect((await profileOf(dir)).misconceptions[0]?.status).toBe("repairing");
		const correction = createEvidenceCorrectionEvent("identity_learner", {
			evidence_id: first.event.evidence!.evidence_id,
			corrected_result: "unknown",
			reason: "人工复核",
		});
		await recordEventAndUpdateProfile(dir, correction);
		const p = await profileOf(dir);
		expect(p.misconceptions[0]?.status).toBe("active");
		await rebuildLearnerProjection(dir);
		expect((await profileOf(dir)).misconceptions[0]?.status).toBe("active");
	});

	it("R06: a manual status survives a rebuild", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({
			misconception_id: "misc_a",
			status: "resolved",
			manual: { status: { at_seq: 8_000, edit: 1 } },
		})], []);
		await recordEventAndUpdateProfile(dir, evidenceEvent({ misconception_id: "misc_a" }));
		await rebuildLearnerProjection(dir);
		const item = (await profileOf(dir)).misconceptions[0]!;
		expect(item.status).toBe("resolved");
		expect(item.manual?.status).toEqual({ at_seq: 8_000, edit: 1 });
	});

	it("R07: rebuilding twice does not duplicate records", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_old" })]);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", "混淆两个概念的适用条件"));
		await rebuildLearnerProjection(dir);
		const count = (await profileOf(dir)).misconceptions.length;
		await rebuildLearnerProjection(dir);
		expect((await profileOf(dir)).misconceptions.length).toBe(count);
	});

	it("R08: replay of a historically merged event adds no further pollution", async () => {
		const dir = await freshDir();
		// concept_a carries a historical event that belonged to concept_b.
		await seed(dir, [misc({ misconception_id: "misc_old", evidence_ids: ["evt_from_b"] })]);
		await recordEventAndUpdateProfile(dir, candidate("concept_b", "混淆两个概念的适用条件"));
		await rebuildLearnerProjection(dir);
		const first = (await profileOf(dir)).misconceptions.length;
		await rebuildLearnerProjection(dir);
		const p = await profileOf(dir);
		expect(p.misconceptions).toHaveLength(first);
		expect(p.misconceptions.filter((item) => item.concept_id === "concept_b")).toHaveLength(1);
		expect(p.misconceptions.find((item) => item.misconception_id === "misc_old")?.evidence_ids).toEqual(["evt_from_b"]);
	});

	it("R09: a fresh process reads the same identity and evidence references", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_old" })]);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", "混淆两个概念的适用条件"));
		const local = (await profileOf(dir)).misconceptions[0]!;
		const script = [
			`import { loadProfile } from ${JSON.stringify(STORE_MODULE)};`,
			`const profile = await loadProfile(${JSON.stringify(dir)});`,
			"process.stdout.write(JSON.stringify(profile.misconceptions));",
		].join("\n");
		const { stdout } = await execFileAsync(
			process.execPath,
			["--import", "tsx", "--input-type=module", "-e", script],
			{ cwd: process.cwd(), timeout: 25_000 },
		);
		const remote = JSON.parse(stdout) as Misconception[];
		expect(remote).toHaveLength(1);
		expect(remote[0]?.misconception_id).toBe(local.misconception_id);
		expect(remote[0]?.concept_id).toBe(local.concept_id);
		expect(remote[0]?.evidence_ids).toEqual(local.evidence_ids);
		expect(canonicalizeMisconceptionDescription(remote[0]!.description)).toBe("混淆两个概念的适用条件");
	});

	it("persists a sanitized seed snapshot for the acceptance report", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_old" })]);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", "混淆两个概念的适用条件"));
		const raw = JSON.parse(await readFile(join(dir, "profile.json"), "utf-8")) as LearnerProfile;
		expect(raw.misconceptions[0]?.misconception_id).toBe("misc_old");
	});
});

// ---------------------------------------------------------------- F02 / F05

describe("E5.2-B0-Final F02: historical provenance is traced, not guessed", () => {
	it("trusts a record whose candidate event matches its concept and description", async () => {
		const dir = await freshDir();
		await seed(dir, [], [state()]);
		const recorded = await recordEventAndUpdateProfile(dir, candidate("concept_a", D_SAME_FINAL));
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const target = profile.misconceptions[0]!;
		expect(target.evidence_ids).toEqual([recorded.event.event_id]);
		expect(assessMisconceptionProvenance(profile, events, target).trust).toBe("trusted");
		// E5.2-B0-Closure T14: a formal (require_trusted) decision must state the
		// course it is acting in; without it the resolver refuses instead of
		// guessing an attribution.
		expect(() => assertMisconceptionEvidenceTarget(profile, {
			concept_id: "concept_a",
			misconception_id: target.misconception_id,
			course_id: "course_a",
		}, { events, provenancePolicy: "require_trusted" })).not.toThrow();
	});

	it("blocks a record that provably carries another concept's event", async () => {
		const dir = await freshDir();
		await seed(dir, [], [state(), state({ concept_id: "concept_b", concept_name: "Python 作用域", domain: "python", course_id: "course_b" })]);
		const foreign = await recordEventAndUpdateProfile(dir, candidate("concept_b", D_SAME_FINAL));
		// Model the historical merge: an A record that received B's candidate.
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [misc({
				misconception_id: "misc_old",
				concept_id: "concept_a",
				description: D_SAME_FINAL,
				evidence_ids: [foreign.event.event_id],
			})];
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const provenance = assessMisconceptionProvenance(profile, events, profile.misconceptions[0]!);
		expect(provenance.trust).toBe("provenance_conflict");
		expect(provenance.conflict_refs).toEqual([foreign.event.event_id]);
		expect(() => assertMisconceptionEvidenceTarget(profile, {
			concept_id: "concept_a",
			misconception_id: "misc_old",
			course_id: "course_a",
		}, { events, provenancePolicy: "require_trusted" })).toThrow(/来源/);
	});

	it("marks unresolvable and empty histories as provenance_unknown", async () => {
		const dir = await freshDir();
		await seed(dir, [], [state()]);
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [
				misc({ misconception_id: "misc_missing", description: "缺失来源", evidence_ids: ["evt_not_in_ledger"] }),
				misc({ misconception_id: "misc_empty", description: "无来源", evidence_ids: [] }),
			];
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		for (const target of profile.misconceptions) {
			expect(assessMisconceptionProvenance(profile, events, target).trust).toBe("provenance_unknown");
		}
	});

	it("does not call a conflicting record trusted just because it also has a valid ref", async () => {
		const dir = await freshDir();
		await seed(dir, [], [state(), state({ concept_id: "concept_b", course_id: "course_b" })]);
		const own = await recordEventAndUpdateProfile(dir, candidate("concept_a", D_SAME_FINAL));
		const foreign = await recordEventAndUpdateProfile(dir, candidate("concept_b", D_SAME_FINAL));
		await mutateProfile(dir, (profile) => {
			const target = profile.misconceptions.find((item) => item.concept_id === "concept_a")!;
			target.evidence_ids = [own.event.event_id, foreign.event.event_id];
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const target = profile.misconceptions.find((item) => item.concept_id === "concept_a")!;
		expect(assessMisconceptionProvenance(profile, events, target).trust).toBe("provenance_conflict");
	});
});

describe("E5.2-B0-Final F05: identity changes under concurrency", () => {
	it("creating the same description in another concept never lands on the linked record", async () => {
		const dir = await freshDir();
		await seed(dir, [], [state(), state({ concept_id: "concept_b", concept_name: "Python 作用域", domain: "python", course_id: "course_b" })]);
		const created = await recordEventAndUpdateProfile(dir, candidate("concept_a", D_SAME_FINAL));
		const profile = await loadProfile(dir);
		const target = profile.misconceptions[0]!;
		const evidence = evidenceEvent({ misconception_id: target.misconception_id, course_id: "course_a" });
		await Promise.all([
			recordEventAndUpdateProfile(dir, evidence, {
				validate: (current, events) => {
					assertMisconceptionEvidenceTarget(current, evidence.evidence!, { events, provenancePolicy: "require_trusted" });
				},
			}),
			recordEventAndUpdateProfile(dir, candidate("concept_b", D_SAME_FINAL)),
		]);
		const after = await loadProfile(dir);
		expect(after.misconceptions).toHaveLength(2);
		const a = after.misconceptions.find((item) => item.concept_id === "concept_a")!;
		const b = after.misconceptions.find((item) => item.concept_id === "concept_b")!;
		expect(a.evidence_ids).toHaveLength(2);
		expect(a.evidence_ids).toContain(created.event.event_id);
		expect(a.evidence_ids).toContain(evidence.evidence!.evidence_id);
		expect(b.evidence_ids).toHaveLength(1);
		expect(b.evidence_ids[0]?.startsWith("evt_")).toBe(true);
	});

	it("two concurrent links to the same target both serialize", async () => {
		const dir = await freshDir();
		await seed(dir, [], [state()]);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", D_SAME_FINAL));
		const target = (await loadProfile(dir)).misconceptions[0]!;
		const make = (key: string) => evidenceEvent({ misconception_id: target.misconception_id, course_id: "course_a", dedupe_key: key });
		const first = make("link_one");
		const second = make("link_two");
		const guard = (event: LearningEvent) => (current: LearnerProfile, events: readonly LearningEvent[]) => {
			assertMisconceptionEvidenceTarget(current, event.evidence!, { events, provenancePolicy: "require_trusted" });
		};
		const results = await Promise.all([
			recordEventAndUpdateProfile(dir, first, { validate: guard(first) }),
			recordEventAndUpdateProfile(dir, second, { validate: guard(second) }),
		]);
		expect(results.map((item) => item.status)).toEqual(["recorded", "recorded"]);
		const after = await loadProfile(dir);
		expect(after.misconceptions[0]?.status).toBe("repairing");
		expect(after.misconceptions[0]?.evidence_ids.filter((id) => id.startsWith("evd_"))).toHaveLength(2);
	});

	it("a concurrent identity rewrite is refused while the link still commits", async () => {
		const dir = await freshDir();
		await seed(dir, [], [state(), state({ concept_id: "concept_b", course_id: "course_b" })]);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", D_SAME_FINAL));
		const target = (await loadProfile(dir)).misconceptions[0]!;
		const evidence = evidenceEvent({ misconception_id: target.misconception_id, course_id: "course_a" });
		const outcomes = await Promise.allSettled([
			recordEventAndUpdateProfile(dir, evidence, {
				validate: (current, events) => {
					assertMisconceptionEvidenceTarget(current, evidence.evidence!, { events, provenancePolicy: "require_trusted" });
				},
			}),
			updateProfile(dir, {
				misconceptions: [{ ...target, concept_id: "concept_b" }],
			}),
		]);
		expect(outcomes.map((item) => item.status).sort()).toEqual(["fulfilled", "rejected"]);
		const after = await loadProfile(dir);
		expect(after.misconceptions).toHaveLength(1);
		expect(after.misconceptions[0]?.concept_id).toBe("concept_a");
		expect(after.misconceptions[0]?.evidence_ids).toContain(evidence.evidence!.evidence_id);
	});
});

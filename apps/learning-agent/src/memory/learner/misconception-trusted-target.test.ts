import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

import {
	assertMisconceptionEvidenceTarget,
	assertTrustedMisconceptionTarget,
	assessMisconceptionProvenance,
	canonicalizeMisconceptionDescription,
	createMisconceptionId,
	resolveMisconceptionByDescription,
	resolveMisconceptionById,
	resolveTrustedMisconceptionTarget,
	type TrustedMisconceptionTargetRequest,
	type TrustedMisconceptionTargetResult,
} from "./misconception-identity.js";
import { buildEffectiveEvidence } from "./corrections.js";
import { createEvidenceCorrectionEvent, createLearningEvidenceEvent } from "./evidence.js";
import { createLearnerTools } from "./learner-tools.js";
import { createLearningEvent } from "./types.js";
import {
	forgetCourseProfileData,
	loadEvents,
	loadProfile,
	mutateProfile,
	rebuildLearnerProjection,
	recordEventAndUpdateProfile,
} from "./profile-store.js";
import type {
	KnowledgeState,
	LearnerProfile,
	LearningEvent,
	Misconception,
} from "./types.js";

/**
 * E5.2-B0-Closure — C01 trusted target resolution and C03/C04 provenance and
 * concurrency guarantees, exercised through the real store and the real tool.
 *
 * Matrix IDs (T01–T15, P01–P14, C01–C10) are noted next to the behaviour they
 * prove; `acceptance.md` maps each ID back to this file.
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
	const dir = await mkdtemp(join(tmpdir(), "e52closure-trusted-"));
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

function candidate(conceptId: string | undefined, description: string): LearningEvent {
	return createLearningEvent(
		"default",
		"concept_explained",
		conceptId ? { concept_ids: [conceptId], session_id: `s_${conceptId}` } : { session_id: "s_general" },
		{ concept: conceptId ?? "general" },
		{ misconception_candidates: [description] },
	);
}

function evidenceEvent(overrides: {
	concept_id?: string;
	misconception_id?: string;
	course_id?: string;
	dedupe_key?: string;
	result?: "correct" | "incorrect";
} = {}): LearningEvent {
	const event = createLearningEvidenceEvent("default", {
		concept_id: overrides.concept_id ?? "concept_a",
		kind: "application",
		result: overrides.result ?? "correct",
		hint_level: 0,
		evaluator: "rubric",
		evaluator_confidence: 0.9,
		session_id: "s_evidence",
		misconception_id: overrides.misconception_id,
		dedupe_key: overrides.dedupe_key,
	});
	if (overrides.course_id) event.evidence!.course_id = overrides.course_id;
	return event;
}

/** A server-owned attempt evidence: the shape `evidence-adapter` produces. */
function formalEvidenceEvent(overrides: {
	misconception_id: string;
	attempt_id: string;
	course_id?: string;
}): LearningEvent {
	const event = evidenceEvent({
		misconception_id: overrides.misconception_id,
		course_id: overrides.course_id,
	});
	event.evidence!.session_id = "s_attempt";
	event.context.session_id = "s_attempt";
	event.evidence!.learning_attempt = {
		question_id: "q_1",
		question_version: "v1",
		session_id: "s_attempt",
		attempt_id: overrides.attempt_id,
		rubric_version: "r1",
		model: { provider_id: "p", model_id: "m", model_version: null, version_source: "unavailable" },
		hints: { through_sequence: 0, exposure_ids: [], hint_level: 0, answer_revealed: false },
	};
	return event;
}

async function eventsCount(dir: string): Promise<number> {
	return (await loadEvents(dir)).length;
}

function request(
	target: Misconception,
	overrides: Partial<TrustedMisconceptionTargetRequest> = {},
): TrustedMisconceptionTargetRequest {
	return {
		misconception_id: target.misconception_id,
		concept_id: target.concept_id,
		course_id: "course_a",
		provenance_policy: "require_trusted",
		...overrides,
	};
}

function tool(dir: string, courseId: string | (() => Promise<{ status: "course"; courseId: string }>)) {
	const resolve = typeof courseId === "string"
		? async () => ({ status: "course" as const, courseId })
		: courseId;
	const tools = createLearnerTools(dir, "default", () => true, undefined, undefined, {
		resolveSessionCourse: resolve,
	});
	return tools.find((item) => item.name === "record_learning_evidence")!;
}

function ctx(session = "s1.jsonl") {
	return { sessionManager: { getSessionFile: () => `/tmp/${session}` } } as never;
}

function linkParams(misconceptionId: string, overrides: Record<string, unknown> = {}) {
	return {
		concept_id: "concept_a",
		kind: "application",
		result: "correct",
		evaluator: "rubric",
		evaluator_confidence: 0.9,
		misconception_id: misconceptionId,
		...overrides,
	};
}

// ---------------------------------------------------------------- C01: T01–T15

describe("E5.2-B0-Closure C01: authoritative target resolution", () => {
	it("T01 + P01: a unique versioned target is trusted and its origin proves the identity", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const recorded = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const target = profile.misconceptions[0]!;

		expect(target.misconception_id).toBe(createMisconceptionId("concept_a", D));
		const result = resolveTrustedMisconceptionTarget(profile, request(target, { events }));
		expect(result.status).toBe("trusted");
		expect(result.course).toEqual({ verdict: "matched", course_id: "course_a" });
		expect(result.provenance?.refs).toEqual([{
			id: recorded.event.event_id,
			kind: "candidate",
			origin: true,
			proof: true,
		}]);
		expect(() => assertTrustedMisconceptionTarget(profile, request(target, { events }))).not.toThrow();
	});

	it("T02: a single historical target is classified by its provenance and course contract", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const origin = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		// E5.2-B1-Final F01 — contract change, not a regression. A pre-B1 row has
		// no creation marker, so its first reference keeps the *historical*
		// classification but is not a verified creation source. Formal use
		// (`require_trusted`) therefore refuses it; `trust` stays `trusted` so
		// plain reads and the B0 compatibility surface are unchanged.
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [misc({
				misconception_id: "misc_old_a",
				description: D,
				evidence_ids: [origin.event.event_id],
			})];
		});
		let profile = await loadProfile(dir);
		let events = await loadEvents(dir);
		const historical = assessMisconceptionProvenance(profile, events, profile.misconceptions[0]!);
		expect(historical.trust).toBe("trusted");
		expect(historical.authoritative_proof).toBe(false);
		expect(resolveTrustedMisconceptionTarget(profile, request(profile.misconceptions[0]!, { events })).status)
			.toBe("provenance_unknown");
		expect(resolveTrustedMisconceptionTarget(profile, request(profile.misconceptions[0]!, {
			events,
			course_id: undefined,
		})).status).toBe("context_missing");

		// The same ledger row *is* a formal proof once the server recorded that it
		// created this record: that is what B1 rows carry.
		await mutateProfile(dir, (current) => {
			current.misconceptions[0]!.origin_event_id = origin.event.event_id;
		});
		profile = await loadProfile(dir);
		events = await loadEvents(dir);
		expect(resolveTrustedMisconceptionTarget(profile, request(profile.misconceptions[0]!, { events })).status)
			.toBe("trusted");

		// Same record without a traceable origin: readable, but never trusted.
		await mutateProfile(dir, (current) => {
			current.misconceptions[0]!.evidence_ids = [];
			current.misconceptions[0]!.origin_event_id = null;
		});
		profile = await loadProfile(dir);
		events = await loadEvents(dir);
		expect(resolveTrustedMisconceptionTarget(profile, request(profile.misconceptions[0]!, { events })).status)
			.toBe("provenance_unknown");
	});

	it("T03: a missing target is refused", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const result = resolveTrustedMisconceptionTarget(profile, request(misc({ misconception_id: "misc_missing" }), { events }));
		expect(result.status).toBe("not_found");
		expect(result.misconception).toBeUndefined();
		expect(() => assertTrustedMisconceptionTarget(profile, request(misc({ misconception_id: "misc_missing" }), { events })))
			.toThrow(expect.objectContaining({ code: "MISCONCEPTION_NOT_FOUND" }) as unknown as Error);
	});

	it("T04: a duplicated id is refused", async () => {
		const dir = await freshDir();
		await seed(dir, [
			misc({ misconception_id: "misc_dup", concept_id: "concept_a", description: "甲" }),
			misc({ misconception_id: "misc_dup", concept_id: "concept_a", description: "乙" }),
		]);
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const result = resolveTrustedMisconceptionTarget(profile, request(profile.misconceptions[0]!, {
			events,
			misconception_id: "misc_dup",
		}));
		expect(result.status).toBe("ambiguous");
		expect(result.competitors).toHaveLength(2);
	});

	it("T05 + C05: two historical ids sharing one description are refused by the real write path", async () => {
		const dir = await freshDir();
		await seed(dir, [
			misc({ misconception_id: "misc_old_a", description: D }),
			misc({ misconception_id: "misc_old_b", description: D }),
		]);
		const before = await eventsCount(dir);
		// Plain reads stay available — the record is not corrupt, only ambiguous.
		const profile = await loadProfile(dir);
		expect(resolveMisconceptionByDescription(profile, "concept_a", D).status).toBe("ambiguous");
		expect(resolveMisconceptionById(profile, "misc_old_a", "concept_a").status).toBe("resolved");

		for (const id of ["misc_old_a", "misc_old_b"]) {
			await expect(tool(dir, "course_a")
				.execute("c1", linkParams(id), undefined, undefined, ctx()))
				.rejects.toMatchObject({ code: "MISCONCEPTION_AMBIGUOUS" });
		}
		expect(await eventsCount(dir)).toBe(before);
		const after = await loadProfile(dir);
		expect(after.misconceptions.every((item) => item.evidence_ids.length === 0)).toBe(true);
	});

	it("T06: a historical id and a versioned twin with the same description are refused by the write path", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const origin = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const v2 = createMisconceptionId("concept_a", D);
		await mutateProfile(dir, (profile) => {
			// Model pre-fix data: the legacy record kept its id and a v2 twin was
			// written under the same concept and description.
			profile.misconceptions = [
				misc({ misconception_id: "misc_old_a", description: D, evidence_ids: [origin.event.event_id] }),
				misc({ misconception_id: v2, description: D }),
			];
		});
		const before = await eventsCount(dir);
		for (const id of ["misc_old_a", v2]) {
			await expect(tool(dir, "course_a")
				.execute("c1", linkParams(id), undefined, undefined, ctx()))
				.rejects.toMatchObject({ code: "MISCONCEPTION_AMBIGUOUS" });
		}
		expect(await eventsCount(dir)).toBe(before);
	});

	it("T07: the same description under two concepts resolves separately", async () => {
		const dir = await freshDir();
		await seed(dir, [], [
			state(),
			state({ concept_id: "concept_b", concept_name: "Python 作用域", domain: "python", course_id: "course_b" }),
		]);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		await recordEventAndUpdateProfile(dir, candidate("concept_b", D));
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const a = profile.misconceptions.find((item) => item.concept_id === "concept_a")!;
		const b = profile.misconceptions.find((item) => item.concept_id === "concept_b")!;
		expect(a.misconception_id).not.toBe(b.misconception_id);
		expect(resolveTrustedMisconceptionTarget(profile, request(a, { events })).status).toBe("trusted");
		expect(resolveTrustedMisconceptionTarget(profile, request(b, { events, course_id: "course_b" })).status)
			.toBe("trusted");
	});

	it("T08: a versioned id that no longer matches its content is refused", async () => {
		const dir = await freshDir();
		const v2 = createMisconceptionId("concept_a", D);
		await seed(dir, [misc({ misconception_id: v2, description: "被改过的描述" })]);
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const result = resolveTrustedMisconceptionTarget(profile, request(profile.misconceptions[0]!, { events }));
		expect(result.status).toBe("identity_conflict");
	});

	it("T09: asking for a target under another concept is refused", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_a", concept_id: "concept_a", description: D })]);
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const result = resolveTrustedMisconceptionTarget(profile, request(profile.misconceptions[0]!, {
			events,
			concept_id: "concept_b",
		}));
		expect(result.status).toBe("ownership_mismatch");
	});

	it("T10: a different course is refused", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_a", description: D })]);
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const result = resolveTrustedMisconceptionTarget(profile, request(profile.misconceptions[0]!, {
			events,
			course_id: "course_b",
		}));
		expect(result.status).toBe("course_mismatch");
		expect(result.course).toEqual({ verdict: "mismatch", course_id: "course_a" });
	});

	it("T11: an unclassified target is refused", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		await recordEventAndUpdateProfile(dir, candidate(undefined, "未归类误区"));
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const target = profile.misconceptions[0]!;
		const result = resolveTrustedMisconceptionTarget(profile, request(target, { events, course_id: "course_a" }));
		expect(result.status).toBe("unclassified");
	});

	it("T12 + P02: a provable cross-concept reference is a conflict", async () => {
		const dir = await freshDir();
		await seed(dir, [], [
			state(),
			state({ concept_id: "concept_b", concept_name: "Python 作用域", domain: "python", course_id: "course_b" }),
		]);
		const foreign = await recordEventAndUpdateProfile(dir, candidate("concept_b", D));
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [misc({
				misconception_id: "misc_old_a",
				description: D,
				evidence_ids: [foreign.event.event_id],
			})];
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const result = resolveTrustedMisconceptionTarget(profile, request(profile.misconceptions[0]!, { events }));
		expect(result.status).toBe("provenance_conflict");
		expect(result.provenance?.conflict_refs).toEqual([foreign.event.event_id]);

		// The same record cannot be linked through the agent path either.
		const before = await eventsCount(dir);
		await expect(tool(dir, "course_a")
			.execute("c1", linkParams("misc_old_a"), undefined, undefined, ctx()))
			.rejects.toMatchObject({ code: "MISCONCEPTION_PROVENANCE_CONFLICT" });
		expect(await eventsCount(dir)).toBe(before);
	});

	it("T13: an unverifiable history is never trusted", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_unknown", description: D })]);
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const result = resolveTrustedMisconceptionTarget(profile, request(profile.misconceptions[0]!, { events }));
		expect(result.status).toBe("provenance_unknown");
		expect(result.status).not.toBe("trusted");
	});

	it("T14: a formal decision without the ledger or the course context is refused", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_a", description: D })]);
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const target = profile.misconceptions[0]!;
		expect(resolveTrustedMisconceptionTarget(profile, request(target)).status).toBe("context_missing");
		expect(resolveTrustedMisconceptionTarget(profile, request(target, {
			course_id: undefined,
		})).status).toBe("context_missing");
		expect(() => assertMisconceptionEvidenceTarget(profile, {
			concept_id: "concept_a",
			misconception_id: "misc_a",
			course_id: "course_a",
		}, { provenancePolicy: "require_trusted" }))
			.toThrow(expect.objectContaining({ code: "MISCONCEPTION_CONTEXT_MISSING" }) as unknown as Error);
		void events;
	});

	it("T15: plain historical reads stay available for records the authority refuses", async () => {
		const dir = await freshDir();
		await seed(dir, [
			misc({ misconception_id: "misc_old_a", description: D }),
			misc({ misconception_id: "misc_old_b", description: D }),
		]);
		const profile = await loadProfile(dir);
		expect(resolveMisconceptionByDescription(profile, "concept_a", D).status).toBe("ambiguous");
		expect(resolveMisconceptionById(profile, "misc_old_a", "concept_a").misconception?.misconception_id)
			.toBe("misc_old_a");
		expect(resolveMisconceptionById(profile, "misc_old_b", "concept_a").misconception?.misconception_id)
			.toBe("misc_old_b");
		expect(profile.misconceptions).toHaveLength(2);
	});

	it("G15: B1 can branch on the resolver without re-implementing any identity rule", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const target = profile.misconceptions[0]!;
		// A B1 request only needs the target id, the concept, the course it
		// teaches in and the ledger handle.
		const trusted: TrustedMisconceptionTargetResult = resolveTrustedMisconceptionTarget(profile, {
			misconception_id: target.misconception_id,
			concept_id: "concept_a",
			course_id: "course_a",
			provenance_policy: "require_trusted",
			events,
		});
		expect(trusted).toMatchObject({ status: "trusted", course: { verdict: "matched" } });
		expect(trusted.misconception?.misconception_id).toBe(target.misconception_id);
		expect(trusted.provenance?.proof_refs).toHaveLength(1);
		const otherCourse = resolveTrustedMisconceptionTarget(profile, {
			misconception_id: target.misconception_id,
			concept_id: "concept_a",
			course_id: "course_b",
			provenance_policy: "require_trusted",
			events,
		});
		expect(otherCourse.status).toBe("course_mismatch");
	});
});

// ---------------------------------------------------------------- C03: P01–P14

describe("E5.2-B0-Closure C03: provenance and effective evidence", () => {
	it("P03: ordinary evidence of the same concept is not a source for a specific target", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const plain = await recordEventAndUpdateProfile(dir, evidenceEvent({ course_id: "course_a" }));
		expect(plain.event.evidence?.misconception_id).toBeUndefined();
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [misc({
				misconception_id: "misc_plain",
				description: D,
				evidence_ids: [plain.event.evidence!.evidence_id],
			})];
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const provenance = assessMisconceptionProvenance(profile, events, profile.misconceptions[0]!);
		expect(provenance.trust).toBe("provenance_unknown");
		expect(provenance.proof_refs).toEqual([]);
		expect(provenance.refs[0]).toMatchObject({ kind: "unverified", proof: false });
	});

	it("P04: evidence linked to another misconception is a conflict", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const other = await recordEventAndUpdateProfile(dir, evidenceEvent({
			misconception_id: "misc_other",
			course_id: "course_a",
		}));
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [
				misc({ misconception_id: "misc_target", description: D, evidence_ids: [other.event.evidence!.evidence_id] }),
				misc({ misconception_id: "misc_other", description: "另一条描述" }),
			];
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const target = profile.misconceptions.find((item) => item.misconception_id === "misc_target")!;
		const provenance = assessMisconceptionProvenance(profile, events, target);
		expect(provenance.trust).toBe("provenance_conflict");
		expect(provenance.conflict_refs).toEqual([other.event.evidence!.evidence_id]);
	});

	it("P05: a server-owned attempt evidence proves an association", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_formal", description: D })]);
		const formal = formalEvidenceEvent({ misconception_id: "misc_formal", attempt_id: "att_1", course_id: "course_a" });
		await recordEventAndUpdateProfile(dir, formal, {
			validate: (profile, events) => {
				assertMisconceptionEvidenceTarget(profile, formal.evidence!, { events, provenancePolicy: "allow_unknown" });
			},
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const target = profile.misconceptions[0]!;
		const provenance = assessMisconceptionProvenance(profile, events, target);
		expect(provenance.trust).toBe("trusted");
		expect(provenance.refs[0]).toMatchObject({ kind: "evidence", proof: true });
		expect(resolveTrustedMisconceptionTarget(profile, request(target, { events })).status).toBe("trusted");
	});

	it("P06 + P07 + P12: missing, empty and manual-only histories are unknown, never polluted", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [
				misc({ misconception_id: "misc_missing", description: "缺失来源", evidence_ids: ["evd_missing"] }),
				misc({
					misconception_id: "misc_manual",
					description: "人工误区",
					status: "repairing",
					severity: 0.8,
					repair_strategy: "对比练习",
					manual: {
						status: { at_seq: 5, edit: 1 },
						severity: { at_seq: 5, edit: 2 },
						repair_strategy: { at_seq: 5, edit: 3 },
					},
				}),
			];
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		for (const target of profile.misconceptions) {
			const provenance = assessMisconceptionProvenance(profile, events, target);
			expect(provenance.trust).toBe("provenance_unknown");
			expect(provenance.conflict_refs).toEqual([]);
		}
		// A manual record keeps its human fields: provenance never rewrites them.
		expect(profile.misconceptions[1]?.status).toBe("repairing");
		expect(profile.misconceptions[1]?.repair_strategy).toBe("对比练习");
	});

	it("P08: a conflict outranks an otherwise valid reference", async () => {
		const dir = await freshDir();
		await seed(dir, [], [
			state(),
			state({ concept_id: "concept_b", course_id: "course_b" }),
		]);
		const own = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const foreign = await recordEventAndUpdateProfile(dir, candidate("concept_b", D));
		await mutateProfile(dir, (profile) => {
			const target = profile.misconceptions.find((item) => item.concept_id === "concept_a")!;
			target.evidence_ids = [own.event.event_id, foreign.event.event_id];
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const target = profile.misconceptions.find((item) => item.concept_id === "concept_a")!;
		expect(assessMisconceptionProvenance(profile, events, target).trust).toBe("provenance_conflict");
		expect(resolveTrustedMisconceptionTarget(profile, request(target, { events })).status).toBe("provenance_conflict");
	});

	it("P09 + P10 + C09: a correction changes the effective result, not the identity attribution", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_link", description: D })]);
		const linked = evidenceEvent({ misconception_id: "misc_link", course_id: "course_a" });
		const recorded = await recordEventAndUpdateProfile(dir, linked, {
			validate: (profile, events) => {
				assertMisconceptionEvidenceTarget(profile, linked.evidence!, { events, provenancePolicy: "allow_unknown" });
			},
		});
		const beforeProfile = await loadProfile(dir);
		const before = assessMisconceptionProvenance(beforeProfile, await loadEvents(dir), beforeProfile.misconceptions[0]!);

		const correction = createEvidenceCorrectionEvent("default", {
			evidence_id: recorded.event.evidence!.evidence_id,
			corrected_result: "unknown",
			reason: "人工复核",
		});
		await recordEventAndUpdateProfile(dir, correction);

		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const target = profile.misconceptions[0]!;
		const after = assessMisconceptionProvenance(profile, events, target);
		const effective = buildEffectiveEvidence(events).items
			.find((item) => item.evidence.evidence_id === recorded.event.evidence!.evidence_id)!;

		// 1. the ledger keeps the original fact
		expect(events.find((event) => event.event_id === recorded.event.event_id)?.evidence?.result).toBe("correct");
		// 2. the effective view carries the corrected result
		expect(effective.evidence.result).toBe("unknown");
		// 3. the identity attribution is untouched by the correction
		expect(effective.evidence.concept_id).toBe("concept_a");
		expect(effective.evidence.misconception_id).toBe("misc_link");
		// 4. provenance reads the effective result and the same reference
		expect(after.refs).toEqual([expect.objectContaining({
			id: recorded.event.evidence!.evidence_id,
			kind: "asserted",
			effective_result: "unknown",
			corrected: true,
		})]);
		expect(after.refs.map((ref) => ref.id)).toEqual(before.refs.map((ref) => ref.id));
		expect(after.trust).toBe(before.trust);
		// The repair transition is revoked by the correction, as before.
		expect(target.status).toBe("active");
	});

	it("P11: an unknown target cannot upgrade itself through the agent's own link", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_unknown", description: D })]);
		const beforeProfile = await loadProfile(dir);
		expect(assessMisconceptionProvenance(beforeProfile, await loadEvents(dir), beforeProfile.misconceptions[0]!).trust)
			.toBe("provenance_unknown");

		// `allow_unknown` lets the agent keep recording an association...
		await tool(dir, "course_a").execute("c1", linkParams("misc_unknown"), undefined, undefined, ctx());
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const provenance = assessMisconceptionProvenance(profile, events, profile.misconceptions[0]!);
		// ...but the association it wrote is a claim, not a proof.
		expect(provenance.trust).toBe("provenance_unknown");
		expect(provenance.refs[0]).toMatchObject({ kind: "asserted", proof: false });
		expect(resolveTrustedMisconceptionTarget(profile, request(profile.misconceptions[0]!, { events })).status)
			.toBe("provenance_unknown");
		expect(() => assertMisconceptionEvidenceTarget(profile, {
			concept_id: "concept_a",
			misconception_id: "misc_unknown",
			course_id: "course_a",
		}, { events, provenancePolicy: "require_trusted" }))
			.toThrow(expect.objectContaining({ code: "MISCONCEPTION_PROVENANCE_UNTRUSTED" }) as unknown as Error);
	});

	it("P13: an unknown-history record stays readable and editable", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_unknown", description: D })]);
		const profile = await loadProfile(dir);
		expect(profile.misconceptions.map((item) => item.misconception_id)).toEqual(["misc_unknown"]);
		expect(resolveMisconceptionById(profile, "misc_unknown", "concept_a").status).toBe("resolved");
		expect(resolveMisconceptionByDescription(profile, "concept_a", D).status).toBe("resolved");
		expect(canonicalizeMisconceptionDescription(profile.misconceptions[0]!.description)).toBe(D);
	});

	it("P14 + C10: a rebuild reproduces the same provenance verdict", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const beforeProfile = await loadProfile(dir);
		const beforeEvents = await loadEvents(dir);
		const before = resolveTrustedMisconceptionTarget(beforeProfile, request(beforeProfile.misconceptions[0]!, {
			events: beforeEvents,
		})).status;

		await rebuildLearnerProjection(dir);
		const afterProfile = await loadProfile(dir);
		const afterEvents = await loadEvents(dir);
		const after = resolveTrustedMisconceptionTarget(afterProfile, request(afterProfile.misconceptions[0]!, {
			events: afterEvents,
		})).status;
		expect(after).toBe(before);
		expect(after).toBe("trusted");
		expect(afterProfile.misconceptions[0]?.evidence_ids).toEqual(beforeProfile.misconceptions[0]?.evidence_ids);
	});
});

// ---------------------------------------------------------------- C04: C01–C10

describe("E5.2-B0-Closure C04: deterministic ordering and idempotency", () => {
	it("C01 + C02: the same key replays, different content conflicts", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_a", description: D })]);
		const make = () => evidenceEvent({ misconception_id: "misc_a", course_id: "course_a", dedupe_key: "key_c01" });
		const validate = (event: LearningEvent) => (profile: LearnerProfile, events: readonly LearningEvent[]) => {
			assertMisconceptionEvidenceTarget(profile, event.evidence!, { events, provenancePolicy: "allow_unknown" });
		};
		const first = make();
		const retry = make();
		const results = await Promise.all([
			recordEventAndUpdateProfile(dir, first, { validate: validate(first) }),
			recordEventAndUpdateProfile(dir, retry, { validate: validate(retry) }),
		]);
		expect(results.map((item) => item.status).sort()).toEqual(["duplicate", "recorded"]);
		expect(await eventsCount(dir)).toBe(1);

		const conflicting = evidenceEvent({
			misconception_id: "misc_a",
			course_id: "course_a",
			dedupe_key: "key_c01",
			result: "incorrect",
		});
		await expect(recordEventAndUpdateProfile(dir, conflicting, { validate: validate(conflicting) }))
			.rejects.toMatchObject({ code: "LEARNING_RECORD_CONFLICT" });
		expect(await eventsCount(dir)).toBe(1);
	});

	it("C03: a target invalidated before commit refuses the link with no ledger row", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_a", description: D })]);
		const before = await eventsCount(dir);
		const order: string[] = [];
		let calls = 0;
		// The legal invalidation runs between the tool's session pre-check and
		// the store's commit-time check, so the order is deterministic.
		const execute = tool(dir, async () => {
			calls += 1;
			if (calls === 1) {
				order.push("precheck");
				await forgetCourseProfileData(dir, "course_a");
				order.push("invalidated");
			} else {
				order.push("commit-check");
			}
			return { status: "course" as const, courseId: "course_a" };
		});
		await expect(execute.execute("c1", linkParams("misc_a"), undefined, undefined, ctx()))
			.rejects.toMatchObject({ code: "MISCONCEPTION_NOT_FOUND" });
		expect(order).toEqual(["precheck", "invalidated", "commit-check"]);
		expect(await eventsCount(dir)).toBe(before);
		const profile = await loadProfile(dir);
		expect(profile.misconceptions).toHaveLength(0);
	});

	it("C04: a committed link stays a ledger fact when the target is invalidated afterwards", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_a", description: D })]);
		const execute = tool(dir, "course_a");
		await execute.execute("c1", linkParams("misc_a"), undefined, undefined, ctx());
		const afterLink = await eventsCount(dir);
		expect(afterLink).toBe(1);
		expect((await loadProfile(dir)).misconceptions[0]?.evidence_ids).toHaveLength(1);

		await forgetCourseProfileData(dir, "course_a");
		const events = await loadEvents(dir);
		expect(events).toHaveLength(afterLink);
		expect(events[0]?.evidence?.misconception_id).toBe("misc_a");
		expect((await loadProfile(dir)).misconceptions).toHaveLength(0);
	});

	it("C07 + C08: an illegal request leaves no trace and a later legal one succeeds", async () => {
		const dir = await freshDir();
		await seed(dir, [
			misc({ misconception_id: "misc_old_a", description: D }),
			misc({ misconception_id: "misc_old_b", description: D }),
			misc({ misconception_id: "misc_clean", description: "另一条描述" }),
		]);
		const execute = tool(dir, "course_a");
		await expect(execute.execute("c1", linkParams("misc_old_a"), undefined, undefined, ctx()))
			.rejects.toMatchObject({ code: "MISCONCEPTION_AMBIGUOUS" });
		expect(await eventsCount(dir)).toBe(0);

		const legal = linkParams("misc_clean", { dedupe_key: "key_c08" });
		await execute.execute("c2", legal, undefined, undefined, ctx());
		expect(await eventsCount(dir)).toBe(1);
		// A retry of the committed link replays instead of writing again.
		await execute.execute("c3", legal, undefined, undefined, ctx());
		expect(await eventsCount(dir)).toBe(1);
		const profile = await loadProfile(dir);
		expect(profile.misconceptions.find((item) => item.misconception_id === "misc_clean")?.evidence_ids).toHaveLength(1);
	});
});

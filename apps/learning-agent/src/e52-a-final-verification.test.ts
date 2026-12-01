import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Persistent fixtures use real fsync/mutex paths; give them the same ceiling as
// the other learner-store suites.
vi.setConfig({ testTimeout: 20_000, hookTimeout: 20_000 });

import { applyEvidenceToLinkedMisconception, projectLearnerKnowledge } from "./memory/learner/state-engine.js";
import {
	createEvidenceCorrectionEvent,
	createLearningEvidenceEvent,
	evidenceWeight,
} from "./memory/learner/evidence.js";
import { buildEffectiveEvidence } from "./memory/learner/corrections.js";
import {
	loadEvents,
	loadProfile,
	mutateProfile,
	rebuildLearnerProjection,
	recordEventAndUpdateProfile,
} from "./memory/learner/profile-store.js";
import { createLearningEvent } from "./memory/learner/types.js";
import type { StoredEvent } from "./memory/learner/event-log.js";
import { recommendNextLearningActions } from "./learning/recommendations.js";
import { buildEvidenceFromAssessment, RUBRIC_EVALUATION_CONFIDENCE } from "./learning/evidence-adapter.js";
import type {
	KnowledgeState,
	LearningAttempt,
	LearningEvent,
	LearningQuestion,
	LearnerProfile,
	Misconception,
	ValidatedLearningAssessment,
} from "./memory/learner/types.js";

/**
 * E5.2-A-Final — correction experiments. No production code is modified.
 *
 * Three groups:
 * - G0C/G1C: strictly controlled adapter comparison (only the link differs);
 * - A19F: a real correction event against the persisted ledger;
 * - A20-F1..F4: real persistent rebuilds;
 * - ID01..ID08: misconception identity collisions through the real creation
 *   entry (`derived_signals.misconception_candidates` folded by projection).
 *
 * Defect-labelled assertions describe the *current* production behaviour so a
 * regression cannot silently "fix" the audit; they are marked `DEFECT`.
 */

const ASOF = new Date("2026-12-01T00:00:00.000Z");

function log(id: string, payload: Record<string, unknown>): void {
	console.log(`E52AF ${JSON.stringify({ id, ...payload })}`);
}

function state(overrides: Partial<KnowledgeState> = {}): KnowledgeState {
	return {
		concept_id: "concept_a",
		concept_name: "significant 与 important 的语境区别",
		domain: "english",
		course_id: "course_a",
		mastery: 0.4,
		confidence: 0.5,
		stability: 0.2,
		evidence_ids: ["ev_seed"],
		diagnosis: "",
		next_actions: [],
		origin: "derived",
		state_label: "misconception",
		last_practiced_at: "2026-11-28T00:00:00.000Z",
		last_successful_retrieval_at: "2026-11-28T00:00:00.000Z",
		retrieval_count: 2,
		last_result: "correct",
		...overrides,
	};
}

function misc(id: string, overrides: Partial<Misconception> = {}): Misconception {
	return {
		misconception_id: id,
		concept_id: "concept_a",
		description: "认为 significant 和 important 在所有语境中都可以无条件互换",
		status: "active",
		severity: 0.6,
		confidence: 0.6,
		first_seen_at: "2026-11-01T00:00:00.000Z",
		last_seen_at: "2026-11-20T00:00:00.000Z",
		evidence_ids: [],
		repair_strategy: "",
		...overrides,
	};
}

function profile(misconceptions: Misconception[], states: KnowledgeState[] = [state()]): LearnerProfile {
	return {
		learner_id: "audit_learner",
		version: 7,
		updated_at: "2026-11-30T00:00:00.000Z",
		goals: [],
		knowledge_states: states,
		misconceptions,
		preferences: { explanation_style: [], practice_style: [], feedback_tone: [], avoid: [] },
		profile_summary: "",
	};
}

// ------------------------------------------------------------------ G0C / G1C

const MODEL = { provider_id: "p", model_id: "m", model_version: "1", version_source: "provider_reported" } as const;

function question(): LearningQuestion {
	return {
		question_id: "q_audit",
		question_version: "v1",
		concept_id: "concept_a",
		prompt: "解释 significant 的语境",
		kind: "application",
		rubric_version: "r1",
		rubric: [{ criterion_id: "c1", description: "说明", weight: 1 }],
		hints: ["h1", "h2"],
		reference_answer: "私有答案",
	};
}

function assessment(overrides: Partial<ValidatedLearningAssessment> = {}): ValidatedLearningAssessment {
	return {
		session_id: "s_audit",
		attempt_id: "att_audit",
		question_id: "q_audit",
		question_version: "v1",
		rubric_version: "r1",
		model: MODEL,
		hints: { through_sequence: 0, exposure_ids: [], hint_level: 0, answer_revealed: false },
		result: "correct",
		score: 1,
		feedback: "ok",
		criteria: [{ criterion_id: "c1", judgment: "met", explanation: "ok" }],
		assessed_at: "2026-12-01T00:00:00.000Z",
		...overrides,
	};
}

function attempt(a: ValidatedLearningAssessment = assessment()): LearningAttempt {
	return {
		session_id: "s_audit",
		attempt_id: "att_audit",
		question_id: "q_audit",
		question_version: "v1",
		answer: "answer",
		accepted_at: "2026-12-01T00:00:00.000Z",
		accepted_revision: 1,
		question: question(),
		hints: a.hints,
		evaluation_attempts: 1,
		progress: { stage: "evaluated", assessment: a },
	};
}

/**
 * One B2 event, two isolated copies: the only difference is the injected link.
 * The caller supplies a single base event, so `evidence_id`, kind, hint, score,
 * result and evaluator confidence are literally the same values in both groups.
 */
function controlledGroup(id: string, baseEvent: LearningEvent, linked: boolean) {
	const copy: LearningEvent = structuredClone(baseEvent);
	if (linked) copy.evidence!.misconception_id = "M1";
	const p = profile([misc("M1")]);
	const weight = evidenceWeight(copy.evidence!);
	const changed = applyEvidenceToLinkedMisconception(p, copy.evidence!);
	// Same projector the recommender receives in production.
	const derived = projectLearnerKnowledge(p, [copy], ASOF);
	const withDerived: LearnerProfile = { ...p, knowledge_states: derived.map((item) => ({ ...state(), ...item })) };
	const rec = recommendNextLearningActions(withDerived, ASOF, { conceptId: "concept_a", limit: 5 })[0];
	const value = copy.evidence!;
	const observation = {
		id,
		path: "b2-adapter",
		evidence_id: value.evidence_id,
		evidence_kind: value.kind,
		evidence_weight: weight,
		hint_level: value.hint_level,
		result: value.result,
		score: value.score,
		evaluator: value.evaluator,
		evaluator_confidence: value.evaluator_confidence,
		misconception_id: value.misconception_id ?? "N/A",
		changed,
		M1: p.misconceptions[0]?.status,
		evidence_ids: p.misconceptions[0]?.evidence_ids,
		label: withDerived.knowledge_states[0]?.state_label,
		mastery: withDerived.knowledge_states[0]?.mastery,
		confidence: withDerived.knowledge_states[0]?.confidence,
		action: rec?.action ?? null,
		reason: rec?.reason_code ?? null,
	};
	log(id, observation);
	return observation;
}

describe("E5.2-A-Final G0C/G1C: strictly controlled adapter comparison", () => {
	const base = buildEvidenceFromAssessment(attempt(), "audit_learner", ASOF);

	it("G0C: formal B2 event, no misconception link", () => {
		const r = controlledGroup("G0C", base, false);
		expect(r.misconception_id).toBe("N/A");
		expect(r.evaluator_confidence).toBe(RUBRIC_EVALUATION_CONFIDENCE);
		expect(r.M1).toBe("active");
	});

	it("G1C: identical event with only misconception_id added", () => {
		const r = controlledGroup("G1C", base, true);
		expect(r.misconception_id).toBe("M1");
		expect(r.evaluator_confidence).toBe(RUBRIC_EVALUATION_CONFIDENCE);
		expect(r.M1).toBe("repairing");
	});

	it("G1C vs G0C: only the link differs, so every quality input is equal", () => {
		const g0 = controlledGroup("G0C-again", base, false);
		const g1 = controlledGroup("G1C-again", base, true);
		for (const key of ["evidence_id", "evidence_kind", "evidence_weight", "hint_level", "result", "score", "evaluator", "evaluator_confidence"] as const) {
			expect(g1[key]).toEqual(g0[key]);
		}
		log("G1C-G0C", {
			labelDelta: `${g0.label}->${g1.label}`,
			reasonDelta: `${g0.reason}->${g1.reason}`,
			M1Delta: `${g0.M1}->${g1.M1}`,
		});
	});
});

// ------------------------------------------------------- persistent fixtures

let dirs: string[] = [];

async function freshDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "e52a-final-"));
	dirs.push(dir);
	return dir;
}

beforeEach(() => {
	dirs = [];
});

afterEach(async () => {
	await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

async function seed(dir: string, misconceptions: Misconception[], states: KnowledgeState[] = [state()]): Promise<void> {
	await mutateProfile(dir, (p) => {
		p.knowledge_states = states;
		p.misconceptions = misconceptions;
	});
}

function linkedEvidence(conceptId = "concept_a", overrides: Record<string, unknown> = {}): LearningEvent {
	return createLearningEvidenceEvent("audit_learner", {
		concept_id: conceptId,
		kind: "application",
		result: "correct",
		hint_level: 0,
		evaluator: "rubric",
		evaluator_confidence: 0.9,
		session_id: "s_audit",
		misconception_id: "M1",
		...overrides,
	} as never, ASOF);
}

function misconceptionOf(p: LearnerProfile, id = "M1"): Misconception | undefined {
	return p.misconceptions.find((item) => item.misconception_id === id);
}

function labelOf(p: LearnerProfile, conceptId = "concept_a"): string | undefined {
	return p.knowledge_states.find((item) => item.concept_id === conceptId)?.state_label;
}

function recommendationOf(p: LearnerProfile, conceptId = "concept_a") {
	const rec = recommendNextLearningActions(p, ASOF, { conceptId, limit: 5 })[0];
	return { action: rec?.action ?? null, reason: rec?.reason_code ?? null };
}

// ------------------------------------------------------------------ A19-Final

describe("E5.2-A-Final A19F: a real correction revokes the repair transition", () => {
	it("A19F: correct(linked) -> repairing, then correction to unknown -> active", async () => {
		const dir = await freshDir();
		await seed(dir, [misc("M1")]);
		const s0 = await loadProfile(dir);

		const first = await recordEventAndUpdateProfile(dir, linkedEvidence());
		const evidenceId = first.event.evidence!.evidence_id;
		const s1 = await loadProfile(dir);

		expect(misconceptionOf(s1)?.status).toBe("repairing");
		expect(misconceptionOf(s1)?.evidence_ids).toContain(evidenceId);

		const correction = createEvidenceCorrectionEvent("audit_learner", {
			evidence_id: evidenceId,
			corrected_result: "unknown",
			reason: "人工复核：该作答不构成独立回忆",
		}, new Date("2026-12-01T01:00:00.000Z"));
		const second = await recordEventAndUpdateProfile(dir, correction);
		const s2 = await loadProfile(dir);
		// `loadEvents` returns the ledger rows with `seq` assigned by the store;
		// the public type keeps it optional, the ledger contract does not.
		const effective = buildEffectiveEvidence((await loadEvents(dir)) as StoredEvent[]);

		const observation = {
			id: "A19F",
			s0_status: misconceptionOf(s0)?.status,
			s0_version: s0.version,
			evidence_event_id: first.event.event_id,
			evidence_id: evidenceId,
			correction_event_id: second.event.event_id,
			correction_id: second.event.correction?.correction_id,
			s1_status: misconceptionOf(s1)?.status,
			s1_version: s1.version,
			s2_status: misconceptionOf(s2)?.status,
			s2_version: s2.version,
			s2_evidence_ids: misconceptionOf(s2)?.evidence_ids,
			effective_result: effective.evidence.find((item) => item.evidence_id === evidenceId)?.result,
			s2_label: labelOf(s2),
			s2_recommendation: recommendationOf(s2),
		};
		log("A19F", observation);

		// The correction is real: the ledger holds both records, the effective
		// value is unknown, and the derived repair state is revoked.
		expect(effective.evidence.find((item) => item.evidence_id === evidenceId)?.result).toBe("unknown");
		expect(observation.s2_status).toBe("active");
	});
});

// ------------------------------------------------------------------ A20-F1..F4

type Business = {
	status?: string;
	evidence_ids?: string[];
	manual_status?: unknown;
	label?: string;
	mastery?: number;
	confidence?: number;
	action: string | null;
	reason: string | null;
};

function businessOf(p: LearnerProfile): Business {
	return {
		status: misconceptionOf(p)?.status,
		evidence_ids: misconceptionOf(p)?.evidence_ids,
		manual_status: misconceptionOf(p)?.manual?.status,
		label: labelOf(p),
		mastery: p.knowledge_states.find((item) => item.concept_id === "concept_a")?.mastery,
		confidence: p.knowledge_states.find((item) => item.concept_id === "concept_a")?.confidence,
		...recommendationOf(p),
	};
}

async function rebuildAndCompare(id: string, dir: string) {
	const before = await loadProfile(dir);
	const report = await rebuildLearnerProjection(dir);
	const after = await loadProfile(dir);
	const beforeBusiness = businessOf(before);
	const afterBusiness = businessOf(after);
	log(id, {
		id,
		before: beforeBusiness,
		after: afterBusiness,
		rebuild: {
			changed: report.changed,
			events: report.events,
			corrections: report.corrections,
			preservedManualStates: report.preservedManualStates,
			resetDerivedStates: report.resetDerivedStates,
			issues: report.issues,
		},
	});
	return { before: beforeBusiness, after: afterBusiness, report };
}

describe("E5.2-A-Final A20: persistent rebuild keeps business state", () => {
	// Ledger-backed states only: mastery must be reproducible from the events,
	// otherwise the comparison would measure the fixture, not the rebuild.
	it("A20-F1: repairing survives a real rebuild", async () => {
		const dir = await freshDir();
		await seed(dir, [misc("M1")], []);
		await recordEventAndUpdateProfile(dir, linkedEvidence());
		const r = await rebuildAndCompare("A20-F1", dir);
		expect(r.before.status).toBe("repairing");
		expect(r.after).toEqual(r.before);
	});

	it("A20-F2: a later error reactivates and the rebuild keeps it active", async () => {
		const dir = await freshDir();
		await seed(dir, [misc("M1")], []);
		await recordEventAndUpdateProfile(dir, linkedEvidence());
		await recordEventAndUpdateProfile(dir, linkedEvidence("concept_a", {
			result: "incorrect",
			score: 0,
			dedupe_key: "e52a-final-error",
		}));
		const r = await rebuildAndCompare("A20-F2", dir);
		expect(r.before.status).toBe("active");
		expect(r.after).toEqual(r.before);
	});

	it("A20-F3: a corrected-to-unknown evidence rebuilds to active", async () => {
		const dir = await freshDir();
		await seed(dir, [misc("M1")], []);
		const first = await recordEventAndUpdateProfile(dir, linkedEvidence());
		await recordEventAndUpdateProfile(dir, createEvidenceCorrectionEvent("audit_learner", {
			evidence_id: first.event.evidence!.evidence_id,
			corrected_result: "unknown",
			reason: "人工复核",
		}, new Date("2026-12-01T01:00:00.000Z")));
		const r = await rebuildAndCompare("A20-F3", dir);
		expect(r.before.status).toBe("active");
		expect(r.after).toEqual(r.before);
	});

	it("A20-F4: a human-owned status is preserved by the rebuild", async () => {
		const dir = await freshDir();
		await seed(dir, [misc("M1", {
			status: "resolved",
			manual: { status: { at_seq: 9_999, edit: 1 } },
		})], []);
		await recordEventAndUpdateProfile(dir, linkedEvidence());
		const r = await rebuildAndCompare("A20-F4", dir);
		expect(r.after.status).toBe("resolved");
		expect(r.after.manual_status).toEqual({ at_seq: 9_999, edit: 1 });
		expect(r.after).toEqual(r.before);
	});

	/**
	 * DEFECT (scope: profiles whose derived mastery has no ledger source).
	 *
	 * `resetDerivedFields` resets every `origin: "derived"` state to the 0.05
	 * baseline even when its `evidence_ids` cannot be resolved in the ledger —
	 * the comment above it claims the opposite. Incremental projection starts
	 * from the stored mastery, so a state seeded/imported that way loses its
	 * gain on the first rebuild. The misconception fields stay correct; only the
	 * numeric estimate is rewritten.
	 */
	it("A20-F5: a derived mastery without ledger backing is rewritten by the rebuild (DEFECT)", async () => {
		const dir = await freshDir();
		await seed(dir, [misc("M1")], [state({ mastery: 0.4, evidence_ids: ["ev_not_in_ledger"] })]);
		await recordEventAndUpdateProfile(dir, linkedEvidence());
		const r = await rebuildAndCompare("A20-F5", dir);
		expect(r.before.status).toBe("repairing");
		expect(r.after.status).toBe("repairing");
		expect(r.after.mastery).toBeLessThan(r.before.mastery ?? 0);
		// Same relative gain, different baseline: the rebuild replayed the event
		// from 0.05 instead of the stored 0.4.
		const relativeGain = (mastery: number, baseline: number) => (mastery - baseline) / (1 - baseline);
		expect(relativeGain(r.after.mastery ?? 0, 0.05)).toBeCloseTo(relativeGain(r.before.mastery ?? 0, 0.4), 4);
	});
});

// ---------------------------------------------------------------- ID01–ID08

function candidateEvent(conceptId: string, description: string): LearningEvent {
	return createLearningEvent(
		"audit_learner",
		"concept_explained",
		{ concept_ids: [conceptId], session_id: `s_${conceptId}` },
		{ concept: conceptId },
		{ misconception_candidates: [description] },
	);
}

async function recordCandidate(dir: string, conceptId: string, description: string) {
	const result = await recordEventAndUpdateProfile(dir, candidateEvent(conceptId, description));
	const p = await loadProfile(dir);
	return { event: result.event, profile: p };
}

const D_SAME = "混淆两个概念的适用条件";

describe("E5.2-A-Final ID: misconception identity collisions", () => {
	it("ID01: same concept and description appends evidence without duplicating", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const a = await recordCandidate(dir, "concept_a", D_SAME);
		const b = await recordCandidate(dir, "concept_a", D_SAME);
		const items = b.profile.misconceptions;
		log("ID01", {
			id: "ID01",
			count: items.length,
			ids: items.map((item) => item.misconception_id),
			concept_ids: items.map((item) => item.concept_id),
			evidence_counts: items.map((item) => item.evidence_ids.length),
			evidence_ids: items[0]?.evidence_ids,
			first_event: a.event.event_id,
			second_event: b.event.event_id,
		});
		expect(items).toHaveLength(1);
		expect(items[0]?.evidence_ids).toEqual([a.event.event_id, b.event.event_id]);
	});

	it("ID02: same description on another concept merges into the first concept (DEFECT)", async () => {
		const dir = await freshDir();
		await seed(dir, [], [state(), state({ concept_id: "concept_b", concept_name: "Python 作用域", domain: "python", course_id: "course_b" })]);
		const a = await recordCandidate(dir, "concept_a", D_SAME);
		const b = await recordCandidate(dir, "concept_b", D_SAME);
		const items = b.profile.misconceptions;
		log("ID02", {
			id: "ID02",
			count: items.length,
			ids: items.map((item) => item.misconception_id),
			concept_ids: items.map((item) => item.concept_id),
			evidence_counts: items.map((item) => item.evidence_ids.length),
			concept_a_event: a.event.event_id,
			concept_b_event: b.event.event_id,
		});
		// DEFECT: the id is description-only, so concept B's candidate is folded
		// into concept A's record and its event id lands there.
		expect(items).toHaveLength(1);
		expect(items[0]?.concept_id).toBe("concept_a");
		expect(items[0]?.evidence_ids).toContain(b.event.event_id);
	});

	it("ID03: the same description across two courses merges and loses the course-B record (DEFECT)", async () => {
		const dir = await freshDir();
		await seed(dir, [], [
			state({ concept_id: "concept_a", course_id: "course_a" }),
			state({ concept_id: "concept_b", concept_name: "Python 作用域", domain: "python", course_id: "course_b" }),
		]);
		const a = await recordCandidate(dir, "concept_a", D_SAME);
		const b = await recordCandidate(dir, "concept_b", D_SAME);
		const p = b.profile;
		const merged = p.misconceptions[0];
		const courseOf = (conceptId: string) => p.knowledge_states.find((item) => item.concept_id === conceptId)?.course_id;
		const scoped = (courseId: string) => p.misconceptions.filter((item) => courseOf(item.concept_id) === courseId);
		log("ID03", {
			id: "ID03",
			count: p.misconceptions.length,
			merged_id: merged?.misconception_id,
			merged_concept: merged?.concept_id,
			merged_course: merged ? courseOf(merged.concept_id) : null,
			merged_evidence_counts: merged?.evidence_ids.length,
			course_a_events: [a.event.event_id],
			course_b_events: [b.event.event_id],
			course_a_scope: scoped("course_a").map((item) => item.misconception_id),
			course_b_scope: scoped("course_b").map((item) => item.misconception_id),
		});
		expect(p.misconceptions).toHaveLength(1);
		expect(scoped("course_b")).toHaveLength(0);
	});

	it("ID04: two descriptions that normalize to the same id merge (DEFECT)", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		await recordCandidate(dir, "concept_a", "混淆: 适用条件");
		const b = await recordCandidate(dir, "concept_a", "混淆/适用条件");
		const items = b.profile.misconceptions;
		log("ID04", {
			id: "ID04",
			count: items.length,
			ids: items.map((item) => item.misconception_id),
			descriptions: items.map((item) => item.description),
		});
		expect(items).toHaveLength(1);
		expect(items[0]?.misconception_id).toBe("misc_混淆_适用条件");
	});

	it("ID05: descriptions sharing the first 24 normalized characters merge (DEFECT)", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const prefix = "abcdefghijklmnopqrstuvwx"; // exactly 24 chars
		await recordCandidate(dir, "concept_a", `${prefix}-one`);
		const b = await recordCandidate(dir, "concept_a", `${prefix}-two`);
		const items = b.profile.misconceptions;
		log("ID05", {
			id: "ID05",
			count: items.length,
			ids: items.map((item) => item.misconception_id),
			descriptions: items.map((item) => item.description),
		});
		expect(items).toHaveLength(1);
		expect(items[0]?.misconception_id).toBe(`misc_${prefix}`);
	});

	it("ID06: Chinese descriptions get stable ids but collide after the 24-char cut (DEFECT)", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const prefix = Array.from("中文误区描述截断验证前缀超过二十四个字符的两种情况").slice(0, 24).join("");
		expect([...prefix]).toHaveLength(24);
		await recordCandidate(dir, "concept_a", `${prefix}情况甲`);
		const b = await recordCandidate(dir, "concept_a", `${prefix}情况乙`);
		const items = b.profile.misconceptions;
		log("ID06", {
			id: "ID06",
			count: items.length,
			ids: items.map((item) => item.misconception_id),
			id_lengths: items.map((item) => [...item.misconception_id].length),
			descriptions: items.map((item) => item.description),
		});
		expect(items).toHaveLength(1);
		expect(items[0]?.misconception_id.startsWith("misc_中文")).toBe(true);
	});

	it("ID07: a new candidate does not resurrect a repairing record", async () => {
		const dir = await freshDir();
		await seed(dir, [misc("misc_混淆两个概念的适用条件", {
			concept_id: "concept_a",
			description: D_SAME,
			status: "repairing",
		})]);
		const b = await recordCandidate(dir, "concept_a", D_SAME);
		const item = b.profile.misconceptions[0];
		log("ID07", {
			id: "ID07",
			status: item?.status,
			evidence_counts: item?.evidence_ids.length,
		});
		expect(item?.status).toBe("repairing");
	});

	it("ID08: after the cross-course merge, course B cannot read its own record", async () => {
		const dir = await freshDir();
		await seed(dir, [], [
			state({ concept_id: "concept_a", course_id: "course_a" }),
			state({ concept_id: "concept_b", concept_name: "Python 作用域", domain: "python", course_id: "course_b" }),
		]);
		const a = await recordCandidate(dir, "concept_a", D_SAME);
		const b = await recordCandidate(dir, "concept_b", D_SAME);
		const p = b.profile;
		const courseOf = (conceptId: string) => p.knowledge_states.find((item) => item.concept_id === conceptId)?.course_id;
		const merged = p.misconceptions[0];
		log("ID08", {
			id: "ID08",
			concept_a_event: a.event.event_id,
			concept_b_event: b.event.event_id,
			merged_concept: merged?.concept_id,
			merged_evidence_counts: merged?.evidence_ids.length,
			course_a_scope: p.misconceptions.filter((item) => courseOf(item.concept_id) === "course_a").length,
			course_b_scope: p.misconceptions.filter((item) => courseOf(item.concept_id) === "course_b").length,
		});
		expect(p.misconceptions.filter((item) => courseOf(item.concept_id) === "course_b")).toHaveLength(0);
	});
});

import { describe, expect, it } from "vitest";
import { applyEvidenceToLinkedMisconception, projectLearnerKnowledge } from "./memory/learner/state-engine.js";
import { createLearningEvidenceEvent } from "./memory/learner/evidence.js";
import { recommendNextLearningActions } from "./learning/recommendations.js";
import { buildEvidenceFromAssessment } from "./learning/evidence-adapter.js";
import type {
	LearnerProfile,
	KnowledgeState,
	Misconception,
	LearningEvidence,
	LearningAttempt,
	LearningQuestion,
	ValidatedLearningAssessment,
} from "./memory/learner/types.js";

/**
 * E5.2-A — controlled audit experiments. No production code is modified.
 *
 * Every experiment calls the real state engine / adapter / recommender with an
 * isolated in-memory profile and prints a machine-readable result line
 * (`E52A {...}`) so the audit can quote actual behaviour.
 */

const ASOF = new Date("2026-12-01T00:00:00.000Z");

function log(id: string, payload: Record<string, unknown>): void {
	console.log(`E52A ${JSON.stringify({ id, ...payload })}`);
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
		description: id === "M1"
			? "认为 significant 和 important 在所有语境中都可以无条件互换"
			: id === "M2"
				? "认为 significant 只能表示统计显著性"
				: "Python 作用域误区",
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

function evidence(overrides: Record<string, unknown> = {}): { event: ReturnType<typeof createLearningEvidenceEvent>; value: LearningEvidence } {
	const event = createLearningEvidenceEvent("audit_learner", {
		concept_id: "concept_a",
		kind: "application",
		result: "correct",
		hint_level: 0,
		evaluator: "rubric",
		evaluator_confidence: 0.9,
		...overrides,
	} as never, ASOF);
	if (!event.evidence) throw new Error("fixture evidence missing");
	return { event, value: event.evidence };
}

function statusOf(p: LearnerProfile, id: string): string | undefined {
	return p.misconceptions.find((item) => item.misconception_id === id)?.status;
}

function recommendation(p: LearnerProfile) {
	const derived = projectLearnerKnowledge(p, [], ASOF);
	const withDerived: LearnerProfile = { ...p, knowledge_states: derived.map((item) => ({ ...state(), ...item })) };
	const list = recommendNextLearningActions(withDerived, ASOF, { conceptId: "concept_a", limit: 5 });
	const first = list[0];
	return first
		? { action: first.action, reason: first.reason_code, label: withDerived.knowledge_states[0]?.state_label }
		: { action: null, reason: null, label: withDerived.knowledge_states[0]?.state_label };
}

describe("E5.2-A A01–A12: evidence link and quality", () => {
	it("A01: correct evidence without a misconception id keeps M1 active", () => {
		const p = profile([misc("M1")]);
		const { value } = evidence();
		const changed = applyEvidenceToLinkedMisconception(p, value);
		log("A01", { changed, M1: statusOf(p, "M1") });
		expect(changed).toBe(false);
		expect(statusOf(p, "M1")).toBe("active");
	});

	it("A02: qualified correct evidence linked to M1 moves it to repairing", () => {
		const p = profile([misc("M1")]);
		const { value } = evidence({ misconception_id: "M1" });
		const changed = applyEvidenceToLinkedMisconception(p, value);
		log("A02", { changed, M1: statusOf(p, "M1"), evidenceIds: p.misconceptions[0]!.evidence_ids.length });
		expect(changed).toBe(true);
		expect(statusOf(p, "M1")).toBe("repairing");
	});

	it("A03: M1 evidence leaves the sibling M2 untouched", () => {
		const p = profile([misc("M1"), misc("M2")]);
		const { value } = evidence({ misconception_id: "M1" });
		applyEvidenceToLinkedMisconception(p, value);
		log("A03", { M1: statusOf(p, "M1"), M2: statusOf(p, "M2") });
		expect(statusOf(p, "M1")).toBe("repairing");
		expect(statusOf(p, "M2")).toBe("active");
	});

	it("A04: an unknown misconception id changes nothing", () => {
		const p = profile([misc("M1")]);
		const { value } = evidence({ misconception_id: "M_missing" });
		const changed = applyEvidenceToLinkedMisconception(p, value);
		log("A04", { changed, M1: statusOf(p, "M1"), evidenceIds: p.misconceptions[0]!.evidence_ids.length });
		expect(changed).toBe(false);
		expect(statusOf(p, "M1")).toBe("active");
		expect(p.misconceptions[0]!.evidence_ids).toEqual([]);
	});

	it("A05: a misconception id under another concept is ignored", () => {
		const p = profile([misc("M1"), misc("M2", { concept_id: "concept_b" })]);
		const { value } = evidence({ misconception_id: "M2" });
		const changed = applyEvidenceToLinkedMisconception(p, value);
		log("A05", { changed, M2: statusOf(p, "M2"), concept: p.misconceptions[1]!.concept_id });
		expect(changed).toBe(false);
		expect(statusOf(p, "M2")).toBe("active");
	});

	it("A06: a course-A evidence cannot move a course-B concept's misconception", () => {
		const p = profile([misc("M3", { concept_id: "concept_b" })], [state({ concept_id: "concept_b", course_id: "course_b" })]);
		const { value } = evidence({ concept_id: "concept_a", misconception_id: "M3" });
		const changed = applyEvidenceToLinkedMisconception(p, value);
		log("A06", { changed, M3: statusOf(p, "M3") });
		expect(changed).toBe(false);
		expect(statusOf(p, "M3")).toBe("active");
	});

	it("A07: a revealed-answer success is exposure, not retrieval", () => {
		const p = profile([misc("M1")]);
		const { value } = evidence({ misconception_id: "M1", kind: "exposure", hint_level: 3 });
		applyEvidenceToLinkedMisconception(p, value);
		log("A07", { kind: value.kind, hint: value.hint_level, M1: statusOf(p, "M1") });
		expect(statusOf(p, "M1")).toBe("active");
	});

	it("A08: low evaluator confidence does not repair", () => {
		const p = profile([misc("M1")]);
		const { value } = evidence({ misconception_id: "M1", evaluator_confidence: 0.6 });
		applyEvidenceToLinkedMisconception(p, value);
		log("A08", { confidence: value.evaluator_confidence, M1: statusOf(p, "M1") });
		expect(statusOf(p, "M1")).toBe("active");
	});

	it("A09: hint level 2 does not repair, hint level 1 does", () => {
		const two = profile([misc("M1")]);
		applyEvidenceToLinkedMisconception(two, evidence({ misconception_id: "M1", hint_level: 2 }).value);
		const one = profile([misc("M1")]);
		applyEvidenceToLinkedMisconception(one, evidence({ misconception_id: "M1", hint_level: 1 }).value);
		log("A09", { hint2: statusOf(two, "M1"), hint1: statusOf(one, "M1") });
		expect(statusOf(two, "M1")).toBe("active");
		expect(statusOf(one, "M1")).toBe("repairing");
	});

	it("A10: partial evidence keeps/returns M1 to active", () => {
		const p = profile([misc("M1", { status: "repairing" })]);
		const { value } = evidence({ misconception_id: "M1", result: "partial", score: 0.5 });
		applyEvidenceToLinkedMisconception(p, value);
		log("A10", { M1: statusOf(p, "M1") });
		expect(statusOf(p, "M1")).toBe("active");
	});

	it("A11: incorrect evidence returns M1 to active", () => {
		const p = profile([misc("M1", { status: "repairing" })]);
		const { value } = evidence({ misconception_id: "M1", result: "incorrect", score: 0 });
		applyEvidenceToLinkedMisconception(p, value);
		log("A11", { M1: statusOf(p, "M1") });
		expect(statusOf(p, "M1")).toBe("active");
	});

	it("A12: unknown evidence records the id but does not change status", () => {
		const p = profile([misc("M1")]);
		const { value } = evidence({ misconception_id: "M1", result: "unknown", score: undefined });
		applyEvidenceToLinkedMisconception(p, value);
		log("A12", { M1: statusOf(p, "M1"), evidenceIds: p.misconceptions[0]!.evidence_ids.length });
		expect(statusOf(p, "M1")).toBe("active");
		expect(p.misconceptions[0]!.evidence_ids).toContain(value.evidence_id);
	});
});

describe("E5.2-A A13–A20: sequences, manual stamps, replay", () => {
	it("A13: active -> qualified correct becomes repairing", () => {
		const p = profile([misc("M1")]);
		applyEvidenceToLinkedMisconception(p, evidence({ misconception_id: "M1" }).value);
		log("A13", { M1: statusOf(p, "M1") });
		expect(statusOf(p, "M1")).toBe("repairing");
	});

	it("A14: a second qualified correct does NOT resolve (no auto-resolved path)", () => {
		const p = profile([misc("M1")]);
		applyEvidenceToLinkedMisconception(p, evidence({ misconception_id: "M1" }).value);
		applyEvidenceToLinkedMisconception(p, evidence({ misconception_id: "M1" }).value);
		log("A14", { M1: statusOf(p, "M1") });
		expect(statusOf(p, "M1")).toBe("repairing");
	});

	it("A15: a transfer success does NOT resolve", () => {
		const p = profile([misc("M1")]);
		applyEvidenceToLinkedMisconception(p, evidence({ misconception_id: "M1" }).value);
		applyEvidenceToLinkedMisconception(p, evidence({ misconception_id: "M1", kind: "transfer" }).value);
		log("A15", { M1: statusOf(p, "M1") });
		expect(statusOf(p, "M1")).toBe("repairing");
	});

	it("A16: an error after repairing reactivates", () => {
		const p = profile([misc("M1")]);
		applyEvidenceToLinkedMisconception(p, evidence({ misconception_id: "M1" }).value);
		applyEvidenceToLinkedMisconception(p, evidence({ misconception_id: "M1", result: "incorrect", score: 0 }).value);
		log("A16", { M1: statusOf(p, "M1") });
		expect(statusOf(p, "M1")).toBe("active");
	});

	it("A17: a manual status stamp protects until a newer event sequence", () => {
		const p = profile([misc("M1", { status: "resolved", manual: { status: { at_seq: 100, edit: 1 } } })]);
		const older = evidence({ misconception_id: "M1", result: "incorrect", score: 0 });
		applyEvidenceToLinkedMisconception(p, older.value, { eventSeq: 50 });
		const afterOlder = statusOf(p, "M1");
		const newer = evidence({ misconception_id: "M1", result: "incorrect", score: 0 });
		applyEvidenceToLinkedMisconception(p, newer.value, { eventSeq: 101 });
		const afterNewer = statusOf(p, "M1");
		log("A17", { afterSeq50: afterOlder, afterSeq101: afterNewer });
		expect(afterOlder).toBe("resolved");
		expect(afterNewer).toBe("active");
	});

	it("A18: the same evidence id is not duplicated and does not change twice", () => {
		const p = profile([misc("M1")]);
		const { value } = evidence({ misconception_id: "M1" });
		applyEvidenceToLinkedMisconception(p, value);
		const firstIds = [...p.misconceptions[0]!.evidence_ids];
		const secondChanged = applyEvidenceToLinkedMisconception(p, value);
		log("A18", { firstIds, secondChanged, secondIds: p.misconceptions[0]!.evidence_ids });
		expect(secondChanged).toBe(false);
		expect(p.misconceptions[0]!.evidence_ids).toEqual(firstIds);
	});

	it("A19: this audit does not construct a correction event (see limitation note)", () => {
		const p = profile([misc("M1")]);
		const { value } = evidence({ misconception_id: "M1" });
		applyEvidenceToLinkedMisconception(p, value);
		log("A19", { M1: statusOf(p, "M1"), note: "correction replay covered by existing correction tests; not re-constructed here" });
		expect(statusOf(p, "M1")).toBe("repairing");
	});

	it("A20: projecting the same profile twice is deterministic", () => {
		const p = profile([misc("M1", { status: "repairing" })]);
		const first = projectLearnerKnowledge(p, [], ASOF);
		const second = projectLearnerKnowledge(p, [], ASOF);
		log("A20", { first: first[0]?.state_label, second: second[0]?.state_label });
		expect(second).toEqual(first);
	});
});

describe("E5.2-A R01–R08: recommendation vs misconception status", () => {
	const cases: Array<[string, Misconception[]]> = [
		["R01", [misc("M1", { status: "active" })]],
		["R02", [misc("M1", { status: "repairing" })]],
		["R03", [misc("M1", { status: "resolved" })]],
		["R04", [misc("M1", { status: "stale" })]],
		["R05", [misc("M1", { status: "repairing" }), misc("M2", { status: "active" })]],
		["R06", [misc("M1", { status: "resolved" }), misc("M2", { status: "active" })]],
	];
	for (const [id, list] of cases) {
		it(`${id}: ${list.map((item) => item.status).join("+")}`, () => {
			const p = profile(list);
			const rec = recommendation(p);
			log(id, rec);
			if (id === "R01") expect(rec.reason).toBe("active_misconception");
			if (id === "R02") expect(rec.reason).not.toBe("active_misconception");
			if (id === "R05" || id === "R06") expect(rec.reason).toBe("active_misconception");
		});
	}

	it("R07: an error after repairing reactivates and is recommended again", () => {
		const p = profile([misc("M1", { status: "repairing" })]);
		applyEvidenceToLinkedMisconception(p, evidence({ misconception_id: "M1", result: "incorrect", score: 0 }).value);
		const rec = recommendation(p);
		log("R07", { ...rec, M1: statusOf(p, "M1") });
		expect(statusOf(p, "M1")).toBe("active");
		expect(rec.reason).toBe("active_misconception");
	});

	it("R08: no misconception, low mastery stays a non-misconception recommendation", () => {
		const p = profile([], [state({ state_label: "learning", evidence_ids: ["e1", "e2"], last_result: "incorrect" })]);
		const rec = recommendation(p);
		log("R08", rec);
		expect(rec.reason).not.toBe("active_misconception");
	});
});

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

describe("E5.2-A G0–G5: B2 path vs L1 evidence path", () => {
	function group(id: string, event: ReturnType<typeof createLearningEvidenceEvent>, link: string | undefined) {
		const p = profile([misc("M1")]);
		const value = event.evidence!;
		if (link) value.misconception_id = link;
		const changed = applyEvidenceToLinkedMisconception(p, value);
		const derived = projectLearnerKnowledge(p, [event], ASOF);
		const withDerived: LearnerProfile = { ...p, knowledge_states: derived.map((item) => ({ ...state(), ...item })) };
		const rec = recommendNextLearningActions(withDerived, ASOF, { conceptId: "concept_a", limit: 5 })[0];
		const result = {
			id,
			path: link ? "l1-evidence" : "b2-formal",
			evidenceMisconception: value.misconception_id ?? "N/A",
			result: value.result,
			kind: value.kind,
			hint: value.hint_level,
			confidence: value.evaluator_confidence,
			changed,
			M1: statusOf(p, "M1"),
			label: withDerived.knowledge_states[0]?.state_label,
			reason: rec?.reason_code ?? null,
			action: rec?.action ?? null,
		};
		log(id, result);
		return result;
	}

	it("G0: formal B2 correct, no link", () => {
		const r = group("G0", buildEvidenceFromAssessment(attempt(), "audit_learner", ASOF), undefined);
		expect(r.evidenceMisconception).toBe("N/A");
		expect(r.M1).toBe("active");
	});

	it("G1: L1 correct linked to M1", () => {
		const r = group("G1", evidence({ misconception_id: "M1" }).event, "M1");
		expect(r.M1).toBe("repairing");
	});

	it("G2: formal B2 partial, no link", () => {
		const r = group("G2", buildEvidenceFromAssessment(attempt(assessment({ result: "partial", score: 0.5 })), "audit_learner", ASOF), undefined);
		expect(r.M1).toBe("active");
	});

	it("G3: L1 partial linked to M1", () => {
		const r = group("G3", evidence({ misconception_id: "M1", result: "partial", score: 0.5 }).event, "M1");
		expect(r.M1).toBe("active");
	});

	it("G4: L1 incorrect linked to M1", () => {
		const r = group("G4", evidence({ misconception_id: "M1", result: "incorrect", score: 0 }).event, "M1");
		expect(r.M1).toBe("active");
	});

	it("G5: L1 correct linked but hint level 2 (low quality)", () => {
		const r = group("G5", evidence({ misconception_id: "M1", hint_level: 2 }).event, "M1");
		expect(r.M1).toBe("active");
	});

	it("G1 vs G0: linking changes the misconception and the knowledge label", () => {
		const g0 = group("G0-again", buildEvidenceFromAssessment(attempt(), "audit_learner", ASOF), undefined);
		const g1 = group("G1-again", evidence({ misconception_id: "M1" }).event, "M1");
		log("G1-G0", { labelDelta: `${g0.label}->${g1.label}`, reasonDelta: `${g0.reason}->${g1.reason}` });
		expect(g0.label).toBe("misconception");
		expect(g1.label).not.toBe("misconception");
		expect(g0.reason).toBe("active_misconception");
		expect(g1.reason).not.toBe("active_misconception");
	});
});

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { deriveConceptId, parseQuestionRequest } from "../../learning/question-request.js";
import { createLearnerTools } from "./learner-tools.js";
import { createLearningEvidenceEvent } from "./evidence.js";
import { createLearningEvent, type KnowledgeState, type LearnerProfile } from "./types.js";
import { loadEvents, loadProfile, mutateProfile, recordEventAndUpdateProfile } from "./profile-store.js";
import { projectKnowledge } from "./projection.js";
import { projectKnowledgeState } from "./state-engine.js";
import { collectLearningEvidence } from "./evidence.js";

/**
 * E5.3-A-R2.4 P6 — synthetic Python teaching fixture for concept identity.
 *
 * Classification of the reported 「变量 6%」 / 「Python 变量 9%」 pair:
 *   - exact-string deriveConceptId() hashes a label, so 「变量」 and
 *     「Python 变量」 are two different concept_ids;
 *   - a free-form tool call could mint 「Python 变量」 as an id, creating a
 *     second state for the same real concept inside one course (class B);
 *   - different sub-concepts (变量赋值 / 变量重绑定) must stay distinct (class C);
 *   - different courses keep independent identities (class D).
 */

const roots: string[] = [];
const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
	for (const close of closers.splice(0)) await close().catch(() => undefined);
	for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function freshDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "e53-r24-concept-"));
	roots.push(dir);
	return dir;
}

const LABELS = ["变量", "Python 变量", "Python 中的变量", "变量赋值", "变量重绑定", "可变对象与别名"] as const;

function state(overrides: Partial<KnowledgeState>): KnowledgeState {
	return {
		concept_id: "concept_a",
		concept_name: "变量",
		domain: "general",
		course_id: "course_python",
		mastery: 0.05,
		confidence: 0.35,
		stability: 0.1,
		evidence_ids: [],
		diagnosis: "",
		next_actions: [],
		origin: "derived",
		...overrides,
	};
}

describe("E5.3-A-R2.4 P6: concept identity and evidence consistency", () => {
	it("F01: the same label derives the same course-scoped id across teaching and question requests", () => {
		const courseId = "course_python";
		const variableId = deriveConceptId("变量", { courseId });
		expect(variableId).toMatch(/^concept_[0-9a-f]{12}$/);
		expect(deriveConceptId("  变量  ", { courseId })).toBe(variableId);
		expect(deriveConceptId("变量", { courseId: "course_other" })).not.toBe(variableId);

		const request = parseQuestionRequest({
			concept: "变量",
			allow_model_fallback: true,
			request_id: "req_variable_1",
			expected_revision: 1,
		}, { courseId });
		expect(request.concept_id).toBe(variableId);
		// Explicit ids from the UI are kept verbatim.
		expect(parseQuestionRequest({
			concept: "变量",
			concept_id: variableId,
			allow_model_fallback: true,
			request_id: "req_variable_2",
			expected_revision: 1,
		}, { courseId }).concept_id).toBe(variableId);
	});

	it("reproduces the reported pair: different labels become different ids in one course (classification B)", () => {
		const courseId = "course_python";
		const ids = new Map(LABELS.map((label) => [label, deriveConceptId(label, { courseId })]));
		// Exact-string matching: all six labels are distinct identities.
		expect(new Set(ids.values()).size).toBe(LABELS.length);
		// 「变量」 and 「Python 变量」 are therefore two states unless identity is
		// passed through; this is the duplicate-identity path the model tool used.
		expect(ids.get("变量")).not.toBe(ids.get("Python 变量"));
	});

	it("F02: the same evidence is counted once (duplicate dedupe key and incremental vs rebuild agree)", async () => {
		const dir = await freshDir();
		const conceptId = deriveConceptId("变量", { courseId: "course_python" });
		const event = createLearningEvidenceEvent("default", {
			concept_id: conceptId,
			concept_label: "变量",
			kind: "application",
			result: "incorrect",
			score: 0.23,
			evaluator: "rubric",
			evaluator_confidence: 0.8,
			session_id: "s_python.jsonl",
			dedupe_key: "attempt_python_1",
		});
		const first = await recordEventAndUpdateProfile(dir, event);
		const second = await recordEventAndUpdateProfile(dir, event);
		expect(first.status).toBe("recorded");
		expect(second.status).toBe("duplicate");
		const events = await loadEvents(dir);
		expect(events).toHaveLength(1);
		const profile = await loadProfile(dir);
		const stateAfter = profile.knowledge_states.find((item) => item.concept_id === conceptId)!;
		const evidenceId = event.evidence!.evidence_id;
		// The projection keeps the event id and the evidence id, each exactly once.
		expect(stateAfter.evidence_ids.filter((id) => id === event.event_id)).toHaveLength(1);
		expect(stateAfter.evidence_ids.filter((id) => id === evidenceId)).toHaveLength(1);

		// A full rebuild over the same ledger reaches the same mastery/evidence.
		const rebuilt = projectKnowledge(profile, collectLearningEvidence(events), new Date("2026-11-05T00:02:00.000Z"));
		const projected = projectKnowledgeState(stateAfter, conceptId, collectLearningEvidence(events), {
			asOf: new Date("2026-11-05T00:02:00.000Z"),
		});
		expect(projected.evidence_ids).toEqual(stateAfter.evidence_ids);
		expect(projected.mastery).toBeCloseTo(stateAfter.mastery, 6);
		expect(rebuilt).toBeGreaterThanOrEqual(0);
	});

	it("F03: different courses keep independent concept identities and states", async () => {
		const dir = await freshDir();
		const pythonId = deriveConceptId("变量", { courseId: "course_python" });
		const mathId = deriveConceptId("变量", { courseId: "course_math" });
		expect(pythonId).not.toBe(mathId);

		await mutateProfile(dir, (profile) => {
			profile.knowledge_states = [
				state({ concept_id: pythonId, concept_name: "变量", course_id: "course_python" }),
				state({ concept_id: mathId, concept_name: "变量", course_id: "course_math", mastery: 0.5 }),
			];
			profile.misconceptions = [];
		});
		await recordEventAndUpdateProfile(dir, createLearningEvidenceEvent("default", {
			concept_id: pythonId,
			concept_label: "变量",
			kind: "application",
			result: "incorrect",
			score: 0.23,
			evaluator: "rubric",
			evaluator_confidence: 0.8,
			session_id: "s_python.jsonl",
		}));
		const profile = await loadProfile(dir);
		const pythonState = profile.knowledge_states.find((item) => item.concept_id === pythonId)!;
		const mathState = profile.knowledge_states.find((item) => item.concept_id === mathId)!;
		expect(pythonState.course_id).toBe("course_python");
		expect(mathState.course_id).toBe("course_math");
		expect(pythonState.evidence_ids.length).toBeGreaterThan(0);
		expect(mathState.evidence_ids).toEqual([]);
		expect(mathState.mastery).toBe(0.5);
	});

	it("F04: different sub-concepts with related wording are not merged", async () => {
		const dir = await freshDir();
		const courseId = "course_python";
		const ids = {
			variable: deriveConceptId("变量", { courseId }),
			assign: deriveConceptId("变量赋值", { courseId }),
			rebind: deriveConceptId("变量重绑定", { courseId }),
			alias: deriveConceptId("可变对象与别名", { courseId }),
		};
		expect(new Set(Object.values(ids)).size).toBe(4);
		await mutateProfile(dir, (profile) => {
			profile.knowledge_states = [
				state({ concept_id: ids.variable, concept_name: "变量", course_id: courseId }),
				state({ concept_id: ids.assign, concept_name: "变量赋值", course_id: courseId }),
				state({ concept_id: ids.rebind, concept_name: "变量重绑定", course_id: courseId }),
				state({ concept_id: ids.alias, concept_name: "可变对象与别名", course_id: courseId }),
			];
			profile.misconceptions = [];
		});
		await recordEventAndUpdateProfile(dir, createLearningEvidenceEvent("default", {
			concept_id: ids.rebind,
			concept_label: "变量重绑定",
			kind: "application",
			result: "correct",
			score: 1,
			evaluator: "rubric",
			evaluator_confidence: 0.8,
			session_id: "s_python.jsonl",
		}));
		const profile = await loadProfile(dir);
		expect(profile.knowledge_states).toHaveLength(4);
		expect(profile.knowledge_states.find((item) => item.concept_id === ids.rebind)?.evidence_ids.length).toBeGreaterThan(0);
		expect(profile.knowledge_states.find((item) => item.concept_id === ids.assign)?.evidence_ids).toEqual([]);
	});

	it("F05: exact display-name alias reuses the original concept_id and never migrates a misconception to another concept", async () => {
		const dir = await freshDir();
		const variableId = deriveConceptId("变量", { courseId: "course_python" });
		const rebindId = deriveConceptId("变量重绑定", { courseId: "course_python" });
		const profile = await mutateProfile(dir, (p: LearnerProfile) => {
			p.knowledge_states = [
				state({ concept_id: variableId, concept_name: "变量", course_id: "course_python", mastery: 0.06, evidence_ids: ["ev_old"] }),
				state({ concept_id: rebindId, concept_name: "变量重绑定", course_id: "course_python", mastery: 0.2, evidence_ids: [] }),
			];
			p.misconceptions = [{
				misconception_id: "misc_variable_1",
				concept_id: variableId,
				description: "认为重新赋值会同时改变旧变量",
				status: "active",
				severity: 0.6,
				confidence: 0.7,
				first_seen_at: "2026-11-05T00:00:00.000Z",
				last_seen_at: "2026-11-05T00:00:00.000Z",
				evidence_ids: ["ev_old"],
				repair_strategy: "用不可变整数重绑定示例对比",
			}];
		});
		expect(profile.misconceptions[0]?.concept_id).toBe(variableId);

		const tools = createLearnerTools(dir, "default", () => true, undefined, undefined, {
			resolveSessionCourse: async () => ({ status: "course", courseId: "course_python" }),
		});
		const evidenceTool = tools.find((item) => item.name === "record_learning_evidence")!;
		const runtimeCtx = { sessionManager: { getSessionFile: () => "/tmp/s_python.jsonl" } } as never;
		// The model passes the display name instead of the derived id.
		await evidenceTool.execute("call_1", {
			concept_id: "变量",
			kind: "application",
			result: "incorrect",
			score: 0.23,
			evaluator: "rubric",
			evaluator_confidence: 0.8,
		}, undefined, undefined, runtimeCtx);
		let after = await loadProfile(dir);
		const variableStateAfter = after.knowledge_states.find((item) => item.concept_id === variableId)!;
		expect(variableStateAfter.evidence_ids.filter((id) => id === "ev_old")).toHaveLength(1);
		expect(variableStateAfter.evidence_ids.length).toBeGreaterThanOrEqual(3);
		expect(after.knowledge_states.find((item) => item.concept_id === rebindId)?.evidence_ids).toEqual([]);
		// The misconception remains attached to 变量, untouched by the other concept.
		expect(after.misconceptions[0]?.concept_id).toBe(variableId);
		expect(after.misconceptions[0]?.status).toBe("active");
		const eventsAfterAlias = await loadEvents(dir);
		expect(eventsAfterAlias.at(-1)?.evidence?.concept_id).toBe(variableId);

		// Evidence for the distinct sub-concept does not move the misconception.
		await evidenceTool.execute("call_2", {
			concept_id: "变量重绑定",
			kind: "application",
			result: "correct",
			score: 1,
			evaluator: "rubric",
			evaluator_confidence: 0.8,
		}, undefined, undefined, runtimeCtx);
		after = await loadProfile(dir);
		expect(after.misconceptions[0]?.concept_id).toBe(variableId);
		expect(after.misconceptions[0]?.status).toBe("active");
		expect(after.knowledge_states.find((item) => item.concept_id === rebindId)?.evidence_ids.length).toBeGreaterThan(0);
	});

	it("F06: existing mastery/scoring math is unchanged by the consistency guard", () => {
		const conceptId = "concept_python_variables";
		const base = state({ concept_id: conceptId, concept_name: "变量", mastery: 0.05, confidence: 0.35, stability: 0.1 });
		const evidence = [
			createLearningEvidenceEvent("default", {
				concept_id: conceptId, kind: "application", result: "incorrect", score: 0.23,
				evaluator: "rubric", evaluator_confidence: 0.8, session_id: "s1",
			}, new Date("2026-11-05T00:00:00.000Z")).evidence!,
			createLearningEvidenceEvent("default", {
				concept_id: conceptId, kind: "application", result: "correct", score: 1,
				evaluator: "rubric", evaluator_confidence: 0.8, session_id: "s1",
			}, new Date("2026-11-05T00:01:00.000Z")).evidence!,
		];
		const projected = projectKnowledgeState(base, conceptId, evidence, { asOf: new Date("2026-11-05T00:02:00.000Z") });
		// Independent recomputation of the documented formula (LEARNING_RATE 0.35,
		// weight = application 0.85 * hint 1 * confidence 0.8 * spacing 1).
		const weight = 0.85 * 1 * 0.8 * 1;
		let mastery = 0.05;
		mastery = mastery + 0.35 * weight * (0 - mastery);
		mastery = mastery + 0.35 * weight * (1 - mastery);
		expect(projected.mastery).toBeCloseTo(mastery, 6);
		expect(projected.evidence_ids).toHaveLength(2);
		expect(projected.retrieval_count).toBe(2);
		expect(projected.lapse_count).toBe(1);
	});

	it("keeps a legacy event with a free-text concept id untouched (no retroactive rewrite)", async () => {
		const dir = await freshDir();
		const legacyEvent = createLearningEvent("default", "concept_explained", {
			concept_ids: ["Python 变量"],
		}, { topic: "Python 变量" });
		await recordEventAndUpdateProfile(dir, legacyEvent);
		const profile = await loadProfile(dir);
		const legacyState = profile.knowledge_states.find((item) => item.concept_id === "Python 变量");
		expect(legacyState?.concept_name).toBe("Python 变量");
		// The new prompt/context guidance prevents new duplicates; historical
		// rows are never auto-migrated or merged by text similarity.
		expect(profile.knowledge_states).toHaveLength(1);
	});
});

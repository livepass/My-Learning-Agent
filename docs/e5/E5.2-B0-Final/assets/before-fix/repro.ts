import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	loadEvents,
	loadProfile,
	mutateProfile,
	recordEventAndUpdateProfile,
} from "./apps/learning-agent/src/memory/learner/profile-store.ts";
import { createLearnerTools } from "./apps/learning-agent/src/memory/learner/learner-tools.ts";
import { createLearningEvent } from "./apps/learning-agent/src/memory/learner/types.ts";
import {
	assertMisconceptionEvidenceTarget,
	assertMisconceptionUpdateAllowed,
	createMisconceptionId,
	resolveMisconceptionById,
} from "./apps/learning-agent/src/memory/learner/misconception-identity.ts";

const out = (id: string, payload: Record<string, unknown>) => console.log(`B0BEFORE ${JSON.stringify({ id, ...payload })}`);

const dir = await mkdtemp(join(tmpdir(), "b0-before-"));
try {
	await mutateProfile(dir, (profile) => {
		profile.knowledge_states = [
			{ concept_id: "concept_a", concept_name: "英语", domain: "english", course_id: "course_a", mastery: 0.4, confidence: 0.5, stability: 0.2, evidence_ids: [], diagnosis: "", next_actions: [], origin: "derived" },
			{ concept_id: "concept_b", concept_name: "Python", domain: "python", course_id: "course_b", mastery: 0.4, confidence: 0.5, stability: 0.2, evidence_ids: [], diagnosis: "", next_actions: [], origin: "derived" },
		];
		profile.misconceptions = ["concept_a", "concept_b"].map((concept) => ({
			misconception_id: createMisconceptionId(concept, "同一描述"),
			concept_id: concept,
			description: "同一描述",
			status: "active",
			severity: 0.5,
			confidence: 0.5,
			first_seen_at: "2026-11-01T00:00:00.000Z",
			last_seen_at: "2026-11-20T00:00:00.000Z",
			evidence_ids: [],
			repair_strategy: "",
		}));
	});
	const seeded = await loadProfile(dir);
	const idB = seeded.misconceptions.find((item) => item.concept_id === "concept_b")!.misconception_id;

	// F01: an unbound session links a course-B misconception (no session/course gate).
	const tool = createLearnerTools(dir, "default").find((item) => item.name === "record_learning_evidence")!;
	const countBefore = (await loadEvents(dir)).length;
	let f01 = "recorded";
	try {
		await tool.execute("c1", {
			concept_id: "concept_b",
			kind: "application",
			result: "correct",
			evaluator: "rubric",
			evaluator_confidence: 0.9,
			misconception_id: idB,
		}, undefined, undefined, { sessionManager: { getSessionFile: () => "/tmp/unbound.jsonl" } });
	} catch (err) {
		f01 = `rejected:${(err as { code?: string }).code ?? (err as Error).message}`;
	}
	const countAfter = (await loadEvents(dir)).length;
	out("F01", { unboundSessionLinked: f01, eventsBefore: countBefore, eventsAfter: countAfter });

	// F02: a record carrying another concept's event is still a valid target.
	const foreign = createLearningEvent("default", "concept_explained", { concept_ids: ["concept_b"] }, { concept: "concept_b" }, { misconception_candidates: ["历史合并描述"] });
	await recordEventAndUpdateProfile(dir, foreign);
	await mutateProfile(dir, (profile) => {
		profile.misconceptions.push({
			misconception_id: "misc_old",
			concept_id: "concept_a",
			description: "历史合并描述",
			status: "active",
			severity: 0.5,
			confidence: 0.5,
			first_seen_at: "2026-11-01T00:00:00.000Z",
			last_seen_at: "2026-11-20T00:00:00.000Z",
			evidence_ids: [foreign.event_id],
			repair_strategy: "",
		});
	});
	const polluted = await loadProfile(dir);
	let f02 = "allowed";
	try {
		assertMisconceptionEvidenceTarget(polluted, { concept_id: "concept_a", misconception_id: "misc_old" }, {
			events: await loadEvents(dir),
			provenancePolicy: "require_trusted",
		});
	} catch (err) {
		f02 = `rejected:${(err as { code?: string }).code ?? (err as Error).message}`;
	}
	out("F02", { pollutedTargetLink: f02, foreignEvent: foreign.event_id });

	// F03: a brand-new legacy id is accepted.
	let f03 = "allowed";
	try {
		assertMisconceptionUpdateAllowed([], [{
			misconception_id: "misc_brand_new",
			concept_id: "concept_a",
			description: "新误区",
			status: "active",
			severity: 0.5,
			confidence: 0.5,
			first_seen_at: "2026-11-01T00:00:00.000Z",
			last_seen_at: "2026-11-20T00:00:00.000Z",
			evidence_ids: [],
			repair_strategy: "",
		}]);
	} catch (err) {
		f03 = `rejected:${(err as { code?: string }).code ?? (err as Error).message}`;
	}
	out("F03", { newLegacyId: f03 });

	// F04: a versioned id that no longer matches its content resolves as trusted.
	const tampered = {
		misconception_id: createMisconceptionId("concept_a", "原描述"),
		concept_id: "concept_a",
		description: "被改过的描述",
		status: "active" as const,
		severity: 0.5,
		confidence: 0.5,
		first_seen_at: "2026-11-01T00:00:00.000Z",
		last_seen_at: "2026-11-20T00:00:00.000Z",
		evidence_ids: [],
		repair_strategy: "",
	};
	out("F04", { resolution: resolveMisconceptionById({ ...polluted, misconceptions: [tampered] }, tampered.misconception_id, "concept_a").status });
} finally {
	await rm(dir, { recursive: true, force: true });
}

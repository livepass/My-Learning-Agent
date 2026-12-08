/**
 * Independent F01 review (E5.2-B1-Final).
 *
 * Uses only production modules and an isolated learner directory. Each case
 * prints the actual status; nothing is copied from the R&D test assertions.
 *
 * Run: node --import tsx docs/e5/E5.2-B1-Final-Review/assets/reproduction/review-f01.mjs
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const SRC = resolve("apps/learning-agent/src");
const load = (p) => import(pathToFileURL(join(SRC, p)).href);
const { mutateProfile, recordEventAndUpdateProfile, loadProfile, loadEvents } = await load("memory/learner/profile-store.ts");
const { createLearningEvent } = await load("memory/learner/types.ts");
const {
	assessMisconceptionProvenance,
	assertTrustedMisconceptionTarget,
	resolveMisconceptionById,
	resolveTrustedMisconceptionTarget,
} = await load("memory/learner/misconception-identity.ts");
const { updateProfile } = await load("memory/learner/profile-updater.ts");
const { rebuildProfileFromEvents } = await load("memory/learner/rebuild-profile.ts");

const D = "审查用：把引用相等当成值相等";
const dirs = [];
const results = [];

async function fresh() {
	const dir = await mkdtemp(join(tmpdir(), "e52-review-f01-"));
	dirs.push(dir);
	return dir;
}
const state = (conceptId, courseId = "course_a") => ({
	concept_id: conceptId, concept_name: `概念 ${conceptId}`, domain: "review", course_id: courseId,
	mastery: 0.4, confidence: 0.5, stability: 0.2, evidence_ids: [],
	diagnosis: "", next_actions: [], origin: "derived", state_label: "misconception",
});
const misc = (overrides = {}) => ({
	misconception_id: "misc_review", concept_id: "concept_a", description: D,
	status: "active", severity: 0.5, confidence: 0.5,
	first_seen_at: "2026-11-01T00:00:00.000Z", last_seen_at: "2026-11-20T00:00:00.000Z",
	evidence_ids: [], repair_strategy: "", ...overrides,
});
const seed = (dir, misconceptions = [], states = [state("concept_a")]) => mutateProfile(dir, (profile) => {
	profile.knowledge_states = states;
	profile.misconceptions = misconceptions;
});
const candidate = (conceptId, description) => createLearningEvent(
	"default", "concept_explained",
	{ concept_ids: [conceptId], session_id: "s_review" },
	{ concept: conceptId },
	{ misconception_candidates: [description] },
);
const formal = (profile, events, id, conceptId = "concept_a", courseId = "course_a") =>
	resolveTrustedMisconceptionTarget(profile, {
		misconception_id: id, concept_id: conceptId, course_id: courseId,
		provenance_policy: "require_trusted", events,
	});
const record = (id, value) => { results.push({ id, ...value }); };

try {
	// A01 history-only first reference: compatibility only, no formal target.
	{
		const dir = await fresh();
		await seed(dir, []);
		const created = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [misc({ evidence_ids: [created.event.event_id] })];
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const target = profile.misconceptions[0];
		const provenance = assessMisconceptionProvenance(profile, events, target);
		record("A01", {
			trust: provenance.trust, authoritative: provenance.authoritative_proof,
			formal: formal(profile, events, target.misconception_id).status,
		});
	}

	// A02 a server-created record remains formally eligible.
	{
		const dir = await fresh();
		await seed(dir, []);
		const created = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const target = profile.misconceptions[0];
		record("A02", {
			origin_matches: target.origin_event_id === created.event.event_id,
			trust: assessMisconceptionProvenance(profile, events, target).trust,
			authoritative: assessMisconceptionProvenance(profile, events, target).authoritative_proof,
			formal: formal(profile, events, target.misconception_id).status,
		});
	}

	// A03 explicit "no creation event" is never promoted.
	{
		const dir = await fresh();
		await seed(dir, []);
		const created = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [misc({ origin_event_id: null, evidence_ids: [created.event.event_id] })];
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		record("A03", { formal: formal(profile, events, "misc_review").status });
	}

	// A04 origin event belongs to another concept.
	{
		const dir = await fresh();
		await seed(dir, [state("concept_a"), state("concept_b")]);
		const foreign = await recordEventAndUpdateProfile(dir, candidate("concept_b", D));
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [misc({ origin_event_id: foreign.event.event_id, evidence_ids: [foreign.event.event_id] })];
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const p = assessMisconceptionProvenance(profile, events, profile.misconceptions[0]);
		record("A04", { trust: p.trust, conflict_refs: p.conflict_refs.length, formal: formal(profile, events, "misc_review").status });
	}

	// A05 origin event carries a different description.
	{
		const dir = await fresh();
		await seed(dir, []);
		const other = await recordEventAndUpdateProfile(dir, candidate("concept_a", "审查用：另一条完全不同的误区"));
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [misc({ origin_event_id: other.event.event_id, evidence_ids: [other.event.event_id] })];
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		record("A05", { formal: formal(profile, events, "misc_review").status });
	}

	// A06 a plain profile update cannot rewrite the creation marker.
	{
		const dir = await fresh();
		await seed(dir, []);
		const created = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const profile = await loadProfile(dir);
		const target = profile.misconceptions[0];
		let updateError = null;
		try {
			await updateProfile(dir, {
				misconceptions: [misc({
					misconception_id: target.misconception_id,
					origin_event_id: "evt_forged",
					status: "repairing",
				})],
			});
		} catch (err) {
			updateError = err?.code ?? err?.message ?? String(err);
		}
		const after = await loadProfile(dir);
		const events = await loadEvents(dir);
		const row = after.misconceptions[0];
		record("A06", {
			update_error: updateError,
			origin_preserved: row.origin_event_id === created.event.event_id,
			status: row.status,
			formal: formal(after, events, row.misconception_id).status,
		});
	}

	// A07 plain historical reads stay available.
	{
		const dir = await fresh();
		await seed(dir, [misc()]);
		const profile = await loadProfile(dir);
		const byId = resolveMisconceptionById(profile, "misc_review", "concept_a");
		record("A07", { read: byId.status, description: byId.misconception?.description === D });
	}

	// A08 manual status/strategy management is compatible but buys no trust.
	{
		const dir = await fresh();
		await seed(dir, []);
		const created = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [misc({ evidence_ids: [created.event.event_id] })];
		});
		await updateProfile(dir, { misconceptions: [misc({
			status: "repairing", repair_strategy: "审查策略", evidence_ids: [created.event.event_id],
		})] });
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		record("A08", {
			status: profile.misconceptions[0].status,
			strategy: profile.misconceptions[0].repair_strategy,
			formal: formal(profile, events, "misc_review").status,
		});
	}

	// A09 a later candidate observation does not become the creation source.
	{
		const dir = await fresh();
		await seed(dir, [misc({ origin_event_id: null, evidence_ids: [] })]);
		const later = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const row = profile.misconceptions[0];
		record("A09", {
			origin: row.origin_event_id ?? null,
			refs: row.evidence_ids.length,
			appended: row.evidence_ids.includes(later.event.event_id),
			formal: formal(profile, events, row.misconception_id).status,
		});
	}

	// A10 a correction revises the evidence result, not the creation fact.
	{
		const dir = await fresh();
		await seed(dir, []);
		const evidence = {
			evidence_id: "evd_review_hist", event_id: "evt_review_hist", learner_id: "default",
			concept_id: "concept_a", occurred_at: "2026-11-01T00:00:00.000Z",
			kind: "application", result: "correct", hint_level: 0,
			evaluator: "model", evaluator_confidence: 0.9,
		};
		const historical = {
			...candidate("concept_a", D),
			event_id: "evt_review_hist",
			evidence,
		};
		await recordEventAndUpdateProfile(dir, historical);
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [misc({ evidence_ids: ["evt_review_hist"] })];
		});
		const before = await loadProfile(dir);
		const beforeEvents = await loadEvents(dir);
		const beforeStatus = formal(before, beforeEvents, "misc_review").status;
		const correction = {
			schema_version: 1, correction_id: "corr_review", evidence_id: "evd_review_hist",
			event_id: "evt_review_corr", learner_id: "default",
			occurred_at: "2026-11-02T00:00:00.000Z", corrected_result: "incorrect",
			reason: "independent review correction",
		};
		await recordEventAndUpdateProfile(dir, {
			event_id: "evt_review_corr", learner_id: "default", timestamp: "2026-11-02T00:00:00.000Z",
			event_type: "concept_explained", context: { concept_ids: ["concept_a"], session_id: "s_review" },
			payload: { concept: "concept_a" }, correction,
		});
		const after = await loadProfile(dir);
		const afterEvents = await loadEvents(dir);
		record("A10", {
			before: beforeStatus,
			after: formal(after, afterEvents, "misc_review").status,
			row_origin: after.misconceptions[0].origin_event_id ?? null,
		});
	}
} finally {
	for (const dir of dirs) await rm(dir, { recursive: true, force: true });
}

process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);

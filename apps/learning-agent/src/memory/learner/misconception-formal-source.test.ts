import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
	assertTrustedMisconceptionTarget,
	assessMisconceptionProvenance,
	resolveMisconceptionById,
	resolveTrustedMisconceptionTarget,
} from "./misconception-identity.js";
import { loadEvents, loadProfile, mutateProfile, recordEventAndUpdateProfile } from "./profile-store.js";
import { updateProfile } from "./profile-updater.js";
import { rebuildProfileFromEvents } from "./rebuild-profile.js";
import { createLearningEvent, type KnowledgeState, type LearningEvent, type Misconception } from "./types.js";

/**
 * E5.2-B1-Final F01 — historical compatibility vs formal authority.
 *
 * `assessMisconceptionProvenance` keeps the B0 classification (a pre-B1 row's
 * first reference still reads as `trusted`), but the formal resolver requires a
 * server fact. These tests pin both halves of that contract so neither can drift
 * into the other.
 */

const dirs: string[] = [];
const D = "把引用相等当成值相等";

async function freshDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "e52-b1f-source-"));
	dirs.push(dir);
	return dir;
}

afterAll(async () => {
	for (const dir of dirs) await rm(dir, { recursive: true, force: true });
});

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
		...overrides,
	};
}

function misc(overrides: Partial<Misconception> = {}): Misconception {
	return {
		misconception_id: "misc_a",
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

async function seed(dir: string, misconceptions: Misconception[]): Promise<void> {
	await mutateProfile(dir, (profile) => {
		profile.knowledge_states = [state()];
		profile.misconceptions = misconceptions;
	});
}

function candidate(conceptId: string, description: string): LearningEvent {
	return createLearningEvent(
		"default",
		"concept_explained",
		{ concept_ids: [conceptId], session_id: "s1" },
		{ concept: conceptId },
		{ misconception_candidates: [description] },
	);
}

const formal = (
	profile: Awaited<ReturnType<typeof loadProfile>>,
	events: Awaited<ReturnType<typeof loadEvents>>,
	id: string,
	conceptId = "concept_a",
	courseId = "course_a",
) => resolveTrustedMisconceptionTarget(profile, {
	misconception_id: id,
	concept_id: conceptId,
	course_id: courseId,
	provenance_policy: "require_trusted",
	events,
});

describe("E5.2-B1-Final F01: formal misconception source", () => {
	it("P01: a server-created record is formally trusted", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const recorded = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const target = profile.misconceptions[0]!;

		expect(target.origin_event_id).toBe(recorded.event.event_id);
		const provenance = assessMisconceptionProvenance(profile, events, target);
		expect(provenance.trust).toBe("trusted");
		expect(provenance.authoritative_proof).toBe(true);
		expect(formal(profile, events, target.misconception_id).status).toBe("trusted");
	});

	it("P02: a record without references never becomes a formal target", async () => {
		const dir = await freshDir();
		await seed(dir, [misc()]);
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		expect(formal(profile, events, "misc_a").status).toBe("provenance_unknown");
		expect(() => assertTrustedMisconceptionTarget(profile, {
			misconception_id: "misc_a",
			concept_id: "concept_a",
			course_id: "course_a",
			provenance_policy: "require_trusted",
			events,
		})).toThrow(expect.objectContaining({ code: "MISCONCEPTION_PROVENANCE_UNTRUSTED" }) as unknown as Error);
	});

	it("P03: a historical first reference is compatibility, not a creation proof", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const origin = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		// Pre-B1 on-disk shape: the row exists, the marker does not.
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [misc({ evidence_ids: [origin.event.event_id] })];
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		const provenance = assessMisconceptionProvenance(profile, events, profile.misconceptions[0]!);
		expect(provenance.trust).toBe("trusted");
		expect(provenance.authoritative_proof).toBe(false);
		expect(formal(profile, events, "misc_a").status).toBe("provenance_unknown");
	});

	it("P04: an explicit 'no creation event' record is not promoted by a later candidate", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const later = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [misc({
				origin_event_id: null,
				evidence_ids: [later.event.event_id],
			})];
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		expect(assessMisconceptionProvenance(profile, events, profile.misconceptions[0]!).trust)
			.toBe("provenance_unknown");
		expect(formal(profile, events, "misc_a").status).toBe("provenance_unknown");
	});

	it("P05: a creation marker from another concept is a conflict", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const foreign = await recordEventAndUpdateProfile(dir, candidate("concept_b", D));
		await mutateProfile(dir, (profile) => {
			profile.knowledge_states = [state(), state({ concept_id: "concept_b", concept_name: "另一知识点" })];
			profile.misconceptions = [misc({
				origin_event_id: foreign.event.event_id,
				evidence_ids: [foreign.event.event_id],
			})];
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		expect(formal(profile, events, "misc_a").status).toBe("provenance_conflict");
	});

	it("P06: a creation marker whose description differs proves nothing", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const other = await recordEventAndUpdateProfile(dir, candidate("concept_a", "另一条完全不同的误区"));
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [misc({
				origin_event_id: other.event.event_id,
				evidence_ids: [other.event.event_id],
			})];
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		expect(formal(profile, events, "misc_a").status).toBe("provenance_unknown");
	});

	it("P07: plain historical reads stay available", async () => {
		const dir = await freshDir();
		await seed(dir, [misc()]);
		const profile = await loadProfile(dir);
		const byId = resolveMisconceptionById(profile, "misc_a", "concept_a");
		expect(byId.status).toBe("resolved");
		expect(byId.misconception?.description).toBe(D);
	});

	it("P08: manual status and strategy management stays compatible and cannot buy trust", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const origin = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		await mutateProfile(dir, (profile) => {
			profile.misconceptions = [misc({ evidence_ids: [origin.event.event_id] })];
		});
		await updateProfile(dir, {
			misconceptions: [misc({
				status: "repairing",
				repair_strategy: "先对比引用与值",
				evidence_ids: [origin.event.event_id],
			})],
		});
		const profile = await loadProfile(dir);
		const events = await loadEvents(dir);
		expect(profile.misconceptions[0]?.status).toBe("repairing");
		expect(profile.misconceptions[0]?.repair_strategy).toBe("先对比引用与值");
		expect(formal(profile, events, "misc_a").status).toBe("provenance_unknown");
	});

	it("P09: reload and rebuild keep a legal record's authority, and never backfill a history-only row", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const recorded = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		let profile = await loadProfile(dir);
		let events = await loadEvents(dir);
		const id = profile.misconceptions[0]!.misconception_id;
		expect(formal(profile, events, id).status).toBe("trusted");

		// Restart: the qualification is read back from the on-disk profile and
		// ledger, not from an in-memory snapshot.
		profile = await loadProfile(dir);
		events = await loadEvents(dir);
		expect(formal(profile, events, id).status).toBe("trusted");

		// Full ledger replay keeps the server's own creation marker.
		await rebuildProfileFromEvents(dir);
		profile = await loadProfile(dir);
		events = await loadEvents(dir);
		const rebuilt = profile.misconceptions[0]!;
		expect(rebuilt.origin_event_id).toBe(recorded.event.event_id);
		expect(formal(profile, events, rebuilt.misconception_id).status).toBe("trusted");

		// A pre-B1 row is NOT promoted by a rebuild: F01 5.3 forbids inferring
		// `origin_event_id` from `evidence_ids[0]`, and a replay must not do it
		// either. The conservative downgrade is the required behaviour.
		await mutateProfile(dir, (current) => {
			delete current.misconceptions[0]!.origin_event_id;
		});
		await rebuildProfileFromEvents(dir);
		profile = await loadProfile(dir);
		events = await loadEvents(dir);
		expect(profile.misconceptions[0]!.origin_event_id).toBeUndefined();
		expect(formal(profile, events, id).status).toBe("provenance_unknown");
	});
});

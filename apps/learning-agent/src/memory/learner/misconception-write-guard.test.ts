import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

import { loadEvents, loadProfile, mutateProfile, recordEventAndUpdateProfile } from "./profile-store.js";
import { updateProfile } from "./profile-updater.js";
import { createLearningEvent } from "./types.js";
import {
	canonicalizeMisconceptionDescription,
	createMisconceptionId,
	resolveMisconceptionByDescription,
} from "./misconception-identity.js";
import type { KnowledgeState, LearnerProfile, Misconception } from "./types.js";

/**
 * E5.2-B0-Closure C02 — the authoritative profile write path (`updateProfile`)
 * must not create or extend an identity collision.
 *
 * Every case goes through the real store (U01–U12); the pure validator is only
 * covered incidentally, because "the guard is right" is worth nothing if the
 * write path can still persist a duplicate.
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
	const dir = await mkdtemp(join(tmpdir(), "e52closure-write-"));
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

function candidate(conceptId: string, description: string): ReturnType<typeof createLearningEvent> {
	return createLearningEvent(
		"default",
		"concept_explained",
		{ concept_ids: [conceptId], session_id: `s_${conceptId}` },
		{ concept: conceptId },
		{ misconception_candidates: [description] },
	);
}

/** The profile as it will be read after the write: id + version prove what persisted. */
async function snapshot(dir: string): Promise<{ profile: LearnerProfile; ids: string[] }> {
	const profile = await loadProfile(dir);
	return { profile, ids: profile.misconceptions.map((item) => item.misconception_id) };
}

describe("E5.2-B0-Closure C02: creating and updating misconception targets", () => {
	it("U01: a legal versioned target is created", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const id = createMisconceptionId("concept_a", "新误区");
		const updated = await updateProfile(dir, {
			misconceptions: [misc({ misconception_id: id, description: "新误区" })],
		});
		expect(updated.misconceptions.map((item) => item.misconception_id)).toEqual([id]);
		expect(resolveMisconceptionByDescription(await loadProfile(dir), "concept_a", "新误区").status).toBe("resolved");
	});

	it("U02 + U03: an unverifiable id is refused and nothing is persisted", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const before = await snapshot(dir);
		await expect(updateProfile(dir, {
			misconceptions: [misc({ misconception_id: "misc_new_legacy", description: "新误区" })],
		})).rejects.toMatchObject({ code: "MISCONCEPTION_IDENTITY_CONFLICT" });
		await expect(updateProfile(dir, {
			misconceptions: [misc({ misconception_id: "misc_v2_deadbeef", description: "新误区" })],
		})).rejects.toMatchObject({ code: "MISCONCEPTION_IDENTITY_CONFLICT" });
		const after = await snapshot(dir);
		expect(after.ids).toEqual(before.ids);
		expect(after.profile.version).toBe(before.profile.version);
	});

	it("U04: adding a versioned twin of an existing historical record is refused", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_old_a", description: D })]);
		const v2 = createMisconceptionId("concept_a", D);
		await expect(updateProfile(dir, {
			misconceptions: [misc({ misconception_id: v2, description: D })],
		})).rejects.toMatchObject({ code: "MISCONCEPTION_AMBIGUOUS" });
		const { profile, ids } = await snapshot(dir);
		expect(ids).toEqual(["misc_old_a"]);
		expect(resolveMisconceptionByDescription(profile, "concept_a", D).status).toBe("resolved");
	});

	it("U05: renaming a historical description into a collision is refused", async () => {
		const dir = await freshDir();
		await seed(dir, [
			misc({ misconception_id: "misc_a", description: "描述一" }),
			misc({ misconception_id: "misc_b", description: "描述二" }),
		]);
		await expect(updateProfile(dir, {
			misconceptions: [misc({ misconception_id: "misc_a", description: "描述二" })],
		})).rejects.toMatchObject({ code: "MISCONCEPTION_AMBIGUOUS" });
		const { profile } = await snapshot(dir);
		expect(profile.misconceptions.find((item) => item.misconception_id === "misc_a")?.description).toBe("描述一");
	});

	it("U06: a legal human edit of status, severity, confidence and repair strategy succeeds", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_a", description: D })]);
		const updated = await updateProfile(dir, {
			misconceptions: [misc({
				misconception_id: "misc_a",
				description: D,
				status: "repairing",
				severity: 0.9,
				confidence: 0.7,
				repair_strategy: "对比语境练习",
			})],
		});
		const item = updated.misconceptions[0]!;
		expect(item.status).toBe("repairing");
		expect(item.severity).toBe(0.9);
		expect(item.confidence).toBe(0.7);
		expect(item.repair_strategy).toBe("对比语境练习");
		expect(item.manual?.status?.edit).toBeGreaterThan(0);
		expect(item.manual?.severity?.edit).toBeGreaterThan(0);
		expect(item.manual?.repair_strategy?.edit).toBeGreaterThan(0);
	});

	it("U07: the same description under another concept is a legal new target", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_a", description: D })], [
			state(),
			state({ concept_id: "concept_b", concept_name: "Python 作用域", domain: "python", course_id: "course_b" }),
		]);
		const id = createMisconceptionId("concept_b", D);
		const updated = await updateProfile(dir, {
			misconceptions: [misc({ misconception_id: id, concept_id: "concept_b", description: D })],
		});
		expect(updated.misconceptions.map((item) => item.concept_id).sort()).toEqual(["concept_a", "concept_b"]);
	});

	it("U08: a batch that would create an ambiguity is rejected as a whole", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_old_a", description: D })], [
			state(),
			state({ concept_id: "concept_b", course_id: "course_b" }),
		]);
		const before = await snapshot(dir);
		const twin = createMisconceptionId("concept_a", D);
		const other = createMisconceptionId("concept_b", "另一条合法描述");
		await expect(updateProfile(dir, {
			misconceptions: [
				misc({ misconception_id: other, concept_id: "concept_b", description: "另一条合法描述" }),
				misc({ misconception_id: twin, description: D }),
			],
		})).rejects.toMatchObject({ code: "MISCONCEPTION_AMBIGUOUS" });
		const after = await snapshot(dir);
		expect(after.ids).toEqual(before.ids);
		expect(after.profile.version).toBe(before.profile.version);
	});

	it("U09: a rejected batch performs no partial update", async () => {
		const dir = await freshDir();
		await seed(dir, [
			misc({ misconception_id: "misc_clean", description: "干净的描述", severity: 0.3 }),
			misc({ misconception_id: "misc_old_a", description: D }),
		]);
		await expect(updateProfile(dir, {
			misconceptions: [
				misc({ misconception_id: "misc_clean", description: "干净的描述", severity: 0.95 }),
				misc({ misconception_id: createMisconceptionId("concept_a", D), description: D }),
			],
		})).rejects.toMatchObject({ code: "MISCONCEPTION_AMBIGUOUS" });
		const { profile } = await snapshot(dir);
		const clean = profile.misconceptions.find((item) => item.misconception_id === "misc_clean")!;
		expect(clean.severity).toBe(0.3);
		expect(clean.manual).toBeUndefined();
	});

	it("U10: the persisted identity equals the validated identity", async () => {
		const dir = await freshDir();
		await seed(dir, []);
		const spaced = "混淆  两个\t概念的适用条件";
		const raw = "  \u{1F600} 描述  ";
		const first = await updateProfile(dir, {
			misconceptions: [misc({ misconception_id: createMisconceptionId("concept_a", spaced), description: spaced })],
		});
		const stored = first.misconceptions[0]!;
		expect(stored.misconception_id).toBe(stored.misconception_id.trim());
		expect(stored.concept_id).toBe(stored.concept_id.trim());
		expect(stored.misconception_id).toBe(createMisconceptionId(stored.concept_id, stored.description));
		expect(canonicalizeMisconceptionDescription(stored.description))
			.toBe(canonicalizeMisconceptionDescription(spaced));
		// The stored description is what the caller wrote; the identity is
		// computed from its canonical form, so resolution still finds it.
		expect(resolveMisconceptionByDescription(
			await loadProfile(dir),
			"concept_a",
			"混淆 两个 概念的适用条件",
		).status).toBe("resolved");

		// Whitespace in an identity field is refused instead of persisted.
		await expect(updateProfile(dir, {
			misconceptions: [misc({ misconception_id: `${createMisconceptionId("concept_a", raw)} `, description: raw })],
		})).rejects.toMatchObject({ code: "MISCONCEPTION_INVALID" });
		await expect(updateProfile(dir, {
			misconceptions: [misc({ misconception_id: createMisconceptionId(" concept_a", raw), concept_id: " concept_a", description: raw })],
		})).rejects.toMatchObject({ code: "MISCONCEPTION_INVALID" });

		// A record already persisted with a padded id is not silently renamed:
		// the canonical request is refused until a human repairs the record.
		const padded = `${createMisconceptionId("concept_a", "历史记录")} `;
		await mutateProfile(dir, (profile) => {
			profile.misconceptions.push(misc({
				misconception_id: padded,
				description: "历史记录",
				severity: 0.4,
			}));
		});
		await expect(updateProfile(dir, {
			misconceptions: [misc({
				misconception_id: padded.trim(),
				description: "历史记录",
				severity: 0.9,
			})],
		})).rejects.toMatchObject({ code: "MISCONCEPTION_IDENTITY_CONFLICT" });
		const persisted = await loadProfile(dir);
		expect(persisted.misconceptions.find((item) => item.description === "历史记录")).toMatchObject({
			misconception_id: padded,
			severity: 0.4,
		});
	});

	it("U11: an unrelated legal edit is not blocked by a pre-existing collision", async () => {
		const dir = await freshDir();
		await seed(dir, [
			misc({ misconception_id: "misc_a1", description: D, severity: 0.4 }),
			misc({ misconception_id: "misc_a2", description: D, severity: 0.4 }),
			misc({ misconception_id: "misc_clean", description: "干净的描述", severity: 0.2 }),
		]);
		const updated = await updateProfile(dir, {
			misconceptions: [misc({ misconception_id: "misc_clean", description: "干净的描述", severity: 0.8 })],
		});
		expect(updated.misconceptions.find((item) => item.misconception_id === "misc_clean")?.severity).toBe(0.8);
		expect(updated.misconceptions).toHaveLength(3);
	});

	it("U12: a repeated legal candidate keeps reusing the historical id", async () => {
		const dir = await freshDir();
		await seed(dir, [misc({ misconception_id: "misc_old_a", description: D })]);
		const first = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const second = await recordEventAndUpdateProfile(dir, candidate("concept_a", D));
		const profile = await loadProfile(dir);
		expect(profile.misconceptions).toHaveLength(1);
		expect(profile.misconceptions[0]?.misconception_id).toBe("misc_old_a");
		expect(profile.misconceptions[0]?.evidence_ids).toEqual([
			first.event.event_id,
			second.event.event_id,
		]);
		expect(await loadEvents(dir)).toHaveLength(2);
	});
});

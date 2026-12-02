import { describe, expect, it } from "vitest";
import {
	MISCONCEPTION_ID_PREFIX,
	MisconceptionIdentityError,
	assertMisconceptionUpdateAllowed,
	canonicalizeMisconceptionDescription,
	createMisconceptionId,
	describeMisconceptionEvidenceIds,
	findMisconceptionIdentityIssues,
	isVersionedMisconceptionId,
	resolveMisconceptionByDescription,
	resolveMisconceptionById,
} from "./misconception-identity.js";
import type { LearnerProfile, Misconception } from "./types.js";

/**
 * E5.2-B0 — identity generation. Pure functions only: no store, no ledger.
 *
 * The identity must be stable for the same (concept, canonical description),
 * different for every semantic difference, and never rely on truncation.
 */

function misc(overrides: Partial<Misconception> = {}): Misconception {
	return {
		misconception_id: "misc_legacy",
		concept_id: "concept_a",
		description: "认为 significant 和 important 可以无条件互换",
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

function profile(misconceptions: Misconception[]): LearnerProfile {
	return {
		learner_id: "identity_learner",
		version: 1,
		updated_at: "2026-12-01T00:00:00.000Z",
		goals: [],
		knowledge_states: [],
		misconceptions,
		preferences: { explanation_style: [], practice_style: [], feedback_tone: [], avoid: [] },
		profile_summary: "",
	};
}

describe("E5.2-B0 ID09–ID18: deterministic misconception identity", () => {
	it("ID09: identical input produces the identical id", () => {
		const first = createMisconceptionId("concept_a", "认为 A 与 B 等价");
		const second = createMisconceptionId("concept_a", "认为 A 与 B 等价");
		expect(second).toBe(first);
		expect(first).toMatch(/^misc_v2_[0-9a-f]{32}$/);
	});

	it("ID10: harmless whitespace is canonicalized", () => {
		const base = createMisconceptionId("concept_a", "认为 A 与 B 等价");
		expect(createMisconceptionId("concept_a", "  认为 A 与 B 等价  ")).toBe(base);
		expect(createMisconceptionId("concept_a", "认为 A\t与\nB 等价")).toBe(base);
		expect(canonicalizeMisconceptionDescription("  A   B  ")).toBe("A B");
	});

	it("ID11: NFC-equivalent forms share one identity", () => {
		const composed = "caf\u00e9 与 café 的区别";
		const decomposed = "cafe\u0301 与 café 的区别";
		expect(canonicalizeMisconceptionDescription(decomposed)).toBe(canonicalizeMisconceptionDescription(composed));
		expect(createMisconceptionId("concept_a", decomposed)).toBe(createMisconceptionId("concept_a", composed));
	});

	it("ID12: case differences stay significant", () => {
		const upper = createMisconceptionId("concept_a", "Python 中变量 A 与变量 a 的区别");
		const lower = createMisconceptionId("concept_a", "Python 中变量 a 与变量 A 的区别");
		expect(upper).not.toBe(lower);
		expect(canonicalizeMisconceptionDescription("ABC")).toBe("ABC");
	});

	it("ID13: punctuation and symbols are not flattened", () => {
		const colon = createMisconceptionId("concept_a", "混淆: 适用条件");
		const slash = createMisconceptionId("concept_a", "混淆/适用条件");
		expect(colon).not.toBe(slash);
		expect(canonicalizeMisconceptionDescription("混淆: 适用条件")).toBe("混淆: 适用条件");
	});

	it("ID14: an empty description has no identity", () => {
		expect(canonicalizeMisconceptionDescription("   ")).toBe("");
		expect(canonicalizeMisconceptionDescription("\u00a0\t\n")).toBe("");
		expect(() => createMisconceptionId("concept_a", "   ")).toThrow(MisconceptionIdentityError);
		expect(resolveMisconceptionByDescription(profile([misc()]), "concept_a", "  ").status).toBe("not_found");
	});

	it("ID15: the complete description participates, not a prefix", () => {
		const prefix = "x".repeat(4_000);
		const a = createMisconceptionId("concept_a", `${prefix}甲`);
		const b = createMisconceptionId("concept_a", `${prefix}乙`);
		expect(a).not.toBe(b);
		expect(createMisconceptionId("concept_a", `${prefix}甲`)).toBe(a);
	});

	it("ID16: the same description under another concept has another id", () => {
		const a = createMisconceptionId("concept_a", "混淆两个概念的适用条件");
		const b = createMisconceptionId("concept_b", "混淆两个概念的适用条件");
		expect(a).not.toBe(b);
	});

	it("ID17: an id collision is reported as an identity conflict", () => {
		// Simulate a collision: the stored id equals the computed one but the
		// stored content is different. Both resolvers must refuse it (F04).
		const computed = createMisconceptionId("concept_a", "描述甲");
		const stored = misc({ misconception_id: computed, concept_id: "concept_a", description: "描述乙" });
		const byId = resolveMisconceptionById(profile([stored]), computed, "concept_a");
		expect(byId.status).toBe("identity_conflict");
		expect(resolveMisconceptionByDescription(profile([stored]), "concept_a", "描述乙").status).toBe("identity_conflict");
		expect(findMisconceptionIdentityIssues(profile([stored])).some((issue) => (
			issue.kind === "versioned_id_content_mismatch"
		))).toBe(true);
	});

	it("ID18: the id satisfies the storage and API constraints", () => {
		const id = createMisconceptionId("course.concept_1", "任意中文误区描述");
		expect(id.startsWith(MISCONCEPTION_ID_PREFIX)).toBe(true);
		expect(id).toHaveLength(MISCONCEPTION_ID_PREFIX.length + 32);
		expect(id).toMatch(/^[a-z0-9_]+$/);
		expect(isVersionedMisconceptionId(id)).toBe(true);
		expect(isVersionedMisconceptionId("misc_legacy")).toBe(false);
	});
});

describe("E5.2-B0 identity resolution and guards", () => {
	it("resolves a unique record in the concept and reports foreign matches separately", () => {
		const a = misc({ misconception_id: "misc_a", concept_id: "concept_a", description: "同一描述" });
		const b = misc({ misconception_id: "misc_b", concept_id: "concept_b", description: "同一描述" });
		const p = profile([a, b]);

		const inA = resolveMisconceptionByDescription(p, "concept_a", "同一描述");
		expect(inA.status).toBe("resolved");
		expect(inA.misconception?.misconception_id).toBe("misc_a");
		expect(inA.foreign.map((item) => item.misconception_id)).toEqual(["misc_b"]);

		const unknown = resolveMisconceptionByDescription(p, "concept_c", "同一描述");
		expect(unknown.status).toBe("not_found");
		expect(unknown.foreign).toHaveLength(2);
	});

	it("reports ambiguity inside one concept", () => {
		const p = profile([
			misc({ misconception_id: "misc_a1", concept_id: "concept_a", description: "同一描述" }),
			misc({ misconception_id: "misc_a2", concept_id: "concept_a", description: "同一描述" }),
		]);
		expect(resolveMisconceptionByDescription(p, "concept_a", "同一描述").status).toBe("ambiguous");
	});

	it("distinguishes a duplicated id across concepts from an ambiguous one", () => {
		const cross = profile([
			misc({ misconception_id: "misc_dup", concept_id: "concept_a" }),
			misc({ misconception_id: "misc_dup", concept_id: "concept_b" }),
		]);
		expect(resolveMisconceptionById(cross, "misc_dup").status).toBe("legacy_conflict");

		const same = profile([
			misc({ misconception_id: "misc_dup", concept_id: "concept_a", description: "甲" }),
			misc({ misconception_id: "misc_dup", concept_id: "concept_a", description: "乙" }),
		]);
		expect(resolveMisconceptionById(same, "misc_dup").status).toBe("ambiguous");
	});

	it("rejects an id owned by another concept", () => {
		const p = profile([misc({ misconception_id: "misc_a", concept_id: "concept_a" })]);
		expect(resolveMisconceptionById(p, "misc_a", "concept_b").status).toBe("ownership_mismatch");
	});

	it("refuses a cross-concept overwrite through updateProfile", () => {
		const p = profile([misc({ misconception_id: "misc_a", concept_id: "concept_a" })]);
		expect(() => assertMisconceptionUpdateAllowed(p.misconceptions, [
			misc({ misconception_id: "misc_a", concept_id: "concept_b" }),
		])).toThrow(/其他知识点/);
	});

	it("refuses a versioned id whose description no longer matches", () => {
		const id = createMisconceptionId("concept_a", "原描述");
		const p = profile([misc({ misconception_id: id, concept_id: "concept_a", description: "原描述" })]);
		expect(() => assertMisconceptionUpdateAllowed(p.misconceptions, [
			misc({ misconception_id: id, concept_id: "concept_a", description: "改过的描述" }),
		])).toThrow(/重新生成/);
	});

	it("accepts a same-concept human edit that keeps the identity", () => {
		const id = createMisconceptionId("concept_a", "原描述");
		const p = profile([misc({ misconception_id: id, concept_id: "concept_a", description: "原描述" })]);
		expect(() => assertMisconceptionUpdateAllowed(p.misconceptions, [
			misc({ misconception_id: id, concept_id: "concept_a", description: "原描述", severity: 0.9 }),
		])).not.toThrow();
	});

	it("splits the mixed evidence id array without pretending to count", () => {
		const split = describeMisconceptionEvidenceIds(["evt_1", "evd_2", "legacy_3"]);
		expect(split).toEqual({ candidateEventIds: ["evt_1"], evidenceIds: ["evd_2"], otherIds: ["legacy_3"] });
	});
});

describe("E5.2-B0-Final F03/F04: one trust standard for both resolvers", () => {
	it("F04: a tampered versioned record is an identity conflict in both lookups", () => {
		const id = createMisconceptionId("concept_a", "正确描述");
		const tampered = misc({ misconception_id: id, concept_id: "concept_a", description: "被改过的描述" });
		expect(resolveMisconceptionById(profile([tampered]), id, "concept_a").status).toBe("identity_conflict");
		expect(resolveMisconceptionByDescription(profile([tampered]), "concept_a", "被改过的描述").status).toBe("identity_conflict");
	});

	it("F04: legacy records resolve through both paths (id is not self-verifying)", () => {
		const legacy = misc({ misconception_id: "misc_old", concept_id: "concept_a", description: "旧描述" });
		expect(resolveMisconceptionById(profile([legacy]), "misc_old", "concept_a").status).toBe("resolved");
		expect(resolveMisconceptionByDescription(profile([legacy]), "concept_a", "旧描述").status).toBe("resolved");
	});

	it("F03: a brand-new record must use the verifiable id", () => {
		expect(() => assertMisconceptionUpdateAllowed([], [
			misc({ misconception_id: "misc_new_legacy", concept_id: "concept_a", description: "新误区" }),
		])).toThrow(/版本化/);
		expect(() => assertMisconceptionUpdateAllowed([], [
			misc({ misconception_id: "misc_v2_deadbeef", concept_id: "concept_a", description: "新误区" }),
		])).toThrow(/不一致/);
		const correct = createMisconceptionId("concept_a", "新误区");
		expect(() => assertMisconceptionUpdateAllowed([], [
			misc({ misconception_id: correct, concept_id: "concept_a", description: "新误区" }),
		])).not.toThrow();
	});

	it("F03: an existing legacy record may still be edited", () => {
		const legacy = misc({ misconception_id: "misc_old", concept_id: "concept_a", description: "旧描述" });
		expect(() => assertMisconceptionUpdateAllowed([legacy], [
			misc({ misconception_id: "misc_old", concept_id: "concept_a", description: "旧描述", severity: 0.9 }),
		])).not.toThrow();
	});
});

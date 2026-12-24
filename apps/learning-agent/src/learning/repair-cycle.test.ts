import { describe, expect, it } from "vitest";
import { repairCycleIdentityOf, sameRepairCycle } from "./repair-target.js";
import type { Misconception } from "../memory/learner/types.js";

/**
 * E5.2-B3-P4-R2 (P02) — the identity of one repair cycle.
 *
 * The continuation route must not decide "this invitation is from an earlier
 * cycle" by comparing timestamps: a skewed clock, or two manual edits in the
 * same second, would then look identical. The identity is read from the two
 * places that already own it — the fold's `cycle_started_by_seq` and the human
 * status stamp's `edit` counter.
 */

function record(overrides: Partial<Misconception> = {}): Misconception {
	return {
		misconception_id: "misc_cycle",
		concept_id: "concept_cycle",
		description: "认为赋值会创建独立对象副本",
		status: "repairing",
		severity: 0.5,
		confidence: 0.4,
		first_seen_at: "2026-11-01T00:00:00.000Z",
		last_seen_at: "2026-11-20T00:00:00.000Z",
		evidence_ids: [],
		repair_strategy: "",
		...overrides,
	};
}

describe("repairCycleIdentityOf", () => {
	it("reads the fold position and the manual edit counter without a clock", () => {
		const item = record({
			diagnosis_state: {
				rule_version: 2,
				applied_seq: 7,
				cycle_items: ["stem:a"],
				cycle_started_by_seq: 4,
			},
			manual: { status: { at_seq: 3, edit: 2 } },
		});
		expect(repairCycleIdentityOf(item)).toEqual({ started_by_seq: 4, manual_edit: 2 });
	});

	it("treats a record without a rule-2 fold or a manual stamp as the initial cycle", () => {
		expect(repairCycleIdentityOf(record())).toEqual({ started_by_seq: null, manual_edit: null });
	});

	it("separates two manual edits that share a fold position", () => {
		// The case a timestamp comparison cannot see: the learner edits the status
		// twice with no evidence in between, so `cycle_started_by_seq` stays null
		// while the human has already restarted the period once.
		const first = repairCycleIdentityOf(record({ manual: { status: { at_seq: 0, edit: 1 } } }));
		const second = repairCycleIdentityOf(record({ manual: { status: { at_seq: 0, edit: 2 } } }));
		expect(sameRepairCycle(first, second)).toBe(false);
	});

	it("keeps a repeated read of the same record identical", () => {
		const item = record({
			diagnosis_state: { rule_version: 2, applied_seq: 2, cycle_items: [], cycle_started_by_seq: 2 },
		});
		expect(sameRepairCycle(repairCycleIdentityOf(item), repairCycleIdentityOf(item))).toBe(true);
	});

	it("moves when a target negative restarts the cycle", () => {
		const before = record();
		const after = record({
			diagnosis_state: { rule_version: 2, applied_seq: 5, cycle_items: [], cycle_started_by_seq: 5 },
		});
		expect(sameRepairCycle(repairCycleIdentityOf(before), repairCycleIdentityOf(after))).toBe(false);
	});
});

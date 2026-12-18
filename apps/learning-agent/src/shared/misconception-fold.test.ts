import { describe, expect, it } from "vitest";

import {
	emptyCycle,
	foldMisconceptionState,
	itemKeyOf,
	qualifyFoldEvent,
	type MisconceptionFoldEvent,
} from "./misconception-fold.js";

/**
 * E5.2-B3-P1 — the production fold.
 *
 * These are the rules the offline prototype established, asserted against the
 * production module: the prototype's own tests are not evidence about code the
 * server runs.
 */

const KEY = { misconception_id: "misc_1" };

function event(seq: number, overrides: Partial<MisconceptionFoldEvent> = {}): MisconceptionFoldEvent {
	const base: MisconceptionFoldEvent = {
		seq,
		event_id: `evt_${seq}`,
		attempt_id: `att_${seq}`,
		question_id: "q1",
		question_version: "1",
		item_key: `stem:q${seq}`,
		verdict: "correct_understanding",
		hint: { hint_level: 0, answer_revealed: false },
		plan_misconception_id: KEY.misconception_id,
		plan_question_id: "q1",
		plan_question_version: "1",
		material_conflict: false,
		unresolved_contradiction: false,
		revoked: false,
	};
	return { ...base, ...overrides };
}

const fold = (
	events: MisconceptionFoldEvent[],
	options: {
		status?: "active" | "repairing" | "resolved" | "stale";
		policy?: "off" | "repairing" | "suggest" | "reactivate";
		manual_at_seq?: number | null;
		folded_through_seq?: number;
		cycle?: ReturnType<typeof emptyCycle>;
	} = {},
) => foldMisconceptionState(KEY, {
	status: options.status ?? "active",
	cycle: options.cycle ?? emptyCycle(),
	folded_through_seq: options.folded_through_seq ?? 0,
	manual_at_seq: options.manual_at_seq ?? null,
	events,
}, options.policy ?? "repairing");

describe("qualification", () => {
	it("counts an unguided correct as an independent positive", () => {
		expect(qualifyFoldEvent(event(1), KEY).class).toBe("independent_positive");
	});

	it("treats a hinted correct as teaching progress, never a repair", () => {
		expect(qualifyFoldEvent(event(1, { hint: { hint_level: 2, answer_revealed: false } }), KEY).class).toBe("guided_positive");
	});

	it("treats a revealed answer as exposure", () => {
		expect(qualifyFoldEvent(event(1, { hint: { hint_level: 3, answer_revealed: true } }), KEY).class).toBe("exposure");
	});

	it("treats an unknown hint snapshot as insufficient, not as 'no help'", () => {
		expect(qualifyFoldEvent(event(1, { hint: null }), KEY).class).toBe("insufficient");
	});

	it("still accepts a negative when the hint snapshot is unknown", () => {
		expect(qualifyFoldEvent(event(1, { hint: null, verdict: "misconception_present" }), KEY).class).toBe("negative");
	});

	it("refuses a plan for another target or another question", () => {
		expect(qualifyFoldEvent(event(1, { plan_misconception_id: "other" }), KEY).class).toBe("invalid");
		expect(qualifyFoldEvent(event(1, { plan_question_id: "other" }), KEY).class).toBe("invalid");
		expect(qualifyFoldEvent(event(1, { plan_question_version: "9" }), KEY).class).toBe("invalid");
	});

	it("refuses withdrawn and contradictory records", () => {
		expect(qualifyFoldEvent(event(1, { revoked: true }), KEY).class).toBe("invalid");
		expect(qualifyFoldEvent(event(1, { material_conflict: true }), KEY).class).toBe("conflicting");
		expect(qualifyFoldEvent(event(1, { unresolved_contradiction: true }), KEY).class).toBe("conflicting");
	});

	it("separates partial from insufficient", () => {
		expect(qualifyFoldEvent(event(1, { verdict: "partial_understanding" }), KEY).class).toBe("partial");
		expect(qualifyFoldEvent(event(1, { verdict: "insufficient_evidence" }), KEY).class).toBe("insufficient");
		expect(qualifyFoldEvent(event(1, { verdict: "not_assessed" }), KEY).class).toBe("insufficient");
	});
});

describe("P2 folding", () => {
	it("moves active to repairing on one independent positive", () => {
		const result = fold([event(1)]);
		expect(result.status).toBe("repairing");
		expect(result.cycle.items).toEqual(["stem:q1"]);
	});

	it("proposes closure only on two distinct items", () => {
		expect(fold([event(1), event(2, { item_key: "stem:q1" })], { policy: "suggest" }).proposed_status).toBeUndefined();
		expect(fold([event(1), event(2)], { policy: "suggest" }).proposed_status).toBe("resolved");
	});

	it("never counts a guided positive toward closure", () => {
		const result = fold([event(1), event(2, { hint: { hint_level: 1, answer_revealed: false } })]);
		expect(result.status).toBe("repairing");
		expect(result.cycle.items).toHaveLength(1);
	});

	it("restarts the cycle on a target negative", () => {
		const result = fold([event(1), event(2, { verdict: "misconception_present" })]);
		expect(result.status).toBe("active");
		expect(result.cycle).toEqual({ items: [], started_by_seq: 2 });
	});

	it("keeps resolved unchanged on a further independent positive", () => {
		const result = fold([event(1), event(2), event(3)], { status: "resolved", cycle: { items: ["stem:q1", "stem:q2"], started_by_seq: null } });
		expect(result.status).toBe("resolved");
		expect(result.cycle.items).toContain("stem:q3");
	});

	it("lets a target negative move resolved only when reactivation is released", () => {
		const negative = [event(3, { verdict: "misconception_present" })];
		expect(fold(negative, { status: "resolved" }).status).toBe("resolved");
		expect(fold(negative, { status: "resolved", policy: "reactivate" }).status).toBe("active");
	});

	it("moves stale to repairing on an independent positive", () => {
		expect(fold([event(1)], { status: "stale" }).status).toBe("repairing");
	});

	it("refuses to close when no item fingerprint exists", () => {
		const result = fold([event(1, { item_key: null }), event(2, { item_key: null })]);
		expect(result.status).toBe("repairing");
		expect(result.ignored.some((item) => item.reason.includes("no item fingerprint"))).toBe(true);
	});
});

describe("policy switch", () => {
	it("off records the cursor but never moves the status", () => {
		const result = fold([event(1), event(2)], { policy: "off" });
		expect(result.status).toBe("active");
		expect(result.folded_through_seq).toBe(2);
		expect(result.ignored.every((item) => item.reason.includes("off"))).toBe(true);
	});

	it("no policy writes resolved", () => {
		for (const policy of ["repairing", "suggest"] as const) {
			expect(fold([event(1), event(2)], { policy }).status, policy).toBe("repairing");
		}
	});

	it("suggest reports the closure without writing it", () => {
		const result = fold([event(1), event(2)], { policy: "suggest" });
		expect(result.status).toBe("repairing");
		expect(result.proposed_status).toBe("resolved");
	});

	it("repairing reports no proposal", () => {
		expect(fold([event(1), event(2)], { policy: "repairing" }).proposed_status).toBeUndefined();
	});
});

describe("manual status and cursor", () => {
	it("a manual status starts a new cycle", () => {
		const result = fold([event(4)], {
			status: "stale",
			manual_at_seq: 3,
			cycle: { items: ["stem:q1", "stem:q2"], started_by_seq: null },
		});
		expect(result.status).toBe("repairing");
		expect(result.cycle.items).toEqual(["stem:q4"]);
	});

	it("ignores evidence the manual edit already observed", () => {
		const result = fold([event(1), event(2)], { status: "stale", manual_at_seq: 2 });
		expect(result.status).toBe("stale");
		expect(result.ignored.every((item) => item.reason.includes("manual status"))).toBe(true);
	});

	it("resumes from the cursor instead of refolding", () => {
		const events = [event(1), event(2)];
		const full = fold(events);
		const resumed = fold(events, {
			status: "repairing",
			cycle: { items: ["stem:q1"], started_by_seq: null },
			folded_through_seq: 1,
		});
		expect(resumed.status).toBe(full.status);
		expect(resumed.cycle.items).toEqual(full.cycle.items);
	});

	it("is idempotent when the same prefix is folded again", () => {
		const events = [event(1), event(2)];
		const once = fold(events, { policy: "suggest" });
		const twice = fold(events, {
			status: once.status,
			cycle: once.cycle,
			folded_through_seq: once.folded_through_seq,
			policy: "suggest",
		});
		expect(twice.status).toBe(once.status);
		expect(twice.cycle).toEqual(once.cycle);
	});
});

describe("integrity", () => {
	it("freezes at the first broken summary and refuses later events", () => {
		const result = fold([
			event(1),
			event(2, { integrity_error: true }),
			event(3),
		]);
		expect(result.fail_closed).toBe(true);
		expect(result.status).toBe("repairing");
		expect(result.cycle.items).toEqual(["stem:q1"]);
		expect(result.ignored).toContainEqual({ seq: 3, event_id: "evt_3", reason: "fail-closed after integrity error at seq 2" });
	});

	it("orders by seq, not by array position", () => {
		const result = fold([event(2), event(1, { verdict: "misconception_present" })]);
		expect(result.status).toBe("repairing");
	});
});

describe("item key", () => {
	it("uses the server content fingerprint", () => {
		expect(itemKeyOf("abc123")).toBe("stem:abc123");
	});

	it("returns null without a fingerprint rather than falling back to the question id", () => {
		expect(itemKeyOf(undefined)).toBeNull();
		expect(itemKeyOf("   ")).toBeNull();
	});
});

describe("reactivation is a separate release", () => {
	const closed = { status: "resolved" as const, cycle: emptyCycle(), folded_through_seq: 0 };

	it("repairing and suggest never reopen a closed record", () => {
		for (const policy of ["repairing", "suggest"] as const) {
			const result = fold([event(1, { verdict: "misconception_present" })], { ...closed, policy });
			expect(result.status, policy).toBe("resolved");
			expect(result.ignored.some((item) => item.reason.includes("not reopened")), policy).toBe(true);
		}
	});

	it("reactivate reopens it and restarts the cycle", () => {
		const result = fold([event(1, { verdict: "misconception_present" })], { ...closed, policy: "reactivate" });
		expect(result.status).toBe("active");
		expect(result.cycle).toEqual({ items: [], started_by_seq: 1 });
	});

	it("reactivate also reopens a stale record", () => {
		const result = fold([event(1, { verdict: "misconception_present" })], {
			...closed,
			status: "stale",
			policy: "reactivate",
		});
		expect(result.status).toBe("active");
	});

	it("reactivate still includes everything suggest does", () => {
		const result = fold([event(1), event(2)], { status: "active", cycle: emptyCycle(), folded_through_seq: 0, policy: "reactivate" });
		expect(result.proposed_status).toBe("resolved");
	});

	it("a negative on a live record behaves the same under every non-off policy", () => {
		for (const policy of ["repairing", "suggest", "reactivate"] as const) {
			const result = fold([event(1, { verdict: "misconception_present" })], {
				status: "repairing",
				cycle: { items: ["stem:q1"], started_by_seq: null },
				folded_through_seq: 0,
				policy,
			});
			expect(result.status, policy).toBe("active");
		}
	});
});

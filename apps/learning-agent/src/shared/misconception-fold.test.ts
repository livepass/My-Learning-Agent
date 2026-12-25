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
		integrity_error_seq?: number | null;
	} = {},
) => foldMisconceptionState(KEY, {
	status: options.status ?? "active",
	cycle: options.cycle ?? emptyCycle(),
	folded_through_seq: options.folded_through_seq ?? 0,
	manual_at_seq: options.manual_at_seq ?? null,
	integrity_error_seq: options.integrity_error_seq ?? null,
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

/**
 * E5.2-B3-P3 — the three defects observed in the running product.
 */
describe("P01: an unprovable item never proves a second item", () => {
	const known = (seq: number) => event(seq, { item_key: "stem:known" });
	const unknown = (seq: number) => event(seq, { item_key: null });

	it("is order-independent between an unknown and a known fingerprint", () => {
		for (const policy of ["repairing", "suggest", "reactivate"] as const) {
			const forward = fold([unknown(1), known(2)], { policy });
			const reverse = fold([known(1), unknown(2)], { policy });
			expect(forward.status, policy).toBe(reverse.status);
			expect(forward.cycle.items, policy).toEqual(reverse.cycle.items);
			expect(forward.proposed_status, policy).toBe(reverse.proposed_status);
			// Neither order may claim two distinct items.
			expect(forward.proposed_status, policy).toBeUndefined();
		}
	});

	it("still lets one qualified independent correct enter repairing", () => {
		for (const policy of ["repairing", "suggest", "reactivate"] as const) {
			const result = fold([unknown(1)], { policy });
			expect(result.status, policy).toBe("repairing");
			expect(result.proposed_status, policy).toBeUndefined();
		}
	});

	it("never derives item identity from the event, question or attempt id", () => {
		const result = fold([
			event(1, { item_key: null }),
			event(2, { item_key: null, event_id: "evt_other", question_id: "q_other", attempt_id: "att_other" }),
		], { policy: "suggest" });
		expect(result.status).toBe("repairing");
		expect(result.proposed_status).toBeUndefined();
	});

	it("still closes on two distinct known fingerprints", () => {
		expect(fold([event(1), event(2)], { policy: "suggest" }).proposed_status).toBe("resolved");
	});
});

describe("P02: a target negative ends the cycle and its proposal", () => {
	it("clears the proposal when the target misconception reappears", () => {
		for (const policy of ["suggest", "reactivate"] as const) {
			const result = fold([event(1), event(2), event(3, { verdict: "misconception_present" })], { policy });
			expect(result.status, policy).toBe("active");
			expect(result.proposed_status, policy).toBeUndefined();
			expect(result.cycle, policy).toEqual({ items: [], started_by_seq: 3 });
		}
	});

	it("keeps the proposal for evidence that does not restart the cycle", () => {
		const result = fold([event(1), event(2), event(3, { item_key: "stem:q1" })], { policy: "suggest" });
		expect(result.status).toBe("repairing");
		expect(result.proposed_status).toBe("resolved");
	});
});

describe("P03: the integrity boundary is its own position", () => {
	it("records the first broken seq, not the last good one", () => {
		const result = fold([event(1), event(2, { integrity_error: true }), event(3)]);
		expect(result.folded_through_seq).toBe(1);
		expect(result.integrity_error_seq).toBe(2);
		expect(result.fail_closed).toBe(true);
		expect(result.status).toBe("repairing");
	});

	it("records a break in the first row", () => {
		const result = fold([event(1, { integrity_error: true }), event(2)]);
		expect(result.folded_through_seq).toBe(0);
		expect(result.integrity_error_seq).toBe(1);
		expect(result.status).toBe("active");
		expect(result.cycle.items).toEqual([]);
	});

	it("keeps a boundary an earlier fold established", () => {
		const result = fold([event(1), event(2)], { folded_through_seq: 1, integrity_error_seq: 2 });
		expect(result.folded_through_seq).toBe(1);
		expect(result.integrity_error_seq).toBe(2);
		expect(result.fail_closed).toBe(true);
	});

	it("reports no boundary when every summary verifies", () => {
		const result = fold([event(1), event(2)]);
		expect(result.integrity_error_seq).toBeUndefined();
		expect(result.fail_closed).toBe(false);
	});
});

describe("policy matrix", () => {
	const positives = [event(1), event(2)];

	it("off records the cursor and changes nothing else", () => {
		const result = fold(positives, { policy: "off" });
		expect(result.status).toBe("active");
		expect(result.cycle.items).toEqual([]);
		expect(result.proposed_status).toBeUndefined();
		expect(result.folded_through_seq).toBe(2);
	});

	it("repairing moves a live record but never proposes closure", () => {
		const result = fold(positives, { policy: "repairing" });
		expect(result.status).toBe("repairing");
		expect(result.cycle.items).toEqual(["stem:q1", "stem:q2"]);
		expect(result.proposed_status).toBeUndefined();
	});

	it("suggest proposes closure without writing it", () => {
		const result = fold(positives, { policy: "suggest" });
		expect(result.status).toBe("repairing");
		expect(result.proposed_status).toBe("resolved");
	});

	it("reactivate behaves like suggest on a live record", () => {
		const result = fold(positives, { policy: "reactivate" });
		expect(result.status).toBe("repairing");
		expect(result.proposed_status).toBe("resolved");
	});

	it("no policy writes resolved", () => {
		for (const policy of ["off", "repairing", "suggest", "reactivate"] as const) {
			expect(fold(positives, { policy }).status, policy).toBe(policy === "off" ? "active" : "repairing");
		}
	});

	it("neutral evidence after a proposal keeps it", () => {
		const result = fold([...positives, event(3, { verdict: "partial_understanding" })], { policy: "suggest" });
		expect(result.status).toBe("repairing");
		expect(result.proposed_status).toBe("resolved");
	});

	it("a human close after a proposal wins over it", () => {
		const result = fold(positives, { policy: "suggest", manual_at_seq: 2 });
		expect(result.status).toBe("active");
		expect(result.proposed_status).toBeUndefined();
	});

	it("a human reopen after a proposal clears it", () => {
		const result = fold(positives, { policy: "suggest", status: "stale", manual_at_seq: 2 });
		expect(result.status).toBe("stale");
		expect(result.proposed_status).toBeUndefined();
	});
});

describe("incremental and full folds agree", () => {
	/** Deterministic pseudo-random history: fixed seed, fixed order. */
	function seededHistory(): MisconceptionFoldEvent[] {
		let seed = 20260101;
		const next = () => {
			seed = (seed * 1664525 + 1013904223) >>> 0;
			return seed / 2 ** 32;
		};
		const verdicts = [
			"correct_understanding",
			"correct_understanding",
			"misconception_present",
			"partial_understanding",
			"insufficient_evidence",
			"not_assessed",
		] as const;
		const hints = [
			null,
			{ hint_level: 0, answer_revealed: false },
			{ hint_level: 2, answer_revealed: false },
			{ hint_level: 3, answer_revealed: true },
		] as const;
		const events: MisconceptionFoldEvent[] = [];
		for (let seq = 1; seq <= 24; seq += 1) {
			const roll = next();
			const verdict = verdicts[Math.floor(next() * verdicts.length)]!;
			const item = roll < 0.3 ? null : `stem:item-${Math.floor(next() * 4)}`;
			events.push(event(seq, {
				verdict,
				item_key: item,
				hint: hints[Math.floor(next() * hints.length)] ?? null,
			}));
		}
		return events;
	}

	it("matches a one-shot fold at every prefix under every policy", () => {
		const history = seededHistory();
		for (const policy of ["off", "repairing", "suggest", "reactivate"] as const) {
			for (let length = 1; length <= history.length; length += 1) {
				const prefix = history.slice(0, length);
				const once = fold(prefix, { policy });

				let state: {
					status: "active" | "repairing" | "resolved" | "stale";
					cycle: ReturnType<typeof emptyCycle>;
					folded_through_seq: number;
				} = { status: "active", cycle: emptyCycle(), folded_through_seq: 0 };
				let proposed: string | undefined;
				for (const step of prefix) {
					const result = fold([step], { policy, ...state });
					state = { status: result.status, cycle: result.cycle, folded_through_seq: result.folded_through_seq };
					proposed = result.proposed_status;
				}

				expect(state.status, `${policy}@${length}`).toBe(once.status);
				expect(state.cycle, `${policy}@${length}`).toEqual(once.cycle);
				expect(state.folded_through_seq, `${policy}@${length}`).toBe(once.folded_through_seq);
				expect(proposed, `${policy}@${length}`).toBe(once.proposed_status);
			}
		}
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

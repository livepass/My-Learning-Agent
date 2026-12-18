import { describe, expect, it } from "vitest";

import {
	repairOfferId,
	resolveRepairTarget,
	revalidateRepairTarget,
	sameRepairTarget,
	withRepairOffer,
} from "./repair-target.js";
import { createDefaultProfile, type LearningEvent, type LearnerProfile } from "../memory/learner/types.js";
import { createMisconceptionId } from "../memory/learner/misconception-identity.js";

/**
 * E5.2-B3-P2 — the review entry.
 *
 * A repair target can only be built from a completed teaching turn, and a
 * closed record has nothing left to teach. These cases pin the narrower rule
 * that makes a closed conclusion re-examinable without letting the two
 * purposes be swapped.
 */

const CONCEPT = "concept_a";
const COURSE = "course_a";
const DESCRIPTION = "认为赋值会创建独立副本";

const ID = createMisconceptionId(CONCEPT, DESCRIPTION);

function profileWith(status: LearnerProfile["misconceptions"][number]["status"]): LearnerProfile {
	const profile = createDefaultProfile("default");
	profile.version = 4;
	profile.knowledge_states.push({
		concept_id: CONCEPT,
		concept_name: "变量赋值",
		domain: "python",
		course_id: COURSE,
		mastery: 0.4,
		confidence: 0.5,
		stability: 0.2,
		evidence_ids: [],
		diagnosis: "",
		next_actions: [],
		origin: "derived",
		state_label: "misconception",
	});
	profile.misconceptions.push({
		misconception_id: ID,
		concept_id: CONCEPT,
		description: DESCRIPTION,
		status,
		severity: 0.5,
		confidence: 0.5,
		first_seen_at: "2026-11-01T00:00:00.000Z",
		last_seen_at: "2026-11-20T00:00:00.000Z",
		evidence_ids: ["evt_origin"],
		// The trust entry reads the ledger to confirm where this record came from;
		// a hand-written record with no source is refused before any purpose rule.
		origin_event_id: "evt_origin",
		repair_strategy: "",
	});
	return profile;
}

/** The ledger row the trust entry reads to confirm the record's origin. */
function originEvent(): LearningEvent {
	return {
		event_id: "evt_origin",
		learner_id: "default",
		timestamp: "2026-11-01T00:00:00.000Z",
		event_type: "concept_explained",
		context: { concept_ids: [CONCEPT], session_id: "s1" },
		payload: { concept: CONCEPT },
		derived_signals: { misconception_candidates: [DESCRIPTION] },
	};
}

function resolve(
	profile: LearnerProfile,
	purpose: "repair" | "review" | undefined,
) {
	return resolveRepairTarget({
		profile,
		events: [originEvent()],
		concept_id: CONCEPT,
		course_id: COURSE,
		candidate_id: ID,
		source: "learner_selected",
		...(purpose ? { purpose } : {}),
		now: new Date("2026-12-18T00:00:00.000Z"),
	});
}

describe("review purpose", () => {
	it("refuses a review of a live record", () => {
		for (const status of ["active", "repairing"] as const) {
			expect(resolve(profileWith(status), "review"), status)
				.toMatchObject({ status: "refused", code: "not_reviewable" });
		}
	});

	it("builds a review target for a closed record", () => {
		for (const status of ["resolved", "stale"] as const) {
			const result = resolve(profileWith(status), "review");
			expect(result.status, status).toBe("ok");
			if (result.status !== "ok") return;
			expect(result.target.purpose).toBe("review");
			expect(result.target.misconception_id).toBe(ID);
		}
	});

	it("still refuses a repair of a closed record", () => {
		for (const status of ["resolved", "stale"] as const) {
			expect(resolve(profileWith(status), "repair"), status)
				.toMatchObject({ status: "refused", code: "not_repairable" });
			// Omitting the purpose keeps the pre-P2 rule exactly.
			expect(resolve(profileWith(status), undefined), status)
				.toMatchObject({ status: "refused", code: "not_repairable" });
		}
	});

	it("still builds a repair target for a live record", () => {
		const result = resolve(profileWith("active"), undefined);
		expect(result.status).toBe("ok");
		if (result.status !== "ok") return;
		expect(result.target.purpose).toBe("repair");
	});
});

describe("review offers are distinct from repair offers", () => {
	// The two purposes apply to different statuses, so each target is built from
	// a record the rule actually admits; the comparison is between the handles,
	// not between two targets of one record.
	const reviewTarget = () => {
		const result = resolve(profileWith("resolved"), "review");
		if (result.status !== "ok") throw new Error("review target must resolve");
		return result.target;
	};
	const repairTarget = () => {
		const result = resolve(profileWith("active"), undefined);
		if (result.status !== "ok") throw new Error("repair target must resolve");
		return result.target;
	};

	it("never reuses a repair handle for a review", () => {
		expect(repairOfferId("s1", reviewTarget())).not.toBe(repairOfferId("s1", repairTarget()));
	});

	it("is not satisfied by a target of the other purpose", () => {
		expect(sameRepairTarget(reviewTarget(), repairTarget())).toBe(false);
		expect(sameRepairTarget(reviewTarget(), reviewTarget())).toBe(true);
	});

	it("revalidation keeps the purpose, so a review cannot become a repair", () => {
		const profile = profileWith("resolved");
		const offer = withRepairOffer("s1", reviewTarget());
		const checked = revalidateRepairTarget({
			profile,
			events: [originEvent()],
			offer,
			course_id: COURSE,
			now: new Date("2026-12-18T00:00:00.000Z"),
		});
		expect(checked.status).toBe("ok");
		if (checked.status !== "ok") return;
		expect(checked.target.purpose).toBe("review");

		// Once the record reopens, the review target no longer applies.
		const reopened = profileWith("active");
		expect(revalidateRepairTarget({
			profile: reopened,
			events: [originEvent()],
			offer,
			course_id: COURSE,
			now: new Date("2026-12-18T00:00:00.000Z"),
		})).toMatchObject({ status: "refused", code: "not_reviewable" });
	});
});

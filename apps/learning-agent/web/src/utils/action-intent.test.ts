import { describe, expect, it } from "vitest";
import { actionIntentParams, parseActionIntent } from "./action-intent.js";

/**
 * E5.1 — the URL is a claim, so the parser is strict: an unknown action, a
 * malformed concept/course id or a missing reason must never turn into a card
 * that looks authoritative.
 */
describe("parseActionIntent", () => {
	const valid = "?intent=action&action=practice&action_concept_id=concept_a&action_course_id=course_english&action_reason=fragile_evidence";

	it("parses a complete practice action", () => {
		expect(parseActionIntent(valid)).toEqual({
			action: "practice",
			conceptId: "concept_a",
			courseId: "course_english",
			reasonCode: "fragile_evidence",
		});
	});

	it("accepts a learn action without a course (legacy unclassified concept)", () => {
		expect(parseActionIntent("?intent=action&action=learn&action_concept_id=concept_a&action_reason=active_misconception"))
			.toEqual({ action: "learn", conceptId: "concept_a", reasonCode: "active_misconception" });
	});

	it("returns null for a plain page, an unknown action or a review intent", () => {
		expect(parseActionIntent("?page=practice")).toBeNull();
		expect(parseActionIntent("?intent=action&action=teach&action_concept_id=concept_a")).toBeNull();
		expect(parseActionIntent("?intent=review&action=practice&action_concept_id=concept_a")).toBeNull();
	});

	it("drops an unsafe course id instead of using it", () => {
		expect(parseActionIntent("?intent=action&action=practice&action_concept_id=concept_a&action_course_id=../etc"))
			.toEqual({ action: "practice", conceptId: "concept_a" });
	});

	it("drops an unknown reason code; the page then refuses to verify the card", () => {
		expect(parseActionIntent("?intent=action&action=practice&action_concept_id=concept_a&action_reason=because"))
			.toEqual({ action: "practice", conceptId: "concept_a" });
	});

	it("round-trips through the builder", () => {
		const link = parseActionIntent(valid)!;
		const params = new URLSearchParams(actionIntentParams(link));
		expect(params.get("intent")).toBe("action");
		expect(params.get("action")).toBe("practice");
		expect(params.get("action_concept_id")).toBe("concept_a");
		expect(params.get("action_course_id")).toBe("course_english");
		expect(params.get("action_reason")).toBe("fragile_evidence");
	});

	it("E5.2-B1-Final: parses and round-trips a verification invitation handle", () => {
		const query = "?intent=action&action=verification&action_concept_id=concept_a&action_course_id=course_english&action_reason=active_misconception&action_repair_offer_id=rto_9f8e7d6c5b4a39281706f5e4&action_misconception_id=misc_1";
		expect(parseActionIntent(query)).toEqual({
			action: "verification",
			conceptId: "concept_a",
			courseId: "course_english",
			reasonCode: "active_misconception",
			repairOfferId: "rto_9f8e7d6c5b4a39281706f5e4",
			misconceptionId: "misc_1",
		});
		const params = new URLSearchParams(actionIntentParams({
			action: "verification",
			conceptId: "concept_a",
			repairOfferId: "rto_9f8e7d6c5b4a39281706f5e4",
		}));
		expect(params.get("action_repair_offer_id")).toBe("rto_9f8e7d6c5b4a39281706f5e4");
		expect(parseActionIntent(`?${params.toString()}`)?.repairOfferId).toBe("rto_9f8e7d6c5b4a39281706f5e4");
	});
});

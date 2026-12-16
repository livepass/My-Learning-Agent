import { describe, expect, it } from "vitest";

import { ArgumentError, checkCoverage, parseRunRequest } from "../args.js";

/**
 * E5.2-B2-B3-R1 — §3.4 argument guards.
 *
 * These run before the dataset is read, so a mistyped flag cannot produce a
 * smaller run that still looks formal.
 */

describe("parseRunRequest", () => {
	it("accepts the closed provider and stage sets", () => {
		expect(parseRunRequest("fixture", "smoke", undefined)).toEqual({ provider: "fixture", stage: "smoke", limit: undefined });
		expect(parseRunRequest("live", "main", 48)).toEqual({ provider: "live", stage: "main", limit: 48 });
	});

	it("refuses an unknown provider instead of defaulting to live", () => {
		expect(() => parseRunRequest("openai", "main", undefined)).toThrow(ArgumentError);
		expect(() => parseRunRequest("Live", "main", undefined)).toThrow(ArgumentError);
	});

	it("refuses an unknown stage", () => {
		expect(() => parseRunRequest("fixture", "beta", undefined)).toThrow(ArgumentError);
	});

	it("refuses a non-positive or fractional limit", () => {
		expect(() => parseRunRequest("fixture", "smoke", 0)).toThrow(ArgumentError);
		expect(() => parseRunRequest("fixture", "smoke", 1.5)).toThrow(ArgumentError);
	});
});

describe("checkCoverage", () => {
	const formal = { samples: 48, questions: 12 };

	it("refuses a main-stage limit that shrinks the dataset", () => {
		expect(() => checkCoverage({ provider: "fixture", stage: "main", limit: 4 }, { samples: 48, questions: 12 }, formal))
			.toThrow(ArgumentError);
	});

	it("accepts a main-stage limit equal to the full dataset", () => {
		expect(() => checkCoverage({ provider: "fixture", stage: "main", limit: 48 }, { samples: 48, questions: 12 }, formal))
			.not.toThrow();
	});

	it("refuses a main-stage dataset with the wrong shape", () => {
		expect(() => checkCoverage({ provider: "fixture", stage: "main", limit: undefined }, { samples: 47, questions: 12 }, formal))
			.toThrow(ArgumentError);
		expect(() => checkCoverage({ provider: "fixture", stage: "main", limit: undefined }, { samples: 48, questions: 11 }, formal))
			.toThrow(ArgumentError);
	});

	it("does not constrain a non-main stage", () => {
		expect(() => checkCoverage({ provider: "fixture", stage: "smoke", limit: 4 }, { samples: 4, questions: 2 }, formal))
			.not.toThrow();
	});
});

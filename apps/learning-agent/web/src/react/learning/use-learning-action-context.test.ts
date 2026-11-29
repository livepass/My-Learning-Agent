// @vitest-environment jsdom
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useLearningActionContext } from "./use-learning-action-context.js";
import type { LearningActionContext, LearningActionIntentInput } from "../../types/learner.js";

/**
 * E5.1 — the confirmation card must never be repainted by a late response for
 * a concept/action the learner already left. This is the page-level half of
 * T17; the server half is the action-context freshness check.
 */

const api = vi.hoisted(() => ({ getLearningActionContext: vi.fn() }));
vi.mock("../../api/learner.js", async () => {
	const actual = await vi.importActual<typeof import("../../api/learner.js")>("../../api/learner.js");
	return { ...actual, ...api };
});

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}

function context(conceptId: string, action: "practice" | "diagnose" = "practice"): LearningActionContext {
	return {
		status: "ok",
		as_of: "2026-11-29T08:00:00.000Z",
		profile_version: 1,
		concept: { concept_id: conceptId, name: conceptId, name_available: true, course_id: "course_b" },
		course: { course_id: "course_b", title: "英语同义替换", status: "in_progress" },
		recommendation: {
			concept_id: conceptId,
			course_id: "course_b",
			concept_name: conceptId,
			name_available: true,
			action,
			suggested_kind: "application",
			reason_code: "fragile_evidence",
			reason: "",
			also_matches: [],
			evidence_basis: {
				state_label: "fragile",
				evidence_count: 1,
				has_active_misconception: false,
				provenance_limited: false,
				exposure_only: false,
			},
		},
		misconceptions: [],
		unclassified: false,
	};
}

const A: LearningActionIntentInput = { concept_id: "concept_a", action: "practice", reason_code: "fragile_evidence", course_id: "course_b" };
const B: LearningActionIntentInput = { concept_id: "concept_b", action: "diagnose", reason_code: "learning_needs_diagnosis", course_id: "course_b" };

beforeEach(() => {
	vi.clearAllMocks();
});

describe("useLearningActionContext", () => {
	it("drops a late answer for the intent the learner already left", async () => {
		const first = deferred<LearningActionContext>();
		const second = deferred<LearningActionContext>();
		api.getLearningActionContext
			.mockReturnValueOnce(first.promise)
			.mockReturnValueOnce(second.promise);

		const { result, rerender } = renderHook(
			({ intent }: { intent: LearningActionIntentInput | null }) => useLearningActionContext(intent),
			{ initialProps: { intent: A } },
		);
		expect(result.current.loading).toBe(true);

		rerender({ intent: B });
		await act(async () => {
			second.resolve(context("concept_b", "diagnose"));
		});
		await waitFor(() => expect(result.current.data?.status).toBe("ok"));
		const shown = result.current.data;
		if (shown?.status !== "ok") throw new Error("expected an ok context");
		expect(shown.concept.concept_id).toBe("concept_b");

		// The first request finishing late must not overwrite the second card.
		await act(async () => {
			first.resolve(context("concept_a"));
		});
		const afterLate = result.current.data;
		if (afterLate?.status !== "ok") throw new Error("expected an ok context");
		expect(afterLate.concept.concept_id).toBe("concept_b");
	});

	it("reports a failed read without inventing a card", async () => {
		api.getLearningActionContext.mockRejectedValue({
			status: 503,
			data: { message: "学习档案暂不可用" },
		});
		const { result } = renderHook(() => useLearningActionContext(A));
		await waitFor(() => expect(result.current.failed).toBe(true));
		expect(result.current.data).toBeNull();
		expect(result.current.serverMessage).toBe("学习档案暂不可用");
	});

	it("stays idle without a complete intent (no reason code)", () => {
		const { result } = renderHook(() => useLearningActionContext(null));
		expect(result.current).toEqual({ loading: false, failed: false, serverMessage: null, data: null });
		expect(api.getLearningActionContext).not.toHaveBeenCalled();
	});
});

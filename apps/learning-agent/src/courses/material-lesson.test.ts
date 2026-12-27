import { describe, expect, it } from "vitest";
import { explainEvidence, parseExplanation } from "./material-lesson.js";
import type { ModelCompletion } from "../shared/model-completion.js";

const excerpt = "在 Python 中，变量名称绑定对象，重新赋值会改变名称的绑定。";
const source = { id: "S1", source_id: "private_identifier", title: "private_filename",
	version: "fixture", ordinal: 1, excerpt };
const snapshot = { results: [source], revisions: ["private_revision"] };
const point = { id: "S1", quote: excerpt, explanation: "赋值改变名称与对象的绑定。" };
const model = { provider_id: "fixture", model_id: "stub", model_version: null, version_source: "unavailable" as const };

describe("course material lesson", () => {
	it("rejects fabricated identifiers, non-exact quotes, links and extra output", () => {
		expect(parseExplanation(JSON.stringify([point]), [source], "变量")).toEqual([point]);
		for (const invalid of [
			{ ...point, id: "S2" }, { ...point, quote: "变量是数学方程中可以取不同数值的符号。" },
			{ ...point, quote: "变量" }, { ...point, explanation: "https://example.invalid" },
			{ ...point, title: "untrusted source" }, { ...point, explanation: "[S2]" },
		]) expect(parseExplanation(JSON.stringify([point, invalid]), [source], "变量")).toBeNull();
	});

	it("never contacts a provider on an empty or invalidated snapshot", async () => {
		let calls = 0;
		const complete: ModelCompletion = async () => { calls++; return { status: "timeout" }; };
		await explainEvidence("变量", { results: [], revisions: [] }, async () => true, complete);
		await explainEvidence("变量", snapshot, async () => false, complete);
		expect(calls).toBe(0);
	});

	it("sends only the selected text and discards a response after a revision change", async () => {
		let current = true;
		const outcome = await explainEvidence("变量", snapshot, async () => current, async request => {
			expect(request.prompt).toContain(excerpt);
			expect(request.prompt).not.toContain("private_");
			current = false;
			return { status: "ok", text: JSON.stringify([point]), model };
		});
		expect(outcome).toEqual({ status: "changed" });
	});
});

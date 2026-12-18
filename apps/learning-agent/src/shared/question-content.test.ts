import { describe, expect, it } from "vitest";

import { questionContentFingerprint } from "./question-content.js";

/**
 * E5.2-B3-P1 — content identity of a question.
 *
 * The fingerprint decides whether two attempts are two observations of one
 * misconception, so its normalisation must ignore presentation differences and
 * nothing else.
 */
describe("question content fingerprint", () => {
	it("ignores surrounding and repeated whitespace", () => {
		expect(questionContentFingerprint("  解释赋值与复制  ")).toBe(questionContentFingerprint("解释赋值与复制"));
		expect(questionContentFingerprint("解释  赋值\t与复制")).toBe(questionContentFingerprint("解释 赋值 与复制"));
	});

	it("treats full-width and half-width ASCII punctuation as the same", () => {
		expect(questionContentFingerprint("A 与 B 互斥吗？")).toBe(questionContentFingerprint("A 与 B 互斥吗?"));
		expect(questionContentFingerprint("Ｐ（Ａ）")).toBe(questionContentFingerprint("P(A)"));
	});

	it("keeps a one-character semantic difference", () => {
		expect(questionContentFingerprint("A 与 B 互斥吗？")).not.toBe(questionContentFingerprint("A 与 B 独立吗？"));
	});

	it("does not fold case, because case can change meaning in code", () => {
		expect(questionContentFingerprint("print(a)")).not.toBe(questionContentFingerprint("Print(a)"));
	});

	it("is stable across calls", () => {
		const text = "某疾病患病率 1%，检测灵敏度 90%，假阳性率 5%。";
		expect(questionContentFingerprint(text)).toBe(questionContentFingerprint(text));
	});
});

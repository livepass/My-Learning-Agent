// @vitest-environment jsdom
import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderWithTooltipProvider as render } from "./test-utils.js";
import { MarkdownArtifact } from "./MarkdownArtifact.js";
import { themeStore } from "../stores/theme-store.js";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		t: (_key: string, fallback?: string) => fallback ?? _key,
	}),
}));

const PYTHON_SAMPLE = [
	"```python",
	"# calculate total",
	"def calculate_sum(numbers):",
	"    total = 0",
	"    for number in numbers:",
	"        total += number",
	"    return total",
	"```",
].join("\n");

const SIMPLE_SAMPLE = [
	"```python",
	"x = 10",
	"y = x",
	"x = 20",
	"print(y)",
	"```",
].join("\n");

if (typeof Element !== "undefined" && !Element.prototype.scrollTo) {
	Element.prototype.scrollTo = () => { /* noop */ };
}

function parseColor(value: string): [number, number, number] | null {
	const trimmed = value.trim();
	const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
	if (hex) {
		const raw = hex[1].length === 3 ? hex[1].split("").map((c) => c + c).join("") : hex[1];
		return [parseInt(raw.slice(0, 2), 16), parseInt(raw.slice(2, 4), 16), parseInt(raw.slice(4, 6), 16)];
	}
	const rgb = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(trimmed);
	if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
	return null;
}

function luminance([r, g, b]: [number, number, number]): number {
	const channels = [r, g, b].map((v) => {
		const c = v / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(a: string, b: string): number {
	const ca = parseColor(a);
	const cb = parseColor(b);
	if (!ca || !cb) return 0;
	const l1 = luminance(ca);
	const l2 = luminance(cb);
	return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function tokenSpans(container: HTMLElement): HTMLElement[] {
	return Array.from(container.querySelectorAll<HTMLElement>('[data-streamdown="code-block-body"] span[style*="--sdm-c"]'));
}

function tokenColor(span: HTMLElement): string {
	return span.style.getPropertyValue("--sdm-c").trim();
}

async function waitForHighlight(container: HTMLElement): Promise<HTMLElement[]> {
	await waitFor(() => {
		const spans = tokenSpans(container);
		expect(spans.length).toBeGreaterThan(0);
		// Highlighted tokens carry real palette colors (not the raw fallback).
		expect(spans.some((span) => tokenColor(span).startsWith("#"))).toBe(true);
	}, { timeout: 8000 });
	return tokenSpans(container);
}

function tokenText(span: HTMLElement): string {
	return span.textContent ?? "";
}

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.useRealTimers();
	themeStore.apply("light");
});

describe("E5.3-A-R2.4 P1: code rendering follows the app theme", () => {
	it.each(["light", "dark"])("uses readable theme tokens for structured questions and course labels (%s)", theme => {
		const src = resolve(process.cwd(), "apps/learning-agent/web/src");
		const css = readFileSync(resolve(src, "react/shell/shell.css"), "utf-8");
		const themes = readFileSync(resolve(src, "themes.css"), "utf-8");
		const palette = themes.split(':root[data-theme="' + theme + '"]')[1].split("}")[0];
		const color = (key: string) => palette.split("--inno-" + key + ":")[1].split(";")[0].trim();
		const pre = css.split(".mla-question-blocks > pre {")[1].split("}")[0];
		expect(pre).toContain("color: var(--inno-text)");
		expect(pre).toContain("background: var(--inno-surface-muted)");
		expect(pre).toContain("overflow-x: auto");
		expect(css).toMatch(/\.mla-question-blocks > pre > code\s*\{[^}]*color:\s*inherit/);
		expect(css).toMatch(/\.mla-knowledge-row__domain\s*\{[^}]*color:\s*var\(--inno-text-muted\)/);
		expect(contrast(color("text"), color("surface-muted"))).toBeGreaterThanOrEqual(4.5);
		expect(contrast(color("text-muted"), color("surface"))).toBeGreaterThanOrEqual(4.5);
	});

	it("A01/A02: light and dark palettes are readable with >= 4.5:1 contrast", async () => {
		const light = render(<MarkdownArtifact content={PYTHON_SAMPLE} />);
		await waitForHighlight(light.container);
		const lightColors = tokenSpans(light.container).map(tokenColor);
		expect(lightColors.every((color) => contrast(color, "#ffffff") >= 4.5)).toBe(true);
		const lightIdentifier = tokenSpans(light.container).find((span) => tokenText(span).trim() === "total" && tokenColor(span) === "#24292e");
		expect(lightIdentifier || tokenSpans(light.container).some((span) => tokenColor(span).toLowerCase() === "#24292e")).toBe(true);
		light.unmount();

		act(() => { themeStore.apply("dark"); });
		expect(document.documentElement.dataset.theme).toBe("dark");
		const dark = render(<MarkdownArtifact content={PYTHON_SAMPLE} />);
		await waitForHighlight(dark.container);
		const darkColors = tokenSpans(dark.container).map(tokenColor);
		// Dark surface is --inno-surface #303030 mixed with surface-muted: use
		// the slightly lighter #343434 as the conservative worst case.
		expect(darkColors.every((color) => contrast(color, "#343434") >= 4.5)).toBe(true);
		// Identifiers must not be the old near-black github-light #24292e.
		expect(darkColors.some((color) => color.toLowerCase() === "#24292e")).toBe(false);
		// Comments use the high-contrast variant (github-dark's #6A737D is 2.74:1).
		expect(darkColors.some((color) => color.toLowerCase() === "#6a737d")).toBe(false);
	});

	it("A04: Python tokens keep distinct syntax colors and the simple sample is readable", async () => {
		for (const theme of ["light", "dark"] as const) {
			act(() => { themeStore.apply(theme); });
			const { container, unmount } = render(<MarkdownArtifact content={SIMPLE_SAMPLE} />);
			await waitForHighlight(container);
			const spans = tokenSpans(container);
			const colors = new Set(spans.map(tokenColor));
			expect(colors.size).toBeGreaterThanOrEqual(3);
			const background = theme === "dark" ? "#343434" : "#ffffff";
			for (const color of colors) expect(contrast(color, background)).toBeGreaterThanOrEqual(4.5);
			const identifier = spans.find((span) => tokenText(span).trim() === "x");
			expect(identifier).toBeTruthy();
			expect(contrast(tokenColor(identifier!), background)).toBeGreaterThanOrEqual(4.5);
			unmount();
		}

		act(() => { themeStore.apply("dark"); });
		const { container } = render(<MarkdownArtifact content={PYTHON_SAMPLE} />);
		await waitForHighlight(container);
		const spans = tokenSpans(container);
		const colorsByText = new Map<string, string>();
		for (const span of spans) {
			const text = tokenText(span).trim();
			if (text && !colorsByText.has(text)) colorsByText.set(text, tokenColor(span));
		}
		const syntaxColors = new Set(
			["def", "calculate_sum", "0", "for", "return"]
				.map((token) => colorsByText.get(token))
				.filter((color): color is string => Boolean(color)),
		);
		expect(syntaxColors.size).toBeGreaterThanOrEqual(3);
	});

	it("A03: inline code keeps readable theme colors and is not rendered as highlighted block tokens", () => {
		const { container } = render(<MarkdownArtifact content={"行内代码 `x = 10` 应当清晰可读。"} />);
		const inline = container.querySelector('[data-streamdown="inline-code"], .inno-markdown :not(pre) > code');
		expect(inline).not.toBeNull();
		expect(inline?.textContent).toBe("x = 10");
		expect(inline?.querySelector('span[style*="--sdm-c"]')).toBeNull();
		const css = readFileSync(resolve(process.cwd(), "apps/learning-agent/web/src/app.css"), "utf-8");
		expect(css).toMatch(/\.inno-markdown :where\(:not\(pre\) > code, \[data-streamdown="inline-code"\]\)\s*\{[^}]*color:\s*var\(--inno-text\)/s);
		expect(css).toMatch(/\.inno-markdown :where\(:not\(pre\) > code, \[data-streamdown="inline-code"\]\)\s*\{[^}]*background:\s*var\(--inno-surface-muted\)/s);
	});

	it("A05: switching light -> dark -> light updates already-rendered history messages without remounting", async () => {
		act(() => { themeStore.apply("light"); });
		const { container } = render(<MarkdownArtifact content={SIMPLE_SAMPLE} />);
		await waitForHighlight(container);
		const spanBefore = tokenSpans(container).find((span) => tokenText(span).trim() === "x")!;
		expect(tokenColor(spanBefore).toLowerCase()).toBe("#24292e");

		act(() => { themeStore.apply("dark"); });
		await waitFor(() => {
			const span = tokenSpans(container).find((item) => tokenText(item).trim() === "x");
			expect(span).toBeTruthy();
			expect(tokenColor(span!)).not.toBe("#24292e");
			expect(contrast(tokenColor(span!), "#343434")).toBeGreaterThanOrEqual(4.5);
		});
		const spanAfterDark = tokenSpans(container).find((span) => tokenText(span).trim() === "x")!;
		expect(spanAfterDark).toBe(spanBefore);

		act(() => { themeStore.apply("light"); });
		await waitFor(() => {
			const span = tokenSpans(container).find((item) => tokenText(item).trim() === "x");
			expect(tokenColor(span!).toLowerCase()).toBe("#24292e");
		});
	});

	it("A06: streaming code blocks highlight and update while keeping theme colors", async () => {
		act(() => { themeStore.apply("dark"); });
		const first = ["```python", "def add(a, b):", "    return a + b", "```"].join("\n");
		const second = ["```python", "def add(a, b):", "    total = a + b", "    return total", "```"].join("\n");
		const { container, rerender } = render(<MarkdownArtifact content={first} streaming />);
		await waitForHighlight(container);
		expect(tokenSpans(container).some((span) => tokenText(span).includes("return"))).toBe(true);
		for (const span of tokenSpans(container)) expect(contrast(tokenColor(span), "#343434")).toBeGreaterThanOrEqual(4.5);

		rerender(<MarkdownArtifact content={second} streaming />);
		await waitFor(() => {
			expect(container.textContent).toContain("total");
			expect(tokenSpans(container).some((span) => tokenText(span).trim() === "total")).toBe(true);
		}, { timeout: 8000 });
		for (const span of tokenSpans(container)) expect(contrast(tokenColor(span), "#343434")).toBeGreaterThanOrEqual(4.5);
	});

	it("A07: copy and download actions still work on the enhanced code block", async () => {
		const writeText = vi.fn(async () => undefined);
		vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
		const createObjectURL = vi.fn(() => "blob:inno-code");
		const revokeObjectURL = vi.fn();
		vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
		const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
		let downloadedFilename = "";
		const originalCreate = document.createElement.bind(document);
		vi.spyOn(document, "createElement").mockImplementation(((tagName: string) => {
			const element = originalCreate(tagName);
			if (tagName.toLowerCase() === "a") {
				Object.defineProperty(element, "download", {
					configurable: true,
					set(value: string) { downloadedFilename = value; },
					get() { return downloadedFilename; },
				});
			}
			return element;
		}) as typeof document.createElement);

		const { container, getByRole, queryByRole } = render(<MarkdownArtifact content={SIMPLE_SAMPLE} />);
		await waitForHighlight(container);
		const copyButton = container.querySelector('button[aria-label="复制代码"]');
		expect(copyButton).not.toBeNull();
		fireEvent.click(copyButton!);
		await waitFor(() => expect(writeText).toHaveBeenCalledWith(SIMPLE_SAMPLE.replace(/```python\n|```/g, "")));
		expect(anchorClick).not.toHaveBeenCalled();

		fireEvent.pointerDown(getByRole("button", { name: "更多" }), { button: 0, pointerType: "mouse" });
		await waitFor(() => expect(queryByRole("menuitem", { name: "下载代码" })).not.toBeNull());
		fireEvent.click(getByRole("menuitem", { name: "下载代码" }));
		expect(createObjectURL).toHaveBeenCalledOnce();
		expect(downloadedFilename).toBe("inno-code.py");
		expect(anchorClick).toHaveBeenCalledOnce();
		// downloadBlob revokes the object URL in a setTimeout(0); let it run
		// before afterEach restores the global URL object.
		await new Promise((resolve) => setTimeout(resolve, 10));
		expect(revokeObjectURL).toHaveBeenCalledWith("blob:inno-code");
	});
});

/**
 * E5.3-A-R1 (P6) — the packaged backend's runtime dependency closure.
 *
 * The packaged app once died at import time with:
 *
 *   ERR_PACKAGE_PATH_NOT_EXPORTED: Package subpath './lib/core.js' is not
 *   defined by "exports" in .../highlight.js/package.json
 *
 * `@earendil-works/pi-coding-agent` pins `highlight.js@10` and imports
 * `highlight.js/lib/core.js`; `highlight.js@11` dropped that subpath from its
 * `exports` map. Checking `package.json` versions alone cannot catch this,
 * because the failure is *how the specifier resolves from the real importer*.
 *
 * So this script reads the packaged importer, resolves every `highlight.js`
 * specifier it actually imports from that file's own location, and requires:
 *
 *   1. every specifier resolves (no ERR_PACKAGE_PATH_NOT_EXPORTED / not found);
 *   2. every resolved file lives inside the packaged app (never the source
 *      checkout, never the operator's global modules);
 *   3. the resolved core + a language actually highlight code (synthetic
 *      fenced-code input), proving the module graph is usable, not just present.
 *
 * Writes one summary line; exits non-zero on any failure. Never launches the app
 * and never touches user data.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const ROOT = resolve(process.argv[2] ?? ".");
const APP = join(ROOT, "dist-electron", "win-unpacked", "resources", "app");
const IMPORTER = join(
	APP,
	"node_modules",
	"@earendil-works",
	"pi-coding-agent",
	"dist",
	"utils",
	"syntax-highlight.js",
);

function fail(message) {
	process.stdout.write(`dependency closure: FAIL — ${message}\n`);
	process.exitCode = 1;
}

if (!existsSync(IMPORTER)) {
	fail(`packaged importer missing: ${relative(ROOT, IMPORTER)} (run desktop:pack:win first)`);
	process.exit();
}

const source = readFileSync(IMPORTER, "utf-8");
const specifiers = new Set();
for (const match of source.matchAll(/(?:from\s+|import\(\s*)["']([^"']+)["']/g)) {
	const specifier = match[1];
	if (specifier.startsWith("highlight.js")) specifiers.add(specifier);
}

if (specifiers.size === 0) {
	fail("the packaged importer no longer imports highlight.js (check the pinned dependency)");
	process.exit();
}

// Resolve from the packaged importer exactly as Node would load it, then prove
// the resolved modules can highlight code. One child process keeps it fast.
const child = `
import { fileURLToPath } from "node:url";
const parent = ${JSON.stringify(pathToFileURL(IMPORTER).href)};
const specs = ${JSON.stringify([...specifiers])};
const out = { resolved: [], failed: [] };
for (const spec of specs) {
  try {
    out.resolved.push({ spec, file: fileURLToPath(import.meta.resolve(spec, parent)) });
  } catch (error) {
    out.failed.push({ spec, error: error && error.code ? error.code : String(error && error.message) });
  }
}
try {
  const coreUrl = import.meta.resolve("highlight.js/lib/core.js", parent);
  const core = await import(coreUrl);
  const hljs = core.default ?? core;
  const langUrl = import.meta.resolve("highlight.js/lib/languages/python.js", parent);
  const lang = await import(langUrl);
  hljs.registerLanguage("python", lang.default ?? lang);
  const html = hljs.highlight("def add(a, b):\\n    return a + b", { language: "python" }).value;
  out.highlight = { ok: html.includes("hljs-") && html.includes("<span"), sample: html.length };
} catch (error) {
  out.highlight = { ok: false, error: error && error.code ? error.code : String(error && error.message) };
}
console.log(JSON.stringify(out));
`;

let parsed;
try {
	const raw = execFileSync(
		process.execPath,
		["--input-type=module", "-e", child],
		{ cwd: APP, encoding: "utf-8", timeout: 120_000, stdio: ["ignore", "pipe", "pipe"] },
	);
	parsed = JSON.parse(raw.trim().split("\n").filter(Boolean).at(-1));
} catch (error) {
	const detail = (error.stdout || error.stderr || "").toString().trim().split("\n").slice(-2).join(" ");
	fail(`resolution child failed${detail ? ` (${detail})` : ""}`);
	process.exit();
}

const problems = [];
for (const item of parsed.failed ?? []) {
	problems.push(`${item.spec} -> ${item.error}`);
}
for (const item of parsed.resolved ?? []) {
	if (!item.file.startsWith(APP)) {
		problems.push(`${item.spec} escaped the package: ${item.file}`);
	} else if (!existsSync(item.file)) {
		problems.push(`${item.spec} -> missing file ${item.file}`);
	}
}
if (!parsed.highlight?.ok) {
	problems.push(`synthetic highlight failed: ${parsed.highlight?.error ?? "no markup produced"}`);
}

if (problems.length > 0) {
	fail(`${problems.length} problem(s): ${problems.slice(0, 4).join(" | ")}`);
	process.exit();
}

const resolvedCount = (parsed.resolved ?? []).length;
process.stdout.write(
	`dependency closure: OK — ${resolvedCount} highlight.js specifier(s) resolve inside the package, synthetic highlight ${parsed.highlight.sample} bytes\n`,
);

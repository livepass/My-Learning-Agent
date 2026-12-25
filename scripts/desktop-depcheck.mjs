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
 * Resolution method (corrected in E5.3-A-R1): Node 24.14 ignores the second
 * `parentURL` argument of `import.meta.resolve(spec, parent)` unless an
 * experimental flag is set, so the previous child resolved from the eval
 * module's cwd (the package root) and silently tested the root-level copy
 * instead of the nested one the importer actually loads. This script instead
 * runs the resolver with its working directory set to the importer's own
 * directory: `--input-type=module -e` makes the eval module's URL
 * `<importerDir>/[eval1]`, so Node's real ESM resolver walks `node_modules`
 * upward from the importer exactly as it does for the real import.
 *
 * The script then requires:
 *
 *   1. every specifier resolves (no ERR_PACKAGE_PATH_NOT_EXPORTED / not found);
 *   2. every resolved file's real path is inside the packaged app AND inside
 *      the nested highlight.js package the importer is pinned to (never the
 *      root-level copy, never the source checkout, never global modules);
 *   3. the resolved core + a language actually highlight code (synthetic
 *      fenced-code input), proving the module graph is usable, not just present.
 *
 * `checkDependencyClosure` is exported for synthetic fixtures (see
 * electron/depcheck.test.ts); the CLI writes one summary line and exits
 * non-zero on any failure. Never launches the app, never touches user data,
 * never modifies node_modules.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

export const IMPORTER_SEGMENTS = [
	"node_modules", "@earendil-works", "pi-coding-agent", "dist", "utils", "syntax-highlight.js",
];

export function importerPathFor(appDir) {
	return join(appDir, ...IMPORTER_SEGMENTS);
}

/** The highlight.js specifiers the given importer source actually references. */
export function findHighlightSpecifiers(source) {
	const specifiers = new Set();
	for (const match of source.matchAll(/(?:from\s+|import\(\s*)["']([^"']+)["']/g)) {
		const specifier = match[1];
		if (specifier === "highlight.js" || specifier.startsWith("highlight.js/")) specifiers.add(specifier);
	}
	return [...specifiers];
}

function packageVersionAt(packageDir) {
	try {
		return JSON.parse(readFileSync(join(packageDir, "package.json"), "utf-8")).version ?? null;
	} catch {
		return null;
	}
}

/** Is `candidate` strictly inside `parentDir` (real paths, segment-aware)? */
function isWithin(parentDir, candidate) {
	const rel = relative(parentDir, candidate);
	return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function realOrResolved(value) {
	try {
		return realpathSync(value);
	} catch {
		return resolve(value);
	}
}

/** Walk up from a resolved file to the nearest highlight.js package.json. */
function owningHighlightVersion(fileReal, stopAt) {
	let dir = dirname(fileReal);
	while (dir && dir !== dirname(dir)) {
		try {
			const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf-8"));
			if (pkg && pkg.name === "highlight.js") return pkg.version ?? null;
		} catch { /* keep walking */ }
		if (dir === stopAt) break;
		dir = dirname(dir);
	}
	return null;
}

/**
 * Resolve the specifiers from the importer's own directory in a child Node
 * process, then run the synthetic highlight. Returns the parsed child result.
 */
function resolveFromImporter(importer, specifiers, nodePath) {
	const child = `
import { fileURLToPath } from "node:url";
const specs = ${JSON.stringify(specifiers)};
const out = { cwd: process.cwd(), resolved: [], failed: [] };
for (const spec of specs) {
  try {
    out.resolved.push({ spec, file: fileURLToPath(import.meta.resolve(spec)) });
  } catch (error) {
    out.failed.push({ spec, error: error && error.code ? error.code : String(error && error.message) });
  }
}
try {
  const core = await import(import.meta.resolve("highlight.js/lib/core.js"));
  const hljs = core.default ?? core;
  const lang = await import(import.meta.resolve("highlight.js/lib/languages/python.js"));
  hljs.registerLanguage("python", lang.default ?? lang);
  const html = hljs.highlight("def add(a, b):\\n    return a + b", { language: "python" }).value;
  out.highlight = { ok: html.includes("hljs-") && html.includes("<span"), sample: html.length };
} catch (error) {
  out.highlight = { ok: false, error: error && error.code ? error.code : String(error && error.message) };
}
console.log(JSON.stringify(out));
`;
	return execFileSync(nodePath, ["--input-type=module", "-e", child], {
		cwd: dirname(importer),
		encoding: "utf-8",
		timeout: 120_000,
		stdio: ["ignore", "pipe", "pipe"],
	});
}

/**
 * Check the dependency closure of one packaged (or synthetic fixture) app dir.
 * Returns a structured result; never throws for a failed check.
 */
export function checkDependencyClosure({ appDir, nodePath = process.execPath }) {
	const appRoot = resolve(appDir);
	const importer = importerPathFor(appRoot);
	const result = {
		ok: false,
		problems: [],
		appDir: appRoot,
		importer,
		specifiers: 0,
		rootVersion: packageVersionAt(join(appRoot, "node_modules", "highlight.js")),
		nestedDir: join(appRoot, "node_modules", "@earendil-works", "pi-coding-agent", "node_modules", "highlight.js"),
		nestedVersion: null,
		resolvedVersions: {},
		resolvedTo: "unknown",
		highlight: null,
	};
	result.nestedVersion = packageVersionAt(result.nestedDir);

	if (!existsSync(importer)) {
		result.problems.push(`packaged importer missing: ${relative(appRoot, importer) || importer}`);
		return result;
	}
	const source = readFileSync(importer, "utf-8");
	const specifiers = findHighlightSpecifiers(source);
	result.specifiers = specifiers.length;
	if (specifiers.length === 0) {
		result.problems.push("the importer no longer imports highlight.js (check the pinned dependency)");
		return result;
	}

	let parsed;
	try {
		const raw = resolveFromImporter(importer, specifiers, nodePath);
		parsed = JSON.parse(raw.trim().split("\n").filter(Boolean).at(-1));
	} catch (error) {
		const detail = (error.stdout || error.stderr || error.message || "").toString().trim().split("\n").slice(-2).join(" ");
		result.problems.push(`resolution child failed${detail ? ` (${detail})` : ""}`);
		return result;
	}

	const appReal = realOrResolved(appRoot);
	const nestedReal = realOrResolved(result.nestedDir);
	const rootPkgReal = realOrResolved(join(appRoot, "node_modules", "highlight.js"));
	let insideNested = 0;
	let insideRoot = 0;
	for (const item of parsed.failed ?? []) {
		result.problems.push(`${item.spec} -> ${item.error}`);
	}
	for (const item of parsed.resolved ?? []) {
		const fileReal = realOrResolved(item.file);
		if (!existsSync(fileReal)) {
			result.problems.push(`${item.spec} -> missing file ${item.file}`);
			continue;
		}
		if (!isWithin(appReal, fileReal)) {
			result.problems.push(`${item.spec} escaped the package: ${item.file}`);
			continue;
		}
		if (isWithin(nestedReal, fileReal)) {
			insideNested += 1;
		} else if (isWithin(rootPkgReal, fileReal)) {
			insideRoot += 1;
			result.problems.push(`${item.spec} resolved to the root-level highlight.js instead of the nested copy: ${item.file}`);
		} else {
			result.problems.push(`${item.spec} resolved outside highlight.js: ${item.file}`);
		}
		// The version of the highlight.js package that owns the resolved file.
		const version = owningHighlightVersion(fileReal, appReal) ?? "unknown";
		result.resolvedVersions[version] = (result.resolvedVersions[version] ?? 0) + 1;
	}
	const total = (parsed.resolved ?? []).length;
	if (total > 0 && insideNested === total) result.resolvedTo = "nested";
	else if (insideRoot > 0 && insideRoot === total) result.resolvedTo = "root";
	else if (insideNested === 0 && insideRoot === 0) result.resolvedTo = "outside";
	else result.resolvedTo = "mixed";

	result.highlight = parsed.highlight ?? null;
	if (!parsed.highlight?.ok) {
		result.problems.push(`synthetic highlight failed: ${parsed.highlight?.error ?? "no markup produced"}`);
	}
	result.ok = result.problems.length === 0 && result.resolvedTo === "nested";
	if (result.resolvedTo !== "nested" && result.problems.length === 0) {
		result.problems.push(`specifiers did not resolve to the nested package (resolvedTo=${result.resolvedTo})`);
	}
	return result;
}

/** One human-readable summary line for the CLI / verification report. */
export function formatDependencySummary(result) {
	if (!result.ok) {
		const detail = result.problems.slice(0, 4).join(" | ");
		return `dependency closure: FAIL — ${detail}`;
	}
	return `dependency closure: OK — ${result.specifiers} highlight.js specifier(s) resolved from the packaged importer to nested highlight.js@${result.nestedVersion}`
		+ ` (root highlight.js@${result.rootVersion ?? "absent"} present, not used); synthetic highlight ${result.highlight?.sample ?? 0} bytes`;
}

/**
 * E5.3-A-R2.4 P5 — the packaged app is now an app.asar archive.
 *
 * Regular Node cannot resolve ESM specifiers from a path inside an asar, so
 * the dependency-closure check extracts only the files it needs (the importer,
 * the nested highlight.js package and the root highlight.js package.json) to a
 * temporary directory and runs the same real resolver there. The temporary
 * directory is removed afterwards; nothing in the package is modified.
 */
export function checkAsarDependencyClosure({ asarPath, nodePath = process.execPath }) {
	const archive = resolve(asarPath);
	let entries = [];
	try {
		const asar = require("@electron/asar");
		entries = asar.listPackage(archive)
			.map((entry) => entry.replace(/\\/g, "/").replace(/^\/+/, ""));
		const importer = IMPORTER_SEGMENTS.join("/");
		const nestedPrefix = "node_modules/@earendil-works/pi-coding-agent/node_modules/highlight.js/";
		const rootPrefix = "node_modules/highlight.js/";
		const isFileEntry = (entry) => {
			try {
				const stat = asar.statFile(archive, join(...entry.split("/")));
				return stat && typeof stat.size === "number";
			} catch {
				return false;
			}
		};
		const wanted = entries.filter((entry) =>
			entry === importer
			|| entry === "node_modules/@earendil-works/pi-coding-agent/package.json"
			|| entry.startsWith(nestedPrefix)
			|| entry === `${rootPrefix}package.json`).filter(isFileEntry);
		const temp = mkdtempSync(join(tmpdir(), "e53-asar-depcheck-"));
		try {
			for (const entry of wanted) {
				const segments = entry.split("/");
				const destination = join(temp, ...segments);
				mkdirSync(dirname(destination), { recursive: true });
				// @electron/asar expects native path separators on Windows.
				writeFileSync(destination, asar.extractFile(archive, join(...segments)));
			}
			const result = checkDependencyClosure({ appDir: temp, nodePath });
			return { ...result, asar: true, asarPath: archive, asarEntries: entries.length };
		} finally {
			rmSync(temp, { recursive: true, force: true });
		}
	} catch (error) {
		return {
			ok: false,
			problems: [`asar extraction failed: ${error instanceof Error ? error.message : String(error)}`],
			appDir: archive,
			asar: true,
			asarPath: archive,
			asarEntries: entries.length,
			specifiers: 0,
			rootVersion: null,
			nestedDir: "",
			nestedVersion: null,
			resolvedVersions: {},
			resolvedTo: "unknown",
			highlight: null,
		};
	}
}

function main() {
	const ROOT = resolve(process.argv[2] ?? ".");
	const RESOURCES = join(ROOT, "dist-electron", "win-unpacked", "resources");
	const APP = join(RESOURCES, "app");
	const ASAR = join(RESOURCES, "app.asar");
	const result = existsSync(APP)
		? checkDependencyClosure({ appDir: APP })
		: existsSync(ASAR)
			? checkAsarDependencyClosure({ asarPath: ASAR })
			: {
				ok: false,
				problems: ["packaged app not found (resources/app or resources/app.asar)"],
				specifiers: 0,
				rootVersion: null,
				nestedVersion: null,
				highlight: null,
			};
	process.stdout.write(`${formatDependencySummary(result)}${result.asar ? ` [asar: ${result.asarEntries} entries]` : ""}\n`);
	if (!result.ok) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main();
}

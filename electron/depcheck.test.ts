import { cp, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
// @ts-expect-error — plain ESM script without a declaration file.
import { createRequire } from "node:module";
import { checkAsarDependencyClosure, checkDependencyClosure, findHighlightSpecifiers, formatDependencySummary, importerPathFor } from "../scripts/desktop-depcheck.mjs";

const require = createRequire(import.meta.url);

/**
 * E5.3-A-R1 (P6) — negative fixtures for the dependency-closure check.
 *
 * The previous check used `import.meta.resolve(spec, parent)`, whose second
 * argument Node 24.14 ignores; it resolved from the package root and only
 * passed because the root copy happened to be the same 10.7.3 version. These
 * synthetic fixtures prove the corrected resolver (cwd = importer directory,
 * Node's real ESM resolution) fails in the ways the real crash failed.
 *
 * All fixtures are copies in a temp directory; the real node_modules is only
 * read, never modified.
 */

const REPO_ROOT = resolve(".");
const V10_SOURCE = join(REPO_ROOT, "node_modules", "@earendil-works", "pi-coding-agent", "node_modules", "highlight.js");
const V11_SOURCE = join(REPO_ROOT, "node_modules", "highlight.js");

const IMPORTER_SOURCE = [
	'import hljs from "highlight.js/lib/core.js";',
	'import python from "highlight.js/lib/languages/python.js";',
	"export { hljs, python };",
	"",
].join("\n");

let tempRoot: string;

beforeEach(async () => {
	tempRoot = await mkdtemp(join(tmpdir(), "e53-depcheck-"));
});

afterEach(async () => {
	await rm(tempRoot, { recursive: true, force: true });
});

async function writeImporter(appDir: string): Promise<string> {
	const importer = importerPathFor(appDir);
	await mkdir(dirname(importer), { recursive: true });
	await writeFile(importer, IMPORTER_SOURCE, "utf-8");
	return importer;
}

async function installV10(packageDir: string) {
	await mkdir(join(packageDir, "lib", "languages"), { recursive: true });
	await cp(join(V10_SOURCE, "package.json"), join(packageDir, "package.json"));
	await cp(join(V10_SOURCE, "lib", "core.js"), join(packageDir, "lib", "core.js"));
	await cp(join(V10_SOURCE, "lib", "languages", "python.js"), join(packageDir, "lib", "languages", "python.js"));
}

async function installV11Stub(packageDir: string) {
	// Resolution fails on the exports map before any file is imported, so the
	// real package.json is all the negative fixture needs.
	await mkdir(packageDir, { recursive: true });
	await cp(join(V11_SOURCE, "package.json"), join(packageDir, "package.json"));
}

function nestedDirOf(appDir: string) {
	return join(appDir, "node_modules", "@earendil-works", "pi-coding-agent", "node_modules", "highlight.js");
}

describe("dependency closure resolution", () => {
	it("extracts only highlight.js specifiers from the importer", () => {
		const specs = findHighlightSpecifiers(
			'import a from "highlight.js/lib/core.js";\nimport b from "other";\nconst c = import("highlight.js/lib/index.js");\n',
		);
		expect(specs.sort()).toEqual(["highlight.js/lib/core.js", "highlight.js/lib/index.js"]);
	});

	it("resolves from the importer to the nested copy when root and nested versions differ", async () => {
		const appDir = join(tempRoot, "app");
		await writeImporter(appDir);
		await installV11Stub(join(appDir, "node_modules", "highlight.js"));
		await installV10(nestedDirOf(appDir));

		const result = checkDependencyClosure({ appDir });
		expect(result.ok).toBe(true);
		expect(result.resolvedTo).toBe("nested");
		expect(result.rootVersion).toBe("11.12.0");
		expect(result.nestedVersion).toBe("10.7.3");
		expect(result.resolvedVersions).toEqual({ "10.7.3": 2 });
		expect(result.highlight.ok).toBe(true);
		expect(formatDependencySummary(result)).toMatch(/^dependency closure: OK .*nested highlight\.js@10\.7\.3/);
	});

	it("fails when the nested dependency is missing and only the v11 root copy exists", async () => {
		const appDir = join(tempRoot, "app");
		await writeImporter(appDir);
		await installV11Stub(join(appDir, "node_modules", "highlight.js"));

		const result = checkDependencyClosure({ appDir });
		expect(result.ok).toBe(false);
		expect(result.nestedVersion).toBeNull();
		expect(result.problems.join(" ")).toMatch(/ERR_PACKAGE_PATH_NOT_EXPORTED/);
		expect(formatDependencySummary(result)).toMatch(/^dependency closure: FAIL/);
	});

	it("fails when the nested package does not export the subpath (v11)", async () => {
		const appDir = join(tempRoot, "app");
		await writeImporter(appDir);
		await installV11Stub(nestedDirOf(appDir));

		const result = checkDependencyClosure({ appDir });
		expect(result.ok).toBe(false);
		expect(result.nestedVersion).toBe("11.12.0");
		expect(result.problems.join(" ")).toMatch(/ERR_PACKAGE_PATH_NOT_EXPORTED/);
	});

	it("fails when resolution escapes the packaged app to a parent node_modules", async () => {
		const appDir = join(tempRoot, "app");
		await writeImporter(appDir);
		await installV10(join(tempRoot, "node_modules", "highlight.js"));

		const result = checkDependencyClosure({ appDir });
		expect(result.ok).toBe(false);
		expect(result.resolvedTo).toBe("outside");
		expect(result.problems.join(" ")).toMatch(/escaped the package/);
	});

	it("fails when the importer is missing", () => {
		const result = checkDependencyClosure({ appDir: join(tempRoot, "empty") });
		expect(result.ok).toBe(false);
		expect(result.problems.join(" ")).toMatch(/importer missing/);
	});
	it("verifies the same closure inside an app.asar archive", async () => {
		const appDir = join(tempRoot, "asar-app");
		await writeImporter(appDir);
		await installV11Stub(join(appDir, "node_modules", "highlight.js"));
		await installV10(nestedDirOf(appDir));
		const asarPath = join(tempRoot, "app.asar");
		await require("@electron/asar").createPackage(appDir, asarPath);
		const result = checkAsarDependencyClosure({ asarPath });
		expect(result.ok).toBe(true);
		expect(result.asar).toBe(true);
		expect(result.resolvedTo).toBe("nested");
		expect(result.nestedVersion).toBe("10.7.3");
		expect(result.highlight?.ok).toBe(true);
		expect(formatDependencySummary(result)).toMatch(/^dependency closure: OK .*nested highlight\.js@10\.7\.3/);
	});

	it("fails asar closure when the nested dependency is missing from the archive", async () => {
		const appDir = join(tempRoot, "asar-bad");
		await writeImporter(appDir);
		await installV11Stub(join(appDir, "node_modules", "highlight.js"));
		const asarPath = join(tempRoot, "bad.asar");
		await require("@electron/asar").createPackage(appDir, asarPath);
		const result = checkAsarDependencyClosure({ asarPath });
		expect(result.ok).toBe(false);
		expect(result.problems.join(" ")).toMatch(/ERR_PACKAGE_PATH_NOT_EXPORTED|nested/);
	});
});

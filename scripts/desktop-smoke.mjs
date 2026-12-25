/**
 * E5.3-A-R1 (P1) — dry-run launcher for the packaged desktop app.
 *
 * It **never starts the app**. It answers exactly one question: given the
 * sandbox variables that would be passed, is a launch provably isolated?
 * Anything that cannot be proven is a refusal, because the previous harness
 * guessed and deleted a real profile directory (see
 * docs/e5/E5.3-A/test-isolation-incident.md).
 *
 * It calls the very same `resolveSandboxPaths` / `verifySandboxLayout` /
 * `buildSandboxEnvironment` functions `main.js` uses at launch, so a dry run
 * and a real launch cannot disagree about what counts as isolated.
 *
 * What "provable" means here:
 *   - the target executable exists, is outside the source checkout, and carries
 *     the packaged backend with the `/health` pid contract;
 *   - an approved root, an explicit userData and an explicit Documents directory
 *     all exist, are real directories (no junction/symlink/reparse), and do not
 *     overlap the real profile, the source checkout or the install directory;
 *   - every derived writable location (TEMP/TMP/HOME/USERPROFILE/APPDATA/
 *     LOCALAPPDATA/sessionData/config/data/logs/sessions/skills/workspace)
 *     resolves inside the root;
 *   - the child environment would be a whitelist pointing at those locations
 *     (no API keys or operator credentials inherited).
 *
 * On success it prints a plan and exits 0 without spawning anything. On any
 * missing fact it prints the reason and exits non-zero.
 *
 * Usage:
 *   node scripts/desktop-smoke.mjs --exe <exe> --sandbox-root <dir>
 *        --user-data <dir> --documents <dir> [--run-id <id>]
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	buildSandboxEnvironment,
	describeSandboxPlan,
	resolveSandboxPaths,
	verifySandboxLayout,
} from "../electron/sandbox.js";

const require = createRequire(import.meta.url);

function arg(name) {
	const index = process.argv.indexOf(name);
	return index >= 0 ? process.argv[index + 1] : undefined;
}

function die(message) {
	process.stdout.write(`desktop:smoke REFUSED — ${message}\n`);
	process.exit(1);
}

function normalize(value) {
	const resolved = resolve(String(value));
	return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isInside(child, parent) {
	const a = normalize(child);
	const b = normalize(parent);
	if (a === b) return true;
	const sep = process.platform === "win32" ? "\\" : "/";
	return a.startsWith(b.endsWith(sep) ? b : b + sep);
}

const exe = arg("--exe");
const rootArg = arg("--sandbox-root");
const userDataArg = arg("--user-data");
const documentsArg = arg("--documents");
const runId = arg("--run-id") ?? `run-${Date.now()}`;

if (!exe || !rootArg || !userDataArg || !documentsArg) {
	die("usage: --exe <exe> --sandbox-root <dir> --user-data <dir> --documents <dir> [--run-id <id>]");
}
if (!existsSync(exe)) die(`executable not found: ${exe}`);

const exePath = resolve(exe);
const appDir = dirname(exePath);
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// The executable must not be a dev build: a smoke run that points at the source
// checkout would test something other than the package.
if (isInside(exePath, repoRoot) && !isInside(exePath, join(repoRoot, "dist-electron"))) {
	die(`executable is inside the source tree but not dist-electron: ${exePath}`);
}

// The packaged backend must carry the /health pid contract this shell relies on.
const resourcesDir = join(appDir, "resources");
const asarPath = join(resourcesDir, "app.asar");
const packagedAppDir = join(resourcesDir, "app");
const serverEntry = "apps/learning-agent/dist/server.js";
let packagedServer;
let serverText;
if (existsSync(asarPath)) {
	const asar = require("@electron/asar");
	const entries = asar.listPackage(asarPath).map((entry) => entry.replace(/\\/g, "/").replace(/^\/+/, ""));
	if (!entries.includes(serverEntry)) die(`packaged backend missing from app.asar: ${serverEntry}`);
	packagedServer = `${asarPath}!${serverEntry}`;
	serverText = asar.extractFile(asarPath, join(...serverEntry.split("/"))).toString("utf-8");
} else {
	packagedServer = join(packagedAppDir, serverEntry);
	if (!existsSync(packagedServer)) die(`packaged backend missing: ${packagedServer}`);
	serverText = readFileSync(packagedServer, "utf-8");
}
if (!serverText.includes("pid: process.pid")) {
	die("packaged backend has no /health pid contract; rebuild the installer");
}

let plan;
try {
	plan = resolveSandboxPaths({
		env: {
			INNO_DESKTOP_SANDBOX_ROOT: rootArg,
			INNO_DESKTOP_SANDBOX_USERDATA: userDataArg,
			INNO_DESKTOP_SANDBOX_DOCUMENTS: documentsArg,
		},
		appPath: existsSync(asarPath) ? asarPath : packagedAppDir,
		resourcesPath: resourcesDir,
		// Same categories as the real launch: real profile, source checkout and
		// install directory (here: the directory holding the packaged exe).
		forbiddenRoots: [homedir(), repoRoot, dirname(exePath)],
	});
	if (!plan) throw new Error("sandbox was not applied although variables were passed");
	verifySandboxLayout(plan);
} catch (error) {
	die(error instanceof Error ? error.message : String(error));
}

const childEnv = buildSandboxEnvironment(plan, process.env);
for (const [name, value] of Object.entries({
	TEMP: plan.temp,
	TMP: plan.temp,
	HOME: plan.home,
	USERPROFILE: plan.home,
	APPDATA: plan.appData,
	LOCALAPPDATA: plan.localAppData,
	INIT_CWD: plan.home,
})) {
	if (childEnv[name] !== value) die(`child env ${name} is not pinned to the sandbox (${childEnv[name]})`);
}
if (Object.keys(childEnv).some((key) => /KEY|TOKEN|SECRET|PASSWORD/i.test(key))) {
	die("child env would inherit a credential-like variable");
}

const realExe = realpathSync(exePath);
if (normalize(realExe) !== normalize(exePath)) {
	die(`executable resolves elsewhere (link?): ${realExe}`);
}

const lines = [
	`desktop:smoke  run_id=${runId}`,
	`  executable       : ${exePath}`,
	`  app directory    : ${appDir}`,
	...describeSandboxPlan(plan).map((line) => `  ${line}`),
	`  packaged backend : ${packagedServer} (pid contract present)`,
	`  child env keys   : ${Object.keys(childEnv).sort().join(", ")}`,
	"",
	"DRY RUN — nothing was launched, no process was created, no user data was read.",
	"The real launch must additionally verify, in an isolated VM / test account:",
	"  - /health carries this launch's runtime_token and the spawned child pid",
	"  - /api/settings and /api/courses answer 200 with the documented shapes",
	"  - graceful shutdown exits 0, releases the port and leaves no backend process",
];
process.stdout.write(`${lines.join("\n")}\n`);

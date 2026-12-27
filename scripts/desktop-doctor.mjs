/**
 * E5.3-A — preflight for the Windows desktop build.
 *
 * `npm run desktop:doctor` answers one question before a long packaging run:
 * does this checkout have everything electron-builder needs, and are the
 * runtime files the packaged app will look for actually present?
 *
 * It is deliberately read-only. Every hard failure names the command that fixes
 * it, so a fresh clone does not end in an opaque electron-builder error.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(process.argv[2] ?? ".");
const problems = [];
const warnings = [];
const lines = [];

function ok(label, detail = "") {
	lines.push(`  OK    ${label}${detail ? ` — ${detail}` : ""}`);
}
function fail(label, fix) {
	problems.push({ label, fix });
	lines.push(`  FAIL  ${label}${fix ? `\n          → ${fix}` : ""}`);
}
function warn(label, detail) {
	warnings.push({ label, detail });
	lines.push(`  WARN  ${label}${detail ? ` — ${detail}` : ""}`);
}
function readJson(relative) {
	return JSON.parse(readFileSync(join(ROOT, relative), "utf-8"));
}
function sha256(file) {
	return createHash("sha256").update(readFileSync(file)).digest("hex");
}

const productName = (() => {
	try {
		const pkg = readJson("package.json");
		return pkg.build?.productName || pkg.productName || "LearnSpace";
	} catch {
		return "LearnSpace";
	}
})();
lines.push(`${productName} — desktop preflight`);
lines.push("");

// 1. Node -------------------------------------------------------------------
const nodeMajor = Number.parseInt(process.versions.node.split(".")[0], 10);
if (nodeMajor >= 20) ok("Node.js", `v${process.versions.node}`);
else fail("Node.js 版本过低", `需要 >= 20（当前 v${process.versions.node}）`);

// 2. Versions must agree ----------------------------------------------------
let version = "unknown";
try {
	const root = readJson("package.json");
	version = root.version;
	const backend = readJson("apps/learning-agent/package.json");
	const web = readJson("apps/learning-agent/web/package.json");
	const lock = readJson("package-lock.json");
	const mismatched = [
		["apps/learning-agent", backend.version],
		["apps/learning-agent/web", web.version],
		["package-lock.json", lock.version],
	].filter(([, value]) => value !== root.version);
	if (mismatched.length === 0) ok("版本一致", root.version);
	else fail(`版本不一致：${mismatched.map(([name, v]) => `${name}=${v}`).join(", ")}`, "统一三处 package.json 与 lockfile 的 version");
} catch (error) {
	fail("版本检查失败", String(error?.message ?? error));
}

// 3. Electron runtime -------------------------------------------------------
const electronPkgPath = join(ROOT, "node_modules", "electron", "package.json");
if (!existsSync(electronPkgPath)) {
	fail("electron 未安装", "运行 npm install");
} else {
	const electronVersion = JSON.parse(readFileSync(electronPkgPath, "utf-8")).version;
	const electronExe = join(ROOT, "node_modules", "electron", "dist", "electron.exe");
	if (existsSync(electronExe)) {
		const mb = Math.round(statSync(electronExe).size / 1048576);
		ok("Electron 运行文件", `v${electronVersion}，electron.exe ${mb} MB`);
	} else {
		fail(
			"Electron 运行文件缺失（node_modules/electron/dist/electron.exe）",
			"运行 node node_modules/electron/install.js；并确认 npm config get ignore-scripts 为 false",
		);
	}
}

// 4. electron-builder -------------------------------------------------------
try {
	const builderVersion = JSON.parse(readFileSync(join(ROOT, "node_modules", "electron-builder", "package.json"), "utf-8")).version;
	ok("electron-builder", `v${builderVersion}`);
} catch {
	fail("electron-builder 未安装", "运行 npm install");
}

// 5. Build outputs ----------------------------------------------------------
const serverJs = join(ROOT, "apps", "learning-agent", "dist", "server.js");
const webIndex = join(ROOT, "apps", "learning-agent", "web", "dist", "index.html");
if (existsSync(serverJs)) ok("后端构建产物", "apps/learning-agent/dist/server.js");
else fail("后端构建产物缺失", "运行 npm run build");
if (existsSync(webIndex)) ok("前端构建产物", "apps/learning-agent/web/dist/index.html");
else fail("前端构建产物缺失", "运行 npm run build");

// 6. Brand assets -----------------------------------------------------------
const iconIco = join(ROOT, "build", "icon.ico");
const iconPng = join(ROOT, "build", "icon.png");
if (existsSync(iconIco)) ok("Windows 图标", "build/icon.ico");
else fail("Windows 图标缺失（build/icon.ico）", "运行 npm run desktop:icon");
if (existsSync(iconPng)) ok("托盘图标源", "build/icon.png");
else fail("品牌 PNG 缺失（build/icon.png）", "恢复 build/icon.png 后再生成 ICO");

// 7. Electron entry files ---------------------------------------------------
for (const relative of ["electron/main.js", "electron/preload.cjs", "electron/loading.html"]) {
	if (existsSync(join(ROOT, relative))) ok("Electron 入口", relative);
	else fail(`Electron 入口缺失：${relative}`, "确认 electron/ 目录完整");
}

// 8. Vendored xlsx tarball (needed to install, not to package) --------------
const vendorTarball = join(ROOT, "vendor", "xlsx-0.20.3.tgz");
if (existsSync(vendorTarball)) {
	ok("vendor/xlsx-0.20.3.tgz", `sha256 ${sha256(vendorTarball).slice(0, 16)}…`);
} else {
	warn(
		"vendor/xlsx-0.20.3.tgz 不存在",
		"该文件被 .gitignore 忽略；新环境安装依赖前需先放到 vendor/ 下（见 README 的「依赖准备」）",
	);
}

process.stdout.write(`${lines.join("\n")}\n\n`);
if (problems.length > 0) {
	process.stdout.write(`desktop:doctor 失败：${problems.length} 项需要处理\n`);
	for (const problem of problems) {
		process.stdout.write(`  - ${problem.label}\n`);
		if (problem.fix) process.stdout.write(`    修复：${problem.fix}\n`);
	}
	process.exitCode = 1;
} else {
	process.stdout.write(
		`desktop:doctor 通过（版本 ${version}${warnings.length ? `，${warnings.length} 条提示` : ""}）\n`,
	);
}

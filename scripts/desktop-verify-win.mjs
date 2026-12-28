/**
 * E5.3-A — verify what the Windows build actually produced.
 *
 * `npm run desktop:verify:win` runs after `desktop:dist:win` and answers the
 * questions a "build succeeded" line does not: is the installer there, does it
 * carry the expected version, is anything inside it that must never ship (secrets,
 * user data, the developer's own config), and what is its hash?
 *
 * It writes `SHA256SUMS.txt` and `build-manifest.json` next to the installer and
 * exits non-zero when a check fails. Nothing here publishes anything.
 *
 * E5.3-A-R2.4 (P5): the packaged app is an `app.asar` archive. Checks read
 * archive entries through @electron/asar (listing + targeted extraction), so
 * the same rules apply without unpacking 18k files to disk. An unpacked directory alone cannot
 * satisfy the Windows license gate.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { basename, join, resolve } from "node:path";

const require = createRequire(import.meta.url);

const ROOT = resolve(process.argv[2] ?? ".");
const OUT = join(ROOT, "dist-electron");
const UNPACKED = join(OUT, "win-unpacked");
const RESOURCES = join(UNPACKED, "resources");
const APP_DIR = join(RESOURCES, "app");
const ASAR_PATH = join(RESOURCES, "app.asar");
const failures = [];
let installerNoticeHashes = null;
const lines = [];

const rootPkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf-8"));
const version = rootPkg.version;
const productName = rootPkg.build?.productName || rootPkg.productName || "知屿";
const artifactTemplate = rootPkg.build?.nsis?.artifactName || `${productName.replace(/\s+/g, "-")}-Setup-\${version}-x64.\${ext}`;
const expectedInstaller = artifactTemplate
	.replaceAll("${version}", version)
	.replaceAll("${ext}", "exe")
	.replaceAll("${arch}", "x64")
	.replaceAll("${productName}", productName)
	.replaceAll("${name}", rootPkg.name || "");

function ok(text) { lines.push(`  OK    ${text}`); }
function bad(text) { failures.push(text); lines.push(`  FAIL  ${text}`); }
function warn(text) { lines.push(`  WARN  ${text}`); }
function sha256(file) { return createHash("sha256").update(readFileSync(file)).digest("hex"); }

const asar = existsSync(ASAR_PATH) ? require("@electron/asar") : null;
const archiveEntries = asar
	? asar.listPackage(ASAR_PATH).map((entry) => entry.replace(/\\/g, "/").replace(/^\/+/, ""))
	: [];

function packagedHas(relative) {
	const normalized = relative.replace(/\\/g, "/");
	if (asar) return archiveEntries.some((entry) => entry === normalized || entry.startsWith(`${normalized}/`));
	return existsSync(join(APP_DIR, normalized));
}

function asarPathOf(normalized) {
	return join(...normalized.split("/"));
}

function readPackagedText(relative) {
	const normalized = relative.replace(/\\/g, "/");
	if (asar) return asar.extractFile(ASAR_PATH, asarPathOf(normalized)).toString("utf-8");
	return readFileSync(join(APP_DIR, normalized), "utf-8");
}

function countFiles(dir) {
	if (!existsSync(dir)) return 0;
	let total = 0;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) total += countFiles(full);
		else total += 1;
	}
	return total;
}

lines.push(`${productName} — Windows artifact verification`);
lines.push("");

// 1. Installer ---------------------------------------------------------------
const installer = join(OUT, expectedInstaller);
if (!existsSync(installer)) {
	bad(`安装包不存在：dist-electron/${expectedInstaller}`);
} else {
	const size = statSync(installer).size;
	const mb = (size / 1048576).toFixed(1);
	if (size < 40 * 1048576) bad(`安装包体积异常（${mb} MB），可能缺少运行依赖`);
	else ok(`安装包 dist-electron/${expectedInstaller}（${mb} MB）`);

	// PE header sanity: a truncated or text file must not pass as an installer.
	const head = readFileSync(installer, { encoding: null }).subarray(0, 2);
	if (head[0] !== 0x4d || head[1] !== 0x5a) bad("安装包不是有效的 Windows PE 文件（缺少 MZ 头）");
	else ok("安装包为有效 PE 文件");
}

// 2. Unpacked app ------------------------------------------------------------
if (existsSync(UNPACKED)) {
	ok("dist-electron/win-unpacked 存在");
	const exe = readdirSync(UNPACKED).find((name) => name.toLowerCase().endsWith(".exe"));
	if (!exe) bad("win-unpacked 中找不到可执行文件");
	else ok(`应用主程序 ${exe}`);

	if (asar) ok(`应用归档 resources/app.asar（${archiveEntries.length} 个条目）`);
	else if (existsSync(APP_DIR)) ok("应用目录 resources/app");
	else bad("缺少 resources/app.asar 或 resources/app");

	const runtimeFiles = [
		"electron/main.js",
		"electron/loading.html",
		"electron/loading.js",
		"electron/preload.cjs",
		"apps/learning-agent/dist/server.js",
		"apps/learning-agent/web/dist/index.html",
		"node_modules/@earendil-works/pi-coding-agent/node_modules/highlight.js/package.json",
	];
	for (const relative of runtimeFiles) {
		const label = asar ? `app.asar:${relative}` : `app/${relative}`;
		if (packagedHas(relative)) ok(`运行文件 resources/${label}`);
		else bad(`缺少运行文件 resources/${label}`);
	}
	try {
		require("./project-license.cjs")(ROOT, RESOURCES);
		ok("resources/LICENSE.txt 与项目 MIT 许可及原作者署名一致");
	} catch {
		bad("resources/LICENSE.txt 缺失、非普通文件或与项目 MIT 许可及署名不一致");
	}
	try {
		const external = require("./third-party-notices.cjs")(ROOT, RESOURCES);
		const sources = require("./windows-native/run.cjs")("verify", RESOURCES);
		// Verify the actual NSIS payload, including the renamed app and its icon license.
		const sailLicense = "resources/SAILBOAT-LICENSE.txt";
		if (!readFileSync(join(UNPACKED, sailLicense)).equals(readFileSync(join(ROOT, "build", "SAILBOAT-LICENSE.txt"))))
			throw new Error("Sailboat license mismatch");
		installerNoticeHashes = require("./installer-notices.cjs")(ROOT, installer, UNPACKED,
			[...external, ...sources, productName + ".exe", "resources/icon.png", sailLicense]);
		ok("第三方许可正文、索引和分发文件一致");
	} catch (error) {
		const detail = error instanceof Error && !/[A-Za-z]:[\\/]|\\\\/.test(error.message)
			? error.message : "无法读取授权文件或归档";
		bad("第三方许可校验失败 " + detail);
	}
	if (existsSync(join(RESOURCES, "icon.png"))) ok("托盘图标 resources/icon.png");
	else bad("缺少 resources/icon.png（托盘与窗口图标会回退）");
} else {
	bad("dist-electron/win-unpacked 不存在（未生成可运行目录）");
}

// 3. Forbidden content -------------------------------------------------------
const forbidden = [
	["app/.git", "Git 元数据"],
	["app/.tmp_repro", "临时验证目录"],
	["app/.tmp_maas", "临时验证目录"],
	["app/apps/learning-agent/docs", "内部文档"],
	["app/node_modules/electron/dist", "Electron 运行时（应由 electron-builder 另行放置）"],
];
const forbiddenAppPaths = [
	[".git", "Git 元数据"],
	[".tmp_repro", "临时验证目录"],
	[".tmp_maas", "临时验证目录"],
	["apps/learning-agent/docs", "内部文档"],
	["node_modules/electron/dist", "Electron 运行时（应由 electron-builder 另行放置）"],
	["config", "用户配置目录"],
	["data", "用户数据目录"],
	["runtime", "运行目录"],
];
if (existsSync(UNPACKED)) {
	if (asar) {
		for (const [prefix, label] of forbiddenAppPaths) {
			const hit = archiveEntries.find((entry) => entry === prefix || entry.startsWith(`${prefix}/`));
			if (hit) bad(`安装包包含不应分发的内容：${label}（app.asar:${hit}）`);
		}
		const oldInstaller = archiveEntries.find((entry) => /(^|\/)(My-Learning-Agent|LearnSpace|知屿)-Setup-.*\.exe$/i.test(entry));
		if (oldInstaller) bad(`安装包包含旧版安装程序：app.asar:${oldInstaller}`);
	} else {
		for (const [relative, label] of forbidden) {
			if (existsSync(join(UNPACKED, "resources", relative))) bad(`安装包包含不应分发的内容：${label}（resources/${relative}）`);
		}
		for (const relative of ["app/config", "app/data", "app/runtime"]) {
			if (existsSync(join(UNPACKED, "resources", relative))) bad(`安装包包含用户数据或运行目录：resources/${relative}`);
		}
	}
	if (!failures.some((item) => item.startsWith("安装包包含"))) ok("未发现密钥、用户数据或开发目录");
}

// 4. Secret scan -------------------------------------------------------------
// Only bundle-level files are scanned: a real key would have to sit in app code
// or the packaged config. Strings are matched loosely and reported, never printed.
const secretPatterns = [
	/sk-[A-Za-z0-9]{20,}/,
	/"apiKey"\s*:\s*"[A-Za-z0-9_\-]{20,}"/,
];
function scanText(relative, text) {
	if (secretPatterns.some((pattern) => pattern.test(text))) {
		bad(`疑似密钥出现在安装包文件：${asar ? `app.asar:${relative}` : `resources/app/${relative}`}`);
	}
}
if (existsSync(UNPACKED)) {
	if (asar) {
		for (const entry of archiveEntries) {
			if (!/\.(js|cjs|mjs|json)$/.test(entry)) continue;
			const segments = entry.split("/");
			if (segments.includes("node_modules") || segments.includes("web")) continue;
			if (!(entry.startsWith("electron/") || entry.startsWith("apps/"))) continue;
			let size = 0;
			try { size = asar.statFile(ASAR_PATH, asarPathOf(entry)).size ?? 0; } catch { size = 0; }
			if (size > 4 * 1048576) continue;
			let text = "";
			try { text = asar.extractFile(ASAR_PATH, asarPathOf(entry)).toString("utf-8"); } catch { continue; }
			scanText(entry, text);
		}
	} else {
		const scanTree = (dir, relativeBase, depth = 0) => {
			if (depth > 6 || !existsSync(dir)) return;
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				const full = join(dir, entry.name);
				const relative = relativeBase ? `${relativeBase}/${entry.name}` : entry.name;
				if (entry.isDirectory()) {
					if (entry.name === "node_modules" || entry.name === "web") continue;
					scanTree(full, relative, depth + 1);
					continue;
				}
				if (!/\.(js|cjs|mjs|json)$/.test(entry.name)) continue;
				if (statSync(full).size > 4 * 1048576) continue;
				let text = "";
				try { text = readFileSync(full, "utf-8"); } catch { continue; }
				scanText(relative, text);
			}
		};
		scanTree(join(APP_DIR, "electron"), "electron");
		scanTree(join(APP_DIR, "apps"), "apps");
	}
}

// 5. Signature status --------------------------------------------------------
let signature = "unsigned";
try {
	// Windows PowerShell cannot load its signature cmdlet from an inherited
	// PowerShell 7 module path. Scope the inbox module directory to this probe.
	const ps = join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0");
	const output = execFileSync(join(ps, "powershell.exe"), [
		"-NoProfile", "-NonInteractive", "-Command",
		"(Get-AuthenticodeSignature -LiteralPath $env:INSTALLER_TO_CHECK -ErrorAction Stop).Status",
	], {
		env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, PSModulePath: join(ps, "Modules"), INSTALLER_TO_CHECK: installer },
		windowsHide: true, encoding: "utf-8", timeout: 60_000,
	}).trim();
	if (output) signature = output;
} catch {
	signature = "unknown";
}
if (signature === "Valid") ok("数字签名：Valid");
else warn(`数字签名：${signature}（内部候选包，Windows 可能显示安全提示）`);

// 6. Manifests ---------------------------------------------------------------
// The Git state below is read at *verification* time and is named as such. It
// must never be presented as the state the installer was built from: a verifier
// that ran later cannot know that. The installer's own mtime is the only
// build-time fact this script observes, so it is labelled a proxy.
let gitCommitAtVerification = "unknown";
let workingTreeDirtyAtVerification = null;
try {
	gitCommitAtVerification = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf-8" }).trim();
	workingTreeDirtyAtVerification = execFileSync("git", ["status", "--porcelain"], { cwd: ROOT, encoding: "utf-8" }).trim() !== "";
} catch { /* a source archive has no git metadata */ }

const verifiedAt = new Date().toISOString();
const installerMtime = existsSync(installer) ? statSync(installer).mtime.toISOString() : null;

const installerHash = existsSync(installer) ? sha256(installer) : "";
const unpackedFileCount = existsSync(join(RESOURCES, "app.asar.unpacked"))
	? countFiles(join(RESOURCES, "app.asar.unpacked"))
	: existsSync(APP_DIR) ? countFiles(APP_DIR) : 0;
const manifest = {
	name: productName,
	version,
	// `installerMtime` is the only build-time fact this script can observe. The
	// two git fields describe the tree at *verification* time; neither may be
	// presented as "the commit this installer was built from".
	installerMtime,
	verifiedAt,
	gitCommitAtVerification,
	workingTreeDirtyAtVerification,
	node: process.versions.node,
	npm: process.env.npm_config_user_agent?.split(" ")[0]?.replace("npm/", "") ?? "unknown",
	electron: (() => {
		try { return JSON.parse(readFileSync(join(ROOT, "node_modules", "electron", "package.json"), "utf-8")).version; }
		catch { return "unknown"; }
	})(),
	electronBuilder: (() => {
		try { return JSON.parse(readFileSync(join(ROOT, "node_modules", "electron-builder", "package.json"), "utf-8")).version; }
		catch { return "unknown"; }
	})(),
	target: { os: "win32", arch: "x64" },
	packaging: {
		asar: Boolean(asar),
		asarEntries: asar ? archiveEntries.length : 0,
		unpackedFiles: unpackedFileCount,
	},
	installer: existsSync(installer) ? expectedInstaller : null,
	installerBytes: existsSync(installer) ? statSync(installer).size : 0,
	installerSha256: installerHash || null,
	installerNoticeHashes,
	signature,
	lockfileSha256: (() => {
		const lock = join(ROOT, "package-lock.json");
		return existsSync(lock) ? sha256(lock) : null;
	})(),
};

writeFileSync(join(OUT, "build-manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf-8");
if (installerHash) {
	writeFileSync(join(OUT, "SHA256SUMS.txt"), `${installerHash}  ${basename(installer)}\n`, "utf-8");
	ok("已生成 build-manifest.json 与 SHA256SUMS.txt");
}

// 6b. Dependency closure (E5.3-A-R1 / P6) -------------------------------------
// A version comparison cannot catch how a bare specifier resolves from the
// packaged importer. This runs the real resolution plus a synthetic highlight.
if (existsSync(UNPACKED)) {
	try {
		const depOut = execFileSync(process.execPath, [join(ROOT, "scripts", "desktop-depcheck.mjs"), ROOT], {
			encoding: "utf-8",
			timeout: 180_000,
			stdio: ["ignore", "pipe", "pipe"],
		}).trim().split("\n").filter(Boolean).at(-1) ?? "";
		if (depOut.startsWith("dependency closure: OK")) ok(depOut);
		else bad(depOut || "依赖闭包校验没有输出结论");
	} catch (error) {
		const tail = (error?.stdout || error?.stderr || "").toString().trim().split("\n").filter(Boolean).at(-1) ?? "";
		bad("依赖闭包校验失败" + (tail ? "：" + tail : ""));
	}
}

process.stdout.write(`${lines.join("\n")}\n\n`);
if (installerHash) process.stdout.write(`SHA256  ${installerHash}\n`);
if (failures.length > 0) {
	process.stdout.write(`\ndesktop:verify:win 失败：${failures.length} 项\n`);
	for (const item of failures) process.stdout.write(`  - ${item}\n`);
	process.exitCode = 1;
} else {
	process.stdout.write("\ndesktop:verify:win 通过\n");
}

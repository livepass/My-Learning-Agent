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
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { basename, join, resolve } from "node:path";

const ROOT = resolve(process.argv[2] ?? ".");
const OUT = join(ROOT, "dist-electron");
const UNPACKED = join(OUT, "win-unpacked");
const failures = [];
const lines = [];

const rootPkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf-8"));
const version = rootPkg.version;
const expectedInstaller = `My-Learning-Agent-Setup-${version}-x64.exe`;

function ok(text) { lines.push(`  OK    ${text}`); }
function bad(text) { failures.push(text); lines.push(`  FAIL  ${text}`); }
function warn(text) { lines.push(`  WARN  ${text}`); }
function sha256(file) { return createHash("sha256").update(readFileSync(file)).digest("hex"); }

lines.push("My Learning Agent — Windows artifact verification");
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

	const resources = join(UNPACKED, "resources");
	for (const relative of ["app/electron/main.js", "app/electron/preload.cjs", "app/apps/learning-agent/dist/server.js", "app/apps/learning-agent/web/dist/index.html"]) {
		if (existsSync(join(resources, relative))) ok(`运行文件 resources/${relative}`);
		else bad(`缺少运行文件 resources/${relative}`);
	}
	if (existsSync(join(resources, "icon.png"))) ok("托盘图标 resources/icon.png");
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
if (existsSync(UNPACKED)) {
	for (const [relative, label] of forbidden) {
		if (existsSync(join(UNPACKED, "resources", relative))) bad(`安装包包含不应分发的内容：${label}（resources/${relative}）`);
	}
	// A packaged app must never carry a user's own config or learning data.
	for (const relative of ["app/config", "app/data", "app/runtime"]) {
		if (existsSync(join(UNPACKED, "resources", relative))) bad(`安装包包含用户数据或运行目录：resources/${relative}`);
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
function scanTree(dir, depth = 0) {
	if (depth > 6 || !existsSync(dir)) return;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name === "node_modules" || entry.name === "web") continue;
			scanTree(full, depth + 1);
			continue;
		}
		if (!/\.(js|cjs|mjs|json)$/.test(entry.name)) continue;
		if (statSync(full).size > 4 * 1048576) continue;
		let text = "";
		try { text = readFileSync(full, "utf-8"); } catch { continue; }
		if (secretPatterns.some((pattern) => pattern.test(text))) {
			bad(`疑似密钥出现在安装包文件：${full.slice(UNPACKED.length + 1)}`);
		}
	}
}
if (existsSync(UNPACKED)) {
	scanTree(join(UNPACKED, "resources", "app", "electron"));
	scanTree(join(UNPACKED, "resources", "app", "apps"));
}

// 5. Signature status --------------------------------------------------------
let signature = "unsigned";
try {
	const output = execFileSync("powershell", [
		"-NoProfile", "-NonInteractive", "-Command",
		`(Get-AuthenticodeSignature -LiteralPath '${installer.replace(/'/g, "''")}').Status`,
	], { encoding: "utf-8", timeout: 60_000 }).trim();
	if (output) signature = output;
} catch {
	signature = "unknown";
}
if (signature === "Valid") ok("数字签名：Valid");
else warn(`数字签名：${signature}（内部 Alpha 包，Windows 可能显示安全提示）`);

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
const manifest = {
	name: "My Learning Agent",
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
	installer: existsSync(installer) ? expectedInstaller : null,
	installerBytes: existsSync(installer) ? statSync(installer).size : 0,
	installerSha256: installerHash || null,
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

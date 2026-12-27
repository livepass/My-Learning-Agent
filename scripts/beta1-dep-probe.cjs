"use strict";

const { createRequire } = require("node:module");
const { join, resolve } = require("node:path");
const { pathToFileURL } = require("node:url");

async function main() {
	const root = resolve(process.argv[2] || ".");
	const rootReq = createRequire(join(root, "package.json"));
	const report = {
		runtime: process.versions.electron ? `electron-${process.versions.electron}` : `node-${process.versions.node}`,
		node: process.versions.node,
		checks: {},
	};

	const run = async (name, fn) => {
		try {
			report.checks[name] = { ok: true, detail: await fn() };
		} catch (err) {
			report.checks[name] = { ok: false, error: String(err && err.message ? err.message : err) };
		}
	};

	await run("tesseract_nested_node_fetch_whatwg_url", async () => {
		const tessPkg = rootReq.resolve("tesseract.js/package.json");
		const tessReq = createRequire(tessPkg);
		const nfPkg = tessReq.resolve("node-fetch/package.json");
		const nf = JSON.parse(require("node:fs").readFileSync(nfPkg, "utf-8"));
		const nfReq = createRequire(nfPkg);
		const wuPkgPath = nfReq.resolve("whatwg-url/package.json");
		const wuPkg = JSON.parse(require("node:fs").readFileSync(wuPkgPath, "utf-8"));
		const wu = nfReq("whatwg-url");
		if (wuPkg.version !== "16.0.1") throw new Error(`expected whatwg-url 16.0.1, got ${wuPkg.version}`);
		if (typeof wu.URL !== "function") throw new Error("whatwg-url URL export missing");
		const tr46PkgPath = nfReq.resolve("tr46/package.json");
		const tr46Pkg = JSON.parse(require("node:fs").readFileSync(tr46PkgPath, "utf-8"));
		const parsed = new wu.URL("http://例子.测试/path");
		if (parsed.hostname !== "xn--fsqu00a.xn--0zwm56d") throw new Error(`unexpected punycode hostname: ${parsed.hostname}`);
		return {
			nodeFetchVersion: nf.version,
			whatwgUrlVersion: wuPkg.version,
			tr46Version: tr46Pkg.version,
			punycodeHost: parsed.hostname,
		};
	});

	await run("root_node_fetch_unaffected", async () => {
		let nfPkg;
		try {
			nfPkg = rootReq.resolve("node-fetch/package.json");
		} catch {
			return { present: false };
		}
		const nf = JSON.parse(require("node:fs").readFileSync(nfPkg, "utf-8"));
		return { present: true, version: nf.version };
	});

	await run("proxy_agent_negotiate", async () => {
		const pkgPath = join(root, "node_modules", "proxy-agent-negotiate", "package.json");
		const pkg = JSON.parse(require("node:fs").readFileSync(pkgPath, "utf-8"));
		const mod = rootReq("proxy-agent-negotiate");
		if (pkg.version !== "1.1.1") throw new Error(`expected proxy-agent-negotiate 1.1.1, got ${pkg.version}`);
		return { version: pkg.version, exports: Object.keys(mod || {}) };
	});

	await run("node_sqlite", async () => {
		const sqlite = rootReq("node:sqlite");
		const db = new sqlite.DatabaseSync(":memory:");
		db.exec("CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT)");
		db.prepare("INSERT INTO t (name) VALUES (?)").run("learnspace");
		const row = db.prepare("SELECT name FROM t WHERE id = 1").get();
		db.close();
		if (!row || row.name !== "learnspace") throw new Error("sqlite roundtrip failed");
		return { ok: true, row };
	});

	await run("liteparse_load", async () => {
		const agentReq = createRequire(join(root, "apps", "learning-agent", "package.json"));
		const lpPkgPath = agentReq.resolve("@llamaindex/liteparse/package.json");
		const lpPkg = JSON.parse(require("node:fs").readFileSync(lpPkgPath, "utf-8"));
		const entry = lpPkg.exports?.["."]?.import || lpPkg.module || lpPkg.main;
		const mod = await import(pathToFileURL(join(require("node:path").dirname(lpPkgPath), typeof entry === "string" ? entry : "dist/index.js")).href);
		return { version: lpPkg.version, exportKeys: Object.keys(mod || {}).slice(0, 10) };
	});

	await run("tesseract_js_load", async () => {
		const mod = rootReq("tesseract.js");
		if (typeof mod.createWorker !== "function") throw new Error("tesseract.js createWorker missing");
		return { exportKeys: Object.keys(mod).slice(0, 10) };
	});

	await run("sharp_load", async () => {
		let sharp;
		try {
			sharp = rootReq("sharp");
		} catch (e) {
			return { present: false, reason: String(e && e.message ? e.message : e) };
		}
		return { present: true, versions: sharp.versions };
	});

	const failed = Object.entries(report.checks).filter(([, v]) => !v.ok);
	console.log(JSON.stringify(report, null, 2));
	if (failed.length) process.exit(1);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});

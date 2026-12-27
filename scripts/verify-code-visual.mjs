/**
 * E5.3-A-R2.4 P1 — real Chromium visual verification for code readability.
 *
 * Starts the built backend against an isolated temp home with a synthetic
 * session containing the two acceptance Python snippets, loads the real built
 * web app in an Electron BrowserWindow, switches light -> dark -> light through
 * the app's storage-sync theme path (no page reload), measures computed token
 * colors/contrast and writes PNG screenshots + metrics under
 * docs/e5/E5.3-A/R2.4/assets/. Never touches real user data or a provider.
 */
import { spawn, execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = resolve(process.argv[2] ?? join(ROOT, "docs", "e5", "E5.3-A", "R2.4", "assets"));
const tempRoot = mkdtempSync(join(tmpdir(), "mla-code-visual-"));
const home = join(tempRoot, "home");
const port = await new Promise((resolvePort, reject) => {
	const srv = createServer();
	srv.once("error", reject);
	srv.listen(0, "127.0.0.1", () => {
		const p = srv.address().port;
		srv.close(() => resolvePort(p));
	});
});

async function waitFor(check, timeoutMs, label) {
	const deadline = Date.now() + timeoutMs;
	let last;
	while (Date.now() < deadline) {
		try {
			const value = await check();
			if (value) return value;
		} catch (error) {
			last = error;
		}
		await new Promise((r) => setTimeout(r, 200));
	}
	throw new Error(`timeout waiting for ${label}${last ? `: ${last.message}` : ""}`);
}

const pythonReply = [
	"下面演示 Python 变量与函数：",
	"",
	"```python",
	"x = 10",
	"y = x",
	"x = 20",
	"print(y)",
	"```",
	"",
	"```python",
	"def calculate_sum(numbers):",
	"    total = 0",
	"    for number in numbers:",
	"        total += number",
	"    return total",
	"```",
	"",
	"行内代码 `x = 10` 也应清晰可读。",
].join("\n");

const collectSource = String.raw`
(() => {
  const parse = (value) => {
    const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?/i.exec(value || "");
    if (!m) return null;
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
  };
  const lum = (c) => {
    const ch = [c.r, c.g, c.b].map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  };
  const contrast = (fg, bg) => {
    const a = parse(fg);
    const b = parse(bg);
    if (!a || !b) return 0;
    const l1 = lum(a);
    const l2 = lum(b);
    return Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
  };
  const bodies = Array.from(document.querySelectorAll('[data-streamdown="code-block-body"]'));
  const blocks = bodies.map((body) => {
    const bg = getComputedStyle(body).backgroundColor;
    const spans = Array.from(body.querySelectorAll('span[style*="--sdm-c"]')).map((span) => {
      const cs = getComputedStyle(span);
      return {
        text: span.textContent,
        color: cs.color,
        raw: span.style.getPropertyValue("--sdm-c") === "inherit",
        contrast: contrast(cs.color, bg),
      };
    }).filter((t) => t.text && t.text.trim());
    return {
      background: bg,
      tokenCount: spans.length,
      minContrast: spans.length ? Math.min(...spans.map((s) => s.contrast)) : 0,
      tokens: spans.slice(0, 60),
    };
  });
  const inline = Array.from(document.querySelectorAll('[data-streamdown="inline-code"], .inno-markdown :not(pre) > code')).map((el) => {
    const cs = getComputedStyle(el);
    return { text: el.textContent, color: cs.color, background: cs.backgroundColor, contrast: contrast(cs.color, cs.backgroundColor) };
  });
  return {
    theme: document.documentElement.getAttribute("data-theme"),
    htmlClassDark: document.documentElement.classList.contains("dark"),
    loading: document.body.textContent.includes("正在加载会话"),
    blocks,
    inline,
  };
})()
`;

const harnessMain = String.raw`
const { app, BrowserWindow } = require("electron");
const { readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const url = process.env.VISUAL_URL;
const outDir = process.env.VISUAL_OUT;
const metricsFile = process.env.VISUAL_METRICS;
const collectSource = readFileSync(join(__dirname, "collect.js"), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 1080, height: 900, show: true, webPreferences: { contextIsolation: true, nodeIntegration: false } });
  await win.loadURL(url);
  const waitForCode = async (theme) => {
    const deadline = Date.now() + 30000;
    let lastError = "";
    while (Date.now() < deadline) {
      try {
        const state = await win.webContents.executeJavaScript(collectSource);
        const highlighted = state && state.blocks.length >= 2
          && state.blocks.every((b) => b.tokenCount > 0 && b.tokens.every((t) => !t.raw));
        if (highlighted && !state.loading && state.theme === theme) return state;
        lastError = JSON.stringify({
          theme: state && state.theme,
          loading: state && state.loading,
          blocks: state && state.blocks.length,
          tokens: state && state.blocks.map((b) => b.tokenCount),
          raw: state && state.blocks.map((b) => b.tokens.filter((t) => t.raw).length),
        });
      } catch (error) {
        lastError = error && error.message ? error.message : String(error);
      }
      await sleep(200);
    }
    throw new Error("code blocks did not render for " + theme + ": " + lastError);
  };
  const light = await waitForCode("light");
  await sleep(600);
  writeFileSync(join(outDir, "code-light.png"), (await win.webContents.capturePage()).toPNG());
  await win.webContents.executeJavaScript('window.dispatchEvent(new StorageEvent("storage", { key: "inno.theme", newValue: "dark" }))');
  const dark = await waitForCode("dark");
  await sleep(600);
  writeFileSync(join(outDir, "code-dark.png"), (await win.webContents.capturePage()).toPNG());
  await win.webContents.executeJavaScript('window.dispatchEvent(new StorageEvent("storage", { key: "inno.theme", newValue: "light" }))');
  const lightAfter = await waitForCode("light");
  await sleep(600);
  writeFileSync(join(outDir, "code-light-after-switch.png"), (await win.webContents.capturePage()).toPNG());
  writeFileSync(metricsFile, JSON.stringify({ url, light, dark, lightAfter }, null, 2));
  app.quit();
}).catch((error) => {
  console.error("visual harness failed:", error && error.stack ? error.stack : error);
  app.exit(1);
});
`;

let backend = null;
let electronChild = null;
try {
	mkdirSync(join(home, "config"), { recursive: true });
	mkdirSync(join(home, "data", "sessions"), { recursive: true });
	mkdirSync(join(home, "skills"), { recursive: true });
	mkdirSync(join(home, "workspace"), { recursive: true });
	mkdirSync(OUT_DIR, { recursive: true });
	writeFileSync(join(home, "config", "config.json"), JSON.stringify({
		defaultProvider: "local",
		defaultModel: "not-configured",
		providers: {
			local: {
				baseUrl: "http://127.0.0.1:9/v1",
				api: "openai-completions",
				apiKey: "",
				models: [{ id: "not-configured", name: "未配置模型", reasoning: false, input: ["text"], contextWindow: 32768, maxTokens: 4096 }],
			},
		},
		memory: { l1Enabled: true, l2Enabled: false, l3Enabled: false },
		ui: { theme: "light", closeBehavior: "ask" },
	}, null, 2));
	const now = "2026-12-25T10:00:00.000Z";
	const sessionLines = [
		{ type: "session", version: 3, id: "visual-session.jsonl", timestamp: now, cwd: join(home, "workspace") },
		{ type: "message", id: "u1", parentId: null, timestamp: now, message: { role: "user", content: [{ type: "text", text: "请解释这段 Python 代码。" }], timestamp: Date.parse(now) } },
		{ type: "message", id: "a1", parentId: "u1", timestamp: "2026-12-25T10:00:01.000Z", message: { role: "assistant", content: [{ type: "text", text: pythonReply }], stopReason: "stop", timestamp: Date.parse(now) + 1000 } },
	];
	writeFileSync(join(home, "data", "sessions", "visual-session.jsonl"), `${sessionLines.map((line) => JSON.stringify(line)).join("\n")}\n`);

	const env = { ...process.env };
	delete env.NODE_OPTIONS;
	backend = spawn(process.execPath, [join(ROOT, "apps", "learning-agent", "dist", "server.js"), "--server", "--port", String(port)], {
		cwd: ROOT,
		env: {
			...env,
			INNO_HOME: home,
			INNO_CONFIG_DIR: join(home, "config"),
			INNO_CONFIG_FILE: join(home, "config", "config.json"),
			INNO_DATA_DIR: join(home, "data"),
			INNO_SKILLS_DIR: join(home, "skills"),
			INNO_WORKSPACE_DIR: join(home, "workspace"),
			INNO_PORT: String(port),
		},
		stdio: ["ignore", "pipe", "pipe"],
	});
	backend.stdout.on("data", () => {});
	backend.stderr.on("data", () => {});
	const base = `http://127.0.0.1:${port}`;
	await waitFor(async () => (await fetch(`${base}/health`)).ok, 30_000, "backend health");
	const courseRes = await fetch(`${base}/api/courses`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ title: "Python 验收测试", description: "暗色代码可读性视觉验证" }),
	});
	if (!courseRes.ok) throw new Error(`create course failed: ${courseRes.status} ${await courseRes.text()}`);
	const courseId = (await courseRes.json()).course_id;
	const bindRes = await fetch(`${base}/api/courses/${courseId}/sessions`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ session_id: "visual-session.jsonl", origin: "free_question" }),
	});
	if (!bindRes.ok) throw new Error(`bind session failed: ${bindRes.status} ${await bindRes.text()}`);

	const harnessDir = join(tempRoot, "harness");
	const userData = join(tempRoot, "userData");
	mkdirSync(harnessDir, { recursive: true });
	mkdirSync(userData, { recursive: true });
	writeFileSync(join(harnessDir, "package.json"), JSON.stringify({ name: "mla-visual-harness", version: "1.0.0", main: "main.cjs" }));
	writeFileSync(join(harnessDir, "collect.js"), collectSource);
	writeFileSync(join(harnessDir, "main.cjs"), harnessMain);
	const pageUrl = `${base}/?page=learn&course=${encodeURIComponent(courseId)}&session=visual-session.jsonl`;
	const metricsPath = join(tempRoot, "metrics.json");
	const electron = join(ROOT, "node_modules", "electron", "dist", "electron.exe");
	const childEnv = { ...process.env };
	delete childEnv.ELECTRON_RUN_AS_NODE;
	delete childEnv.NODE_OPTIONS;
	electronChild = spawn(electron, [
		"--disable-gpu", "--disable-gpu-sandbox", "--no-sandbox", "--in-process-gpu",
		"--disable-features=NetworkService", `--user-data-dir=${userData}`,
		harnessDir,
	], {
		cwd: tempRoot,
		env: {
			...childEnv,
			VISUAL_URL: pageUrl,
			VISUAL_OUT: OUT_DIR,
			VISUAL_METRICS: metricsPath,
			USERPROFILE: join(tempRoot, "home"), HOME: join(tempRoot, "home"),
			APPDATA: join(tempRoot, "appdata"), LOCALAPPDATA: join(tempRoot, "localappdata"),
			TEMP: join(tempRoot, "temp"), TMP: join(tempRoot, "temp"),
		},
		stdio: ["ignore", "pipe", "pipe"],
	});
	let harnessOutput = "";
	electronChild.stdout.on("data", (d) => { harnessOutput += d; });
	electronChild.stderr.on("data", (d) => { harnessOutput += d; });
	const exitCode = await new Promise((resolveExit) => {
		const timer = setTimeout(() => {
			try { execFileSync("taskkill", ["/PID", String(electronChild.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
			resolveExit("timeout");
		}, 60_000);
		electronChild.on("exit", (code) => { clearTimeout(timer); resolveExit(code); });
	});
	if (exitCode !== 0) throw new Error(`visual harness exited ${exitCode}\n${harnessOutput.slice(-3000)}`);
	const metrics = JSON.parse(readFileSync(metricsPath, "utf-8"));
	const failures = [];
	for (const [name, state, expectedTheme] of [["light", metrics.light, "light"], ["dark", metrics.dark, "dark"], ["lightAfter", metrics.lightAfter, "light"]]) {
		if (state.theme !== expectedTheme) failures.push(`${name}: theme=${state.theme}`);
		for (const block of state.blocks) {
			if (block.tokenCount === 0) failures.push(`${name}: empty code block`);
			if (block.minContrast < 4.5) failures.push(`${name}: min token contrast ${block.minContrast}`);
		}
		for (const inline of state.inline) {
			if (inline.contrast < 4.5) failures.push(`${name}: inline contrast ${inline.contrast}`);
		}
	}
	const lightColors = metrics.light.blocks.flatMap((b) => b.tokens.map((t) => t.color));
	const darkColors = metrics.dark.blocks.flatMap((b) => b.tokens.map((t) => t.color));
	if (lightColors.join("|") === darkColors.join("|")) failures.push("dark palette did not change token colors");
	writeFileSync(join(OUT_DIR, "code-visual-metrics.json"), JSON.stringify(metrics, null, 2));
	writeFileSync(join(OUT_DIR, "code-visual-harness.log"), harnessOutput);
	console.log("light:", metrics.light.blocks.map((b) => `bg=${b.background} minContrast=${b.minContrast} tokens=${b.tokenCount}`).join(" | "));
	console.log("dark:", metrics.dark.blocks.map((b) => `bg=${b.background} minContrast=${b.minContrast} tokens=${b.tokenCount}`).join(" | "));
	console.log("lightAfter:", metrics.lightAfter.blocks.map((b) => `bg=${b.background} minContrast=${b.minContrast} tokens=${b.tokenCount}`).join(" | "));
	console.log("inline:", JSON.stringify(metrics.light.inline), JSON.stringify(metrics.dark.inline));
	if (failures.length > 0) {
		console.error("visual verification failed:", failures);
		process.exitCode = 1;
	} else {
		console.log("visual verification OK; screenshots written to", OUT_DIR);
	}
} finally {
	if (electronChild && electronChild.exitCode === null) { try { electronChild.kill(); } catch {} }
	if (backend && backend.exitCode === null) {
		const exited = new Promise((r) => backend.once("exit", r));
		backend.kill();
		await Promise.race([exited, new Promise((r) => setTimeout(r, 3000))]);
	}
	try { rmSync(tempRoot, { recursive: true, force: true }); } catch {}
}

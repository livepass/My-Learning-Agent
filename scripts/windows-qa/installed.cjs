// Destructive lifecycle testing is restricted to a fresh GitHub-hosted VM.
const { spawn, execFileSync } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");
const env = process.env;
assert.equal(env.RUNNER_ENVIRONMENT, "github-hosted");
assert.equal(env.GITHUB_ACTIONS, "true");
assert.equal(env.GITHUB_REPOSITORY, "livepass/My-Learning-Agent");
assert.equal(env.GITHUB_REF, "refs/heads/verify/zhiyu-windows");
const mode = process.argv[2];
assert(["seed", "upgrade", "restart"].includes(mode));
const root = join(env.APPDATA, "LearnSpace");
const fixture = join(env.RUNNER_TEMP, "courses-test.json");
const app = join(env.LOCALAPPDATA, "Programs", "LearnSpace");
const seed = mode === "seed";
const markers = ["MATHONLY7531", "CODEONLY9824"];
const local = {};
for (const key of ["SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC", "PATH", "PATHEXT",
  "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "USERNAME"]) local[key] = env[key];
let requests = 0;
const trap = http.createServer((_req, res) => { requests++; res.writeHead(503); res.end(); });
async function main() {
  const state = seed ? { courses: [], port: 0 } : JSON.parse(fs.readFileSync(fixture, "utf8"));
  await new Promise((ok, fail) => trap.once("error", fail).listen(state.port, "127.0.0.1", ok));
  if (seed) {
    state.port = trap.address().port;
    fs.mkdirSync(join(root,"config"), { recursive: true });
    const config = {
      defaultProvider: "local", defaultModel: "not-configured",
      providers: { local: { api: "openai-completions", apiKey: "", baseUrl: "http://127.0.0.1:" + state.port + "/v1",
        models: [{ id: "not-configured", name: "offline-test", reasoning: false, input: ["text"], contextWindow: 32768, maxTokens: 4096 }] } },
      memory: { l1Enabled: true, l2Enabled: true, l3Enabled: false },
      ui: { theme: "light", closeBehavior: "quit" }
    };
    fs.writeFileSync(join(root, "config", "config.json"), JSON.stringify(config), { flag: "wx" });
  }
  const child = spawn(join(app, seed ? "LearnSpace.exe" : "知屿.exe"), [], {
    cwd: app, env: local, windowsHide: true, stdio: ["ignore","pipe","pipe"]
  });
  let log = "";
  for (const pipe of [child.stdout, child.stderr]) pipe.on("data", chunk => { log += chunk; });
  let pid, base;
  try {
    for (let i = 0; i < 360; i++) {
      assert.equal(child.exitCode, null);
      const ready = log.match(/\[server\] ready pid=(\d+) port=(\d+)/);
      if (ready) {
        pid = Number(ready[1]);
        base = "http://127.0.0.1:" + ready[2];
        break;
      }
      await delay(250);
    }
    assert(base, "no ready signal");
    async function call(route, body) {
      const r = await fetch(base + route, { signal: AbortSignal.timeout(20000),
        ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}) });
      assert(r.ok, route + " status " + r.status);
      return r.json();
    }
    assert.equal((await call("/health")).pid, pid);
    if (seed) {
      for (const [i,marker] of markers.entries()) {
        const id = (await call("/api/courses", { title: ["数学概念","程序设计"][i] })).course_id;
        const lesson = "# 课程变量\n\n课程变量" + ["表示变化数值。","用于保存对象。"][i] + marker;
        const source = await call("/api/courses/" + id + "/sources/upload", {
          fileName: "同名变量.md", title: "同名变量", mimeType: "text/markdown",
          dataBase64: Buffer.from(lesson).toString("base64")
        });
        assert(id && source.source_id);
        state.courses.push({id, source:source.source_id});
      }
      fs.writeFileSync(fixture, JSON.stringify(state), {flag:"wx"});
    }
    async function verify() {
      assert.equal((await call("/api/courses")).courses.length,2);
      for (const [i,c] of state.courses.entries()) {
        const url = "/api/courses/" + c.id + "/";
        const hits = await call(url + "search?q=" + encodeURIComponent("课程变量"));
        const strict = await call(url + "material-answer", { mode:"lookup", query:"课程变量" });
        assert.equal(strict.status, "ok");
        for (const result of [hits.results,strict]) {
          const text = JSON.stringify(result);
          assert(text.includes(c.source) && text.includes(markers[i]));
          assert(!text.includes(state.courses[1-i].source) && !text.includes(markers[1-i]));
        }
        assert.equal((await call(url+"search?q="+markers[1-i])).results.length,0);
      }
      assert.equal(requests, 0);
    }
    await verify();
    console.info("PASS installed",mode,"two indexed sources, strict lookup, zero cross hits and model requests");
    await delay(1000);
    execFileSync("powershell.exe", ["-NoProfile","-NonInteractive","-Command",
      "if (!(Get-Process -Id " + child.pid + ").CloseMainWindow()) { exit 1 }"], { env:local, timeout:20000 });
    for(let i=0;i<120 && child.exitCode===null;i++) await delay(250);
    assert.equal(child.exitCode,0);
    assert.throws(() => process.kill(pid,0), {code:"ESRCH"});
    assert.equal(requests,0);
    console.info("PASS clean shutdown",mode);
  } finally {
    if (child.exitCode===null) child.kill();
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>trap.close());

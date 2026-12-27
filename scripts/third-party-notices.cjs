// Build-time only. Recreate the expected notices from the packed runtime and
// Vite's module inventory. Never trust an existing output index as its own proof.
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const asar = require("@electron/asar");
const pins = require("./licenses/pins.json");
const hash = b => createHash("sha256").update(b).digest("hex");
const read = file => {
  if (!fs.lstatSync(file).isFile()) throw Error("Expected regular file: " + path.basename(file));
  return fs.readFileSync(file);
};
const pinned = (file, digest) => {
  const b = read(file);
  if (!digest || hash(b) !== digest) throw Error("Unrecognized notice: " + path.basename(file));
  return b;
};
const primary = /^(?:licen[cs]e|copying)(?:[-_][\w.-]+)?(?:\.(?:md|txt|rst|markdown|html))?$/i;
const supplemental = /^(?:notice|copyright|third[-_]party[-_]notices?)(?:[._-].+)?$/i;
const exact = { "proxy-agent-negotiate": "1.1.1", tr46: "6.0.0", "whatwg-url": "16.0.1" };

// A file called LICENSE may just be a pointer, attribution, or a different
// license. Unknown declarations need review, including new combinations.
const families = new Map([
  ["MIT", [/permission is hereby granted/i, /AS IS/i, /liable/i]],
  ["ISC", [/permission to use,? copy/i, /AS IS/i]],
  ["0BSD", [/permission to use,? copy/i, /AS IS/i]],
  ["BSD-2-Clause", [/redistribution and use/i, /AS IS/i]],
  ["BSD-3-Clause", [/redistribution and use/i, /endorse/i, /AS IS/i]],
  ["BlueOak-1.0.0", [/Blue Oak Model License/i, /Reliability/i]],
  ["Unlicense", [/public domain/i, /AS IS/i]],
  ["MIT-0", [/permission is hereby granted/i, /AS IS/i]],
  ["MPL-2.0", [/Mozilla Public License Version 2/i, /Exhibit B/i]],
  ...["Apache-2.0", "Apache-2.0 AND LGPL-3.0-or-later", "Apache-2.0 AND OFL-1.1",
      "Apache-2.0 AND OFL-1.1 AND LicenseRef-GUST-Font-License"]
    .map(id => [id, [/Apache License\s+Version 2\.0/i, /END OF TERMS AND CONDITIONS/i]]),
]);

module.exports = function thirdParty(root, resources, write = false) {
  const archive = path.join(resources, "app.asar");
  const paths = asar.listPackage(archive).map(p => p.replaceAll("\\", "/").replace(/^\/+/, "")).sort();
  const extract = key => asar.extractFile(archive, path.normalize(key));
  const web = "apps/learning-agent/web/dist/";
  const inventory = web + "third-party-modules.json";
  if (!extract(inventory).equals(read(path.join(root, inventory)))) throw Error("Stale browser inventory");
  const auditDir = path.join(root, "docs/e5/E5.3-A/Alpha.6/licenses");
  const audit = JSON.parse(read(path.join(auditDir, "audit.json")));
  const lock = JSON.parse(read(path.join(root, "package-lock.json"))).packages;
  const texts = new Map();
  const gaps = [];
  const items = [];
  const seen = new Set();
  const fontOwners = new Map();
  const external = [];
  const add = (item, origin, bytes) => {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes).trim();
    if (!text) throw Error("Empty notice: " + origin);
    const id = hash(text);
    if (item.notices.some(n => n.id === id && n.origin === origin)) return;
    texts.set(id, text);
    item.notices.push({ origin, id });
  };
  const extra = (item, key) => {
    const proof = audit.texts[key] || audit.extra.evidence[key];
    add(item, proof.location || proof.url, pinned(path.join(auditDir, key + ".txt"), proof.sha256));
  };
  const local = (item, file) => add(item, pins.sources[file] || file, pinned(path.join(__dirname, "licenses", file), pins.notices[file]));
  function record({ name, version }, location, lockPath) {
    if (typeof name !== "string" || !/^(@[\w.-]+\/)?[\w.-]+$/.test(name) || !version) throw Error("Invalid dependency: " + location);
    const candidates = Object.keys(lock).filter(p => (!lockPath || p === lockPath) &&
      (p === "node_modules/" + name || p.endsWith("/node_modules/" + name)) && lock[p].version === version);
    // electron-builder may hoist an instance. Never choose between different tarballs.
    const key = candidates.includes(location) ? location : candidates[0];
    if (!key || !lock[key].integrity || (!candidates.includes(location) &&
      candidates.some(p => lock[p].integrity !== lock[key].integrity))) throw Error("Ambiguous or missing lock: " + name);
    if (!key || key.includes("..") || path.isAbsolute(key)) throw Error("Not locked: " + name + "@" + version);
    const dir = path.join(root, key);
    const installed = JSON.parse(read(path.join(dir, "package.json")));
    if (installed.name !== name || installed.version !== version) throw Error("Stale installation: " + key);
    const runtime = !lockPath;
    if (runtime && Object.hasOwn(exact, name) && version !== exact[name]) throw Error("Unreviewed runtime " + name);
    const rev = pins.reviewed?.[name];
    if (rev && (rev.version !== version || rev.integrity !== lock[key].integrity)) throw Error("Review license: " + key);
    const declaredLicense = installed.license ?? lock[key].license;
    const license = declaredLicense ?? rev?.license;
    const distribution = pins.distributions[name];
    const dualOr = license === "(MPL-2.0 OR Apache-2.0)" ? ["MPL-2.0", "Apache-2.0"] : null;
    if ((!families.has(license) && !dualOr) || (lock[key].license && lock[key].license !== license)
      || (declaredLicense && rev && rev.license !== declaredLicense)
      || (license.includes(" AND ") && !distribution)) throw Error("Review license: " + key);
    const item = { name, version, location, key, license, integrity: lock[key].integrity, notices: [] };
    if (rev?.shipped) {
      for (const [file, digest] of Object.entries(rev.shipped)) pinned(path.join(dir, file), digest);
    }
    if (distribution) {
      if (distribution.version !== version) throw Error("Review assets: " + key);
      for (const [file, digest] of Object.entries(distribution.files)) {
        const bytes = pinned(path.join(dir, file), digest);
        if (file.startsWith("assets/")) fontOwners.set(digest, { item, original: file });
        if (name === "@img/sharp-win32-x64") {
          if (file === "README.md" || file === "versions.json") add(item, key + "/" + file, bytes);
          if (file.startsWith("lib/")) {
            const member = location + "/" + file;
            if (!runtime || !paths.includes(member) || !extract(member).equals(bytes)) throw Error("Native mismatch: " + member);
            const unpacked = asar.statFile(archive, path.normalize(member)).unpacked === true;
            (item.native ??= []).push({ member, unpacked, sha256: digest });
            if (unpacked) external.push("resources/app.asar.unpacked/" + member);
          }
        }
      }
      if (name === "@img/sharp-win32-x64") {
        for (const file of ["gpl-3.0.txt", "lgpl-3.0.txt", "mpl-2.0.txt"]) local(item, file);
      }
    }
    let licensed = false;
    const dualMatched = new Set();
    const files = fs.readdirSync(dir, { withFileTypes: true }).filter(f => f.isFile()).map(f => f.name).sort();
    for (const file of files) {
      if (!primary.test(file) && !supplemental.test(file)) continue;
      const data = read(path.join(dir, file));
      if (runtime && paths.includes(location + "/" + file) && !extract(location + "/" + file).equals(data))
        throw Error("Packaged notice differs: " + location + "/" + file);
      const body = data.toString("utf8").replace(/\s+/g, " ");
      if (primary.test(file)) {
        if (dualOr) {
          for (const branch of dualOr) {
            if (families.get(branch).every(marker => marker.test(body))) dualMatched.add(branch);
          }
          if (dualOr.every(branch => dualMatched.has(branch))) licensed = true;
        } else if (families.get(license).every(marker => marker.test(body))) {
          licensed = true;
        }
      }
      add(item, key + "/" + file, data);
    }
    if (rev?.notices?.length) {
      for (const file of rev.notices) local(item, file);
      licensed = true;
    }
    for (const sub of ["licenses", "LICENSES"].filter(s => fs.readdirSync(dir).includes(s))) {
      const folder = path.join(dir, sub);
      if (fs.lstatSync(folder).isDirectory()) for (const file of fs.readdirSync(folder).sort()) {
        if (/\.(?:txt|md)$/i.test(file)) add(item, key + "/" + sub + "/" + file, read(path.join(folder, file)));
      }
    }
    const match = audit.instances.find(x => x.name === name && x.version === version && x.text && x.integrity === item.integrity);
    if (match) {
      extra(item, match.text);
      licensed = true;
      if (name === "@esbuild/win32-x64") for (const k of ["go", "sys", "xxhash"]) extra(item, k);
    }
    if (name === "@earendil-works/pi-web-ui" && version === "0.75.3") {
      local(item, "pi-web-ui-0.75.3.txt");
      licensed = true;
    }
    if (name === "@viz-js/viz" && version === "3.30.0") {
      // Versions from packages/viz/backend/Dockerfile at release-viz-3.30.0.
      for (const f of ["viz-js-3.30.0.txt", "expat-2.8.4.txt", "graphviz-16.0.0.txt"]) local(item, f);
      add(item, "Viz.js object code", Buffer.from([
        "Viz.js 3.30.0 contains Graphviz 16.0.0 and Expat 2.8.4 in object code form.",
        "Graphviz source: https://gitlab.com/graphviz/graphviz/-/tree/16.0.0",
        "Expat source: https://github.com/libexpat/libexpat/tree/R_2_8_4",
        "Build instructions: https://github.com/mdaines/viz-js/tree/99da545270e6e7b127a5c7ba65974b8a604a6358/packages/viz/backend"
      ].join("\n")));
      licensed = true;
    }
    if (runtime && name === "proxy-agent-negotiate") {
      pinned(path.join(dir, "LICENSE"), pins.notices["proxy-agent-negotiate-1.1.1.txt"]);
      local(item, "proxy-agent-negotiate-1.1.1.txt");
      if (hash(extract(location + "/dist/index.js")) !== pins.proxyJS) throw Error("Unexpected proxy implementation");
    }
    if (runtime && (name === "tr46" || name === "whatwg-url")) {
      const file = name + "-" + version + ".txt";
      pinned(path.join(dir, name === "tr46" ? "LICENSE.md" : "LICENSE.txt"), pins.notices[file]);
      local(item, file);
      if (name === "tr46") extra(item, "unicodeCurrent");
    }
    if (!licensed) gaps.push(name + "@" + version);
    if (runtime) seen.add(name);
    items.push(item);
  }
  for (const file of paths.filter(p => /(^|\/)node_modules\/(?:@[^/]+\/)?[^/]+\/package\.json$/.test(p))) {
    record(JSON.parse(extract(file)), file.slice(0, -13));
  }
  for (const name of [...Object.keys(exact), "@img/sharp-win32-x64"]) if (!seen.has(name)) throw Error("Missing runtime: " + name);
  const modules = JSON.parse(extract(inventory));
  if (!Array.isArray(modules) || !modules.some(m => m.name === "react")) throw Error("Missing Vite module inventory");
  for (const m of modules) {
    if (!m.key || typeof m.key !== "string") throw Error("Invalid Vite entry");
    record(m, "vite:" + m.key, m.key);
  }
  if (gaps.length) throw Error("Missing license texts: " + [...new Set(gaps)].join(", "));
  const fonts = paths.filter(p => p.startsWith(web) && /\.(?:ttf|otf|woff2?|eot)$/i.test(p));
  if (!fonts.length || lock["node_modules/katex"].version !== "0.16.47") throw Error("Review font distribution");
  if (!items.some(i => i.name === "katex")) {
    record({ name: "katex", version: "0.16.47" }, "vite:math", "node_modules/katex");
    if (gaps.length) throw Error("Missing KaTeX notice");
  }
  const fontItem = { name: "KaTeX fonts", version: "0.16.47", location: web, notices: [], files: [] };
  for (const file of fonts) {
    const sha256 = hash(extract(file));
    const original = pins.fonts[sha256];
    if (!original) {
      const owner = fontOwners.get(sha256);
      if (!owner) throw Error("Unrecognized font: " + file);
      (owner.item.files ??= []).push({ file, original: owner.original, sha256 });
      continue;
    }
    fontItem.files.push({ file, original, sha256 });
  }
  if (!fontItem.files.length) throw Error("Missing KaTeX fonts");
  for (const file of paths.filter(p => p.startsWith(web) && /\.(?:css|html)$/i.test(p))) {
    if (/data:(?:font\/|application\/(?:x-)?(?:font|vnd\.ms-fontobject))/i.test(extract(file).toString("utf8")))
      throw Error("Review embedded font: " + file);
  }
  local(fontItem, "katex-0.16.47.txt");
  items.push(fontItem);
  for (const file of paths.filter(p => p.startsWith(web) && primary.test(path.posix.basename(p)))) {
    const item = { name: file, location: file, notices: [] };
    const shipped = extract(file);
    if (!shipped.equals(read(path.join(root, file)))) throw Error("Browser license changed: " + file);
    add(item, file, shipped);
    items.push(item);
  }
  if (!paths.includes(web + "pptist/LICENSE")) throw Error("Missing PPTist license");
  const runtime = ["LICENSE.electron.txt", "LICENSES.chromium.html"].map(file => {
    const data = read(path.join(resources, "..", file));
    const original = file === "LICENSE.electron.txt" ? "LICENSE" : file;
    if (!data.equals(read(path.join(root, "node_modules/electron/dist", original)))) throw Error("Runtime " + file);
    return { file, sha256: hash(data) };
  });
  const lines = ["Third-party notices", ...runtime.map(r => "See " + r.file + " in the application directory.")];
  for (const [id, body] of texts) {
    const names = items.filter(i => i.notices.some(n => n.id === id)).map(i => i.name + (i.version ? "@" + i.version : ""));
    lines.push([...new Set(names)].join(", "), body);
  }
  const txt = lines.join("\n\n") + "\n";
  const json = JSON.stringify({ asarSHA256: hash(read(archive)), textSHA256: hash(txt), runtime, items }, null, 2) + "\n";
  for (const [ext, content] of [["txt", txt], ["json", json]]) {
    const file = path.join(resources, "THIRD-PARTY-NOTICES." + ext);
    if (write) fs.writeFileSync(file, content, { flag: "wx" });
    if (!read(file).equals(Buffer.from(content))) throw Error("Notice verification failed: " + ext);
  }
  return external;
};

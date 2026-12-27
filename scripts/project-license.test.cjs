const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, readFile, writeFile, mkdir, rm } = require("node:fs/promises");
const { join } = require("node:path");
const { tmpdir } = require("node:os");
const verify = require("./project-license.cjs");
const afterPack = require("./after-pack.cjs").default;

test("Windows package includes a separate project license alongside Electron notices", () => {
  const { extraResources } = require("../package.json").build;
  assert.ok(extraResources.some(file => file.from === "LICENSE" && file.to === "LICENSE.txt"));
});

test("missing, altered and jointly rewritten licenses are rejected before packaging", async t => {
  const root = await mkdtemp(join(tmpdir(), "license-proof-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const resources = join(root, "resources");
  await mkdir(resources);
  const original = await readFile(join(__dirname, "..", "LICENSE"), "utf8");
  const copy = join(resources, "LICENSE.txt");
  await writeFile(join(root, "LICENSE"), original);
  await writeFile(join(root, "LICENSE.electron.txt"), "Other license");
  assert.throws(() => verify(root, resources), /ENOENT/);
  // Windows afterPack now requires app.asar before checking LICENSE.txt.
  await assert.rejects(afterPack({ appOutDir: root, electronPlatformName: "win32" }), /requires app\.asar/);
  await writeFile(join(resources, "app.asar"), "placeholder");
  await assert.rejects(afterPack({ appOutDir: root, electronPlatformName: "win32" }), /LICENSE\.txt/);
  await writeFile(copy, original);
  verify(root, resources);
  const altered = original.replace("Inno Agent Contributors", "Different author");
  await writeFile(copy, altered);
  assert.throws(() => verify(root, resources), /differs/);
  await writeFile(join(root, "LICENSE"), altered);
  assert.throws(() => verify(root, resources), /attribution/);
});

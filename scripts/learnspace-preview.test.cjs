// Offline contract for the future name. No package edits, builder invocation,
// registry access or application launch. Run with the repository's lockfile.
const test = require("node:test");
const assert = require("node:assert/strict");
const { AppInfo } = require("app-builder-lib/out/appInfo");
const { expandMacro } = require("app-builder-lib/out/util/macroExpander");
const { getWindowsInstallationDirName } = require("app-builder-lib/out/targets/targetUtil");
const { UUID } = require("builder-util-runtime");
const current = require("../package.json");

function preview(pkg) {
  const config = pkg.build;
  const info = new AppInfo({ metadata: pkg, config }, undefined, config.win);
  const nsis = config.nsis;
  // electron-builder 26.8.1 NsisTarget. This predicts the identity only.
  const ns = UUID.parse("50e065bc-3134-11e6-9bab-38c9862bdaf3");
  return {
    id: info.id,
    guid: nsis.guid || UUID.v5(info.id, ns),
    directory: getWindowsInstallationDirName(info, !nsis.oneClick || nsis.perMachine),
    executable: info.productFilename + ".exe",
    installer: expandMacro(nsis.artifactName, "x64", info, { ext: "exe" }),
  };
}

test("LearnSpace preview changes filenames while retaining the established Windows identity", () => {
  const next = structuredClone(current);
  next.name = "learnspace";
  next.version = "0.8.0-beta.1";
  next.productName = next.build.productName = next.build.nsis.shortcutName = "LearnSpace";
  next.build.nsis.artifactName = "LearnSpace-Setup-${version}-x64.${ext}";
  const original = preview(current);
  const candidate = preview(next);
  assert.equal(original.id, "com.mylearningagent.desktop");
  assert.equal(candidate.id, original.id);
  assert.equal(candidate.guid, original.guid);
  assert.equal(candidate.directory, "LearnSpace");
  assert.equal(candidate.executable, "LearnSpace.exe");
  assert.equal(candidate.installer, "LearnSpace-Setup-0.8.0-beta.1-x64.exe");
  assert.equal(next.build.nsis.deleteAppDataOnUninstall, false);
  // Negative control: replacing every old identifier would fork install identity.
  next.build.appId = "invalid.example.preview";
  assert.notEqual(preview(next).guid, candidate.guid);
});

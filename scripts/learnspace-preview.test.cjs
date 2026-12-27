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

test("LearnSpace uses the unified com.learnspace.desktop Windows identity distinct from Alpha", () => {
  const alpha = structuredClone(current);
  alpha.version = "0.8.0-alpha.6";
  alpha.productName = alpha.build.productName = alpha.build.nsis.shortcutName = "My Learning Agent";
  alpha.build.appId = "com.mylearningagent.desktop";
  alpha.build.nsis.artifactName = "My-Learning-Agent-Setup-${version}-x64.${ext}";

  const oldIdentity = preview(alpha);
  const candidate = preview(current);

  assert.equal(oldIdentity.id, "com.mylearningagent.desktop");
  assert.equal(oldIdentity.guid, "07fc62f6-4396-5e45-9e6e-1077ee916183");
  assert.equal(candidate.id, "com.learnspace.desktop");
  assert.notEqual(candidate.guid, oldIdentity.guid);
  assert.equal(candidate.directory, "LearnSpace");
  assert.equal(candidate.executable, "LearnSpace.exe");
  assert.equal(candidate.installer, "LearnSpace-Setup-0.8.0-beta.1-x64.exe");
  assert.equal(current.build.nsis.deleteAppDataOnUninstall, false);
});

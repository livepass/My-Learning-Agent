const { cpSync, existsSync } = require("node:fs");
const { join } = require("node:path");

/**
 * E5.3-A - restore nested runtime dependencies electron-builder drops.
 *
 * The packaged backend once died on launch with:
 *
 *   ERR_PACKAGE_PATH_NOT_EXPORTED: Package subpath './lib/core.js' is not
 *   defined by "exports" in .../node_modules/highlight.js/package.json
 *
 * Cause: `@earendil-works/pi-coding-agent` pins `highlight.js@10` and imports
 * `highlight.js/lib/core.js`. The repo has that copy nested under the package,
 * which is why development works. electron-builder's node modules collector
 * flattened the tree and dropped the nested copy, so the ESM resolver walked up
 * to the root `highlight.js@11`, whose `exports` map no longer exposes that
 * subpath.
 *
 * E5.3-A-R2.4 (P5): with `asar: true`, the nested directory is included in the
 * archive through the explicit `files` {from,to} entry in package.json. This
 * hook verifies the nested copy is really inside `app.asar` and fails the build
 * loudly if a future config change drops it. On non-Windows builds without ASAR it keeps the
 * original copy-from-repo restoration path.
 */
const NESTED_DIRECTORIES = [
  "node_modules/@earendil-works/pi-coding-agent/node_modules",
];

exports.default = async function afterPack(context) {
  const repoRoot = join(__dirname, "..");
  const resourcesDir = join(context.appOutDir, "resources");
  const appDir = join(resourcesDir, "app");
  const asarPath = join(resourcesDir, "app.asar");

  // Alpha.5 included Electron notices but omitted the upstream project MIT text.
  // Check the actual resource copy before a Windows installer can be produced.
  if (context.electronPlatformName === "win32") {
    if (!existsSync(asarPath)) throw Error("Windows notice verification requires app.asar");
    require("./project-license.cjs")(repoRoot, resourcesDir);
    require("./third-party-notices.cjs")(repoRoot, resourcesDir, true);
    // License texts alone did not deliver the sources for the bundled native libraries.
    require("./windows-native/run.cjs")("build", resourcesDir);
  }

  if (existsSync(asarPath)) {
    const asar = require("@electron/asar");
    const entries = asar.listPackage(asarPath).map((entry) => entry.replace(/\\/g, "/"));
    const nestedHighlight = entries.find((entry) =>
      entry.endsWith("/node_modules/@earendil-works/pi-coding-agent/node_modules/highlight.js/package.json"));
    if (!nestedHighlight) {
      throw new Error("afterPack: nested highlight.js was not found inside app.asar");
    }
    return;
  }

  if (!existsSync(appDir)) {
    throw new Error("afterPack: packaged app directory is missing: " + appDir);
  }

  for (const relative of NESTED_DIRECTORIES) {
    const source = join(repoRoot, relative);
    if (!existsSync(source)) {
      // A missing source means the dependency tree changed; fail loudly rather
      // than ship an installer that crashes on first launch.
      throw new Error("afterPack: expected nested dependency directory is missing: " + source);
    }
    cpSync(source, join(appDir, relative), { recursive: true, force: true, dereference: true });
  }

  const highlight = join(
    appDir,
    "node_modules/@earendil-works/pi-coding-agent/node_modules/highlight.js/package.json",
  );
  if (!existsSync(highlight)) {
    throw new Error("afterPack: nested highlight.js was not restored: " + highlight);
  }
};

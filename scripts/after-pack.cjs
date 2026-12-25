const { cpSync, existsSync } = require("node:fs");
const { join } = require("node:path");

/**
 * E5.3-A - restore nested runtime dependencies electron-builder drops.
 *
 * The packaged backend died on launch with:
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
 * A `files` glob cannot express "keep this nested copy": the collector decides
 * the tree, not the glob. Mirroring the nested directory from the repo is the
 * one source that matches what the app actually runs in development.
 */
const NESTED_DIRECTORIES = [
  "node_modules/@earendil-works/pi-coding-agent/node_modules",
];

exports.default = async function afterPack(context) {
  const repoRoot = join(__dirname, "..");
  const appDir = join(context.appOutDir, "resources", "app");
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

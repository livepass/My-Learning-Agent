const { execFileSync } = require("node:child_process");
const { join } = require("node:path");

// Runs only at build time. A missing or altered source kit must block NSIS verification.
module.exports = function nativeSources(mode, resources) {
  execFileSync(process.platform === "win32" ? "python" : "python3",
    [join(__dirname, "bundle.py"), mode, resources],
    { windowsHide: true, stdio: "inherit" });
  return ["resources/NATIVE-SOURCES.zip", "resources/NATIVE-NOTICES.txt"];
};

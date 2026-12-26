const { createHash } = require("node:crypto");
const { lstatSync, readFileSync } = require("node:fs");
const { join } = require("node:path");

// Build-time only. Pin the original MIT notice including the author's name.
// The reference ignores checkout line endings, the shipped copy must be exact.
const upstream = "4dab9063c081f4078525f6a139a0c417f0ae8e7e93037ff9522257a97974b2ba";

module.exports = function verifyProjectLicense(root, resources) {
  const original = readFileSync(join(root, "LICENSE"));
  const normalized = original.toString("utf8").replace(/\r\n/g, "\n").trim();
  if (createHash("sha256").update(normalized).digest("hex") !== upstream) {
    throw new Error("Unrecognized project MIT notice or attribution");
  }
  const copy = join(resources, "LICENSE.txt");
  if (!lstatSync(copy).isFile() || !readFileSync(copy).equals(original)) {
    throw new Error("Packaged project license differs from LICENSE");
  }
};

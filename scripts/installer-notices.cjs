// Read the x64 NSIS payload without executing the installer. Fail closed on a
// different archive layout instead of certifying a nearby win-unpacked tree.
const { crc32, inflateRawSync } = require("node:zlib");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } = require("node:fs");
const { join, dirname } = require("node:path");

function payload(data) {
  const start = data.indexOf(Buffer.from("efbeadde4e756c6c736f6674496e7374", "hex")) - 4;
  if (start <= 0 || start % 512 !== 0) throw Error("NSIS header");
  const end = start + data.readUInt32LE(start + 24) - 4;
  // This reader only supports the current unsigned, single-payload layout.
  if (end + 4 !== data.length || crc32(data.subarray(512, end)) !== data.readUInt32LE(end)) throw Error("NSIS CRC");
  let archive;
  for (let pos = start + 28; pos < end;) {
    const tag = data.readUInt32LE(pos);
    const size = tag & 0x7fffffff;
    const first = pos === start + 28;
    pos += 4;
    if (!size || pos + size > end) throw Error("NSIS block");
    const raw = data.subarray(pos, pos + size);
    const block = tag >>> 31 ? inflateRawSync(raw, { maxOutputLength: 512 * 1024 * 1024 }) : raw;
    if (first && (block.length !== data.readUInt32LE(start + 20)
      || !block.includes(Buffer.from("app-64.7z", "utf16le")))) throw Error("NSIS x64 header");
    if (block.subarray(0, 6).toString("hex") === "377abcaf271c") {
      if (archive) throw Error("Multiple NSIS archives");
      archive = block;
    }
    pos += size;
  }
  if (!archive) throw Error("Missing NSIS x64 archive");
  return archive;
}

module.exports = function verifyInstallerNotices(root, installer, unpacked, external) {
  const archive = payload(readFileSync(installer));
  const scratch = mkdtempSync(join(dirname(installer), "notice-inspection-"));
  const path = join(scratch, "app-64.7z");
  const seven = join(root, "node_modules", "7zip-bin", "win", "x64", "7za.exe");
  const hashes = {};
  writeFileSync(path, archive, { flag: "wx" });
  try {
    for (const name of ["LICENSE.electron.txt", "LICENSES.chromium.html", "resources/LICENSE.txt",
      "resources/THIRD-PARTY-NOTICES.txt", "resources/THIRD-PARTY-NOTICES.json", "resources/app.asar", ...external]) {
      if (name.split("/").some(s => !s || s === "." || s === ".." || /[:\\*?]/.test(s)))
        throw Error("Unsafe NSIS member");
      const expected = readFileSync(join(unpacked, name));
      // Pipe each exact member to memory. No paths supplied by the archive are written.
      const actual = execFileSync(seven, ["x", "-so", "-bd", path, name.replaceAll("/", "\\")], {
        windowsHide: true, maxBuffer: expected.length + 65536, timeout: 180000, stdio: ["ignore", "pipe", "pipe"],
      });
      if (!expected.length || !actual.equals(expected)) throw Error("NSIS mismatch: " + name);
      hashes[name] = createHash("sha256").update(actual).digest("hex");
    }
  } finally {
    unlinkSync(path);
    rmdirSync(scratch);
  }
  return hashes;
};

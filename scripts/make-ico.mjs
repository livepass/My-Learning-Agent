/**
 * E5.3-A P08 — build a real multi-size Windows icon from the brand PNG.
 *
 * electron-builder can convert a PNG by itself, but the produced installer and
 * taskbar icon then depend on that conversion step. Committing a proper
 * multi-resolution `.ico` (PNG-compressed entries, which Windows Vista+ supports
 * natively) keeps the Windows asset explicit and reviewable, and lets the
 * packaging step fail loudly when the brand asset is missing.
 *
 * Usage: node scripts/make-ico.mjs [source.png] [out.ico]
 */
import { readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const SIZES = [16, 24, 32, 48, 64, 128, 256];

const source = process.argv[2] ?? join("build", "icon.png");
const out = process.argv[3] ?? join("build", "icon.ico");

const sharp = (await import("sharp")).default;

const images = [];
for (const size of SIZES) {
  const png = await sharp(source)
    .resize(size, size, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
  images.push({ size, png });
}

// ICONDIR: reserved(2)=0, type(2)=1, image count(2).
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(images.length, 4);

// Each ICONDIRENTRY is 16 bytes; payloads follow the whole directory.
let offset = 6 + images.length * 16;
const entries = [];
for (const { size, png } of images) {
  const entry = Buffer.alloc(16);
  // The ICO format encodes 256 px as 0 in these two bytes.
  entry.writeUInt8(size >= 256 ? 0 : size, 0);
  entry.writeUInt8(size >= 256 ? 0 : size, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(offset, 12);
  offset += png.length;
  entries.push(entry);
}

const ico = Buffer.concat([header, ...entries, ...images.map((item) => item.png)]);
await writeFile(resolve(out), ico);

const sourceBytes = await readFile(source);
process.stdout.write(
  `[icon] ${source} (${sourceBytes.length} B) -> ${out} (${ico.length} B, ${SIZES.join("/")})\n`,
);

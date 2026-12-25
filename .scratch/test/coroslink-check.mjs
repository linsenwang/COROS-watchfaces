/*
 * coroslink-check.mjs — "can CorosLink still read my exported zip?"
 *
 * Loads CorosLink's *real* electron/corosWatchfaceService.ts through
 * cl-stubs.mjs and calls its real `selectCorosWatchfaceArchive(path)`, which
 * runs inspectArchive() -> openTemplateArchive(), validateArchiveInventory(),
 * detectWatchfaceResolutionProfile(), the info.json manifest checks and
 * toPublicArchive().  Only the ZIP reading (unzipper) and image sizing
 * (nativeImage) are stubbed; every decision the function makes is CorosLink's.
 *
 * Usage: node --import ./cl-hooks.mjs coroslink-check.mjs <zip> [<zip> ...]
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";

/* ---- unzipper stub: real ZIP parsing, CorosLink's expected shape -------- */
function readZipEntries(filePath) {
  const buf = fs.readFileSync(filePath);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = [];
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const flags = buf.readUInt16LE(p + 8);
    const compSize = buf.readUInt32LE(p + 20);
    const uncompSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const rawName = buf.subarray(p + 46, p + 46 + nameLen);
    const name = flags & 0x800 ? rawName.toString("utf8") : rawName.toString("latin1");
    const lnLen = buf.readUInt16LE(localOffset + 26);
    const leLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lnLen + leLen;
    const payload = buf.subarray(dataStart, dataStart + compSize);
    out.push({
      path: name,
      type: name.endsWith("/") ? "Directory" : "File",
      size: uncompSize,
      uncompressedSize: uncompSize,
      compressedSize: compSize,
      method,
      buffer: async () => (method === 8 ? zlib.inflateRawSync(payload) : Buffer.from(payload)),
      stream: () => { throw new Error("stub: stream() unused"); }
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

globalThis.require = function (id) {
  if (id === "unzipper") {
    return {
      Open: {
        file: async (archivePath) => ({ files: readZipEntries(archivePath) })
      }
    };
  }
  if (id === "node:zlib") return zlib;
  if (id === "node:crypto") return require("node:crypto");
  const req = createRequire(import.meta.url);
  return req(id);
};

const SERVICE = new URL("../../CorosLink/electron/corosWatchfaceService.ts",import.meta.url).href;

const targets = process.argv.slice(2);
if (!targets.length) {
  console.log("usage: node --import ./cl-hooks.mjs coroslink-check.mjs <zip> [...]");
  process.exit(2);
}

let svc;
try {
  svc = await import(SERVICE);
  console.log("导入 CorosLink electron/corosWatchfaceService.ts：成功（electron/qrcode/database 为桩，unzipper 为真实 ZIP 解析）");
  console.log("  selectCorosWatchfaceArchive 类型：" + typeof svc.selectCorosWatchfaceArchive);
} catch (err) {
  console.log("导入失败：" + err.message);
  process.exit(1);
}

for (const zip of targets) {
  const label = path.basename(zip);
  const size = fs.statSync(zip).size;
  process.stdout.write(`\n=== ${label}  (${size.toLocaleString()} bytes)\n`);
  try {
    const archive = await svc.selectCorosWatchfaceArchive(zip);
    console.log("  CorosLink 接受：是");
    const flat = {};
    for (const k of Object.keys(archive)) {
      const v = archive[k];
      if (v === null || ["string", "number", "boolean"].includes(typeof v)) flat[k] = v;
      else if (Array.isArray(v)) flat[k] = "[" + v.length + "] " + JSON.stringify(v).slice(0, 300);
      else flat[k] = "{" + Object.keys(v).join(",") + "}";
    }
    console.log("  " + JSON.stringify(flat, null, 2).split("\n").join("\n  "));
  } catch (err) {
    console.log("  CorosLink 接受：否");
    console.log("  拒绝原因：" + err.message);
  }
}

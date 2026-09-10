/*
 * cl-stubs.mjs — module customization hooks so CorosLink's *real*
 * electron/corosWatchfaceService.ts can be imported in plain Node.
 *
 * The CorosLink repo has no node_modules and must not be modified, so the
 * modules it pulls from npm are served as stubs:
 *   electron            -> app/nativeImage/safeStorage shims
 *   qrcode              -> empty shim
 *   ./database          -> empty shim (pulls better-sqlite3)
 *   ./corosCredentialStore -> empty shim
 * Everything else (./zipStore, ./types) is the real repo code.
 *
 * `require("unzipper")` inside openTemplateArchive() is served by
 * coroslink-check.mjs installing a globalThis.require.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const STUBS = {
  electron: `
    import os from "node:os";
    import path from "node:path";
    export const app = {
      getPath(name){
        if (name === "temp") return os.tmpdir();
        if (name === "userData") return path.join(os.tmpdir(), "coroslink-stub");
        if (name === "home") return os.homedir();
        return os.tmpdir();
      },
      getName(){ return "coroslink-stub"; },
      getVersion(){ return "0.0.0"; }
    };
    export const nativeImage = {
      createFromBuffer(buf){
        let w = 0, h = 0, ok = false;
        if (buf && buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e) {
          w = buf.readUInt32BE(16); h = buf.readUInt32BE(20); ok = true;
        }
        return {
          isEmpty(){ return !ok; },
          getSize(){ return { width: w, height: h }; },
          toPNG(){ return Buffer.from(buf); },
          resize(){ return this; }
        };
      }
    };
    export const safeStorage = {
      isEncryptionAvailable(){ return false; },
      encryptString(v){ return Buffer.from(String(v), "utf8"); },
      decryptString(b){ return b.toString("utf8"); }
    };
    export const ipcMain = { handle(){}, on(){}, removeHandler(){} };
    export const dialog = { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) };
    export default { app, nativeImage, safeStorage };
  `,
  qrcode: `
    export default {
      toDataURL: async () => "data:image/png;base64,",
      toBuffer: async () => Buffer.alloc(0),
      toString: async () => ""
    };
    export const toDataURL = async () => "data:image/png;base64,";
  `,
  "./database": `
    export const deleteSettings = () => {};
    export const getSetting = () => undefined;
    export const setSetting = () => {};
    export const listActivities = () => [];
    export default { deleteSettings, getSetting, setSetting };
  `,
  "./corosCredentialStore": `
    export const clearStoredCorosCredentials = () => {};
    export const getStoredCorosCredentials = () => null;
    export const hashCorosPassword = (v) => String(v);
    export const storeCorosCredentials = () => {};
  `
};

export async function resolve(specifier, context, nextResolve) {
  if (Object.prototype.hasOwnProperty.call(STUBS, specifier)) {
    return { url: "cl-stub:" + specifier, shortCircuit: true };
  }
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    const isRelative = specifier.startsWith("./") || specifier.startsWith("../");
    if (isRelative && context.parentURL) {
      const candidate = new URL(specifier + ".ts", context.parentURL);
      if (fs.existsSync(fileURLToPath(candidate))) return nextResolve(specifier + ".ts", context);
    }
    throw err;
  }
}

export async function load(url, context, nextLoad) {
  if (url.startsWith("cl-stub:")) {
    const which = url.slice("cl-stub:".length);
    return { format: "module", shortCircuit: true, source: STUBS[which] };
  }
  return nextLoad(url, context);
}

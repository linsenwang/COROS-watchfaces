/*
 * guard.mjs — 边界守卫：跑一次真实导出，断言"仓库外没有新增/被改动的文件"。
 *
 * 背景：导出会触发浏览器下载。脚本没钉下载目录时 Chrome 会落到 ~/Downloads，
 * 既污染用户目录又可能覆盖同名文件（这次就覆盖了用户自己的一份导出）。
 * watchdog.mjs 现在把所有 browser 的下载钉到仓库内 out/downloads；这条断言让
 * 这类泄漏不可能再静默发生 —— 一旦有人绕过补丁，这里立刻 FAIL。
 *
 * 用法：
 *   node guard.mjs                # 正常跑：真实导出 + 断言仓库外零变化
 *   node guard.mjs --selftest     # 负对照：把"仓库外"指向仓库内的临时目录，并往里塞一个
 *                                 # 文件 —— 断言必须 FAIL（证明检测器不是废话），且不碰真目录
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { installWatchdog } from "./watchdog.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.join(__dirname, "out", "export");
const DOWNLOADS = path.join(__dirname, "out", "downloads");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const fileUrl = (p) => "file://" + p.split("/").map(encodeURIComponent).join("/");
const SELFTEST = process.argv.indexOf("--selftest") >= 0;

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail != null ? "   " + detail : ""}`);
}

/* 仓库外的目录（默认 = 用户的 Downloads + 仓库父目录）；负对照时换成仓库内的临时目录 */
const outsideDirs = SELFTEST
  ? [path.join(__dirname, "out", "_guard_selftest")]
  : [path.join(os.homedir(), "Downloads"), path.dirname(ROOT)];
if (SELFTEST) fs.mkdirSync(outsideDirs[0], { recursive: true });

function snapshot(dir) {
  const out = {};
  let names = [];
  try { names = fs.readdirSync(dir); } catch (e) { return out; }
  names.forEach((n) => {
    // .DS_Store / ._* 是 Finder 自己的元数据，跟"有没有文件漏出来"无关；比大小，
    // 不看 mtime（Finder 一碰就会改 mtime，那是噪声；覆盖写会改大小，照样抓得到）。
    if (n === ".DS_Store" || n.indexOf("._") === 0) return;
    try {
      const st = fs.statSync(path.join(dir, n));
      out[n] = st.isDirectory() ? "dir" : String(st.size);
    } catch (e) { /* 忽略 */ }
  });
  return out;
}
function diffSnapshot(before, after) {
  const added = Object.keys(after).filter((k) => !(k in before));
  const changed = Object.keys(after).filter((k) => k in before && before[k] !== after[k]);
  return { added, changed };
}

const before = {};
outsideDirs.forEach((d) => { before[d] = snapshot(d); });
// 空掉钉住的下载目录：这样"下载确实发生了"是可判定的（同名同大小覆盖看不出变化）
try {
  fs.readdirSync(DOWNLOADS).filter((f) => /\.zip$/.test(f)).forEach((f) => fs.unlinkSync(path.join(DOWNLOADS, f)));
} catch (e) { /* 目录不存在就忽略 */ }
const downloadsBefore = snapshot(DOWNLOADS);

const wd = installWatchdog(300, "guard.mjs");
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ["--allow-file-access-from-files", "--disable-web-security", "--no-sandbox", "--hide-scrollbars"]
});
const page = await browser.newPage();
await page.setViewport({ width: 1300, height: 900, deviceScaleFactor: 1 });
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(e.message));
await page.goto(fileUrl(path.join(ROOT, "coros-face-studio.html")), { waitUntil: "load" });
await (await page.$("#fileInput")).uploadFile(path.join(ROOT, "LOWER DOWN-1e23bb3a.zip"));
await page.waitForFunction(() => !!window.CorosFaceStudio.state.scene, { timeout: 120000 });
await new Promise((r) => setTimeout(r, 400));

// 真实导出（会触发浏览器下载）
await page.evaluate(() => window.CorosFaceStudio.openExportDialog());
await page.waitForFunction(() => !!document.getElementById("exRun"), { timeout: 120000 });
await new Promise((r) => setTimeout(r, 300));
await page.evaluate(() => document.getElementById("exRun").click());
await page.waitForFunction(() => {
  const c = window.CorosFaceStudio.state.exportCtx;
  return !!(c && c.result) && !c.busy;
}, { timeout: 300000 });
await new Promise((r) => setTimeout(r, 2500));      // 等下载落盘

if (SELFTEST) {
  // 负对照：模拟"有文件漏到仓库外"（这里塞的是仓库内的临时目录）
  fs.writeFileSync(path.join(outsideDirs[0], "leaked.zip"), "x");
  console.log("  [selftest] 已往" + outsideDirs[0] + "里塞了一个 leaked.zip，检测器必须报出来");
}

const after = {};
outsideDirs.forEach((d) => { after[d] = snapshot(d); });
const downloadsAfter = snapshot(DOWNLOADS);

// 1) 导出确实发生了（下载落到了仓库内的钉住目录）
// 下载可能覆盖同名文件（只改 mtime），所以"新增"与"变新"都算下载发生了
const newDownloads = Object.keys(downloadsAfter).filter((k) => !(k in downloadsBefore) || downloadsBefore[k] !== downloadsAfter[k]);
check(SELFTEST ? "（负对照）导出确实落到了仓库内的下载目录" : "导出确实发生了：下载落到仓库内 out/downloads",
  newDownloads.length > 0, "新增：" + (newDownloads.join("、") || "无"));

// 2) 仓库外零变化（这轮的核心断言）
const perDir = outsideDirs.map((d) => ({ dir: d, ...diffSnapshot(before[d], after[d]) }));
const leaked = perDir.filter((p) => p.added.length || p.changed.length);
if (SELFTEST) {
  check("负对照：仓库外出现新文件时，这条断言必须 FAIL（证明检测器不是废话）",
    leaked.length > 0, JSON.stringify(perDir));
} else {
  check("仓库外（用户 Downloads + 仓库父目录）没有新增/被改动的文件",
    leaked.length === 0, JSON.stringify(perDir));
}
check("整个过程无未捕获的页面错误", pageErrors.length === 0, pageErrors.join(" | ") || "0 errors");

if (SELFTEST) {
  try { fs.rmSync(outsideDirs[0], { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
}
await browser.close();
await wd.done(results.some((r) => !r.ok) ? 1 : 0);

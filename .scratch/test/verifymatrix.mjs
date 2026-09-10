/*
 * verifymatrix.mjs — 导出前后一致性的组合矩阵：逐轮打印每棵树的 IoU / 逐像素一致率。
 *
 * 背景：用户撞到过一次「IoU 1.0000 但逐像素 21–23% → 未通过」的导出校验失败，会话状态
 * 拿不回来。这里按矩阵把这一类排掉：源包背景透明/不透明 × 设计背景 无/纯色/渐变/图片 ×
 * 字体显式颜色 × bakeFontScale × 缩放元素 × 用户新增元素 × 字体替换。
 *
 * 用法：node verifymatrix.mjs            （跑全部组合，失败轮落诊断包到 out/verifydiag/）
 *      node verifymatrix.mjs bgGradient  （只跑指定组合）
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { installWatchdog } from "./watchdog.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.join(__dirname, "out");
const DIAG = path.join(OUT, "verifydiag");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const SRC_TRANSPARENT = path.join(ROOT, "LOWER DOWN-1e23bb3a.zip");
const SRC_OPAQUE = "/Users/yangqian/Downloads/LOWER_DOWN (7).zip";     // 用户那次导出的产物（只读）
const fileUrl = (p) => "file://" + p.split("/").map(encodeURIComponent).join("/");
fs.mkdirSync(DIAG, { recursive: true });

const wd = installWatchdog(1800, "verifymatrix.mjs");
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ["--allow-file-access-from-files", "--disable-web-security", "--no-sandbox", "--hide-scrollbars"]
});

/* ---------------- 组合定义 ---------------- */
const COMBOS = [
  { id: "baseline", label: "基线：透明源包 / 无设计背景 / 无颜色 / 烘焙开 / 无缩放 / 无新增", src: SRC_TRANSPARENT },
  { id: "srcOpaque", label: "源包 background.png 不透明（用用户那次导出的产物当源）", src: SRC_OPAQUE },
  { id: "bgColor", label: "设计背景 = 纯色", src: SRC_TRANSPARENT, bg: { mode: "color", color: "#103050" } },
  { id: "bgGradient", label: "设计背景 = 渐变", src: SRC_TRANSPARENT, bg: { mode: "gradient", from: "#101828", to: "#2b6cff", angle: 90 } },
  { id: "bgImage", label: "设计背景 = 图片", src: SRC_TRANSPARENT, bg: { mode: "image", image: "make" } },
  { id: "srcOpaqueBg", label: "不透明源包 + 设计背景=纯色", src: SRC_OPAQUE, bg: { mode: "color", color: "#103050" } },
  { id: "srcOpaqueBgGrad", label: "不透明源包 + 设计背景=渐变", src: SRC_OPAQUE, bg: { mode: "gradient", from: "#101828", to: "#2b6cff", angle: 90 } },
  { id: "fontColor", label: "字体元素显式颜色（写 *_font_color）", src: SRC_TRANSPARENT, fontColor: "#ff3b30" },
  { id: "fontFamily", label: "字体替换（机器字体，触发字形重烘）", src: SRC_TRANSPARENT, fontFamily: "PingFang SC" },
  { id: "bakeOff", label: "bakeFontScale = 关（安全模式）", src: SRC_TRANSPARENT, bakeOff: true },
  { id: "scaled", label: "缩放元素（秒 2× + 日期 1.3×）", src: SRC_TRANSPARENT, scaled: true },
  { id: "added", label: "用户新增元素（启用清单里的项）", src: SRC_TRANSPARENT, added: true },
  {
    id: "userLike", label: "疑似用户组合：不透明源包 + 纯色背景 + 字体替换 + 显式颜色 + 缩放 + 新增",
    src: SRC_OPAQUE, bg: { mode: "color", color: "#103050" }, fontColor: "#ff3b30",
    fontFamily: "PingFang SC", scaled: true, added: true
  },
  {
    id: "allOn", label: "全开：不透明源包 + 渐变背景 + 字体替换 + 显式颜色 + 缩放 + 新增 + 烘焙关",
    src: SRC_OPAQUE, bg: { mode: "gradient", from: "#101828", to: "#2b6cff", angle: 90 }, fontColor: "#ff3b30",
    fontFamily: "PingFang SC", scaled: true, added: true, bakeOff: true
  }
];
const only = process.argv[2];
const todos = only ? COMBOS.filter((c) => c.id === only) : COMBOS;

/* ---------------- 逐组合跑 ---------------- */
const rows = [];
const pageErrors = [];
for (const combo of todos) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1500, height: 1000, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => pageErrors.push(combo.id + ": " + e.message));
  await page.goto(fileUrl(path.join(ROOT, "coros-face-studio.html")), { waitUntil: "load" });
  await (await page.$("#fileInput")).uploadFile(combo.src);
  await page.waitForFunction(() => !!window.CorosFaceStudio.state.scene, { timeout: 120000 });
  await new Promise((r) => setTimeout(r, 500));

  // 注入状态（等于在界面上做同样的事，但对矩阵来说更省事、更可重复）
  const setup = await page.evaluate(async (c) => {
    const S = window.CorosFaceStudio.state;
    const log = [];
    if (c.bg) {
      if (c.bg.mode === "image" && c.bg.image === "make") {
        const cv = document.createElement("canvas"); cv.width = 240; cv.height = 240;
        const ctx = cv.getContext("2d");
        const g = ctx.createLinearGradient(0, 0, 240, 240);
        g.addColorStop(0, "#ff8a00"); g.addColorStop(1, "#e52e71");
        ctx.fillStyle = g; ctx.fillRect(0, 0, 240, 240);
        ctx.fillStyle = "#1b1b2f"; ctx.fillRect(40, 40, 160, 160);
        S.bg = Object.assign({}, S.bg, { mode: "image", image: cv.toDataURL("image/png"), name: "matrix.png" });
        window.CorosFaceStudio.state.bgImage = null;
        await new Promise((res) => {
          const img = new Image();
          img.onload = () => { S.bgImage = img; res(); };
          img.onerror = () => res();
          img.src = S.bg.image;
        });
        log.push("bgImage natural=" + (S.bgImage ? S.bgImage.naturalWidth + "x" + S.bgImage.naturalHeight : "-"));
      } else {
        S.bg = Object.assign({}, S.bg, c.bg);
        log.push("bg=" + S.bg.mode);
      }
    }
    const fontEls = S.scene.elements.filter((e) => e.font && e.font.folder);
    if (c.fontColor) {
      fontEls.forEach((e) => { S.styleOverrides[e.id] = Object.assign({}, S.styleOverrides[e.id], { color: c.fontColor }); });
      log.push("显式颜色 " + fontEls.length + " 个字体元素");
    }
    if (c.fontFamily) {
      fontEls.forEach((e) => { S.styleOverrides[e.id] = Object.assign({}, S.styleOverrides[e.id], { fontFamily: c.fontFamily }); });
      log.push("字体替换 " + fontEls.length + " 个元素 → " + c.fontFamily);
    }
    if (c.scaled) {
      const sec = S.scene.elements.filter((e) => e.kind === "timeDigit" && e.partId === "seconds");
      sec.forEach((e) => { S.styleOverrides[e.id] = Object.assign({}, S.styleOverrides[e.id], { scale: 2 }); });
      const day = S.scene.element("dateDay");
      if (day) S.styleOverrides["dateDay"] = Object.assign({}, S.styleOverrides["dateDay"], { scale: 1.3 });
      log.push("缩放：秒 " + sec.length + " 个 ×2" + (day ? " + dateDay ×1.3" : ""));
    }
    if (c.added) {
      const btn = document.querySelector('#listWrap .row.off button[data-act="enable"]');
      if (btn) { const nm = btn.closest(".row").querySelector(".rLabel").textContent; btn.click(); log.push("新增：" + nm); }
    }
    if (c.bakeOff) { S.bakeFontScale = false; log.push("bakeFontScale=off"); }
    window.CorosFaceStudio.render();
    await new Promise((r) => setTimeout(r, c.added ? 1500 : 200));
    return log;
  }, combo);

  const info = await page.evaluate(async () => {
    const S = window.CorosFaceStudio.state;
    return { tree: S.tree, zoom: S.zoom, bg: (S.bg || {}).mode, bake: S.bakeFontScale !== false,
             verifySize: (window.CorosFaceStudio.state.__verifySizeHint || null) };
  });

  await page.evaluate(() => window.CorosFaceStudio.openExportDialog());
  await page.waitForFunction(() => !!document.getElementById("exRun"), { timeout: 120000 });
  await new Promise((r) => setTimeout(r, 300));
  await page.evaluate(() => document.getElementById("exRun").click());
  await page.waitForFunction(() => {
    const c = window.CorosFaceStudio.state.exportCtx;
    return !!(c && c.verify) && !c.busy;
  }, { timeout: 300000 });
  await new Promise((r) => setTimeout(r, 400));

  const res = await page.evaluate(() => {
    const c = window.CorosFaceStudio.state.exportCtx;
    const v = c.verify;
    return {
      ok: v.ok, summary: v.summary, gate: v.gate,
      planChips: (c.input.plan.patched || []).map((p) => ({
        dir: p.dir, keys: p.stats.keyCount, geo: p.stats.geometry, color: p.stats.color,
        hidden: p.stats.hidden, baked: p.stats.baked, bg: !!p.stats.background, conflicts: p.stats.conflicts
      })),
      trees: v.trees.map((t) => ({
        dir: t.dir, iou: t.iou, match: t.match, match1: t.match1, match8: t.match8,
        pass: t.pass, failed: t.failedKeys, verdict: t.verdict,
        worstEl: t.worstElementDelta, diff: t.diffStats
      }))
    };
  });
  const EXPORT_VERIFY_SIZE = await page.evaluate(() => {
    // 校验尺寸：基准画布尺寸 vs 各树场景尺寸
    const c = window.CorosFaceStudio.state.exportCtx;
    const out = {};
    Object.keys(c.verify.images).forEach((d) => {
      const b = c.verify.images[d].before;
      const sc = c.input.scenes[d];
      out[d] = { beforeCanvas: [b.width, b.height], scene: sc ? [sc.width, sc.height] : null };
    });
    return out;
  });

  rows.push({ combo: combo.id, label: combo.label, setup, info, res, sizes: EXPORT_VERIFY_SIZE });

  // 没通过的组合：落一份诊断包（走产品里的那个按钮同一条路）
  if (!res.ok) {
    const diag = await page.evaluate(async () => {
      const d = await window.CorosFaceStudio.buildVerifyDiagnostics();
      if (!d) return null;
      let bin = "";
      const u8 = new Uint8Array(d.bytes);
      for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
      return { fileName: d.fileName, files: d.files, b64: btoa(bin) };
    });
    if (diag) {
      const outPath = path.join(DIAG, combo.id + "-" + diag.fileName);
      fs.writeFileSync(outPath, Buffer.from(diag.b64, "base64"));
      console.log("\n[" + combo.id + "] 未通过 → 诊断包 " + outPath + "（" + diag.files.length + " 个文件）");
      console.log("   " + diag.files.join("\n   "));
      const shot = await page.screenshot({ encoding: "base64" });
      fs.writeFileSync(path.join(DIAG, combo.id + "-dialog.png"), Buffer.from(shot, "base64"));
    }
  }

  console.log("\n=== " + combo.id + " · " + combo.label);
  console.log("   准备：" + setup.join("；") + " | 树=" + info.tree + " bg=" + info.bg + " bake=" + info.bake);
  console.log("   判定：" + (res.ok ? "通过" : "未通过") + " · " + res.summary.slice(0, 150));
  res.trees.forEach((t) => {
    console.log("   " + t.dir.padEnd(18) + " IoU=" + t.iou.toFixed(4)
      + "  逐像素(±8)=" + (t.match8 * 100).toFixed(2) + "%  逐像素(=0)=" + (t.match * 100).toFixed(2) + "%"
      + "  最大元素偏差=" + t.worstEl.toFixed(2) + "px  " + (t.pass ? "通过" : "未通过[" + t.failed.join(",") + "]"));
  });
  await page.close();
}

await browser.close();

/* ---------------- 汇总表 ---------------- */
console.log("\n================ 矩阵汇总（逐棵树的逐像素一致率 ±8/255，阈值 99.5%） ================");
const heads = rows.length ? rows[0].res.trees.map((t) => t.dir.replace(/^watchface_/, "").replace(/x240|x260|x280|x800$/, "")) : [];
console.log([("组合").padEnd(14)].concat(heads.map((h) => h.padStart(9))).join(" ") + "   判定   栽在哪条");
rows.forEach((r) => {
  const cells = r.res.trees.map((t) => ((t.match8 * 100).toFixed(2) + "%").padStart(9));
  const bad = r.res.ok ? "—" : (r.res.failedCriteria || []).map((f) => f.key).join(",") || "?";
  console.log([r.combo.padEnd(14)].concat(cells).join(" ") + "   " + (r.res.ok ? "通过 " : "未通过") + "  " + bad);
});
const low = [];
rows.forEach((r) => r.res.trees.forEach((t) => { if (t.match8 < 0.995) low.push(r.combo + " / " + t.dir + " = " + (t.match8 * 100).toFixed(2) + "%"); }));
console.log("\n低于 99.5% 的格子：" + (low.length ? "\n  " + low.join("\n  ") : "无"));
console.log("\n校验尺寸（基准画布 vs 各树场景）：" + JSON.stringify(rows[0] ? rows[0].sizes : {}));
const allZero = rows.every((r) => Object.keys(r.sizes).every((d) => r.sizes[d].beforeCanvas[0] === r.sizes[d].scene[0] && r.sizes[d].beforeCanvas[1] === r.sizes[d].scene[1]));
console.log("基准画布尺寸 == 各树自身尺寸：" + (allZero ? "全部一致（EXPORT_VERIFY_SIZE = 0，导出侧按同一画布尺寸缩放）" : "有不一致！"));
console.log("页面错误：" + (pageErrors.length ? pageErrors.join(" | ") : "0 errors"));
fs.writeFileSync(path.join(OUT, "verifymatrix-results.json"), JSON.stringify(rows, null, 2));
wd.done(0);

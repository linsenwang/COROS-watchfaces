/*
 * scalebake.mjs — 字号（scale ≠ 1）的导出验证：放大烘焙 vs 安全模式。
 *
 * 核心交付：scale ≠ 1 时必须能烘进字形贴图并同步改布局，导出后回读重渲染与预览一致
 * （IoU ≥ 0.97）。三件事必须一起做对，否则固件会摆错：
 *   1. 字形 PNG 按 cell×scale 取整放大（同文件夹、同文件名）
 *   2. rect 类元素 W/H 围绕原中心放大
 *   3. 绝对定位的高低位字形按整组重排（组心不动）+ 自动对齐时间的「1」步进同倍数
 *
 * 用例：
 *   A. 用户的 CorosLink 工程（时间 2×、电量/卡路里 1.3×）→ 放大烘焙
 *   B. 同一个设计 → 安全模式（按 1× 烘焙、布局一点不动）
 *   C. 原表盘 + autoTime 字号 1.6×（覆盖自动对齐时间那条路径与 digit_one 键）
 *
 * Usage: node scalebake.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { installWatchdog } from "./watchdog.mjs";
import { pageZipGate } from "./zipgate.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.join(__dirname, "out", "scalebake");
const SHOTS = path.join(__dirname, "out", "studio");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BUNDLE = path.join(__dirname, "fixtures", "local", "LOWER DOWN.zip");
const LOWER = path.join(ROOT, "LOWER DOWN-1e23bb3a.zip");
const FREEZE = { hour: 8, minute: 35, second: 48, weekdayIndex: 1, month: 9, day: 8 };
const IOU_BAR = 0.97;

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });

const wd = installWatchdog(330, "scalebake.mjs");
const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail != null ? "   " + detail : ""}`);
}
const fileUrl = (p) => "file://" + p.split("/").map(encodeURIComponent).join("/");
const unzip = (args) => execFileSync("/usr/bin/unzip", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

/* ---------------------------------------------------- zip / png 读取（独立于被测代码） */
function zipEntries(filePath) {
  const buf = fs.readFileSync(filePath);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("not a zip: " + filePath);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const out = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const flags = buf.readUInt16LE(p + 8);
    const rawName = buf.subarray(p + 46, p + 46 + nameLen);
    const name = flags & 0x800 ? rawName.toString("utf8") : rawName.toString("latin1");
    const lnLen = buf.readUInt16LE(localOffset + 26);
    const leLen = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + lnLen + leLen;
    const payload = buf.subarray(start, start + compSize);
    out.set(name, method === 8 ? zlib.inflateRawSync(payload) : Buffer.from(payload));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
/** PNG 的 IHDR 尺寸（用来独立验证烘焙后的字形格子）。 */
function pngSize(bytes) {
  if (!bytes || bytes.length < 24 || bytes[0] !== 0x89) return null;
  return { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) };
}
/** 从 zip 里读某个 config 的键值。 */
function cfgOf(zipFile, entry, key) {
  const text = execFileSync("/usr/bin/unzip", ["-p", zipFile, entry], { maxBuffer: 32 * 1024 * 1024 }).toString("binary");
  const m = new RegExp("\\[" + key + "\\][ \\t]*=[ \\t]*([^\\r\\n]*)").exec(text);
  return m ? m[1].trim() : null;
}
const posOf = (s) => { const m = /^\{(-?\d+),(-?\d+)\}$/.exec(String(s || "")); return m ? { x: +m[1], y: +m[2] } : null; };
const rectOf = (s) => { const m = /^\{(-?\d+),(-?\d+),(-?\d+),(-?\d+)/.exec(String(s || "")); return m ? { x0: +m[1], y0: +m[2], x1: +m[3], y1: +m[4] } : null; };

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ["--allow-file-access-from-files", "--disable-web-security", "--no-sandbox", "--hide-scrollbars"]
});
const pageErrors = [];
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1500, height: 950, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => { pageErrors.push(e.message); console.log("  [pageerror]", e.message); });
  page.on("console", (m) => { const t = m.text(); if (/^\[导出/.test(t)) console.log("    " + t); else if (m.type() === "error") console.log("    [console.error]", t.slice(0, 200)); });
  const cdp = await page.createCDPSession();
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: OUT, eventsEnabled: true });

  for (const f of fs.readdirSync(OUT)) if (/\.zip$/.test(f)) { try { fs.unlinkSync(path.join(OUT, f)); } catch (e) { /* 忽略 */ } }

  const openStudio = async () => {
    await page.goto(fileUrl(path.join(ROOT, "coros-face-studio.html")), { waitUntil: "load" });
    await page.evaluate(()=>window.CorosFaceStudio.ready);
    await page.evaluate(() => document.getElementById("exportModal").classList.remove("on"));
  };
  const freezeClock = () => page.evaluate((t) => {
    const S = window.CorosFaceStudio.state;
    S.live = false; S.time = Object.assign({}, t); window.CorosFaceStudio.render();
  }, FREEZE);

  /** 打开导出对话框 → 导出 → 收包（按 mtime 认新产物）→ 返回 verify 与落盘路径。 */
  async function runExport(label, bake) {
    await page.evaluate((v) => { window.CorosFaceStudio.state.bakeFontScale = v; }, bake);
    await page.evaluate(() => document.getElementById("exportModal").classList.remove("on"));
    const t0 = Date.now();
    await page.evaluate(() => window.CorosFaceStudio.openExportDialog());
    await page.waitForFunction(() => !!window.CorosFaceStudio.state.exportCtx, { timeout: 180000 });
    const plan = await page.evaluate(() => {
      const c = window.CorosFaceStudio.state.exportCtx;
      return {
        bake: c.bakeScale, dropped: c.projectionDropped, notes: c.input.plan.notes,
        unexportable: c.input.plan.unexportable.map((u) => u.elementId + "|" + u.feature),
        scaled: c.input.plan.scaledElements.map((x) => ({ id: x.elementId, scale: x.scale, cell: x.cell })),
        dialogText: document.getElementById("exportCard").textContent.replace(/\s+/g, " "),
        fonts: c.input.plan.patched.map((t) => ({ dir: t.dir, fonts: t.stats.fonts }))
      };
    });
    await page.screenshot({ path: path.join(SHOTS, label + "-dialog.png") });
    await page.evaluate(() => document.getElementById("exRun").click());
    await page.waitForFunction(() => {
      const c = window.CorosFaceStudio.state.exportCtx;
      return c && c.verify && !c.busy;
    }, { timeout: 300000 });
    const verify = await page.evaluate(() => {
      const c = window.CorosFaceStudio.state.exportCtx;
      return {
        ok: c.verify.ok, file: c.result.fileName, bytes: c.result.bytes.length,
        baked: c.result.report.baked.map((b) => ({ path: b.path, w: b.w, h: b.h })),
        trees: c.verify.trees.map((t) => ({ dir: t.dir, iou: t.iou, pass: t.pass, onlyBefore: t.onlyBefore,
          onlyAfter: t.onlyAfter, worst: t.worstElementDelta, worstEl: t.worstElement && t.worstElement.id,
          onlyInExport: t.elements.filter((e) => !e.before && e.after).map((e) => e.id) }))
      };
    });
    await page.evaluate(() => document.getElementById("exportModal").classList.remove("on"));
    let artefact = null;
    for (let i = 0; i < 80; i++) {
      const hit = fs.readdirSync(OUT).filter((f) => f.endsWith(".zip"));
      const fresh = hit.map((f) => path.join(OUT, f)).filter((p) => fs.statSync(p).mtimeMs >= t0);
      if (fresh.length) { artefact = fresh[0]; break; }
      await new Promise((r) => setTimeout(r, 250));
    }
    if (artefact) { const named = path.join(OUT, label + ".zip"); fs.renameSync(artefact, named); artefact = named; }
    // 门禁：只读导出包（config.txt + PNG）重渲染，不带任何设计侧状态
    const gate = artefact ? await page.evaluate(pageZipGate, { zipB64: fs.readFileSync(artefact).toString("base64") }) : null;
    return { plan, verify, artefact, gate };
  }

  /* ============ A. 用户的工程（时间 2× / 电量·卡路里 1.3×）放大烘焙 ============ */
  console.log("\n=== A. CorosLink 工程导入后 · 放大烘焙 ===");
  await openStudio();
  await (await page.$("#projInput")).uploadFile(BUNDLE);
  await page.waitForFunction(() => !!window.CorosFaceStudio.state.importCtx, { timeout: 180000 });
  await page.evaluate(() => document.getElementById("imRun").click());
  await page.waitForFunction(() => !document.getElementById("loader").classList.contains("on"), { timeout: 300000 });
  await new Promise((r) => setTimeout(r, 1200));
  await freezeClock();
  await (await page.$("#face")).screenshot({ path: path.join(SHOTS, "2c-scalebake-preview-face.png") });

  // 预览侧的独立期望值来源：未放大的 rect / 位置 / 组心
  const before = await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    const sc = S.getScene();
    const ov = S.state.styleOverrides;
    const CW2 = window.CorosWatchface;
    const groups = CW2.fixedGlyphGroups(sc.elements, ov);
    const out = { rects: {}, poss: {}, groups: groups, glyph: {}, tree: S.state.tree };
    ["metric:battery", "metric:calories"].forEach((id) => {
      const el = sc.element(id); if (!el) return;
      out.rects[id] = { key: el.rectKeys[0], value: sc.config.get(el.rectKeys[0]), bounds: JSON.parse(JSON.stringify(el.bounds)) };
    });
    ["timeDigit:hours.high", "timeDigit:hours.low", "timeDigit:minutes.high", "timeDigit:minutes.low"].forEach((id) => {
      const el = sc.element(id); if (!el) return;
      out.poss[id] = { key: el.posKeys[0], value: sc.config.get(el.posKeys[0]), bounds: JSON.parse(JSON.stringify(el.bounds)) };
      out.glyph[id] = { scale: (ov[id] || {}).scale, partId: el.partId };
    });
    return out;
  });
  const rectA = await runExport("2c-scalebake-on", true);
  // 导出前后画布对照（800 树）：给人工核对用
  const pair = await page.evaluate(() => {
    const c = window.CorosFaceStudio.state.exportCtx;
    const im = c.verify.images["watchface_800x800"];
    return im ? { before: im.before.toDataURL("image/png"), after: im.canvas.toDataURL("image/png") } : null;
  });
  if (pair) {
    fs.writeFileSync(path.join(OUT, "scalebake-on-before.png"), Buffer.from(pair.before.split(",")[1], "base64"));
    fs.writeFileSync(path.join(OUT, "scalebake-on-after.png"), Buffer.from(pair.after.split(",")[1], "base64"));
    console.log("      导出前后画布：out/export/scalebake-on-before.png / scalebake-on-after.png");
  }
  console.log("      逐树 IoU：" + rectA.verify.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}`).join("  "));
  check("放大烘焙：导出后回读重渲染与预览一致（每棵树 IoU ≥ 0.97）",
    rectA.verify.ok && rectA.verify.trees.length === 4 && rectA.verify.trees.every((t) => t.iou >= IOU_BAR),
    rectA.verify.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}`).join(", "));
  if (rectA.gate) {
    console.log("      只读导出包：" + rectA.gate.trees.map((t) => `${t.dir} IoU=${t.iou != null ? t.iou.toFixed(4) : "?"} 逐像素=${t.match != null ? (t.match * 100).toFixed(2) + "%" : "?"}`).join("  "));
    rectA.gate.trees.forEach((t) => console.log(`        ${t.dir}: format=${JSON.stringify(t.config.format)} time_hour_high_font=${JSON.stringify(t.config.hourHighFont)} pos=${JSON.stringify(t.config.hourHighPos)}`));
  }
  check("**门禁**：只看导出包（不传 styleOverrides/字体/缩放/可见性）逐树 IoU ≥ 0.97 且逐像素一致率 ≥ 99.5%",
    !!rectA.gate && rectA.gate.trees.length === 4 && rectA.gate.trees.every((t) => t.iou != null && t.iou >= IOU_BAR && (!rectA.gate.hasBackground || t.match8 >= 0.995)),
    rectA.gate ? rectA.gate.trees.map((t) => `${t.dir}=${t.iou != null ? t.iou.toFixed(4) : "?"}/${t.match != null ? (t.match * 100).toFixed(2) + "%" : "?"}`).join(", ") : "(没跑)");
  check("**门禁**：每棵树都真的切到分开的时分（format=0 + time_hour_*_font/_pos 非空）",
    !!rectA.gate && rectA.gate.trees.every((t) => t.config.format === "0" && (t.config.hourHighFont || "").trim() !== "" && /^\{/.test(t.config.hourHighPos || "")),
    rectA.gate ? rectA.gate.trees.map((t) => `${t.dir}:${JSON.stringify(t.config.format)}/${JSON.stringify(t.config.hourHighFont)}`).join("  ") : "(没跑)");
  check("**门禁**：每棵树都建出了独立的时分字形元素（timeDigit:hours.high / minutes.high）",
    !!rectA.gate && rectA.gate.trees.every((t) => (t.elements || []).indexOf("timeDigit:hours.high") >= 0 && (t.elements || []).indexOf("timeDigit:minutes.high") >= 0),
    rectA.gate ? rectA.gate.trees.map((t) => `${t.dir}:${(t.elements || []).filter((x) => /hours|minutes/.test(x)).length} 个`).join("  ") : "(没跑)");
  check("放大烘焙：没有元素只在导出侧出现 / 没有元素丢失",
    rectA.verify.trees.every((t) => t.onlyInExport.length === 0), rectA.verify.trees.map((t) => `${t.dir}:${t.onlyInExport.join(",") || "无"}`).join("  "));
  check("对话框说明了当前用的是放大烘焙（并讲清固件按 PNG 尺寸排布、格子与布局一起改）",
    /放大烘焙/.test(rectA.plan.dialogText) && /固件是按每个字形 PNG 的尺寸排布的/.test(rectA.plan.dialogText),
    (rectA.plan.dialogText.match(/当前：[^。]*。[^。]*。/) || [""])[0].slice(0, 90));
  check("字号缩放和日期分隔符均可导出",
    !rectA.plan.unexportable.length && rectA.plan.notes.some(n=>n.includes("已移除日期分隔符贴图")),
    JSON.stringify(rectA.plan.unexportable));
  check("说明里点名了放大烘焙的三件事（格子 + rect + 绝对定位组 + digit_one）",
    rectA.plan.notes.some((n) => /放大烘焙/.test(n) && /rect 的 W\/H/.test(n) && /绝对定位/.test(n) && /「1」步进/.test(n)),
    rectA.plan.notes.filter((n) => /放大烘焙/.test(n)).map((n) => n.slice(0, 120)).join(" | "));

  const exp = rectA.artifact;   // 占位（下面用 rectA.artefact）
  check("导出包落盘", !!rectA.artefact, rectA.artefact || "(未找到)");
  if (rectA.artefact) {
    const zip = rectA.artefact;
    // 1) 字形 PNG：同一文件夹、同一文件名，只是尺寸按倍数取整放大
    const orig = zipEntries(LOWER);
    const made = zipEntries(zip);
    const origCell800 = pngSize(orig.get("watchface_800x800/28x47/00.png"));
    const bakedCell800 = pngSize(made.get("watchface_800x800/28x47/00.png"));
    const origM800 = pngSize(orig.get("watchface_800x800/11x20/00.png"));
    const bakedM800 = pngSize(made.get("watchface_800x800/11x20/00.png"));
    const origM240 = pngSize(orig.get("watchface_240x240/11x20/00.png"));
    const bakedM240 = pngSize(made.get("watchface_240x240/11x20/00.png"));
    console.log(`      800 28x47：${origCell800.w}×${origCell800.h} → ${bakedCell800.w}×${bakedCell800.h}（期望 ×2 = ${Math.round(origCell800.w * 2)}×${Math.round(origCell800.h * 2)}）`);
    console.log(`      800 11x20：${origM800.w}×${origM800.h} → ${bakedM800.w}×${bakedM800.h}（期望 ×1.3 = ${Math.round(origM800.w * 1.3)}×${Math.round(origM800.h * 1.3)}）`);
    console.log(`      240 11x20：${origM240.w}×${origM240.h} → ${bakedM240.w}×${bakedM240.h}（期望 ×1.3 = ${Math.round(origM240.w * 1.3)}×${Math.round(origM240.h * 1.3)}）`);
    check("时间字形格子按 ×2 取整放大（同文件夹、同文件名）",
      bakedCell800.w === Math.round(origCell800.w * 2) && bakedCell800.h === Math.round(origCell800.h * 2)
        && !!made.get("watchface_800x800/28x47/00.png") && made.get("watchface_800x800/28x47/").length === orig.get("watchface_800x800/28x47/").length,
      `${origCell800.w}×${origCell800.h} → ${bakedCell800.w}×${bakedCell800.h}`);
    check("数值字形格子按 ×1.3 取整放大（800 与 240 各自尺寸）",
      bakedM800.w === Math.round(origM800.w * 1.3) && bakedM800.h === Math.round(origM800.h * 1.3)
        && bakedM240.w === Math.round(origM240.w * 1.3) && bakedM240.h === Math.round(origM240.h * 1.3),
      `800 ${origM800.w}×${origM800.h}→${bakedM800.w}×${bakedM800.h}；240 ${origM240.w}×${origM240.h}→${bakedM240.w}×${bakedM240.h}`);

    // 2) rect 类：W/H 围绕原中心放大（独立算）
    const b = before.rects["metric:battery"];
    const gotRect = rectOf(cfgOf(zip, "watchface_800x800/config.txt", b.key));
    const scal = Math.min(...Object.keys(before.glyph).map((k) => before.glyph[k].scale || 1));
    const bw = b.bounds.w, bh = b.bounds.h, scl = before.glyph["timeDigit:hours.high"].scale ? 1.3 : 1.3;
    const w2 = Math.round(bw * 1.3), h2 = Math.round(bh * 1.3);
    const cx = b.bounds.x + bw / 2, cy = b.bounds.y + bh / 2;
    console.log(`      电量 rect：${b.value} → ${cfgOf(zip, "watchface_800x800/config.txt", b.key)}（期望中心 ${cx},${cy} 尺寸 ≈${w2}×${h2}）`);
    check("数值 rect 的 W/H 放大 ×1.3（±1px）且中心落在同一像素上",
      gotRect && Math.abs((gotRect.x0 + gotRect.x1) / 2 - cx) < 1e-9 && Math.abs((gotRect.y0 + gotRect.y1) / 2 - cy) < 1e-9
        && Math.abs((gotRect.x1 - gotRect.x0) - w2) <= 1 && Math.abs((gotRect.y1 - gotRect.y0) - h2) <= 1,
      JSON.stringify(gotRect) + ` vs 中心 ${cx},${cy} 尺寸 ${w2}×${h2}`);
    const kcalBefore = before.rects["metric:calories"];
    const gotKcal = rectOf(cfgOf(zip, "watchface_800x800/config.txt", kcalBefore.key));
    const kcx = kcalBefore.bounds.x + kcalBefore.bounds.w / 2, kcy = kcalBefore.bounds.y + kcalBefore.bounds.h / 2;
    const kw = Math.round(kcalBefore.bounds.w * 1.3), kh = Math.round(kcalBefore.bounds.h * 1.3);
    check("卡路里 rect 同样放大且中心落在同一像素上",
      gotKcal && Math.abs((gotKcal.x0 + gotKcal.x1) / 2 - kcx) < 1e-9 && Math.abs((gotKcal.y0 + gotKcal.y1) / 2 - kcy) < 1e-9
        && Math.abs((gotKcal.x1 - gotKcal.x0) - kw) <= 1 && Math.abs((gotKcal.y1 - gotKcal.y0) - kh) <= 1,
      JSON.stringify(gotKcal));

    // 3) 绝对定位字形：整串（时/分四字 + 冒号）绕**整串中心**展开（测试侧独立实现）
    const gc = before.groups.timeRun;
    const hh = before.poss["timeDigit:hours.high"];
    const hl = before.poss["timeDigit:hours.low"];
    const mc = before.poss["timeDigit:minutes.high"];
    const wantOf = (p2) => ({ x: Math.round(p2.bounds.x + (gc.x - p2.bounds.x) * (1 - 2)),
                              y: Math.round(p2.bounds.y + (gc.y - p2.bounds.y) * (1 - 2)) });
    const gotPos = posOf(cfgOf(zip, "watchface_800x800/config.txt", hh.key));
    const gotLow = posOf(cfgOf(zip, "watchface_800x800/config.txt", hl.key));
    const gotMin = posOf(cfgOf(zip, "watchface_800x800/config.txt", mc.key));
    console.log(`      时十位：${hh.value} → ${JSON.stringify(gotPos)}（期望 ${JSON.stringify(wantOf(hh))}）；时个位 → ${JSON.stringify(gotLow)}；分十位 → ${JSON.stringify(gotMin)}`);
    check("整串绕整串中心展开：四个位置都等于独立算出的值（组心不动）",
      gotPos && JSON.stringify(gotPos) === JSON.stringify(wantOf(hh))
        && JSON.stringify(gotLow) === JSON.stringify(wantOf(hl))
        && JSON.stringify(gotMin) === JSON.stringify(wantOf(mc)),
      `${JSON.stringify(gotPos)} vs ${JSON.stringify(wantOf(hh))}`);
    const cellW2 = Math.round(origCell800.w * 2);
    // 对内的间距 = 2×格子宽；时分之间那一段（冒号位置）= 2×原来的空隙
    const origGap = mc.bounds.x - (hl.bounds.x + hl.bounds.w);
    check("间距随整串等比放大：对内 = 2×格子宽，时分之间 = 2×原空隙（冒号有位置）",
      (gotLow.x - gotPos.x) === cellW2 && (gotMin.x - gotLow.x) === cellW2 + 2 * origGap
        && (before.poss["timeDigit:minutes.low"] ? (posOf(cfgOf(zip, "watchface_800x800/config.txt", before.poss["timeDigit:minutes.low"].key)).x - gotMin.x) === cellW2 : true),
      `对内 ${gotLow.x - gotPos.x} / ${before.poss["timeDigit:minutes.low"] ? posOf(cfgOf(zip, "watchface_800x800/config.txt", before.poss["timeDigit:minutes.low"].key)).x - gotMin.x : "?"}（格子 ${cellW2}），时分之间 ${gotMin.x - gotLow.x}（原空隙 ${origGap} → 2× ${2 * origGap}）`);
    // 冒号：位置由数字推出（不进 config），但尺寸必须跟着烘大
    const colonMade = pngSize(zipEntries(zip).get("watchface_800x800/icon/time_colon.png"));
    const colonOrig = pngSize(zipEntries(LOWER).get("watchface_800x800/icon/time_colon.png"));
    console.log(`      冒号图标：${colonOrig.w}×${colonOrig.h} → ${colonMade.w}×${colonMade.h}（期望 ×2）`);
    check("冒号图标跟着整串一起放大（否则 2× 数字旁边看不见它）",
      colonMade.w === Math.round(colonOrig.w * 2) && colonMade.h === Math.round(colonOrig.h * 2),
      `${colonOrig.w}×${colonOrig.h} → ${colonMade.w}×${colonMade.h}`);

    // 4) 控件槽：12 组自身键清空、共用原点保留
    const slotKeys = ["control_step_rect", "control_step_font", "control_step_icon", "control_step_icon_pos",
                      "control_kcal_rect", "control_hr_font", "control_battery_level_rect", "control_exercise_font",
                      "control_elevation_rect", "control_temperature_font", "control_floor_rect", "control_sunrise_font"];
    const slotVals = slotKeys.map((k) => [k, cfgOf(zip, "watchface_800x800/config.txt", k)]);
    const stillSet = slotVals.filter(([, v]) => v !== null && v !== "");
    console.log("      控件槽键：" + slotVals.slice(0, 5).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join("  "));
    check("隐藏控件槽：12 组数值自己的键全部清空，共用原点 rect_control1_pos 保留",
      stillSet.length === 0 && cfgOf(zip, "watchface_800x800/config.txt", "rect_control1_pos") === "{281,31}",
      stillSet.length ? "仍非空：" + JSON.stringify(stillSet) : `rect_control1_pos=${cfgOf(zip, "watchface_800x800/config.txt", "rect_control1_pos")}`);
    const t = (() => { try { return unzip(["-t", zip]); } catch (e) { return String(e.stdout || e.message); } })();
    check("unzip -t 无错误", /No errors detected/.test(t), t.trim().split("\n").pop().trim());

    console.log("\n      CorosLink 归档检查（字形格子变大后仍要被接受）：");
    let clOut = "";
    try {
      clOut = String(execFileSync(process.execPath, ["--experimental-transform-types","--import", "./cl-hooks.mjs", "coroslink-check.mjs", zip, LOWER],
        { cwd: __dirname, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
    } catch (e) { clOut = String(e.stdout || "") + String(e.stderr || e.message); }
    const shown = clOut.split("\n").filter((l) => !/MODULE_TYPELESS|Reparsing|To eliminate|trace-warnings/.test(l));
    console.log(shown.map((l) => "      " + l).join("\n"));
    check("放大烘焙后的包仍被 CorosLink 接受",
      (shown.join("\n").match(/CorosLink 接受：是/g) || []).length === 2,
      `${(shown.join("\n").match(/接受：是/g) || []).length}/2`);
    fs.writeFileSync(path.join(OUT, "scalebake-coroslink.txt"), shown.join("\n"));
  }

  /* ============ B. 同一个设计 · 安全模式 ============ */
  console.log("\n=== B. 同一个设计 · 安全模式（按 1× 烘焙、布局一点不动） ===");
  const rectB = await runExport("2c-scalebake-off", false);
  console.log("      逐树 IoU：" + rectB.verify.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}`).join("  "));
  if (rectB.gate) console.log("      只读导出包的逐树 IoU（安全模式）：" + rectB.gate.trees.map((t) => `${t.dir}=${t.iou != null ? t.iou.toFixed(4) : "?"}`).join("  "));
  check("**门禁**（安全模式）：只看导出包逐树 IoU ≥ 0.97 且逐像素 ≥ 99.5%",
    !!rectB.gate && rectB.gate.trees.length === 4 && rectB.gate.trees.every((t) => t.iou != null && t.iou >= IOU_BAR && (!rectB.gate.hasBackground || t.match8 >= 0.995)),
    rectB.gate ? rectB.gate.trees.map((t) => `${t.dir}=${t.iou != null ? t.iou.toFixed(4) : "?"}/${t.match != null ? (t.match * 100).toFixed(2) + "%" : "?"}`).join(", ") : "(没跑)");
  check("安全模式：导出后回读重渲染与预览一致（每棵树 IoU ≥ 0.97）",
    rectB.verify.ok && rectB.verify.trees.every((t) => t.iou >= IOU_BAR),
    rectB.verify.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}`).join(", "));
  check("安全模式：对话框写明当前是安全模式，且列出「字号缩放只留在预览里」",
    /安全模式/.test(rectB.plan.dialogText) && /字不会|数字会比预览小|只留在预览里/.test(rectB.plan.dialogText)
      && rectB.plan.notes.some((n) => /安全模式/.test(n)),
    rectB.plan.notes.filter((n) => /安全模式/.test(n)).map((n) => n.slice(0, 100)).join(" | "));
  check("安全模式：字号缩放被列为无法导出（逐元素）",
    rectB.plan.unexportable.filter((u) => /字号/.test(u)).length >= 4,
    `${rectB.plan.unexportable.filter((u) => /字号/.test(u)).length} 条`);
  if (rectB.artefact) {
    const zip = rectB.artefact;
    const orig = zipEntries(LOWER);
    const made = zipEntries(zip);
    const o28 = pngSize(orig.get("watchface_800x800/28x47/00.png"));
    const b28 = pngSize(made.get("watchface_800x800/28x47/00.png"));
    const o11 = pngSize(orig.get("watchface_800x800/11x20/00.png"));
    const b11 = pngSize(made.get("watchface_800x800/11x20/00.png"));
    check("安全模式：字形格子尺寸一个都没变（28x47 与 11x20）",
      b28.w === o28.w && b28.h === o28.h && b11.w === o11.w && b11.h === o11.h,
      `28x47 ${o28.w}×${o28.h}→${b28.w}×${b28.h}；11x20 ${o11.w}×${o11.h}→${b11.w}×${b11.h}`);
    const b = before.rects["metric:battery"];
    const got = cfgOf(zip, "watchface_800x800/config.txt", b.key);
    const gotPos = cfgOf(zip, "watchface_800x800/config.txt", before.poss["timeDigit:hours.high"].key);
    check("安全模式：rect 与绝对定位位置一点没动（与预览里的值逐字节相同）",
      got === b.value && gotPos === before.poss["timeDigit:hours.high"].value,
      `rect ${got} vs ${b.value}；pos ${gotPos} vs ${before.poss["timeDigit:hours.high"].value}`);
  }

  /* ============ C. 原表盘 + autoTime 1.6×（覆盖自动对齐时间与 digit_one） ============ */
  console.log("\n=== C. 原表盘 + 自动对齐时间字号 1.6×（digit_one 键） ===");
  await openStudio();
  await (await page.$("#fileInput")).uploadFile(LOWER);
  await page.waitForFunction(() => !!window.CorosFaceStudio.state.scene && !window.CorosFaceStudio.state.sample && !!window.CorosFaceStudio.state.scene.element("autoTime"), { timeout: 120000 });
  await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    Array.from(document.querySelectorAll("#treeChips .chip")).find((c) => c.title.indexOf("watchface_800x800") === 0).click();
  });
  await new Promise((r) => setTimeout(r, 800));
  const autoCtx = await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    const el = S.getScene().element("autoTime");
    return el ? { rect: S.getScene().config.get(el.rectKeys[0]), one: S.getScene().config.get("autoalign_time_digit_one_real_xsize") } : null;
  });
  await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    S.state.styleOverrides["autoTime"] = Object.assign({}, S.state.styleOverrides["autoTime"], { scale: 1.6 });
    S.render();
  });
  await freezeClock();
  check("原表盘 800 树有自动对齐时间元素（autoTime + digit_one）",
    !!autoCtx && !!autoCtx.rect && !!autoCtx.one, JSON.stringify(autoCtx));
  if (autoCtx) {
    const rectC = await runExport("2c-scalebake-auto", true);
    console.log("      逐树 IoU：" + rectC.verify.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}`).join("  "));
    // 这一支是「把整段 advance 按 rect 宽度拟合」的：rect 放大后两条边各自取整，
    // 画出来的整段与预览的偏差最小（见 buildScaleBakedTrees 里的 autoTime 分支）。
    const ious = rectC.verify.trees.map((t) => t.iou);
    console.log("      自动对齐时间这一支的逐树 IoU：" + rectC.verify.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}`).join("  "));
    if (rectC.gate) console.log("      只读导出包的逐树 IoU（autoTime 1.6×）：" + rectC.gate.trees.map((t) => `${t.dir}=${t.iou != null ? t.iou.toFixed(4) : "?"}`).join("  "));
    check("**门禁**（autoTime 1.6×）：只看导出包逐树 IoU ≥ 0.97",
      !!rectC.gate && rectC.gate.trees.length === 4 && rectC.gate.trees.every((t) => t.iou != null && t.iou >= IOU_BAR),
      rectC.gate ? rectC.gate.trees.map((t) => `${t.dir}=${t.iou != null ? t.iou.toFixed(4) : "?"}`).join(", ") : "(没跑)");
    check("自动对齐时间 1.6×：导出后回读重渲染与预览一致（每棵树 IoU ≥ 0.97）",
      rectC.verify.ok === true && ious.every((v) => v >= IOU_BAR),
      rectC.verify.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}`).join(", "));
    if (rectC.artefact) {
      const zip = rectC.artefact;
      const r0 = rectOf(autoCtx.rect);
      const got = rectOf(cfgOf(zip, "watchface_800x800/config.txt", "autoalign_time_rect"));
      const w0 = r0.x1 - r0.x0, h0 = r0.y1 - r0.y0;
      const cw = Math.round(w0 * 1.6), chh = Math.round(h0 * 1.6);
      const cx = (r0.x0 + r0.x1) / 2, cy = (r0.y0 + r0.y1) / 2;
      const one = cfgOf(zip, "watchface_800x800/config.txt", "autoalign_time_digit_one_real_xsize");
      console.log(`      autoalign_time_rect：${autoCtx.rect} → ${cfgOf(zip, "watchface_800x800/config.txt", "autoalign_time_rect")}`);
      console.log(`      digit_one_real_xsize：${autoCtx.one} → ${one}（期望 ${Math.round(Number(autoCtx.one) * 1.6)}）`);
      check("自动对齐 rect 围绕原中心放大 ×1.6（±1px，中心不移动）",
        got && Math.abs((got.x0 + got.x1) / 2 - cx) < 1e-9 && Math.abs((got.y0 + got.y1) / 2 - cy) < 1e-9
          && Math.abs((got.x1 - got.x0) - cw) <= 1 && Math.abs((got.y1 - got.y0) - chh) <= 1,
        JSON.stringify(got) + ` vs 中心 ${cx},${cy} 尺寸 ${cw}×${chh}`);
      check("「1」的步进 autoalign_time_digit_one_real_xsize 同倍数放大",
        String(one) === String(Math.round(Number(autoCtx.one) * 1.6)), `${autoCtx.one} → ${one}`);
      const orig = zipEntries(LOWER), made = zipEntries(zip);
      const o = pngSize(orig.get("watchface_800x800/28x47/00.png")), m2 = pngSize(made.get("watchface_800x800/28x47/00.png"));
      check("autoTime 字形格子放大 ×1.6（取整）",
        m2.w === Math.round(o.w * 1.6) && m2.h === Math.round(o.h * 1.6),
        `${o.w}×${o.h} → ${m2.w}×${m2.h}`);
    }
  }

  /* ============ D. 背景：渐变 / 图片 → 导出成 background.png ============ */
  console.log("\n=== D. 背景（两色渐变 / 导入图片）→ 导出按每棵树写 background.png ===");
  await openStudio();
  await (await page.$("#fileInput")).uploadFile(LOWER);
  await page.waitForFunction(() => !!window.CorosFaceStudio.state.scene && !window.CorosFaceStudio.state.sample && !!window.CorosFaceStudio.state.scene.element("autoTime"), { timeout: 120000 });
  await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    Array.from(document.querySelectorAll("#treeChips .chip")).find((c) => c.title.indexOf("watchface_800x800") === 0).click();
    // 生成一张 8×8 的四色图当"导入图片"
    const c = document.createElement("canvas"); c.width = 8; c.height = 8;
    const g = c.getContext("2d");
    const cols = ["#ff0000", "#00ff00", "#0000ff", "#ffff00"];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { g.fillStyle = cols[(y < 4 ? 0 : 2) + (x < 4 ? 0 : 1)]; g.fillRect(x, y, 1, 1); }
    S.state.bg = { mode: "gradient", color: "#000000", from: "#0b1020", to: "#2b6cff", angle: 120, image: c.toDataURL("image/png"), name: "生成的四色图" };
    S.render();
  });
  await new Promise((r) => setTimeout(r, 600));
  await freezeClock();
  const rectD = await runExport("2c-bg-gradient", true);
  console.log("      逐树 IoU：" + rectD.verify.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}`).join("  "));
  check("背景渐变：导出后回读重渲染与预览一致（每棵树 IoU ≥ 0.97）",
    rectD.verify.ok === true && rectD.verify.trees.every((t) => t.iou >= IOU_BAR),
    rectD.verify.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}`).join(", "));
  check("**门禁**（背景渐变）：只看导出包逐树 IoU ≥ 0.97 且逐像素 ≥ 99.5%",
    !!rectD.gate && rectD.gate.hasBackground && rectD.gate.trees.every((t) => t.iou >= IOU_BAR && t.match8 >= 0.995),
    rectD.gate ? rectD.gate.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}/${(t.match8 * 100).toFixed(2)}%`).join(", ") : "(没跑)");
  if (rectD.artefact) {
    const zip = rectD.artefact;
    const made = zipEntries(zip);
    const bg800 = pngSize(made.get("watchface_800x800/background.png"));
    const bg240 = pngSize(made.get("watchface_240x240/background.png"));
    check("背景按每棵树的尺寸写回各自的 background.png（800→800²，240→240²）",
      bg800 && bg800.w === 800 && bg800.h === 800 && bg240 && bg240.w === 240 && bg240.h === 240,
      `800 ${bg800 && bg800.w}×${bg800 && bg800.h}；240 ${bg240 && bg240.w}×${bg240 && bg240.h}`);
    // 渐变：对角两点颜色应该不同（确实被渲染进去了，不是空白图）
    const px = await page.evaluate(async () => {
      const S = window.CorosFaceStudio.state.exportCtx;
      const im = S.verify.images["watchface_800x800"].canvas;
      const g = im.getContext("2d", { willReadFrequently: true });
      const at = (x, y) => { const d = g.getImageData(x, y, 1, 1).data; return [d[0], d[1], d[2]]; };
      return { a: at(30, 30), b: at(770, 770), c: at(400, 400) };
    });
    console.log("      导出画布取样：左上 " + JSON.stringify(px.a) + "  中心 " + JSON.stringify(px.c) + "  右下 " + JSON.stringify(px.b));
    check("渐变真的被渲染进导出包（对角两点颜色不同且都是蓝紫系）",
      px.a.join(",") !== px.b.join(",") && px.b[2] > px.a[2] && px.b[2] > 120, JSON.stringify(px));
    // 图片模式
    const imgMode = await page.evaluate(async () => {
      const S = window.CorosFaceStudio;
      S.state.bg = Object.assign({}, S.state.bg, { mode: "image" });
      S.loadBgImage();
      window.CorosFaceStudio.render();
      return true;
    });
    await page.waitForFunction(()=>!!CorosFaceStudio.state.bgImage);
    const rectE = await runExport("2c-bg-image", true);
    console.log("      图片模式逐树 IoU：" + rectE.verify.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}`).join("  "));
    check("背景图片：导出后回读重渲染与预览一致（每棵树 IoU ≥ 0.97）",
      imgMode && rectE.verify.ok === true && rectE.verify.trees.every((t) => t.iou >= IOU_BAR),
      rectE.verify.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}`).join(", "));
    check("**门禁**（背景图片）：只看导出包逐树 IoU ≥ 0.97 且逐像素 ≥ 99.5%",
      !!rectE.gate && rectE.gate.hasBackground && rectE.gate.trees.every((t) => t.iou >= IOU_BAR && t.match8 >= 0.995),
      rectE.gate ? rectE.gate.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}/${(t.match8 * 100).toFixed(2)}%`).join(", ") : "(没跑)");
  }

  check("整个过程无未捕获的页面错误", pageErrors.length === 0, pageErrors.join(" | ") || "0 errors");
} finally {
  await wd.close(browser);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n===== ${results.length - failed.length}/${results.length} 项通过 · 用时 ${wd.elapsed().toFixed(1)}s =====`);
if (failed.length) {
  console.log("失败项：");
  failed.forEach((f) => console.log("  - " + f.name + "   " + (f.detail || "")));
}
wd.done(failed.length ? 1 : 0);
fs.writeFileSync(path.join(OUT, "scalebake-results.txt"),
  results.map((r) => `${r.ok ? "PASS" : "FAIL"}\t${r.name}\t${r.detail || ""}`).join("\n") + "\n");

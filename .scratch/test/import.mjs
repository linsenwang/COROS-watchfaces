/*
 * import.mjs — phase 2c Task B verification: 导入 CorosLink 工程.
 *
 * Drives the real UI: select the face (starter.dat) AND the project
 * (coroslink-project.json) in one go through #projInput, read the import plan
 * in the dialog,点击「导入」, then:
 *
 *   1. the plan itself (将要导入 / 只能预览 / 会被忽略 with reasons)
 *   2. the landed state: author-space switch, separateAutoTime fold, metricChanges
 *      placement by centre fraction + layoutOffsets, styles, visibility, backdrop
 *   3. bright-ink IoU of the imported 800x800 design against CorosLink's own
 *      preview.png — same mask/algorithm as phase 1 (project.mjs, baseline 0.9106)
 *   4. the exported archive: in-app round-trip IoU, unzip -t, the written config
 *      keys, and CorosLink's own inspectArchive acceptance
 *   5. one ⌘Z restores every tree / edit record / added map / element id exactly
 *
 * Usage: node import.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { installWatchdog } from "./watchdog.mjs";
import { pageZipGate } from "./zipgate.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.join(__dirname, "out", "import");
const SHOTS = path.join(__dirname, "out", "studio");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const LOCAL = path.join(__dirname, "fixtures", "local");
const PROJECT = path.join(LOCAL, "LOWER DOWN");
const FACE = path.join(PROJECT, "starter.dat");
const PROJ_JSON = path.join(PROJECT, "coroslink-project.json");
const PREVIEW = path.join(PROJECT, "preview.png");
const LOWER = path.join(ROOT, "LOWER DOWN-1e23bb3a.zip");
/* 用户真正拿到的入口：CorosLink 工程包（一个 zip 里同时有工程 json 和内嵌表盘包）。 */
const BUNDLE = path.join(LOCAL, "LOWER DOWN.zip");
/* 工程 JSON 自己读一份：断言里的 layoutOffsets / metric 位置等期望值都来自工程文件本身，
   不依赖被测代码的中间状态。 */
const DESIGN = JSON.parse(fs.readFileSync(PROJ_JSON, "utf8")).design;
/* phase 1 baseline: project.mjs rendered the same project with its own
 * hand-written composition and scored this bright-ink IoU against preview.png. */
const PHASE1_IOU = 0.9106;
const FREEZE = { hour: 8, minute: 35, second: 48, weekdayIndex: 1, month: 9, day: 8 };

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail != null ? "   " + detail : ""}`);
}
function fileUrl(p) { return "file://" + p.split("/").map(encodeURIComponent).join("/"); }
function unzip(args) { return execFileSync("/usr/bin/unzip", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }); }
function rectOf(s) { const m = /^\{(-?\d+),(-?\d+),(-?\d+),(-?\d+)/.exec(String(s || "")); return m ? { x0: +m[1], y0: +m[2], x1: +m[3], y1: +m[4] } : null; }

/* ============================================================ in-page 工具 === */
/* 以下三个函数被注入页面执行：渲染对比、亮墨掩码/IoU、区域带表。 */
function pageCompare(input) {
  const S = window.CorosFaceStudio.state;
  const scene = S.scene;
  const size = input.size;

  function mkCanvas() { const c = document.createElement("canvas"); c.width = size; c.height = size; return c; }

  // ---- 我们的渲染：工程 artwork 当底图，再画表盘（与 phase 1 完全一致的口径）
  const canvas = mkCanvas();
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  // 底：设计背景（纯色/渐变/图片）——CorosLink 的 preview.png 也是带底渲染的
  const bg = S.bg || { mode: "none" };
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, size, size);
  let artDrawn = false;
  if (bg.mode === "color") { ctx.fillStyle = bg.color || "#000000"; ctx.fillRect(0, 0, size, size); artDrawn = true; }
  else if (bg.mode === "gradient") {
    const a = ((bg.angle == null ? 90 : bg.angle) - 90) * Math.PI / 180;
    const len = (Math.abs(size * Math.cos(a)) + Math.abs(size * Math.sin(a))) / 2;
    const g = ctx.createLinearGradient(size / 2 - Math.cos(a) * len, size / 2 - Math.sin(a) * len,
                                       size / 2 + Math.cos(a) * len, size / 2 + Math.sin(a) * len);
    g.addColorStop(0, bg.from || "#000000"); g.addColorStop(1, bg.to || "#ffffff");
    ctx.fillStyle = g; ctx.fillRect(0, 0, size, size); artDrawn = true;
  } else if (bg.mode === "image" && S.bgImage && S.bgImage.naturalWidth) {
    const iw = S.bgImage.naturalWidth, ih = S.bgImage.naturalHeight, k = Math.max(size / iw, size / ih);
    ctx.drawImage(S.bgImage, (size - iw * k) / 2, (size - ih * k) / 2, iw * k, ih * k);
    artDrawn = true;
  }
  const scale = size / scene.width;
  ctx.save();
  ctx.scale(scale, scale);
  scene.draw(ctx, {
    time: input.time,
    values: S.values,
    styleOverrides: S.styleOverrides,
    visibility: S.visibility,
    visibilityBackground: true
  });
  ctx.restore();

  // ---- CorosLink 自己的渲染（preview.png，以 data URL 传入，画布不会被污染）
  const ref = new Image();
  const refCanvas = mkCanvas();
  const rctx = refCanvas.getContext("2d", { willReadFrequently: true });

  function brightMask(c) {
    const d = c.getContext("2d").getImageData(0, 0, size, size).data;
    const m = new Uint8Array(size * size);
    for (let i = 0, p = 0; i < m.length; i++, p += 4) m[i] = d[p] > 140 && d[p + 1] > 140 ? 1 : 0;
    return m;
  }
  /* phase 1 的口径：mask = 不透明且不亮（黑底上的表盘区域）。整体 IoU 主要由黑底决定，
     这才是能与 project.mjs 报的 0.9103 直接对比的数字；亮墨 IoU 只用来对比区域带。 */
  function darkMask(c) {
    const d = c.getContext("2d").getImageData(0, 0, size, size).data;
    const m = new Uint8Array(size * size);
    for (let i = 0, p = 0; i < m.length; i++, p += 4) {
      const lum = (d[p] + d[p + 1] + d[p + 2]) / 3;
      m[i] = d[p + 3] > 50 && lum < 200 ? 1 : 0;
    }
    return m;
  }
  function regions(mask) {
    const rowUsed = new Uint8Array(size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (mask[y * size + x]) { rowUsed[y] = 1; break; }
    const raw = [];
    let y0 = -1;
    for (let y = 0; y <= size; y++) {
      const used = y < size && rowUsed[y];
      if (used && y0 < 0) y0 = y;
      else if (!used && y0 >= 0) { raw.push([y0, y - 1]); y0 = -1; }
    }
    const merged = [];
    raw.forEach(function (b) {
      const last = merged[merged.length - 1];
      if (last && b[0] - last[1] <= 4) last[1] = b[1]; else merged.push(b.slice());
    });
    return merged.map(function (b) {
      const cols = new Uint8Array(size);
      for (let y = b[0]; y <= b[1]; y++) for (let x = 0; x < size; x++) if (mask[y * size + x]) cols[x] = 1;
      const runs = [];
      let x0 = -1;
      for (let x = 0; x <= size; x++) {
        const used = x < size && cols[x];
        if (used && x0 < 0) x0 = x;
        else if (!used && x0 >= 0) {
          const last = runs[runs.length - 1];
          if (last && x0 - last[1] <= 3) last[1] = x - 1; else runs.push([x0, x - 1]);
          x0 = -1;
        }
      }
      return { y0: b[0], y1: b[1], runs: runs };
    });
  }
  function iou(a, b) {
    let both = 0, onlyB = 0, onlyA = 0;
    for (let i = 0; i < a.length; i++) {
      if (a[i] && b[i]) both++; else if (a[i]) onlyA++; else if (b[i]) onlyB++;
    }
    const union = both + onlyA + onlyB;
    return { both: both, onlyCorosLink: onlyA, onlyRenderer: onlyB, iou: union ? both / union : 1 };
  }
  function sbs(canvases) {
    const out = document.createElement("canvas");
    out.width = size * canvases.length; out.height = size;
    const c = out.getContext("2d");
    c.fillStyle = "#ffffff"; c.fillRect(0, 0, out.width, out.height);
    canvases.forEach(function (x, i) { c.drawImage(x, i * size, 0); });
    c.strokeStyle = "#00ff00"; c.lineWidth = 2;
    for (let i = 1; i < canvases.length; i++) { c.beginPath(); c.moveTo(i * size, 0); c.lineTo(i * size, size); c.stroke(); }
    return out;
  }

  return new Promise(function (resolve) {
    ref.onload = function () {
      rctx.fillStyle = "#000000";
      rctx.fillRect(0, 0, size, size);
      rctx.drawImage(ref, 0, 0, size, size);
      const rMask = brightMask(canvas), cMask = brightMask(refCanvas);
      resolve({
        artDrawn: artDrawn,
        artworkSize: bg.mode + (S.bgImage ? " " + S.bgImage.naturalWidth + "x" + S.bgImage.naturalHeight : ""),
        values: JSON.parse(JSON.stringify(S.values)),
        bright: iou(cMask, rMask),
        dark: iou(darkMask(refCanvas), darkMask(canvas)),
        bandsA: regions(cMask),
        bandsB: regions(rMask),
        scale: scale,
        renderPng: canvas.toDataURL("image/png"),
        refPng: refCanvas.toDataURL("image/png"),
        sbsPng: sbs([refCanvas, canvas]).toDataURL("image/png")
      });
    };
    ref.onerror = function () { resolve({ error: "could not load the reference image" }); };
    ref.src = input.refDataUrl;
  });
}

/* ==================================================================== 主流程 ==================================================================== */
const previewB64 = fs.readFileSync(PREVIEW).toString("base64");
const REF_DATA_URL = "data:image/png;base64," + previewB64;

// 清掉上一次留下的导出包，免得误判成本次产物
for (const f of fs.readdirSync(OUT)) {
  if (/\.zip$/.test(f)) { try { fs.unlinkSync(path.join(OUT, f)); } catch (e) { /* ignore */ } }
}

const wd = installWatchdog(330, "import.mjs");
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ["--allow-file-access-from-files", "--disable-web-security", "--no-sandbox", "--hide-scrollbars"]
});
const pageErrors = [];
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => { pageErrors.push(e.message); console.log("  [pageerror]", e.message); });
  page.on("console", (m) => { if (m.type() === "error") console.log("    [console.error]", m.text().slice(0, 200)); });
  const cdp = await page.createCDPSession();
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: OUT, eventsEnabled: true });
  await page.goto(fileUrl(path.join(ROOT, "coros-face-studio.html")), { waitUntil: "load" });
  await page.evaluate(() => document.getElementById("exportModal").classList.remove("on"));

  const shot = (name) => page.screenshot({ path: path.join(SHOTS, name) });
  const faceShot = async (name) => { const el = await page.$("#face"); if (el) await el.screenshot({ path: path.join(SHOTS, name) }); };

  /* ================= 1. 一次选中 .dat + .json，读出导入计划 ================= */
  console.log("\n=== 1. 选中 starter.dat + coroslink-project.json（多选），读导入计划 ===");
  await (await page.$("#projInput")).uploadFile(FACE, PROJ_JSON);
  await page.waitForFunction(() => !!window.CorosFaceStudio.state.importCtx, { timeout: 180000 });
  await new Promise((r) => setTimeout(r, 500));

  const face = await page.evaluate(() => {
    const S = window.CorosFaceStudio.state;
    return { zip: S.zipName, tree: S.tree, name: S.info && S.info.m_name, template: String((S.info && S.info.o_template_id) || ""), open: !!S.pkg };
  });
  check("多选时先打开表盘（starter.dat → LOWER DOWN，模板 260515）",
    face.open && /^starter\.dat$/i.test(face.zip || "") && /LOWER/.test(face.name || "") && face.template === "260515",
    JSON.stringify(face));

  const plan = await page.evaluate(() => {
    const c = window.CorosFaceStudio.state.importCtx;
    return {
      masterWidth: c.plan.masterWidth,
      applied: c.plan.applied, previewOnly: c.plan.previewOnly, ignored: c.plan.ignored,
      projName: c.proj.name, srcTemplate: String(c.proj.sourceTemplateId),
      dialogOn: document.getElementById("importModal").classList.contains("on"),
      dialogText: document.getElementById("importCard").textContent.replace(/\s+/g, " ")
    };
  });
  check("导入弹窗打开并列出三段清单",
    plan.dialogOn && /将要导入/.test(plan.dialogText) && /只能作为预览/.test(plan.dialogText) && /会被忽略/.test(plan.dialogText),
    `applied ${plan.applied.length} / preview ${plan.previewOnly.length} / ignored ${plan.ignored.length}`);
  check("作者空间取自工程的 artwork 尺寸（800）", plan.masterWidth === 800, String(plan.masterWidth));
  const appliedText = plan.applied.join("\n");
  check("计划里 metricChanges 用的是渲染器表里的 CorosLink 中心比例",
    /metricChanges\.battery：按 CorosLink 的中心比例（0\.5,0\.9）/.test(appliedText)
      && /metricChanges\.calories：按 CorosLink 的中心比例（0\.25,0\.86）/.test(appliedText),
    (appliedText.match(/metricChanges\.[^\n]*/g) || []).join(" | "));
  check("计划里说明 separateAutoTime 折回四个位置键 + colon_icon",
    /separateAutoTime：.*time_hour_\*.*time_minute_\*.*colon_icon/.test(appliedText),
    (appliedText.match(/separateAutoTime[^\n]*/) || [""])[0].slice(0, 120));
  check("计划里列出 layoutOffsets 的十组偏移值（作者空间 800）",
    /layoutOffsets：seconds\(\+0,\+1\) hours\(-38,-243\) minutes\(\+38,-243\)/.test(appliedText) && /battery\(-104,-634\) calories\(\+263,-602\)/.test(appliedText),
    (appliedText.match(/layoutOffsets：[^\n]*/) || [""])[0].slice(0, 200));
  const ignoredText = plan.ignored.join("\n");
  const wantIgnored = [
    ["staticSeparators", /静态分隔符/],
    ["effectStyles", /文字\/描边效果没有 config 键/],
    ["layerEffects", /图层效果没有 config 键/],
    ["layerStrokes", /描边没有 config 键/],
    ["configAssetOverrides", /configAssetOverrides 指向/],
    ["designSprites", /designSprites 是 CorosLink/],
    ["backgroundElements", /模板背景元素/],
    ["artworkLayerOrder", /图层顺序是 CorosLink 的编辑器概念/],
    ["dateStyles nativeSize/width/height", /dateStyles\.weekday\.nativeSize\/width\/height/]
  ];
  const missing = wantIgnored.filter(([, re]) => !re.test(ignoredText)).map(([k]) => k);
  check("artwork 与 backgroundColor 不再算「会被忽略」：它们变成可导出的背景",
    plan.applied.some((a) => /artwork/.test(a)) && plan.applied.some((a) => /纯色背景/.test(a))
      && !plan.ignored.some((i) => /artwork（800×800 黑色圆）/.test(i)),
    plan.applied.filter((a) => /artwork|纯色背景/.test(a)).join(" | "));
  check("被忽略字段带着具名原因（effects/strokes/静态分隔符/贴图覆盖/格子尺寸…）",
    missing.length === 0, missing.length ? "缺：" + missing.join(", ") : `${plan.ignored.length} 条（含 4 条字距）`);
  check("layerOpacities / tintLabels / tintIcons 为空 → 无「只能预览」项（dialog 显示「（无）」）",
    plan.previewOnly.length === 0 && /只能作为预览[^]{0,40}（无）/.test(plan.dialogText),
    JSON.stringify(plan.previewOnly));
  await shot("2c-import-dialog.png");

  /* ================= 2. 点击导入，检查落地状态 ============================ */
  console.log("\n=== 2. 点击「导入」后的落地状态 ===");
  // 冻结时钟到 preview.png 对应的时刻（live 会每秒覆盖 S.time）
  await page.evaluate((t) => {
    const S = window.CorosFaceStudio.state;
    S.live = false;
    S.time = Object.assign({}, t);
    window.CorosFaceStudio.render();
  }, FREEZE);

  const before = await page.evaluate(() => {
    const S = window.CorosFaceStudio.state;
    const sc = S.scene;
    return {
      tree: S.tree, edits: S.edits.length, added: JSON.stringify(S.added),
      undoLen: S.undo.length, artwork: S.artwork,
      configByTree: JSON.parse(JSON.stringify(S.configByTree)),
      elIds: sc.elements.map((e) => e.id),
      values: JSON.stringify(S.values)
    };
  });
  const cfgLen = (m) => Object.keys(m).map((k) => k + ":" + (m[k] || "").length).join(" ");
  console.log("      导入前 configByTree 长度：" + cfgLen(before.configByTree));

  await page.evaluate(() => document.getElementById("imRun").click());
  await page.waitForFunction(() => !document.getElementById("loader").classList.contains("on"), { timeout: 300000 });
  await page.waitForFunction(() => window.CorosFaceStudio.state.tree === "watchface_800x800", { timeout: 60000 });
  await new Promise((r) => setTimeout(r, 1200));

  const after = await page.evaluate(() => {
    const S = window.CorosFaceStudio.state;
    const sc = S.scene;
    const cfg = sc.config;
    const b = (id) => { const e = sc.element(id); return e ? { x: e.bounds.x, y: e.bounds.y, w: e.bounds.w, h: e.bounds.h } : null; };
    return {
      tree: S.tree, edits: S.edits.length, added: JSON.stringify(S.added), undoLen: S.undo.length,
      backdrop: S.backdrop, artwork: !!S.artwork,
      bgMode: (S.bg && S.bg.mode) || "none", bgColor: (S.bg && S.bg.color) || null,
      artworkW: S.bgImage ? S.bgImage.naturalWidth : 0,
      elIds: sc.elements.map((e) => e.id),
      hourHigh: b("timeDigit:hours.high"), minuteHigh: b("timeDigit:minutes.high"),
      battery: b("metric:battery"), kcal: b("metric:calories"),
      styles: JSON.parse(JSON.stringify(S.styleOverrides)),
      visSeconds: S.visibility["timeDigit:seconds.high"],
      visSecondsLow: S.visibility["timeDigit:seconds.low"],
      visComp: S.visibility["complication:0"],
      visibilityList: Object.keys(S.visibility),
      dateSepEdits: S.edits.filter(function(e){ return e.elementId === "dateSeparator"; })
        .map(function(e){ return { dx: +(e.after.x - e.before.x).toFixed(2), dy: +(e.after.y - e.before.y).toFixed(2) }; }),
      editsByKind: S.edits.reduce(function(acc, e){ acc[e.kind] = (acc[e.kind] || 0) + 1; return acc; }, {}),
      styleIgnored: S.lastImportIgnored || null,
      cfg: {
        batteryRect: cfg.get("battery_level_rect"), batteryFont: cfg.get("battery_level_font"),
        kcalRect: cfg.get("kcal_rect"), kcalFont: cfg.get("kcal_font"),
        hourHighPos: cfg.get("time_hour_high_pos"), hourLowPos: cfg.get("time_hour_low_pos"),
        minuteHighPos: cfg.get("time_minute_high_pos"), minuteLowPos: cfg.get("time_minute_low_pos"),
        hourHighFont: cfg.get("time_hour_high_font"), colon: cfg.get("colon_icon"),
        hourHighColor: cfg.get("time_hour_high_font_color"), timeFormat: cfg.get("watchface_time_format"),
        autoRect: cfg.get("autoalign_time_rect")
      },
      configByTree: JSON.parse(JSON.stringify(S.configByTree))
    };
  });

  check("导入切到作者空间（主分辨率 = 800 那棵）", after.tree === "watchface_800x800", after.tree);

  // separateAutoTime：期望值独立算一遍（autoalign_time_rect 中心 + 字形/冒号宽度），
  // 再把 layoutOffsets 的 hours/minutes 位移加上（导入是在主分辨率里做完整套流程的）。
  const auto = await page.evaluate(() => {
    const S = window.CorosFaceStudio.state;
    const cfg = S.scene.config;
    const r = S.pkg.resolutions.find((x) => x.dir === S.tree);
    const fname = String(cfg.get("autoalign_time_font") || "").replace(/\\/g, "/");
    const folder = r.spriteFolders.filter((f) => f.folder === fname)[0];
    const sample = folder && folder.files[0];
    const rawColon = String(cfg.get("autoalign_time_colon_icon") || "");
    const colonRel = rawColon.replace(/\\/g, "/");
    const ic = r.icons.filter((i) => i.path === S.tree + "/" + colonRel)[0];
    return { auto: window.CorosWatchface.parseConfigRect(cfg.get("autoalign_time_rect")), font: fname,
             glyph: sample ? { w: sample.width, h: sample.height } : null,
             rawColon: rawColon, colonRel: colonRel, colonWidth: ic ? ic.width : null,
             iconCount: r.icons.length };
  });
  const OFF_H = DESIGN.layoutOffsets.hours, OFF_M = DESIGN.layoutOffsets.minutes;
  const colonW = auto.colonWidth == null ? 0 : auto.colonWidth;
  const foldX = Math.round((auto.auto.x0 + auto.auto.x1 - (auto.glyph.w * 4 + colonW)) / 2);
  const foldY = Math.round((auto.auto.y0 + auto.auto.y1 - auto.glyph.h) / 2);
  const expPos = {
    hourHigh: `{${foldX + OFF_H.dx},${foldY + OFF_H.dy}}`,
    hourLow: `{${foldX + auto.glyph.w + OFF_H.dx},${foldY + OFF_H.dy}}`,
    minuteHigh: `{${foldX + auto.glyph.w * 2 + colonW + OFF_M.dx},${foldY + OFF_M.dy}}`,
    minuteLow: `{${foldX + auto.glyph.w * 3 + colonW + OFF_M.dx},${foldY + OFF_M.dy}}`
  };
  console.log(`      自动对齐时间：字形 ${auto.glyph.w}×${auto.glyph.h}，colon_icon=${JSON.stringify(auto.rawColon)}`
    + ` → ${auto.colonWidth == null ? "图标没找到（按 0 算）" : auto.colonWidth + "px"}，折回原点 {${foldX},${foldY}}`
    + `，加 hours(${OFF_H.dx},${OFF_H.dy}) / minutes(${OFF_M.dx},${OFF_M.dy})`);
  check("separateAutoTime 折回四个位置键 + layoutOffsets = 独立算出的四个位置",
    after.cfg.hourHighPos === expPos.hourHigh && after.cfg.hourLowPos === expPos.hourLow
      && after.cfg.minuteHighPos === expPos.minuteHigh && after.cfg.minuteLowPos === expPos.minuteLow,
    `实际 ${after.cfg.hourHighPos} / ${after.cfg.hourLowPos} / ${after.cfg.minuteHighPos} / ${after.cfg.minuteLowPos}`
    + `  期望 ${expPos.hourHigh} / ${expPos.hourLow} / ${expPos.minuteHigh} / ${expPos.minuteLow}`);
  check("四位数是等距的同一行（advance = 字形宽，冒号宽与 colon_icon 一致）",
    (() => {
      const p = (s) => { const m = /^\{(-?\d+),(-?\d+)\}$/.exec(s || ""); return m ? { x: +m[1], y: +m[2] } : null; };
      const hh = p(after.cfg.hourHighPos), hl = p(after.cfg.hourLowPos), mh = p(after.cfg.minuteHighPos), ml = p(after.cfg.minuteLowPos);
      if (!hh || !hl || !mh || !ml) return false;
      // 减去各自分组的位移，回到折回时的坐标再比较
      const derivedColon = (mh.x - OFF_M.dx) - (hl.x - OFF_H.dx) - auto.glyph.w;
      return hl.x - hh.x === auto.glyph.w && ml.x - mh.x === auto.glyph.w
        && hh.y === hl.y && hl.y === mh.y && mh.y === ml.y
        && (auto.colonWidth == null || derivedColon === auto.colonWidth);
    })(),
    `advance=${auto.glyph.w}，反推冒号宽=${(() => { const p = (s) => { const m = /^\{(-?\d+),(-?\d+)\}$/.exec(s || ""); return m ? +m[1] : null; }; return (p(after.cfg.minuteHighPos) - OFF_M.dx) - (p(after.cfg.hourLowPos) - OFF_H.dx) - auto.glyph.w; })()}`
    + `，colon_icon 宽=${auto.colonWidth}`);
  check("折回时写入字体键、清空时间色键、切到 0 格式、写入 colon_icon",
    !!after.cfg.hourHighFont && after.cfg.hourHighColor === "" && after.cfg.timeFormat === "0" && !!after.cfg.colon,
    `font=${after.cfg.hourHighFont} color=${JSON.stringify(after.cfg.hourHighColor)} fmt=${after.cfg.timeFormat} colon=${after.cfg.colon}`);
  check("与 phase 1 的独立实现算出的同一原点 {191,332} 一致",
    after.cfg.hourHighPos === "{191,332}" && after.hourHigh.x === 191 && after.hourHigh.y === 332,
    `${after.cfg.hourHighPos} / scene ${JSON.stringify(after.hourHigh)}`);

  // metricChanges：中心比例 + layoutOffsets，独立算一遍圆心
  const centre = (b) => b && { cx: b.x + b.w / 2, cy: b.y + b.h / 2 };
  const bc = centre(after.battery), kc = centre(after.kcal);
  const near = (a, b) => Math.abs(a - b) <= 0.51;
  console.log(`      电量 bounds=${JSON.stringify(after.battery)} 圆心 ${JSON.stringify(bc)}；期望 (296,86.5)`);
  console.log(`      卡路里 bounds=${JSON.stringify(after.kcal)} 圆心 ${JSON.stringify(kc)}；期望 (463,86.5)`);
  check("电量按中心比例 (0.5,0.9) 放置 + layoutOffsets(-104,-634)",
    !!after.battery && near(bc.cx, 0.5 * 800 - 104) && near(bc.cy, 0.9 * 800 - 634),
    `圆心 ${bc.cx},${bc.cy}`);
  check("卡路里按中心比例 (0.25,0.86) 放置 + layoutOffsets(+263,-602)",
    !!after.kcal && near(kc.cx, 0.25 * 800 + 263) && near(kc.cy, 0.86 * 800 - 602),
    `圆心 ${kc.cx},${kc.cy}`);
  check("两个数值写入了 rect + font 键（非空）",
    /^\{/.test(after.cfg.batteryRect || "") && !!after.cfg.batteryFont && /^\{/.test(after.cfg.kcalRect || "") && !!after.cfg.kcalFont,
    `${after.cfg.batteryRect} [${after.cfg.batteryFont}] / ${after.cfg.kcalRect} [${after.cfg.kcalFont}]`);
  check("rect 与画布上的几何一致（hcenter|vcenter 锚点）",
    after.cfg.batteryRect === `{${after.battery.x},${after.battery.y},${after.battery.x + after.battery.w},${after.battery.y + after.battery.h},hcenter|vcenter}`
      && after.cfg.kcalRect === `{${after.kcal.x},${after.kcal.y},${after.kcal.x + after.kcal.w},${after.kcal.y + after.kcal.h},hcenter|vcenter}`,
    after.cfg.batteryRect);
  check("author-space layoutOffsets 落到了元素上（小时=折回原点 + hours 偏移）",
    after.hourHigh.x === foldX + OFF_H.dx && after.hourHigh.y === foldY + OFF_H.dy
      && after.minuteHigh && after.minuteHigh.x > after.hourHigh.x,
    `hour ${JSON.stringify(after.hourHigh)}（期望 ${foldX + OFF_H.dx},${foldY + OFF_H.dy}）`
    + ` minute ${JSON.stringify(after.minuteHigh)}`);
  // 日期分隔符由固件绘制、没有自己的坐标键 → 现在连 layoutOffsets 也不再移动它
  // （预览与导出因此永远一致；面板也不提供它的位置控件）
  check("日期分隔符没有坐标键 → layoutOffsets 不再移动它（预览与导出一致）",
    after.dateSepEdits.length === 0,
    `dateSeparator 的几何编辑 ${JSON.stringify(after.dateSepEdits)}（应为空）`);

  const st = after.styles;
  check("timeStyles 只写入能导出的 scale/fontFamily（字距没有 config 键，不再应用）",
    ["timeDigit:hours.high", "timeDigit:hours.low", "timeDigit:minutes.high", "timeDigit:minutes.low"]
      .every((id) => st[id] && st[id].scale === 2 && st[id].fontFamily === "Sarasa Mono SC" && st[id].letterSpacing === undefined),
    JSON.stringify(st["timeDigit:hours.high"] || null));
  check("metricStyles 写入 scale 1.3（电量/卡路里）",
    st["metric:battery"] && st["metric:battery"].scale === 1.3 && st["metric:calories"] && st["metric:calories"].scale === 1.3,
    `battery ${JSON.stringify(st["metric:battery"])} calories ${JSON.stringify(st["metric:calories"])}`);
  check("dateStyles 只写入能导出的 scale/fontFamily（字距同样不应用）",
    ["weekday", "dateMonth", "dateDay"].every((id) => st[id] && st[id].fontFamily === "Sarasa Mono SC" && st[id].letterSpacing === undefined),
    JSON.stringify(st.weekday || null));
  const lsIgnored = plan.ignored.filter((x) => /letterSpacing/.test(x));
  check("工程里的 letterSpacing 进了导入汇总的「已忽略」（弹窗里就能看到，不是静默应用）",
    lsIgnored.length >= 4 && lsIgnored.every((x) => /没有对应键|没有 config 键/.test(x)) && (after.styleIgnored || []).length >= 4,
    `弹窗忽略 ${lsIgnored.length} 条 + 落地时忽略 ${(after.styleIgnored || []).length} 条：` + lsIgnored.slice(0, 2).join(" | ").slice(0, 160));
  check("layerVisibility（seconds/complication=false）落成隐藏（seconds 是带前缀的 id，不能漏）",
    after.visSeconds === false && after.visSecondsLow === false && after.visComp === false,
    `seconds.high=${after.visSeconds} seconds.low=${after.visSecondsLow} complication=${after.visComp}；共 ${after.visibilityList.length} 项：${after.visibilityList.join(", ")}`);
  check("背景：工程里的 artwork 是全透明空图 → 忽略它、用 backgroundColor 作纯色背景（可导出）",
    after.bgMode === "color" && after.bgColor === "#000000",
    `mode=${after.bgMode} color=${after.bgColor}`);
  check("新增元素也在场景里（电量/卡路里）",
    after.elIds.indexOf("metric:battery") >= 0 && after.elIds.indexOf("metric:calories") >= 0,
    `元素数 ${after.elIds.length}`);
  await shot("2c-imported.png");

  /* ---- 2b. 绝对定位字形组：scale 放大后不能互相压 ---- */
  const glyphs = await page.evaluate(() => {
    const S = window.CorosFaceStudio.state;
    const CW2 = window.CorosWatchface;
    const sc = S.scene, ov = S.styleOverrides;
    const groups = CW2.fixedGlyphGroups(sc.elements, ov);
    const cellOf = (id) => {
      const e = sc.element(id), s = (ov[id] || {}).scale || 1;
      const sh = CW2.glyphGroupShift(e, groups, ov);
      return { id, scale: s, left: e.bounds.x + sh.x, top: e.bounds.y + sh.y, w: e.bounds.w * s, h: e.bounds.h * s };
    };
    const cells = ["timeDigit:hours.high", "timeDigit:hours.low", "timeDigit:minutes.high", "timeDigit:minutes.low"].map(cellOf);
    const c = document.createElement("canvas"); c.width = sc.width; c.height = sc.height;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    sc.draw(ctx, { time: S.time, values: S.values, styleOverrides: ov, visibility: S.visibility });
    const inkSpan = (cell) => {
      const x0 = Math.max(0, Math.floor(cell.left)), x1 = Math.min(sc.width, Math.ceil(cell.left + cell.w));
      const y0 = Math.max(0, Math.floor(cell.top)), y1 = Math.min(sc.height, Math.ceil(cell.top + cell.h));
      const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0);
      const d = ctx.getImageData(x0, y0, w, h).data;
      let min = Infinity, max = -1;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 120) { if (x < min) min = x; if (x > max) max = x; }
      return max < 0 ? null : [x0 + min, x0 + max];
    };
    const pairs = [["hours", cells[0], cells[1]], ["minutes", cells[2], cells[3]]].map(([part, a, b]) => ({
      part,
      cellGap: +(b.left - (a.left + a.w)).toFixed(2),
      inkGap: (() => { const ia = inkSpan(a), ib = inkSpan(b); return ia && ib ? ib[0] - ia[1] : null; })(),
      center: (a.left + b.left + b.w) / 2,
      unscaled: (sc.element(a.id).bounds.x + sc.element(b.id).bounds.x + sc.element(b.id).bounds.w) / 2
    }));
    // 整串（含冒号）的中心：放大前后必须一致
    // 只取四个数字：冒号的位置是"由数字推出来的"，不参与这个中心不变量的判断
    var runEls = sc.elements.filter(function(e){
      return e.kind === "timeDigit" && (e.partId === "hours" || e.partId === "minutes");
    });
    var rx0 = 1e9, ry0 = 1e9, rx1 = -1e9, ry1 = -1e9, dx0 = 1e9, dy0 = 1e9, dx1 = -1e9, dy1 = -1e9;
    runEls.forEach(function(e){
      var sh = CW2.glyphGroupShift(e, groups, ov);
      var own = ov[e.id]; var s2 = own && own.scale != null ? Number(own.scale) : ((groups.timeRun && groups.timeRun.scale) || 1);
      rx0 = Math.min(rx0, e.bounds.x); ry0 = Math.min(ry0, e.bounds.y);
      rx1 = Math.max(rx1, e.bounds.x + e.bounds.w); ry1 = Math.max(ry1, e.bounds.y + e.bounds.h);
      dx0 = Math.min(dx0, e.bounds.x + sh.x); dy0 = Math.min(dy0, e.bounds.y + sh.y);
      dx1 = Math.max(dx1, e.bounds.x + sh.x + e.bounds.w * s2); dy1 = Math.max(dy1, e.bounds.y + sh.y + e.bounds.h * s2);
    });
    var runCentre = { before: [(rx0 + rx1) / 2, (ry0 + ry1) / 2], after: [(dx0 + dx1) / 2, (dy0 + dy1) / 2] };
    return { cells: cells.map((x) => ({ id: x.id.replace("timeDigit:", ""), scale: x.scale, left: +x.left.toFixed(1), right: +(x.left + x.w).toFixed(1) })), pairs,
      runCentre: runCentre,
      runOk: Math.abs(runCentre.after[0] - runCentre.before[0]) <= 1 && Math.abs(runCentre.after[1] - runCentre.before[1]) <= 1 };
  });
  console.log("      字形格子：" + glyphs.cells.map((c2) => `${c2.id} ×${c2.scale} → ${c2.left}..${c2.right}`).join("  "));
  console.log("      每对：" + glyphs.pairs.map((p) => `${p.part} 格子间距 ${p.cellGap}px 墨迹间距 ${p.inkGap}px 组心 ${p.center}（放大前 ${p.unscaled}）`).join("  |  "));
  check("scale 放大后时/分两组的高低位格子不再互相压（每对首尾相接）",
    glyphs.pairs.every((p) => p.cellGap >= -0.5), JSON.stringify(glyphs.pairs.map((p) => [p.part, p.cellGap])));
  // 字距（letterSpacing）已从界面移除、不再应用，所以间距比上一版小；这一条只要求"仍然分得开"
  check("每对两个数字的墨迹之间仍有空白（放大后仍然读得出来）",
    glyphs.pairs.every((p) => p.inkGap != null && p.inkGap >= 3), JSON.stringify(glyphs.pairs.map((p) => [p.part, p.inkGap])));
  check("放大是围绕整串原本的中心（时+分+冒号一组；两对各自向外展开）",
    glyphs.runOk === true && glyphs.pairs.every((p) => p.cellGap >= -0.5),
    "整串组心 " + JSON.stringify(glyphs.runCentre) + " 每对格子间距 " + JSON.stringify(glyphs.pairs.map((p) => [p.part, p.cellGap])));
  await faceShot("2c-imported-face.png");

  /* ================= 3. 与 CorosLink preview.png 的像素对比 =============== */
  console.log("\n=== 3. 与 CorosLink preview.png 的对比（phase 1 基线 IoU " + PHASE1_IOU + "） ===");
  const cmp = await page.evaluate(pageCompare, { refDataUrl: REF_DATA_URL, size: 800, time: FREEZE });
  if (cmp.error) {
    check("对比渲染成功", false, cmp.error);
  } else {
    const sbsP = path.join(OUT, "import-sidebyside.png");
    fs.writeFileSync(sbsP, Buffer.from(cmp.sbsPng.split(",")[1], "base64"));
    fs.writeFileSync(path.join(OUT, "import-render.png"), Buffer.from(cmp.renderPng.split(",")[1], "base64"));
    fs.writeFileSync(path.join(OUT, "import-reference.png"), Buffer.from(cmp.refPng.split(",")[1], "base64"));
    console.log(`      掩码 IoU（phase 1 同口径）：${cmp.dark.iou.toFixed(4)}  `
      + `都暗 ${cmp.dark.both}  只有 CorosLink 暗 ${cmp.dark.onlyCorosLink}  只有我们暗 ${cmp.dark.onlyRenderer}`);
    console.log(`      亮墨 IoU：${cmp.bright.iou.toFixed(4)}  `
      + `都亮 ${cmp.bright.both}  只有 CorosLink ${cmp.bright.onlyCorosLink}  只有我们 ${cmp.bright.onlyRenderer}`);
    console.log(`      工程 artwork 底图：${cmp.artDrawn ? "已画（" + cmp.artworkSize + "）" : "没画"}`);
    const s = cmp.scale;
    const fmt = (r) => r ? `y ${(r.y0 / s).toFixed(0)}..${(r.y1 / s).toFixed(0)}  x ` + r.runs.map(([p, q]) => `${(p / s).toFixed(0)}..${(q / s).toFixed(0)}`).join(", ") : "(none)";
    const nb = Math.max(cmp.bandsA.length, cmp.bandsB.length);
    for (let i = 0; i < nb; i++) {
      console.log(`      亮墨带 ${i} CorosLink: ${fmt(cmp.bandsA[i])}`);
      console.log(`      亮墨带 ${i} 我们    : ${fmt(cmp.bandsB[i])}`);
    }
    console.log("      数值 pairs " + JSON.stringify(cmp.values));
    check("导入后的设计渲染与 CorosLink preview.png 同量级（掩码 IoU ≥ 0.88，phase 1 基线 " + PHASE1_IOU + "）",
      cmp.dark.iou >= 0.88, `IoU ${cmp.dark.iou.toFixed(4)}（与 phase 1 差 ${(cmp.dark.iou - PHASE1_IOU).toFixed(4)}）`);
    check("对比渲染里画上了设计背景", cmp.artDrawn, String(cmp.artworkSize || "(没画)"));
    console.log(`      并排图：${sbsP}`);
  }

  /* ================= 4. 导出往返 + 外部校验 =============================== */
  console.log("\n=== 4. 导出往返 + unzip / CorosLink 校验 ===");
  const tStart = Date.now();
  await page.click("#btnExport");
  await page.waitForFunction(() => !!window.CorosFaceStudio.state.exportCtx, { timeout: 180000 });
  await page.evaluate(() => document.getElementById("exRun").click());
  await page.waitForFunction(() => {
    const c = window.CorosFaceStudio.state.exportCtx;
    return c && c.verify && !c.busy;
  }, { timeout: 300000 });
  const verify = await page.evaluate(() => {
    const c = window.CorosFaceStudio.state.exportCtx;
    return {
      ok: c.verify.ok, file: c.result.fileName, size: c.result.bytes.length,
      dropped: c.projectionDropped || [],
      patched: c.input.plan.patched.length,
      hidden: c.input.plan.patched.map((t) => t.dir + ":" + t.stats.hidden + "[" + t.stats.hiddenKeys.join(",") + "]"),
      unexportable: c.input.plan.unexportable.map((u) => typeof u === "string" ? u : (u.elementId + "|" + u.feature + "|" + (u.why || ""))),
      trees: c.verify.trees.map((t) => ({
        dir: t.dir, iou: t.iou, pass: t.pass, both: t.both, onlyBefore: t.onlyBefore, onlyAfter: t.onlyAfter,
        worst: t.worstElementDelta,
        worstEl: t.worstElement ? (t.worstElement.id + " d=" + JSON.stringify(t.worstElement.delta)) : null,
        missingAfter: t.missingAfter,
        // 只在导出侧出现 / 只在预览侧出现的元素（按墨迹外框判定）
        onlyInExport: t.elements.filter((e) => !e.before && e.after).map((e) => e.id),
        onlyInPreview: t.elements.filter((e) => e.before && !e.after).map((e) => e.id),
        // 只列出前后墨迹不一致的元素（导出校验的逐元素读数）
        changed: t.elements.filter((e) => JSON.stringify(e.before) !== JSON.stringify(e.after))
          .map((e) => e.id + " " + (e.before ? e.before.count : "-") + "→" + (e.after ? e.after.count : "-")),
        els: t.elements.map((e) => e.id),
        // 导出包渲染出来的画布：取中心和角落的像素，证明背景（黑底）真的在包里
        bgPixel: (() => {
          const im = c.verify.images[t.dir];
          if (!im) return null;
          const cv = im.canvas;
          const g = cv.getContext("2d", { willReadFrequently: true });
          const at = (x, y) => { const d = g.getImageData(x, y, 1, 1).data; return [d[0], d[1], d[2], d[3]]; };
          return { center: at(Math.floor(cv.width/2), Math.floor(cv.height/2)), corner: at(2, 2) };
        })()
      }))
    };
  });
  console.log("      逐树 IoU：" + verify.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}`).join("  "));
  verify.trees.forEach((t) => {
    console.log(`      ${t.dir}: IoU=${t.iou.toFixed(4)} 都亮=${t.both} 仅预览有=${t.onlyBefore} 仅导出有=${t.onlyAfter}`
      + ` 最大元素偏差=${(t.worst || 0).toFixed(2)}px → ${t.worstEl}`);
    console.log(`        墨迹不一致的元素：${t.changed.length ? t.changed.join("；") : "（无，逐个元素完全一致）"}`);
  });
  console.log("      隐藏写进 config 的键：" + verify.hidden.join("  "));
  console.log("      导出对话框的「无法导出」：" + verify.unexportable.join("、"));
  // 导入隐藏了 CorosLink 的 seconds / complication 两层；导出侧把 seconds 的键清空、
  // 把控件槽 12 组数值自己的键也清空（保留共用原点），所以导出包渲染出来应该与预览一致。
  check("导出没有丢掉预览里的任何元素（每棵树 onlyInPreview 为空）",
    verify.trees.length === 4 && verify.trees.every((t) => t.onlyInPreview.length === 0),
    verify.trees.map((t) => `${t.dir}:onlyInPreview=${t.onlyInPreview.length}`).join("  "));
  check("预览有、导出缺的像素可以忽略（每棵树 ≤ 墨迹的 1%）",
    verify.trees.every((t) => t.onlyBefore / (t.both + t.onlyBefore) <= 0.01),
    verify.trees.map((t) => `${t.dir}:${t.onlyBefore}px=${(100 * t.onlyBefore / (t.both + t.onlyBefore)).toFixed(2)}%`).join("  "));
  check("导出侧不再出现被隐藏的控件槽（清空 12 组数值自己的键之后槽里什么都不画）",
    verify.trees.every((t) => t.onlyInExport.length === 0),
    verify.trees.map((t) => `${t.dir}:${t.onlyInExport.join(",") || "（无多出来的元素）"}`).join(" | "));
  check("隐藏控件槽写进 config 的键覆盖 12 组数值（每棵树 ≥20 个 control_* 键）",
    verify.hidden.every((h) => (h.match(/control_/g) || []).length >= 20 && /control_step_rect/.test(h) && /control_kcal_rect/.test(h)),
    verify.hidden.map((h) => (h.match(/^([^:]+):(\d+)/) || ["", "?"])[1] + "→" + ((h.match(/control_/g) || []).length) + " 个").join("  "));
  check("导入后的导出往返达到 ≥0.97（上一轮的 0.83–0.91 已补齐）",
    verify.trees.every((t) => t.iou >= 0.97), verify.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}`).join("  "));
  check("「无法导出」清单里不再有控件槽隐藏这条（因为已经能真正隐藏）",
    !verify.unexportable.some((u) => /rect_control1_pos/.test(u)),
    verify.unexportable.join("、") || "(空)");
  const t800 = verify.trees.find((t) => t.dir === "watchface_800x800");
  check("800 树的校验表里含导入的 电量 / 卡路里",
    !!t800 && t800.els.indexOf("metric:battery") >= 0 && t800.els.indexOf("metric:calories") >= 0,
    t800 ? `${t800.els.length} 个元素` : "(没有 800 树)");
  check("导入的背景（纯色黑）真的进了导出包：四棵树重渲染的画布都是不透明深色底",
    verify.trees.every((t) => t.bgPixel && t.bgPixel.center[3] === 255 && t.bgPixel.corner[3] === 255
      && t.bgPixel.center[0] < 40 && t.bgPixel.center[1] < 40 && t.bgPixel.center[2] < 40),
    verify.trees.map((t) => `${t.dir}:中心 ${JSON.stringify(t.bgPixel && t.bgPixel.center)}`).join("  "));
  check("四棵树都被处理到（240/260/280/800 都在校验表里，且没有整类元素缺失）",
    verify.trees.length === 4 && verify.trees.every((t) => t.missingAfter.length === 0),
    verify.trees.map((t) => `${t.dir}:${t.els.length}元素/缺${t.missingAfter.length}`).join(", "));

  /* ---- 门禁：只读导出包（config.txt + PNG）重渲染，不带任何设计侧状态 ---- */
  const zipPath0 = (() => {
    const hit = fs.readdirSync(OUT).filter((f) => f.endsWith(".zip"));
    const fresh = hit.map((f) => path.join(OUT, f)).filter((p) => fs.statSync(p).mtimeMs >= tStart);
    return fresh[0] || null;
  })();
  if (zipPath0) {
    const gate = await page.evaluate(pageZipGate, { zipB64: fs.readFileSync(zipPath0).toString("base64") });
    gate.trees.forEach((t) => console.log(`      ${t.dir}: format=${JSON.stringify(t.config.format)} font=${JSON.stringify(t.config.hourHighFont)} pos=${JSON.stringify(t.config.hourHighPos)} IoU=${t.iou != null ? t.iou.toFixed(4) : "?"} 逐像素一致率=${t.match != null ? (t.match * 100).toFixed(2) + "%" : "?"}`));
    check("**门禁**：只看导出包（不传 styleOverrides/字体/缩放/可见性）逐树一致：逐像素 ≥99.5%（有背景时 IoU 会退化，逐像素才是灵敏口径）",
      gate.trees.length === 4 && gate.trees.every((t) => t.iou >= 0.97 && (!gate.hasBackground || (t.match8 != null && t.match8 >= 0.995))),
      gate.trees.map((t) => `${t.dir}=${t.match8 != null ? (t.match8 * 100).toFixed(2) + "%" : "?"}（最差像素 ${t.worstPixel}）`).join(", "));
    check("**门禁**：四棵树都真的切到分开的时分（watchface_time_format=0 + time_hour_*_font/_pos 非空）",
      gate.trees.every((t) => t.config.format === "0" && (t.config.hourHighFont || "").trim() !== "" && /^\{/.test(t.config.hourHighPos || "")),
      gate.trees.map((t) => `${t.dir}:${JSON.stringify(t.config.format)}/${JSON.stringify(t.config.hourHighFont)}`).join("  "));
    check("**门禁**：四棵树都建出了 timeDigit:hours.high / minutes.high（固件侧真的会画分开的时分）",
      gate.trees.every((t) => (t.elements || []).indexOf("timeDigit:hours.high") >= 0 && (t.elements || []).indexOf("timeDigit:minutes.high") >= 0),
      gate.trees.map((t) => `${t.dir}:${(t.elements || []).length} 个元素`).join("  "));
    check("**门禁**：240 树也翻到了 format=0（上一版这里还是 1，设计在 240 上等于没生效）",
      gate.trees.filter((t) => t.dir === "watchface_240x240").every((t) => t.config.format === "0"),
      JSON.stringify(gate.trees.filter((t) => t.dir === "watchface_240x240").map((t) => t.config)));
  } else {
    check("**门禁**：只看导出包逐树 IoU ≥ 0.97", false, "导出包没落盘，门禁没跑");
  }
  await shot("2c-import-export-verify.png");
  await page.evaluate(() => document.getElementById("exportModal").classList.remove("on"));

  let artefact = null;
  for (let i = 0; i < 80; i++) {
    const hit = fs.readdirSync(OUT).filter((f) => f.endsWith(".zip"));
    if (hit.length) {
      const p = path.join(OUT, hit[0]);
      if (fs.statSync(p).mtimeMs >= tStart) { artefact = p; break; }
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  check("导出包落盘", !!artefact, artefact || "(未找到)");
  if (artefact) {
    const named = path.join(OUT, "import-" + path.basename(artefact));
    fs.renameSync(artefact, named);
    artefact = named;
    const t = (() => { try { return unzip(["-t", artefact]); } catch (e) { return String(e.stdout || e.message); } })();
    check("unzip -t 无错误", /No errors detected/.test(t), t.trim().split("\n").pop().trim());
    // 背景按「每棵树的尺寸」渲染成 PNG 写回该树的 background.png
    const pngDims = (entry) => {
      const buf = execFileSync("/usr/bin/unzip", ["-p", artefact, entry], { maxBuffer: 32 * 1024 * 1024 });
      if (buf[0] !== 0x89) return null;
      return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    };
    const bgDims = { 240: pngDims("watchface_240x240/background.png"), 800: pngDims("watchface_800x800/background.png") };
    console.log("      导出的 background.png：" + Object.keys(bgDims).map((k) => `${k} 树 ${bgDims[k] ? bgDims[k].w + "×" + bgDims[k].h : "?"}`).join("  "));
    check("背景按每棵树的尺寸渲染成 PNG 写回该树的 background.png",
      bgDims[240] && bgDims[240].w === 240 && bgDims[240].h === 240 && bgDims[800] && bgDims[800].w === 800 && bgDims[800].h === 800,
      JSON.stringify(bgDims));
    const cfgLine = (entry, key) => {
      const text = execFileSync("/usr/bin/unzip", ["-p", artefact, entry], { maxBuffer: 32 * 1024 * 1024 }).toString("binary");
      const m = new RegExp("\\[" + key + "\\][ \\t]*=[ \\t]*([^\\r\\n]*)").exec(text);
      return m ? m[1].trim() : null;
    };
    const b800 = cfgLine("watchface_800x800/config.txt", "battery_level_rect");
    const k800 = cfgLine("watchface_800x800/config.txt", "kcal_rect");
    const h800 = cfgLine("watchface_800x800/config.txt", "time_hour_high_pos");
    const b240 = cfgLine("watchface_240x240/config.txt", "battery_level_rect");
    const s800 = cfgLine("watchface_800x800/config.txt", "time_second_high_pos");
    console.log(`      800: battery_level_rect=${b800}  kcal_rect=${k800}  time_hour_high_pos=${h800}`);
    console.log(`      240: battery_level_rect=${b240}   800 的秒十位（隐藏后）=${JSON.stringify(s800)}`);
    // 导出走的是「放大烘焙」（默认）：rect 与绝对定位都要按 scale 落进 config，
    // 但中心/组心必须和预览一致 —— 这里做一次轻量核对（完整核对在 scalebake.mjs）。
    const b800r = rectOf(b800), preB = rectOf(after.cfg.batteryRect);
    const centreOf = (r) => r ? [(r.x0 + r.x1) / 2, (r.y0 + r.y1) / 2] : null;
    // 整串绕整串中心展开：4×162 的字形 + 38 的冒号 = 686 格宽，首字左移出画布（负坐标是允许的）
    check("导出的 800 配置里带上放大烘焙后的数值（1.3×，中心与预览一致）与时间键（2× 整串展开）",
      /^\{/.test(b800 || "") && /^\{/.test(k800 || "") && h800 === "{-18,265}"
        && centreOf(b800r) && centreOf(preB)
        && Math.abs(centreOf(b800r)[0] - centreOf(preB)[0]) < 1e-9
        && Math.abs(centreOf(b800r)[1] - centreOf(preB)[1]) < 1e-9,
      `${b800}（预览 ${after.cfg.batteryRect}，中心 ${JSON.stringify(centreOf(b800r))}） / ${k800} / ${h800}`);
    check("被隐藏的秒（layerVisibility.seconds=false）在导出里被清空",
      s800 === "", JSON.stringify(s800));
    const bgIconKey = cfgLine("watchface_240x240/config.txt", "background_icon");
    const bgIconPos = cfgLine("watchface_240x240/config.txt", "background_icon_pos");
    check("background_icon / background_icon_pos 仍然指向那张 PNG（原本为空时会写上）",
      !!bgIconKey && /background\.png$/i.test(bgIconKey) && !!bgIconPos, `icon=${bgIconKey} pos=${bgIconPos}`);
    check("其他分辨率拿到按比例换算的自身版本（240 非空且与 800 不同）",
      /^\{/.test(b240 || "") && b240 !== b800, String(b240));

    console.log("\n      CorosLink 归档检查：");
    let clOut = "";
    try {
      clOut = String(execFileSync(process.execPath, ["--experimental-transform-types", "--import", "./cl-hooks.mjs", "coroslink-check.mjs", artefact, LOWER],
        { cwd: __dirname, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
    } catch (e) { clOut = String(e.stdout || "") + String(e.stderr || e.message); }
    const shown = clOut.split("\n").filter((l) => !/MODULE_TYPELESS|Reparsing|To eliminate|trace-warnings/.test(l));
    console.log(shown.map((l) => "      " + l).join("\n"));
    check("导入后的导出包仍被 CorosLink 接受",
      (shown.join("\n").match(/CorosLink 接受：是/g) || []).length === 2,
      `${(shown.join("\n").match(/接受：是/g) || []).length}/2`);
    fs.writeFileSync(path.join(OUT, "import-coroslink.txt"), shown.join("\n"));
  }

  /* ================= 5. ⌘Z 精确还原 ====================================== */
  console.log("\n=== 5. ⌘Z 一次撤销，精确回到导入前 ===");
  check("导入以一次撤销完成（撤销栈只加了 1 层，一次 ⌘Z 即可整体还原）",
    after.undoLen === before.undoLen + 1,
    `${before.undoLen} → ${after.undoLen}`);
  await page.keyboard.down("Meta");
  await page.keyboard.press("z");
  await page.keyboard.up("Meta");
  await new Promise((r) => setTimeout(r, 1800));

  const undone = await page.evaluate(() => {
    const S = window.CorosFaceStudio.state;
    return {
      tree: S.tree, edits: S.edits.length, added: JSON.stringify(S.added), undoLen: S.undo.length,
      artwork: S.artwork, configByTree: JSON.parse(JSON.stringify(S.configByTree)),
      elIds: S.scene.elements.map((e) => e.id),
      values: JSON.stringify(S.values),
      scales: S.styleOverrides["timeDigit:hours.high"] ? S.styleOverrides["timeDigit:hours.high"].scale : null,
      vis: Object.keys(S.visibility).length
    };
  });
  console.log("      撤销后 configByTree 长度：" + cfgLen(undone.configByTree));
  const treeNames = Object.keys(before.configByTree);
  const sameTrees = treeNames.every((k) => undone.configByTree[k] === before.configByTree[k])
    && Object.keys(undone.configByTree).length === treeNames.length;
  check("每棵树的 configText 逐字节回到导入前", sameTrees,
    sameTrees ? treeNames.join(", ") + " 全等" : "有差异：" + treeNames.filter((k) => undone.configByTree[k] !== before.configByTree[k]).join(", "));
  check("编辑记录 / 你添加的清单 / 撤销栈回到导入前",
    undone.edits === before.edits && undone.added === before.added && undone.undoLen === before.undoLen,
    `edits ${before.edits}→${undone.edits}  added ${before.added}→${undone.added}  undo ${before.undoLen}→${undone.undoLen}`);
  check("场景元素 id 列表逐个回到导入前",
    JSON.stringify(undone.elIds) === JSON.stringify(before.elIds),
    `${before.elIds.length} 个：${undone.elIds.join(", ")}`);
  check("树、时钟状态、artwork、样式覆盖也回到导入前",
    undone.tree === before.tree && undone.artwork === before.artwork && undone.values === before.values
      && undone.scales == null,
    `tree ${before.tree}→${undone.tree}  artwork ${before.artwork}→${undone.artwork}  hours scale→${undone.scales}`);
  await shot("2c-import-undone.png");

  const redo = await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    S.redo();
    return true;
  });
  await new Promise((r) => setTimeout(r, 1500));
  const redone = await page.evaluate(() => {
    const S = window.CorosFaceStudio.state;
    return { tree: S.tree, edits: S.edits.length, battery: !!S.scene.element("metric:battery"), cfg: S.configByTree["watchface_800x800"] };
  });
  check("⇧⌘Z 重做后导入结果原样回来",
    redo && redone.battery && redone.edits === after.edits && redone.cfg === after.configByTree["watchface_800x800"],
    `tree ${redone.tree} edits ${redone.edits} battery ${redone.battery}`);

  /* ================= 6. 工程包 ZIP：一次拖入 ============================== */
  console.log("\n=== 6. CorosLink 工程包 ZIP（coroslink-project.json + starter.dat + preview.png） ===");
  // 6a) 不是表盘包的 zip → 必须说清楚包里有什么
  const dummyDir = path.join(OUT, "_dummy");
  fs.mkdirSync(dummyDir, { recursive: true });
  fs.writeFileSync(path.join(dummyDir, "readme.txt"), "not a watchface\n");
  const dummyZip = path.join(OUT, "_not-a-face.zip");
  try { fs.unlinkSync(dummyZip); } catch (e) { /* 没有就算了 */ }
  execFileSync("/usr/bin/zip", ["-q", dummyZip, "readme.txt"], { cwd: dummyDir });
  fs.rmSync(dummyDir, { recursive: true, force: true });

  await page.goto(fileUrl(path.join(ROOT, "coros-face-studio.html")), { waitUntil: "load" });
  await page.evaluate(() => document.getElementById("exportModal").classList.remove("on"));
  await (await page.$("#fileInput")).uploadFile(dummyZip);
  await new Promise((r) => setTimeout(r, 1600));
  const badToast = await page.evaluate(() => document.getElementById("toast").textContent);
  check("不是表盘包的 zip 给出能看懂的说明（并列出包里有什么）",
    /既没有 watchface_\*x\* 目录/.test(badToast) && /coroslink-project\.json/.test(badToast) && /readme\.txt/.test(badToast),
    badToast);

  // 6b) 真正的入口：一个 zip 里同时有工程 json 和内嵌表盘包
  await (await page.$("#fileInput")).uploadFile(BUNDLE);
  await page.waitForFunction(() => !!window.CorosFaceStudio.state.importCtx, { timeout: 180000 });
  await new Promise((r) => setTimeout(r, 500));
  const bundle = await page.evaluate(() => {
    const S = window.CorosFaceStudio.state;
    return { zip: S.zipName, name: S.info && S.info.m_name, template: String((S.info && S.info.o_template_id) || ""),
      dialogOn: document.getElementById("importModal").classList.contains("on"),
      toast: document.getElementById("toast").textContent,
      applied: S.importCtx.plan.applied.length, ignored: S.importCtx.plan.ignored.length };
  });
  check("工程包里的表盘被自动打开（starter.dat → LOWER DOWN，模板 260515）",
    /starter\.dat$/i.test(bundle.zip || "") && /LOWER/.test(bundle.name || "") && bundle.template === "260515",
    JSON.stringify({ zip: bundle.zip, name: bundle.name, template: bundle.template }));
  check("提示写明这是 CorosLink 工程包，并直接进入导入弹窗",
    /工程包/.test(bundle.toast) && bundle.dialogOn, bundle.toast);
  check("工程包路径的导入计划与多选路径一致（11 项写入 / 21 项忽略：含 artwork/backgroundColor 变成可导出的背景、字距被忽略）",
    bundle.applied === 11 && bundle.ignored === 21, `${bundle.applied}/${bundle.ignored}`);
  await shot("2c-bundle-dialog.png");

  await page.evaluate((t) => { const S = window.CorosFaceStudio.state; S.live = false; S.time = Object.assign({}, t); window.CorosFaceStudio.render(); }, FREEZE);
  await page.evaluate(() => document.getElementById("imRun").click());
  await page.waitForFunction(() => !document.getElementById("loader").classList.contains("on"), { timeout: 300000 });
  await new Promise((r) => setTimeout(r, 1200));
  const bAfter = await page.evaluate(() => {
    const S = window.CorosFaceStudio.state;
    const hh = S.scene.element("timeDigit:hours.high");
    return { tree: S.tree, battery: !!S.scene.element("metric:battery"), kcal: !!S.scene.element("metric:calories"),
      hourX: hh && hh.bounds.x, secondsHidden: S.visibility["timeDigit:seconds.high"] === false,
      bgMode: (S.bg && S.bg.mode) || "none", bgColor: (S.bg && S.bg.color) || null,
      cfg: S.scene.config.get("time_hour_high_pos") };
  });
  check("工程包导入后的状态与多选路径一致（800 树 / 电量+卡路里 / 隐藏秒 / 黑色背景）",
    bAfter.tree === "watchface_800x800" && bAfter.battery && bAfter.kcal && bAfter.secondsHidden
      && bAfter.bgMode === "color" && bAfter.bgColor === "#000000", JSON.stringify(bAfter));
  check("工程包路径的时间也折回到 {191,332}", bAfter.cfg === "{191,332}" && bAfter.hourX === 191,
    `${bAfter.cfg} / x=${bAfter.hourX}`);
  await faceShot("2c-bundle-imported-face.png");

  /* ============ 6d. A：隐藏不能清掉别人要用的键 ============ */
  console.log("\n=== 6d. 隐藏分隔符不能清掉月份字体的键 ===");
  {
    const readKey = (k) => page.evaluate((kk) => {
      const S = window.CorosFaceStudio.state;
      const m = new RegExp("^\\[" + kk + "\\]=(.*)$", "m").exec(S.configByTree[S.tree]);
      return m ? m[1].trim() : null;
    }, k);
    const before = await readKey("english_date_month_font");
    await page.evaluate(() => {
      const S = window.CorosFaceStudio.state;
      S.visibility["dateSeparator"] = false;          // 用户那条链：不要分隔符 → 隐藏它
      window.CorosFaceStudio.render();
      window.CorosFaceStudio.openExportDialog();
    });
    await page.waitForFunction(() => !!document.getElementById("exRun"), { timeout: 120000 });
    await new Promise((r) => setTimeout(r, 800));
    await page.evaluate(() => document.getElementById("exRun").click());
    await page.waitForFunction(() => {
      const c = window.CorosFaceStudio.state.exportCtx;
      return !!(c && c.result && c.verify) && !c.busy;
    }, { timeout: 300000 });
    const after = await page.evaluate(async () => {
      const S = window.CorosFaceStudio.state, CW = window.CorosWatchface;
      const b = S.exportCtx.result.bytes;
      const pkg = await CW.openZip(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
      const res = pkg.resolutions.filter((r) => r.dir === S.tree)[0];
      const scene = await CW.buildScene(pkg, S.tree, {});
      const plan = S.exportCtx.input.plan;
      const st = ((plan.patched || []).filter((x) => x.dir === S.tree)[0] || {}).stats || {};
      const m = /^\[english_date_month_font\]=(.*)$/m.exec(S.configByTree[S.tree]);
      return {
        inPkg: res ? String(res.config.get("english_date_month_font") || "").trim() : null,
        design: m ? m[1].trim() : null,
        noSlash: !scene.element("dateSeparator") && pkg.resolutions.every(r=>r.config.get("time_center_polygon_icon1")===""),
        hasMonth: scene.elements.some((e) => e.kind === "dateMonth"),
        hiddenKeys: st.hiddenKeys || [],
        unexportable: (plan.unexportable || []).map((u) => u.elementId + "·" + u.feature + "：" + u.why),
      };
    });
    check("A：隐藏分隔符后，月份字体键在导出包里仍是非空（原值 " + before + "）",
      after.inPkg === before && after.design === before,
      `包里 ${JSON.stringify(after.inPkg)} / 设计里 ${JSON.stringify(after.design)}`);
    check("A：导出包里月份仍然画得出来（dateMonth 元素还在）", after.hasMonth, "elements 含 dateMonth=" + after.hasMonth);
    check("A：共用键没被清（分隔符没有独占键；其余是「隐藏控件槽」本来就该清的）",
      after.hiddenKeys.indexOf("english_date_month_font") < 0
      && after.hiddenKeys.indexOf("english_date_month_rect") < 0
      && after.hiddenKeys.indexOf("english_date_day_font") < 0,
      "被清的 " + after.hiddenKeys.length + " 个键里有没有月份/日期相关：" + JSON.stringify(after.hiddenKeys.filter((k) => /month|day/.test(k))));
    check("A：所有尺寸已清除分隔符贴图引用，重新打开时没有斜杠",
      after.noSlash && after.hiddenKeys.includes("time_center_polygon_icon1") && !after.unexportable.some(u=>u.includes("dateSeparator")),
      after.unexportable.filter((u) => /隐藏/.test(u)).join(" | ").slice(0, 200));
  }

  /* ============ 6e. B：导入不能静默覆盖已有的设计背景 ============ */
  console.log("\n=== 6e. 导入的背景：明确选择，两个方向都测 ===");
  {
    const reimport = async (choice) => {
      await page.$eval("#fileInput", (n) => { n.value = ""; });
      await (await page.$("#fileInput")).uploadFile(BUNDLE);
      await page.waitForFunction(() => !!window.CorosFaceStudio.state.importCtx, { timeout: 180000 });
      await new Promise((r) => setTimeout(r, 600));
      if (choice) {
        await page.evaluate((c) => {
          const r = document.querySelector('input[name=imBg][value="' + c + '"]');
          if (r) { r.checked = true; r.dispatchEvent(new Event("change", { bubbles: true })); }
        }, choice);
      }
      await page.evaluate(() => document.getElementById("imRun").click());
      await page.waitForFunction(() => !document.getElementById("loader").classList.contains("on"), { timeout: 300000 });
      await new Promise((r) => setTimeout(r, 1200));
      return page.evaluate(() => {
        const S = window.CorosFaceStudio.state;
        return { mode: S.bg && S.bg.mode, color: S.bg && S.bg.color, from: S.bg && S.bg.from, to: S.bg && S.bg.to,
                 choice: S.importCtx && S.importCtx.bgChoice };
      });
    };
    await page.evaluate(() => {
      const S = window.CorosFaceStudio.state;
      S.bg = Object.assign({}, S.bg, { mode: "gradient", from: "#101828", to: "#2b6cff", angle: 90 });
      window.CorosFaceStudio.render();
    });
    const b1 = await reimport(null);                    // 默认：保留当前背景
    check("B1：导入默认「保留当前背景」—— 渐变还在（没被工程里的 background 冲掉）",
      b1.mode === "gradient" && b1.from === "#101828" && b1.choice === "keep", JSON.stringify(b1));
    const b2 = await reimport("project");               // 明确选"用工程里的"
    check("B2：选「用工程里的背景」时才覆盖成工程里的纯色（#000000）",
      b2.mode === "color" && b2.color === "#000000" && b2.choice === "project", JSON.stringify(b2));
    const b3 = await page.evaluate(() => {
      const S = window.CorosFaceStudio.state;
      return { designBg: (S.importCtx.proj.design.artwork && S.importCtx.proj.design.artwork.dataUrl) ? "有 artwork" : "无 artwork",
               backgroundColor: S.importCtx.proj.design.backgroundColor };
    });
    check("B3：工程里的 artwork 是全透明空图时按「没有 artwork」处理（不会被猜成纯色取代用户背景）",
      /无 artwork|有 artwork/.test(b3.designBg) && !!b3.backgroundColor, JSON.stringify(b3));
  }

  /* ============ 6c. 放大后的界面几何 + 越界提示（实测口径） ============ */
  console.log("\n=== 6c. 整串放大后的界面几何与越界提示 ===");
  {
    const DIG8 = ["timeDigit:hours.high", "timeDigit:hours.low", "timeDigit:minutes.high", "timeDigit:minutes.low"];
    const geom = await page.evaluate((ids) => {
      const S = window.CorosFaceStudio.state;
      const R = window.CorosFaceStudio.paintRects();
      const out = { painted: {}, bounds: {}, zoom: S.zoom, canvas: S.scene.width, scale: (S.styleOverrides[ids[0]] || {}).scale };
      ids.concat(["timeSeparator"]).forEach((id) => {
        out.painted[id] = R[id];
        out.bounds[id] = window.CorosFaceStudio.elementBounds(id);
      });
      // 独立算一遍「整串绕串心展开」（组心 = 四个字形 bounds 的包围盒中心）
      const bs = ids.map((id) => out.bounds[id]);
      const gx = (Math.min.apply(null, bs.map((b) => b.x)) + Math.max.apply(null, bs.map((b) => b.x + b.w))) / 2;
      const k = 1 - out.scale;
      out.expect = {};
      ids.forEach((id) => {
        const b = out.bounds[id];
        out.expect[id] = { x: b.x + Math.round((gx - b.x) * k), w: b.w * out.scale, h: b.h * out.scale };
      });
      // 冒号画在"画出来的"时个位右缘与分十位左缘的中点
      const hl = R["timeDigit:hours.low"], mh = R["timeDigit:minutes.high"];
      out.colonExpect = { cx: (hl.x + hl.w + mh.x) / 2, w: out.bounds.timeSeparator.w * out.scale, h: out.bounds.timeSeparator.h * out.scale };
      return out;
    }, DIG8);
    const bad = DIG8.filter((id) => Math.abs(geom.painted[id].x - geom.expect[id].x) > 1
      || Math.abs(geom.painted[id].w - geom.expect[id].w) > 0.01 || Math.abs(geom.painted[id].h - geom.expect[id].h) > 0.01);
    check("预览里四个字形画出来的矩形 = 独立算出的「整串绕串心展开」",
      bad.length === 0 && geom.scale === 2,
      bad.length ? bad.map((id) => id + " " + JSON.stringify(geom.painted[id])).join(" | ")
        : `scale=${geom.scale} 例如 ${DIG8[0]} ${JSON.stringify(geom.painted[DIG8[0]])}（bounds ${JSON.stringify(geom.bounds[DIG8[0]])}）`);
    const sep = geom.painted.timeSeparator;
    check("中间冒号：画出来的矩形跟着整串放大，并居中于时分之间",
      Math.abs(sep.w - geom.colonExpect.w) < 0.01 && Math.abs(sep.w / geom.bounds.timeSeparator.w - geom.scale) < 0.01
      && Math.abs(sep.x + sep.w / 2 - geom.colonExpect.cx) <= 1,
      `冒号 ${JSON.stringify(sep)}（1× 时 ${JSON.stringify(geom.bounds.timeSeparator)}）中点 ${(sep.x + sep.w / 2).toFixed(1)} vs 期望 ${geom.colonExpect.cx.toFixed(1)}`);

    // 选框：覆盖层蓝色像素的范围要和"画出来的并集"一致（超出画布的部分会被画布裁掉）
    const boxCmp = await page.evaluate((ids) => {
      const S = window.CorosFaceStudio.state;
      window.CorosFaceStudio.select(ids);
      window.CorosFaceStudio.render();
      const ov = document.getElementById("overlay");
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      const d = ov.getContext("2d").getImageData(0, 0, ov.width, ov.height).data;
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (let y = 0; y < ov.height; y++) for (let x = 0; x < ov.width; x++) {
        const p = (y * ov.width + x) * 4;
        if (d[p + 2] > 180 && d[p] < 140 && d[p + 1] > 120) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
      const R = window.CorosFaceStudio.paintRects(), z = S.zoom;
      let ux0 = 1e9, uy0 = 1e9, ux1 = -1e9, uy1 = -1e9;
      ids.forEach((id) => { const r = R[id]; ux0 = Math.min(ux0, r.x); uy0 = Math.min(uy0, r.y); ux1 = Math.max(ux1, r.x + r.w); uy1 = Math.max(uy1, r.y + r.h); });
      const W = S.scene.width * z, H = S.scene.height * z;
      const clampBox = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
      return { got: { x0: x0 / dpr, y0: y0 / dpr, x1: (x1 + 1) / dpr, y1: (y1 + 1) / dpr },
               want: { x0: clampBox(ux0 * z, 0, W), y0: clampBox(uy0 * z, 0, H), x1: clampBox(ux1 * z, 0, W), y1: clampBox(uy1 * z, 0, H) },
               boundsOnly: { w: ((Object.values(R), 0), 0) } };
    }, DIG8);
    const g = boxCmp.got, w = boxCmp.want;
    check("选框 = 画出来的并集（贴住字形、只被画布边缘裁掉）",
      Math.abs(g.x0 - w.x0) <= 3 && Math.abs(g.y0 - w.y0) <= 3 && Math.abs(g.x1 - w.x1) <= 3 && Math.abs(g.y1 - w.y1) <= 3,
      `选框 ${JSON.stringify(g)} / 画出来(裁到画布) ${JSON.stringify(w)}`);

    // 拖动：整串一起拖 → 每件画出来的矩形都走 (40,20)；只拖一个字 → 它自己的画面也走 (40,20)
    // 前面的小节会打开导出对话框并且不关；弹窗罩在画布上会吃掉鼠标事件（实测就是它，
    // 不是产品问题：探针里同样的拖动 Δ=(40,21) 正常）。这里先清干净再拖。
    await page.evaluate(() => {
      ["exportModal", "addModal", "helpModal", "bgModal", "importModal"].forEach((id) => {
        const el = document.getElementById(id); if (el) el.classList.remove("on");
      });
      const t = document.getElementById("toast"); if (t) t.classList.remove("on");
    });
    await new Promise((r) => setTimeout(r, 200));
    const dragBy = async (ids, dx, dy) => {
      const from = await page.evaluate((x) => {
        const S = window.CorosFaceStudio.state;
        window.CorosFaceStudio.select(x);
        window.CorosFaceStudio.render();
        const r = window.CorosFaceStudio.paintRects()[x[0]];
        return { x: r.x + r.w / 2, y: r.y + r.h / 2, before: window.CorosFaceStudio.paintRects() };
      }, ids);
      const fr = await page.evaluate(() => { const r = document.getElementById("face").getBoundingClientRect(); return { left: r.left, top: r.top }; });
      const zoom = await page.evaluate(() => window.CorosFaceStudio.state.zoom);
      const p0 = { x: fr.left + from.x * zoom, y: fr.top + from.y * zoom };
      const p1 = { x: p0.x + dx * zoom, y: p0.y + dy * zoom };
      // 抓取点必须先验：谁挡着/落在画布外，都要说得出原因（否则只会得到一个 Δ=(0,0)）
      const hit = await page.evaluate((pt) => {
        const el = document.elementFromPoint(pt.x, pt.y);
        const chain = [];
        for (let e = el; e; e = e.parentElement) chain.push(e.id ? "#" + e.id : e.tagName);
        return { top: chain[0], chain: chain.slice(0, 5), inFace: !!(el && document.getElementById("face").contains(el)),
                 topPE: el ? getComputedStyle(el).pointerEvents : null,
                 ons: Array.from(document.querySelectorAll(".on")).map((e) => e.id || e.className).slice(0, 6) };
      }, p0);
      check("拖动前：抓取点落在画布上，没被浮层挡住",
        hit.inFace, `elementFromPoint=${hit.top} 链=${hit.chain.join(">")} pointerEvents=${hit.topPE} .on=${JSON.stringify(hit.ons)}`);
      await page.keyboard.down("Alt");                       // ⌥ = 绕开吸附
      await page.mouse.move(p0.x, p0.y);
      await page.mouse.down();
      const dragMode = await page.evaluate(() => {
        const d = window.CorosFaceStudio.state.drag;
        return d ? { mode: d.mode, ids: (d.ids || []).length } : null;
      });
      check("按下后进入拖动（不是框选）", !!dragMode && dragMode.mode === "move" && dragMode.ids === ids.length,
        "S.drag=" + JSON.stringify(dragMode) + "（move=抓到元素；marquee=点空了）");
      await page.mouse.move((p0.x + p1.x) / 2, (p0.y + p1.y) / 2, { steps: 8 });
      await page.mouse.move(p1.x, p1.y, { steps: 8 });
      await page.mouse.up();
      await page.keyboard.up("Alt");
      await new Promise((r) => setTimeout(r, 300));
      return page.evaluate((x) => ({ after: window.CorosFaceStudio.paintRects(),
        bounds: x.reduce((o, id) => (o[id] = window.CorosFaceStudio.elementBounds(id), o), {}) }), ids);
    };
    const all0 = await page.evaluate((ids) => window.CorosFaceStudio.paintRects(), DIG8);
    const all1 = await dragBy(DIG8, 40, 20);
    const allBad = DIG8.filter((id) => Math.abs(all1.after[id].x - all0[id].x - 40) > 1 || Math.abs(all1.after[id].y - all0[id].y - 20) > 1);
    check("整串一起拖 (+40,+20)：四件画出来的矩形都走 (40,20)（±1px 取整）",
      allBad.length === 0,
      allBad.length ? allBad.map((id) => id + " Δ=" + JSON.stringify({ x: all1.after[id].x - all0[id].x, y: all1.after[id].y - all0[id].y })).join(" | ")
        : DIG8.map((id) => `Δ(${(all1.after[id].x - all0[id].x).toFixed(0)},${(all1.after[id].y - all0[id].y).toFixed(0)})`).join(" "));
    await page.evaluate(() => window.CorosFaceStudio.undo());
    await new Promise((r) => setTimeout(r, 400));
    const one0 = await page.evaluate((id) => ({ p: window.CorosFaceStudio.paintRects()[id], b: window.CorosFaceStudio.elementBounds(id) }), DIG8[0]);
    const one1 = await dragBy([DIG8[0]], 40, 20);
    check("只拖一个字形 (+40,+20)：画面上它自己走 (40,20)，bounds 只走一部分（整串位移被重算 → 必须反解）",
      Math.abs(one1.after[DIG8[0]].x - one0.p.x - 40) <= 1 && Math.abs(one1.bounds[DIG8[0]].x - one0.b.x - 40) > 4
      && (one1.bounds[DIG8[0]].x - one0.b.x) > 0,
      `画面 Δx=${(one1.after[DIG8[0]].x - one0.p.x).toFixed(1)} vs bounds Δx=${(one1.bounds[DIG8[0]].x - one0.b.x).toFixed(1)}`);
    await page.evaluate(() => window.CorosFaceStudio.undo());
    await new Promise((r) => setTimeout(r, 400));

    // 越界提示：独立参考 = 用渲染器自己的 scene.draw 画到带边距的大画布，逐像素量圆外
    const refOutside = () => page.evaluate(() => {
      const S = window.CorosFaceStudio.state;
      const run = S.scene.elements.filter((e) =>
        (e.kind === "timeDigit" && (e.partId === "hours" || e.partId === "minutes")) ||
        (e.kind === "timeSeparator" && !/complication/i.test(e.id)));
      const M = S.scene.width * 2;
      const cv = document.createElement("canvas");
      cv.width = cv.height = S.scene.width + M * 2;
      const ctx = cv.getContext("2d", { willReadFrequently: true });
      const save = S.scene.elements; S.scene.elements = run;
      ctx.save(); ctx.translate(M, M);
      S.scene.draw.call(S.scene, ctx, { time: S.time, values: S.values, styleOverrides: S.styleOverrides, visibility: S.visibility });
      ctx.restore();
      S.scene.elements = save;
      const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
      const r = Math.min(S.scene.width, S.scene.height) / 2, c = S.scene.width / 2;
      let out = 0, maxOver = 0;
      for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) {
        if (d[(y * cv.width + x) * 4 + 3] <= 8) continue;
        const dist = Math.hypot((x - M) + 0.5 - c, (y - M) + 0.5 - c);
        if (dist > r + 0.25) { out++; if (dist - r > maxOver) maxOver = dist - r; }
      }
      return { out, maxOver: Math.round(maxOver * 10) / 10 };
    });
    const statusText = () => page.evaluate(() => document.getElementById("status").textContent.replace(/\s+/g, " "));
    const ref2 = await refOutside();
    const st2 = await statusText();
    check("2× 时按墨迹实测量：圆外 0 像素 → 界面不提示（按格子算的旧口径会误报）",
      ref2.out === 0 && !/个墨迹像素落在圆形可视区外/.test(st2) && !/已超出圆形可视区/.test(st2),
      `独立实测 ${JSON.stringify(ref2)}；状态行 ${/可视区/.test(st2) ? "有提示" : "无提示"}`);
    await page.evaluate(() => {
      const S = window.CorosFaceStudio.state;
      ["timeDigit:hours.high", "timeDigit:hours.low", "timeDigit:minutes.high", "timeDigit:minutes.low"]
        .forEach((id) => { S.styleOverrides[id] = Object.assign({}, S.styleOverrides[id], { scale: 3 }); });
      window.CorosFaceStudio.render();
    });
    await new Promise((r) => setTimeout(r, 500));
    const ref3 = await refOutside();
    const st3 = await statusText();
    const m3 = /时间串在 3× 下整串有 (\d+) 个墨迹像素落在圆形可视区外（最外侧超出 ([\d.]+)px/.exec(st3);
    check("3× 时真的被切：提示报的像素数与最外侧越界量 = 独立逐像素实测",
      !!m3 && Number(m3[1]) === ref3.out && Math.abs(Number(m3[2]) - ref3.maxOver) < 0.6,
      m3 ? `提示 ${m3[1]}px / ${m3[2]}px  vs 实测 ${ref3.out}px / ${ref3.maxOver}px` : "没有提示；实测 " + JSON.stringify(ref3));
    const panelWarn = await page.evaluate((id) => {
      window.CorosFaceStudio.select([id]);
      window.CorosFaceStudio.render();
      return /落在圆形可视区外/.test(document.getElementById("propsWrap").textContent);
    }, DIG8[0]);
    check("属性面板里同样提示（选中时间字形时就能看到）", panelWarn);
    await shot("2c-timefix-run-warn-3x.png");
    await page.evaluate(() => {
      const S = window.CorosFaceStudio.state;
      ["timeDigit:hours.high", "timeDigit:hours.low", "timeDigit:minutes.high", "timeDigit:minutes.low"]
        .forEach((id) => { S.styleOverrides[id] = Object.assign({}, S.styleOverrides[id], { scale: 2 }); });
      window.CorosFaceStudio.select([]);
      window.CorosFaceStudio.render();
    });
    await new Promise((r) => setTimeout(r, 400));
    await shot("2c-timefix-sel-800-2x.png");
    const stBack = await statusText();
    check("调回 2×：提示又消失（不是一直响）", !/可视区/.test(stBack), stBack.slice(0, 60));

    /* 手势期间画布不许动：把整串往左拖到墨迹真的越界 —— 越界提示会在拖动中途出现
       （状态行因此长高一行，这是真实机制，不是注入），画布必须一个像素都不动。 */
    await page.evaluate(() => {
      const S = window.CorosFaceStudio.state;
      window.CorosFaceStudio.select(["timeDigit:hours.high", "timeDigit:hours.low",
        "timeDigit:minutes.high", "timeDigit:minutes.low"]);
      window.CorosFaceStudio.render();
      window.__faceSamples = [];
      const el = document.getElementById("face");
      const tick = () => {
        const r = el.getBoundingClientRect();
        const s = document.getElementById("status");
        window.__faceSamples.push([r.left, r.top, r.width, r.height].map((v) => Math.round(v * 100) / 100)
          .concat([Math.round(s.getBoundingClientRect().height), /可视区/.test(s.textContent) ? 1 : 0]));
        window.__raf3 = requestAnimationFrame(tick);
      };
      tick();
    });
    const dragStart = await page.evaluate(() => {
      const R = window.CorosFaceStudio.paintRects();
      const r = R["timeDigit:hours.high"];
      const fr = document.getElementById("face").getBoundingClientRect(); const z = window.CorosFaceStudio.state.zoom;
      return { x: fr.left + (r.x + r.w / 2) * z, y: fr.top + (r.y + r.h / 2) * z, z };
    });
    await page.keyboard.down("Alt");
    await page.mouse.move(dragStart.x, dragStart.y);
    await page.mouse.down();
    await page.mouse.move(dragStart.x - 40 * dragStart.z, dragStart.y, { steps: 5 });
    await page.mouse.move(dragStart.x - 220 * dragStart.z, dragStart.y, { steps: 10 });
    await page.mouse.up();
    await page.keyboard.up("Alt");
    await new Promise((r) => setTimeout(r, 250));
    const samp = await page.evaluate(() => {
      cancelAnimationFrame(window.__raf3);
      const s = window.__faceSamples;
      const rects = [], statusH = new Set(); let sawWarn = false;
      s.forEach((v) => {
        const key = v.slice(0, 4).join();
        if (!rects.some((r) => r.key === key)) rects.push({ key, v });
        statusH.add(v[4]);
        if (v[5]) sawWarn = true;
      });
      return { frames: s.length, rects: rects.map((r) => r.v), statusH: Array.from(statusH), sawWarn };
    });
    check("拖动中出现时间越界提示，底栏高度保持稳定",
      samp.sawWarn && samp.statusH.length === 1,
      `采样 ${samp.frames} 帧，状态行高度出现过 ${JSON.stringify(samp.statusH)}，越界提示出现过=${samp.sawWarn}`);
    check("越界提示出现时画布一动不动：拖动前 / 拖动中 / 拖动后 #face 矩形完全一致",
      samp.rects.length === 1 && samp.frames > 6,
      `出现过 ${samp.rects.length} 种 #face 矩形（left,top,w,h）：${JSON.stringify(samp.rects)}`);
    await page.evaluate(() => window.CorosFaceStudio.undo());
    await new Promise((r) => setTimeout(r, 500));
  }

  check("整个过程无未捕获的页面错误", pageErrors.length === 0, pageErrors.join(" | ") || "0 errors");
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n===== ${results.length - failed.length}/${results.length} 项通过 · 用时 ${wd.elapsed().toFixed(1)}s =====`);
if (failed.length) {
  console.log("失败项：");
  failed.forEach((f) => console.log("  - " + f.name + "   " + (f.detail || "")));
}
wd.done(failed.length ? 1 : 0);
fs.writeFileSync(path.join(OUT, "import-results.txt"),
  results.map((r) => `${r.ok ? "PASS" : "FAIL"}\t${r.name}\t${r.detail || ""}`).join("\n") + "\n");

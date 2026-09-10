/*
 * project.mjs — second, independent test case.
 *
 * Reproduces the layout of the user's own CorosLink project
 * (/Users/yangqian/Downloads/LOWER DOWN/coroslink-project.json) on top of the
 * official LOWER DOWN archive, using only the public renderer API:
 *
 *   openZip -> setConfigValues (separateAutoTime) -> buildScene
 *   -> setElementBounds (layoutOffsets) -> buildScene again -> draw
 *
 * Writes .scratch/test/out/project-sidebyside.png and prints a numeric region
 * table against CorosLink's own 800x800 render (preview.png).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { installWatchdog } from "./watchdog.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const PROJECT = "/Users/yangqian/Downloads/LOWER DOWN";
const OUT = path.join(__dirname, "out");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

fs.mkdirSync(OUT, { recursive: true });

function fileUrl(p) {
  return "file://" + p.split("/").map(encodeURIComponent).join("/");
}

const project = JSON.parse(fs.readFileSync(path.join(PROJECT, "coroslink-project.json"), "utf8"));
const design = project.design;

async function runner(cfg) {
  const H = window.Harness;
  const CW = window.CorosWatchface;
  const zipBuf = await H.loadBinary(cfg.zipUrl);
  const pkg = await CW.openZip(zipBuf);
  const dir = cfg.dir;
  const resolution = pkg.resolutions.find((r) => r.dir === dir);
  const W = resolution.width;
  const H_ = resolution.height;
  const notes = [];

  // ---- 1. separateAutoTime: fold the auto-aligned run back into four digits,
  //         exactly as CorosLink's buildSeparateTimeOverrides does.
  let text = resolution.configText;
  if (cfg.separateAutoTime) {
    const auto = CW.parseConfigRect(resolution.config.get("autoalign_time_rect"));
    const font = resolution.spriteFolders.find(
      (f) => f.folder === (resolution.config.get("autoalign_time_font") || "").replace(/\\/g, "/")
    );
    const sample = font && font.files[0];
    const colonValue = (resolution.config.get("autoalign_time_colon_icon") || "").replace(/\\/g, "/");
    const colon = colonValue
      ? resolution.icons.find((i) => i.path === dir + "/" + colonValue)
      : null;
    if (auto && sample && font) {
      const colonWidth = colon ? colon.width : 0;
      const total = sample.width * 4 + colonWidth;
      const x = Math.round((auto.x0 + auto.x1 - total) / 2);
      const y = Math.round((auto.y0 + auto.y1 - sample.height) / 2);
      const values = {
        watchface_time_format: "0",
        time_hour_high_pos: `{${x},${y}}`,
        time_hour_high_font: resolution.config.get("autoalign_time_font"),
        time_hour_low_pos: `{${x + sample.width},${y}}`,
        time_hour_low_font: resolution.config.get("autoalign_time_font"),
        time_minute_high_pos: `{${x + sample.width * 2 + colonWidth},${y}}`,
        time_minute_high_font: resolution.config.get("autoalign_time_font"),
        time_minute_low_pos: `{${x + sample.width * 3 + colonWidth},${y}}`,
        time_minute_low_font: resolution.config.get("autoalign_time_font")
      };
      if (colonValue) values.colon_icon = colonValue;
      pkg.resolutions.find((r) => r.dir === dir).configText = text;
      const tmpScene = await CW.buildScene(pkg, dir, { configText: text });
      text = CW.setConfigValues(tmpScene, values);
      notes.push(
        `separateAutoTime: font ${font.folder}, sample ${sample.width}x${sample.height}, ` +
        `colon ${colonWidth}, run origin {${x},${y}}`
      );
    }
  }

  // ---- 2. Fixed metrics the project switched on, but which the archive leaves
  //         blank: synthesise a rect from the metric's centre fraction.
  if (cfg.enableMetrics && cfg.enableMetrics.length) {
    const props = {
      battery: { rectKey: "battery_level_rect", fontKey: "battery_level_font", font: "11x20", digits: 3, cx: 0.5, cy: 0.9 },
      calories: { rectKey: "kcal_rect", fontKey: "kcal_font", font: "11x20", digits: 5, cx: 0.25, cy: 0.86 }
    };
    const values = {};
    for (const id of cfg.enableMetrics) {
      const p = props[id];
      if (!p) continue;
      const folder = resolution.spriteFolders.find((f) => f.folder === p.font);
      const gw = folder ? folder.files[0].width : 10;
      const gh = folder ? folder.files[0].height : 20;
      const w = gw * p.digits;
      const h = gh;
      const x0 = Math.round(p.cx * W - w / 2);
      const y0 = Math.round(p.cy * H_ - h / 2);
      values[p.rectKey] = `{${x0},${y0},${x0 + w},${y0 + h},hcenter|vcenter}`;
      values[p.fontKey] = p.font;
      notes.push(`${id}: synthesised ${p.rectKey}=${values[p.rectKey]} (archive had it empty); ` +
        `CorosLink derives this from centre ${p.cx}/${p.cy}, which is not in the archive either`);
    }
    pkg.resolutions.find((r) => r.dir === dir).configText = text;
    const tmpScene = await CW.buildScene(pkg, dir, { configText: text });
    text = CW.setConfigValues(tmpScene, values);
  }

  // ---- 3. build the scene, then apply layoutOffsets through setElementBounds
  let scene = await CW.buildScene(pkg, dir, { configText: text });
  const before = new Map(scene.elements.map((e) => [e.id, { ...e.bounds }]));
  const offsets = cfg.layoutOffsets || {};
  // Every key that belongs to a group shifts once, so every element whose keys
  // map to that group is moved (hours.high AND hours.low, etc.).
  for (const el of scene.elements) {
    const keys = [].concat(el.posKeys || [], el.rectKeys || [], el.linkedKeys || [], el.fontKey ? [el.fontKey] : [], el.visibleKey ? [el.visibleKey] : []);
    let group = null;
    for (const key of keys) {
      const g = CW.layoutGroupForConfigKey(key);
      if (g && offsets[g]) { group = g; break; }
    }
    if (!group) continue;
    const { dx, dy } = offsets[group];
    CW.setElementBounds(scene, el.id, { x: el.bounds.x + dx, y: el.bounds.y + dy });
  }
  for (const [id, b] of before) {
    const el = scene.element(id);
    if (!el) continue;
    if (el.bounds.x !== b.x || el.bounds.y !== b.y) {
      notes.push(`offset applied to ${id} (${el.posKeys.concat(el.rectKeys).join(",") || "-"}): ` +
        `dx=${el.bounds.x - b.x} dy=${el.bounds.y - b.y}`);
    }
  }
  // Rebuild from the patched text so the scene reflects the new config.
  scene = await CW.buildScene(pkg, dir, { configText: scene.configText });

  // ---- 4. style overrides / visibility from the project
  const styleOverrides = {};
  const timeStyles = cfg.timeStyles || {};
  if (timeStyles.hours) {
    styleOverrides["timeDigit:hours.high"] = timeStyles.hours;
    styleOverrides["timeDigit:hours.low"] = timeStyles.hours;
  }
  if (timeStyles.minutes) {
    styleOverrides["timeDigit:minutes.high"] = timeStyles.minutes;
    styleOverrides["timeDigit:minutes.low"] = timeStyles.minutes;
  }
  if (cfg.dateStyles) Object.assign(styleOverrides, cfg.dateStyles);
  if (cfg.metricStyles) {
    for (const [id, st] of Object.entries(cfg.metricStyles)) {
      styleOverrides["metric:" + id] = Object.assign({}, styleOverrides["metric:" + id], st);
    }
  }
  // CorosLink's layerVisibility is keyed by its own layer ids ("seconds",
  // "complication", "hours", ...), which are neither our element ids nor our
  // kinds, so match on id substring / kind.
  const visibility = {};
  const hiddenKeys = Object.entries(cfg.layerVisibility || {})
    .filter(([, v]) => v === false)
    .map(([k]) => k.toLowerCase());
  for (const el of scene.elements) {
    const id = el.id.toLowerCase();
    if (hiddenKeys.some((k) => id.indexOf(k) >= 0 || el.kind.toLowerCase() === k)) {
      visibility[el.id] = false;
    }
  }

  // ---- 5. render: project artwork as backdrop, then the face
  const size = cfg.size;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = cfg.backgroundColor || "#000000";
  ctx.fillRect(0, 0, size, size);
  if (cfg.artworkUrl) {
    const art = await H.loadImageEl(cfg.artworkUrl);
    ctx.drawImage(art, 0, 0, size, size);
    notes.push(`artwork ${art.naturalWidth}x${art.naturalHeight} drawn as the background`);
  }
  const scale = size / scene.width;
  ctx.save();
  ctx.scale(scale, scale);
  scene.draw(ctx, {
    time: cfg.time,
    values: cfg.values,
    styleOverrides,
    visibility,
    visibilityBackground: true
  });
  ctx.restore();

  // ---- 6. compare with CorosLink's own render
  const refImg = await H.loadImageEl(cfg.referenceUrl);
  const refCanvas = document.createElement("canvas");
  refCanvas.width = size;
  refCanvas.height = size;
  const rctx = refCanvas.getContext("2d", { willReadFrequently: true });
  rctx.fillStyle = "#000000";
  rctx.fillRect(0, 0, size, size);
  rctx.drawImage(refImg, 0, 0, size, size);

  const aMask = H.darkMask(ctx, size, size);
  const bMask = H.darkMask(rctx, size, size);
  const stats = H.diffStats(bMask, aMask);

  // Bright-pixel mask (the project draws white text on black).
  const brightA = (() => {
    const d = ctx.getImageData(0, 0, size, size).data;
    const m = new Uint8Array(size * size);
    for (let i = 0, p = 0; i < m.length; i++, p += 4) {
      m[i] = d[p] > 140 && d[p + 1] > 140 ? 1 : 0;
    }
    return m;
  })();
  const brightB = (() => {
    const d = rctx.getImageData(0, 0, size, size).data;
    const m = new Uint8Array(size * size);
    for (let i = 0, p = 0; i < m.length; i++, p += 4) {
      m[i] = d[p] > 140 && d[p + 1] > 140 ? 1 : 0;
    }
    return m;
  })();
  const brightRegionsA = H.regions(brightA, size, size);
  const brightRegionsB = H.regions(brightB, size, size);

  const sbs = H.sideBySide([refCanvas, canvas], 0.5);
  return {
    size,
    scale,
    faceWidth: scene.width,
    stats,
    brightRegionsA,
    brightRegionsB,
    notes,
    elements: scene.elements.map((el) => ({
      id: el.id, kind: el.kind,
      x: +el.bounds.x.toFixed(1), y: +el.bounds.y.toFixed(1),
      w: +el.bounds.w.toFixed(1), h: +el.bounds.h.toFixed(1)
    })),
    sbsPng: H.toDataUrl(sbs),
    renderPng: H.toDataUrl(H.sideBySide([canvas], 1)),
    refPng: H.toDataUrl(H.sideBySide([refCanvas], 1))
  };
}

const wd = installWatchdog(180, "project.mjs");
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--allow-file-access-from-files", "--disable-web-security", "--no-sandbox"]
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 1200 });
  page.on("pageerror", (e) => console.log("  [pageerror]", e.message));
  page.on("console", (m) => {
    const t = m.text();
    if (!/Failed to load resource/.test(t)) console.log("  [page]", t);
  });
  await page.goto(fileUrl(path.join(__dirname, "page.html")), { waitUntil: "load" });

  const res = await page.evaluate(runner, {
    zipUrl: fileUrl(path.join(ROOT, "LOWER DOWN-1e23bb3a.zip")),
    dir: "watchface_800x800",
    referenceUrl: fileUrl(path.join(PROJECT, "preview.png")),
    artworkUrl: design.artwork && design.artwork.dataUrl,
    size: 800,
    backgroundColor: design.backgroundColor,
    separateAutoTime: !!design.separateAutoTime,
    enableMetrics: Object.entries(design.metricChanges || {})
      .filter(([, v]) => v)
      .map(([k]) => k),
    timeStyles: design.timeStyles,
    dateStyles: design.dateStyles,
    metricStyles: design.metricStyles,
    layoutOffsets: design.layoutOffsets,
    layerVisibility: design.layerVisibility,
    time: { hour: 8, minute: 35, second: 48, weekdayIndex: 1, month: 9, day: 8 },
    values: {}
  });

  const dir = path.join(OUT, "project");
  fs.mkdirSync(dir, { recursive: true });
  for (const [name, key] of [["sidebyside", "sbsPng"], ["render", "renderPng"], ["reference", "refPng"]]) {
    fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(res[key].split(",")[1], "base64"));
  }

  console.log(`\n=== project (LOWER DOWN coroslink-project.json) render ${res.size}px ===`);
  // 注意：res.stats 是 darkMask 口径（黑底上"不亮且不透明"的区域）的 IoU，与 phase 1 报的
  // 数字同口径；亮墨口径只用于下面的区域带对比，别把这两个数字混起来。
  console.log(`  mask IoU (dark-mask, phase-1 口径) vs CorosLink preview.png: ${res.stats.iou.toFixed(4)}`);
  console.log(`  onlyCorosLink ${res.stats.onlyOracle}  onlyRenderer ${res.stats.onlyRender}  both ${res.stats.both}`);
  console.log("  notes:");
  for (const n of res.notes) console.log("    - " + n);
  console.log("  bright-ink row bands (x runs in face px):");
  const s = res.scale;
  const n = Math.max(res.brightRegionsB.length, res.brightRegionsA.length);
  for (let i = 0; i < n; i++) {
    const b = res.brightRegionsB[i];
    const a = res.brightRegionsA[i];
    const fmt = (r) =>
      r
        ? `y ${(r.y0 / s).toFixed(0)}..${(r.y1 / s).toFixed(0)}  x ` +
          r.runs.map(([p, q]) => `${(p / s).toFixed(0)}..${(q / s).toFixed(0)}`).join(", ")
        : "(none)";
    console.log(`    band ${i} corosLink: ${fmt(b)}`);
    console.log(`    band ${i} renderer : ${fmt(a)}`);
  }
  console.log("  elements:");
  for (const el of res.elements) {
    console.log(`    ${el.id.padEnd(26)} ${el.kind.padEnd(14)} x=${String(el.x).padStart(7)} y=${String(el.y).padStart(7)} w=${String(el.w).padStart(7)} h=${String(el.h).padStart(7)}`);
  }
} finally {
  await browser.close();
}
console.log(`用时 ${wd.elapsed().toFixed(1)}s`);
wd.done(process.exitCode || 0);

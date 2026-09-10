/*
 * compare.mjs — puppeteer-core driver for the COROS renderer.
 *
 * Usage:  node compare.mjs [case]
 *   case: lower | large | all   (default: all)
 *
 * Writes comparison composites into .scratch/test/out/ and prints a numeric
 * region table (oracle vs render, in *face* pixels at the oracle's scale).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { installWatchdog } from "./watchdog.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.join(__dirname, "out");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

fs.mkdirSync(OUT, { recursive: true });

const CASES = {
  lower: {
    zip: path.join(ROOT, "LOWER DOWN-1e23bb3a.zip"),
    dir: "watchface_800x800",
    oracle: path.join(__dirname, "oracle", "lower_800_customize.png"),
    size: 1000,
    time: { hour: 8, minute: 35, second: 48, weekdayIndex: 0, month: 10, day: 10 },
    values: { steps: "8034" },
    dateSlash: { glyph: "/", heightRatio: 0.83 },
    labels: ["control slot", "time + seconds", "date"]
  },
  large: {
    zip: path.join(ROOT, "LARGE-5d53f245.zip"),
    dir: "watchface_280x280",
    oracle: path.join(__dirname, "oracle", "large_280_customize.png"),
    size: 1000,
    time: { hour: 8, minute: 35, second: 48, weekdayIndex: 0, month: 10, day: 24 },
    values: { steps: "8034" },
    // LARGE's shipped preview uses a short mid-height dash, not a slash.
    dateSlash: { glyph: "-", heightRatio: 0.125 },
    labels: ["date row", "time run", "control slot"]
  },
  // Secondary: LOWER's 800x800 preview is the *280* tree rendered at 800 px.
  lower280: {
    zip: path.join(ROOT, "LOWER DOWN-1e23bb3a.zip"),
    dir: "watchface_280x280",
    // LOWER's ZIP ships an 800x800 preview only under watchface_240x240/.  Its
    // geometry matches the *280* tree at 800/280 = 2.857 (week ink lands at
    // 99.8..135.1 in 280-space; the 280 tree's english_week sprite centred in
    // its rect predicts 99..134), so that tree is rendered here.
    oracle: path.join(__dirname, "oracle", "lower_240tree_customize.png"),
    size: 800,
    time: { hour: 8, minute: 35, second: 48, weekdayIndex: 0, month: 10, day: 24 },
    values: { steps: "8034" },
    dateSlash: { glyph: "/", heightRatio: 0.83 },
    labels: ["control slot", "time + seconds", "date"]
  }
};

function fileUrl(p) {
  return "file://" + p.split("/").map(encodeURIComponent).join("/");
}

async function runner(cfg) {
  const H = window.Harness;
  const zipBuf = await H.loadBinary(cfg.zipUrl);
  const pkg = await CorosWatchface.openZip(zipBuf);
  const scene = await CorosWatchface.buildScene(pkg, cfg.dir, {
    autoTimeLayout: cfg.autoTimeLayout,
    controlIconLayout: cfg.controlIconLayout,
    dateSlash: cfg.dateSlash
  });
  const renderOpts = {
    time: cfg.time,
    values: cfg.values,
    visibility: { background: false }
  };
  const renderCanvas = H.renderScene(scene, cfg.size, renderOpts);
  const oracleImg = await H.loadImageEl(cfg.oracleUrl);
  const oracleCanvas = document.createElement("canvas");
  oracleCanvas.width = oracleImg.naturalWidth;
  oracleCanvas.height = oracleImg.naturalHeight;
  const octx = oracleCanvas.getContext("2d", { willReadFrequently: true });
  octx.drawImage(oracleImg, 0, 0);

  const w = cfg.size, h = cfg.size;
  const rctx = renderCanvas.getContext("2d", { willReadFrequently: true });
  // Oracle previews are RGBA art with no background layer; normalise the oracle
  // to the same pixel grid as our render before comparing.
  let oCanvas = oracleCanvas;
  if (oracleCanvas.width !== w || oracleCanvas.height !== h) {
    oCanvas = document.createElement("canvas");
    oCanvas.width = w; oCanvas.height = h;
    oCanvas.getContext("2d").drawImage(oracleCanvas, 0, 0, w, h);
  }
  const oMask = H.artMask(oCanvas.getContext("2d", { willReadFrequently: true }), w, h);
  const rMask = H.artMask(rctx, w, h);

  const oRegions = H.regions(oMask, w, h);
  const rRegions = H.regions(rMask, w, h);
  const stats = H.diffStats(oMask, rMask);

  // Per-element ink comparison: for every element the editor would expose, take
  // its design bounds (scaled to render pixels) and measure the ink bbox inside
  // that window in both images.  This is the table that actually proves
  // placement, because it does not depend on how runs get merged.
  const sc = w / scene.width;
  const rois = scene.elements
    .filter((el) => el.kind !== "background" && el.defaultVisible !== false)
    .map((el) => {
      const b = el.bounds;
      // The autoTime / dateSeparator ink can sit slightly outside the box.
      const pad = el.kind === "autoTime" || el.kind === "dateSeparator" ? 3 : 0;
      // Inset by one *render* pixel so the bilinear edge bleed of a sprite that
      // sits exactly on the rect boundary is not reported as ink outside it.
      const x0 = Math.max(0, Math.floor((b.x - pad) * sc) + 1);
      const y0 = Math.max(0, Math.floor((b.y - pad) * sc) + 1);
      const x1 = Math.min(w - 1, Math.ceil((b.x + b.w + pad) * sc) - 1);
      const y1 = Math.min(h - 1, Math.ceil((b.y + b.h + pad) * sc) - 1);
      const box = (mask) => {
        let bx0 = 1e9, by0 = 1e9, bx1 = -1, by1 = -1, count = 0;
        for (let y = y0; y <= y1; y++) {
          for (let x = x0; x <= x1; x++) {
            if (mask[y * w + x]) {
              count++;
              if (x < bx0) bx0 = x;
              if (x > bx1) bx1 = x;
              if (y < by0) by0 = y;
              if (y > by1) by1 = y;
            }
          }
        }
        return count ? { x0: bx0, y0: by0, x1: bx1, y1: by1, count } : null;
      };
      return { id: el.id, kind: el.kind, oracle: box(oMask), render: box(rMask) };
    });

  const oVis = H.maskToCanvas(oMask, w, h, [0, 0, 0]);
  const rVis = H.maskToCanvas(rMask, w, h, [0, 0, 0]);
  const overlay = H.composite(oVis, rVis, 1, "overlay");
  const sbs = H.sideBySide([oVis, rVis, overlay], 0.5);

  // API smoke test: hitTest at an element's centre must return it, and
  // patchConfig must round-trip a moved rect without disturbing the file.
  const hitOk = [];
  for (const el of scene.elements) {
    // Hidden-by-default elements are not drawn, so they are not hit-testable
    // unless the caller turns them on.
    if (el.bounds.w <= 0 || el.bounds.h <= 0 || el.defaultVisible === false) continue;
    const hit = scene.hitTest(el.bounds.x + el.bounds.w / 2, el.bounds.y + el.bounds.h / 2);
    hitOk.push({ id: el.id, hit: hit ? hit.id : null });
  }
  const patchTarget = scene.elements.find((e) => e.kind === "weekday") || scene.elements[0];
  const patched = scene.patchConfig(patchTarget.id, {
    x: patchTarget.bounds.x + 7, y: patchTarget.bounds.y - 3,
    w: patchTarget.bounds.w, h: patchTarget.bounds.h
  });
  const patchChecks = {
    lineCountSame: patched.split(/\r?\n/).length === scene.configText.split(/\r?\n/).length,
    crlfPreserved: (patched.match(/\r\n/g) || []).length === (scene.configText.match(/\r\n/g) || []).length,
    containsNewRect: /-?\d+,-?\d+/.test(patched),
    commentPreserved: (patched.match(/^\s*\/\//gm) || []).length === (scene.configText.match(/^\s*\/\//gm) || []).length,
    reparseHasBothKeys: (() => {
      const m = CorosWatchface.parseWatchfaceConfigText(patched);
      return m.has("english_date_week_rect") && m.get("english_date_week_rect").indexOf("hcenter") >= 0;
    })()
  };

  // Element geometry dump, for cross-checking against the oracle numbers.
  const elements = scene.elements.map((el) => ({
    id: el.id, kind: el.kind, label: el.label,
    x: +el.bounds.x.toFixed(2), y: +el.bounds.y.toFixed(2),
    w: +el.bounds.w.toFixed(2), h: +el.bounds.h.toFixed(2),
    posKeys: el.posKeys, rectKeys: el.rectKeys
  }));

  return {
    size: cfg.size,
    scale: cfg.size / scene.width,
    faceWidth: scene.width,
    stats,
    oRegions, rRegions, rois,
    hitOk, patchChecks,
    elements,
    overlayPng: H.toDataUrl(overlay),
    sbsPng: H.toDataUrl(sbs),
    oraclePng: H.toDataUrl(H.sideBySide([oVis], 1)),
    renderPng: H.toDataUrl(H.sideBySide([rVis], 1))
  };
}

function writeDataUrl(file, dataUrl) {
  const b64 = dataUrl.split(",")[1];
  fs.writeFileSync(file, Buffer.from(b64, "base64"));
}

function face(v, scale) {
  return (v / scale).toFixed(1);
}

function printTable(name, res) {
  const s = res.scale;
  console.log(`\n=== ${name}  (face ${res.faceWidth}px, render ${res.size}px, scale ${s.toFixed(4)}) ===`);
  console.log(
    `  alpha-mask IoU ${res.stats.iou.toFixed(4)}  ` +
    `oracle-only ${res.stats.onlyOracle}  render-only ${res.stats.onlyRender}  both ${res.stats.both}`
  );
  console.log("  per-element ink bbox (face px, oracle vs render):");
  console.log(
    "    " + "element".padEnd(24) + "kind".padEnd(15) +
    "oracle x0..x1  y0..y1".padEnd(30) + "render x0..x1  y0..y1".padEnd(30) + "d(x0,x1,y0,y1)"
  );
  for (const r of res.rois) {
    const o = r.oracle, rr = r.render;
    const f = (v) => face(v, s);
    if (!o || !rr) {
      console.log(`    ${r.id.padEnd(24)}${r.kind.padEnd(15)}${o ? "oracle only" : rr ? "render only" : "(no ink)"}`);
      continue;
    }
    const d = [rr.x0 - o.x0, rr.x1 - o.x1, rr.y0 - o.y0, rr.y1 - o.y1].map((v) => v / s);
    const worst = Math.max(...d.map(Math.abs));
    const flag = worst <= 2 ? "ok " : worst <= 4 ? "~  " : "***";
    console.log(
      `    ${r.id.padEnd(24)}${r.kind.padEnd(15)}` +
      `${(f(o.x0) + ".." + f(o.x1) + "  " + f(o.y0) + ".." + f(o.y1)).padEnd(30)}` +
      `${(f(rr.x0) + ".." + f(rr.x1) + "  " + f(rr.y0) + ".." + f(rr.y1)).padEnd(30)}` +
      `${d.map((v) => (v >= 0 ? "+" : "") + v.toFixed(1)).join(",")}  ${flag}`
    );
  }
}

const wd = installWatchdog(240, "compare.mjs");
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: [
    "--allow-file-access-from-files",
    "--disable-web-security",
    "--no-sandbox",
    "--hide-scrollbars"
  ]
});

try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 1200 });
  page.on("console", (m) => {
    const t = m.text();
    if (!/Failed to load resource/.test(t)) console.log("  [page]", t);
  });
  page.on("pageerror", (e) => console.log("  [pageerror]", e.message));
  await page.goto(fileUrl(path.join(__dirname, "page.html")), { waitUntil: "load" });

  const which = (process.argv[2] || "all").toLowerCase();
  const names = which === "all" ? Object.keys(CASES) : [which];

  for (const name of names) {
    const cfg = CASES[name];
    if (!cfg) {
      console.log(`unknown case ${name}`);
      continue;
    }
    const modes = [
      { autoTimeLayout: "fit", controlIconLayout: "abut", tag: "fit+abut" },
      { autoTimeLayout: "natural", controlIconLayout: "config", tag: "natural+config" }
    ];
    for (const mode of modes) {
      const res = await page.evaluate(runner, {
        zipUrl: fileUrl(cfg.zip),
        dir: cfg.dir,
        oracleUrl: fileUrl(cfg.oracle),
        size: cfg.size,
        time: cfg.time,
        values: cfg.values,
        autoTimeLayout: mode.autoTimeLayout,
        controlIconLayout: mode.controlIconLayout
      });
      printTable(`${name} [${mode.tag}]`, res);
      const suffix = `${name}-${mode.autoTimeLayout}-${mode.controlIconLayout}`;
      writeDataUrl(path.join(OUT, `${suffix}-sidebyside.png`), res.sbsPng);
      writeDataUrl(path.join(OUT, `${suffix}-oracle.png`), res.oraclePng);
      writeDataUrl(path.join(OUT, `${suffix}-render.png`), res.renderPng);
      if (mode.autoTimeLayout === "fit") {
        const bad = res.hitOk.filter((h) => h.hit !== h.id);
        console.log(`  hitTest: ${res.hitOk.length - bad.length}/${res.hitOk.length} exact` +
          (bad.length ? "  misses: " + bad.map((b) => `${b.id}->${b.hit}`).join(", ") : ""));
        console.log("  patchConfig: " + JSON.stringify(res.patchChecks));
        console.log("  elements:");
        for (const el of res.elements) {
          console.log(
            `    ${el.id.padEnd(26)} ${el.kind.padEnd(14)} x=${String(el.x).padStart(8)} y=${String(el.y).padStart(8)}` +
            ` w=${String(el.w).padStart(7)} h=${String(el.h).padStart(7)}`
          );
        }
      }
    }
  }
} finally {
  await browser.close();
}
console.log(`用时 ${wd.elapsed().toFixed(1)}s`);
wd.done(process.exitCode || 0);

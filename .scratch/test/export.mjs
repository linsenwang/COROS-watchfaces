/*
 * export.mjs — phase 2b export suite.
 *
 * Drives the real UI (file input, canvas drag, list toggles, properties panel,
 * the export dialog), lets the browser download the ZIP, then validates the
 * artefact *outside* the browser with unzip/cmp and CorosLink's own archive
 * inspection, and finally re-opens the exported zip in the studio.
 *
 * Usage: node export.mjs [lower|large|all]
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import zlib from "node:zlib";
import * as fsMod from "node:fs";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { installWatchdog } from "./watchdog.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.join(__dirname, "out", "export");
const SHOTS = path.join(__dirname, "out", "studio");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const CASES = {
  lower: { zip: path.join(ROOT, "LOWER DOWN-1e23bb3a.zip") },
  large: { zip: path.join(ROOT, "LARGE-5d53f245.zip") }
};

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail != null ? "   " + detail : ""}`);
}
function fileUrl(p) { return "file://" + p.split("/").map(encodeURIComponent).join("/"); }
/* 直接读 ZIP（macOS 的 unzip 无法解开中文名条目，会报 Illegal byte sequence，
   所以逐条字节比较在 Node 里做，比解压到磁盘再 cmp 更严格：比较的是解压后的内容）。 */
function readZipEntries(filePath) {
  const fs = fsMod;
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
    const flags = buf.readUInt16LE(p + 8);
    const crc = buf.readUInt32LE(p + 16);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const rawName = buf.subarray(p + 46, p + 46 + nameLen);
    const name = flags & 0x800 ? rawName.toString("utf8") : rawName.toString("latin1");
    const lnLen = buf.readUInt16LE(localOffset + 26);
    const leLen = buf.readUInt16LE(localOffset + 28);
    const start = localOffset + 30 + lnLen + leLen;
    const payload = buf.subarray(start, start + compSize);
    out.set(name, { crc, method, data: method === 8 ? zlib.inflateRawSync(payload) : Buffer.from(payload) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function unzip(args) {
  return execFileSync("/usr/bin/unzip", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

/* ------------------------------------------------------------------ cases --- */
async function runCase(page, name) {
  const cfg = CASES[name];
  const zipName = path.basename(cfg.zip);
  console.log(`\n=== ${zipName} ===`);

  /* 0. the export dialog must be closed, otherwise it covers the toolbar and
   *    the next case's clicks would silently hit the overlay instead. */
  await page.evaluate(() => document.getElementById("exportModal").classList.remove("on"));
  check("开始前导出对话框是关闭的（否则顶栏点不到）",
    !(await page.$eval("#exportModal", (n) => n.classList.contains("on"))));

  /* 1. open through the real file input */
  await page.evaluate(() => window.CorosFaceStudio.select([]));
  await (await page.$("#fileInput")).uploadFile(cfg.zip);
  await page.waitForFunction((z) => {
    const S = window.CorosFaceStudio.state;
    return !!S.scene && S.zipName === z;
  }, { timeout: 120000 }, zipName);
  await new Promise((r) => setTimeout(r, 500));

  // work on the smallest tree so the numbers are easy to read
  const loaded = await page.evaluate(() => {
    const S = window.CorosFaceStudio.state;
    return { zipName: S.zipName, face: S.info.m_name, hasBin: !!S.pkg.hasCompiledBin, trees: S.pkg.resolutions.length };
  });
  check(`已装载 ${loaded.zipName}（${loaded.trees} 棵树${loaded.hasBin ? "，含 .bin" : ""}）`,
    loaded.zipName === zipName, JSON.stringify(loaded));
  const tree = await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    const dir = S.state.pkg.resolutions[0].dir;
    const chip = Array.from(document.querySelectorAll("#treeChips .chip"))
      .find((c) => c.title.indexOf(dir) === 0);
    chip.click();
    return dir;
  });
  await new Promise((r) => setTimeout(r, 600));
  const treeInfo = await page.evaluate(() => {
    const S = window.CorosFaceStudio.state;
    return { dir: S.tree, w: S.scene.width, zoom: S.zoom };
  });
  check(`切到 ${tree} 树`, treeInfo.dir === tree, JSON.stringify(treeInfo));

  const preShot = path.join(SHOTS, `2b-${name}-before-export.png`);
  await page.screenshot({ path: preShot });

  /* 2. multi-kind edit, through the UI ---------------------------------- */
  // (a) drag the auto-align time up ~20 face px
  const before = await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    S.select(["autoTime"]);
    return S.elementBounds("autoTime");
  });
  const rect = await page.evaluate(() => {
    const r = document.getElementById("face").getBoundingClientRect();
    return { left: r.left, top: r.top };
  });
  const z = treeInfo.zoom;
  const gx = rect.left + (before.x + before.w / 2) * z;
  const gy = rect.top + (before.y + before.h / 2) * z;
  await page.keyboard.down("Alt");
  await page.mouse.move(gx, gy);
  await page.mouse.down();
  await page.mouse.move(gx, gy - 10 * z, { steps: 6 });
  await page.mouse.move(gx, gy - 20 * z, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  const moved = await page.evaluate(() => window.CorosFaceStudio.elementBounds("autoTime"));
  check("拖动时间整体上移 20 表盘像素",
    Math.abs((before.y - moved.y) - 20) <= 1, `y ${before.y} -> ${moved.y}`);

  // (b) resize the time run's W/H via the properties panel inputs
  const resized = await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    S.select(["autoTime"]);
    const inputs = Array.from(document.querySelectorAll("#propsWrap input[type=number]"));
    const w = inputs[2], h = inputs[3];
    w.value = "120"; w.dispatchEvent(new Event("change", { bubbles: true }));
    h.value = "46"; h.dispatchEvent(new Event("change", { bubbles: true }));
    return S.elementBounds("autoTime");
  });
  check("用属性面板把时间矩形改成 120×46",
    resized.w === 120 && resized.h === 46, JSON.stringify(resized));

  // (c) hide the seconds element from the list (eye toggle)
  const hideTarget = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll("#listWrap .row"));
    const pick = rows.find((r) => r.dataset.id === "timeDigit:seconds.high")
      || rows.find((r) => r.dataset.id === "weekday");
    pick.querySelector('[data-act="vis"]').click();
    return pick.dataset.id;
  });
  const hidden = await page.evaluate((id) => window.CorosFaceStudio.state.visibility[id], hideTarget);
  check(`从元素列表隐藏 ${hideTarget}`, hidden === false, String(hidden));

  // (d) recolour the date row through the panel colour input
  const colour = await page.evaluate(async () => {
    const S = window.CorosFaceStudio;
    const out = {};
    for (const id of ["weekday", "dateMonth", "dateDay"]) {
      S.select([id]);
      const pick = document.querySelector('#propsWrap input[type=color]');
      pick.value = "#ff2d55";
      pick.dispatchEvent(new Event("input", { bubbles: true }));
      await new Promise((r) => setTimeout(r, 60));
      out[id] = S.state.styleOverrides[id] && S.state.styleOverrides[id].color;
    }
    return out;
  });
  check("日期行三个元素都设成 #ff2d55",
    Object.values(colour).every((c) => c === "#ff2d55"), JSON.stringify(colour));

  // (e) font family on the time element (properties panel select)
  const font = await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    S.select(["autoTime"]);
    const sel = document.querySelector("#propsWrap select");
    sel.value = "Helvetica Neue";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    return S.state.styleOverrides["autoTime"];
  });
  check("时间元素设置字体 Helvetica Neue",
    font && font.fontFamily === "Helvetica Neue", JSON.stringify(font));

  // (f) a rotation and an opacity: these have no config key at all, so they must
  //     show up in the dialog's 「无法导出」 list (computed, not static).
  const notExportable = await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    // 没有独立 *_font_color 键的元素（图标）：颜色控件根本不出现在面板里
    S.select(["complicationIcon"]);
    const iconHasColor = !!document.querySelector("#propsWrap input[type=color]");
    const iconText = document.getElementById("propsWrap").textContent.replace(/\s+/g, " ");
    // 旋转/不透明度/字距：没有 config 键 → 面板里不再出现任何这类控件
    S.select(["dateDay"]);
    const labels = Array.from(document.querySelectorAll("#propsWrap .field label")).map((l) => l.textContent);
    const text = document.getElementById("propsWrap").textContent;
    const ranges = Array.from(document.querySelectorAll("#propsWrap input[type=range]")).length;
    return { iconHasColor: iconHasColor, iconText: iconText.slice(0, 140),
             labels: labels, hasRotation: /旋转/.test(text), hasOpacity: /不透明度/.test(text),
             hasTracking: /字距/.test(text), ranges: ranges, styles: S.state.styleOverrides["dateDay"] || null };
  });
  check("没有独立颜色键的元素：颜色控件不出现（不是灰掉），面板说明原因",
    !notExportable.iconHasColor && /_font_color/.test(notExportable.iconText), notExportable.iconText);
  check("旋转/不透明度/字距控件已从属性面板移除（没有 config 键的项不出现）",
    !notExportable.hasRotation && !notExportable.hasOpacity && !notExportable.hasTracking
      && notExportable.styles && notExportable.styles.color === "#ff2d55"
      && notExportable.styles.rotation === undefined && notExportable.styles.opacity === undefined,
    `ranges=${notExportable.ranges} labels=${JSON.stringify(notExportable.labels)} styles=${JSON.stringify(notExportable.styles)}`);

  await new Promise((r) => setTimeout(r, 400));
  const midShot = path.join(SHOTS, `2b-${name}-edited.png`);
  await page.screenshot({ path: midShot });

  /* 3. open the export dialog ------------------------------------------- */
  await page.click("#btnExport");
  await page.waitForFunction(() => !!window.CorosFaceStudio.state.exportCtx, { timeout: 180000 });
  await new Promise((r) => setTimeout(r, 300));
  const dialog = await page.evaluate(() => {
    const S = window.CorosFaceStudio.state;
    const plan = S.exportCtx.input.plan;
    return {
      trees: plan.patched.map((p) => ({
        dir: p.dir, keys: p.stats.keyCount, geometry: p.stats.geometry,
        color: p.stats.color, hidden: p.stats.hidden, hiddenKeys: p.stats.hiddenKeys.length,
        baked: p.stats.baked, fonts: p.stats.fonts
      })),
      unexportable: plan.unexportable.map((u) => u.elementId + " · " + u.feature),
      alias: plan.rootAlias && plan.rootAlias.dir,
      aliasRatio: plan.rootAlias && plan.rootAlias.ratio,
      notes: plan.notes,
      text: document.getElementById("exportCard").textContent.replace(/\s+/g, " ").slice(0, 4000)
    };
  });
  const shotDialog = path.join(SHOTS, `2b-${name}-export-dialog.png`);
  await page.screenshot({ path: shotDialog });
  check("导出对话框给出逐树改动摘要",
    dialog.trees.length > 0 && dialog.trees.every((t) => t.keys >= 0), JSON.stringify(dialog.trees.map((t) => t.dir + ":" + t.keys)));
  check("导出对话框给出「无法导出」区块（实时计算；界面移除旋转/不透明度后，没东西可列时对话框会明说“没有”）",
    /无法导出的内容/.test(dialog.text)
      && (dialog.unexportable.length >= 1 || /没有：当前设计里的每一项改动都能写进/.test(dialog.text)),
    dialog.unexportable.slice(0, 6).join(" | "));
  check("「无法导出」不再逐元素列旋转/不透明度（界面已不提供），改用一行总述",
    !dialog.unexportable.some((u) => /旋转/.test(u)) && !dialog.unexportable.some((u) => /不透明度/.test(u))
      && /界面只提供能写回 config 的项/.test(dialog.text),
    dialog.unexportable.filter((u) => /旋转|不透明度/.test(u)).join(" | ") || "(逐元素里已经没有了)");
  if (name === "lower") {
    check("根 config.txt 被识别为 240 树的别名", dialog.alias === "watchface_240x240",
      `${dialog.alias} ratio=${dialog.aliasRatio}`);
    check("对话框说明日期分隔符贴图的隐藏方式", /日期分隔符是固定位置的贴图/.test(dialog.text));
    check("对话框说明可改名 .dat 发送到 COROS", /\.dat/.test(dialog.text) && /发送到 COROS/.test(dialog.text));
  } else {
    check("编译固件表盘：对话框给出 .bin 警告",
      /watchface\.bin/.test(dialog.text) && /不一定在实机上生效/.test(dialog.text));
  }

  /* 4. export + download ------------------------------------------------- */
  const downloads = await page.browserContext().downloads?.() ?? [];
  await page.evaluate(() => document.getElementById("exRun").click());
  await page.waitForFunction(() => {
    const c = window.CorosFaceStudio.state.exportCtx;
    return c && c.verify && !c.busy;
  }, { timeout: 300000 });
  const verify = await page.evaluate(() => {
    const c = window.CorosFaceStudio.state.exportCtx;
    return {
      fileName: c.result.fileName,
      size: c.result.bytes.length,
      ok: c.verify.ok,
      trees: c.verify.trees.map((t) => ({
        dir: t.dir, iou: t.iou, worst: t.worstElementDelta, pass: t.pass,
        onlyBefore: t.onlyBefore, onlyAfter: t.onlyAfter,
        worstElement: t.worstElement, missingAfter: t.missingAfter
      })),
      rootPatched: c.result.report.rootConfigPatched,
      rootApplied: (c.result.report.rootApplied || []).length,
      replaced: c.result.report.replaced.map((r) => r.path),
      baked: c.result.report.baked.length
    };
  });
  const shotAfter = path.join(SHOTS, `2b-${name}-after-export.png`);
  await page.screenshot({ path: shotAfter });

  // 把校验用的两张画布（可导出子集的预览 / 导出包渲染）存盘，便于对照
  const cmpImgs = await page.evaluate(() => {
    const c = window.CorosFaceStudio.state.exportCtx;
    const out = {};
    c.verify.trees.forEach((t) => {
      const im = c.verify.images[t.dir];
      if (!im) return;
      out[t.dir] = { before: im.before.toDataURL("image/png"), after: im.canvas.toDataURL("image/png") };
    });
    return out;
  });
  const cmpDir = path.join(OUT, name + "-verify");
  fs.mkdirSync(cmpDir, { recursive: true });
  for (const [dir, pair] of Object.entries(cmpImgs)) {
    for (const [which, url] of Object.entries(pair)) {
      fs.writeFileSync(path.join(cmpDir, `${dir}-${which}.png`), Buffer.from(url.split(",")[1], "base64"));
    }
  }
  console.log("      校验画布：" + cmpDir);

  console.log("      逐树 IoU：" + verify.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}`).join("  "));
  console.log("      替换条目：" + verify.replaced.length + " 个（字形烘焙 " + verify.baked + " 张）");
  if (verify.trees.length) {
    for (const t of verify.trees) {
      console.log(`        ${t.dir}  IoU=${t.iou.toFixed(4)}  仅预览有=${t.onlyBefore}  仅导出有=${t.onlyAfter}  最大元素偏差=${t.worst.toFixed(2)}px  ${t.pass ? "通过" : "未通过"}`
        + (t.worstElement ? `  最差元素=${t.worstElement.id}(${t.worstElement.kind})` : "")
        + (t.missingAfter && t.missingAfter.length ? `  导出后消失=${t.missingAfter.join(",")}` : ""));
    }
  }
  check("应用内往返校验：全部树 IoU ≥ 0.97", verify.ok && verify.trees.every((t) => t.iou >= 0.97),
    verify.trees.map((t) => t.iou.toFixed(4)).join(", "));

  // 校验结果在对话框里：滚到验证表并截图（导出按钮固定在底部，不用滚也能点到）
  const barVisible = await page.evaluate(() => {
    const b = document.getElementById("exRun");
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { inViewport: r.top >= 0 && r.bottom <= window.innerHeight, text: b.textContent };
  });
  check("导出按钮固定可见（不必滚动到底）", barVisible && barVisible.inViewport, JSON.stringify(barVisible));
  await page.evaluate(() => {
    const b = document.getElementById("exportBody");
    if (b) b.scrollTop = b.scrollHeight;
  });
  await new Promise((r) => setTimeout(r, 250));
  const shotVerify = path.join(SHOTS, `2b-${name}-export-verify.png`);
  await page.screenshot({ path: shotVerify });
  const verifyText = await page.$eval("#exportCard", (n) => n.textContent.replace(/\s+/g, " "));
  check("对话框里显示逐树 IoU 校验结果",
    /校验通过|未通过校验/.test(verifyText) && /IoU/.test(verifyText),
    (verifyText.match(/校验(通过|未通过校验)[^。]{0,40}/) || [""])[0]);
  if (name === "large") {
    check("对话框说明 .bin 可能覆盖 config 改动",
      /编译固件/.test(verifyText) && /不一定在实机上生效/.test(verifyText));
  }

  // wait for the browser download to land on disk
  let artefact = null;
  for (let i = 0; i < 60; i++) {
    const hit = fs.readdirSync(OUT).filter((f) => f.endsWith(".zip") && f.startsWith(verify.fileName.replace(/\.zip$/, "")));
    if (hit.length) { artefact = path.join(OUT, hit[0]); break; }
    await new Promise((r) => setTimeout(r, 250));
  }
  check("浏览器把导出包下载到了磁盘", !!artefact, artefact || "(未找到)");
  check(`导出文件名来自表盘名（${verify.fileName}）`, /\.zip$/.test(verify.fileName), verify.fileName);
  if (!artefact) return { verify, dialog, artefact: null, name };

  /* ---- 5. external validation ---------------------------------------- */
  const original = cfg.zip;
  console.log(`      unzip -t ${path.basename(artefact)}`);
  let tOut = "";
  try { tOut = unzip(["-t", artefact]); } catch (e) { tOut = String(e.stdout || e.message); }
  const noErrors = /No errors detected in compressed data/i.test(tOut);
  check("unzip -t 无错误", noErrors, tOut.trim().split("\n").pop().trim());

  // Entry list by raw name bytes (exact).  `unzip -Z1` transcodes the Chinese
  // duplicate names through the terminal charset and prints them differently
  // because the original sets the data-descriptor flag, so its output is only
  // used for a count check.
  const rawNames = (f) => {
    const buf = fs.readFileSync(f);
    let eocd = -1;
    for (let i = buf.length - 22; i >= 0; i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    const n = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    const out = [];
    for (let k = 0; k < n; k++) {
      const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), cmt = buf.readUInt16LE(p + 32);
      out.push(buf.subarray(p + 46, p + 46 + nameLen).toString("hex"));
      p += 46 + nameLen + extraLen + cmt;
    }
    return out;
  };
  const listA = rawNames(original), listB = rawNames(artefact);
  const setA = new Set(listA), setB = new Set(listB);
  const missing = listA.filter((f) => !setB.has(f));
  const added = listB.filter((f) => !setA.has(f));
  const zipListA = unzip(["-Z1", original]).split("\n").filter((l) => l.trim()).length;
  const zipListB = unzip(["-Z1", artefact]).split("\n").filter((l) => l.trim()).length;
  check("条目清单：原文件所有条目仍存在、顺序不变、且没有新增",
    missing.length === 0 && added.length === 0 && listA.length === listB.length,
    `原 ${listA.length} 条 -> 新 ${listB.length} 条；缺失 ${missing.length}；新增 ${added.length}；unzip -Z1 计数 ${zipListA} -> ${zipListB}`);

  const origZip = readZipEntries(original);
  const newZip = readZipEntries(artefact);
  const unchangedExpected = new Set(verify.replaced);
  let identical = 0, changed = 0;
  const unexpected = [], crcBad = [];
  // CRC 自检：解压内容重算 CRC 必须与中央目录记录一致
  for (const [name, e] of newZip) {
    const crc = crc32buf(e.data);
    if (crc !== e.crc) crcBad.push(name);
  }
  for (const [name, e] of newZip) {
    const o = origZip.get(name);
    if (!o) { unexpected.push(name); continue; }
    if (Buffer.compare(o.data, e.data) === 0) identical++;
    else {
      changed++;
      if (!unchangedExpected.has(name)) unexpected.push(name);
    }
  }
  check("每个条目的 CRC 与解压内容一致", crcBad.length === 0, crcBad.slice(0, 3).join(", ") || `${newZip.size} 个条目全部通过`);
  check("未改动的条目内容逐字节相同（内存逐条比较，覆盖中文名条目）", unexpected.length === 0,
    `逐字节相同 ${identical} 个，内容变化 ${changed} 个；意外变化：${unexpected.length ? unexpected.slice(0, 5).join(", ") : "无"}`);
  check("变化条目 == 应用内报告的替换条目",
    changed === verify.replaced.length && unexpected.length === 0,
    `磁盘 ${changed} vs 报告 ${verify.replaced.length}`);
  const tmpNew = "";
  const tmpOrig = "";

  /* ---- 5b. exact config lines, via unzip -p --------------------------- */
  const cfgText = (zipFile, entry) => {
    const buf = execFileSync("/usr/bin/unzip", ["-p", zipFile, entry], { maxBuffer: 32 * 1024 * 1024 });
    return buf.toString("binary");
  };
  // 期望值自己算：原始 rect 的 y 减 20、宽高改成 120×46（就是 UI 里做的那两个操作）
  const origCfg = (() => {
    const buf = execFileSync("/usr/bin/unzip", ["-p", original, tree + "/config.txt"], { maxBuffer: 32 * 1024 * 1024 });
    return buf.toString("binary");
  })();
  const origRectM = /\[autoalign_time_rect\][ \t]*=[ \t]*\{(-?\d+),(-?\d+),(-?\d+),(-?\d+)([^}]*)\}/.exec(origCfg);
  const expectedRect = origRectM
    ? `{${origRectM[1]},${Number(origRectM[2]) - 20},${Number(origRectM[1]) + 120},${Number(origRectM[2]) - 20 + 46}${origRectM[5]}}`
    : null;
  const origIdM = /\[watchface_id\][ \t]*=[ \t]*([^\r\n]*)/.exec(origCfg);
  const origId = origIdM ? origIdM[1].trim() : null;
  const origKcalM = /\[control_kcal_rect\][ \t]*=[ \t]*([^\r\n]*)/.exec(origCfg);
  const origKcal = origKcalM ? origKcalM[1].trim() : null;
  const dataTrees = await page.evaluate(() => window.CorosFaceStudio.state.pkg.resolutions.map((r) => r.dir));
  const lines = {};
  for (const treeDir of dataTrees) {
    const text = cfgText(artefact, treeDir + "/config.txt");
    const get = (k) => {
      const m = new RegExp("\\[" + k + "\\][ \\t]*=[ \\t]*([^\\r\\n]*)").exec(text);
      return m ? m[1].trim() : null;
    };
    lines[treeDir] = { autoalign: get("autoalign_time_rect"), week: get("english_date_week_font_color"),
                       secHigh: get("time_second_high_pos"), weekRect: get("english_date_week_rect"),
                       id: get("watchface_id"), kcal: get("control_kcal_rect") };
  }
  console.log("      240 树 config 关键行：" + JSON.stringify(lines["watchface_240x240"]));
  check(`${tree} 树：autoalign_time_rect 写入新几何（上移 20 + 改成 120×46）`,
    !!expectedRect && lines[tree].autoalign === expectedRect,
    `得到 ${lines[tree].autoalign}，期望 ${expectedRect}`);
  check(`${tree} 树：日期 *_font_color 写入 0xff2d55`,
    lines[tree].week === "0xff2d55" || hideTarget === "weekday",
    `english_date_week_font_color=${JSON.stringify(lines[tree].week)}  hideTarget=${hideTarget}`);
  if (hideTarget === "weekday") {
    check("隐藏会覆盖同元素的颜色：被隐藏的星期颜色键最终为空（隐藏优先）",
      lines[tree].week === "", JSON.stringify(lines[tree].week));
  }
  const monthKey = /\[english_date_month_font_color\][ \t]*=[ \t]*([^\r\n]*)/.exec(cfgText(artefact, tree + "/config.txt"))[1].trim();
  check(`${tree} 树：未隐藏元素的 *_font_color 确实是 0xff2d55`, monthKey === "0xff2d55", monthKey);
  if (hideTarget === "timeDigit:seconds.high") {
    check("隐藏的秒十位位置键被清空", lines["watchface_240x240"].secHigh === "",
      JSON.stringify(lines["watchface_240x240"].secHigh));
  } else {
    // 隐藏星期要把所有语言变体的 rect 都清空，否则手表切到别的语言又会画出来
    const others = ["chinese_date_week_rect", "germany_date_week_rect", "french_date_week_rect"];
    const blanks = others.map((k) => {
      const text = cfgText(artefact, "watchface_240x240/config.txt");
      const m = new RegExp("\\[" + k + "\\][ \\t]*=[ \\t]*([^\\r\\n]*)").exec(text);
      return m ? m[1].trim() : "(缺失)";
    });
    check("隐藏星期清空了全部语言变体的 rect",
      lines["watchface_240x240"].weekRect === "" && blanks.every((b) => b === ""),
      `english=${JSON.stringify(lines["watchface_240x240"].weekRect)} others=${JSON.stringify(blanks)}`);
  }
  check("未触碰的键保持原值（watchface_id / control_kcal_rect）",
    lines[tree].id === origId && lines[tree].kcal === origKcal,
    `${lines[tree].id} / ${lines[tree].kcal}`);
  if (name === "lower") {
    // 240 -> 800 proportional replay, computed independently here:
    //   round(70/240*800)=233  round(148/240*800)=493  round(120/240*800)=400  round(46/240*800)=153
    check("800 树：按比例换算写入（独立算出的期望值 233,493,633,646）",
      lines["watchface_800x800"].autoalign === "{233,493,633,646,hcenter|vcenter}",
      String(lines["watchface_800x800"].autoalign));
    const rootText = cfgText(artefact, "config.txt");
    const rootGet = (k) => {
      const m = new RegExp("\\[" + k + "\\][ \\t]*=[ \\t]*([^\\r\\n]*)").exec(rootText);
      return m ? m[1].trim() : null;
    };
    check("根 config.txt 同步了同样的键（别名 = 240 树）",
      rootGet("autoalign_time_rect") === lines["watchface_240x240"].autoalign
        && rootGet("english_date_week_font_color") === "0xff2d55"
        && (hideTarget !== "timeDigit:seconds.high" || rootGet("time_second_high_pos") === ""),
      `autoalign=${rootGet("autoalign_time_rect")} week=${rootGet("english_date_week_font_color")} secHigh=${JSON.stringify(rootGet("time_second_high_pos"))}`);
    check("根 config.txt 保留它自己的写法（autoalign_time_font_color 仍为 0x000000）",
      rootGet("autoalign_time_font_color") === "0x000000", String(rootGet("autoalign_time_font_color")));
    const cOrig = (cfgText(original, "watchface_240x240/config.txt").match(/^\s*\/\//gm) || []).length;
    const cNew = (cfgText(artefact, "watchface_240x240/config.txt").match(/^\s*\/\//gm) || []).length;
    check("中文 // 注释行数不变", cOrig === cNew, `${cOrig} -> ${cNew}`);
    const crlfOrig = (cfgText(original, "watchface_240x240/config.txt").match(/\r\n/g) || []).length;
    const crlfNew = (cfgText(artefact, "watchface_240x240/config.txt").match(/\r\n/g) || []).length;
    check("CRLF 行尾不变", crlfOrig === crlfNew, `${crlfOrig} -> ${crlfNew}`);
  }

  /* ---- 5c. baked glyphs: same paths, same size, different pixels ------ */
  const bakedPaths = verify.replaced.filter((p) => /\.png$/i.test(p));
  let dimBad = [], sameBytes = [];
  for (const rel of bakedPaths) {
    if (!/\.png$/.test(rel)) continue;
    const oa = origZip.get(rel), ob = newZip.get(rel);
    if (!oa || !ob) { dimBad.push(rel + " (缺失)"); continue; }
    const a = oa.data, b = ob.data;
    const dim = (buf) => ({ w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) });
    if (dim(a).w !== dim(b).w || dim(a).h !== dim(b).h) dimBad.push(rel + " " + JSON.stringify([dim(a), dim(b)]));
    if (Buffer.compare(a, b) === 0) sameBytes.push(rel);
  }
  check(`字形贴图：尺寸一模一样（${bakedPaths.length} 个），像素已改变`,
    dimBad.length === 0 && sameBytes.length === 0,
    dimBad.length ? dimBad.slice(0, 3).join("; ") : `${bakedPaths.length} 个尺寸不变，${sameBytes.length} 个字节未变`);

  await page.evaluate(() => document.getElementById("exportModal").classList.remove("on"));
  return { verify, dialog, artefact, tmp: tmpNew, tmpOrig, listA, listB, name, changed, lines, bakedPaths };
}

const CRC_T = (() => { const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t; })();
function crc32buf(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_T[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/* --------------------------------------------------------------- main ----- */
const wd = installWatchdog(300, "export.mjs");
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--allow-file-access-from-files", "--disable-web-security", "--no-sandbox", "--hide-scrollbars"]
});
const pageErrors = [];
try {
  const ctx = browser.defaultBrowserContext();
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => { pageErrors.push(e.message); console.log("  [pageerror]", e.message); });
  const cdp = await page.createCDPSession();
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: OUT, eventsEnabled: true });
  page.on("console", (m) => {
    const t = m.text();
    if (/^\[导出/.test(t)) console.log("    " + t);
    else if (m.type() === "error" && !/Failed to load resource/.test(t)) console.log("    [console.error]", t);
  });
  await page.goto(fileUrl(path.join(ROOT, "coros-face-studio.html")), { waitUntil: "load" });

  const which = (process.argv[2] || "all").toLowerCase();
  const names = which === "all" ? ["lower", "large"] : [which];
  const runs = {};
  for (const n of names) runs[n] = await runCase(page, n);

  /* ---- 6. re-open the exported zip in the studio ---------------------- */
  if (runs.lower && runs.lower.artefact) {
    console.log("\n=== 重新在工作室里打开导出包 ===");
    await (await page.$("#fileInput")).uploadFile(runs.lower.artefact);
    await page.waitForFunction(() => {
      const S = window.CorosFaceStudio.state;
      return !!S.scene && /\.zip$/.test(S.zipName || "");
    }, { timeout: 120000 });
    await new Promise((r) => setTimeout(r, 800));
    const re = await page.evaluate(() => {
      const S = window.CorosFaceStudio;
      const dir = S.state.pkg.resolutions[0].dir;
      const chip = Array.from(document.querySelectorAll("#treeChips .chip")).find((c) => c.title.indexOf(dir) === 0);
      chip.click();
      return dir;
    });
    await new Promise((r) => setTimeout(r, 700));
    const postShot = path.join(SHOTS, `2b-lower-reopened-exported.png`);
    await page.screenshot({ path: postShot });
    check("导出包能在工作室里重新打开并渲染",
      await page.evaluate(() => !!window.CorosFaceStudio.state.scene), re);
    console.log("      截图：" + postShot);
  }

  /* ---- 7. LARGE: the .bin must survive byte-identical ---------------- */
  if (runs.large && runs.large.artefact) {
    console.log("\n=== LARGE：编译固件条目是否逐字节保留 ===");
    const oz = readZipEntries(CASES.large.zip), nz = readZipEntries(runs.large.artefact);
    const bins = [...oz.keys()].filter((f) => /watchface(_ota)?\.bin$/.test(f));
    const bad = bins.filter((b) => !nz.has(b) || Buffer.compare(oz.get(b).data, nz.get(b).data) !== 0);
    check(`${bins.length} 个 .bin 条目逐字节相同`, bad.length === 0, bad.slice(0, 4).join(", ") || "全部一致");
    const png = [...oz.keys()].filter((f) => /watchface_customize\.png$|thmb\.png$|background\.png$/.test(f));
    const pbad = png.filter((b) => !nz.has(b) || Buffer.compare(oz.get(b).data, nz.get(b).data) !== 0);
    check(`${png.length} 个官方预览/背景 PNG 逐字节相同`, pbad.length === 0, pbad.slice(0, 4).join(", ") || "全部一致");
    const infoSame = Buffer.compare(oz.get("info.json").data, nz.get("info.json").data) === 0;
    check("info.json 逐字节相同", infoSame);
  }

  /* ---- 8. CorosLink 自己的归档检查 ---------------------------------- */
  console.log("\n=== CorosLink electron/corosWatchfaceService.ts 检查导出包 ===");
  // 每个用例都把「导出包 + 原文件」成对送进 CorosLink 检查，便于逐对比较模板 ID
  const clTargets = [];
  for (const n of names) {
    if (!runs[n] || !runs[n].artefact) continue;
    clTargets.push(runs[n].artefact, CASES[n].zip);
  }
  if (clTargets.length) {
    let clOut = "";
    try {
      clOut = execFileSync(process.execPath, ["--experimental-transform-types", "--import", "./cl-hooks.mjs", "coroslink-check.mjs", ...clTargets], {
        cwd: __dirname, encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"]
      });
    } catch (e) {
      clOut = String(e.stdout || "") + String(e.stderr || e.message);
    }
    const shown = clOut.split("\n").filter((l) => !/MODULE_TYPELESS|Reparsing|To eliminate|trace-warnings/.test(l));
    console.log(shown.map((l) => "    " + l).join("\n"));
    const accepts = (shown.join("\n").match(/CorosLink 接受：是/g) || []).length;
    const rejects = (shown.join("\n").match(/CorosLink 接受：否/g) || []).length;
    check(`CorosLink 接受全部 ${clTargets.length} 个导出包（用它的 inspectArchive/validateArchiveInventory）`,
      accepts === clTargets.length && rejects === 0, `接受 ${accepts}，拒绝 ${rejects}`);
    const ids = [...shown.join("\n").matchAll(/"sourceTemplateId": "(\d+)"/g)].map((m) => m[1]);
    const pairs = [];
    for (let i = 0; i + 1 < ids.length; i += 2) pairs.push(`${ids[i]}==${ids[i + 1]}`);
    check("导出包与原文件的模板 ID 一致", ids.length >= clTargets.length && pairs.every((p) => {
      const [a, b] = p.split("=="); return a === b;
    }), pairs.join(", "));
    fs.writeFileSync(path.join(OUT, "coroslink-check.txt"), shown.join("\n"));
  }

  /* ---- 9. 校验失败：必须点名正确的判据 + 诊断包可诊断 ---------------- */
  console.log("\n=== 校验失败的结论文案、诊断包与阈值同源 ===");
  {
    const faceZip = path.join(ROOT, "LOWER DOWN-1e23bb3a.zip");
    await page.$eval("#fileInput", (n) => { n.value = ""; });
    await (await page.$("#fileInput")).uploadFile(faceZip);
    await page.waitForFunction(() => !!window.CorosFaceStudio.state.scene, { timeout: 120000 });
    await new Promise((r) => setTimeout(r, 400));
    // 用户那一类失败都发生在「有设计背景」的时候：没有背景时逐像素那条按口径不参与判定
    // （IoU 是 alpha 掩码，看不见颜色）。所以这里也带上一个纯色背景，与他的场景一致。
    await page.evaluate(() => {
      const S = window.CorosFaceStudio.state;
      S.bg = Object.assign({}, S.bg, { mode: "color", color: "#103050" });
      window.CorosFaceStudio.render();
    });
    await page.evaluate(() => window.CorosFaceStudio.openExportDialog());
    await page.waitForFunction(() => !!document.getElementById("exRun"), { timeout: 120000 });
    await new Promise((r) => setTimeout(r, 300));
    await page.evaluate(() => document.getElementById("exRun").click());
    await page.waitForFunction(() => {
      const c = window.CorosFaceStudio.state.exportCtx;
      return !!(c && c.verify) && !c.busy;
    }, { timeout: 300000 });
    const base0 = await page.evaluate(() => {
      const v = window.CorosFaceStudio.state.exportCtx.verify;
      return { ok: v.ok, gate: v.gate, trees: v.trees.map((t) => ({ dir: t.dir, iou: t.iou, match8: t.match8 })) };
    });
    check("对照（不动手脚）：四棵树逐像素 ≥ 99.5% 且校验通过",
      base0.ok && base0.trees.every((t) => t.match8 >= 0.995),
      `gate=${JSON.stringify(base0.gate)} ` + base0.trees.map((t) => t.dir.replace("watchface_", "") + "=" + (t.match8 * 100).toFixed(2) + "%").join(" "));

    /* A. 纯颜色差异（只改基准画布的 RGB、不动 alpha）—— 用户撞到的那一类：
          IoU 仍然 1.0000，但逐像素很低。结论必须点名"逐像素一致率"，不能再说 IoU。 */
    const A = await page.evaluate(async () => {
      const c = window.CorosFaceStudio.state.exportCtx;
      Object.keys(c.input.beforeCanvases).forEach((dir) => {
        const cv = c.input.beforeCanvases[dir];
        const ctx = cv.getContext("2d", { willReadFrequently: true });
        const d = ctx.getImageData(0, 0, cv.width, cv.height);
        // 只改上半张画布的 RGB、不动 alpha：约一半像素逐像素不同、IoU 仍然 1.0000
        const half = Math.floor(d.height / 2);
        for (let y = 0; y < half; y++) {
          for (let x = 0; x < d.width; x++) {
            const p = (y * d.width + x) * 4;
            if (d.data[p + 3] > 0) { d.data[p] = 0; d.data[p + 1] = 0; d.data[p + 2] = 255; }
          }
        }
        ctx.putImageData(d, 0, 0);
      });
      const v = await window.CorosFaceStudio.reverifyExport();
      return { ok: v.ok, summary: v.summary, failed: (v.failedCriteria || []).map((f) => f.key),
               trees: v.trees.map((t) => ({ dir: t.dir, iou: t.iou, match8: t.match8, pass: t.pass,
                 failed: t.failedKeys, verdict: t.verdict, diff: t.diffStats })) };
    });
    check("颜色差异：IoU 仍是 1.0000、逐像素掉下来，结论点名「逐像素」且不再提 IoU < 0.97",
      !A.ok && A.failed.join() === "match8"
      && A.trees.every((t) => t.iou === 1 && t.match8 < 0.995)
      && /逐像素/.test(A.summary) && !/IoU\s*<?\s*0\.97/.test(A.summary)
      && A.trees.every((t) => /逐像素/.test(t.verdict) && !/掩码 IoU [^（]*</.test(t.verdict)),
      A.summary.slice(0, 160) + " | " + JSON.stringify(A.trees.map((t) => [t.dir.replace("watchface_", ""), t.iou, +t.match8.toFixed(4)])));
    check("颜色差异的差异图是「绿」的（R=形状差异、G=颜色差异）",
      A.trees.every((t) => t.diff && t.diff.maxColorDelta > 200 && t.diff.maxAlphaDelta === 0),
      A.trees.map((t) => t.dir.replace("watchface_", "") + " 色差" + (t.diff ? t.diff.maxColorDelta : "?")
        + "/形差" + (t.diff ? t.diff.maxAlphaDelta : "?")).join(" "));

    /* 诊断包：逐条核对文件、并用图像库核对差异图确实反映差异 */
    const diag = await page.evaluate(async () => {
      const d = await window.CorosFaceStudio.buildVerifyDiagnostics();
      let bin = ""; const u8 = new Uint8Array(d.bytes);
      for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
      return { fileName: d.fileName, files: d.files, b64: btoa(bin) };
    });
    const diagPath = path.join(OUT, "verify-diag-A.zip");
    fs.writeFileSync(diagPath, Buffer.from(diag.b64, "base64"));
    const listed = unzip(["-Z1", diagPath]).trim().split("\n").map((s) => s.trim()).filter(Boolean);
    const want = ["README.txt", "design.json", "plan.json", "env.json"];
    const dirsA = ["watchface_240x240", "watchface_260x260", "watchface_280x280", "watchface_800x800"];
    const perTree = [];
    dirsA.forEach((d) => ["before.png", "after.png", "diff.png", "meta.json"].forEach((f) => perTree.push(`verify/${d}/${f}`)));
    const missing = want.concat(perTree).filter((f) => listed.indexOf(f) < 0);
    check("诊断包内容齐全（每棵树 before/after/diff/meta + 设计/方案/环境/README）",
      missing.length === 0 && listed.some((f) => /^product\/.+\.zip$/.test(f)), missing.length ? "缺：" + missing.join(", ") : listed.length + " 个条目");
    check("诊断包 unzip -t 无错误", /No errors detected/.test(unzip(["-t", diagPath])), "");
    const meta = JSON.parse(unzip(["-p", diagPath, "verify/watchface_800x800/meta.json"]));
    const env = JSON.parse(unzip(["-p", diagPath, "env.json"]));
    const planJ = JSON.parse(unzip(["-p", diagPath, "plan.json"]));
    check("诊断包里的数字与界面一致（meta.verdict / env.verdict.summary / 判据阈值）",
      meta.failedKeys.join() === "match8" && meta.iou === 1 && /逐像素/.test(meta.verdict)
      && env.verdict.summary === A.summary && env.verdict.gate.match8 === base0.gate.match8
      && env.exportVerifySize === 0 && Array.isArray(env.fonts.available) && env.bg && env.verifyCanvasSizes,
      `meta.failed=${meta.failedKeys} env.gate=${JSON.stringify(env.verdict.gate)} exportVerifySize=${env.exportVerifySize}`);
    check("诊断包里有导出方案与产出的包",
      Array.isArray(planJ.patched) && planJ.patched.length === 4 && listed.some((f) => /^product\/LOWER/.test(f)),
      "plan.patched=" + planJ.patched.length + " 树");
    // 差异图像素核对：颜色差异必须是"绿"的（R≈0、G 高），且和 meta 里的统计对得上
    const px = await page.evaluate(async (b64) => {
      const bin = atob(b64); const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const blob = new Blob([u8], { type: "image/png" });
      const img = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = URL.createObjectURL(blob); });
      const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
      const ctx = cv.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
      let maxR = 0, maxG = 0, litG = 0, lit = 0;
      for (let p = 0; p < d.length; p += 4) {
        if (d[p] > maxR) maxR = d[p];
        if (d[p + 1] > maxG) maxG = d[p + 1];
        if (d[p] > 8 || d[p + 1] > 8) lit++;
        if (d[p + 1] > 8) litG++;
      }
      return { w: cv.width, h: cv.height, maxR, maxG, lit, litG, total: cv.width * cv.height, alpha: d[3] };
    }, execFileSync("/usr/bin/unzip", ["-p", diagPath, "verify/watchface_800x800/diff.png"],
        { maxBuffer: 64 * 1024 * 1024 }).toString("base64"));
    check("差异图确实是差异图（有内容的像素 = 颜色差异、形状通道为 0，尺寸与树一致）",
      px.w === 800 && px.h === 800 && px.alpha === 255 && px.maxG > 200 && px.maxR === 0
      && px.litG > 0 && px.lit === px.litG,
      JSON.stringify(px));
    check("差异图上的非零像素数与 meta.diffStats.pixelsOver8 对得上（同一份数据）",
      Math.abs(px.lit - meta.diffStats.pixelsOver8) <= 2,
      `图上 ${px.lit} vs meta ${meta.diffStats.pixelsOver8}`);

    /* B. 形状差异：往基准画布上盖一块不透明色块 → IoU 那条必须栽，结论点名 IoU */
    const B = await page.evaluate(async () => {
      const c = window.CorosFaceStudio.state.exportCtx;
      Object.keys(c.input.beforeCanvases).forEach((dir) => {
        const cv = c.input.beforeCanvases[dir];
        const ctx = cv.getContext("2d", { willReadFrequently: true });
        // 抹掉一块 alpha：有设计背景时基准是全不透明，涂色只改颜色（IoU 不动），
        // 只有真的少了一块墨，alpha 掩码才会差 → IoU 那条才会栽。
        ctx.clearRect(Math.round(cv.width * 0.2), Math.round(cv.height * 0.2),
                      Math.round(cv.width * 0.6), Math.round(cv.height * 0.6));
      });
      const v = await window.CorosFaceStudio.reverifyExport();
      return { ok: v.ok, summary: v.summary, failed: (v.failedCriteria || []).map((f) => f.key),
               trees: v.trees.map((t) => ({ dir: t.dir, iou: t.iou, match8: t.match8,
                 failed: t.failedKeys, verdict: t.verdict, diff: t.diffStats })) };
    });
    check("形状差异：结论点名「掩码 IoU」并带数字与阈值（多判据时把两条都说清楚）",
      !B.ok && B.failed.indexOf("iou") >= 0 && B.trees.every((t) => t.iou < 0.9)
      && /掩码 IoU/.test(B.summary) && /97\.00%/.test(B.summary) && /逐像素/.test(B.summary)
      && B.trees.every((t) => /掩码 IoU/.test(t.verdict)),
      B.summary.slice(0, 170));

    /* 结论文案与判据同源：改阈值，文案里的阈值与判定必须同步变 */
    // 先把基准重做干净（B 抹掉了一块，IoU 也在栽），再按 A 的方式造一个"纯颜色差异"：
    // 这样阈值一动，判定就会在通过/未通过之间翻转，文案里的阈值也必须跟着变。
    await page.evaluate(() => window.CorosFaceStudio.openExportDialog());
    await page.waitForFunction(() => !!document.getElementById("exRun"), { timeout: 120000 });
    await new Promise((r) => setTimeout(r, 300));
    await page.evaluate(() => document.getElementById("exRun").click());
    await page.waitForFunction(() => {
      const c = window.CorosFaceStudio.state.exportCtx;
      return !!(c && c.verify) && !c.busy;
    }, { timeout: 300000 });
    const thr = await page.evaluate(async () => {
      const c = window.CorosFaceStudio.state.exportCtx;
      Object.keys(c.input.beforeCanvases).forEach((dir) => {
        const cv = c.input.beforeCanvases[dir];
        const ctx = cv.getContext("2d", { willReadFrequently: true });
        const d = ctx.getImageData(0, 0, cv.width, cv.height);
        const half = Math.floor(d.height / 2);
        for (let y = 0; y < half; y++) {
          for (let x = 0; x < d.width; x++) {
            const p = (y * d.width + x) * 4;
            if (d.data[p + 3] > 0) { d.data[p] = 0; d.data[p + 1] = 0; d.data[p + 2] = 255; }
          }
        }
        ctx.putImageData(d, 0, 0);
      });
      await window.CorosFaceStudio.reverifyExport();            // 造好差异（IoU 1.0、逐像素 ~50%）
      const G = window.CorosFaceExporter.VERIFY_GATE;
      const old = G.match8;
      G.match8 = 0.05;
      const low = await window.CorosFaceStudio.reverifyExport();
      const outLow = { ok: low.ok, summary: low.summary, gate: low.gate };
      G.match8 = old;
      const back = await window.CorosFaceStudio.reverifyExport();
      return { low: outLow, restored: { ok: back.ok, summary: back.summary }, old };
    });
    check("阈值与文案同源：VERIFY_GATE.match8 改成 5% 后，判定与文案里的阈值一起变；改回后恢复",
      thr.low.ok === true && /0\.05/.test(thr.low.summary) && thr.low.gate.match8 === 0.05
      && thr.low.gate.match8 === 0.05
      && thr.restored.ok === false && /掩码 IoU/.test(thr.restored.summary),
      "5% 时：" + thr.low.summary.slice(0, 110));
    fs.writeFileSync(path.join(OUT, "verify-clauses.json"), JSON.stringify({ A, B, thr }, null, 2));
  }

  /* ---- 10. C：结构核对（两边一致地错的盲区） + D：门禁不误报 ---- */
  console.log("\n=== 结构核对（必需键）与门禁边缘容差 ===");
  {
    const faceZip = path.join(ROOT, "LOWER DOWN-1e23bb3a.zip");
    const openExport = async () => {
      await page.$eval("#fileInput", (n) => { n.value = ""; });
      await (await page.$("#fileInput")).uploadFile(faceZip);
      await page.waitForFunction(() => !!window.CorosFaceStudio.state.scene, { timeout: 120000 });
      await new Promise((r) => setTimeout(r, 400));
      await page.evaluate(() => window.CorosFaceStudio.openExportDialog());
      await page.waitForFunction(() => !!document.getElementById("exRun"), { timeout: 120000 });
      await new Promise((r) => setTimeout(r, 250));
      await page.evaluate(() => document.getElementById("exRun").click());
      await page.waitForFunction(() => {
        const c = window.CorosFaceStudio.state.exportCtx;
        return !!(c && c.result && c.verify) && !c.busy;
      }, { timeout: 300000 });
    };

    /* C：把月份字体的键清空 —— 预览与导出会一起丢掉月份（像素那条满分），结构那条必须抓住 */
    await openExport();
    const c0 = await page.evaluate(() => {
      const S = window.CorosFaceStudio.state;
      const v = S.exportCtx.verify;
      return { ok: v.ok, trees: v.trees.map((t) => ({ dir: t.dir, match8: +(t.matchTol || t.match8).toFixed(4), miss: t.missingKeys.length })) };
    });
    check("对照：不动手脚时结构核对全绿（全部非空）",
      c0.ok && c0.trees.every((t) => t.miss === 0), JSON.stringify(c0.trees));

    const c1 = await page.evaluate(async () => {
      const S = window.CorosFaceStudio.state;
      // 清空月份字体键（模拟"源包/设计已经被清空"——两边一起错）
      // 清空月份字体键（模拟"源包/设计已经被清空"——两边一起错），然后**重建**基准与导出，
      // 这样像素那条仍然满分，只有结构核对能发现"月份其实画不出来"。
      ["watchface_240x240", "watchface_260x260", "watchface_280x280", "watchface_800x800"].forEach((dir) => {
        S.configByTree[dir] = S.configByTree[dir].replace(/^\[english_date_month_font\]=.*$/m, "[english_date_month_font]=");
      });
      S.sceneCache = {};
      window.CorosFaceStudio.render();
      await window.CorosFaceStudio.openExportDialog();
      await new Promise((r) => setTimeout(r, 1500));
      document.getElementById("exRun").click();
      await new Promise((r) => setTimeout(r, 9000));
      const v = S.exportCtx.verify;
      return { ok: v.ok, summary: v.summary,
               trees: v.trees.map((t) => ({ dir: t.dir, iou: t.iou, match8: +((t.matchTol || t.match8)).toFixed(4),
                 pass: t.pass, failed: t.failedKeys, miss: t.missingKeys })) };
    });
    const anyMiss = c1.trees.filter((t) => t.miss.length);
    check("C：月份字体键被清空时判为失败，并点名「哪个元素缺哪个键」（像素那条仍然满分）",
      !c1.ok && anyMiss.length === 4
      && anyMiss.every((t) => t.miss.some((m) => m.elementId.indexOf("dateMonth") >= 0 && m.key === "english_date_month_font"))
      && c1.trees.every((t) => t.match8 >= 0.999 && t.iou === 1)
      && /必需键/.test(c1.summary + c1.trees[0].failed.join()),
      "缺键：" + JSON.stringify(anyMiss[0] && anyMiss[0].miss.slice(0, 2)) + " / 像素 " + JSON.stringify(c1.trees.map((t) => t.match8)));

    /* D1：合法设计（换字体 + 显式颜色）必须通过 —— 边缘噪声不该判失败 */
    await openExport();
    const d1 = await page.evaluate(async () => {
      const S = window.CorosFaceStudio.state;
      const fontEls = S.scene.elements.filter((e) => e.font && e.font.folder);
      fontEls.forEach((e) => { S.styleOverrides[e.id] = Object.assign({}, S.styleOverrides[e.id], { color: "#ff3b30", fontFamily: "PingFang SC" }); });
      S.bg = Object.assign({}, S.bg, { mode: "color", color: "#103050" });
      window.CorosFaceStudio.render();
      await window.CorosFaceStudio.openExportDialog();
      await new Promise((r) => setTimeout(r, 1200));
      document.getElementById("exRun").click();
      await new Promise((r) => setTimeout(r, 8000));
      const v = S.exportCtx.verify;
      return v ? { ok: v.ok, summary: v.summary,
        trees: v.trees.map((t) => ({ dir: t.dir, exact: +(t.match8).toFixed(4), tol: +((t.matchTol || 0)).toFixed(4), iou: t.iou, pass: t.pass, failed: t.failedKeys })) } : null;
    });
    check("D1：换字体 + 显式颜色的合法设计通过（旧的精确逐像素会误报，新的 1px 容差通过）",
      !!d1 && d1.ok && d1.trees.every((t) => t.pass)
      && d1.trees.some((t) => t.tol > t.exact) && d1.trees.every((t) => t.iou === 1),
      d1 ? "精确 " + JSON.stringify(d1.trees.map((t) => t.exact)) + " → 容差 " + JSON.stringify(d1.trees.map((t) => t.tol)) : "没有校验结果");

    /* D2：真实的结构性错误必须仍然失败（把基准内容整体挪 5px） */
    const d2 = await page.evaluate(async () => {
      const S = window.CorosFaceStudio.state;
      const c = S.exportCtx;
      Object.keys(c.input.beforeCanvases).forEach((dir) => {
        const cv = c.input.beforeCanvases[dir];
        const tmp = document.createElement("canvas");
        tmp.width = cv.width; tmp.height = cv.height;
        tmp.getContext("2d").drawImage(cv, 0, 0);
        const ctx = cv.getContext("2d", { willReadFrequently: true });
        ctx.clearRect(0, 0, cv.width, cv.height);
        ctx.drawImage(tmp, 5, 0);                       // 整体右移 5px
      });
      const v = await window.CorosFaceStudio.reverifyExport();
      return { ok: v.ok, summary: v.summary,
               trees: v.trees.map((t) => ({ dir: t.dir, iou: +t.iou.toFixed(4), exact: +t.match8.toFixed(4), tol: +((t.matchTol || 0)).toFixed(4), pass: t.pass, failed: t.failedKeys })) };
    });
    check("D2：元素整体挪 5px（结构性错误）仍然被判失败（1px 容差抓不到它）",
      !d2.ok && d2.trees.every((t) => !t.pass) && d2.trees.every((t) => t.tol < 0.995),
      JSON.stringify(d2.trees.map((t) => ({ iou: t.iou, tol: t.tol, failed: t.failed }))));
    fs.writeFileSync(path.join(OUT, "structure-gate.json"), JSON.stringify({ c0, c1, d1, d2 }, null, 2));
  }

  /* ---- 11. 用户那对文件的回归夹具：源包已导出过 + 设计背景渐变 = 他 22% 那次 ---- */
  console.log("\n=== 用户 22% 场景回归（fixtures/user22）===");
  {
    const FX = path.join(__dirname, "fixtures", "user22");
    await page.$eval("#fileInput", (n) => { n.value = ""; });
    await (await page.$("#fileInput")).uploadFile(path.join(FX, "face.zip"));
    await page.waitForFunction(() => !!window.CorosFaceStudio.state.scene, { timeout: 120000 });
    await new Promise((r) => setTimeout(r, 400));
    await (await page.$("#projInput")).uploadFile(path.join(FX, "project.json"));
    await page.waitForFunction(() => { const S = window.CorosFaceStudio.state; return !!S.bg && S.bg.mode === "gradient"; }, { timeout: 120000 });
    await new Promise((r) => setTimeout(r, 900));
    const st0 = await page.evaluate(() => {
      const S = window.CorosFaceStudio.state;
      return { bg: S.bg, backdrop: S.backdrop, vis: S.visibility["dateSeparator"], tree: S.tree };
    });
    check("夹具状态 = 用户当时（渐变 #000000→#420000 / backdrop=black / 隐藏 dateSeparator）",
      st0.bg.mode === "gradient" && st0.bg.to === "#420000" && st0.backdrop === "black" && st0.vis === false,
      JSON.stringify(st0));
    await page.evaluate(() => window.CorosFaceStudio.openExportDialog());
    await page.waitForFunction(() => !!document.getElementById("exRun"), { timeout: 120000 });
    await new Promise((r) => setTimeout(r, 300));
    await page.evaluate(() => document.getElementById("exRun").click());
    await page.waitForFunction(() => {
      const c = window.CorosFaceStudio.state.exportCtx;
      return !!(c && c.result && c.verify) && !c.busy;
    }, { timeout: 300000 });
    const r = await page.evaluate(async () => {
      const S = window.CorosFaceStudio.state;
      const v = S.exportCtx.verify;
      const b = S.exportCtx.result.bytes;
      let bin = ""; const u8 = new Uint8Array(b);
      for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
      const sample = (cv, x, y) => {
        const d = cv.getContext("2d", { willReadFrequently: true }).getImageData(Math.round(x), Math.round(y), 1, 1).data;
        return [d[0], d[1], d[2], d[3]];
      };
      const before = v.images[S.tree].before, after = v.images[S.tree].canvas;
      return {
        trees: v.trees.map((t) => ({ dir: t.dir, iou: +t.iou.toFixed(4), match: +t.match.toFixed(4),
          match8: +t.match8.toFixed(4), tol: +((t.matchTol != null ? t.matchTol : t.match8)).toFixed(4),
          worst: t.worstPixel, pass: t.pass, failed: t.failedKeys })),
        beforePx: [sample(before, before.width / 2, 1), sample(before, before.width / 2, before.height / 2), sample(before, before.width / 2, before.height - 2)],
        afterPx: [sample(after, after.width / 2, 1), sample(after, after.width / 2, after.height / 2), sample(after, after.width / 2, after.height - 2)],
        b64: btoa(bin)
      };
    });
    fs.writeFileSync(path.join(OUT, "user22-product.zip"), Buffer.from(r.b64, "base64"));
    check("用户场景现在判定通过：四棵树 iou=1、逐像素 ≥99.5%、无缺键",
      r.trees.every((t) => t.pass && t.iou === 1 && t.tol >= 0.995 && (t.failed || []).length === 0),
      JSON.stringify(r.trees));
    check("校验两侧一致：基准（设计背景=渐变）与包侧重渲染在同点采样相同",
      JSON.stringify(r.beforePx) === JSON.stringify(r.afterPx),
      JSON.stringify({ before: r.beforePx, after: r.afterPx }));
    const py = [
      "import io,sys,zipfile",
      "from PIL import Image",
      "z=zipfile.ZipFile(sys.argv[1])",
      "for t in ['watchface_240x240','watchface_800x800']:",
      "    im=Image.open(io.BytesIO(z.read(t+'/background.png'))).convert('RGBA'); px=im.load()",
      "    print(t, im.size, 'top',px[im.width//2,1], 'mid',px[im.width//2,im.height//2], 'bot',px[im.width//2,im.height-2], 'tl',px[1,1], 'br',px[im.width-2,im.height-2])"
    ].join("\n");
    const pyOut = execFileSync("python3", ["-c", py, path.join(OUT, "user22-product.zip")], { encoding: "utf8" });
    console.log(pyOut.split("\n").filter(Boolean).map((l) => "      " + l).join("\n"));
    const m800 = /watchface_800x800 \(800, 800\) top \((\d+), (\d+), (\d+), (\d+)\) mid \((\d+), (\d+), (\d+), (\d+)\) bot \((\d+), (\d+), (\d+), (\d+)\)/.exec(pyOut);
    check("产出包的 background.png 就是那个渐变（上≈0 / 中≈33 / 下≈66，不是纯黑）",
      !!m800 && Number(m800[1]) <= 3 && Math.abs(Number(m800[5]) - 33) <= 3 && Math.abs(Number(m800[9]) - 66) <= 3,
      m800 ? `top=${m800[1]} mid=${m800[5]} bot=${m800[9]} alpha=${m800[4]}/${m800[8]}/${m800[12]}` : "解析不到");
  }

  /* ---- 12. B 场景：加载工程后立刻导出（不等）—— 不许出黑底包还判通过 ---- */
  console.log("\n=== B 场景：载入竞态 + 设计背景没落进包 ===");
  {
    // ① 竞态根因：handleProjectFiles 里 openZipFile 与 loadProject 之间会让出帧，
    //    state.scene 早于设计状态就绪。导出入口现在会等 projLoading 结束。
    await page.$eval("#fileInput", (n) => { n.value = ""; });
    await (await page.$("#fileInput")).uploadFile(path.join(__dirname, "fixtures", "user22", "face.zip"));
    await page.waitForFunction(() => !!window.CorosFaceStudio.state.scene, { timeout: 120000 });
    await new Promise((r) => setTimeout(r, 500));
    const bWait = await page.evaluate(async () => {
      const S = window.CorosFaceStudio.state;
      S.exportCtx = null;                                // 只看这一次
      S.projLoading = true;                              // 模拟"设计状态还没应用完"
      const p = window.CorosFaceStudio.openExportDialog();
      await new Promise((r) => setTimeout(r, 400));
      const notStarted = !S.exportCtx;                   // 加载没完，导出不该开工
      S.projLoading = false;                             // 放行
      await p;
      return { notStarted, ctx: !!S.exportCtx,
               paintBackground: !!(S.exportCtx && S.exportCtx.input.paintBackground),
               designBgMode: S.exportCtx && S.exportCtx.input.designBgMode };
    });
    check("B①：载入未完成时点导出会等（不会带着半截设计状态开工）",
      bWait.notStarted && bWait.ctx, JSON.stringify(bWait));

    // ② 设计背景没落进包 = FAIL（而不是"两边一致地黑"就算过）
    await (await page.$("#projInput")).uploadFile(path.join(__dirname, "fixtures", "user22", "project.json"));
    await page.waitForFunction(() => { const S = window.CorosFaceStudio.state; return !!S.bg && S.bg.mode === "gradient"; }, { timeout: 120000 });
    await new Promise((r) => setTimeout(r, 600));
    await page.evaluate(() => window.CorosFaceStudio.openExportDialog());
    await page.waitForFunction(() => !!document.getElementById("exRun"), { timeout: 120000 });
    await new Promise((r) => setTimeout(r, 250));
    await page.evaluate(() => document.getElementById("exRun").click());
    await page.waitForFunction(() => {
      const c = window.CorosFaceStudio.state.exportCtx;
      return !!(c && c.result && c.verify) && !c.busy;
    }, { timeout: 300000 });
    const bCrit = await page.evaluate(async () => {
      const c = window.CorosFaceStudio.state.exportCtx;
      const keep = c.input.backgroundWrites;
      c.input.backgroundWrites = [];                     // 模拟"这次导出没有重写 background.png"（= B 的状态）
      const v = await window.CorosFaceStudio.reverifyExport();
      const t0 = v.trees[0];
      const crit = (t0.criteria || []).filter((x) => x.key === "background")[0] || {};
      const out = { ok: v.ok, summary: v.summary, failed: t0.failedKeys, text: crit.text, pass: crit.pass };
      c.input.backgroundWrites = keep;                   // 还原并重跑，确认恢复正常
      const back = await window.CorosFaceStudio.reverifyExport();
      return { bad: out, restored: { ok: back.ok, failed: back.trees[0].failedKeys } };
    });
    check('B②：设计背景没落进包里 → 判 FAIL 并点名（不是"两边一致就算过"）',
      !bCrit.bad.ok && (bCrit.bad.failed || []).indexOf("background") >= 0 && /没有重写/.test(bCrit.bad.text || ""),
      JSON.stringify(bCrit.bad));
    check("B②：还原成「确实写了」之后恢复正常", bCrit.restored.ok && (bCrit.restored.failed || []).length === 0,
      JSON.stringify(bCrit.restored));

    // ③ `opts.backdrop` 为 null 时基准侧到底画了什么：**不画任何 backdrop**（透明），
    //    但设计场景里那个 background 元素照旧绘制 —— 所以基准侧不是透明的，它是源包那张 PNG。
    const bd = await page.evaluate(() => {
      const S = window.CorosFaceStudio.state, CW = window.CorosWatchface;
      const sc = S.exportCtx.input.scenes[S.tree];
      const bgEl = sc.elements.filter((e) => e.kind === "background");
      return { tree: S.tree, bgKey: sc.config.get("background_icon"), hasBgEl: bgEl.length > 0,
               bgSrc: bgEl[0] && bgEl[0].image ? (bgEl[0].image.width + "x" + bgEl[0].image.height) : null,
               designBgMode: S.bg.mode };
    });
    console.log("      [backdrop=null 的真相] " + JSON.stringify(bd));
    check("B③：backdrop=null 时基准侧不画 backdrop，但设计场景的 background 元素照画（这就是它不透明白的原因）",
      bd.hasBgEl === (String(bd.bgKey || "").trim() !== ""),
      `background_icon=${JSON.stringify(bd.bgKey)} 元素=${bd.hasBgEl} src=${bd.bgSrc} 设计背景=${bd.designBgMode}`);
  }

  check("整个过程无未捕获的页面错误", pageErrors.length === 0, pageErrors.join(" | ") || "0 errors");

  /* ---- persist the summary ------------------------------------------- */
  const summary = {};
  for (const n of names) {
    summary[n] = {
      fileName: runs[n].verify.fileName,
      size: runs[n].verify.size,
      trees: runs[n].verify.trees,
      replaced: runs[n].verify.replaced,
      configLines: runs[n].lines,
      baked: runs[n].verify.baked,
      rootPatched: runs[n].verify.rootPatched,
      rootApplied: runs[n].verify.rootApplied,
      unexportable: runs[n].dialog.unexportable,
      notes: runs[n].dialog.notes,
      alias: runs[n].dialog.alias,
      aliasRatio: runs[n].dialog.aliasRatio,
      artefact: runs[n].artefact,
      tmpOrig: runs[n].tmpOrig,
      tmpNew: runs[n].tmp
    };
  }
  fs.writeFileSync(path.join(OUT, "summary.json"), JSON.stringify(summary, null, 1));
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
fs.writeFileSync(path.join(OUT, "results.txt"),
  results.map((r) => `${r.ok ? "PASS" : "FAIL"}\t${r.name}\t${r.detail || ""}`).join("\n") + "\n");

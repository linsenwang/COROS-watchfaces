/*
 * addremove.mjs — phase 2c Task A verification: 添加 / 移除元素.
 *
 * 1. LOWER DOWN @240: add 电量 + 卡路里 through the picker, drag each one, export.
 * 2. unzip -p the exported configs: the placed rect/font values, the proportional
 *    copies in the other trees, and the root config alias.
 * 3. reopen the export in the studio and check the added elements render where
 *    they were placed (the export dialog's own per-element ink comparison).
 * 4. CorosLink's inspectArchive must still accept the package.
 * 5. 移除 an originally-configured element (the seconds) after hiding it.
 * 6. Stress: offer every addable item on every tree, add each one, and prove
 *    nothing throws and every unsupported item carries a named reason.
 *
 * Usage: node addremove.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { installWatchdog } from "./watchdog.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.join(__dirname, "out", "export");
const SHOTS = path.join(__dirname, "out", "studio");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const LOWER = path.join(ROOT, "LOWER DOWN-1e23bb3a.zip");
const LARGE = path.join(ROOT, "LARGE-5d53f245.zip");

fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail != null ? "   " + detail : ""}`);
}
function fileUrl(p) { return "file://" + p.split("/").map(encodeURIComponent).join("/"); }
function unzip(args) { return execFileSync("/usr/bin/unzip", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }); }

function readZipEntries(filePath) {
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
    out.set(name, { data: method === 8 ? zlib.inflateRawSync(payload) : Buffer.from(payload) });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

const wd = installWatchdog(330, "addremove.mjs");
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: true,
  args: ["--allow-file-access-from-files", "--disable-web-security", "--no-sandbox", "--hide-scrollbars"]
});
const pageErrors = [];
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => { pageErrors.push(e.message); console.log("  [pageerror]", e.message); });
  const cdp = await page.createCDPSession();
  await cdp.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: OUT, eventsEnabled: true });
  page.on("console", (m) => {
    const t = m.text();
    if (/^\[导出/.test(t)) console.log("    " + t);
    else if (m.type() === "error") console.log("    [console.error]", t.slice(0, 200));
  });
  await page.goto(fileUrl(path.join(ROOT, "coros-face-studio.html")), { waitUntil: "load" });
  await page.evaluate(() => document.getElementById("exportModal").classList.remove("on"));

  const state = () => page.evaluate(() => {
    const S = window.CorosFaceStudio.state;
    return { tree: S.tree, zoom: S.zoom, sceneW: S.scene && S.scene.width,
             sel: S.sel.slice(), primary: S.primary, edits: S.edits.length,
             added: JSON.parse(JSON.stringify(S.added)), comp: S.complication };
  });
  const bounds = (id) => page.evaluate((i) => window.CorosFaceStudio.elementBounds(i), id);
  const toClient = async (fx, fy) => {
    const s = await state();
    const r = await page.evaluate(() => { const b = document.getElementById("face").getBoundingClientRect(); return { left: b.left, top: b.top }; });
    return { x: r.left + fx * s.zoom, y: r.top + fy * s.zoom };
  };
  const dragMouse = async (from, to, { alt = true, steps = 10 } = {}) => {
    if (alt) await page.keyboard.down("Alt");
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps });
    await page.mouse.move(to.x, to.y, { steps });
    await page.mouse.up();
    if (alt) await page.keyboard.up("Alt");
  };
  const openPicker = async () => {
    await page.click("#btnAdd");
    await page.waitForFunction(() => document.getElementById("addModal").classList.contains("on"));
    await new Promise((r) => setTimeout(r, 200));
  };
  const pickerRows = () => page.$$eval("#addModal .addRow", (ns) => ns.map((n) => ({
    label: (n.querySelector(".nm b") || {}).textContent || "",
    keys: (n.querySelector(".nm code") || {}).textContent || "",
    why: (n.querySelector(".why") || {}).textContent || "",
    add: (n.querySelector("[data-add]") || {}).dataset ? n.querySelector("[data-add]").dataset.add : null
  })));
  const addByItemId = async (id) => {
    await page.evaluate((i) => {
      const b = Array.from(document.querySelectorAll("#addModal [data-add]")).find((x) => x.dataset.add === i);
      if (!b) throw new Error("no add button for " + i);
      b.click();
    }, id);
    await new Promise((r) => setTimeout(r, 500));
  };
  const closePicker = async () => page.evaluate(() => document.getElementById("addModal").classList.remove("on"));
  const cfgLine = (zipFile, entry, key) => {
    const text = execFileSync("/usr/bin/unzip", ["-p", zipFile, entry], { maxBuffer: 32 * 1024 * 1024 }).toString("binary");
    const m = new RegExp("\\[" + key + "\\][ \\t]*=[ \\t]*([^\\r\\n]*)").exec(text);
    return m ? m[1].trim() : null;
  };

  /* ================= 1. LOWER DOWN @240：添加 电量 + 卡路里 ================= */
  console.log("\n=== LOWER DOWN @240：添加 电量 / 卡路里，拖动，导出 ===");
  await (await page.$("#fileInput")).uploadFile(LOWER);
  await page.waitForFunction(() => !!window.CorosFaceStudio.state.scene && window.CorosFaceStudio.state.zipName.indexOf("LOWER") === 0, { timeout: 120000 });
  await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    const d = S.state.pkg.resolutions[0].dir;
    Array.from(document.querySelectorAll("#treeChips .chip")).find((c) => c.title.indexOf(d) === 0).click();
  });
  await new Promise((r) => setTimeout(r, 600));
  check("已切到 240 树", (await state()).tree === "watchface_240x240", (await state()).tree);

  const before240 = await page.evaluate(() => {
    const c = window.CorosFaceStudio.state.scene.config;
    return { battery: c.get("battery_level_rect"), kcal: c.get("kcal_rect") };
  });
  check("模板里 battery_level_rect / kcal_rect 原本为空",
    !String(before240.battery).trim() && !String(before240.kcal).trim(), JSON.stringify(before240));

  await openPicker();
  const cat1 = await pickerRows();
  await page.screenshot({ path: path.join(SHOTS, "2c-add-picker.png") });
  const nAdd = cat1.filter((r) => r.add).length;
  const nNo = cat1.filter((r) => !r.add).length;
  check("添加清单同时给出可添加项与带原因的不可添加项", nAdd >= 9 && nNo >= 8, `可添加 ${nAdd} / 不可 ${nNo}`);
  await addByItemId("add:metric:battery");
  await addByItemId("add:metric:calories");
  const afterAdd = await state();
  // S.added 同时记候选 id（用于重放）与真实 element id（用于界面标记）
  const addedMap = afterAdd.added["watchface_240x240"] || {};
  check("添加被记入编辑模型（候选 id + element id）",
    addedMap["add:metric:battery"] && addedMap["add:metric:calories"]
      && addedMap["metric:battery"] && addedMap["metric:calories"], JSON.stringify(addedMap));
  const b0 = await bounds("metric:battery"), k0 = await bounds("metric:calories");
  check("两个新元素真的出现在场景里且可编辑",
    !!b0 && !!k0 && b0.w > 0 && k0.w > 0, `battery=${JSON.stringify(b0)} kcal=${JSON.stringify(k0)}`);
  check("默认位置没有重叠",
    !(b0.x < k0.x + k0.w && b0.x + b0.w > k0.x && b0.y < k0.y + k0.h && b0.y + b0.h > k0.y),
    `battery=${JSON.stringify(b0)} kcal=${JSON.stringify(k0)}`);
  const tagInfo = await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    S.select(["metric:calories"]);
    const rows = Array.from(document.querySelectorAll("#listWrap .row"));
    const tagged = rows.filter((r) => r.textContent.indexOf("新增") >= 0).map((r) => r.dataset.id);
    const panel = document.getElementById("propsWrap").textContent;
    const el = S.getScene().element("metric:calories");
    return { tagged: tagged, yours: /这是你添加的元素/.test(panel), colorKeys: el.colorKeys,
             colorEnabled: !!document.querySelector('#propsWrap input[type=color]:not([disabled])'),
             hint: (panel.match(/颜色：[^。]*/) || [""])[0] };
  });
  check("新元素在列表里带「新增」标记、属性面板标注为你添加的",
    tagInfo.tagged.indexOf("metric:battery") >= 0 && tagInfo.tagged.indexOf("metric:calories") >= 0 && tagInfo.yours,
    JSON.stringify(tagInfo.tagged) + " yours=" + tagInfo.yours);
  check("新元素拿到了真实的 *_font_color 键（颜色可导出）",
    tagInfo.colorKeys.length > 0 && /_font_color$/.test(tagInfo.colorKeys[0]) && tagInfo.colorEnabled,
    JSON.stringify(tagInfo.colorKeys) + " → " + tagInfo.hint);

  const cfgAfterAdd = await page.evaluate(() => {
    const c = window.CorosFaceStudio.state.scene.config;
    return { battery: c.get("battery_level_rect"), bfont: c.get("battery_level_font"),
             kcal: c.get("kcal_rect"), kfont: c.get("kcal_font") };
  });
  console.log("      写入的键：" + JSON.stringify(cfgAfterAdd));
  check("添加写入了 rect + font（值非空）",
    /^\{/.test(cfgAfterAdd.battery || "") && !!cfgAfterAdd.bfont && /^\{/.test(cfgAfterAdd.kcal || "") && !!cfgAfterAdd.kfont,
    JSON.stringify(cfgAfterAdd));

  // 拖动到指定位置（先关掉添加弹窗，它是全屏遮罩会挡住画布）
  await closePicker();
  const target = { battery: { x: 40, y: 196 }, kcal: { x: 150, y: 196 } };
  for (const [id, t] of [["metric:battery", target.battery], ["metric:calories", target.kcal]]) {
    const nb = await bounds(id);
    await page.evaluate((i) => window.CorosFaceStudio.select([i]), id);
    const from = await toClient(nb.x + nb.w / 2, nb.y + nb.h / 2);
    const to = await toClient(t.x + nb.w / 2, t.y + nb.h / 2);
    await dragMouse(from, to);
  }
  const b1 = await bounds("metric:battery"), k1 = await bounds("metric:calories");
  check("拖到指定位置（battery 40,196 / calories 150,196）",
    b1.x === target.battery.x && b1.y === target.battery.y && k1.x === target.kcal.x && k1.y === target.kcal.y,
    `battery=${b1.x},${b1.y}  kcal=${k1.x},${k1.y}`);
  await page.screenshot({ path: path.join(SHOTS, "2c-added-metrics.png") });

  const expect = {
    batteryRect: `{${b1.x},${b1.y},${b1.x + b1.w},${b1.y + b1.h},hcenter|vcenter}`,
    kcalRect: `{${k1.x},${k1.y},${k1.x + k1.w},${k1.y + k1.h},hcenter|vcenter}`,
    batteryFont: cfgAfterAdd.bfont, kcalFont: cfgAfterAdd.kfont
  };

  // 导出
  await closePicker();
  await page.click("#btnExport");
  await page.waitForFunction(() => !!window.CorosFaceStudio.state.exportCtx, { timeout: 180000 });
  await page.evaluate(() => document.getElementById("exRun").click());
  await page.waitForFunction(() => {
    const c = window.CorosFaceStudio.state.exportCtx;
    return c && c.verify && !c.busy;
  }, { timeout: 300000 });
  const verify = await page.evaluate(() => {
    const c = window.CorosFaceStudio.state.exportCtx;
    return { fileName: c.result.fileName, size: c.result.bytes.length, ok: c.verify.ok,
             trees: c.verify.trees.map((t) => ({ dir: t.dir, iou: t.iou, worst: t.worstElementDelta,
               pass: t.pass, els: t.elements.map((e) => ({ id: e.id, before: e.before, after: e.after })) })) };
  });
  console.log("      逐树 IoU：" + verify.trees.map((t) => `${t.dir}=${t.iou.toFixed(4)}`).join("  "));
  check("导出 + 应用内往返校验通过（含新增元素）", verify.ok && verify.trees.every((t) => t.iou >= 0.97),
    verify.trees.map((t) => t.iou.toFixed(4)).join(", "));
  const t240 = verify.trees.find((t) => t.dir === "watchface_240x240");
  const eb = t240 && t240.els.find((e) => e.id === "metric:battery");
  const ek = t240 && t240.els.find((e) => e.id === "metric:calories");
  check("校验表里包含新增的 电量 / 卡路里，且墨迹框一致",
    !!eb && !!ek && eb.before && eb.after && eb.before.x0 === eb.after.x0 && eb.before.y0 === eb.after.y0
      && ek.before && ek.after && ek.before.x0 === ek.after.x0,
    `battery ${JSON.stringify(eb && eb.before)} vs ${JSON.stringify(eb && eb.after)}`);
  await page.evaluate(() => document.getElementById("exportModal").classList.remove("on"));

  let artefact = null;
  for (let i = 0; i < 60; i++) {
    const hit = fs.readdirSync(OUT).filter((f) => f.endsWith(".zip") && f.indexOf("LOWER_DOWN") === 0);
    if (hit.length) { artefact = path.join(OUT, hit[0]); break; }
    await new Promise((r) => setTimeout(r, 250));
  }
  check("导出包落盘", !!artefact, artefact || "(未找到)");

  /* ================= 2. unzip -p：写入的值 / 比例同步 / 根 config ============ */
  const L240 = cfgLine(artefact, "watchface_240x240/config.txt", "battery_level_rect");
  const L240f = cfgLine(artefact, "watchface_240x240/config.txt", "battery_level_font");
  const K240 = cfgLine(artefact, "watchface_240x240/config.txt", "kcal_rect");
  const K240f = cfgLine(artefact, "watchface_240x240/config.txt", "kcal_font");
  console.log("      240: battery_level_rect=" + L240 + "  font=" + L240f);
  console.log("      240: kcal_rect=" + K240 + "  font=" + K240f);
  check("240 树 battery_level_rect 等于画布上放置的几何", L240 === expect.batteryRect, `${L240} vs ${expect.batteryRect}`);
  check("240 树 kcal_rect 等于画布上放置的几何", K240 === expect.kcalRect, `${K240} vs ${expect.kcalRect}`);
  check("240 树 _font 指向真实存在的字体文件夹", L240f === expect.batteryFont && K240f === expect.kcalFont && /x/.test(L240f || ""),
    `${L240f} / ${K240f}`);

  // 比例换算的口径 = 应用里的 replayEdit：x/y/w/h 分别换算（x1 = x + w），
  // 独立算一遍期望值，和 app 的实现无关。
  const sc = (v) => Math.max(2, Math.round(v / 240 * 800));
  const ox = (v) => Math.round(v / 240 * 800);
  const exp800 = {
    b: `{${ox(b1.x)},${ox(b1.y)},${ox(b1.x) + sc(b1.w)},${ox(b1.y) + sc(b1.h)},hcenter|vcenter}`,
    k: `{${ox(k1.x)},${ox(k1.y)},${ox(k1.x) + sc(k1.w)},${ox(k1.y) + sc(k1.h)},hcenter|vcenter}`
  };
  const L800 = cfgLine(artefact, "watchface_800x800/config.txt", "battery_level_rect");
  const K800 = cfgLine(artefact, "watchface_800x800/config.txt", "kcal_rect");
  console.log("      800（独立算出的比例期望）：" + exp800.b + " / " + exp800.k);
  check("800 树拿到按比例换算后的几何", L800 === exp800.b && K800 === exp800.k, `${L800} / ${K800}`);
  const L280 = cfgLine(artefact, "watchface_280x280/config.txt", "battery_level_rect");
  check("280 树也拿到了非空的自身版本", /^\{/.test(L280 || "") && L280 !== L240, String(L280));
  const rootB = cfgLine(artefact, "config.txt", "battery_level_rect");
  check("根 config.txt（240 别名）与 240 树一致", rootB === L240, `${rootB} vs ${L240}`);

  /* ================= 3. CorosLink 仍然接受 ================================= */
  console.log("\n=== CorosLink 归档检查 ===");
  let clOut = "";
  try {
    clOut = String(execFileSync(process.execPath, ["--experimental-transform-types", "--import", "./cl-hooks.mjs", "coroslink-check.mjs", artefact, LOWER],
      { cwd: __dirname, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
  } catch (e) { clOut = String(e.stdout || "") + String(e.stderr || e.message); }
  const shown = clOut.split("\n").filter((l) => !/MODULE_TYPELESS|Reparsing|To eliminate|trace-warnings/.test(l));
  console.log(shown.map((l) => "    " + l).join("\n"));
  check("含新增元素的导出包仍被 CorosLink 接受",
    (shown.join("\n").match(/CorosLink 接受：是/g) || []).length === 2, `${(shown.join("\n").match(/接受：是/g) || []).length}/2`);
  fs.writeFileSync(path.join(OUT, "addremove-coroslink.txt"), shown.join("\n"));

  const unzipT = (() => { try { return unzip(["-t", artefact]); } catch (e) { return String(e.stdout || ""); } })();
  check("新增元素后 unzip -t 仍无错误", /No errors detected/.test(unzipT), unzipT.trim().split("\n").pop().trim());

  /* ================= 4. 移除：先隐藏再移除秒 ============================== */
  console.log("\n=== 移除：先隐藏、再移除（模板原有元素） ===");
  await (await page.$("#fileInput")).uploadFile(LOWER);
  await page.waitForFunction(() => !!window.CorosFaceStudio.state.scene && window.CorosFaceStudio.state.zipName.indexOf("LOWER") === 0, { timeout: 120000 });
  await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    const d = S.state.pkg.resolutions[0].dir;
    Array.from(document.querySelectorAll("#treeChips .chip")).find((c) => c.title.indexOf(d) === 0).click();
  });
  await new Promise((r) => setTimeout(r, 600));
  const hideInfo = await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    const rows = Array.from(document.querySelectorAll("#listWrap .row"));
    const r = rows.find((x) => x.dataset.id === "timeDigit:seconds.high");
    r.querySelector('[data-act="vis"]').click();
    return { vis: S.state.visibility["timeDigit:seconds.high"], listed: !!r };
  });
  check("秒十位：隐藏（保留行、可恢复）", hideInfo.vis === false && hideInfo.listed, JSON.stringify(hideInfo));
  const rmInfo = await page.evaluate(async () => {
    const S = window.CorosFaceStudio;
    S.select(["timeDigit:seconds.high"]);
    const btn = Array.from(document.querySelectorAll("#propsWrap button")).find((b) => /^移除/.test(b.textContent));
    const hint = document.getElementById("propsWrap").textContent;
    const keysShown = /将清空的键：/.test(hint);
    btn.click();
    await new Promise((r) => setTimeout(r, 900));
    return { keysShown, hint: hint.slice(0, 120),
             stillThere: !!S.getScene().element("timeDigit:seconds.high"),
             cfg: S.state.scene.config.get("time_second_high_pos") };
  });
  check("属性面板区分隐藏/移除并列出将清空的键", rmInfo.keysShown, rmInfo.hint);
  check("移除后元素从场景消失、config 键被清空",
    !rmInfo.stillThere && rmInfo.cfg === "", JSON.stringify({ there: rmInfo.stillThere, cfg: rmInfo.cfg }));

  await page.click("#btnExport");
  await page.waitForFunction(() => !!window.CorosFaceStudio.state.exportCtx && !window.CorosFaceStudio.state.exportCtx.busy, { timeout: 180000 });
  await page.evaluate(() => document.getElementById("exRun").click());
  await page.waitForFunction(() => {
    const c = window.CorosFaceStudio.state.exportCtx;
    return c && c.verify && !c.busy;
  }, { timeout: 300000 });
  const rmVerify = await page.evaluate(() => {
    const c = window.CorosFaceStudio.state.exportCtx;
    return { ok: c.verify.ok, file: c.result.fileName,
             iou: c.verify.trees.map((t) => t.iou),
             secHighInAfter: c.verify.trees[0].elements.some((e) => e.id === "timeDigit:seconds.high") };
  });
  console.log("      逐树 IoU：" + rmVerify.iou.map((v) => v.toFixed(4)).join(", "));
  check("移除后导出的包仍通过往返校验", rmVerify.ok);
  let rmArtefact = null;
  for (let i = 0; i < 60; i++) {
    const hit = fs.readdirSync(OUT).filter((f) => f.endsWith(".zip") && f.indexOf("LOWER_DOWN") === 0);
    if (hit.length) { rmArtefact = path.join(OUT, hit[0]); break; }
    await new Promise((r) => setTimeout(r, 250));
  }
  const rmHigh = cfgLine(rmArtefact, "watchface_240x240/config.txt", "time_second_high_pos");
  const rmLow = cfgLine(rmArtefact, "watchface_240x240/config.txt", "time_second_low_pos");
  check("导出的 config 里秒十位被清空、秒个位仍在",
    rmHigh === "" && /^\{/.test(rmLow || ""), `high=${JSON.stringify(rmHigh)} low=${rmLow}`);
  const rmT = (() => { try { return unzip(["-t", rmArtefact]); } catch (e) { return String(e.stdout || ""); } })();
  check("移除后 unzip -t 无错误", /No errors detected/.test(rmT), rmT.trim().split("\n").pop().trim());
  await page.evaluate(() => document.getElementById("exportModal").classList.remove("on"));

  /* ================= 5. 压力测试：把每一项都加一遍 ========================= */
  console.log("\n=== 压力测试：每个分辨率逐项添加 ===");
  const report = {};
  for (const [face, zip] of [["LOWER", LOWER], ["LARGE", LARGE]]) {
    await (await page.$("#fileInput")).uploadFile(zip);
    await page.waitForFunction((z) => !!window.CorosFaceStudio.state.scene && window.CorosFaceStudio.state.zipName === z, { timeout: 120000 }, path.basename(zip));
    await new Promise((r) => setTimeout(r, 400));
    const trees = await page.evaluate(() => window.CorosFaceStudio.state.pkg.resolutions.map((r) => r.dir));
    report[face] = {};
    for (const dir of trees) {
      await page.evaluate((d) => {
        Array.from(document.querySelectorAll("#treeChips .chip")).find((c) => c.title.indexOf(d) === 0).click();
      }, dir);
      await new Promise((r) => setTimeout(r, 400));
      await openPicker();
      const rows = await pickerRows();
      const addable = rows.filter((r) => r.add).map((r) => r.label);
      const blocked = rows.filter((r) => !r.add).map((r) => r.label + " — " + r.why);
      // 逐个添加（每次都重新打开选择器，因为清单会刷新）
      let added = 0, failed = [];
      for (const id of rows.filter((r) => r.add).map((r) => r.add)) {
        try {
          const stillThere = await page.evaluate((i) => !!Array.from(document.querySelectorAll("#addModal [data-add]")).find((x) => x.dataset.add === i), id);
          if (!stillThere) { await closePicker(); await openPicker(); }
          const can = await page.evaluate((i) => !!Array.from(document.querySelectorAll("#addModal [data-add]")).find((x) => x.dataset.add === i), id);
          if (!can) { added++; continue; }   // 已经加过了
          await addByItemId(id);
          added++;
        } catch (e) {
          failed.push(id + ": " + e.message);
        }
      }
      const st = await state();
      report[face][dir] = { addable, blocked, added, failed, elements: await page.evaluate(() => window.CorosFaceStudio.getScene().elements.length) };
      await closePicker();
      check(`${face} ${dir}：逐项添加无异常（${addable.length} 项可添加，${blocked.length} 项带原因）`,
        failed.length === 0 && blocked.every((b) => /—\s*\S/.test(b)),
        failed.length ? failed.join(" | ") : `元素数 ${report[face][dir].elements}`);
    }
  }
  fs.writeFileSync(path.join(OUT, "addremove-catalogue.json"), JSON.stringify(report, null, 1));
  console.log("      清单已写入 out/export/addremove-catalogue.json");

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
fs.writeFileSync(path.join(OUT, "addremove-results.txt"),
  results.map((r) => `${r.ok ? "PASS" : "FAIL"}\t${r.name}\t${r.detail || ""}`).join("\n") + "\n");

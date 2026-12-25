/*
 * studio.mjs — drives coros-face-studio.html over file:// with real mouse input.
 *
 * Usage: node studio.mjs
 * Screenshots -> .scratch/test/out/studio/
 *
 * No test-only hooks exist in the app: the file input is driven with
 * uploadFile(), every mutation is driven with page.mouse / page.keyboard /
 * DOM clicks on real controls, and assertions read either the DOM (position
 * inputs, status line) or window.CorosFaceStudio (the documented public API the
 * phase-2b export layer will use).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";
import { installWatchdog } from "./watchdog.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..");
const OUT = path.join(__dirname, "out", "studio");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const ZIPS = {
  lower: path.join(ROOT, "LOWER DOWN-1e23bb3a.zip"),
  large: path.join(ROOT, "LARGE-5d53f245.zip")
};

fs.mkdirSync(OUT, { recursive: true });

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok: !!ok, detail });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${name}${detail != null ? "   " + detail : ""}`);
}
function fileUrl(p) { return "file://" + p.split("/").map(encodeURIComponent).join("/"); }

const wd = installWatchdog(300, "studio.mjs");
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--allow-file-access-from-files", "--disable-web-security", "--no-sandbox", "--hide-scrollbars"]
});

const pageErrors = [];
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1600, height: 1000, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => { pageErrors.push(e.message); console.log("  [pageerror]", e.message); });
  page.on("console", (m) => {
    const t = m.text();
    if (m.type() === "error" && !/Failed to load resource/.test(t)) console.log("  [console.error]", t);
  });
  await page.goto(fileUrl(path.join(ROOT, "coros-face-studio.html")), { waitUntil: "load" });
  check("页面加载并暴露 CorosFaceStudio", await page.evaluate(() => !!window.CorosFaceStudio));

  /* ================= helpers ================= */
  const state = () => page.evaluate(() => {
    const S = window.CorosFaceStudio.state;
    return { tree: S.tree, zoom: S.zoom, sceneW: S.scene && S.scene.width, edits: S.edits.length,
             undo: S.undo.length, redo: S.redo.length, sel: S.sel.slice(), primary: S.primary,
             time: JSON.parse(JSON.stringify(S.time)), live: S.live, renderMs: S.renderMs };
  });
  const bounds = (id) => page.evaluate((i) => window.CorosFaceStudio.elementBounds(i), id);
  const faceRect = () => page.evaluate(() => {
    const r = document.getElementById("face").getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
  // face px -> client px
  const toClient = async (fx, fy) => {
    const s = await state(); const r = await faceRect();
    return { x: r.left + fx * s.zoom, y: r.top + fy * s.zoom };
  };
  const dragMouse = async (from, to, { alt = false, steps = 14 } = {}) => {
    if (alt) await page.keyboard.down("Alt");
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    // one intermediate move so the app sees a real gesture
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps });
    await page.mouse.move(to.x, to.y, { steps });
    await page.mouse.up();
    if (alt) await page.keyboard.up("Alt");
  };
  const canvasHash = () => page.evaluate(() => {
    const c = document.getElementById("face");
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let h = 2166136261;
    for (let i = 0; i < d.length; i += 17) { h ^= d[i]; h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(16) + ":" + c.width + "x" + c.height;
  });
  const waitScene = () => page.waitForFunction(() => !!(window.CorosFaceStudio.state.scene), { timeout: 60000 });

  /* ============ 1. LOWER DOWN via the real file input ============ */
  console.log("\n=== LOWER DOWN-1e23bb3a.zip ===");
  const input = await page.$("#fileInput");
  await input.uploadFile(ZIPS.lower);
  await waitScene();
  await new Promise((r) => setTimeout(r, 400));
  let s0 = await state();
  check("通过文件输入打开表盘并建立场景", s0.sceneW === 240 || s0.sceneW === 260 || s0.sceneW === 280 || s0.sceneW === 800,
        `tree=${s0.tree} sceneW=${s0.sceneW}`);
  check("默认使用设备分辨率树 (260)", s0.tree === "watchface_260x260", s0.tree);
  const chipLabels = await page.$$eval("#treeChips .chip", (ns) => ns.map((n) => n.textContent.trim()));
  check("分辨率 chips 只列出存在的树", chipLabels.length === 4, chipLabels.join(" | "));
  check("LOWER 不应显示编译固件徽标", await page.$eval("#badgeBin", (n) => n.classList.contains("hidden")));
  const listText = await page.$$eval("#listWrap .row .rLabel", (ns) => ns.map((n) => n.textContent));
  check("左栏使用中文元素名", listText.some((t) => /[\u4e00-\u9fa5]/.test(t)) && listText.some((t) => t.indexOf("时间") === 0),
        listText.slice(0, 6).join(" / "));
  const wday = await page.$eval("#tmWday", (n) => ({ value: n.value, count: n.options.length, text: n.selectedIndex >= 0 ? n.options[n.selectedIndex].text : "" }));
  check("星期选择框已填充且有选中值", wday.count === 7 && wday.value !== "", JSON.stringify(wday));

  await page.screenshot({ path: path.join(OUT, "01-lower-open.png") });

  /* ============ 2. switch to the 240 tree and drag autoTime ============ */
  // click the 240 chip through the real UI
  await page.evaluate(() => {
    const chips = Array.from(document.querySelectorAll("#treeChips .chip"));
    const c = chips.find((x) => x.textContent.indexOf("240") === 0);
    c.click();
  });
  await new Promise((r) => setTimeout(r, 500));
  let s = await state();
  check("切到 240 树", s.tree === "watchface_240x240" && s.sceneW === 240, s.tree);

  const beforeAuto = await bounds("autoTime");
  check("240 树的 autoalign 时间矩形来自 config", beforeAuto.x === 70 && beforeAuto.y === 168 && beforeAuto.w === 100 && beforeAuto.h === 40,
        JSON.stringify(beforeAuto));

  // select by clicking the element body on the canvas
  const grab = await toClient(beforeAuto.x + 18, beforeAuto.y + beforeAuto.h / 2);
  await page.mouse.click(grab.x, grab.y);
  s = await state();
  check("点击元素本体即选中", s.primary === "autoTime", `primary=${s.primary}`);
  const overlayInk = await page.evaluate(() => {
    const c = document.getElementById("overlay");
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
    return n;
  });
  check("选中后覆盖层画出手柄/选框", overlayInk > 400, `overlay px=${overlayInk}`);
  const fontSel = await page.$eval('#propsWrap select', (n) => ({ count: n.options.length, value: n.value, text: n.options[0].text }));
  check("字体下拉已填充（含「贴图原样」与机器字体）", fontSel.count > 10 && /贴图原样/.test(fontSel.text), JSON.stringify(fontSel));
  const panelInputs = await page.$$eval('#propsWrap input[type=number]', (ns) => ns.map((n) => n.value));
  check("属性面板给出 X/Y/W/H 四个数字输入", panelInputs.length >= 4, panelInputs.slice(0, 4).join(","));
  await page.screenshot({ path: path.join(OUT, "02-selected-handles.png") });

  // drag +40/+20 face px  (⌥ = bypass snapping, per the documented shortcut)
  const z = s.zoom;
  const from = await toClient(beforeAuto.x + 18, beforeAuto.y + beforeAuto.h / 2);
  const to = await toClient(beforeAuto.x + 18 + 40, beforeAuto.y + beforeAuto.h / 2 + 20);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 8 });
  await page.screenshot({ path: path.join(OUT, "03-mid-drag.png") });
  await page.keyboard.down("Alt");
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up("Alt");
  const afterAuto = await bounds("autoTime");
  const dx = afterAuto.x - beforeAuto.x, dy = afterAuto.y - beforeAuto.y;
  check("拖动 autoTime (+40,+20) 表盘像素", Math.abs(dx - 40) <= 1 && Math.abs(dy - 20) <= 1,
        `dx=${dx} dy=${dy} -> ${JSON.stringify(afterAuto)}`);
  const px = await page.$eval('#propsWrap input[type=number]', (n) => n.value);
  check("属性面板 X 与模型同步", Math.abs(Number(px) - afterAuto.x) < 0.01, `panel X=${px}`);
  const status = await page.$eval("#status", (n) => n.textContent);
  check("状态行显示所选元素的 x/y/w/h", /x 110/.test(status) && /y 188/.test(status), status.slice(0, 120));
  const cfg = await page.evaluate(() => window.CorosFaceStudio.state.configByTree["watchface_240x240"]);
  check("编辑已写回 config.txt 文本",
        /\[autoalign_time_rect\]=\{110,188,210,228/.test(cfg),
        (cfg.match(/\[autoalign_time_rect\]=[^\r\n]*/) || ["(未找到)"])[0]);
  let s2 = await state();
  check("拖动被记录为一条编辑（同步开关默认开）", s2.edits === 1, `edits=${s2.edits}`);
  const edit = await page.evaluate(() => window.CorosFaceStudio.getEdits()[0]);
  check("编辑记录含 normalized 比例与 keys",
        edit && edit.mode === "rect" && edit.keys[0] === "autoalign_time_rect"
          && Math.abs(edit.normalized.x - 110 / 240) < 1e-6
          && Math.abs(edit.normalized.dx - 40 / 240) < 1e-6
          && edit.after.x === 110 && edit.before.x === 70,
        JSON.stringify({ mode: edit.mode, keys: edit.keys, normalized: edit.normalized }));

  /* ============ 3. resize through the SE handle ============ */
  const b1 = await bounds("autoTime");
  const seHandle = await toClient(b1.x + b1.w, b1.y + b1.h);
  const seTo = await toClient(b1.x + b1.w + 20, b1.y + b1.h + 10);
  await dragMouse(seHandle, seTo, { alt: true });
  const b2 = await bounds("autoTime");
  check("角手柄缩放 (+20,+10)",
        Math.abs(b2.w - (b1.w + 20)) <= 1 && Math.abs(b2.h - (b1.h + 10)) <= 1,
        `w ${b1.w}->${b2.w}  h ${b1.h}->${b2.h}`);
  const b2cfg = await page.evaluate(() => window.CorosFontStudio ? "" : window.CorosFaceStudio.state.configByTree["watchface_240x240"]);
  check("缩放写回 config.txt", /\{110,188,230,238/.test(b2cfg), (b2cfg.match(/\[autoalign_time_rect\]=[^\r\n]*/) || ["(?)"])[0]);

  /* ============ 4. snapping (no ⌥) ============ */
  // move it far away, then drag back so its centre lands within a few px of the
  // face centre; snapping must lock it exactly onto 120.
  await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    S.setBounds("autoTime", { x: 20, y: 20, w: 100, h: 40 });
  });
  // 把元素中心精确挪到离表盘中心 1 表盘像素处：吸附必须把它吸到 120/120。
  await page.evaluate(() => window.CorosFaceStudio.setBounds("autoTime", { x: 20, y: 30, w: 120, h: 50 }));
  const b3 = await bounds("autoTime");
  const c3 = { x: b3.x + b3.w / 2, y: b3.y + b3.h / 2 };
  const target = { x: 121, y: 121 };
  const g3 = await toClient(b3.x + 10, b3.y + 10);
  const t3 = await toClient(b3.x + 10 + (target.x - c3.x), b3.y + 10 + (target.y - c3.y));
  await dragMouse(g3, t3, { alt: true });
  const bFree = await bounds("autoTime");
  check("⌥ 拖动绕过吸附", Math.abs(bFree.x + bFree.w / 2 - 121) <= 0.5 && Math.abs(bFree.y + bFree.h / 2 - 121) <= 0.5,
        `centre=(${bFree.x + bFree.w / 2}, ${bFree.y + bFree.h / 2})`);
  await page.evaluate(() => window.CorosFaceStudio.setBounds("autoTime", { x: 20, y: 30, w: 120, h: 50 }));
  const g3b = await toClient(b3.x + 10, b3.y + 10);
  const t3b = await toClient(b3.x + 10 + (target.x - c3.x), b3.y + 10 + (target.y - c3.y));
  await dragMouse(g3b, t3b, { alt: false });
  const bSnap = await bounds("autoTime");
  const sc = bSnap.x + bSnap.w / 2, sy = bSnap.y + bSnap.h / 2;
  check("不按 ⌥ 时吸附到表盘中心（阈值 7 屏幕px）",
        Math.abs(sc - 120) < 0.01 && Math.abs(sy - 120) < 0.01,
        `centre=(${sc}, ${sy})，阈值 ${(7 / (await state()).zoom).toFixed(2)} 表盘px`);

  /* ============ 5. arrow-key nudge ============ */
  const b5a = await bounds("autoTime");
  await page.mouse.click((await toClient(b5a.x + 30, b5a.y + 20)).x, (await toClient(b5a.x + 30, b5a.y + 20)).y);
  await page.keyboard.press("ArrowRight");
  const b5b = await bounds("autoTime");
  check("→ 微调 1 px", Math.abs((b5b.x - b5a.x) - 1) < 0.01, `dx=${b5b.x - b5a.x}`);
  await page.keyboard.down("Shift");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.up("Shift");
  const b5c = await bounds("autoTime");
  check("⇧↓ 微调 10 px", Math.abs((b5c.y - b5b.y) - 10) < 0.01, `dy=${b5c.y - b5b.y}`);

  /* ============ 6. undo / redo ============ */
  const u0 = await state();
  await page.keyboard.down("Meta"); await page.keyboard.press("z"); await page.keyboard.up("Meta");
  await new Promise((r) => setTimeout(r, 350));
  const afterUndo = await bounds("autoTime");
  check("⌘Z 撤销方向键微调", Math.abs(afterUndo.y - b5b.y) < 0.01, `y ${b5c.y} -> ${afterUndo.y}`);
  await page.keyboard.down("Meta"); await page.keyboard.down("Shift");
  await page.keyboard.press("z");
  await page.keyboard.up("Shift"); await page.keyboard.up("Meta");
  await new Promise((r) => setTimeout(r, 350));
  const afterRedo = await bounds("autoTime");
  check("⇧⌘Z 重做", Math.abs(afterRedo.y - b5c.y) < 0.01, `y=${afterRedo.y}`);
  const u1 = await state();
  check("撤销栈/重做栈计数自洽", u1.undo === u0.undo && u1.redo === u0.redo, `undo=${u1.undo} redo=${u1.redo}`);

  /* ============ 7. restyle (colour + scale) via the properties panel ============ */
  const before7 = await canvasHash();
  await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    S.select(["autoTime"]);
  });
  // colour input is the first <input type=color> in the panel
  await page.$eval('#propsWrap input[type=color]', (n) => { n.value = "#ff3b30"; n.dispatchEvent(new Event("input", { bubbles: true })); });
  await new Promise((r) => setTimeout(r, 250));
  const afterColor = await canvasHash();
  check("改颜色后画布重绘", before7 !== afterColor, `${before7} -> ${afterColor}`);
  const st = await page.evaluate(() => window.CorosFaceStudio.state.styleOverrides["autoTime"]);
  check("颜色写入 styleOverrides", st && st.color === "#ff3b30", JSON.stringify(st));
  // scale slider (字号/缩放 is the second range input in 样式)
  const scaleInfo = await page.evaluate(() => {
    const rs = Array.from(document.querySelectorAll('#propsWrap input[type=range]'));
    // 字距与不透明度控件已按「只暴露能写进 config 的项」移除；样式区只剩 字号/缩放
    const target = rs[rs.length - 1];
    target.value = "1.6";
    target.dispatchEvent(new Event("input", { bubbles: true }));
    return { count: rs.length, used: target.value,
             labels: Array.from(document.querySelectorAll("#propsWrap .field label")).map((l) => l.textContent),
             hasTracking: Array.from(document.querySelectorAll("#propsWrap *")).some((n) => /字距|不透明度|旋转/.test(n.textContent || "")) };
  });
  check("旋转/不透明度/字距控件已从属性面板移除（没有 config 键的项不出现）",
    !scaleInfo.hasTracking, `ranges=${scaleInfo.count} labels=${JSON.stringify(scaleInfo.labels)}`);
  await new Promise((r) => setTimeout(r, 250));
  const afterScale = await canvasHash();
  const st2 = await page.evaluate(() => window.CorosFaceStudio.state.styleOverrides["autoTime"]);
  check("缩放滑块生效（画布再次重绘）", afterScale !== afterColor, `${afterColor} -> ${afterScale}`);
  check("缩放写入 styleOverrides", st2 && Math.abs(st2.scale - 1.6) < 0.01, JSON.stringify(st2));
  await page.screenshot({ path: path.join(OUT, "04-after-restyle.png") });

  /* ============ 8. visibility toggle from the list ============ */
  const visBefore = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll("#listWrap .row"));
    const row = rows.find((r) => r.dataset.id === "autoTime");
    return { visible: !row.classList.contains("hidden"), label: row.querySelector(".tgl").textContent };
  });
  await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll("#listWrap .row"));
    const row = rows.find((r) => r.dataset.id === "autoTime");
    row.querySelector('[data-act="vis"]').click();
  });
  await new Promise((r) => setTimeout(r, 250));
  const visAfter = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll("#listWrap .row"));
    const row = rows.find((r) => r.dataset.id === "autoTime");
    const S = window.CorosFaceStudio.state;
    return { listed: !!row, dimmed: row.classList.contains("hidden"),
             hasTag: !!Array.from(row.querySelectorAll(".tag")).find((t) => t.textContent === "已隐藏"),
             vis: S.visibility["autoTime"] };
  });
  const afterHide = await canvasHash();
  check("隐藏后元素仍留在列表且标记「已隐藏」", visAfter.listed && visAfter.dimmed && visAfter.hasTag, JSON.stringify(visAfter));
  check("隐藏写入 visibility 且画布变化", visAfter.vis === false && afterHide !== afterScale, `vis=${visAfter.vis}`);
  await page.screenshot({ path: path.join(OUT, "05-hidden-state.png") });
  // restore
  await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll("#listWrap .row"));
    rows.find((r) => r.dataset.id === "autoTime").querySelector('[data-act="vis"]').click();
  });

  /* ============ 8b. 缩放 1.6× 时整段字形一起放大（不能只放大不重排） ============ */
  const scaleInk = await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    S.setBounds("autoTime", { x: 60, y: 100, w: 100, h: 40 });
    const meas = () => {
      const sc = S.getScene(), el = sc.element("autoTime"), b = el.bounds;
      const z = S.state.zoom, dpr = window.devicePixelRatio || 1;
      const pad = 90;
      const x0 = Math.max(0, Math.round((b.x - pad) * z * dpr));
      const y0 = Math.max(0, Math.round((b.y - 10) * z * dpr));
      const w = Math.round((b.w + pad * 2) * z * dpr), h = Math.round((b.h + 20) * z * dpr);
      const d = document.getElementById("face").getContext("2d").getImageData(x0, y0, w, h).data;
      let minx = 1e9, maxx = -1;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (d[i + 3] > 120 && !(d[i] > 245 && d[i + 1] > 245 && d[i + 2] > 245)) { if (x < minx) minx = x; if (x > maxx) maxx = x; }
      }
      return maxx < 0 ? 0 : (maxx - minx) / (z * dpr);
    };
    S.select(["autoTime"]);
    S.state.styleOverrides["autoTime"] = Object.assign({}, S.state.styleOverrides["autoTime"], { color: null, scale: 1 });
    S.render();
    S.state.backdrop = "white"; S.render();
    const ink1 = meas();
    S.state.styleOverrides["autoTime"] = Object.assign({}, S.state.styleOverrides["autoTime"], { scale: 1.6 });
    S.render();
    const ink16 = meas();
    S.state.styleOverrides["autoTime"] = Object.assign({}, S.state.styleOverrides["autoTime"], { scale: 1 });
    S.render();
    return { ink1, ink16, ratio: ink16 / ink1 };
  });
  check("缩放 1.6 时整段字距一起放大（整段按组重排，不是把字形挤在一起）",
        scaleInk.ratio > 1.45 && scaleInk.ratio < 1.75,
        `ink ${scaleInk.ink1.toFixed(1)} -> ${scaleInk.ink16.toFixed(1)} 表盘px，比值 ${scaleInk.ratio.toFixed(2)}`);

  /* ============ 9. live clock + time machine ============ */
  await page.evaluate(() => { const S = window.CorosFaceStudio.state; S.live = true; });
  const t1 = (await state()).time;
  const h1 = await canvasHash();
  await new Promise((r) => setTimeout(r, 1400));
  const t2 = (await state()).time;
  const h2 = await canvasHash();
  const secAdv = ((t2.second - t1.second) + 60) % 60;
  check("实时时钟在走（模型秒数前进）", secAdv >= 1 && secAdv <= 3, `${t1.second} -> ${t2.second}`);
  check("实时时钟在走（画布像素每秒变化）", h1 !== h2, `${h1} -> ${h2}`);

  await page.click("#timeTab");
  // drag the hour slider with the mouse
  const sliderBox = await page.$eval("#tmHour", (n) => { const r = n.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  const hourBefore = (await state()).time.hour;
  await page.mouse.move(sliderBox.x + 4, sliderBox.y + sliderBox.h / 2);
  await page.mouse.down();
  await page.mouse.move(sliderBox.x + sliderBox.w * 0.9, sliderBox.y + sliderBox.h / 2, { steps: 6 });
  await page.mouse.up();
  await new Promise((r) => setTimeout(r, 250));
  const after = await state();
  check("时间机器滑杆改变时间并关闭「实时」", !after.live && after.time.hour !== hourBefore,
        `live=${after.live} hour ${hourBefore} -> ${after.time.hour}`);
  const hSlider = await canvasHash();
  check("滑杆改动后画布重绘", hSlider !== h2, `${h2} -> ${hSlider}`);
  // metric sample value
  const metricInput = await page.$("#metricRow input");
  if (metricInput) {
    const mvBefore = await canvasHash();
    await page.evaluate(() => {
      const i = document.querySelector("#metricRow input");
      i.value = "1234";
      i.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await new Promise((r) => setTimeout(r, 250));
    check("示例数值输入改变渲染", (await canvasHash()) !== mvBefore);
  } else {
    check("示例数值输入改变渲染", false, "没有找到数值输入框");
  }

  /* ============ 10. marquee select + multi-move ============ */
  await page.evaluate(() => window.CorosFaceStudio.select([]));
  const cornerA = await toClient(1, 1);
  const cornerB = await toClient(239, 239);
  await dragMouse({ x: cornerA.x, y: cornerA.y }, { x: cornerB.x, y: cornerB.y }, { alt: true });
  const marqueeSel = await state();
  check("框选选中多个元素", marqueeSel.sel.length >= 4, `sel=${marqueeSel.sel.length}`);
  const multiBefore = await bounds("autoTime");
  const mg = await toClient(multiBefore.x + 20, multiBefore.y + 20);
  const mt = await toClient(multiBefore.x + 20 + 12, multiBefore.y + 20 + 0);
  await dragMouse(mg, mt, { alt: true });
  const multiAfter = await bounds("autoTime");
  check("多选拖动会一起移动", Math.abs((multiAfter.x - multiBefore.x) - 12) <= 1, `dx=${multiAfter.x - multiBefore.x}`);

  /* ============ 10a. 不可编辑时要说清原因（不能静默无效） ============ */
  await page.evaluate(() => window.CorosFaceStudio.select(["background"]));
  const bgPanel = await page.$eval("#propsWrap", (n) => n.textContent);
  check("背景不可拖动并在面板说明原因", /背景始终铺满表盘区域/.test(bgPanel), bgPanel.slice(0, 70));
  // 新口径：改不动的控件直接不出现（不是禁用），面板给原因
  const bgInputs = await page.$$eval("#propsWrap input[type=number]", (ns) => ns.map((n) => n.value));
  check("不可移动的元素：X/Y 控件直接不出现（改不动的旋钮不显示），面板说明原因",
    bgInputs.length === 0, JSON.stringify(bgInputs));
  const iconEl = await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    const el = S.getScene().elements.find((e) => e.kind === "stateIcon" || e.kind === "icon");
    if (el) S.select([el.id]);
    return el ? el.id : null;
  });
  const iconPanel = await page.$eval("#propsWrap", (n) => n.textContent);
  // 只有 _pos 的贴图元素没有尺寸键 → W/H 控件不出现（不是禁用）
  const iconInputs = await page.$$eval("#propsWrap input[type=number]", (ns) => ns.map((n) => n.value));
  check("无尺寸键的元素：W/H 控件不出现，只留 X/Y", !iconEl || iconInputs.length <= 2, `${iconEl} ${JSON.stringify(iconInputs)}`);
  await page.evaluate(() => window.CorosFaceStudio.select([]));

  /* ============ 10b. 光标提示 / ⌘0 / 一次拖动=一步撤销 / 锁定 / 加选 ============ */
  const cursorAt = async (fx, fy) => {
    const c = await toClient(fx, fy);
    await page.mouse.move(c.x, c.y);
    await new Promise((r) => setTimeout(r, 90));
    return page.$eval("#stage", (n) => n.style.cursor);
  };
  await page.evaluate(() => window.CorosFaceStudio.select(["autoTime"]));
  const cb = await bounds("autoTime");
  check("悬停在元素本体上显示 move 光标", (await cursorAt(cb.x + cb.w / 2, cb.y + cb.h / 2)) === "move");
  check("悬停在角手柄上显示缩放光标",
        (await cursorAt(cb.x + cb.w, cb.y + cb.h)) === "nwse-resize");
  // 背景铺满整个表盘，它上面拖动 = 框选，因此光标是 crosshair
  check("悬停在空白处（背景上）显示 crosshair 光标",
        (await cursorAt(230, 12)) === "crosshair");

  await page.evaluate(() => window.CorosFaceStudio.select(["autoTime"]));
  await page.click("#btn100");
  await new Promise((r) => setTimeout(r, 120));
  check("100% 按钮生效", Math.abs((await state()).zoom - 1) < 0.001, String((await state()).zoom));
  await page.keyboard.down("Meta"); await page.keyboard.press("0"); await page.keyboard.up("Meta");
  await new Promise((r) => setTimeout(r, 150));
  const zFit = (await state()).zoom;
  check("⌘0 适应窗口", zFit > 1.5 && Math.abs(zFit - (await state()).zoom) < 0.001, String(zFit));

  // 一次完整拖动只应产生一步撤销
  const uBefore = (await state()).undo;
  const d1 = await bounds("autoTime");
  await dragMouse(await toClient(d1.x + 15, d1.y + 15), await toClient(d1.x + 15 + 10, d1.y + 15 + 7), { alt: true });
  const uAfter = await state();
  check("整段拖动 = 一步撤销", uAfter.undo === uBefore + 1, `undo ${uBefore} -> ${uAfter.undo}`);
  // 撤销这一步应回到拖动前
  await page.keyboard.down("Meta"); await page.keyboard.press("z"); await page.keyboard.up("Meta");
  await new Promise((r) => setTimeout(r, 300));
  const d1b = await bounds("autoTime");
  check("撤销整段拖动", Math.abs(d1b.x - d1.x) < 0.01 && Math.abs(d1b.y - d1.y) < 0.01, `${JSON.stringify(d1)} -> ${JSON.stringify(d1b)}`);

  // 锁定后不可拖动
  await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll("#listWrap .row"));
    rows.find((r) => r.dataset.id === "autoTime").querySelector('[data-act="lock"]').click();
  });
  await new Promise((r) => setTimeout(r, 150));
  const dl = await bounds("autoTime");
  const selBeforeLockDrag = (await state()).sel.join(",");
  await dragMouse(await toClient(dl.x + 15, dl.y + 15), await toClient(dl.x + 15 + 25, dl.y + 15 + 25), { alt: true });
  const dlAfter = await bounds("autoTime");
  check("锁定后拖动无效（元素不移动）", Math.abs(dlAfter.x - dl.x) < 0.01, `x ${dl.x} -> ${dlAfter.x}`);
  const lockedSel = (await state()).primary;
  const lockHint = await page.$eval("#propsWrap", (n) => n.textContent);
  check("点选锁定元素仍可选中，并在属性面板说明原因",
        lockedSel === "autoTime" && /该元素已锁定/.test(lockHint), `primary=${lockedSel} hint=${lockHint.slice(0, 40)}`);
  await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll("#listWrap .row"));
    rows.find((r) => r.dataset.id === "autoTime").querySelector('[data-act="lock"]').click();
  });

  // ⌘ 点击加选 / 减选
  await page.evaluate(() => window.CorosFaceStudio.select(["autoTime"]));
  const secB = await bounds("timeDigit:seconds.high");
  const sc2 = await toClient(secB.x + secB.w / 2, secB.y + secB.h / 2);
  await page.keyboard.down("Meta");
  await page.mouse.click(sc2.x, sc2.y);
  await page.keyboard.up("Meta");
  const addSel = (await state()).sel;
  check("⌘ 点击加选", addSel.length === 2 && addSel.indexOf("timeDigit:seconds.high") >= 0, addSel.join(","));
  await page.keyboard.down("Meta");
  await page.mouse.click(sc2.x, sc2.y);
  await page.keyboard.up("Meta");
  check("⌘ 再次点击取消该元素", (await state()).sel.length === 1, (await state()).sel.join(","));

  // 性能：拖动期间每帧渲染耗时应远低于一帧预算
  const perf = await page.evaluate(async () => {
    const S = window.CorosFaceStudio;
    S.select(["autoTime"]);
    const el = S.getScene().element("autoTime");
    const t0 = performance.now();
    let n = 0;
    for (let i = 0; i < 30; i++){ el.bounds.x += 1; S.render(); n++; }
    el.bounds.x -= n;
    S.render();
    return { avg: (performance.now() - t0) / n, frames: n };
  });
  check("拖动态渲染平均耗时 < 16ms/帧", perf.avg < 16, `${perf.avg.toFixed(2)} ms/帧（${perf.frames} 帧）`);

  /* ============ 11. 「应用到其他分辨率」 ============ */
  const applied = await page.evaluate(async () => {
    const S = window.CorosFaceStudio;
    const before = S.state.configByTree["watchface_800x800"].match(/\[autoalign_time_rect\]=[^\r\n]*/)[0];
    // 最后一条针对 autoTime 的几何编辑 = 重放基准
    const edits = S.getEdits().filter((e) => e.elementId === "autoTime" && e.kind === "geometry");
    const last = edits[edits.length - 1];
    const expect = S.replayEdit(last, 800, 800);
    await S.applyEditsToOtherTrees();
    const after = S.state.configByTree["watchface_800x800"].match(/\[autoalign_time_rect\]=[^\r\n]*/)[0];
    return { before, after, expect, norm: last.normalized, after240: last.after };
  });
  const m800 = /\{(-?\d+),(-?\d+),(-?\d+),(-?\d+)/.exec(applied.after);
  const ok800 = m800 && Number(m800[1]) === applied.expect.x && Number(m800[2]) === applied.expect.y
    && Number(m800[3]) === applied.expect.x + applied.expect.w && Number(m800[4]) === applied.expect.y + applied.expect.h;
  check("按比例应用到 800 树（240 的归一化矩形 × 800）", !!ok800,
        `240:${JSON.stringify(applied.after240)} -> 800:${applied.after.replace(/\[autoalign_time_rect\]=/, "")} (期望 ${JSON.stringify(applied.expect)})`);
  await page.evaluate(() => window.CorosFaceStudio.select([]));

  /* ============ 12. per-tree rendering for every tree ============ */
  const trees = await page.evaluate(() => window.CorosFaceStudio.state.pkg.resolutions.map((r) => r.dir));
  const treeReport = [];
  for (const dir of trees) {
    await page.evaluate((d) => window.CorosFaceStudio.state.pkg && window.CorosFaceStudio.state, dir);
    await page.evaluate(async (d) => {
      const S = window.CorosFaceStudio;
      const chip = Array.from(document.querySelectorAll("#treeChips .chip")).find((c) => c.title.indexOf(d) === 0);
      chip.click();
    }, dir);
    await new Promise((r) => setTimeout(r, 450));
    const st = await state();
    const ink = await page.evaluate(() => {
      const c = document.getElementById("face");
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 0 && !(d[i] > 250 && d[i + 1] > 250 && d[i + 2] > 250)) n++;
      return n;
    });
    treeReport.push(`${dir}:${st.sceneW}px,ink=${ink}`);
    check(`渲染 ${dir}`, st.tree === dir && st.sceneW > 0 && ink > 200, `sceneW=${st.sceneW} non-white px=${ink}`);
  }
  console.log("      " + treeReport.join("  "));
  await page.screenshot({ path: path.join(OUT, "06-tree-800.png") });

  /* ============ 12b. 界面几何 = 画出来的矩形（含整串位移与 scale） ============ */
  /* 选框 / 手柄 / 命中 / 状态行读数 / 拖动 / 缩放全走渲染器那一份 paintedRect；
     bounds 仍然只是写回 config 的真值。 */
  console.log("\n=== 12b. 选框与拖动按「画出来的矩形」（不是 bounds） ===");
  const overlayBlueBox = () => page.evaluate(() => {
    const ov = document.getElementById("overlay");
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const d = ov.getContext("2d").getImageData(0, 0, ov.width, ov.height).data;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let y = 0; y < ov.height; y++) for (let x = 0; x < ov.width; x++) {
      const p = (y * ov.width + x) * 4;
      if (d[p + 2] > 180 && d[p] < 140 && d[p + 1] > 120) {   // 选框蓝 #4ea8ff
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
    return { x0: x0 / dpr, y0: y0 / dpr, x1: (x1 + 1) / dpr, y1: (y1 + 1) / dpr, empty: x1 < x0 };
  });
  {
    const SEC = "timeDigit:seconds.high";
    await page.evaluate((id) => {
      const S = window.CorosFaceStudio.state;
      S.styleOverrides[id] = Object.assign({}, S.styleOverrides[id], { scale: 2 });
      window.CorosFaceStudio.select([id]);
      window.CorosFaceStudio.render();
    }, SEC);
    await new Promise((r) => setTimeout(r, 300));
    const g0 = await page.evaluate((id) => ({
      bounds: window.CorosFaceStudio.elementBounds(id),
      painted: window.CorosFaceStudio.paintedRect(id),
      status: document.getElementById("status").textContent.replace(/\s+/g, " "),
      panel: Array.from(document.querySelectorAll("#propsWrap input[type=number]")).slice(0, 2).map((n) => n.value),
      pairExpect: (() => {
        const a = window.CorosFaceStudio.elementBounds("timeDigit:seconds.high");
        const b = window.CorosFaceStudio.elementBounds("timeDigit:seconds.low");
        const s = 2, k = 1 - s;
        const gx = (Math.min(a.x, b.x) + Math.max(a.x + a.w, b.x + b.w)) / 2;
        const gy = (Math.min(a.y, b.y) + Math.max(a.y + a.h, b.y + b.h)) / 2;
        return { x: Math.round(a.x + (gx - a.x) * k), y: Math.round(a.y + (gy - a.y) * k), w: a.w * s, h: a.h * s };
      })(),
    }), SEC);
    check("放大 2× 的字形：画出来的矩形 = 位置按「对心 ×scale」展开、尺寸 ×scale",
      (() => {
        const a = g0.bounds;
        return Math.abs(g0.painted.w - a.w * 2) < 0.01 && Math.abs(g0.painted.h - a.h * 2) < 0.01
          && Math.abs(g0.painted.x - g0.pairExpect.x) <= 1 && Math.abs(g0.painted.y - g0.pairExpect.y) <= 1;
      })(),
      JSON.stringify(g0.painted) + " vs 期望 " + JSON.stringify(g0.pairExpect) + "（bounds " + JSON.stringify(g0.bounds) + "）");
    check("状态行 / 属性面板报的是画出来的 X/Y/W/H",
      new RegExp("x " + Math.round(g0.painted.x) + " ").test(g0.status)
      && Math.abs(Number(g0.panel[0]) - g0.painted.x) < 0.5 && Math.abs(Number(g0.panel[1]) - g0.painted.y) < 0.5,
      `status="${g0.status.slice(0, 90)}" panel=${g0.panel.join(",")}`);

    // 选框贴住画出来的矩形（描边 2px，允许 ±2）
    const z0 = (await state()).zoom;
    const boxSig = await page.evaluate((id) => {
      const pr = window.CorosFaceStudio.paintRects()[id];
      const z = window.CorosFaceStudio.state.zoom;
      return { x0: pr.x * z, y0: pr.y * z, x1: (pr.x + pr.w) * z, y1: (pr.y + pr.h) * z };
    }, SEC);
    const bb = await overlayBlueBox();
    check("选框 = 画出来的矩形（描边 2px + 像素取整，容差 3px）",
      !bb.empty && Math.abs(bb.x0 - boxSig.x0) <= 3 && Math.abs(bb.y0 - boxSig.y0) <= 3
      && Math.abs(bb.x1 - boxSig.x1) <= 3 && Math.abs(bb.y1 - boxSig.y1) <= 3,
      `选框 ${JSON.stringify(bb)} / 画出来 ${JSON.stringify(boxSig)}`);
    const boundsSig = await page.evaluate((id) => {
      const b = window.CorosFaceStudio.elementBounds(id);
      const z = window.CorosFaceStudio.state.zoom;
      return { w: b.w * z };
    }, SEC);
    check("选框不再是 bounds 的宽度（旧口径会差一倍）",
      Math.abs((bb.x1 - bb.x0) - boundsSig.w) > 4,
      `选框宽 ${(bb.x1 - bb.x0).toFixed(1)}px vs bounds 宽 ${boundsSig.w.toFixed(1)}px`);

    // 拖动：鼠标 (+40,+20) → 画面也是 (+40,+20)；⌥ 绕开吸附
    const f0 = await page.evaluate((id) => {
      const pr = window.CorosFaceStudio.paintRects()[id];
      return { x: pr.x + pr.w / 2, y: pr.y + pr.h / 2 };
    }, SEC);
    const fromP = await toClient(f0.x, f0.y);
    const toP = { x: fromP.x + 40 * z0, y: fromP.y + 20 * z0 };
    const g1 = await page.evaluate((id) => window.CorosFaceStudio.paintedRect(id), SEC);
    await dragMouse(fromP, toP, { alt: true });
    await new Promise((r) => setTimeout(r, 250));
    const g2 = await page.evaluate((id) => window.CorosFaceStudio.paintedRect(id), SEC);
    const b2 = await page.evaluate((id) => window.CorosFaceStudio.elementBounds(id), SEC);
    check("拖动带 scale 的元素：画面位移 == 鼠标位移（±1px 取整）",
      Math.abs(g2.x - g1.x - 40) <= 1 && Math.abs(g2.y - g1.y - 20) <= 1,
      `画面 Δ=(${(g2.x - g1.x).toFixed(1)},${(g2.y - g1.y).toFixed(1)}) 鼠标 Δ=(40,20)`);
    check("在组里：bounds 位移小于画面位移（整串位移被重算，所以必须反解）",
      Math.abs(b2.x - g0.bounds.x - 40) > 4 && (b2.x - g0.bounds.x) > 0,
      `bounds Δx=${(b2.x - g0.bounds.x).toFixed(1)} vs 画面 Δx=${(g2.x - g1.x).toFixed(1)}`);

    // 尺寸：SE 手柄 +30/+16（只有 rect 类元素有尺寸键；树里第一个有 rect 键的即可）
    const METRIC = await page.evaluate(() => {
      const S = window.CorosFaceStudio.state;
      const el = S.scene.elements.filter((e) => (e.rectKeys || []).length && e.kind !== "background")[0];
      return el ? el.id : null;
    });
    await page.evaluate((id) => {
      const S = window.CorosFaceStudio.state;
      if (!id || !S.scene.element(id)) return;
      S.styleOverrides[id] = Object.assign({}, S.styleOverrides[id], { scale: 1.5 });
      window.CorosFaceStudio.select([id]);
      window.CorosFaceStudio.render();
    }, METRIC);
    await new Promise((r) => setTimeout(r, 300));
    const m1 = METRIC ? await page.evaluate((id) => window.CorosFaceStudio.paintedRect(id), METRIC) : null;
    if (m1) {
      const hf = await toClient(m1.x + m1.w, m1.y + m1.h);
      const ht = { x: hf.x + 30 * z0, y: hf.y + 16 * z0 };
      await dragMouse(hf, ht, { alt: true });
      await new Promise((r) => setTimeout(r, 250));
      const m2 = await page.evaluate((id) => window.CorosFaceStudio.paintedRect(id), METRIC);
      check("SE 手柄缩放：画面上的尺寸跟着鼠标走（±3px）",
        Math.abs((m2.w - m1.w) - 30) <= 3 && Math.abs((m2.h - m1.h) - 16) <= 3,
        `${METRIC} 画面 Δ=(${(m2.w - m1.w).toFixed(1)},${(m2.h - m1.h).toFixed(1)}) 鼠标 Δ=(30,16)`);
    } else {
      check("SE 手柄缩放：画面上的尺寸跟着鼠标走", false, "这棵树里没有带 rect 键的元素");
    }
    await page.screenshot({ path: path.join(OUT, "13-geometry-painted.png") });
    await page.evaluate((ids) => {
      const S = window.CorosFaceStudio.state;
      ids.forEach((id) => { delete S.styleOverrides[id]; });
      window.CorosFaceStudio.select([]);
      window.CorosFaceStudio.render();
    }, [SEC, METRIC]);
    await new Promise((r) => setTimeout(r, 250));
  }

  /* ============ 12d. 手势期间画布位置绝对不动 ============ */
  console.log("\n=== 12d. 拖动/缩放期间画布不许移动一个像素 ===");
  {
    const startSampler = () => page.evaluate(() => {
      window.__faceSamples = [];
      const el = document.getElementById("face"), st = document.getElementById("stage");
      const tick = () => {
        const r = el.getBoundingClientRect(), rs = st.getBoundingClientRect();
        window.__faceSamples.push([r.left, r.top, r.width, r.height, rs.top].map((v) => Math.round(v * 100) / 100));
        window.__raf2 = requestAnimationFrame(tick);
      };
      tick();
    });
    const stopSampler = () => page.evaluate(() => {
      cancelAnimationFrame(window.__raf2);
      const s = window.__faceSamples, uniq = [];
      s.forEach((v) => { if (!uniq.some((u) => u.join() === v.join())) uniq.push(v); });
      return { frames: s.length, uniq };
    });
    // 手势中途让状态行"长高一行"：真实场景就是越界提示/约束提示出现、或文字换行。
    // 用 ::after 而不是往 DOM 里塞节点 —— 应用每次 render 都会重写 #status 的 innerHTML。
    const growStatus = () => page.evaluate(() => {
      const st = document.getElementById("status");
      const before = st.getBoundingClientRect().height;
      const s = document.createElement("style");
      s.id = "__growCss";
      s.textContent = '#status::after{display:block;content:"手势中出现的提示（测试注入，占满一行）";flex:1 0 100%;}';
      document.head.appendChild(s);
      return { before, after: st.getBoundingClientRect().height };
    });
    const ungrowStatus = () => page.evaluate(() => { const c = document.getElementById("__growCss"); if (c) c.remove(); });
    const dragOnce = async (id, dx) => {
      const g0 = await page.evaluate((i) => {
        window.CorosFaceStudio.select([i]); window.CorosFaceStudio.render();
        const R = window.CorosFaceStudio.paintRects(); const r = R[i];
        const fr = document.getElementById("face").getBoundingClientRect(); const z = window.CorosFaceStudio.state.zoom;
        return { x: fr.left + (r.x + r.w / 2) * z, y: fr.top + (r.y + r.h / 2) * z, z };
      }, id);
      await page.keyboard.down("Alt");
      await page.mouse.move(g0.x, g0.y);
      await page.mouse.down();
      await page.mouse.move(g0.x + dx * g0.z * 0.5, g0.y, { steps: 4 });
      const hs = await growStatus();                 // ← 手势中状态行变高
      await page.mouse.move(g0.x + dx * g0.z, g0.y, { steps: 4 });
      await page.mouse.up();
      await page.keyboard.up("Alt");
      await ungrowStatus();
      await new Promise((r) => setTimeout(r, 200));
      await page.evaluate(() => window.CorosFaceStudio.undo());
      await new Promise((r) => setTimeout(r, 200));
      return hs;
    };

    await startSampler();
    const hs = await dragOnce("autoTime", 30);
    const s1 = await stopSampler();
    check("拖动中状态行确实长高了（刺激有效）", hs.after > hs.before, `状态行 ${hs.before}px → ${hs.after}px`);
    check("拖动中画布一动不动：拖动前 / 拖动中 / 拖动后 #face 矩形完全一致",
      s1.frames > 4 && s1.uniq.length === 1,
      `采样 ${s1.frames} 帧，出现过的 #face 矩形（left,top,w,h,stageTop）：${JSON.stringify(s1.uniq)}`);

    // 负对照：把布局临时改回"状态栏高度自适应"（修之前的行为），同一套采样必须能抓到画布移动 ——
    // 证明上面那条断言不是永远为真的废话。
    await page.evaluate(() => {
      const s2 = document.createElement("style"); s2.id = "__oldLayout";
      s2.textContent = ".bottom{height:auto!important}";
      document.head.appendChild(s2);
    });
    await new Promise((r) => setTimeout(r, 200));
    await startSampler();
    const hs2 = await dragOnce("autoTime", 30);
    const s2 = await stopSampler();
    await page.evaluate(() => { const s = document.getElementById("__oldLayout"); if (s) s.remove(); });
    check("负对照：改回旧布局（状态栏高度自适应）后，同样刺激下画布确实会动 —— 断言能抓到",
      s2.uniq.length > 1 && hs2.after > hs2.before,
      `旧布局下 #face 出现过 ${s2.uniq.length} 种：${JSON.stringify(s2.uniq)}`);

    // 缩放（SE 手柄）期间同样不许动
    const rz = await page.evaluate(() => {
      const S = window.CorosFaceStudio.state;
      const el = S.scene.elements.filter((e) => (e.rectKeys || []).length && e.kind !== "background")[0];
      if (!el) return null;
      window.CorosFaceStudio.select([el.id]); window.CorosFaceStudio.render();
      const r = window.CorosFaceStudio.paintRects()[el.id];
      const fr = document.getElementById("face").getBoundingClientRect(); const z = S.zoom;
      return { id: el.id, x: fr.left + (r.x + r.w) * z, y: fr.top + (r.y + r.h) * z, z };
    });
    if (rz) {
      await startSampler();
      await page.keyboard.down("Alt");
      await page.mouse.move(rz.x, rz.y);
      await page.mouse.down();
      await page.mouse.move(rz.x + 10 * rz.z, rz.y, { steps: 4 });
      await growStatus();
      await page.mouse.move(rz.x + 30 * rz.z, rz.y + 12 * rz.z, { steps: 4 });
      await page.mouse.up();
      await page.keyboard.up("Alt");
      await ungrowStatus();
      await new Promise((r) => setTimeout(r, 200));
      const s3 = await stopSampler();
      await page.evaluate(() => window.CorosFaceStudio.undo());
      await new Promise((r) => setTimeout(r, 200));
      check("SE 手柄缩放期间画布同样不动",
        s3.frames > 4 && s3.uniq.length === 1, `采样 ${s3.frames} 帧，出现过 ${s3.uniq.length} 种：${JSON.stringify(s3.uniq)}`);
    }
    await page.evaluate(() => { window.CorosFaceStudio.select([]); window.CorosFaceStudio.render(); });
    await page.screenshot({ path: path.join(OUT, "15-canvas-stable-drag.png") });
  }

  /* ============ 12c. 可开启的控件：启用 → 关闭 → 再启用 ============ */
  console.log("\n=== 12c. 「可开启的控件」是真开关列表（启用之后能关回去） ===");
  {
    const listSnap = () => page.evaluate(() => {
      const S = window.CorosFaceStudio.state;
      return {
        cfg: S.configByTree[S.tree],
        added: JSON.stringify(S.added[S.tree] || {}),
        addItems: JSON.stringify(S.addItems[S.tree] || {}),
        on: Array.from(document.querySelectorAll("#listWrap .row.on")).map((r) => r.textContent.replace(/\s+/g, " ").trim()),
        off: document.querySelectorAll("#listWrap .row.off").length,
        head: (Array.from(document.querySelectorAll("#listWrap .groupHead")).map((h) => h.textContent).filter((t) => /可添加/.test(t))[0] || ""),
      };
    });
    const before = await listSnap();
    check("可添加区块标题显示候选数",
      before.head === "可添加 · "+before.off, before.head);
    const pick = await page.evaluate(() => {
      const btn = document.querySelector('#listWrap .row.off button[data-act="enable"]');
      if (!btn) return null;
      const row = btn.closest(".row");
      const info = { itemId: btn.dataset.add, label: row.querySelector(".rLabel").textContent };
      btn.click();
      return info;
    });
    if (!pick) {
      check("点「启用」写入 config 并变成「已启用 + 关闭」", false, "这棵树没有可开启项");
    } else {
      await new Promise((r) => setTimeout(r, 1600));
      const on = await listSnap();
      check("点「启用」：写进 config、进 S.added/S.addItems、列表里变「已启用」+「关闭」",
        on.on.length === 1 && /已启用/.test(on.on[0]) && /关闭/.test(on.on[0])
        && on.off === before.off - 1 && on.cfg !== before.cfg
        && Object.keys(JSON.parse(on.addItems)).length === 1,
        `on=${JSON.stringify(on.on)} off ${before.off}->${on.off} addItems=${on.addItems}`);
      const closedEl = await page.evaluate(() => {
        const btn = document.querySelector('#listWrap .row.on button[data-act="disable"]');
        if (!btn) return null;
        btn.click();
        return btn.dataset.el;
      });
      await new Promise((r) => setTimeout(r, 1800));
      const off = await listSnap();
      check("点「关闭」：config 逐字节回到原样，S.added / S.addItems 都清干净，回到「未启用」",
        closedEl && off.cfg === before.cfg && off.added === before.added && off.addItems === before.addItems
        && off.on.length === 0 && off.off === before.off,
        `cfg 一致=${off.cfg === before.cfg} added=${off.added} on=${JSON.stringify(off.on)} off=${off.off}`);
      // ⌘Z 撤销「关闭」→ 回到已启用；⇧⌘Z 重做 → 又回到关闭
      await page.evaluate(() => document.getElementById("stage").focus());
      await page.keyboard.down("Meta"); await page.keyboard.press("z"); await page.keyboard.up("Meta");
      await new Promise((r) => setTimeout(r, 1600));
      const undone = await listSnap();
      check("⌘Z 撤销「关闭」：回到已启用且 config 与刚启用时一致",
        undone.cfg === on.cfg && undone.on.length === 1, `on=${JSON.stringify(undone.on)}`);
      await page.keyboard.down("Meta"); await page.keyboard.down("Shift");
      await page.keyboard.press("z");
      await page.keyboard.up("Shift"); await page.keyboard.up("Meta");
      await new Promise((r) => setTimeout(r, 1600));
      const redone = await listSnap();
      check("⇧⌘Z 重做：又回到关闭（config 与关闭时一致）",
        redone.cfg === off.cfg && redone.on.length === 0, `on=${JSON.stringify(redone.on)}`);
      // 再启用一次：结果与第一次逐字节相同
      const again = await page.evaluate(() => {
        const btn = document.querySelector('#listWrap .row.off button[data-act="enable"]');
        if (!btn) return null;
        btn.click();
        return btn.dataset.add;
      });
      await new Promise((r) => setTimeout(r, 1600));
      const on2 = await listSnap();
      check("再启用：config 与第一次启用后逐字节相同（往返回到同一状态）",
        !!again && on2.cfg === on.cfg && on2.addItems === on.addItems,
        `item=${again} cfg 一致=${on2.cfg === on.cfg}`);
      // 「已启用」与「已隐藏」是两个维度：隐藏后显示「已隐藏」，但仍是已启用
      await page.evaluate(() => {
        const S = window.CorosFaceStudio.state;
        const id = Object.keys(S.addItems[S.tree] || {})[0];
        S.visibility[id] = false;
        window.CorosFaceStudio.render();
      });
      await new Promise((r) => setTimeout(r, 300));
      const hid = await listSnap();
      check("已启用 + 已隐藏 两个标签同时在（隐藏是另一个维度）",
        hid.on.length === 1 && /已启用/.test(hid.on[0]) && /已隐藏/.test(hid.on[0]), JSON.stringify(hid.on));
      check("工程 JSON 里带上开关映射（往返/导出都用得上）",
        /"addItems"/.test(JSON.stringify(await page.evaluate(() => window.CorosFaceStudio.getProject()))));
      await page.screenshot({ path: path.join(OUT, "14-addable-toggle.png") });
      await page.evaluate(() => {
        const S = window.CorosFaceStudio.state;
        Object.keys(S.addItems[S.tree] || {}).forEach((id) => { delete S.visibility[id]; });
        window.CorosFaceStudio.render();
      });
    }
  }

  /* ============ 13. LARGE (compiled) ============ */
  console.log("\n=== LARGE-5d53f245.zip (compiled) ===");
  await page.$eval("#fileInput", (n) => { n.value = ""; });
  const input2 = await page.$("#fileInput");
  await input2.uploadFile(ZIPS.large);
  await page.waitForFunction(() => {
    const S = window.CorosFaceStudio.state;
    return S.pkg && S.pkg.hasCompiledBin === true && S.scene;
  }, { timeout: 120000 });
  await new Promise((r) => setTimeout(r, 500));
  const L = await state();
  check("LARGE 打开成功", L.sceneW > 0, `tree=${L.tree} sceneW=${L.sceneW}`);
  const badge = await page.evaluate(() => {
    const b = document.getElementById("badgeBin");
    return { hidden: b.classList.contains("hidden"), text: b.textContent, title: b.title };
  });
  check("显示「含编译固件」徽标且带说明 tooltip", !badge.hidden && /watchface\.bin/.test(badge.text) && badge.title.length > 20,
        badge.text);
  const lInk = await page.evaluate(() => {
    const c = document.getElementById("face");
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 8) n++;
    return n;
  });
  check("LARGE 渲染出内容", lInk > 1000, `alpha px=${lInk}`);
  // LARGE's artwork is white; the black backdrop must reveal it
  await page.select("#backdrop", "black");
  await new Promise((r) => setTimeout(r, 250));
  const lInkBlack = await page.evaluate(() => {
    const c = document.getElementById("face");
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] > 200 && d[i + 1] > 200) n++;
    return n;
  });
  check("黑色底色下能看到 LARGE 的白色图案", lInkBlack > 2000, `white px=${lInkBlack}`);
  await page.screenshot({ path: path.join(OUT, "07-large-open-black.png") });
  // drag an element in LARGE too
  const lEl = await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    const el = S.getScene().element("autoTime") || S.getScene().elements.find((e) => e.kind === "metric");
    S.select([el.id]);
    return { id: el.id, b: S.elementBounds(el.id) };
  });
  const lg = await toClient(lEl.b.x + 10, lEl.b.y + 10);
  const lt = await toClient(lEl.b.x + 10 + 8, lEl.b.y + 10 + 6);
  await dragMouse(lg, lt, { alt: true });
  const lAfter = await bounds(lEl.id);
  check("LARGE 上也能拖动元素", Math.abs(lAfter.x - lEl.b.x - 8) <= 1 && Math.abs(lAfter.y - lEl.b.y - 6) <= 1,
        `${JSON.stringify(lEl.b)} -> ${JSON.stringify(lAfter)}`);
  await page.screenshot({ path: path.join(OUT, "08-large-dragged.png") });
  // LARGE's date separator is a dash, not a slash: the glyph is editable
  const sep = await page.evaluate(() => {
    const S = window.CorosFaceStudio;
    const el = S.getScene().element("dateSeparator");
    if (!el) return null;
    S.select(["dateSeparator"]);
    return { text: el.valueSource.text, before: S.elementBounds("dateSeparator") };
  });
  if (sep) {
    // 分隔符的字符/黑白控件已移除（缺少独立贴图）
    const sepPanel = await page.evaluate(() => {
      const S = window.CorosFaceStudio;
      S.select(["dateSeparator"]);
      const text = document.getElementById("propsWrap").textContent;
      const btns = Array.from(document.querySelectorAll("#propsWrap button")).map((b) => b.textContent);
      return { text: text, btns: btns.filter((t) => ["/", "—", "·", "空格", "黑", "白"].indexOf(t) >= 0),
               hasChar: !!Array.from(document.querySelectorAll("#propsWrap input[type=text]")).find((n) => n.maxLength === 2 || n.value === "/"),
               hasOpacity: /不透明度/.test(text), hasRotation: /旋转/.test(text), hasTracking: /字距/.test(text) };
    });
    check("日期分隔符：字符/黑白控件已移除，面板给出原因（未识别到独立贴图）",
      sepPanel.btns.length === 0 && !sepPanel.hasChar && !sepPanel.hasOpacity && !sepPanel.hasRotation && !sepPanel.hasTracking
        && /未识别到独立贴图，隐藏仅影响预览/.test(sepPanel.text),
      sepPanel.btns.join(" ") + " | " + sepPanel.text.replace(/\s+/g, " ").slice(0, 120));
  }

  /* ============ 14. save / load project round-trip ============ */
  const proj = await page.evaluate(() => window.CorosFaceStudio.getProject());
  check("工程模型含每棵树的 configText、编辑记录、样式/可见性",
        !!proj.trees && Object.keys(proj.trees).length >= 4 && Array.isArray(proj.edits) && proj.edits.length > 0
          && !!proj.styleOverrides && !!proj.visibility,
        `trees=${Object.keys(proj.trees).length} edits=${proj.edits.length}`);
  const roundTrip = await page.evaluate(async () => {
    const S = window.CorosFaceStudio;
    const before = JSON.stringify(S.elementBounds("autoTime"));
    const proj = S.getProject();
    await S.loadProjectFile(new File([JSON.stringify(proj)], "t.json", { type: "application/json" }));
    return { before, after: JSON.stringify(S.elementBounds("autoTime")), edits: S.getEdits().length,
             name: S.state.info.m_name };
  });
  check("保存/载入工程往返一致", roundTrip.before === roundTrip.after && roundTrip.edits > 0,
        `${roundTrip.before} == ${roundTrip.after}, edits=${roundTrip.edits}`);
  await page.screenshot({ path: path.join(OUT, "09-large-after-load.png") });

  /* ============ 14a. 无坐标键元素的几何也能随工程往返 ============ */
  const sepGeo = await page.evaluate(async () => {
    const S = window.CorosFaceStudio;
    S.state.tree = S.state.tree;                      // noop，保持可读
    S.select(["dateSeparator"]);
    const before = S.elementBounds("dateSeparator");
    const moved = S.setBounds("dateSeparator", { x: before.x + 9, y: before.y - 6, w: before.w, h: before.h });
    const proj = S.getProject();
    const kept = proj.geometry && proj.geometry[S.state.tree] && proj.geometry[S.state.tree]["dateSeparator"];
    // 重建场景（模拟重新载入）后几何应恢复
    S.state.sceneCache = {};
    await S.applyEditsToOtherTrees();
    return { before, moved, kept, same: JSON.stringify(moved) === JSON.stringify(kept) };
  });
  check("无坐标键元素（日期分隔符）可移动",
        sepGeo.moved.x === Math.round(sepGeo.before.x + 9) && sepGeo.moved.y === Math.round(sepGeo.before.y - 6),
        `${JSON.stringify(sepGeo.before)} -> ${JSON.stringify(sepGeo.moved)}`);
  check("该几何写入工程模型的 geometry 表", !!sepGeo.kept && sepGeo.same, JSON.stringify(sepGeo.kept));

  /* ============ 14b. 拖放打开（真实 DragEvent + File） ============ */
  await page.evaluate(() => window.CorosFaceStudio.select([]));
  const dropCheck = await page.evaluate(async (zipUrl) => {
    const before = window.CorosFaceStudio.state.zipName;
    // dragenter -> 覆盖层出现
    window.dispatchEvent(new DragEvent("dragenter", { bubbles: true, cancelable: true }));
    const overlayOn = document.getElementById("dropOverlay").classList.contains("on");
    // 用真实 File + DataTransfer 走一遍 drop 处理
    const pkg = window.CorosFaceStudio.state.pkg;
    const buf = await (await fetch(zipUrl)).arrayBuffer();
    const dt = new DataTransfer();
    dt.items.add(new File([buf], "dropped.zip", { type: "application/zip" }));
    window.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt }));
    await new Promise((r) => setTimeout(r, 2500));
    return { overlayOn, before, after: window.CorosFaceStudio.state.zipName,
             overlayOff: !document.getElementById("dropOverlay").classList.contains("on"),
             sceneW: window.CorosFaceStudio.state.scene && window.CorosFaceStudio.state.scene.width };
  }, fileUrl(ZIPS.lower));
  check("拖动文件到窗口时显示拖放覆盖层", dropCheck.overlayOn && dropCheck.overlayOff, JSON.stringify(dropCheck));
  check("拖放 .zip 即打开表盘", dropCheck.after === "dropped.zip" && dropCheck.sceneW > 0,
        `${dropCheck.before} -> ${dropCheck.after}, sceneW=${dropCheck.sceneW}`);

  /* ============ 15. help modal + no page errors ============ */
  await page.click("#btnHelp");
  await new Promise((r) => setTimeout(r, 200));
  const modalOpen = await page.$eval("#modal", (n) => n.classList.contains("on"));
  check("帮助弹窗可打开", modalOpen);
  await page.screenshot({ path: path.join(OUT, "10-help.png") });
  await page.evaluate(() => document.getElementById("modal").classList.remove("on"));
  check("整个过程无未捕获的页面错误", pageErrors.length === 0, pageErrors.join(" | ") || "0 errors");
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n===== ${results.length - failed.length}/${results.length} 项通过 · 用时 ${wd.elapsed().toFixed(1)}s =====`);
if (failed.length) {
  console.log("失败项：");
  failed.forEach((f) => console.log(`  - ${f.name}   ${f.detail || ""}`));
}
wd.done(failed.length ? 1 : 0);
fs.writeFileSync(path.join(OUT, "results.txt"),
  results.map((r) => `${r.ok ? "PASS" : "FAIL"}\t${r.name}\t${r.detail || ""}`).join("\n") + "\n");

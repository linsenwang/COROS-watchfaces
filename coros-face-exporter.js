/*!
 * coros-face-exporter.js
 * ---------------------------------------------------------------------------
 * Turns a studio design (phase 2a's model) into an installable COROS watch-face
 * ZIP.  Browser-only, dependency-free, loaded as a sibling <script>.
 *
 * Everything it writes is a *config.txt* edit or a *glyph PNG* replacement:
 *
 *   1. geometry    — already applied to each tree's configText by the studio
 *                    (renderer.setElementBounds / setConfigValues), replayed
 *                    proportionally onto trees the user has not touched.
 *   2. colour      — `0xRRGGBB` into the element's existing `*_font_color` key.
 *                    The key must already exist in that tree; never invented.
 *   3. visibility  — "absent" in this format is an empty value, so hiding an
 *                    element blanks its own keys **and its layout-group
 *                    siblings** (the same date element exists once per language
 *                    — `english_date_week_rect`, `chinese_date_week_rect`, … —
 *                    and hiding only the English one would leave the others
 *                    drawing on a watch set to another language).
 *   4. font baking — when an element has a font family, its digit / weekday /
 *                    month-label PNGs are re-rendered with that font at
 *                    *exactly the template's cell dimensions*: same folder,
 *                    same filenames, same pixel size, only the art changes.
 *                    The firmware's layout is therefore untouched.
 *   5. root config — the archive root `config.txt` is an alias of one tree
 *                    (LOWER DOWN: watchface_240x240, 295/297 keys identical).
 *                    The same key edits are applied to it, on its own bytes.
 *
 * Encoding: the config files are GBK.  Every value written here is plain ASCII,
 * and the patcher edits the **original bytes** in place, so comments, key order,
 * CRLF and all non-ASCII bytes survive verbatim — no GBK encoder is needed.
 *
 * The ZIP writer copies the original compressed payload for every entry it does
 * not change (byte-identical content, same method, same DOS timestamp) and only
 * re-deflates the entries it really rewrites.
 *
 * Public API:
 *   CorosFaceExporter.plan(input)                -> Plan
 *   CorosFaceExporter.build(input, plan)         -> Promise<{bytes, fileName, report}>
 *   CorosFaceExporter.verify(input, bytes, opts) -> Promise<VerifyReport>
 *   CorosFaceExporter.writeZip(entries)          -> Promise<Uint8Array>
 *   CorosFaceExporter.patchConfigBytes(bytes, edits)
 *   CorosFaceExporter.detectRootAlias(rootPairs, treePairs)
 *   CorosFaceExporter.crc32(bytes)
 * ---------------------------------------------------------------------------
 */
(function (global) {
  "use strict";

  var CW = global.CorosWatchface;

  /* ======================================================================
   * CRC-32
   * ====================================================================*/

  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    var c = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  /* ======================================================================
   * ZIP writer
   * ====================================================================*/

  function deflateRaw(bytes) {
    if (typeof CompressionStream !== "function") return Promise.resolve(null);
    try {
      var cs = new CompressionStream("deflate-raw");
      return new Response(new Response(bytes).body.pipeThrough(cs))
        .arrayBuffer()
        .then(function (buf) { return new Uint8Array(buf); })
        .catch(function () { return null; });
    } catch (err) {
      return Promise.resolve(null);
    }
  }

  function u16(v) { return [v & 0xff, (v >> 8) & 0xff]; }
  function u32(v) { return [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff]; }

  /**
   * entries: {rawName, flags, method, time, date, crc32, payload,
   *           uncompressedSize, isDirectory}
   * `payload` is the stored byte stream (already deflated when method === 8).
   */
  async function writeZip(entries) {
    var chunks = [];
    var central = [];
    var offset = 0;
    function push(u8) { chunks.push(u8); offset += u8.length; }

    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      var name = e.rawName;
      var localOffset = offset;
      // Bit 3 (data descriptor) is cleared: we always write the real CRC and
      // sizes into the local header.  Bit 11 (UTF-8 name) and everything else is
      // preserved.
      var localFlags = (e.flags || 0) & ~0x08;
      var cdName = e.rawNameCentral || name;
      push(new Uint8Array([].concat(
        u32(0x04034b50), u16(20), u16(localFlags), u16(e.method),
        u16(e.time || 0), u16(e.date || 0),
        u32(e.crc32), u32(e.payload.length), u32(e.uncompressedSize),
        u16(name.length), u16(0)
      )));
      push(name);
      push(e.payload);
      central.push({
        name: cdName, flags: localFlags, method: e.method,
        time: e.time || 0, date: e.date || 0, crc32: e.crc32,
        compSize: e.payload.length, uncompSize: e.uncompressedSize,
        localOffset: localOffset, isDirectory: e.isDirectory === true
      });
    }

    var cdStart = offset;
    for (var j = 0; j < central.length; j++) {
      var c = central[j];
      var extAttrs = c.isDirectory ? 0x41ed0010 : 0x81a40000;
      var rec = new Uint8Array([].concat(
        u32(0x02014b50), u16(0x031e), u16(20), u16(c.flags), u16(c.method),
        u16(c.time), u16(c.date), u32(c.crc32),
        u32(c.compSize), u32(c.uncompSize),
        u16(c.name.length), u16(0), u16(0), u16(0), u16(0),
        u32(extAttrs), u32(c.localOffset)
      ));
      var buf = new Uint8Array(rec.length + c.name.length);
      buf.set(rec, 0);
      buf.set(c.name, rec.length);
      push(buf);
    }
    var cdSize = offset - cdStart;
    push(new Uint8Array([].concat(
      u32(0x06054b50), u16(0), u16(0),
      u16(central.length), u16(central.length),
      u32(cdSize), u32(cdStart), u16(0)
    )));

    var total = 0;
    chunks.forEach(function (c) { total += c.length; });
    var out = new Uint8Array(total);
    var p = 0;
    chunks.forEach(function (c) { out.set(c, p); p += c.length; });
    return out;
  }

  /* ======================================================================
   * Config bytes: ASCII-only in-place value patcher
   * ====================================================================*/

  function decodeConfig(bytes) {
    try { return new TextDecoder("gbk").decode(bytes); }
    catch (err) {
      try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
      catch (err2) { return new TextDecoder("latin1").decode(bytes); }
    }
  }

  function pairsOfBytes(bytes) { return CW.parseWatchfaceConfigText(decodeConfig(bytes)); }
  function pairsOfText(text) { return CW.parseWatchfaceConfigText(text); }

  /** Splits bytes into {lines:[Uint8Array], eols:[Uint8Array]} keeping EOLs verbatim. */
  function splitLinesBytes(bytes) {
    var lines = [];
    var eols = [];
    var start = 0;
    for (var i = 0; i < bytes.length; i++) {
      if (bytes[i] !== 0x0a) continue;
      var contentEnd = i;
      if (contentEnd > start && bytes[contentEnd - 1] === 0x0d) contentEnd--;
      lines.push(bytes.subarray(start, contentEnd));
      eols.push(bytes.subarray(contentEnd, i + 1));
      start = i + 1;
    }
    lines.push(bytes.subarray(start));
    eols.push(bytes.subarray(bytes.length, bytes.length));
    return { lines: lines, eols: eols };
  }

  /**
   * Rewrites the ASCII value of `[key]=value` lines in place.  Only ASCII values
   * are supported (everything this exporter writes is ASCII); a non-ASCII value
   * is skipped and reported in `skipped`.
   * Returns {bytes, changed:[key], missing:[key], skipped:[key]}.
   */
  function patchConfigBytes(bytes, edits) {
    var out = { bytes: bytes, changed: [], missing: [], skipped: [] };
    if (!edits || edits.size === 0) return out;
    var split = splitLinesBytes(bytes);
    var seen = new Set();
    var pieces = [];
    for (var li = 0; li < split.lines.length; li++) {
      var line = split.lines[li];
      var m = matchKeyLine(line);
      if (m && edits.has(m.key)) {
        var newVal = String(edits.get(m.key));
        seen.add(m.key);
        var ascii = true;
        for (var ci = 0; ci < newVal.length; ci++) if (newVal.charCodeAt(ci) > 0x7f) { ascii = false; break; }
        if (ascii) {
          var valueBytes = new Uint8Array(newVal.length);
          for (var vi = 0; vi < newVal.length; vi++) valueBytes[vi] = newVal.charCodeAt(vi);
          var rebuilt = new Uint8Array(m.head.length + valueBytes.length + m.tail.length);
          rebuilt.set(m.head, 0);
          rebuilt.set(valueBytes, m.head.length);
          rebuilt.set(m.tail, m.head.length + valueBytes.length);
          pieces.push(rebuilt);
          if (out.changed.indexOf(m.key) < 0) out.changed.push(m.key);
        } else {
          pieces.push(line);
          if (out.skipped.indexOf(m.key) < 0) out.skipped.push(m.key);
        }
      } else {
        pieces.push(line);
      }
      pieces.push(split.eols[li]);
    }
    edits.forEach(function (_v, key) { if (!seen.has(key)) out.missing.push(key); });
    var total = 0;
    pieces.forEach(function (p) { total += p.length; });
    var joined = new Uint8Array(total);
    var at = 0;
    pieces.forEach(function (p) { joined.set(p, at); at += p.length; });
    out.bytes = joined;
    return out;
  }

  /**
   * Recognises `[key]=value` in a byte line.  Returns
   *   {key, head (bytes up to and including `=` plus the following spaces),
   *    tail (trailing spaces)}
   * GBK lead bytes are >= 0x81 so they can never be confused with `[`, `]`, `=`
   * or a space; comments are untouched because they never match.
   */
  function matchKeyLine(line) {
    var s = 0;
    while (s < line.length && (line[s] === 0x20 || line[s] === 0x09)) s++;
    if (s >= line.length || line[s] !== 0x5b) return null;
    var close = -1;
    for (var k = s + 1; k < line.length; k++) {
      if (line[k] === 0x5d) { close = k; break; }
      if (line[k] === 0x0a) return null;
    }
    if (close < 0) return null;
    var key = "";
    for (var kk = s + 1; kk < close; kk++) {
      if (line[kk] > 0x7f) return null;                 // ASCII keys only
      key += String.fromCharCode(line[kk]);
    }
    var eq = -1;
    for (var k2 = close + 1; k2 < line.length; k2++) {
      if (line[k2] === 0x3d) { eq = k2; break; }
      if (line[k2] !== 0x20 && line[k2] !== 0x09) return null;
    }
    if (eq < 0) return null;
    var headEnd = eq + 1;
    while (headEnd < line.length && (line[headEnd] === 0x20 || line[headEnd] === 0x09)) headEnd++;
    var tailStart = line.length;
    while (tailStart > headEnd && (line[tailStart - 1] === 0x20 || line[tailStart - 1] === 0x09)) tailStart--;
    return {
      key: key.trim(),
      head: line.subarray(0, headEnd),
      tail: line.subarray(tailStart)
    };
  }

  /* ======================================================================
   * Root-config alias detection
   * ====================================================================*/

  function detectRootAlias(rootPairs, treePairs, opts) {
    opts = opts || {};
    var minRatio = opts.minRatio == null ? 0.95 : opts.minRatio;
    var best = null;
    Object.keys(treePairs).forEach(function (dir) {
      var a = rootPairs, b = treePairs[dir];
      var keys = new Set();
      a.forEach(function (_v, k) { keys.add(k); });
      b.forEach(function (_v, k) { keys.add(k); });
      var diffs = [];
      keys.forEach(function (k) { if (a.get(k) !== b.get(k)) diffs.push(k); });
      var total = keys.size || 1;
      if (!best || diffs.length < best.diffs.length) {
        best = { dir: dir, ratio: (total - diffs.length) / total, diffs: diffs, total: total };
      }
    });
    if (!best || best.ratio < minRatio) return null;
    return best;
  }

  /* ======================================================================
   * Plan
   * ====================================================================*/

  /** Suffixes that make up "the same element" in every language variant. */
  var GROUP_SIBLING_SUFFIX = {
    weekday: ["_date_week_rect", "_date_week_font", "_date_week_font_color"],
    dateMonth: ["_date_month_rect", "_date_month_font", "_date_month_font_color"],
    dateDay: ["_date_day_rect", "_date_day_font", "_date_day_font_color"]
  };

  /**
   * 控件槽里每一种数值自己的一组键（不含共用的原点 rect_control1_pos）。
   * 前缀取自渲染器的表：FIXED_METRICS + COMPLICATIONS 的 controlPrefix，
   * 所以「哪些键属于槽」这件事只有渲染器一个来源。
   */
  function complicationMetricKeys(config) {
    var prefixes = [];
    (CW.COMPLICATIONS || []).forEach(function (c) { if (c.controlPrefix) prefixes.push(c.controlPrefix); });
    (CW.FIXED_METRICS || []).forEach(function (m) { if (m.controlPrefix) prefixes.push(m.controlPrefix); });
    var seen = {};
    var out = [];
    config.forEach(function (_v, k) {
      if (k.indexOf("control_") !== 0) return;
      if (k === "rect_control1_pos") return;                 // 共用的原点，留着
      if (/^control_(bluetooth|no_disturb)_/.test(k)) return; // 状态图标，属于别的元素
      if (seen[k]) return;
      for (var i = 0; i < prefixes.length; i++) {
        var p = "control_" + prefixes[i];
        if (k === p || k.indexOf(p + "_") === 0) { seen[k] = 1; out.push(k); return; }
      }
    });
    return out;
  }

  /**
   * 单个元素能导出哪些项 —— **界面的能力判断也走这里**，避免两套口径漂移。
   * 判断只看元素身上有哪些键（posKeys / rectKeys / font / colorKeys）：
   *   move  : 有 pos/rect 键才能把位置写回 config
   *   size  : 只有 rect 键能写 W/H（只有 _pos 的贴图定位字形没有尺寸键）
   *   color : 该元素自己的 *_font_color 键存在；日期分隔符会连日期一起改色
   *   font / scale / 字重 / 斜体：都需要字体文件夹（烘进字形贴图）
   */
  function exportSupport(el, scene) {
    var hasRect = ((el.rectKeys || [])).length > 0;
    var hasPos = ((el.posKeys || [])).length > 0;
    var keys = function () { return scene && scene.config ? scene.config : null; };
    var present = ((el.colorKeys || []).filter(Boolean)).filter(function (k) {
      var c = keys(); return c ? c.has(k) : false;
    });
    var support = {};
    support.move = (hasRect || hasPos)
      ? { ok: true }
      : { ok: false, why: el.kind === "background"
            ? "背景由固件铺满，config.txt 里没有它的坐标键"
            : el.kind === "dateSeparator"
              ? "日期分隔符没有独立坐标键"
              : "该元素位置由固件计算，config.txt 里没有坐标键" };
    support.size = hasRect
      ? { ok: true }
      : { ok: false, why: "config.txt 里没有该元素的尺寸键（只有位置键）" };
    support.font = (el.font && el.font.folder)
      ? { ok: true }
      : { ok: false, why: el.kind === "dateSeparator"
            ? "分隔符没有独立字体"
            : "该元素没有字体文件夹（不是文字/数字串）" };
    support.scale = support.font.ok
      ? { ok: true }
      : { ok: false, why: (el.font ? "该元素没有字体文件夹，字号无法烘进贴图"
            : el.kind === "progressArc" ? "弧形几何来自 config 的进度弧字段"
            : "字号靠烘进字形贴图实现；该元素没有字体文件夹") };
    support.color = (el.kind === "background")
        ? { ok: false, why: "背景是贴图，没有文字颜色键" }
        : (el.kind === "dateSeparator")
          ? { ok: false, why: "日期分隔符只能借用月份/日期的颜色键（会连日期数字一起改色）" }
          : present.length ? { ok: true }
            : { ok: false, why: "config.txt 里没有该元素的 *_font_color 键" };
    return support;
  }

  function hexColor(v) {
    if (!v) return null;
    var t = String(v).trim();
    var m = /^#?([0-9a-fA-F]{6})$/.exec(t);
    if (m) return "0x" + m[1].toLowerCase();
    var m3 = /^#?([0-9a-fA-F]{3})$/.exec(t);
    if (m3) {
      var h = m3[1];
      return "0x" + (h[0] + h[0] + h[1] + h[1] + h[2] + h[2]).toLowerCase();
    }
    return null;
  }

  /**
   * Builds the export plan.  Pure: reads the studio snapshot, writes nothing.
   *
   * input = {
   *   index,            // CorosWatchface.readZipIndex(originalZipArrayBuffer)
   *   trees,            // dir -> configText (studio state, geometry applied)
   *   originalConfigs,  // dir -> configText as shipped
   *   scenes,           // dir -> CorosWatchface Scene built from `trees`
   *   originalBounds,   // dir -> elementId -> {x,y,w,h} before geometry replay
   *   styleOverrides,   // elementId -> {fontFamily,color,scale,rotation,opacity}
   *   visibility,       // elementId -> boolean
   *   hasCompiledBin, treeOrder, faceName
   * }
   */
  function plan(input) {
    var index = input.index;
    var byName = new Map();
    index.entries.forEach(function (e) { byName.set(e.name, e); });
    var treeDirs = input.treeOrder || Object.keys(input.trees);
    var patched = [];
    var unexportable = [];
    var notes = [];
    var bakeScale = !!input.scaleBake;   // 放大烘焙：把 scale 烘进字形 PNG + 同步改布局
    var bakedScaled = [];      // 应用了 scale 的元素（bake 模式）：格子/rect/位置都放大
    var scaledInSafeMode = [];

    /* ---- root config alias ------------------------------------------- */
    var rootEntry = byName.get("config.txt");
    var alias = null;
    if (rootEntry) {
      var rootPairs = pairsOfBytes(rootEntry.bytes);
      var treePairs = {};
      treeDirs.forEach(function (dir) {
        var e = byName.get(dir + "/config.txt");
        if (e) treePairs[dir] = pairsOfBytes(e.bytes);
      });
      alias = detectRootAlias(rootPairs, treePairs);
      if (!rootEntry) {
        notes.push("这个包里没有根目录 config.txt（LARGE 就是这种），不存在别名同步问题。");
      } else if (alias) {
        notes.push("根目录 config.txt 被识别为 " + alias.dir + " 的别名：" +
          (alias.total - alias.diffs.length) + "/" + alias.total + " 个键值相同" +
          (alias.diffs.length ? ("（仅 " + alias.diffs.join("、") + " 不同）") : "") +
          "；同一批键改动会以它自己的字节格式写入根 config.txt。");
      } else {
        notes.push("根目录 config.txt 与任何分辨率树都不匹配（匹配率低于 95%），无法确定它属于哪棵树，因此保持原样、不写入。");
      }
    }

    var stats = {};
    treeDirs.forEach(function (dir) {
      var cfgEntry = byName.get(dir + "/config.txt");
      if (!cfgEntry) return;
      var scene = input.scenes[dir];
      var edits = new Map();
      var per = { dir: dir, geometry: 0, geometryKeys: [], color: 0, colorKeys: [], hidden: 0, hiddenEls: [],
                  hiddenKeys: [], baked: 0, fonts: [], keyCount: 0, conflicts: [] };
      var config = scene ? scene.config : pairsOfBytes(cfgEntry.bytes);
      var setKey = function (key, value) {
        if (!config.has(key)) return false;
        if (edits.has(key) && edits.get(key) !== value && per.conflicts.indexOf(key) < 0) per.conflicts.push(key);
        edits.set(key, value);
        return true;
      };

      /* 1. geometry + anything else the studio already changed in the text.
       *    The editor's configText is the source of truth for what the user saw,
       *    so every key whose value differs from the shipped file is written into
       *    the archive.  (Geometry never goes through a separate code path: it is
       *    the renderer's own setElementBounds output, exactly as previewed.) */
      if (input.originalConfigs && input.originalConfigs[dir] != null && scene) {
        var before = pairsOfText(input.originalConfigs[dir]);
        var after = pairsOfText(scene.configText);
        after.forEach(function (v, k) {
          var old = before.get(k);
          var nv = String(v).trim();
          if (old === undefined) {
            per.newKeys = (per.newKeys || []).concat([k]);
            return;
          }
          if (old === nv) return;
          if (!config.has(k)) return;
          edits.set(k, nv);
          per.keyCountText = (per.keyCountText || 0) + 1;
          if (/^\{/.test(nv)) { per.geometry++; per.geometryKeys.push(k); }
          else { per.other = (per.other || 0) + 1; per.otherKeys = (per.otherKeys || []).concat([k]); }
        });
      }

      /* 2. colour */
      (scene ? scene.elements : []).forEach(function (el) {
        var st = (input.styleOverrides || {})[el.id] || {};
        var want = hexColor(st.color);
        if (!want) return;
        // 颜色能不能导出：与界面共用 exportSupport（单一口径）
        var sup = exportSupport(el, scene);
        if (!sup.color.ok) {
          unexportable.push({ elementId: el.id, kind: el.kind, feature: "颜色", why: sup.color.why });
          return;
        }
        var keys = (el.colorKeys || []).filter(Boolean);
        if (el.id === "complication:0" && input.linkedSlot) keys = input.slotColorKeys;
        var wrote = 0;
        keys.forEach(function (key) { if (setKey(key, want)) { wrote++; per.colorKeys.push(key); } });
        if (wrote) per.color++;
        else {
          unexportable.push({ elementId: el.id, kind: el.kind, feature: "颜色",
            why: keys.join("、") + " 在 " + dir + " 的 config.txt 中不存在，未写入（不凭空造键）" });
        }
      });

      /* 3. visibility */
      (scene ? scene.elements : []).forEach(function (el) {
        if (input.visibility[el.id] !== false) return;
        if (el.kind === "dateSeparator") {
          if (el.overlayKey && setKey(el.overlayKey, "")) {
            per.hiddenKeys.push(el.overlayKey);
            per.hidden++;
            per.hiddenEls.push(el.id);
          } else {
            unexportable.push({elementId:el.id,kind:el.kind,feature:"隐藏",why:"未找到独立的分隔符贴图。为保留月份，没有清除共用的 english_date_month_font，手表上仍可能显示斜杠。"});
          }
          return;
        }
        // 别人（可见的）也在用的键一律不清：清了会让那个元素在手表上画不出来。
        // 日期分隔符就是典型：它自己没有键，借的是月份字体的键，清掉月份就没了。
        var others = {};
        (scene ? scene.elements : []).forEach(function (other) {
          if (other.id === el.id) return;
          if (input.visibility[other.id] === false) return;              // 一起被隐藏的不算
          if (other.defaultVisible === false && input.visibility[other.id] !== true) return;
          [].concat(other.posKeys || [], other.rectKeys || [], other.fontKey ? [other.fontKey] : [],
                    other.colorKeys || [], other.visibleKey ? [other.visibleKey] : [])
            .forEach(function (k) { if (k) others[k] = (others[k] || 0) + 1; });
        });
        // The hands and pivot rotate around a shared centre. Hide a component
        // by clearing only its icon path, keeping the common origin untouched.
        var own = el.kind==="analog"?[]:[].concat(el.posKeys || [], el.rectKeys || [], el.fontKey ? [el.fontKey] : []);
        if (el.visibleKey && el.visibleKey !== el.fontKey) own.push(el.visibleKey);
        var extra = [];
        var suffixes = GROUP_SIBLING_SUFFIX[el.kind];
        if (suffixes) {
          suffixes.forEach(function (suffix) {
            config.forEach(function (_v, k) {
              if (k.length > suffix.length && k.slice(-suffix.length) === suffix) extra.push(k);
            });
          });
        }
        var wanted = own.concat(extra).filter(function (k, i, a) { return a.indexOf(k) === i; });
        var shared = wanted.filter(function (k) { return others[k]; });
        var keys = wanted.filter(function (k) { return !others[k]; });
        if (shared.length) {
          unexportable.push({ elementId: el.id, kind: el.kind, feature: "隐藏",
            why: "这些键还有别的可见元素在用，清掉会让它们在手表上画不出来，所以没有清："
              + shared.join("、") + "（谁在用：" + shared.map(function (k) {
                  var who = [];
                  (scene ? scene.elements : []).forEach(function (o2) {
                    if (o2.id === el.id) return;
                    if (input.visibility[o2.id] === false) return;
                    if ([].concat(o2.posKeys || [], o2.rectKeys || [], o2.fontKey ? [o2.fontKey] : [],
                        o2.colorKeys || [], o2.visibleKey ? [o2.visibleKey] : []).indexOf(k) >= 0) who.push(o2.id);
                  });
                  return k + " ← " + (who.join("/") || "?");
                }).join("；") + "）" });
        }
        if (!keys.length) {
          unexportable.push({ elementId: el.id, kind: el.kind, feature: "隐藏",
            why: wanted.length
              ? "该元素没有独占的 config 键（隐藏它不需要清任何键）"
              : "该元素没有可清空的 config 键（由固件绘制）" });
          return;
        }
        var blanked = 0;
        keys.forEach(function (key) { if (setKey(key, "")) { blanked++; per.hiddenKeys.push(key); } });
        // 控件槽：清空每一种控件数值自己的键（12 组各自的 rect/font/icon/icon_pos），
        // 保留共用的原点 rect_control1_pos —— 原点本身不画东西，12 组自身键全空以后
        // 渲染器就不会再建出这个元素，槽里什么都不画。
        if (el.kind === "complication" || el.kind === "complicationIcon") {
          var slotKeys = complicationMetricKeys(config);
          var extraBlanks = 0;
          slotKeys.forEach(function (key) { if (setKey(key, "")) { extraBlanks++; } });
          per.complicationKeys = slotKeys;
          if (extraBlanks) per.hiddenKeys = per.hiddenKeys.concat(slotKeys);
        }
        if (blanked) { per.hidden++; per.hiddenEls.push(el.id); }
      });

      /* 4. font baking */
      (scene ? scene.elements : []).forEach(function (el) {
        var st = (input.styleOverrides || {})[el.id] || {};
        var stExp = (input.exportableOverrides || input.styleOverrides || {})[el.id] || {};
        var rawScaled = st.scale && Math.abs(st.scale - 1) > 1e-6;
        var scaled = stExp.scale && Math.abs(stExp.scale - 1) > 1e-6;
        var cellFile = el.font && el.font.folder && el.font.folder.files && el.font.folder.files[0];
        // 字号缩放的账目：字体字形（fontFamily）和精灵字形（没有 fontFamily，预览也按
        // scale 放大绘制）都要算，两种都要重建贴图。
        if (scaled && !cellFile) {
          unexportable.push({ elementId: el.id, kind: el.kind,
            feature: "字号（缩放 " + st.scale + "×）",
            why: "该元素没有字体文件夹可以重建（不是文字/数字串），放大只在预览里生效" });
        } else if (rawScaled && !bakeScale) {
          scaledInSafeMode.push(el.id + "·" + st.scale + "×");
          unexportable.push({ elementId: el.id, kind: el.kind,
            feature: "字号（缩放 " + st.scale + "×）",
            why: "安全模式：按 1× 烘焙、布局一点不动，所以导出后这一项保持模板原样，预览里的放大会留在电脑上" });
        } else if (scaled) {
          bakedScaled.push({ elementId: el.id, kind: el.kind, scale: Number(st.scale),
            folder: el.font.folder.folder,
            cell: cellFile.width + "×" + cellFile.height });
          // 同一个字体文件夹被别的元素共用、且那些元素的缩放不同时，重建格子会连带
          // 把它们也放大。同倍数、或被隐藏（导出侧不会渲染）的都不算冲突。
          var others = [];
          (scene ? scene.elements : []).forEach(function (o) {
            if (o.id === el.id) return;
            if (!o.font || !o.font.folder || !el.font.folder) return;
            if (o.font.folder.folder !== el.font.folder.folder) return;
            if ((input.visibility || {})[o.id] === false) return;      // 导出侧不画它
            var os = ((input.styleOverrides || {})[o.id] || {}).scale;
            var ov = os == null ? 1 : Number(os);
            if (isFinite(ov) && Math.abs(ov - Number(st.scale)) < 1e-6) return;  // 同倍数，无冲突
            others.push(o.id);
          });
          if (others.length) {
            unexportable.push({ elementId: el.id, kind: el.kind,
              feature: "字号（缩放 " + st.scale + "×）的连带影响",
              why: "字体文件夹 " + el.font.folder.folder + " 被另外 " + others.length + " 个元素共用（" + others.join("、")
                + "）；同一文件夹只能有一套格子尺寸，重建为 " + Math.round(cellFile.width * st.scale) + "×"
                + Math.round(cellFile.height * st.scale) + " 会让它们也跟着变大。要只放大这一个，模板需要单独的字体文件夹" });
          }
        }
        if (!cellFile) {
          if (st.fontFamily) unexportable.push({ elementId: el.id, kind: el.kind, feature: "字体",
            why: "该元素不是文字/数字串，没有字体文件夹可以替换" });
          return;
        }
        var n = el.font.images.length + (el.kind === "autoTime" ? 1 : 0);
        var customSize = stExp.fontFamily && CW.customCellSize(el.font,scaled ? stExp.scale : 1,stExp.nativeCells);
        per.fonts.push({ elementId: el.id, folder: el.font.folder.folder,
                         cell: cellFile.width + "×" + cellFile.height,
                         bakedCell: customSize ? customSize.w+"×"+customSize.h : scaled && bakeScale
                           ? Math.round(cellFile.width * st.scale) + "×" + Math.round(cellFile.height * st.scale) : null,
                         scale: scaled ? Number(st.scale) : 1,
                         sprite: !st.fontFamily,
                         glyphs: n });
        per.baked += n;
      });

      /* 5. what geometry cannot be written back ------------------------- */
      var orig = (input.originalBounds || {})[dir] || {};
      (scene ? scene.elements : []).forEach(function (el) {
        if(el.kind==="dateSeparator"&&input.visibility[el.id]===false)return;
        var ob = orig[el.id];
        var nb = el.bounds;
        if (!ob) return;
        var moved = Math.abs(ob.x - nb.x) > 0.5 || Math.abs(ob.y - nb.y) > 0.5;
        var resized = Math.abs(ob.w - nb.w) > 0.5 || Math.abs(ob.h - nb.h) > 0.5;
        var hasRect = (el.rectKeys || []).length > 0;
        var hasPos = (el.posKeys || []).length > 0;
        if (el.kind === "progressArc") {
          if (moved || resized) {
            unexportable.push({ elementId: el.id, kind: el.kind, feature: "位置/大小",
              why: "进度弧的圆心半径写在 *_progress_arc 字段里，本期不导出弧形的几何" });
          }
          return;
        }
        if (!hasRect && !hasPos) {
          if (moved) {
            unexportable.push({ elementId: el.id, kind: el.kind, feature: "位置",
              why: "config.txt 里没有该元素的坐标键，位置改动只在预览里生效" });
          }
          if (resized) {
            unexportable.push({ elementId: el.id, kind: el.kind, feature: "大小",
              why: "config.txt 里没有该元素的尺寸键，大小改动只在预览里生效" });
          }
          return;
        }
        if (hasPos && !hasRect && resized) {
          unexportable.push({ elementId: el.id, kind: el.kind, feature: "大小",
            why: "该元素只有位置键（贴图定位字形），没有尺寸键；W/H 改动无法写入 config.txt。要放大请用「字号/缩放」烘焙字形或调整矩形元素" });
        }
      });

      /* 6. rotation / opacity ------------------------------------------ */
      (scene ? scene.elements : []).forEach(function (el) {
        var st = (input.styleOverrides || {})[el.id] || {};
        if (st.rotation) {
          unexportable.push({ elementId: el.id, kind: el.kind, feature: "旋转 " + st.rotation + "°",
            why: "config.txt 没有旋转字段，旋转只在预览里生效" });
        }
        if (st.opacity != null && Math.abs(st.opacity - 1) > 1e-6) {
          unexportable.push({ elementId: el.id, kind: el.kind, feature: "不透明度 " + st.opacity,
            why: "config.txt 没有不透明度字段，只有整层显隐（清空键）可以导出" });
        }
      });

      /* 7. 设计背景：渲染成该树的 background.png（build 阶段做），这里登记要写的图标键 */
      if (input.paintBackground) {
        per.background = true;
        var iconValue = String(config.get("background_icon") || "").trim();
        var iconPath = (iconValue || "background.png").replace(/\\/g, "/");
        var iconEntry = byName.get(dir + "/" + iconPath);
        if (!iconValue) { if (setKey("background_icon", iconPath)) per.bgIconKey = "background_icon"; }
        if (!String(config.get("background_icon_pos") || "").trim()) { if (setKey("background_icon_pos", "{0,0}")) per.bgPosKey = "background_icon_pos"; }
        if (iconEntry) per.backgroundPath = dir + "/" + iconPath;
        else unexportable.push({ elementId: "(背景)", kind: "background", feature: "设计背景",
          why: dir + " 里没有 " + iconPath + " 这个条目；导出器只改值、不插行，所以这棵树画不了背景图片" });
      }

      const batteryStyle=(input.exportableOverrides || input.styleOverrides || {})["metric:battery"];
      if (batteryStyle?.batteryRing && input.visibility["metric:battery"]!==false) {
        if (!scene || !CW.supportsBatteryRing(scene)) throw Error(dir+" 无法使用独立电量环，请检查电量图层与部件选项。");
        const b=CW.batteryRingBox(scene.width,scene.element("metric:battery").bounds,batteryStyle.scale);
        if(b.x<0 || b.y<0 || b.x+b.size>scene.width || b.y+b.size>scene.height)
          throw Error(dir+" 电量环超出画布，请移动或缩小电量图层。");
        setKey("battery_icon_dir","battery");
        setKey("battery_icon_pos","{"+b.x+","+b.y+"}");
        per.batteryRing={...b,color:batteryStyle.batteryRing};
      }

      if(input.symbols?.[dir]){
        per.symbols=global.DialSymbols.prepare(input,dir,scene,byName,(key,value)=>{
          // slotPatch cleared the original, template-specific icon paths.
          if(!config.has(key))throw Error("缺少自绘图标配置 "+key);
          edits.set(key,value);
        });
      }
      if (per.newKeys && per.newKeys.length) {
        unexportable.push({ elementId: "(config)", kind: "config", feature: "新增键",
          why: "这些键在原 config.txt 中不存在，本导出器只能改值、不能插行：" + per.newKeys.join("、") });
      }
      per.keyCount = edits.size;
      stats[dir] = per;
      patched.push({ dir: dir, edits: edits, stats: per });
    });

    if (treeDirs.some(function(dir){return input.scenes[dir]?.element("dateSeparator")?.overlayKey;})) {
      notes.push(input.visibility.dateSeparator === false
        ? "已移除日期分隔符贴图，保留月份和日期数字。"
        : "日期分隔符是固定位置的贴图。如需去掉斜杠，请隐藏日期分隔符图层。");
    }
    if (patched.some(p=>p.stats.batteryRing)) notes.push("电量环使用独立的 12 张状态图，包括充电、空电和 10% 至 100% 的十档电量。");
    var seenU = {};
    unexportable = unexportable.filter(function (u) {
      var k = u.elementId + "|" + u.feature;
      if (seenU[k]) return false;
      seenU[k] = true;
      return true;
    });

    /* ---- 字号模式的说明 ------------------------------------------------ */
    if (bakeScale && bakedScaled.length) {
      var byCell = {};
      bakedScaled.forEach(function (b) { byCell[b.cell + " → " + b.scale + "×"] = (byCell[b.cell + " → " + b.scale + "×"] || 0) + 1; });
      notes.push("放大烘焙：把字号（缩放）烘进字形 PNG —— 同一文件夹、同一文件名，只是格子尺寸按倍数取整放大"
        + "（" + Object.keys(byCell).join("、") + "，共 " + bakedScaled.length + " 个元素）。"
        + "固件是按每个字形 PNG 的尺寸排布的，所以格子和布局是一体的：rect 的 W/H 围绕原中心同步放大、"
        + "绝对定位的高低位字形按整组重排（组心不动、互不重叠）、自动对齐时间的「1」步进也按同一倍数放大。"
        + "这三件事都写进了 config.txt。");
    }
    if (input.paintBackground) {
      if(input.backgroundMode==="pattern")notes.push("极简图案按各尺寸独立绘制并替换原背景。");
      else notes.push("设计背景：按每棵树的尺寸渲染成 PNG，写回该树的 background.png（表盘自带的那张 PNG 会按同一个 cover 规则叠在背景之上，"
        + "所以模板自己的底纹/形状不会丢）；background_icon / background_icon_pos 原本为空时会一并写上。"
        + "预览与导出用的是同一段绘制代码，两边一致。");
    }
    if (!bakeScale && scaledInSafeMode.length) {
      notes.push("安全模式：字号缩放不烘焙（格子尺寸不变、布局一点不动），以下元素的放大只留在预览里："
        + scaledInSafeMode.join("、") + "。想让手表和预览一致，请改用「放大烘焙」。");
    }

    return {
      patched: patched, stats: stats, unexportable: unexportable, notes: notes,
      rootAlias: alias, hasCompiledBin: !!input.hasCompiledBin, trees: treeDirs,
      scaleBaked: bakeScale, scaledElements: bakedScaled
    };
  }

  /* ======================================================================
   * Font baking
   * ====================================================================*/

  // Canvas encoders favour speed over size. Recompress the filtered scanlines
  // of large, newly rendered PNGs only. Preserve every pixel and metadata chunk.
  async function compactArtwork(png) {
    if (png.length < 192*1024 || typeof CompressionStream !== "function") return png;
    const view = new DataView(png.buffer,png.byteOffset,png.byteLength);
    let first = 8;
    const idat = 0x49444154;
    while (first+12 <= png.length && view.getUint32(first+4)!==idat)
      first += 12+view.getUint32(first);
    let end = first;
    const parts = [];
    while (end+12 <= png.length && view.getUint32(end+4)===idat) {
      const size = view.getUint32(end);
      parts.push(png.subarray(end+8,end+8+size));
      end += 12+size;
    }
    if (!parts.length || end>png.length) return png;
    try {
      const stream = new Blob(parts).stream()
        .pipeThrough(new DecompressionStream("deflate"))
        .pipeThrough(new CompressionStream("deflate"));
      const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
      const next = first+12+compressed.length;
      if (next>=end) return png;
      const result = new Uint8Array(next+png.length-end);
      const header = new DataView(result.buffer);
      result.set(png.subarray(0,first));
      header.setUint32(first,compressed.length);
      header.setUint32(first+4,idat);
      result.set(compressed,first+8);
      header.setUint32(next-4,crc32(result.subarray(first+4,next-4)));
      result.set(png.subarray(end),next);
      return result;
    } catch { return png; }
  }

  function pngBytesFromCanvas(canvas) {
    // Chromium schedules toBlob at idle time. Hundreds of tiny glyphs would
    // otherwise wait hundreds of frames. Keep large artwork asynchronous.
    if (canvas.width * canvas.height <= 256 * 256) {
      const url = canvas.toDataURL("image/png");
      if (!url.startsWith("data:image/png;base64,")) throw Error("无法编码表盘图标");
      const base64 = url.slice(22);
      if (Uint8Array.fromBase64) return Uint8Array.fromBase64(base64);
      const raw = atob(base64), bytes = new Uint8Array(raw.length);
      for (let i=0; i<bytes.length; i++) bytes[i] = raw.charCodeAt(i);
      return bytes;
    }
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (blob) {
        if (!blob) { reject(new Error("canvas.toBlob 失败")); return; }
        blob.arrayBuffer().then(b=>compactArtwork(new Uint8Array(b))).then(resolve,reject);
      }, "image/png");
    });
  }

  /** The text each glyph file of a folder holds (same addressing the preview uses). */
  function glyphTexts(folder, count) {
    var out = [];
    for (var i = 0; i < count; i++) {
      if (folder.kind === "week") out.push(CW.WEEKDAY_LABELS[i] != null ? CW.WEEKDAY_LABELS[i] : String(i));
      else if (folder.kind === "month") out.push(CW.MONTH_LABELS[(i + 11) % 12] != null ? CW.MONTH_LABELS[(i + 11) % 12] : String(i));
      else out.push(String(i));
    }
    return out;
  }

  function pngDimensions(bytes) {
    if (bytes.length > 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
      return {
        width: ((bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19]) >>> 0,
        height: ((bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23]) >>> 0
      };
    }
    return { width: 0, height: 0 };
  }

  /** Decodes PNG bytes into a drawable bitmap (Blob -> createImageBitmap). */
  async function bitmapFromBytes(bytes) {
    var blob = new Blob([bytes], { type: "image/png" });
    if (typeof createImageBitmap === "function") return await createImageBitmap(blob);
    return await new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error("PNG 解码失败")); };
      img.src = url;
    });
  }

  /**
   * 精灵字形的放大烘焙：**调用渲染器自己的 scaleSpriteCell**，也就是预览绘制时用的
   * 同一段代码 —— 预览与手表看到的才是同一张图（放大一次、之后两边 1:1 绘制）。
   */
  async function bakeScaledSprite(bytes, w, h) {
    var bmp = await bitmapFromBytes(bytes);
    var canvas = CW.scaleSpriteCell(bmp, w, h);
    if (bmp.close) { try { bmp.close(); } catch (e) { /* 忽略 */ } }
    return canvas;
  }

  /** 精灵字体（没有 fontFamily 的）按 scale 放大：同一文件夹、同一文件名，尺寸变大。 */
  async function bakeScaledSpriteGlyphs(element, byName, cellScale) {
    var folder = element.font && element.font.folder;
    if (!folder) return [];
    var out = [];
    for (var i = 0; i < folder.files.length; i++) {
      var f = folder.files[i];
      if (!f.width || !f.height) continue;
      var entry = byName.get(f.path);
      if (!entry) continue;
      var w = Math.round(f.width * cellScale), h = Math.round(f.height * cellScale);
      out.push({ path: f.path, canvas: await bakeScaledSprite(entry.bytes, w, h), w: w, h: h, text: null, cellScale: cellScale });
    }
    return out;
  }

  /**
   * Renders every glyph of `element`'s font folder with `style`, at each file's
   * own cell size — multiplied by `cellScale` when the design scales the font.
   *
   * 字形 PNG 是**同一文件夹、同一文件名**，只是尺寸变大：固件按每个 PNG 的尺寸
   * 排布（见 CorosLink 自己的注释），所以格子放大必须和 rect/位置同步放大，
   * 两件事是一体的 —— 位置/rect 的改动由 studio 在导出前算进 config。
   * Uses the renderer's own text-cell code, so baked art and preview art agree.
   */
  function bakeFontGlyphs(element, style, cellScale) {
    var folder = element.font && element.font.folder;
    if (!folder) return [];
    var s = cellScale && isFinite(cellScale) && cellScale > 0 ? cellScale : 1;
    var texts = glyphTexts(folder, folder.files.length);
    var out = [];
    for (var i = 0; i < folder.files.length; i++) {
      var file = folder.files[i];
      if (!file.width || !file.height) continue;
      var { w, h } = CW.customCellSize(element.font, s, style.nativeCells);
      out.push({
        path: file.path,
        canvas: CW.renderTextCell(texts[i], w, h, style, element.font),
        w: w, h: h, text: texts[i], cellScale: s
      });
    }
    return out;
  }

  /* ======================================================================
   * Build
   * ====================================================================*/

  async function build(input, planObject) {
    var planSpec = planObject || plan(input);
    var index = input.index;
    var byName = new Map();
    index.entries.forEach(function (e) { byName.set(e.name, e); });
    var replacements = new Map();
    // The same immutable glyph canvas can be used for hours and minutes,
    // month and day, or multiple data fields. Only encode it once per build.
    const glyphPNGs = new WeakMap();
    var report = { trees: {}, baked: [], replaced: [], background: [], rootConfigPatched: false, rootConfigSkipped: false };

    /* ---- config edits -------------------------------------------------- */
    planSpec.patched.forEach(function (p) {
      var entry = byName.get(p.dir + "/config.txt");
      if (!entry) return;
      var res = patchConfigBytes(entry.bytes, p.edits);
      replacements.set(entry.name, res.bytes);
      report.trees[p.dir] = {
        changedKeys: res.changed, missingKeys: res.missing, skippedKeys: res.skipped,
        stats: p.stats, bytes: res.bytes.length, originalBytes: entry.bytes.length
      };
    });

    // Update every native frame, never flatten the sample charge into the background.
    for (const p of planSpec.patched) {
      for(const {name,symbol,id,index} of p.stats.symbols||[]){
        const tile=global.DialSymbols.sprite(id,symbol.size,symbol.style,symbol.color,index);
        replacements.set(name,await pngBytesFromCanvas(tile));
      }
      const ring=p.stats.batteryRing;
      if (!ring) continue;
      for (let i=0;i<12;i++) {
        const path=p.dir+"/battery/"+String(i).padStart(2,"0")+".png";
        if (!byName.has(path)) throw Error("缺少电量状态图 "+path);
        const frame=CW.batteryRingFrame(ring.size,i,ring.color);
        replacements.set(path,await pngBytesFromCanvas(frame));
      }
    }

    /* ---- root config: the same key edits, on its own bytes ------------- */
    var rootEdit = new Map();
    if (planSpec.rootAlias) {
      planSpec.patched.forEach(function (p) {
        if (p.dir !== planSpec.rootAlias.dir) return;
        p.edits.forEach(function (v, k) { rootEdit.set(k, v); });
      });
    }
    if (planSpec.rootAlias && rootEdit.size) {
      var rootEntry = byName.get("config.txt");
      if (rootEntry) {
        var rres = patchConfigBytes(rootEntry.bytes, rootEdit);
        replacements.set(rootEntry.name, rres.bytes);
        report.rootConfigPatched = true;
        report.rootApplied = rres.changed;
        report.rootMissing = rres.missing;
        report.rootSkipped = rres.skipped;
      }
    } else if (!planSpec.rootAlias) {
      report.rootConfigSkipped = true;
    }

    /* ---- 设计背景 ------------------------------------------------------- */
    if (input.paintBackground) {
      var bgDirs = planSpec.trees || Object.keys(input.trees);
      for (var bi = 0; bi < bgDirs.length; bi++) {
        var bdir = bgDirs[bi];
        var bPlan = (planSpec.patched || []).filter(function (p) { return p.dir === bdir; })[0];
        var bTarget = bPlan && bPlan.stats && bPlan.stats.backgroundPath;
        var bScene = input.scenes[bdir];
        if (!bTarget || !bScene) continue;
        // 表盘自带的 background.png 叠上去 —— **只在预览真的会画它**的时候（这棵树有 background
        // 元素 = background_icon 键非空）。用户那次 22% 就出在这里：源包是上一次导出的产物
        // （background.png 已是不透明黑），而预览不画它，导出却无条件叠上去 → 包里永远是黑的
        // （他抱怨的"渐变背景不见了"）。这里与预览同一条口径。
        var bcanvas = document.createElement("canvas");
        bcanvas.width = bScene.width; bcanvas.height = bScene.height;
        var bctx = bcanvas.getContext("2d", {willReadFrequently:true});
        input.paintBackground(bctx, bScene.width, bScene.height);
        // 表盘自带的 background.png 按同一个 cover 规则叠上去（预览里它是 background 元素，
        // 画在设计背景之上；这里合成进同一张 PNG，顺序与预览一致）。
        var drawsBgElement = (bScene.elements || []).some(function (e) { return e.kind === "background"; });
        var origBg = drawsBgElement && input.backgroundMode!=="pattern" ? byName.get(bTarget) : null;
        if (origBg) {
          try {
            var bBmp = await bitmapFromBytes(origBg.bytes);
            var bw = bBmp.width || bScene.width, bh = bBmp.height || bScene.height;
            var bk = Math.max(bScene.width / bw, bScene.height / bh);
            const image=input.filterSourceBackground?input.filterSourceBackground(bBmp):bBmp;
            bctx.drawImage(image, (bScene.width - bw * bk) / 2, (bScene.height - bh * bk) / 2, bw * bk, bh * bk);
            if (bBmp.close) { try { bBmp.close(); } catch (e2) { /* 忽略 */ } }
          } catch (e3) { /* 原 PNG 解不开就只用背景 */ }
        }
        const calendar=input.symbols?.[bdir]?.calendar;
        if(calendar)global.DialSymbols.draw(bctx,calendar,"calendar");
        var bgPng = await pngBytesFromCanvas(bcanvas);
        if (bgPng.length) {
          replacements.set(bTarget, bgPng);
          report.background.push({ tree: bdir, path: bTarget, w: bScene.width, h: bScene.height, bytes: bgPng.length });
        }
      }
    }

    // Imported ZIPs can have only an embedded background and no new design
    // layer. Keep unmodified images byte-for-byte, including transparent art.
    if (!input.paintBackground && input.filterSourceBackground) {
      for (const [dir,sc] of Object.entries(input.scenes)) {
        const source=sc.element("background")?.image;
        const path=dir+"/"+String(sc.config.get("background_icon")||"").replace(/\\/g,"/");
        if (!source||!byName.has(path)) continue;
        const filtered=input.filterSourceBackground(source);
        if (filtered===source) continue;
        const png=await pngBytesFromCanvas(filtered);
        replacements.set(path,png);
        report.background.push({tree:dir,path,w:filtered.width,h:filtered.height,bytes:png.length});
      }
    }

    /* ---- font baking --------------------------------------------------- */
    var treeDirs = planSpec.trees || Object.keys(input.trees);
    for (var t = 0; t < treeDirs.length; t++) {
      var dir = treeDirs[t];
      var scene = input.scenes[dir];
      if (!scene) continue;
      if (scene.lowerDown) {
        // Also clear the pixels for readers that resolve the default centre
        // artwork by filename. Keep the dimensions of the shipped assets.
        if (input.visibility.dateSeparator === false && scene.element("dateSeparator")?.overlayKey) {
          var overlay = byName.get(dir + "/icon/cen.png");
          if (overlay) {
            var blank = document.createElement("canvas");
            Object.assign(blank, pngDimensions(overlay.bytes));
            replacements.set(overlay.name, await pngBytesFromCanvas(blank));
          }
        }
        var slotStyle = (input.exportableOverrides || input.styleOverrides || {})["complication:0"];
        var sign = byName.get(dir + "/icon/negative.png");
        if (sign && slotStyle?.fontFamily && (scene.config.get("control_negative_sign_icon") || "").replace(/\\/g, "/") === "icon/negative.png") {
          var signSize = pngDimensions(sign.bytes);
          var dash = CW.controlDash(signSize.width, signSize.height, slotStyle.color);
          replacements.set(sign.name, await pngBytesFromCanvas(dash));
        }
      }
      for (var e = 0; e < scene.elements.length; e++) {
        var el = scene.elements[e];
        // 烘焙只认「可导出子集」（projectExportableOverrides 剔掉的缩放一律不烘）；
        // 账目/安全模式清单仍看原始 overrides（见 plan()）。
        var st = (input.exportableOverrides || input.styleOverrides || {})[el.id] || {};
        var cellScale = input.scaleBake && st.scale && Math.abs(st.scale - 1) > 1e-6 ? Number(st.scale) : 1;
        var baked;
        if (st.fontFamily) baked = bakeFontGlyphs(el, st, cellScale);
        else if (cellScale !== 1) baked = await bakeScaledSpriteGlyphs(el, byName, cellScale);
        else continue;                       // 没字体、没缩放：不重建贴图
        for (var g = 0; g < baked.length; g++) {
          var item = baked[g];
          var png = glyphPNGs.get(item.canvas);
          if (!png) {
            png = await pngBytesFromCanvas(item.canvas);
            glyphPNGs.set(item.canvas, png);
          }
          if (!png.length) continue;
          replacements.set(item.path, png);
          report.baked.push({ tree: dir, elementId: el.id, path: item.path, text: item.text,
                              w: item.w, h: item.h, bytes: png.length });
        }
        // 分开的时分（timeDigit:*) 放大的时候，时与分之间的冒号（colon_icon）也必须跟着
        // 放大：它没有自己的键，尺寸就是那张图标的尺寸 —— 不烘的话 2× 数字旁边它还是 1×。
        if (el.kind === "timeDigit" && cellScale !== 1) {
          var colonVal = String(scene.config.get("colon_icon") || "").trim();
          if (colonVal) {
            var colonPath = dir + "/" + colonVal.replace(/\\/g, "/").replace(/^\.\//, "");
            var colonEntry2 = byName.get(colonPath);
            if (colonEntry2) {
              var cdims = pngDimensions(colonEntry2.bytes);
              if (cdims.width && cdims.height) {
                var ccw = Math.round(cdims.width * cellScale), cch = Math.round(cdims.height * cellScale);
                var ccell = CW.scaleSpriteCell(await bitmapFromBytes(colonEntry2.bytes), ccw, cch);
                var ccb = await pngBytesFromCanvas(ccell);
                if (ccb.length) {
                  replacements.set(colonPath, ccb);
                  report.baked.push({ tree: dir, elementId: el.id, path: colonPath, text: ":",
                                      w: ccw, h: cch, bytes: ccb.length, colon: true });
                }
              }
            }
          }
        }

        // The auto-align time draws ':' from its own icon rather than from a font
        // glyph; bake it too so the exported face stays visually consistent.
        if (el.kind === "autoTime") {
          var colonVal = scene.config.get("autoalign_time_colon_icon");
          if (colonVal) {
            var colonPath = dir + "/" + String(colonVal).replace(/\\/g, "/").replace(/^\.\//, "");
            var colonEntry = byName.get(colonPath);
            if (colonEntry) {
              var dims = pngDimensions(colonEntry.bytes);
              if (dims.width && dims.height) {
                var cw = Math.round(dims.width * cellScale), ch = Math.round(dims.height * cellScale);
                // 有 fontFamily 时把 ":" 按字体画进图标格子；没有时它就是一张精灵图，
                // 必须按 scale 放大那张原图（否则导出的冒号会变成默认字体的字符）。
                var cell = st.fontFamily
                  ? CW.renderTextCell(":", cw, ch, st)
                  : await bakeScaledSprite(colonEntry.bytes, cw, ch);
                var cb = await pngBytesFromCanvas(cell);
                replacements.set(colonPath, cb);
                report.baked.push({ tree: dir, elementId: el.id, path: colonPath, text: ":",
                                    w: cw, h: ch, bytes: cb.length, colon: true });
              }
            }
          }
        }
      }
    }

    // Link uses a complete dial for the root catalogue image and background
    // artwork alone for layout thumbnails. Keep each template's PNG dimensions.
    if (!input.hasCompiledBin && input.previewDir && input.beforeCanvases) {
      var full = input.beforeCanvases[input.previewDir];
      var artwork = new Map();
      for (const entry of index.entries) {
        const match = /^(?:(watchface_\d+x\d+)\/(?:watchface_customize|thmb)|watchface_customize)\.png$/i.exec(entry.name);
        if (!match) continue;
        const {width, height} = pngDimensions(entry.bytes);
        if (!width || !height || width > 4096 || height > 4096) continue;
        const key = [match[1] ? "bg" : "preview", width, height].join("/");
        if (!artwork.has(key)) {
          const cv=document.createElement("canvas");
          cv.width=width;cv.height=height;
          const context=cv.getContext("2d");
          if (match[1]) {
            if (!input.paintBackground || !input.paintBackground(context,width,height)) continue;
          } else {
            if (!full) continue;
            context.imageSmoothingQuality="high";
            context.drawImage(full,0,0,width,height);
          }
          artwork.set(key,await pngBytesFromCanvas(cv));
        }
        replacements.set(entry.name,artwork.get(key));
      }
    }

    /* ---- assemble ------------------------------------------------------ */
    var entries = [];
    const compressed = new WeakMap();
    for (var i = 0; i < index.entries.length; i++) {
      var src = index.entries[i];
      var replacement = replacements.get(src.name);
      if (replacement == null) {
        entries.push({
          rawName: src.rawName, rawNameCentral: src.rawNameCentral,
          flags: src.flags, method: src.method,
          time: src.time, date: src.date, crc32: src.crc32,
          payload: src.rawPayload, uncompressedSize: src.uncompressedSize,
          isDirectory: src.isDirectory
        });
        continue;
      }
      var deflated = null;
      if (src.method === 8) {
        if (!compressed.has(replacement)) compressed.set(replacement,await deflateRaw(replacement));
        deflated = compressed.get(replacement);
      }
      var useDeflate = deflated != null;
      entries.push({
        rawName: src.rawName, rawNameCentral: src.rawNameCentral,
        flags: src.flags, method: useDeflate ? 8 : 0,
        time: src.time, date: src.date, crc32: crc32(replacement),
        payload: useDeflate ? deflated : replacement,
        uncompressedSize: replacement.length, isDirectory: false
      });
      report.replaced.push({ path: src.name, from: src.uncompressedSize, to: replacement.length,
                             method: useDeflate ? "deflate" : "store" });
    }

    var bytes = await writeZip(entries);
    var base = String(input.faceName || "coros-face").replace(/[\\/:*?"<>|\s]+/g, "_").replace(/^_+|_+$/g, "");
    return { bytes: bytes, fileName: (base || "coros-face") + ".zip", report: report, plan: planSpec };
  }

  /* ======================================================================
   * Round-trip verification
   * ====================================================================*/

  function alphaMaskOf(canvas) {
    var ctx = canvas.getContext("2d", { willReadFrequently: true });
    var d = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    var m = new Uint8Array(canvas.width * canvas.height);
    for (var i = 0, p = 0; i < m.length; i++, p += 4) m[i] = d[p + 3] > 100 ? 1 : 0;
    return m;
  }

  /**
   * 逐像素一致率：两个画布 RGBA 完全相同的像素占比。
   * alpha 掩码 IoU 在「有设计背景」时会退化成整张表盘都是墨（两边都是），失去分辨力，
   * 所以导出校验同时给出这个指标 —— 它对元素内容始终灵敏。
   */
  function matchRatioOf(a, b, tol) {
    var da = a.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, a.width, a.height).data;
    var db = b.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, b.width, b.height).data;
    var t = tol == null ? 0 : tol;
    var same = 0, total = Math.min(da.length, db.length) / 4, worst = 0;
    for (var i = 0, p = 0; i < total; i++, p += 4) {
      var d = Math.max(Math.abs(da[p] - db[p]), Math.abs(da[p + 1] - db[p + 1]),
                       Math.abs(da[p + 2] - db[p + 2]), Math.abs(da[p + 3] - db[p + 3]));
      if (d > worst) worst = d;
      if (d <= t) same++;
    }
    return { same: same, total: total, ratio: total ? same / total : 1, worst: worst };
  }

  /**
   * 诊断用差异图：R = alpha(形状)差异、G = 颜色差异，都 ×6 放大。
   * 纯颜色不同 → 一片绿；形状/位置不同 → 红/黄。同时给出统计，供诊断包与表格用。
   */
  function diffCanvasOf(a, b) {
    var w = Math.min(a.width, b.width), h = Math.min(a.height, b.height);
    var da = a.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    var db = b.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    var cv = document.createElement("canvas");
    cv.width = w; cv.height = h;
    var ctx = cv.getContext("2d", { willReadFrequently: true });
    var img = ctx.createImageData(w, h);
    var out = img.data;
    var amp = 6;
    var over8 = 0, over32 = 0, maxColor = 0, maxAlpha = 0, worst = null, worstD = -1;
    for (var i = 0, p = 0; i < w * h; i++, p += 4) {
      var dA = Math.abs(da[p + 3] - db[p + 3]);
      var dC = Math.max(Math.abs(da[p] - db[p]), Math.abs(da[p + 1] - db[p + 1]), Math.abs(da[p + 2] - db[p + 2]));
      var d = Math.max(dA, dC);
      if (d > 8) over8++;
      if (d > 32) over32++;
      if (dA > maxAlpha) maxAlpha = dA;
      if (dC > maxColor) maxColor = dC;
      if (d > worstD) { worstD = d; worst = { x: i % w, y: Math.floor(i / w) }; }
      out[p] = Math.min(255, dA * amp);
      out[p + 1] = Math.min(255, dC * amp);
      out[p + 2] = 0;
      out[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return { canvas: cv, stats: {
      width: w, height: h, pixelsOver8: over8, pixelsOver32: over32,
      over8Fraction: w * h ? over8 / (w * h) : 0,
      maxColorDelta: maxColor, maxAlphaDelta: maxAlpha, worstPixel: worstD,
      worstAt: worst, amplified: amp,
      meaning: "R=形状(alpha)差异，G=颜色差异，都 ×" + amp + " 放大；全黑 = 逐像素相同"
    } };
  }

  /**
   * 带 1px 空间容差的逐像素一致率：某个像素只要在 ±1px 邻域里能找到差 ≤ tol 的对应像素，
   * 就算它一致。换字体/烘焙后的字形边缘会因为重采样差半个像素，这种噪声不该判失败；
   * 结构性错误（元素挪位、少画东西、整块颜色不对）在 1px 邻域里照样找不到对应像素。
   */
  function matchRatioTol(a, b, tol, radius) {
    var w = Math.min(a.width, b.width), h = Math.min(a.height, b.height);
    var da = a.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    var db = b.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    var r = radius == null ? 1 : radius;
    var same = 0;
    for (var y = 0; y < h; y++) {
      for (var x = 0; x < w; x++) {
        var p = (y * w + x) * 4, ok = false;
        for (var dy = -r; dy <= r && !ok; dy++) {
          var yy = y + dy; if (yy < 0 || yy >= h) continue;
          for (var dx = -r; dx <= r; dx++) {
            var xx = x + dx; if (xx < 0 || xx >= w) continue;
            var q = (yy * w + xx) * 4;
            var d = Math.max(Math.abs(da[p] - db[q]), Math.abs(da[p + 1] - db[q + 1]),
                             Math.abs(da[p + 2] - db[q + 2]), Math.abs(da[p + 3] - db[q + 3]));
            if (d <= tol) { ok = true; break; }
          }
        }
        if (ok) same++;
      }
    }
    return { same: same, total: w * h, ratio: w * h ? same / (w * h) : 1 };
  }

  function iouOf(a, b) {
    var both = 0, onlyA = 0, onlyB = 0;
    var n = Math.min(a.length, b.length);
    for (var i = 0; i < n; i++) {
      if (a[i] && b[i]) both++;
      else if (a[i]) onlyA++;
      else if (b[i]) onlyB++;
    }
    var union = both + onlyA + onlyB;
    return { iou: union ? both / union : 1, both: both, onlyOracle: onlyA, onlyRender: onlyB };
  }

  function inkBox(mask, w, box) {
    var x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1, n = 0;
    for (var y = box.y0; y <= box.y1; y++) {
      for (var x = box.x0; x <= box.x1; x++) {
        if (mask[y * w + x]) {
          n++;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    return n ? { x0: x0, y0: y0, x1: x1, y1: y1, count: n } : null;
  }

  /**
   * Re-opens `bytes`, rebuilds every patched tree and compares its render with
   * the pre-export canvas, element by element.
   *
   *   input.beforeCanvases : {dir: canvas}  painted by the studio painter with
   *                                          the full preview overrides
   *   opts.paint(ctx, scene, styleOverrides, visibility) : the studio painter,
   *                        called with EMPTY overrides for the exported scene —
   *                        so anything preview-only legitimately shows up as a
   *                        difference instead of being hidden.
   */
  /* ---------------- 导出前后一致性的判据（唯一出处） ----------------
   * 结论文案、对话框的高亮、toast 全部由这里的数据生成，不再各写一句话 ——
   * 之前出现过"IoU 是 1.0000 却提示 IoU < 0.97"的假话，就是因为文案与判据是两处逻辑。 */
  var VERIFY_GATE = {
    iou: 0.97,          // alpha 掩码 IoU：形状/位置必须一致
    match8: 0.995       // 有设计背景时 alpha 掩码会退化成"整张表都是墨"，必须看逐像素（±8/255）
  };

  function pct(v) { return (v * 100).toFixed(2) + "%"; }

  async function verify(input, bytes, opts) {
    opts = opts || {};
    var pkg = await CW.openZip(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    var out = { trees: [], ok: true, pkg: pkg, images: {}, gate: { iou: VERIFY_GATE.iou, match8: VERIFY_GATE.match8 } };
    var dirs = (input.plan && input.plan.trees) || Object.keys(input.trees);
    for (var i = 0; i < dirs.length; i++) {
      var dir = dirs[i];
      var beforeCanvas = input.beforeCanvases && input.beforeCanvases[dir];
      if (!beforeCanvas) continue;
      var scene = await CW.buildScene(pkg, dir, {complication: input.complication});
      var canvas = document.createElement("canvas");
      canvas.width = beforeCanvas.width;
      canvas.height = beforeCanvas.height;
      var ctx = canvas.getContext("2d", { willReadFrequently: true });
      var s = canvas.width / scene.width;
      ctx.save();
      ctx.scale(s, s);
      if (opts.paint) {
        opts.paint(ctx, scene, {}, {}, s);
      } else {
        scene.draw(ctx, { time: input.time, values: input.values, backdrop: opts.backdrop || null });
      }
      ctx.restore();

      var mA = alphaMaskOf(beforeCanvas);
      var mB = alphaMaskOf(canvas);
      var cmp = iouOf(mA, mB);
      var match = matchRatioOf(beforeCanvas, canvas, 0);
      // 容差 1/255：PNG 编解码与边缘抗锯齿会让个别像素差 1，这不是回归。
      var match1 = matchRatioOf(beforeCanvas, canvas, 1);
      // 容差 8/255：真正的回归（位置/字号/内容错了）一定远超这个量级。
      var match8 = matchRatioOf(beforeCanvas, canvas, 8);
      // 判据用的是"带 1px 空间容差"的那份（见 matchRatioTol）：只对边缘噪声放宽，
      // 不放宽结构性差异 —— 所以旧的 match8 仍然保留在报告里作参考。
      var matchTol = matchRatioTol(beforeCanvas, canvas, 8, 1);
      // 诊断用差异图：R = 形状（alpha）差异，G = 颜色差异，都是 ×6 放大 —— 一眼能分出
      // "形状不一样"还是"只有颜色不一样"。
      var diff = diffCanvasOf(beforeCanvas, canvas);
      var w = canvas.width, h = canvas.height;
      var els = [];
      scene.elements.forEach(function (el) {
        var b = el.bounds;
        if (b.w <= 0 || b.h <= 0) return;
        var pad = 3;
        var box = {
          x0: Math.max(0, Math.floor((b.x - pad) * s) + 1),
          y0: Math.max(0, Math.floor((b.y - pad) * s) + 1),
          x1: Math.min(w - 1, Math.ceil((b.x + b.w + pad) * s) - 1),
          y1: Math.min(h - 1, Math.ceil((b.y + b.h + pad) * s) - 1)
        };
        if (box.x1 <= box.x0 || box.y1 <= box.y0) return;
        var ba = inkBox(mA, w, box);
        var bb = inkBox(mB, w, box);
        var d = null;
        if (ba && bb) {
          d = { dx0: (bb.x0 - ba.x0) / s, dx1: (bb.x1 - ba.x1) / s,
                dy0: (bb.y0 - ba.y0) / s, dy1: (bb.y1 - ba.y1) / s };
        }
        els.push({
          id: el.id, kind: el.kind, before: ba, after: bb, delta: d,
          worst: d ? Math.max(Math.abs(d.dx0), Math.abs(d.dx1), Math.abs(d.dy0), Math.abs(d.dy1)) : null
        });
      });
      var worst = 0, worstEl = null;
      els.forEach(function (e) {
        if (e.worst == null) return;
        if (e.worst > worst) { worst = e.worst; worstEl = e; }
      });
      var missing = [];
      els.forEach(function (e) { if (e.before && !e.after) missing.push(e.id); });

      /* 结构性核对：预览里画得出来的元素，它在导出包里该有的键是不是都非空。
         与像素比对互补 —— 两边"一致地错"（例如清空了月份字体的键，预览与包都没月份）
         像素那条会满分，手表上却什么都画不出来。 */
      var missingKeys = [];
      var designScene = input.scenes && input.scenes[dir];
      var refScene = input.refScenes && input.refScenes[dir];   // 原始模板那一份（无设计改动）
      if (designScene) {
        var designCfg = designScene.config;
        var keysOf = function (el) {
          return [].concat(el.posKeys || [], el.rectKeys || [], el.fontKey ? [el.fontKey] : [],
            (el.valueSource && el.valueSource.kind === "configAsset" && el.visibleKey) ? [el.visibleKey] : []);
        };
        var nonEmpty = function (cfg, k) { var v = cfg.get(k); return v != null && String(v).trim() !== ""; };
        // 基准 = 原始模板里"本来该画得出来"的元素（原始模板的键非空）∪ 设计里画得出来的元素。
        // 用原始模板当基准，才能发现"源包/设计本身已经把键清空了、于是两边一起错"的情况。
        var candidates = [];
        var seen = {};
        (refScene ? refScene.elements : []).forEach(function (el) {
          if (input.visibility[el.id] === false) return;                    // 用户隐藏了：不要求
          var ref = keysOf(el).filter(function (k) { return nonEmpty(refScene.config, k); });
          if (!ref.length) return;                                          // 原始模板里也没有：不是"本该有"
          seen[el.id] = 1;
          candidates.push({ el: el, need: ref });
        });
        designScene.elements.forEach(function (el) {
          if (seen[el.id]) return;
          if (input.visibility[el.id] === false) return;
          if (el.defaultVisible === false && input.visibility[el.id] !== true) return;
          var need = keysOf(el);
          if (need.length) candidates.push({ el: el, need: need });
        });
        candidates.forEach(function (cand) {
          var el = cand.el;
          // 设计里把这个元素的键全清空了 = 有意移除，不要求（避免误报）
          var aliveInDesign = cand.need.some(function (k) { return nonEmpty(designCfg, k); });
          if (!aliveInDesign) return;
          cand.need.forEach(function (k) {
            if (nonEmpty(scene.config, k)) return;
            missingKeys.push({ elementId: el.id, kind: el.kind, key: k,
              what: (el.fontKey === k ? "字体" : /_rect$/.test(k) ? "矩形" : /_pos$/.test(k) ? "位置" : "贴图"),
              inDesign: nonEmpty(designCfg, k) });
          });
        });
      }
      // 判据（口径与之前完全一致，只是显式列出来）：alpha 掩码 IoU ≥ gate.iou；
      // 有设计背景时逐像素一致率（±8/255）≥ gate.match8。
      var needMatch = !!input.paintBackground;
      // 设计背景判据：设计里设了背景（designBgMode ≠ none）→ 这棵树的 background.png 必须被写。
      // build 的 report.background 就是"实际写了哪些树"的唯一凭据（论字节相等也行，但重新编码
      // 后字节必然不同，所以"写了没有"才是稳的口径）。
      var bgWanted = !!(input.designBgMode && input.designBgMode !== "none");
      var bgWritten = ((input.backgroundWrites || []).some(function (b) { return b.tree === dir; }));
      var bgCheck = {
        wanted: bgWanted, written: bgWritten,
        pass: !bgWanted || bgWritten,
        text: !bgWanted ? "设计没有背景（不要求）"
          : bgWritten ? "background.png 已按设计背景重写"
          : "设计里有背景（" + input.designBgMode + "），但这次导出没有重写这棵树的 background.png（"
            + "源包里那张会原样留在表盘上 —— 手表上看到的不是你的设计背景）"
      };
      var crit = [
        { key: "iou", label: "掩码 IoU", value: cmp.iou, threshold: VERIFY_GATE.iou,
          pass: cmp.iou >= VERIFY_GATE.iou,
          note: "墨迹的位置/形状必须一致" },
        { key: "match8", label: "逐像素一致率（±8/255，允许 1px 空间容差）", value: matchTol.ratio,
          threshold: VERIFY_GATE.match8,
          pass: !needMatch || matchTol.ratio >= VERIFY_GATE.match8,
          required: needMatch,
          note: needMatch
            ? "有设计背景：alpha 掩码会退化成“整张表都是墨”，这时只有逐像素才灵敏；1px 容差只为字形边缘的重采样噪声放宽"
            : "无设计背景：alpha 掩码已经够灵敏，本条只作参考、不参与判定" },
        { key: "background", label: "设计背景落进包",
          value: bgCheck.written ? 1 : 0, threshold: 1, pass: bgCheck.pass, required: true,
          text: bgCheck.text, note: "设计里设了背景，产出的每棵树 background.png 就必须体现它；"
            + "「两边一致地黑」不算过 —— 那说明设计背景根本没落进包里" },
        { key: "structure", label: "必需键完整性", value: missingKeys.length, threshold: 0,
          pass: missingKeys.length === 0, required: true,
          text: missingKeys.length
            ? missingKeys.length + " 个元素缺必需键（" + missingKeys.slice(0, 3).map(function (m) {
                return m.elementId + " 缺 " + m.key + "（" + m.what + "）"; }).join("、")
              + (missingKeys.length > 3 ? " 等" : "") + "）"
            : "全部非空",
          note: "预览里画得出来的元素，它在导出配置里的位置/矩形/字体/贴图键都必须非空，否则手表上画不出来" }
      ];
      var pass = crit.every(function (c) { return c.pass; });
      if (!pass) out.ok = false;
      var failed = crit.filter(function (c) { return !c.pass; });
      var okc = crit.filter(function (c) { return c.pass; });
      var fmtVal = function (c) { return c.text || (c.key === "structure" ? (c.value ? c.value + " 个元素缺必需键" : "全部非空") : pct(c.value)); };
      var fmtTh = function (c) { return c.key === "structure" ? "" : " < 阈值 " + pct(c.threshold); };
      var verdict = pass ? "通过"
        : "未通过：" + failed.map(function (c) { return c.label + " " + fmtVal(c) + fmtTh(c); }).join("；")
          + (okc.length ? "（已通过：" + okc.map(function (c) { return c.label + " " + fmtVal(c); }).join("、") + "）" : "");
      out.trees.push({
        dir: dir, iou: cmp.iou, both: cmp.both, onlyBefore: cmp.onlyOracle, onlyAfter: cmp.onlyRender,
        match: match.ratio, match1: match1.ratio, match8: match8.ratio, worstPixel: match8.worst,
        matchSame: match.same, matchTotal: match.total,
        worstElementDelta: worst,
        worstElement: worstEl ? { id: worstEl.id, kind: worstEl.kind, delta: worstEl.delta } : null,
        missingAfter: missing,
        elements: els, pass: pass, criteria: crit, failedKeys: failed.map(function (c) { return c.key; }),
        matchTol: matchTol.ratio, matchTolRadius: 1, missingKeys: missingKeys,
        verdict: verdict, needMatch: needMatch, size: [canvas.width, canvas.height],
        diffStats: diff.stats
      });
      out.images[dir] = { canvas: canvas, before: beforeCanvas, diff: diff.canvas };
    }
    // 总体结论：点名真正没过的那条判据（多判据时把"过了哪些、栽在哪条"都说清楚）
    var bad = out.trees.filter(function (t) { return !t.pass; });
    if (!bad.length) {
      var minIou = Math.min.apply(null, out.trees.map(function (t) { return t.iou; }));
      var minM = Math.min.apply(null, out.trees.filter(t=>t.needMatch).map(t=>t.matchTol));
      out.summary = "✔ 校验通过：全部 " + out.trees.length + " 种尺寸都满足 掩码 IoU ≥ "
        + VERIFY_GATE.iou + "（最低 " + minIou.toFixed(4) + "）"
        + (out.trees.some(function (t) { return t.needMatch; })
            ? " 且 1px 容差内一致率 ±8/255 ≥ " + VERIFY_GATE.match8 + "（最低 " + pct(minM) + "）" : "");
    } else {
      var byKey = {};
      bad.forEach(function (t) {
        t.failedKeys.forEach(function (k) {
          byKey[k] = byKey[k] || { dirs: [], worst: null };
          byKey[k].dirs.push(t.dir);
          var c = t.criteria.filter(function (x) { return x.key === k; })[0];
          if (c && (byKey[k].worst === null || (k === "structure" ? c.value > byKey[k].worst : c.value < byKey[k].worst))) {
            byKey[k].worst = c.value;
          }
        });
      });
      out.failedCriteria = Object.keys(byKey).map(function (k) {
        return { key: k, dirs: byKey[k].dirs, worst: byKey[k].worst,
                 threshold: VERIFY_GATE[k],
                 label: (bad[0].criteria.filter(function (x) { return x.key === k; })[0] || {}).label || k };
      });
      out.summary = "✘ 未通过校验：" + out.failedCriteria.map(function (f) {
        if (f.key === "structure") return f.dirs.length + " 棵树的" + f.label + "不完整（最差 " + f.worst + " 个元素缺必需键）";
        if (f.key === "background") return f.dirs.length + " 棵树的" + f.label + "失败（设计里有背景，但导出没有重写这些树的 background.png）";
        return f.dirs.length + " 棵树的" + f.label + "低于阈值（最差 " + pct(f.worst) + " < " + pct(f.threshold) + "）";
      }).join("；") + "。没栽在的判据：" + (out.trees[0] && out.trees[0].criteria.filter(function (c) {
        return out.trees.every(function (t) { return t.criteria.filter(function (x) { return x.key === c.key; })[0].pass; });
      }).map(function (c) { return c.label + "（最低 " + pct(Math.min.apply(null, out.trees.map(function (t) {
        return t.criteria.filter(function (x) { return x.key === c.key; })[0].value; }))) + "）"; }).join("、") || "无")
        + "。导出包已经生成、可以用；这条只说明导出结果与预览在上面点名的判据上不一致。";
    }
    return out;
  }

  global.CorosFaceExporter = {
    version: "2b",
    plan: plan,
    build: build,
    verify: verify,
    /** 导出前后一致性校验的阈值（唯一出处）：verify() 用它判定，对话框/toast 的文案也由它生成。 */
    VERIFY_GATE: VERIFY_GATE,
    writeZip: writeZip,
    crc32: crc32,
    patchConfigBytes: patchConfigBytes,
    detectRootAlias: detectRootAlias,
    glyphTexts: glyphTexts,
    pngDimensions: pngDimensions,
    deflateRaw: deflateRaw,
    decodeConfig: decodeConfig,
    pairsOfBytes: pairsOfBytes,
    pairsOfText: pairsOfText,
    exportSupport: exportSupport,     // 界面与导出共用同一份"哪些项能写回 config"的判断
  };
})(typeof window !== "undefined" ? window : this);

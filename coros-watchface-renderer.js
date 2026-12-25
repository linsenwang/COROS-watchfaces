/*!
 * coros-watchface-renderer.js
 * ---------------------------------------------------------------------------
 * Dependency-free, browser-only COROS watch-face parser + compositor.
 *
 * Load with a plain <script src="coros-watchface-renderer.js"> from a file://
 * page.  It defines the global `CorosWatchface`.  No Node, no npm, no bundler.
 *
 * The compositor is a port of the COROS firmware compositor as re-implemented
 * in CorosLink (`src/watchfaces/watchfaceStudio.ts`, `drawStudioPreview`).
 * Rules that are non-obvious, or where the shipped official preview image
 * disagrees with CorosLink, are called out in comments marked "ORACLE:".
 *
 * Public API (see README section at the bottom of this file):
 *   CorosWatchface.openZip(arrayBuffer)              -> Promise<Package>
 *   CorosWatchface.buildScene(pkg, dir, opts)        -> Promise<Scene>
 *   CorosWatchface.setElementBounds(scene, id, b)    -> newConfigText
 * ---------------------------------------------------------------------------
 */
(function (global) {
  "use strict";

  var VERSION = "1.0.0";

  /* =========================================================================
   * 1. ZIP reader (central directory)
   * =======================================================================*/

  var EOCD_SIG = 0x06054b50;
  var CEN_SIG = 0x02014b50;
  var LOC_SIG = 0x04034b50;

  /** Decodes ZIP entry names: honour the UTF-8 flag, else try UTF-8, else latin1. */
  function decodeZipName(bytes) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch (err) {
      return new TextDecoder("latin1").decode(bytes);
    }
  }

  function u16(dv, o) {
    return dv.getUint16(o, true);
  }
  function u32(dv, o) {
    return dv.getUint32(o, true);
  }

  /**
   * Parses the ZIP central directory into a list of entries.
   * Handles stored (0) and deflated (8) members; directory entries are dropped
   * by the caller.
   */
  function readCentralDirectory(arrayBuffer) {
    var bytes = new Uint8Array(arrayBuffer);
    var dv = new DataView(arrayBuffer);

    // Locate the End Of Central Directory record by scanning backwards.  The
    // comment field is at most 64 KiB so this window is always sufficient.
    var eocd = -1;
    var scanFrom = Math.max(0, bytes.length - 65557);
    for (var i = bytes.length - 22; i >= scanFrom; i--) {
      if (u32(dv, i) === EOCD_SIG) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error("Not a ZIP file: no end-of-central-directory record.");

    var count = u16(dv, eocd + 10);
    var cdOffset = u32(dv, eocd + 16);

    // Spanned / ZIP64 archives put 0xFFFF / 0xFFFFFFFF sentinels here.  None of
    // the COROS bundles are either, but fail loudly rather than silently.
    if (count === 0xffff || cdOffset === 0xffffffff) {
      throw new Error("ZIP64 archives are not supported by this reader.");
    }

    var entries = [];
    var p = cdOffset;
    for (var n = 0; n < count; n++) {
      if (p + 46 > bytes.length || u32(dv, p) !== CEN_SIG) break;
      var flags = u16(dv, p + 8);
      var method = u16(dv, p + 10);
      var compSize = u32(dv, p + 20);
      var uncompSize = u32(dv, p + 24);
      var nameLen = u16(dv, p + 28);
      var extraLen = u16(dv, p + 30);
      var commentLen = u16(dv, p + 32);
      var localOffset = u32(dv, p + 42);
      var rawName = bytes.subarray(p + 46, p + 46 + nameLen);
      var name = decodeZipName(rawName);

      entries.push({
        name: name,
        flags: flags,
        method: method,
        compSize: compSize,
        uncompSize: uncompSize,
        localOffset: localOffset,
        cdOffset: p,
        // The archive name can be encoded differently in the local header and in
        // the central directory (COROS's ZIP stores GBK locally and UTF-8 in the
        // directory), so keep both byte strings for a faithful rebuild.
        cdNameOffset: p + 46,
        nameLength: nameLen
      });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return { bytes: bytes, dv: dv, entries: entries };
  }

  /** Slices the compressed payload of one entry out of the archive buffer. */
  function entryPayload(zip, entry) {
    var dv = zip.dv;
    var o = entry.localOffset;
    if (u32(dv, o) !== LOC_SIG) throw new Error("Bad local header for " + entry.name);
    var nameLen = u16(dv, o + 26);
    var extraLen = u16(dv, o + 28);
    var start = o + 30 + nameLen + extraLen;
    return zip.bytes.subarray(start, start + entry.compSize);
  }

  /** `deflate-raw` inflate via the platform DecompressionStream. */
  function inflateRaw(payload) {
    if (typeof DecompressionStream !== "function") {
      return Promise.reject(new Error("DecompressionStream is unavailable in this browser."));
    }
    var ds = new DecompressionStream("deflate-raw");
    // Response copies only the view's bytes. Avoid allocating and reading
    // a separate Blob for each of the template's small PNG entries.
    var stream = new Response(payload).body.pipeThrough(ds);
    return new Response(stream).arrayBuffer().then(function (buf) {
      return new Uint8Array(buf);
    });
  }

  function readEntryBytes(zip, entry) {
    var payload = entryPayload(zip, entry);
    if (entry.method === 0) return Promise.resolve(payload.slice());
    if (entry.method === 8) return inflateRaw(payload);
    return Promise.reject(
      new Error("Unsupported ZIP compression method " + entry.method + " for " + entry.name)
    );
  }

  /** Directory entries and OS junk that must never be treated as assets. */
  function isSkippableName(name) {
    if (name.charAt(name.length - 1) === "/") return true;
    var base = name.split("/").pop();
    return base === "Thumbs.db" || base === ".DS_Store" || base === "desktop.ini";
  }

  /* =========================================================================
   * 2. Text decoding
   * =======================================================================*/

  /**
   * COROS config.txt files are GBK-encoded (they contain Chinese comments) with
   * CRLF line endings.  Chrome ships the GBK decoder; fall back gracefully so
   * an ASCII-only config still parses.
   */
  function decodeConfigText(bytes) {
    try {
      return new TextDecoder("gbk").decode(bytes);
    } catch (err) {
      /* fall through */
    }
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch (err) {
      return new TextDecoder("latin1").decode(bytes);
    }
  }

  /* =========================================================================
   * 3. Config parsing (ports parseWatchfaceConfigText / parseConfigPos / parseConfigRect)
   * =======================================================================*/

  var LINE_RE = /^\s*\[([^\]]+)\]\s*=\s*(.*?)\s*$/;

  /** Parses a config body into an ordered Map<key, value>. */
  function parseWatchfaceConfigText(text) {
    var map = new Map();
    var lines = String(text).split(/\r?\n/);
    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(LINE_RE);
      if (m) map.set(m[1], m[2]);
    }
    return map;
  }

  /** Parses `{x,y}`. */
  /**
   * 配置里的颜色值 → CSS 颜色。接受 #rrggbb / #rgb / 0xrrggbb / rrggbb / 十进制；
   * 认不出来（例如某些元素的 *_color 键其实存的是贴图路径）返回 null，宁可不改渲染。
   */
  function normaliseColorValue(raw) {
    var s = String(raw == null ? "" : raw).trim();
    if (!s) return null;
    if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(s)) return s;
    if (/^0x[0-9a-f]{6}$/i.test(s)) return "#" + s.slice(2);
    if (/^[0-9a-f]{6}$/i.test(s)) return "#" + s;
    if (/^\d+$/.test(s)) {
      var n = Number(s);
      if (n >= 0 && n <= 0xffffff) return "#" + ("000000" + n.toString(16)).slice(-6);
    }
    return null;
  }

  function parseConfigPos(value) {
    if (!value) return null;
    var m = /^\{\s*(-?\d+)\s*,\s*(-?\d+)\s*\}$/.exec(value);
    return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
  }

  /** Parses `{x0,y0,x1,y1,...}` — the alignment tail is informational. */
  function parseConfigRect(value) {
    if (!value) return null;
    var m = /^\{\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)/.exec(value);
    return m
      ? { x0: Number(m[1]), y0: Number(m[2]), x1: Number(m[3]), y1: Number(m[4]) }
      : null;
  }

  /* =========================================================================
   * 4. Sprite folder discovery
   *    (ports discoverSpriteAssets / classifySpriteFolder from
   *     electron/corosWatchfaceService.ts)
   * =======================================================================*/

  var SPRITE_FILE_RE = /^(.+)\/(\d{2})\.png$/i;
  var ICON_RE = /^(a\/)?icon\/[^/]+\.png$/i;
  // The polygon folders hold analog hand artwork: `polygon/cen.png` (the fixed
  // centre overlay) plus angle-indexed frames `polygon/{h,m,s}/*.png` including a
  // base hand `h.png`.  `time_hour_icon` / `time_minute_icon` / `time_second_icon`
  // are allowed to name them, so they must be indexed like any other config asset.
  var POLYGON_RE = /^(a\/)?polygon\/(?:[^/]+|[^/]+\/[^/]+)\.png$/i;
  var DIRECT_PNG_RE = /^[^/].*\.png$/i;
  var STATE_FOLDER_NAME_RE = /^(?:battery|weather|cl_battery_icon)$/i;

  /** 12 numbered files => month labels, 10 => digits, 7 => weekday labels. */
  function classifySpriteFolder(indices) {
    function hasRange(count) {
      for (var i = 0; i < count; i++) if (!indices.has(i)) return false;
      return true;
    }
    if (hasRange(12)) return "month";
    if (hasRange(10)) return "digits";
    if (hasRange(7)) return "week";
    return null;
  }

  function normalizeAssetPath(value) {
    return String(value).trim().replace(/\\/g, "/").replace(/^\.\//, "");
  }

  /* =========================================================================
   * 5. Image loading
   * =======================================================================*/

  /** bytes -> ImageBitmap, with an <img>+objectURL fallback. */
  function decodeImage(bytes, mime) {
    var blob = new Blob([bytes], { type: mime || "image/png" });
    if (typeof createImageBitmap === "function") {
      return createImageBitmap(blob).catch(function () {
        return decodeImageElement(blob);
      });
    }
    return decodeImageElement(blob);
  }

  function decodeImageElement(blob) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(blob);
      var img = new Image();
      img.onload = function () {
        resolve(img);
      };
      img.onerror = function () {
        URL.revokeObjectURL(url);
        reject(new Error("Could not decode image."));
      };
      img.src = url;
    });
  }

  function sourceSize(image) {
    return {
      width: image.naturalWidth || image.width || 0,
      height: image.naturalHeight || image.height || 0
    };
  }

  /* =========================================================================
   * 6. Canonical layout tables
   *    (ports WATCHFACE_TIME_PARTS / WATCHFACE_DATE_PARTS /
   *     WATCHFACE_FIXED_METRICS / WATCHFACE_COMPLICATIONS /
   *     CONTROL_STATUS_PREVIEW_DEFINITIONS / WATCHFACE_LAYOUT_GROUPS)
   * =======================================================================*/

  var TIME_PARTS = [
    {
      id: "hours",
      label: "Hours",
      digits: [
        { slot: "high", posKey: "time_hour_high_pos", fontKey: "time_hour_high_font" },
        { slot: "low", posKey: "time_hour_low_pos", fontKey: "time_hour_low_font" }
      ]
    },
    {
      id: "minutes",
      label: "Minutes",
      digits: [
        { slot: "high", posKey: "time_minute_high_pos", fontKey: "time_minute_high_font" },
        { slot: "low", posKey: "time_minute_low_pos", fontKey: "time_minute_low_font" }
      ]
    },
    {
      id: "seconds",
      label: "Seconds",
      digits: [
        { slot: "high", posKey: "time_second_high_pos", fontKey: "time_second_high_font" },
        { slot: "low", posKey: "time_second_low_pos", fontKey: "time_second_low_font" }
      ]
    }
  ];

  var DATE_PARTS = [
    { id: "weekday", rectKey: "english_date_week_rect", fontKey: "english_date_week_font", kind: "week" },
    { id: "dateMonth", rectKey: "english_date_month_rect", fontKey: "english_date_month_font", kind: "digits" },
    { id: "dateDay", rectKey: "english_date_day_rect", fontKey: "english_date_day_font", kind: "digits" }
  ];

  // `maxDigits` and `center` are CorosLink's authored defaults for a metric the
  // template leaves blank (it places them at `center` x face size, sized for
  // `maxDigits` digits).  They are carried here as data so a host can reproduce
  // a CorosLink design instead of guessing a position.
  var FIXED_METRICS = [
    { id: "battery", label: "Battery data", rectKey: "battery_level_rect", fontKey: "battery_level_font", fontColorKey: "battery_level_font_color", controlPrefix: "battery", sampleValue: "82", maxDigits: 3, center: { x: 0.5, y: 0.9 } },
    { id: "heartRate", label: "Heart rate", rectKey: "heartreate_level_rect", fontKey: "heartreate_level_font", controlPrefix: "hr", sampleValue: "96", maxDigits: 3, center: { x: 0.25, y: 0.76 } },
    { id: "steps", label: "Steps", rectKey: "step_rect", fontKey: "step_font", controlPrefix: "step", sampleValue: "8420", maxDigits: 5, center: { x: 0.73, y: 0.76 } },
    { id: "calories", label: "Calories", rectKey: "kcal_rect", fontKey: "kcal_font", controlPrefix: "kcal", sampleValue: "534", maxDigits: 5, center: { x: 0.25, y: 0.86 } },
    {
      id: "exercise", label: "Exercise", rectKey: "exercise_hour_rect", fontKey: "exercise_font",
      controlPrefix: "exercise", sampleValue: "1:24", maxDigits: 4, center: { x: 0.5, y: 0.8 },
      valueParts: [
        { rectKey: "exercise_hour_rect", sampleValue: "1" },
        { rectKey: "exercise_minute_rect", sampleValue: "24" }
      ]
    },
    { id: "elevation", label: "Elevation", rectKey: "elevation_rect", fontKey: "elevation_font", controlPrefix: "elevation", sampleValue: "1284", maxDigits: 5, center: { x: 0.73, y: 0.86 } },
    { id: "temperature", label: "Temperature", rectKey: "temperature_rect", fontKey: "temperature_font", fontColorKey: "temperature_font_color", controlPrefix: "temperature", sampleValue: "18", maxDigits: 3, center: { x: 0.5, y: 0.7 } }
  ];

  var COMPLICATIONS = [
    { id: "heartRate", label: "Heart rate", controlPrefix: "hr", sampleValue: "96" },
    { id: "steps", label: "Steps", controlPrefix: "step", sampleValue: "8420" },
    { id: "calories", label: "Calories", controlPrefix: "kcal", sampleValue: "534" },
    { id: "floors", label: "Floors", controlPrefix: "floor", sampleValue: "12" },
    { id: "elevation", label: "Elevation", controlPrefix: "elevation", sampleValue: "1284" },
    {
      id: "barometer", label: "Barometer", controlPrefix: "barometer", sampleValue: "1013.2",
      valueParts: [
        { rectSuffix: "integer", sampleValue: "1013" },
        { rectSuffix: "decimal", sampleValue: "2" }
      ]
    },
    {
      id: "exercise", label: "Exercise", controlPrefix: "exercise", sampleValue: "1:24",
      valueParts: [
        { rectSuffix: "hour", sampleValue: "1" },
        { rectSuffix: "minute", sampleValue: "24" }
      ]
    },
    {
      id: "sunrise", label: "Sunrise", controlPrefix: "sunrise", sampleValue: "6:30",
      valueParts: [
        { rectSuffix: "hour", sampleValue: "6" },
        { rectSuffix: "minute", sampleValue: "30" }
      ]
    },
    {
      id: "sunset", label: "Sunset", controlPrefix: "sunset", sampleValue: "19:45",
      valueParts: [
        { rectSuffix: "hour", sampleValue: "19" },
        { rectSuffix: "minute", sampleValue: "45" }
      ]
    },
    { id: "battery", label: "Battery", controlPrefix: "battery", sampleValue: "82" },
    { id: "temperature", label: "Temperature", controlPrefix: "temperature", sampleValue: "18" }
  ];

  var CONTROL_STATUS = [
    { group: "bluetoothOff", label: "Bluetooth status (control slot)", configKey: "control_bluetooth_off_icon", positionKey: "control_bluetooth_icon_pos", controlRelative: true },
    { group: "bluetoothOff", label: "Bluetooth status (control slot)", configKey: "control_bluetooth_on_icon", positionKey: "control_bluetooth_icon_pos", controlRelative: true },
    { group: "doNotDisturbOn", label: "Do Not Disturb status (control slot)", configKey: "control_no_disturb_on_icon", positionKey: "control_no_disturb_icon_pos", controlRelative: true },
    { group: "doNotDisturbOn", label: "Do Not Disturb status (control slot)", configKey: "control_no_disturb_off_icon", positionKey: "control_no_disturb_icon_pos", controlRelative: true },
    // Standalone indicators use absolute screen coordinates.
    { group: "bluetoothStatus", label: "Bluetooth indicator", configKey: "bluetooth_off_icon", positionKey: "bluetooth_icon_pos", controlRelative: false },
    { group: "bluetoothStatus", label: "Bluetooth indicator", configKey: "bluetooth_on_icon", positionKey: "bluetooth_icon_pos", controlRelative: false },
    { group: "doNotDisturbStatus", label: "Do Not Disturb indicator", configKey: "no_disturb_on_icon", positionKey: "no_disturb_icon_pos", controlRelative: false },
    { group: "doNotDisturbStatus", label: "Do Not Disturb indicator", configKey: "no_disturb_off_icon", positionKey: "no_disturb_icon_pos", controlRelative: false },
    { group: "touchLockStatus", label: "Touch lock indicator", configKey: "touch_lock_icon", positionKey: "touch_lock_icon_pos", controlRelative: false }
  ];

  /** Config-key -> layout-group table (ported from WATCHFACE_LAYOUT_GROUPS). */
  var LAYOUT_GROUPS = [
    { id: "autoTime", label: "Time", patterns: [/^autoalign_time_rect$/] },
    { id: "hours", label: "Hour digits", patterns: [/^time_hour_(high|low)_pos$/] },
    { id: "minutes", label: "Minute digits", patterns: [/^time_minute_(high|low)_pos$/] },
    { id: "seconds", label: "Seconds", patterns: [/^time_second_(high|low)_pos$/] },
    { id: "analogCenter", label: "Analog center", patterns: [/^time_center_pos$/] },
    { id: "weekday", label: "Weekday", patterns: [/^[a-z_]+_date_week_rect$/] },
    { id: "dateMonth", label: "Date month", patterns: [/^[a-z_]+_date_month_rect$/] },
    { id: "dateDay", label: "Date day", patterns: [/^[a-z_]+_date_day_rect$/] },
    { id: "separators", label: "Time & date separators", patterns: [/^arc_cut_icon_pos$/] },
    { id: "battery", label: "Battery data", patterns: [/^battery_level_rect$/] },
    { id: "batteryIcon", label: "Battery icon", patterns: [/^battery_icon_pos$/] },
    { id: "complication", label: "Selectable metric", patterns: [/^rect_control\d+_pos$/] },
    { id: "heartRate", label: "Heart rate", patterns: [/^heartreate_level_rect$/] },
    { id: "steps", label: "Steps", patterns: [/^step_rect$/] },
    { id: "calories", label: "Calories", patterns: [/^kcal_rect$/] },
    { id: "exercise", label: "Exercise", patterns: [/^exercise_(hour|minute)_rect$/] },
    { id: "elevation", label: "Elevation", patterns: [/^elevation_rect$/] },
    { id: "temperature", label: "Temperature", patterns: [/^temperature_rect$/] }
  ];

  var WEEKDAY_LABELS = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"];
  var MONTH_LABELS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  var MONTH_NUMBERS = ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12"];

  /** COROS weekday sprites are indexed Monday=0 .. Sunday=6. */
  function corosWeekdayIndex(jsDay) {
    return (jsDay + 6) % 7;
  }

  /** Label-month folders are addressed 01=JAN .. 11=NOV with 00 wrapping to DEC. */
  function corosMonthSpriteIndex(calendarMonthIndex) {
    return (((calendarMonthIndex + 1) % 12) + 12) % 12;
  }

  function layoutGroupForConfigKey(key) {
    for (var i = 0; i < LAYOUT_GROUPS.length; i++) {
      var g = LAYOUT_GROUPS[i];
      for (var j = 0; j < g.patterns.length; j++) {
        if (g.patterns[j].test(key)) return g.id;
      }
    }
    var status = CONTROL_STATUS.filter(function (d) {
      return d.positionKey === key;
    })[0];
    return status ? status.group : null;
  }

  // Standard COROS folder: 00 charging, 01 empty, 02..11 ten charge levels.
  // Match the CorosLink preview convention. Thresholds on hardware may vary.
  function batteryPreviewStateIndex(stateCount, values={}) {
    if(stateCount===12){
      if(values.batteryCharging===true)return 0;
      const pct=Number(values.battery??82);
      return 1+Math.floor(Math.min(100,Math.max(0,Number.isFinite(pct)?pct:82))/10);
    }
    return Math.min(8, Math.max(0, stateCount - 1));
  }

  function supportsBatteryRing(scene){
    const cfg=scene.config;
    if(scene.pkg.info.o_template_id!=="260515" || scene.pkg.hasCompiledBin ||
       !scene.element("metric:battery") || !cfg.has("battery_icon_pos") ||
       !cfg.has("battery_icon_dir") || cfg.get("battery_icon_dir") ||
       cfg.get("control_battery_icon_dir") || cfg.get("control_battery_level_font"))return false;
    const folder=scene.spriteFolders.find(f=>f.folder==="battery" && f.kind==="state");
    return folder?.files.length===12 && folder.files.every((f,i)=>
      f.path===scene.dir+"/battery/"+String(i).padStart(2,"0")+".png");
  }

  function batteryRingBox(width,bounds,scale){
    const size=Math.max(12,Math.round(width*.15*Math.min(4,scale||1)));
    return {size,x:Math.round(bounds.x+(bounds.w-size)/2),y:Math.round(bounds.y+(bounds.h-size)/2)};
  }

  const ringFrames=new Map();
  function batteryRingFrame(size,index,color){
    const key=[size,index,color].join("|");
    if(ringFrames.has(key))return ringFrames.get(key);
    const cv=document.createElement("canvas");
    cv.width=cv.height=size;
    const ctx=cv.getContext("2d");
    ctx.scale(size,size);
    ctx.lineWidth=.073;
    ctx.lineCap="round";
    const arc=(start,end,ink)=>{
      ctx.beginPath();ctx.arc(.5,.5,.45,start,end);ctx.strokeStyle=ink;ctx.stroke();
    };
    const top=-Math.PI/2, turn=Math.PI*2;
    if(index===0){
      arc(top+.32,top+turn-.32,color);
      ctx.fillStyle=color;
      ctx.fill(new Path2D("M.53 0H.46L.41 .12H.48L.46 .22L.59 .075H.51Z"));
    }else{
      arc(top,top+turn,"#51545C");
      if(index>1)arc(top,top+turn*(index-1)/10,index<=2?"#FF504B":index===3?"#FFB22D":color);
    }
    return cacheGlyph(ringFrames,key,cv,64);
  }

  /* =========================================================================
   * 7. Package / resolution description
   * =======================================================================*/

  var RESOLUTION_DIR_RE = /^watchface_(\d+)x(\d+)$/i;

  function describeTrees(entries) {
    var trees = [];
    entries.forEach(function (value, path) {
      var parts = path.split("/");
      if (parts.length < 2) return;
      var m = RESOLUTION_DIR_RE.exec(parts[0]);
      if (!m) return;
      var dir = parts[0];
      var tree = trees.filter(function (t) {
        return t.dir === dir;
      })[0];
      if (!tree) {
        tree = { dir: dir, width: Number(m[1]), height: Number(m[2]), paths: [] };
        trees.push(tree);
      }
      tree.paths.push(path);
    });
    trees.forEach(function (t) {
      t.paths.sort();
    });
    trees.sort(function (a, b) {
      return a.width - b.width || a.dir.localeCompare(b.dir);
    });
    return trees;
  }

  /* =========================================================================
   * 8. Value sources — data, never hardcoded per layer id
   * =======================================================================*/

  function defaultTime() {
    var d = new Date();
    return {
      year: d.getFullYear(),
      hour: d.getHours(),
      minute: d.getMinutes(),
      second: d.getSeconds(),
      weekdayIndex: corosWeekdayIndex(d.getDay()),
      month: d.getMonth() + 1,
      day: d.getDate()
    };
  }

  function normalizeTime(time) {
    var base = defaultTime();
    if (!time) return base;
    var out = {
      year: time.year != null ? time.year : base.year,
      hour: time.hour != null ? time.hour : base.hour,
      minute: time.minute != null ? time.minute : base.minute,
      second: time.second != null ? time.second : base.second,
      month: time.month != null ? time.month : base.month,
      day: time.day != null ? time.day : base.day
    };
    out.weekdayIndex =
      time.weekdayIndex != null
        ? ((time.weekdayIndex % 7) + 7) % 7
        : Math.round(
            corosWeekdayIndex(new Date(out.year, out.month - 1, out.day).getDay())
          );
    out.hour = ((out.hour % 24) + 24) % 24;
    out.minute = ((out.minute % 60) + 60) % 60;
    out.second = ((out.second % 60) + 60) % 60;
    out.month = Math.min(12, Math.max(1, out.month));
    out.day = Math.min(31, Math.max(1, out.day));
    return out;
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  /**
   * Turns a `valueSource` descriptor plus the current time/values into the
   * display string.  Everything here is data so the editor can re-bind an
   * element to a different metric without touching draw code.
   */
  function resolveValueString(source, time, values) {
    if (!source) return "";
    var v = values || {};
    switch (source.kind) {
      case "time": {
        var t =
          source.part === "hours" ? pad2(time.hour)
          : source.part === "minutes" ? pad2(time.minute)
          : source.part === "seconds" ? pad2(time.second)
          : source.part === "year" ? String(time.year)
          : pad2(time.hour) + pad2(time.minute);
        return source.slot === "high" ? t.charAt(0) : source.slot === "low" ? t.charAt(1) : t;
      }
      case "date":
        return source.part === "month" ? pad2(time.month) : pad2(time.day);
      case "weekday":
        return WEEKDAY_LABELS[time.weekdayIndex] || "DAY";
      case "monthLabel":
        return MONTH_LABELS[time.month - 1] || "JAN";
      case "metric": {
        var explicit = v[source.metric];
        if (explicit != null) return String(explicit);
        var def = FIXED_METRICS.filter(function (m) {
          return m.id === source.metric;
        })[0];
        var comp = COMPLICATIONS.filter(function (c) {
          return c.id === source.metric;
        })[0];
        if (def) return def.sampleValue;
        if (comp) return comp.sampleValue;
        return "";
      }
      case "complication": {
        var definition = COMPLICATIONS.filter(function (c) {
          return c.id === source.id;
        })[0];
        var sample = definition ? definition.sampleValue : "";
        // `values.complication` is the generic override; `values.<id>` targets
        // one complication.  Multi-part values (barometer "1013.2", exercise
        // "1:24") are split on their non-digit runs.
        var overrideText =
          v[source.id] != null ? String(v[source.id])
          : v.complication != null ? String(v.complication)
          : null;
        var parts = source.parts && source.parts.length ? source.parts : null;
        if (overrideText != null) {
          if (parts && parts.length > 1) {
            var chunks = overrideText.match(/\d+/g) || [];
            return chunks[source.part] != null ? chunks[source.part] : overrideText;
          }
          return overrideText;
        }
        if (parts && parts.length > 1 && parts[source.part] != null) {
          return parts[source.part];
        }
        return sample;
      }
      case "static":
        return source.text || "";
      default:
        return "";
    }
  }

  /* =========================================================================
   * 9. Text cell rendering (font style path)
   *    Mirrors CorosLink renderDigitSprite: fit the text into the glyph box.
   * =======================================================================*/

  function quoteFontFamily(family) {
    if (!family) return "sans-serif";
    return /^[a-zA-Z][a-zA-Z0-9 _-]*$/.test(family) ? JSON.stringify(family) : family;
  }

  function normalizeFontWeight(weight) {
    var rounded = Math.round((weight == null ? 400 : weight) / 100) * 100;
    return Math.max(100, Math.min(900, rounded));
  }

  function setCanvasLetterSpacing(ctx, px) {
    if ("letterSpacing" in ctx) {
      try {
        ctx.letterSpacing = px + "px";
      } catch (err) {
        /* older engines ignore it */
      }
    }
  }

  function clampTracking(spacing) {
    return Math.max(-0.35, Math.min(0.25, spacing || 0));
  }

  // Use a single em size and baseline for the entire alphabet. Measuring the
  // current character alone makes narrow digits and short weekday names jump.
  var textCellCache = new Map(), metricCache = new Map();
  function cacheGlyph(cache, key, item, limit) {
    if (cache.size >= limit) cache.delete(cache.keys().next().value);
    cache.set(key, item);
    return item;
  }
  function textMetrics(ctx, prefix, family, tracking, text) {
    var alphabet = /^[0-9]$/.test(text) || WEEKDAY_LABELS.includes(text) || MONTH_LABELS.includes(text);
    var key = [prefix, family, tracking, alphabet ? "calendar" : text].join("|");
    if (metricCache.has(key)) return metricCache.get(key);
    ctx.font = prefix + "256px " + family;
    setCanvasLetterSpacing(ctx, 256 * tracking);
    var ascent = 0, descent = 0, advance = 0, glyphs = new Map();
    var chars = alphabet ? Array.from(new Set("0123456789"+WEEKDAY_LABELS.join("")+MONTH_LABELS.join(""))) : [text];
    chars.forEach(function (ch) {
      var m = ctx.measureText(ch);
      var left = m.actualBoundingBoxLeft || 0;
      var right = m.actualBoundingBoxRight || m.width;
      ascent = Math.max(ascent, m.actualBoundingBoxAscent || 0);
      descent = Math.max(descent, m.actualBoundingBoxDescent || 0);
      if (!alphabet || /[0-9]/.test(ch)) advance = Math.max(advance, left + right);
      glyphs.set(ch, { offset: (left - right) / 2, width: left + right });
    });
    return cacheGlyph(metricCache, key, { ascent, descent, advance, glyphs }, 64);
  }

  // A template can reuse the same bitmap at 240, 260 and 280. Custom type
  // uses a common design cell, with one rounding step at the target size.
  function customCellSize(font, scale, nativeCells) {
    // Auto-aligned layouts use the native grid for advances and colon sizing.
    var ref = nativeCells || font.autoAligned ? font.folder.files[0] : font.designCell || font.folder.files[0];
    return { w: Math.max(1, Math.round(ref.width * scale)), h: Math.max(1, Math.round(ref.height * scale)) };
  }

  // One sprite is reused for both dashes in a missing control value.
  function controlDash(w, h, color) {
    var canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    var ctx = canvas.getContext("2d");
    var thickness = Math.max(2, Math.round(h * .15));
    var inset = Math.max(1, Math.round(w * .12));
    ctx.fillStyle = color || "#FFFFFF";
    ctx.fillRect(inset, Math.floor((h - thickness) / 2), w - 2 * inset, thickness);
    return canvas;
  }

  // Centre lines on an 800 x 1000 grid. The insets keep the outside bounds
  // stable as the pen weight changes. A single atlas serves all four digits.
  const blockDigits = [
    "M122 122H678V878H122Z",
    "M268 122H532V878",
    "M122 122H678V500H122V878H678",
    "M122 122H678V878H122M265 500H678",
    "M122 122V532H678M678 122V878",
    "M678 122H122V500H678V878H122",
    "M678 122H122V878H678V500H122",
    "M122 122H678V420L365 878",
    "M122 122H678V878H122ZM122 500H678",
    "M678 500H122V122H678V878H122"
  ];
  const softDigits = [
    "M400 122C210 122 122 214 122 422V578C122 786 210 878 400 878S678 786 678 578V422C678 214 590 122 400 122Z",
    "M260 263L515 122V878",
    "M133 304C163 184 263 122 405 122C579 122 670 212 670 341C670 444 624 507 513 590L122 878H678",
    "M139 246C183 164 285 122 403 122C560 122 652 189 652 312C652 432 552 487 386 487C568 487 678 540 678 670C678 803 569 878 396 878C257 878 163 825 122 733",
    "M567 878V122H498L122 622H678",
    "M636 122H183L143 479C207 425 297 397 404 397C574 397 678 489 678 634C678 783 569 878 396 878C261 878 167 833 122 745",
    "M558 132C524 124 491 122 444 122C222 122 122 275 122 551C122 774 231 878 408 878C573 878 678 797 678 665C678 528 572 450 416 450C250 450 122 525 122 663",
    "M122 122H678L291 878",
    "M400 493C223 493 150 414 150 307C150 189 253 122 400 122S650 189 650 307C650 414 577 493 400 493C205 493 122 568 122 683C122 805 231 878 400 878S678 805 678 683C678 568 595 493 400 493Z",
    "M242 868C276 876 309 878 356 878C578 878 678 725 678 449C678 226 569 122 392 122C227 122 122 203 122 335C122 472 228 550 384 550C550 550 678 475 678 337"
  ];
  const racingDigits = [
    "M400 122Q122 122 122 335V665Q122 878 400 878T678 665V335Q678 122 400 122Z",
    "M154 285L458 122H515V980",
    "M122 366V320Q122 122 400 122T678 320V350Q678 420 563 500L122 810V878H784",
    "M122 337Q122 122 400 122T678 310Q678 497 400 497H310H400Q678 497 678 688Q678 878 400 878T122 652",
    "M536 982V122H474L122 596V643H784",
    "M750 122H149V478Q260 429 418 429Q678 429 678 651T400 878Q122 878 122 679",
    softDigits[6],
    "M16 122H678V195L254 956",
    softDigits[8],softDigits[9]
  ];
  // Filled outlines use a design space of 800 x 1000 with even-odd counters.
  // The high-contrast face has tapered joins and ball terminals; the sports
  // face uses a much smaller aperture and flat cuts on the baseline.
  const didoneDigits = [
    "M400 0C637 0 794 194 794 500S637 1000 400 1000 6 806 6 500 163 0 400 0ZM400 21C315 21 292 180 292 500S315 979 400 979 508 820 508 500 485 21 400 21Z",
    "M117 209Q296 125 375 12H591V855Q591 964 719 971V988H139V971Q309 967 309 855V165Q227 207 117 231Z",
    "M28 385C33 149 177 0 421 0 647 0 771 123 771 301 771 545 468 622 145 745H780L756 989H28V780C267 611 478 472 478 261C478 156 421 100 308 100 175 100 84 197 48 385Z",
    "M55 321C62 112 212 0 426 0 626 0 765 93 765 239 765 369 646 444 483 463 676 473 792 560 792 709 792 902 610 1000 363 1000 136 1000 22 875 22 747 22 657 78 601 163 601 243 601 297 655 297 729 297 828 220 866 134 851 175 930 245 968 339 968 447 968 500 866 500 714 500 556 430 485 239 485V462C410 442 487 391 487 247 487 139 422 81 324 81 190 81 108 166 76 321Z",
    "M13 691L481 12H685V673H790V776H685V989H416V776H13ZM66 673H416V166Z",
    "M110 12H755L719 230H112L89 451C153 388 246 348 389 348 630 348 783 469 783 667 783 876 599 1000 367 1000 152 1000 31 883 31 752 31 673 86 617 165 617 245 617 296 672 296 745 296 832 224 881 140 858 176 933 245 972 339 972 441 972 495 880 495 694 495 516 431 423 285 423 205 423 127 456 76 510L50 507Z",
    "M723 0C428 72 317 262 298 547 323 444 385 378 525 378 695 378 786 503 786 668 786 886 624 1000 398 1000 140 1000 10 805 10 565 10 222 310 0 723 0ZM392 429C323 429 294 549 294 687 294 891 327 979 399 979 474 979 510 892 510 688 510 522 475 429 392 429Z",
    "M23 12H778V62C547 372 470 681 474 989H146C157 676 381 465 610 251H128Q64 251 34 343H13Z",
    "M239 480C88 416 48 332 48 238 48 92 193 0 415 0 636 0 746 112 746 224 746 333 669 402 562 440 713 512 785 589 785 718 785 902 617 1000 388 1000 155 1000 14 899 14 754 14 630 103 542 239 480ZM526 423C578 393 602 325 602 230 602 94 535 23 415 23 316 23 245 64 245 146 245 244 314 319 526 423ZM270 497C202 546 174 611 174 751 174 899 252 976 395 976 506 976 575 914 575 825 575 695 439 595 270 497Z",
    "M77 1000C372 928 483 738 502 453 477 556 415 622 275 622 105 622 14 497 14 332 14 114 176 0 402 0 660 0 790 195 790 435 790 778 490 1000 77 1000ZM408 571C477 571 506 451 506 313 506 109 473 21 401 21 326 21 290 108 290 312 290 478 325 571 408 571Z"
  ];
  const trackDigits = [
    "M400 0C665 0 794 191 794 500S665 1000 400 1000 6 809 6 500 135 0 400 0ZM400 237C327 237 305 328 305 500S327 763 400 763 495 672 495 500 473 237 400 237Z",
    "M119 14H613V986H310V241H119Z",
    "M26 369C26 128 168 0 407 0 651 0 778 138 778 337 778 483 718 563 570 690L503 748H770V986H23V791L375 463C450 392 477 353 477 302 477 254 448 225 397 225 340 225 313 265 313 369Z",
    "M37 314C45 104 182 0 410 0 627 0 763 98 763 272 763 374 700 449 614 477 724 501 784 587 784 706 784 883 638 1000 394 1000 160 1000 15 890 15 663H304Q310 775 402 775 487 775 487 687 487 595 375 595H295V387H380Q470 387 470 301 470 222 397 222 320 222 319 314Z",
    "M3 594L361 14H689V573H791V791H689V986H411V791H3ZM255 573H421V291Z",
    "M74 14H735V241H300L291 369Q353 321 464 321C650 321 781 444 781 645 781 877 637 1000 396 1000 178 1000 28 888 17 693H310Q319 783 399 783 491 783 491 656 491 543 401 543 337 543 314 594H29Z",
    "M667 14L418 357C600 307 784 434 784 637 784 863 624 1000 397 1000 164 1000 12 852 12 641 12 493 77 380 166 247L328 14ZM398 541C335 541 298 584 298 665S335 781 398 781 500 743 500 665 462 541 398 541Z",
    "M33 14H780V220L438 986H105L456 251H33Z",
    "M400 0C622 0 759 107 759 279Q759 399 649 469 785 540 785 704C785 893 625 1000 400 1000S15 893 15 704Q15 540 151 469 41 399 41 279C41 107 178 0 400 0ZM400 204C343 204 316 238 316 301S343 397 400 397 484 364 484 301 457 204 400 204ZM400 582C334 582 301 620 301 689S334 796 400 796 499 758 499 689 466 582 400 582Z",
    "M133 986L382 643C200 693 16 566 16 363 16 137 176 0 403 0 636 0 788 148 788 359 788 507 723 620 634 753L472 986ZM402 459C465 459 502 416 502 335S465 219 402 219 300 257 300 335 338 459 402 459Z"
  ];
  const bevelDigits = [
    "M290 122H566L678 234V710L510 878H234L122 766V290ZM140 676L660 324",
    "M173 256L370 122H485V878M160 878H704",
    "M122 283V235L235 122H570L678 230V368L544 502H258L122 638V878H678",
    "M122 122H678V355L534 499 678 643V770L570 878H122M255 499H534",
    "M122 122V454L210 542H678M549 122V878",
    "M678 122H122V493H565L678 606V770L570 878H122",
    "M598 122H310L122 310V763L237 878H573L678 773V589L573 484H143",
    "M122 122H678V331L284 878",
    "M240 122H560L678 240V386L563 500 678 614V760L560 878H240L122 760V614L237 500 122 386V240ZM237 500H563",
    "M202 878H490L678 690V237L563 122H227L122 227V411L227 516H657"
  ];
  const posterDigits = [
    "M400 0C660 0 789 169 789 500S660 1000 400 1000 11 831 11 500 140 0 400 0ZM400 195C285 195 261 320 261 500S285 805 400 805 539 680 539 500 515 195 400 195Z",
    "M90 185L377 16H599V984H345V273L90 420Z",
    "M28 344C28 116 183 0 407 0 621 0 766 118 766 319 766 456 700 534 579 632L399 772H771V983H27V795L384 484C474 406 508 370 508 304Q508 196 398 196 276 196 276 344Z",
    trackDigits[3],trackDigits[4],trackDigits[5],trackDigits[6],trackDigits[7],trackDigits[8],trackDigits[9]
  ];
  const capsuleDigits = [
    "M400 122Q122 122 122 340V660Q122 878 400 878T678 660V340Q678 122 400 122Z",
    "M222 122H490V878",
    "M122 122H493Q678 122 678 310T493 500H307Q122 500 122 690V878H678",
    "M122 122H480Q678 122 678 311T480 500H296M480 500Q678 500 678 689T480 878H122",
    "M122 122V315Q122 506 314 506H678M678 122V878",
    "M678 122H122V500H487Q678 500 678 689T487 878H122",
    "M678 122H332Q122 122 122 339V692Q122 878 310 878H496Q678 878 678 689T496 500H122",
    "M122 122H678V347Q678 510 540 606L176 878",
    "M310 500Q122 500 122 310T310 122H490Q678 122 678 310T490 500H310Q122 500 122 689T310 878H490Q678 878 678 689T490 500",
    "M122 878H468Q678 878 678 661V308Q678 122 490 122H304Q122 122 122 311T304 500H678"
  ];
  const dialFonts = {
    ...global.DialSeries?.fonts,
    "工坊胶囊":{paths:capsuleDigits,x:.84,y:.64},
    "工坊拼片":{paths:posterDigits,x:.93,y:.63,filled:true,mosaic:true},
    "工坊墨韵":{paths:didoneDigits,x:.91,y:.62,filled:true,fine:true},
    "工坊飞驰":{paths:trackDigits,x:.86,y:.65,filled:true},
    "工坊铅印":{paths:posterDigits,x:.88,y:.62,filled:true},
    "工坊棱角":{paths:bevelDigits,x:.91,y:.62},
    "工坊方圆":{paths:blockDigits,x:.89,y:.62},
    "工坊柔圆":{paths:softDigits,x:.78,y:.63},
    "工坊竞速":{paths:racingDigits,x:.64,y:.71,flat:true},
    "工坊轮廓":{paths:blockDigits,x:.89,y:.62,hollow:true}
  };
  function paintDialDigit(ctx, face, digit, w, h, style) {
    if(face.paint)return face.paint(ctx,digit,w,h,style,face.small);
    const weight=normalizeFontWeight(style.fontWeight);
    const stroke=72+(weight-300)*(face.paths===softDigits ? .30 : .34);
    const shape=new Path2D(face.paths[digit]);
    ctx.save();
    ctx.translate(w/2,h/2);
    const slant=style.fontStyle==="italic" ? .11 : 0;
    if(face.filled){
      ctx.transform((face.x-slant)*w/800,0,-slant*w/1000,face.y*h/1000,0,0);
      ctx.translate(-400,-500);
      ctx.fillStyle=ctx.strokeStyle=style.color||"#ffffff";
      if(face.outline&&!face.small){
        ctx.lineWidth=face.outline+(weight-700)*.05;
        ctx.lineJoin="round";
        ctx.stroke(shape);
        ctx.restore();
        return;
      }
      ctx.fill(shape,"evenodd");
      // Keep hairlines intact on a 240 px screen, including at lighter weights.
      const adjustment=face.fine ? (weight-700)*.035+(face.small?46:14) : (weight-700)*.24;
      if(adjustment){
        ctx.lineWidth=Math.abs(adjustment);
        ctx.lineJoin="round";
        if(adjustment<0)ctx.globalCompositeOperation="destination-out";
        ctx.stroke(shape);
      }
      if(face.mosaic&&!face.small){
        // The watch tints one bitmap per number. Alpha gives each plane a
        // separate tone without baking a fixed time or a second colour.
        ctx.globalCompositeOperation="destination-out";
        ctx.globalAlpha=.36;
        ctx.fill(new Path2D("M-50 -50H850V288L-50 714Z"));
        ctx.globalAlpha=.29;
        ctx.fillRect(400,-50,500,1100);
      }
      ctx.restore();
      return;
    }
    ctx.transform((face.x-slant)*w/(556+stroke),0,-slant*w/(756+stroke),face.y*h/(756+stroke),0,0);
    ctx.translate(-400,-500);
    ctx.strokeStyle=style.color||"#ffffff";
    ctx.lineCap=face.flat?"butt":"round";ctx.lineJoin=face.flat?"bevel":"round";ctx.lineWidth=stroke;
    ctx.stroke(shape);
    if(face.hollow){
      ctx.globalCompositeOperation="destination-out";
      ctx.lineWidth=stroke*.68;
      ctx.stroke(shape);
    }
    ctx.restore();
  }

  // Native weekday sprites are complete three-letter words. Draw them on the
  // same grid as the figures, with extra room at tight joins on M, W and R.
  const dayLetters={
    M:"M122 878V122L400 510 678 122V878",
    O:blockDigits[0], N:"M122 878V122L678 878V122",
    T:"M122 122H678M400 122V878", U:"M122 122V878H678V122",
    E:"M678 122H122V878H678M122 500H552",
    W:"M122 122V878L400 550 678 878V122",
    D:"M122 122H510L678 286V714L510 878H122Z",
    H:"M122 122V878M678 122V878M122 500H678",
    F:"M122 878V122H678M122 500H550",
    R:"M122 878V122H678V500H122M374 500L678 878",
    I:"M400 122V878M208 122H592M208 878H592",
    S:blockDigits[5], A:"M122 878V122H678V878M122 526H678"
  };
  function paintSmallDialText(ctx,face,text,w,h,style){
    const step=w/text.length;
    // Fine double strokes merge at 240 px. Keep the same silhouette in solid ink.
    const small={...face,x:.86,y:.64,small:true,hollow:false};
    if(text.length===1){
      const fontWeight=Math.max(500,Math.min(700,style.fontWeight||600));
      paintDialDigit(ctx,small,Number(text),w,h,{...style,fontWeight});
      return;
    }
    if(face.filled){
      const serif=face.fine;
      ctx.font=(style.fontStyle==="italic"||face.italicWeek?"italic ":"")+"bold 128px "+(serif?"Georgia,serif":"Arial,sans-serif");
      ctx.fillStyle=style.color||"#ffffff";
      const m=ctx.measureText(text);
      const width=m.actualBoundingBoxLeft+m.actualBoundingBoxRight;
      ctx.translate(w*.03,h*.18);
      ctx.scale(w*.94/width,h*.64/(m.actualBoundingBoxAscent+m.actualBoundingBoxDescent));
      ctx.fillText(text,m.actualBoundingBoxLeft,m.actualBoundingBoxAscent);
      return;
    }
    const letters={...small,paths:dayLetters};
    const weight=Math.min(600,style.fontWeight||600);
    for(const ch of text){
      paintDialDigit(ctx,letters,ch,step,h,{...style,fontWeight:weight});
      ctx.translate(step,0);
    }
  }

  // Fixed slots cannot kern adjacent digits on the watch. A wider foot
  // keeps the 1 on the same optical grid as 0–9 without widening its stem.
  const tabularSarasa = "Sarasa Mono SC · 等宽";
  function drawTabularOne(ctx, width, height, style) {
    const weight = normalizeFontWeight(style.fontWeight);
    const stem = .045 + (weight - 100) * .00018;
    // The stem and foot share the same axis at every weight and resolution.
    const right = stem/2, left = -right, foot = .26;
    const slant = style.fontStyle === "italic" ? .12 : 0;
    ctx.save();
    const cap = Math.min(.666*height, 1.2*width);
    // Retain the previous foot's optical centre, aligned to the pixel grid.
    ctx.translate(width/2 + Math.round(.009*cap), height/2);
    ctx.transform(cap,0,-slant*cap,cap,0,0);
    ctx.beginPath();
    ctx.moveTo(-foot,.5);
    ctx.lineTo(-foot,.5-stem*.89);
    ctx.lineTo(left,.5-stem*.89);
    ctx.lineTo(left,-.5+stem*1.18);
    ctx.lineTo(-.17,-.30+stem*.69);
    ctx.lineTo(-.25,-.30);
    ctx.lineTo(left,-.50);
    ctx.lineTo(right,-.50);
    ctx.lineTo(right,.5-stem*.89);
    ctx.lineTo(foot,.5-stem*.89);
    ctx.lineTo(foot,.5);
    ctx.closePath();
    ctx.fillStyle=style.color||"#ffffff";
    ctx.fill();
    ctx.restore();
  }

  function makeTextCell(text, width, height, style, font) {
    var w = Math.max(1, Math.round(width)), h = Math.max(1, Math.round(height));
    var tabular = style.fontFamily === tabularSarasa;
    var family = quoteFontFamily(tabular ? "Sarasa Mono SC" : style.fontFamily);
    var color = style.color || "#ffffff";
    var prefix = (style.fontStyle === "italic" ? "italic " : "normal ") + normalizeFontWeight(style.fontWeight) + " ";
    var tracking = clampTracking(style.letterSpacing);
    var density = Math.max(1, Math.min(8, Math.ceil(style.screenDensity || 1), Math.floor(1280/Math.max(w,h))));
    var inkH = font?.autoAligned ? Math.min(h,font.designCell.height*(style.scale||1)) : h;
    var inkW = font?.fixedTime ? .70 : .88;
    var key = [text, w, h, style.fontFamily, color, prefix, tracking, density, inkH, inkW].join("|");
    if (textCellCache.has(key)) return textCellCache.get(key);

    var canvas = document.createElement("canvas");
    canvas.width = w * density;
    canvas.height = h * density;
    var ctx = canvas.getContext("2d");
    if (font?.fixedTime && tabular && text==="1") {
      ctx.scale(density,density);
      drawTabularOne(ctx,w,h,style);
      return cacheGlyph(textCellCache,key,canvas,128);
    }
    if (Object.hasOwn(dialFonts,style.fontFamily) && (/^[0-9]$/.test(text)||WEEKDAY_LABELS.includes(text))) {
      ctx.scale(density,density);
      const face=dialFonts[style.fontFamily];
      if(font?.fixedTime)paintDialDigit(ctx,face,Number(text),w,h,style);
      else paintSmallDialText(ctx,face,text,w,h,style);
      return cacheGlyph(textCellCache,key,canvas,128);
    }
    var line = textMetrics(ctx, prefix, family, tracking, text);
    var letters = line.glyphs.has(text) ? [text] : Array.from(text);
    var step = w / letters.length;
    var factor = Math.min(0.68 * inkH / Math.max(1, line.ascent + line.descent),
                          inkW * step / Math.max(1, line.advance));
    // Supersample tiny bitmap cells. The editor can render at screen density
    // while PNG export and its verification always use the exact native grid.
    var aa = canvas.height < 96 ? 4 : 1;
    var surface = canvas;
    if (aa > 1) {
      surface = document.createElement("canvas");
      surface.width = canvas.width * aa;
      surface.height = canvas.height * aa;
    }
    var pen = surface.getContext("2d");
    pen.scale(aa * density, aa * density);
    pen.font = prefix + (factor * 256) + "px " + family;
    setCanvasLetterSpacing(pen, factor * 256 * tracking);
    pen.textBaseline = "alphabetic";
    pen.textRendering = "geometricPrecision";
    pen.fillStyle = color;
    letters.forEach(function(ch,i){
      var glyph = line.glyphs.get(ch);
      pen.save();
      pen.translate((i + .5)*step, h / 2 + (line.ascent - line.descent)*factor/2);
      // Wide calendar letters have the same cap height and pitch as the numbers.
      // Sarasa Mono SC ends at Bold. Reserve space for the extra weight
      // even on a full-width W.
      var stroke = (tabular || style.fontFamily === "Sarasa Mono SC") && style.fontWeight >= 800
        ? factor * 256 * (style.fontWeight >= 900 ? .06 : .04) : 0;
      pen.scale(Math.min(1, .94*step/Math.max(.01, glyph.width*factor + stroke)), 1);
      if (stroke) {
        pen.lineWidth = stroke;
        pen.lineJoin = "round";
        pen.strokeStyle = color;
        pen.strokeText(ch, glyph.offset * factor, 0);
      }
      pen.fillText(ch, glyph.offset * factor, 0);
      pen.restore();
    });
    if (aa > 1) {
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(surface, 0, 0, canvas.width, canvas.height);
    }
    return cacheGlyph(textCellCache, key, canvas, 128);
  }

  /**
   * 精灵字形按 scale 放大：**导出器烘焙字形 PNG 时用的是同一段代码**，所以预览看到的
   * 那张图就是写进压缩包的那张（放大一次、之后两边都 1:1 绘制）——和 fontFamily 走
   * makeTextCell 是同一个道理。结果按 (图, 尺寸) 缓存。
   */
  var spriteCellCache = new WeakMap();
  function scaleSpriteCell(image, w, h) {
    var cw = Math.max(1, Math.round(w)), ch = Math.max(1, Math.round(h));
    var bySize = spriteCellCache.get(image);
    if (!bySize) { bySize = {}; spriteCellCache.set(image, bySize); }
    var key = cw + "x" + ch;
    if (bySize[key]) return bySize[key];
    var canvas = document.createElement("canvas");
    canvas.width = cw; canvas.height = ch;
    var ctx = canvas.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(image, 0, 0, cw, ch);
    bySize[key] = canvas;
    return canvas;
  }

  var overlayCache = new WeakMap();
  function overlayInk(image) {
    if (overlayCache.has(image)) return overlayCache.get(image);
    var {width,height} = sourceSize(image);
    var cv = document.createElement("canvas");
    cv.width = width;
    cv.height = height;
    var ctx = cv.getContext("2d");
    ctx.drawImage(image, 0, 0);
    var data = ctx.getImageData(0,0,width,height).data;
    var x = width, y = height, right = 0, bottom = 0;
    for (var i=3; i<data.length; i+=4) {
      if (!data[i]) continue;
      var px = (i>>2)%width, py = Math.floor((i>>2)/width);
      x=Math.min(x,px); y=Math.min(y,py);
      right=Math.max(right,px+1); bottom=Math.max(bottom,py+1);
    }
    var box = {width,height,x,y,w:Math.max(0,right-x),h:Math.max(0,bottom-y)};
    overlayCache.set(image,box);
    return box;
  }

  /**
   * Measures the ink box of the `/` separator so the element can be sized by
   * ink height rather than by em size (which is font dependent).  The
   * ascent/descent pair is also returned so the caller can centre the *ink*
   * rather than the em box (they differ for `/` in most faces).
   */
  function measureSlashInk(family, fontPx, glyph) {
    glyph = glyph || "/";
    var cacheKey = "slashInk|" + family + "|" + fontPx + "|" + glyph;
    var cached = textCellCache.get(cacheKey);
    if (cached) return cached;
    var canvas = document.createElement("canvas");
    canvas.width = 8;
    canvas.height = 8;
    var ctx = canvas.getContext("2d");
    ctx.font = "400 " + fontPx + "px " + quoteFontFamily(family);
    var m = ctx.measureText(glyph);
    var ascent = m.actualBoundingBoxAscent || 0;
    var descent = m.actualBoundingBoxDescent || 0;
    var left = Number.isFinite(m.actualBoundingBoxLeft) ? m.actualBoundingBoxLeft : 0;
    var right = Number.isFinite(m.actualBoundingBoxRight) ? m.actualBoundingBoxRight : m.width;
    var out = {
      ascent: ascent,
      descent: descent,
      width: Math.max(1, left + right),
      height: Math.max(1, ascent + descent)
    };
    textCellCache.set(cacheKey, out);
    return out;
  }

  /* =========================================================================
   * 10. Scene
   * =======================================================================*/

  function Scene(options) {
    this.width = options.width;
    this.height = options.height;
    this.dir = options.dir;
    this.elements = options.elements;
    this.configText = options.configText;
    this.config = options.config;
    this.aodConfigText = options.aodConfigText || null;
    this.aodConfig = options.aodConfig || new Map();
    this.spriteFolders = options.spriteFolders;
    this.icons = options.icons;
    this.pkg = options.pkg;
    this._elementById = new Map();
    var self = this;
    this.elements.forEach(function (el) {
      self._elementById.set(el.id, el);
    });
  }

  Scene.prototype.element = function (id) {
    return this._elementById.get(id) || null;
  };

  Scene.prototype.listByKind = function (kind) {
    return this.elements.filter(function (el) {
      return el.kind === kind;
    });
  };

  /**
   * Absolutely-positioned glyph runs: the high/low digits of one time part are
   * four/five separate {x,y} elements whose spacing is authored at 1x.  Growing
   * each glyph about its own cell centre (style.scale) would leave the 1x
   * spacing in place and the digits would overlap ("0" and "8" on top of each
   * other).  So a part is laid out **as a group**: the group's own centre stays
   * put and every member's offset from it is multiplied by the scale — the same
   * thing the auto-aligned run already does inside one rect.
   *
   * Returns {partId: {x, y}} group centres, or null when nothing is scaled.
   */
  /**
   * 元素属于哪一串。分组口径：**整串**一组 —— 时分四个字形 + 它们中间的冒号一起绕
   * "整串中心"展开，而不是每对各绕各的（否则时分之间的空隙会按 (scale-1)×间隙 塌掉，
   * 2× 时直接重叠、冒号也被数字压住）。秒（如果存在）自成一组，因为它不在这一串里。
   * 界面几何（paintedRect / 拖动反解）与绘制共用这一处判断。
   */
  function runKeyOf(el) {
    if (!el) return null;
    if (el.kind === "timeSeparator") return /complication/i.test(el.id) ? null : "timeRun";
    if (el.kind === "timeDigit") {
      return (el.partId === "hours" || el.partId === "minutes") ? "timeRun" : ("part:" + el.partId);
    }
    return null;
  }

  function scaledGlyphGroups(elements, styleOverrides) {
    var scaled = {}, groupScale = {};
    for (var i = 0; i < elements.length; i++) {
      var el = elements[i];
      var key = runKeyOf(el);
      if (!key) continue;
      var st = styleOverrides[el.id] || {};
      if (!st.fontFamily && (st.scale == null || Math.abs(st.scale - 1) < 1e-6)) continue;
      scaled[key] = true;
      // 组里放大倍数：冒号自己没有 scale，要继承整串的倍数（位置与尺寸都跟着）
      if (groupScale[key] == null) groupScale[key] = Number(st.scale);
    }
    var groups = null;
    Object.keys(scaled).forEach(function (key) {
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, n = 0;
      for (var j = 0; j < elements.length; j++) {
        var other = elements[j];
        if (runKeyOf(other) !== key) continue;
        var b = other.bounds;
        minX = Math.min(minX, b.x); minY = Math.min(minY, b.y);
        maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h);
        n++;
      }
      if (!n) return;
      if (!groups) groups = {};
      groups[key] = { x: (minX + maxX) / 2, y: (minY + maxY) / 2, scale: groupScale[key] || 1 };
    });
    return groups;
  }

  /**
   * How far one member of a scaled glyph group has to be pushed so the group
   * grows about its own centre.
   *
   * A timeDigit draws its glyph **anchored at the element's own top-left**, with
   * the cell size multiplied by the scale (see the timeDigit draw).  To put the
   * scaled cell's centre where it belongs — groupCentre + (cellCentre -
   * groupCentre) * scale — the translate therefore has to be based on that
   * anchor, not on the element box centre:
   *
   *   wantedTopLeft = groupCentre - cellW*scale/2 + (boxCentre - groupCentre)*scale
   *   drawnTopLeft  = bounds.x
   *   shift         = (groupCentre - bounds.x) * (1 - scale)
   *
   * Hosts that paint element-by-element (the studio) call this with the map from
   * `fixedGlyphGroups`; `scene.draw` does the same internally.
   */
  function glyphGroupShift(el, groups, styleOverrides) {
    var none = { x: 0, y: 0 };
    if (!groups || !el || !el.bounds) return none;
    // 时分中间的冒号：位置在它自己的 draw 里按"画出来的"时分字形算（和导出的推导一致），
    // 所以不参与整体平移（整串包围盒里仍然算它一份）。
    if (el.kind === "timeSeparator" && !/complication/i.test(el.id)) return none;
    var key = runKeyOf(el);
    if (!key) return none;
    var g = groups[key];
    if (!g) return none;
    var raw = (styleOverrides || {})[el.id] || {};
    var s = raw.scale == null ? (g.scale == null ? 1 : Number(g.scale)) : Number(raw.scale);
    if (raw.fontFamily && el.kind === "timeDigit" && el.font && s > 0) {
      var cell = customCellSize(el.font, s, raw.nativeCells), b = el.bounds;
      return {
        x: Math.round(g.x + (b.x + b.w / 2 - g.x) * s - cell.w / 2) - b.x,
        y: Math.round(g.y + (b.y + b.h / 2 - g.y) * s - cell.h / 2) - b.y
      };
    }
    if (!isFinite(s) || Math.abs(s - 1) < 1e-6) return none;
    var k = 1 - s;
    // 取整：导出写回 config 的 {x,y} 是整数（formatPos 会 round），预览必须落在同一
    // 个整数像素上，否则放大后的字会差 0.5px、笔画边缘对不上。
    return { x: Math.round((g.x - el.bounds.x) * k), y: Math.round((g.y - el.bounds.y) * k) };
  }

  /**
   * 时分之间那个冒号**画出来**的矩形。位置 = "画出来的"时个位右缘 与 分十位左缘 的中点，
   * 尺寸 = 自身格子 × 整串倍数 —— 预览的 draw、导出侧推出同一个中点、界面的选框，
   * 三处共用这一份推导。
   */
  function timeColonRect(el, elements, groups, styleOverrides) {
    var b = el.bounds, ov = styleOverrides || {};
    var key = runKeyOf(el);
    var grp = groups && key ? groups[key] : null;
    var raw = ov[el.id] || {};
    var k = raw.scale == null ? ((grp && grp.scale) || 1) : Number(raw.scale);
    if (!isFinite(k) || k <= 0) k = 1;
    var w = b.w * k, h = b.h * k;
    var hl = null, mh = null;
    (elements || []).forEach(function (e) {
      if (e.kind !== "timeDigit") return;
      if (e.partId === "hours" && e.slot === "low") hl = e;
      if (e.partId === "minutes" && e.slot === "high") mh = e;
    });
    if (!hl || !mh || !groups) return { x: b.x, y: b.y, w: w, h: h };
    var a = paintedRect(hl, groups, ov, elements), m = paintedRect(mh, groups, ov, elements);
    var cx = (a.x + a.w + m.x) / 2;
    var cy = ((a.y + a.h / 2) + (m.y + m.h / 2)) / 2;
    return { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w: w, h: h };
  }

  /**
   * 元素在画布上**实际画出来**的矩形 —— 界面上的选框 / 手柄 / 命中 / 拖动 / 读数全部读
   * 它，是界面几何的唯一口径；写回 config 的真值仍然是 `el.bounds`。
   *
   *   有 *_pos 键的（时/分/秒字形、图标…）：以 bounds 左上角为锚点，尺寸 × 元素自身的
   *     scale（没有就继承整串倍数），再加整串位移；
   *   有 *_rect 键的（数值/日期/控件槽/自动对齐时间…）：导出侧本来就是「W/H × scale、
   *     中心不动」重写 rect，预览也把格子居中放大 —— 同一个中心、同一份尺寸。
   *
   * 没有任何 scale 时它与 `el.bounds` 完全相等（1× 的行为一字不改）。
   */
  function paintedRect(el, groups, styleOverrides, elements) {
    if (!el || !el.bounds) return null;
    var ov = styleOverrides || {};
    if (el.kind === "timeSeparator" && !/complication/i.test(el.id)) return timeColonRect(el, elements, groups, ov);
    var b = el.bounds;
    var key = runKeyOf(el);
    var grp = key && groups ? groups[key] : null;
    var raw = ov[el.id] || {};
    var s = raw.scale == null ? ((grp && grp.scale) || 1) : Number(raw.scale);
    if (!isFinite(s) || s <= 0) s = 1;
    if ((el.rectKeys || []).length) {
      var cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      return { x: cx - (b.w * s) / 2, y: cy - (b.h * s) / 2, w: b.w * s, h: b.h * s };
    }
    var sh = key && groups ? glyphGroupShift(el, groups, ov) : null;
    var cell = raw.fontFamily && el.kind === "timeDigit" && el.font ? customCellSize(el.font, s, raw.nativeCells) : null;
    return { x: b.x + (sh ? sh.x : 0), y: b.y + (sh ? sh.y : 0), w: cell ? cell.w : b.w * s, h: cell ? cell.h : b.h * s };
  }

  /** 一份 {id: 画出来的矩形} + 分组表：选框、手柄、命中、框选、吸附、对齐、约束共用。 */
  function paintRects(scene, styleOverrides) {
    var ov = styleOverrides || {};
    var elements = scene && scene.elements ? scene.elements : null;
    var groups = elements ? scaledGlyphGroups(elements, ov) : null;
    var rects = {};
    if (elements) elements.forEach(function (el) { rects[el.id] = paintedRect(el, groups, ov, elements); });
    return { groups: groups, rects: rects };
  }

  /**
   * `els` 整体平移 t 之后，锚点元素（els[0]）画出来的位置相对移动了多少。
   * 临时改 bounds 试算，试完立刻还原 —— 用的是同一套分组/位移，不另写一份公式。
   */
  function paintMeasure(els, anchor, elements, styleOverrides, t, fromBounds) {
    var saved = els.map(function (el) {
      var from = fromBounds && fromBounds.get ? fromBounds.get(el.id) : null;
      return { el: el, x: el.bounds.x, y: el.bounds.y,
               bx: from ? from.x : el.bounds.x, by: from ? from.y : el.bounds.y };
    });
    saved.forEach(function (s) { s.el.bounds.x = s.bx + t.x; s.el.bounds.y = s.by + t.y; });
    var out;
    try {
      var sh = glyphGroupShift(anchor, scaledGlyphGroups(elements, styleOverrides), styleOverrides);
      out = { x: t.x + (sh ? sh.x : 0), y: t.y + (sh ? sh.y : 0) };
    } finally {
      saved.forEach(function (s) { s.el.bounds.x = s.x; s.el.bounds.y = s.y; });
    }
    return out;
  }

  /**
   * 反解：想让 `els` 这一组元素**画出来**的矩形整体移动 want（以 els[0] 为准），bounds 要
   * 一起平移多少 —— 界面拖动/缩放的唯一反解。必须按"整个选区一起动"来解：整串一起动时
   * 组心跟着动，位移几乎不变（斜率 1）；只拖一个字形 / 组里还有不跟着动的成员（时分之间的
   * 冒号就是）时组心只走一部分，bounds 加 Δ 画面上就走不准，必须靠这个反解补回来。
   * `fromBounds`（Map: elementId -> {x,y}）是本次手势的起点：拖动过程中 bounds 已经在动，
   * 不给起点就会把"增量"当成基准、逐帧累积漂移。1× / 不在组里时退化成直接加 want。
   */
  function boundsDeltaForPaintedMove(scene, els, want, styleOverrides, fromBounds) {
    var ov = styleOverrides || {};
    var elements = scene && scene.elements ? scene.elements : null;
    var anchor = els && els[0];
    if (!anchor || !elements || !runKeyOf(anchor)) return { x: want.x, y: want.y };
    var base = paintMeasure(els, anchor, elements, ov, { x: 0, y: 0 }, fromBounds);
    var delta = function (t) {
      var m = paintMeasure(els, anchor, elements, ov, t, fromBounds);
      return { x: m.x - base.x, y: m.y - base.y };
    };
    // 位移随 bounds 增量线性变化（取整之外），先用斜率做一步 Newton，再迭代收掉取整误差
    var probe = delta({ x: 8, y: 8 });
    var kx = probe.x / 8, ky = probe.y / 8;
    if (!isFinite(kx) || Math.abs(kx) < 1e-6) kx = 1;
    if (!isFinite(ky) || Math.abs(ky) < 1e-6) ky = 1;
    var t = { x: want.x / kx, y: want.y / ky };
    for (var i = 0; i < 8; i++) {
      var got = delta(t);
      var ex = want.x - got.x, ey = want.y - got.y;
      if (Math.abs(ex) < 0.01 && Math.abs(ey) < 0.01) break;
      t.x += ex / kx; t.y += ey / ky;
    }
    return t;
  }

  /**
   * 反解：想让一个元素**画出来**的矩形变成 target，bounds 该写什么（位置按上面的整体反解，
   * 尺寸 = target 尺寸 ÷ scale）。界面 W/H 输入框、对齐、分布、约束后的回写都用它。
   */
  function boundsForPaintedRect(scene, el, target, styleOverrides) {
    var ov = styleOverrides || {};
    var elements = scene && scene.elements ? scene.elements : null;
    var key = runKeyOf(el);
    var groups = elements ? scaledGlyphGroups(elements, ov) : null;
    var grp = key && groups ? groups[key] : null;
    var raw = ov[el.id] || {};
    var s = raw.scale == null ? ((grp && grp.scale) || 1) : Number(raw.scale);
    if (!isFinite(s) || s <= 0) s = 1;
    var w = target.w / s, h = target.h / s;
    if ((el.rectKeys || []).length) {
      // rect 类：导出按「中心不动」放大，反解同样保中心
      return { x: target.x + target.w / 2 - w / 2, y: target.y + target.h / 2 - h / 2, w: w, h: h };
    }
    if (!elements) return { x: target.x, y: target.y, w: w, h: h };
    var p0 = paintedRect(el, groups, ov, elements) || el.bounds;
    var t = boundsDeltaForPaintedMove(scene, [el], { x: target.x - p0.x, y: target.y - p0.y }, ov);
    return { x: el.bounds.x + t.x, y: el.bounds.y + t.y, w: w, h: h };
  }

  /**
   * Draws the whole face.  `opts.time` may be a plain object
   * {hour, minute, second, weekdayIndex, month, day, year}; anything omitted
   * falls back to the current clock.  `opts.values` overrides metric samples.
   */
  Scene.prototype.draw = function (ctx, opts) {
    opts = opts || {};
    var time = normalizeTime(opts.time);
    var state = {
      time: time,
      values: opts.values || {},
      styleOverrides: opts.styleOverrides || {},
      visibility: opts.visibility || {},
      showHidden: !!opts.showHidden,
      hiddenAlpha: opts.hiddenAlpha == null ? 0.25 : opts.hiddenAlpha,
      scale: opts.scale || 1,
      images: this.images,
      scene: this
    };
    var groups = scaledGlyphGroups(this.elements, state.styleOverrides);
    state.glyphGroups = groups;        // 元素自己的 draw 也要能拿到（例如冒号要跟着整串放大）
    if (opts.backdrop != null) {
      ctx.save();
      if (typeof opts.backdrop === "string") {
        ctx.fillStyle = opts.backdrop;
        ctx.fillRect(0, 0, this.width, this.height);
      } else {
        ctx.drawImage(opts.backdrop, 0, 0, this.width, this.height);
      }
      ctx.restore();
    }
    for (var i = 0; i < this.elements.length; i++) {
      var el = this.elements[i];
      var override = state.visibility[el.id];
      // Elements that the firmware only paints in a specific state (Bluetooth
      // off, Do Not Disturb on, ...) are emitted for the editor but start
      // hidden so a default render matches the official previews.
      var visible =
        override === true ? true
        : override === false ? false
        : el.defaultVisible !== false;
      if (!visible && !state.showHidden) continue;
      ctx.save();
      if (!visible) ctx.globalAlpha *= state.hiddenAlpha;
      if (groups) {
        // 整串一起放大：位置从整串中心往外推，字形再绕自己的格心放大。
        var shift = glyphGroupShift(el, groups, state.styleOverrides);
        if (shift.x || shift.y) ctx.translate(shift.x, shift.y);
      }
      el.draw(ctx, state);
      ctx.restore();
    }
  };

  /**
   * Topmost element under the point; smaller boxes win inside a parent box.
   * Pass the same `visibility` map you draw with so hidden elements (status
   * icons the firmware only shows in one state) are not hit.
   */
  Scene.prototype.hitTest = function (x, y, visibility, styleOverrides) {
    // 命中判定也走"画出来的矩形"：放大后的字形画在哪，点哪就该选中它（1× 时与 bounds 相同）
    var pr = paintRects(this, styleOverrides);
    var rect = function (el) { return pr.rects[el.id] || el.bounds; };
    var hits = this.elements.filter(function (el) {
      var override = visibility ? visibility[el.id] : undefined;
      var visible =
        override === true ? true
        : override === false ? false
        : el.defaultVisible !== false;
      if (!visible) return false;
      var b = rect(el);
      return b.w > 0 && b.h > 0 && x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h;
    });
    hits.sort(function (a, b) {
      return rect(a).w * rect(a).h - rect(b).w * rect(b).h;
    });
    return hits[0] || null;
  };

  /** Produces a new configText with one element's geometry rewritten. */
  Scene.prototype.patchConfig = function (elementId, bounds) {
    var el = this.element(elementId);
    if (!el) return this.configText;
    return patchConfigText(this.configText, el, bounds, this);
  };

  Scene.prototype.backgroundImage = function () {
    var bgel = this.element("background");
    return bgel ? bgel.image : null;
  };

  /* =========================================================================
   * 11. Config text patch — textual, preserving comments / order / CRLF
   * =======================================================================*/

  var KEY_LINE_RE = /^(\s*\[)([^\]]+)(\]\s*=\s*)(.*)$/;

  function formatPos(x, y) {
    return "{" + Math.round(x) + "," + Math.round(y) + "}";
  }

  function formatRect(rect, tail) {
    var suffix = tail ? "," + tail : "";
    return "{" + Math.round(rect.x0) + "," + Math.round(rect.y0) + "," +
      Math.round(rect.x1) + "," + Math.round(rect.y1) + suffix + "}";
  }

  /**
   * Rewrites just the value of each key that element `el` is backed by, leaving
   * whitespace, comments, key order and line endings untouched.
   */
  function patchConfigText(text, el, bounds, scene) {
    var updates = new Map();

    if (el.rectKeys && el.rectKeys.length) {
      var rect = {
        x0: bounds.x + (el.rectOrigin ? el.rectOrigin.x : 0),
        y0: bounds.y + (el.rectOrigin ? el.rectOrigin.y : 0),
        x1: bounds.x + bounds.w + (el.rectOrigin ? el.rectOrigin.x : 0),
        y1: bounds.y + bounds.h + (el.rectOrigin ? el.rectOrigin.y : 0)
      };
      el.rectKeys.forEach(function (key) {
        updates.set(key, { rect: rect });
      });
    }
    if (el.posKeys && el.posKeys.length) {
      var pos = {
        x: bounds.x + (el.posOrigin ? el.posOrigin.x : 0),
        y: bounds.y + (el.posOrigin ? el.posOrigin.y : 0)
      };
      el.posKeys.forEach(function (key) {
        updates.set(key, { pos: pos });
      });
    }
    if (updates.size === 0) return text;

    var lines = String(text).split(/(\r\n|\n|\r)/);
    for (var i = 0; i < lines.length; i++) {
      var m = KEY_LINE_RE.exec(lines[i]);
      if (!m) continue;
      var key = m[2].trim();
      var update = updates.get(key);
      if (!update) continue;
      var value = m[4];
      if (update.pos) {
        lines[i] = m[1] + m[2] + m[3] + formatPos(update.pos.x, update.pos.y);
      } else if (update.rect) {
        // Preserve the alignment tail (e.g. `hcenter|vcenter`) verbatim.
        var tailMatch = /\{([^}]*)\}/.exec(value);
        var tail = "";
        if (tailMatch) {
          var parts = tailMatch[1].split(",");
          if (parts.length > 4) tail = parts.slice(4).join(",").trim();
        }
        lines[i] = m[1] + m[2] + m[3] + formatRect(update.rect, tail);
      }
    }
    return lines.join("");
  }

  /* =========================================================================
   * 12. Scene builder
   * =======================================================================*/

  /** Builds the glyph source descriptor for a font-folder name. */
  function findSpriteFolder(resolution, folderName) {
    if (!folderName) return null;
    var normalized = normalizeAssetPath(folderName);
    return (
      resolution.spriteFolders.filter(function (f) {
        return f.folder === normalized;
      })[0] || null
    );
  }

  function directConfigSprite(resolution, configKey) {
    var value = resolution.config.get(configKey);
    if (!value) return null;
    var normalized = normalizeAssetPath(value);
    if (!normalized) return null;
    var path = resolution.dir + "/" + normalized;
    return (
      resolution.icons.filter(function (i) {
        return i.path === path;
      })[0] || null
    );
  }

  /** True when firmware lays out the complete HH:MM value inside one rect. */
  function hasAutoAlignedTime(resolution) {
    var fmt = (resolution.config.get("watchface_time_format") || "").trim();
    return (
      fmt === "1" &&
      parseConfigRect(resolution.config.get("autoalign_time_rect")) !== null &&
      !!(resolution.config.get("autoalign_time_font") || "").trim()
    );
  }

  function controlOriginPos(config) {
    var key = null;
    config.forEach(function (value, k) {
      if (key === null && /^rect_control\d+_pos$/.test(k)) key = k;
    });
    return parseConfigPos(key ? config.get(key) : null) || { x: 0, y: 0 };
  }

  /** Every element gets a stable, human-meaningful id. */
  function elementId(kind, suffix) {
    return suffix ? kind + ":" + suffix : kind;
  }

  /**
   * @param {Package} pkg
   * @param {string} dir  a `package.resolutions[].dir`
   * @param {object} opts
   *   autoTimeLayout   'fit' (default, matches the official preview images) or
   *                    'natural' (CorosLink's literal behaviour)
   *   controlIconLayout 'abut' (default, matches the official preview images) or
   *                    'config' (CorosLink's literal behaviour)
   *   spriteState      index into `battery`-like state folders
   *   dateSlash        draw the synthesised `/` between month and day (default true)
   */
  function buildScene(pkg, dir, opts) {
    opts = opts || {};
    var resolution = pkg.resolutions.filter(function (r) {
      return r.dir === dir;
    })[0];
    if (!resolution) throw new Error("Unknown resolution tree: " + dir);

    // An editor keeps the config *text* as the source of truth, so allow the
    // caller to hand in an edited body without touching the package.
    if (opts.configText != null) {
      resolution = Object.assign({}, resolution, {
        configText: opts.configText,
        config: parseWatchfaceConfigText(opts.configText)
      });
    }
    var config = resolution.config;
    var W = resolution.width;
    var H = resolution.height;

    var autoTimeLayout = opts.autoTimeLayout || "fit";
    var controlIconLayout = opts.controlIconLayout || "abut";
    var centerIcon = (config.get("time_center_polygon_icon1") || "").replace(/\\/g, "/");
    // A LOWER DOWN variant may use native rotating hands. Its first overlay
    // remains the date slash, while the second overlay holds the hand pivot.
    var lowerDown = pkg.info.o_template_id === "260515" &&
      (!centerIcon || centerIcon === "icon/cen.png" ||
        !["time_hour_icon","time_minute_icon","time_second_icon"].some(function(k){return config.get(k);}));
    var drawDateSlash = opts.dateSlash !== false && (!lowerDown || !!centerIcon);

    // Load every sprite + icon image for this tree once.  Elements afterwards
    // draw synchronously from this map.
    return pkg.loadTreeImages(resolution).then(function (images) {
      var elements = [];

      function img(path) {
        return path ? images.get(path) || null : null;
      }
      function spriteFor(configKey) {
        var file = directConfigSprite(resolution, configKey);
        if (!file) return null;
        var image = img(file.path);
        return image ? { file: file, image: image } : null;
      }
      var master = pkg.resolutions.reduce(function (a, b) { return a.width >= b.width ? a : b; });
      function designCell(folder) {
        var reference = findSpriteFolder(master, folder.folder);
        if (!reference || !reference.files[0]) return folder.files[0];
        var file = reference.files[0], width = file.width, height = file.height;
        // Calendar labels share the date digits’ cap height even when the
        // original weekday artwork uses a taller bitmap with extra padding.
        if (folder.kind === "week" || folder.kind === "month") {
          var date = findSpriteFolder(master, config.get("english_date_day_font"));
          if (date && date.files[0]) {
            width = date.files[0].width * 3;
            height = date.files[0].height;
          }
        }
        return { width: width * W / master.width, height: height * H / master.height };
      }
      function fontFiles(folder) {
        if (!folder) return null;
        var entry = folder.files
          .map(function (f) {
            return img(f.path);
          })
          .filter(Boolean);
        return entry.length ? { folder: folder, images: entry, designCell: designCell(folder) } : null;
      }

      /* ---- fonts resolved from the config keys we care about ---- */
      var autoTimeFont = fontFiles(findSpriteFolder(resolution, config.get("autoalign_time_font")));
      if (autoTimeFont) autoTimeFont.autoAligned = true;
      var autoTimeColon = (function () {
        var value = normalizeAssetPath(config.get("autoalign_time_colon_icon") || "");
        if (!value) return null;
        var path = resolution.dir + "/" + value;
        var image = img(path);
        return image ? { path: path, image: image } : null;
      })();
      var digitOneXsize = Number(config.get("autoalign_time_digit_one_real_xsize"));

      /* =====================================================================
       * Cell / run layout helpers
       * ===================================================================*/

      /**
       * Builds the ordered cell list for a numeric run.
       * Each cell carries its own advance so the auto-align digit-one override
       * and separators can be expressed as data.
       */
      function buildRunCells(text, font, glyphStyle, separator) {
        var cells = [];
        for (var i = 0; i < text.length; i++) {
          var digit = text.charCodeAt(i) - 48;
          var info = digitInfo(font, digit, glyphStyle);
          if (!info) continue;
          cells.push({ info: info, digit: digit });
        }
        if (separator) {
          var sepCell = glyphCell(separator.image, ":", glyphStyle);
          cells.push({
            info: {
              image: sepCell.image,
              w: sepCell.w,
              h: sepCell.h,
              advance: sepCell.w
            },
            digit: null,
            isSeparator: true
          });
        }
        return cells;
      }

      /**
       * The auto-align time run: digits 0-9 with the digit-one advance override,
       * plus the colon icon as its own cell.
       */
      function buildAutoTimeCells(text, glyphStyle) {
        var cells = [];
        if (!autoTimeFont) return cells;
        var natural = 0;
        var raw = [];
        for (var i = 0; i < text.length; i++) {
          var digit = text.charCodeAt(i) - 48;
          var info = digitInfo(autoTimeFont, digit, glyphStyle);
          if (!info) continue;
          // ORACLE/firmware: every PNG in a digit folder has the same width, so
          // `autoalign_time_digit_one_real_xsize` exists to narrow the advance
          // of the glyph `1`.  Real values: 20 @240, 30 @280, 70 @800.
          var advance = info.w;
          if (digit === 1 && isFinite(digitOneXsize) && digitOneXsize > 0) {
            // 取整：导出写回 config 的 autoalign_time_digit_one_real_xsize 是整数，
            // 预览必须用同一个值，否则 "1" 的位置会和导出的手表差一两像素。
            advance = Math.round(digitOneXsize * glyphStyle.scale);
          }
          raw.push({ info: info, digit: digit, advance: advance });
          natural += advance;
        }
        if (autoTimeColon) {
          // The colon is its own icon (not a font glyph).  With a font family set
          // it is rendered into that icon's cell the same way the exporter bakes
          // ":" into the exported icon, so preview and export stay identical.
          var sepCell = glyphCell(autoTimeColon.image, ":", glyphStyle);
          var sepInfo = {
            image: sepCell.image,
            w: sepCell.w,
            h: sepCell.h,
            advance: sepCell.w
          };
          raw.splice(2, 0, { info: sepInfo, digit: null, isSeparator: true, advance: sepInfo.advance });
          natural += sepInfo.advance;
        }
        return { cells: raw, naturalWidth: natural };
      }

      /** One glyph: either the template sprite, or a font-rendered cell. */
      /**
       * Builds one glyph cell.  With a font family set the glyph is rasterised
       * into **exactly the template cell size** (the same thing the exporter
       * bakes into the PNG), so preview and exported face agree by construction.
       * Without a font family the sprite is pre-scaled by the same shared helper.
       */
      function glyphCell(image, text, glyphStyle, font) {
        var size = sourceSize(image);
        // 缩放的格子取整：导出的字形 PNG 只能是整数尺寸，预览用同样的整数才能在
        // 「烘焙放大」模式下逐像素对上（scale ≠ 1 时 32×1.3=41.6 → 42）。
        var w = Math.round(size.width * glyphStyle.scale);
        var h = Math.round(size.height * glyphStyle.scale);
        if (glyphStyle.fontFamily) {
          if (font) ({w, h} = customCellSize(font, glyphStyle.scale, glyphStyle.nativeCells));
          return { image: makeTextCell(text, w, h, glyphStyle, font), w: w, h: h };
        }
        if (w !== size.width || h !== size.height) {
          return { image: scaleSpriteCell(image, w, h), w: w, h: h };
        }
        return { image: image, w: w, h: h };
      }

      function digitInfo(font, digit, glyphStyle) {
        var image = font.images[digit] || font.images[font.images.length - 1];
        if (!image) return null;
        var cell = glyphCell(image, String(digit), glyphStyle, font);
        return { image: cell.image, w: cell.w, h: cell.h, advance: cell.w };
      }

      function weekInfo(font, index, glyphStyle) {
        var image = font.images[index] || font.images[0];
        if (!image) return null;
        return glyphCell(image, WEEKDAY_LABELS[index] || "DAY", glyphStyle, font);
      }

      /**
       * Lays a run of cells out inside a rect.  Horizontal centering uses the
       * summed advances; vertical centering uses each glyph's own height.
       * This is the rule verified against the official preview images.
       */
      function drawRun(ctx, cells, rect, forcedAdvanceScale) {
        if (!cells.length) return;
        var total = 0;
        for (var i = 0; i < cells.length; i++) {
          total += cells[i].advance != null ? cells[i].advance : cells[i].info.w;
        }
        var scaleAdv = forcedAdvanceScale == null ? 1 : forcedAdvanceScale;
        var scaledTotal = total * scaleAdv;
        var centerX = (rect.x0 + rect.x1) / 2;
        var centerY = (rect.y0 + rect.y1) / 2;
        var x = centerX - scaledTotal / 2;
        for (var j = 0; j < cells.length; j++) {
          var cell = cells[j];
          var info = cell.info;
          var adv = (cell.advance != null ? cell.advance : info.w) * scaleAdv;
          ctx.drawImage(info.image, x, centerY - info.h / 2, info.w, info.h);
          x += adv;
        }
      }

      /* =====================================================================
       * Element factory
       * ===================================================================*/

      function push(el) {
        elements.push(el);
        return el;
      }

      function applyStyle(base, overrides, id) {
        var o = overrides && overrides[id];
        if (!o) return base;
        return Object.assign({}, base, o);
      }

      function styleOf(state, el) {
        var style = applyStyle(el.style || {}, state.styleOverrides, el.id);
        return state.screenDensity > 1 && style.fontFamily ? Object.assign({}, style, {screenDensity: state.screenDensity}) : style;
      }

      /* ---- 12.1 background (background_icon, cover-fit) ---------------- */
      var backgroundFile = directConfigSprite(resolution, "background_icon");
      if (backgroundFile) {
        var bgImage = img(backgroundFile.path);
        var bgPos = parseConfigPos(config.get("background_icon_pos")) || { x: 0, y: 0 };
        if (bgImage) {
          push({
            id: elementId("background"),
            label: "Background image",
            kind: "background",
            image: bgImage,
            bounds: { x: bgPos.x, y: bgPos.y, w: W, h: H },
            posKeys: ["background_icon_pos"],
            rectKeys: [],
            fontKey: null,
            visibleKey: "background_icon",
            colorKeys: [],
            movable: false,
            resizable: true,
            valueSource: { kind: "configAsset", configKey: "background_icon" },
            style: {},
            // ORACLE: the background is cover-fit into the face rect.  `bg_color`
            // is deliberately NOT painted: LOWER DOWN has bg_color=0x000000 yet
            // its official preview is white.
            draw: function (ctx, state) {
              var b = this.bounds;
              var size = sourceSize(this.image);
              var s = Math.max(b.w / size.width, b.h / size.height);
              var dw = size.width * s;
              var dh = size.height * s;
              ctx.drawImage(this.image, b.x + (b.w - dw) / 2, b.y + (b.h - dh) / 2, dw, dh);
            }
          });
        }
      }

      /* ---- 12.2 progress arcs (firmware draws them under everything) ---- */
      [
        { arcKey: "kcal_progress_arc", colorKey: "kcal_progress_arc_color", id: "kcalProgressArc", label: "Calories progress arc" },
        { arcKey: "exercise_progress_arc", colorKey: "exercise_progress_arc_color", id: "exerciseProgressArc", label: "Exercise progress arc" }
      ].forEach(function (arc) {
        var raw = config.get(arc.arcKey);
        if (!raw) return;
        var m = /^\{\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)\s*,\s*(-?\d+)(?:\s*,\s*([01]))?\s*\}$/.exec(raw);
        if (!m) return;
        var spec = {
          cx: Number(m[1]), cy: Number(m[2]), rx: Number(m[3]), ry: Number(m[4]),
          from: Number(m[5]), to: Number(m[6]), thickness: Number(m[7]), remainder:m[8]==="1"
        };
        if(spec.rx<=0 || spec.ry<=0 || spec.thickness<=0)return;
        var color = normaliseColorValue(config.get(arc.colorKey)) || "#ffffff";
        const calories=arc.arcKey==="kcal_progress_arc";
        push({
          id: elementId(arc.id),
          previewKey:calories?"calorieProgress":"exerciseProgress",
          previewDefault:calories?76:54,
          label: arc.label,
          kind: "progressArc",
          spec: spec,
          bounds: { x: spec.cx - spec.rx, y: spec.cy - spec.ry, w: spec.rx * 2, h: spec.ry * 2 },
          posKeys: [],
          rectKeys: [],
          fontKey: null,
          visibleKey: arc.arcKey,
          colorKeys: [arc.colorKey],
          movable: false,
          resizable: false,
          valueSource: { kind: "metric", metric: arc.id.replace("ProgressArc", "") },
          style: { color: color },
          draw: function (ctx, state) {
            var s = this.spec;
            var st = styleOf(state, this);
            const values=state.values||{};
            const pct=values[this.previewKey]??(values.progress==null?this.previewDefault:values.progress*100);
            const amount=Math.max(0,Math.min(1,Number(pct)/100));
            // WFArc uses degrees counter-clockwise from three o'clock.
            // The eighth field selects the remaining part of the track.
            const span=Math.max(-360,Math.min(360,s.to-s.from));
            const pivot=s.from+span*amount;
            const start=s.remainder?pivot:s.from, end=s.remainder?s.from+span:pivot;
            if(start===end)return;
            ctx.save();
            ctx.strokeStyle = st.color || "#ffffff";
            ctx.lineWidth = s.thickness;
            ctx.beginPath();
            ctx.ellipse(s.cx,s.cy,s.rx,s.ry,0,-start*Math.PI/180,-end*Math.PI/180,span>0);
            ctx.stroke();
            ctx.restore();
          }
        });
      });

      /* ---- 12.3 absolute-position time digits --------------------------- */
      var autoAligned = hasAutoAlignedTime(resolution);

      TIME_PARTS.forEach(function (part) {
        // With auto-align the firmware ignores the per-digit hour/minute keys.
        if (autoAligned && part.id !== "seconds") return;
        part.digits.forEach(function (d) {
          var pos = parseConfigPos(config.get(d.posKey));
          var font = fontFiles(findSpriteFolder(resolution, config.get(d.fontKey)));
          if (!pos || !font) return;
          font.fixedTime = true;
          var glyphSize = sourceSize(font.images[0]);
          var style = {
            fontFamily: "",
            scale: 1,
            letterSpacing: 0,
            color: null
          };
          push({
            id: elementId("timeDigit", part.id + "." + d.slot),
            label: part.label + " " + d.slot + " digit",
            kind: "timeDigit",
            font: font,
            slot: d.slot,
            partId: part.id,
            // Absolute-position glyphs are drawn at {x,y} — NOT rect-centred.
            // Bounds are the glyph cell (sprite size); style.scale grows it.
            bounds: { x: pos.x, y: pos.y, w: glyphSize.width, h: glyphSize.height },
            posKeys: [d.posKey],
            rectKeys: [],
            fontKey: d.fontKey,
            visibleKey: d.fontKey,
            colorKeys: [d.fontKey.replace(/_font$/, "_font_color")],
            movable: true,
            resizable: true,
            valueSource: { kind: "time", part: part.id, slot: d.slot },
            style: style,
            draw: function (ctx, state) {
              var st = styleOf(state, this);
              var text = resolveValueString(this.valueSource, state.time, state.values);
              var digit = Number(text);
              var info = digitInfo(this.font, isFinite(digit) ? digit : 0, st);
              if (!info) return;
              var b = this.bounds;
              // Letter-spacing nudge, ported from CorosLink: the high digit of a
              // pair moves left, the low digit right, so tracking opens the pair.
              var tracking = clampTracking(st.letterSpacing);
              var offset = Math.round((info.h * tracking) / 2) * (this.slot === "high" ? -1 : 1);
              ctx.drawImage(info.image, b.x + offset, b.y, info.w, info.h);
            }
          });
        });
      });

      /* ---- 12.4 auto-aligned time run ---------------------------------- */
      var autoTimeRect = parseConfigRect(config.get("autoalign_time_rect"));
      if (autoAligned && autoTimeRect && autoTimeFont) {
        var glyphStyle = { fontFamily: "", scale: 1, letterSpacing: 0, color: null };
        push({
          id: elementId("autoTime"),
          label: "Time",
          kind: "autoTime",
          font: autoTimeFont,
          separator: autoTimeColon,
          rect: autoTimeRect,
          bounds: {
            x: autoTimeRect.x0, y: autoTimeRect.y0,
            w: autoTimeRect.x1 - autoTimeRect.x0, h: autoTimeRect.y1 - autoTimeRect.y0
          },
          posKeys: [],
          rectKeys: ["autoalign_time_rect"],
          fontKey: "autoalign_time_font",
          visibleKey: "autoalign_time_rect",
          colorKeys: ["autoalign_time_font_color"],
          movable: true,
          resizable: true,
          valueSource: { kind: "time", part: "autoTime" },
          style: glyphStyle,
          cells: null,
          draw: function (ctx, state) {
            var st = styleOf(state, this);
            var text = resolveValueString({ kind: "time", part: "autoTime" }, state.time, state.values);
            // A font family is applied per glyph cell (glyphCell -> makeTextCell),
            // which is exactly what the exporter bakes into the PNGs; there is no
            // "whole run as one text cell" mode, because the firmware lays the run
            // out from the individual glyph cells.
            var built = buildAutoTimeCells(text, st);
            if (!built.cells || !built.cells.length) return;
            // ORACLE: the firmware justifies the run so its total advance matches
            // the rect width.  Measured on all three shipped oracles
            // (LOWER 800 @1.25, LOWER's 800x800 preview @2.857 of the 280 tree,
            // LARGE 280 @3.571): the run's first and last ink land on the rect's
            // edges, which the natural-width rule does not reproduce.
            //
            // The fit factor is computed against the *unscaled* advance total, so
            // a element-level 缩放 grows the whole run around the rect instead of
            // squeezing already-scaled glyphs on top of each other.  At scale 1
            // this is exactly the phase-1 behaviour.
            var scale = st.scale > 0 ? st.scale : 1;
            var baseWidth = built.naturalWidth / scale;
            var fit = autoTimeLayout === "natural" || baseWidth <= 0
              ? 1
              : (this.bounds.w / baseWidth);
            drawRun(ctx, built.cells, {
              x0: this.bounds.x, y0: this.bounds.y,
              x1: this.bounds.x + this.bounds.w, y1: this.bounds.y + this.bounds.h
            }, fit);
          }
        });
      }

      /* ---- 12.5 colon (non auto-aligned time) -------------------------- */
      if (!autoAligned) {
        var colonValue = normalizeAssetPath(config.get("colon_icon") || "");
        if (colonValue) {
          var colonPath = resolution.dir + "/" + colonValue;
          var colonImage = img(colonPath);
          if (colonImage) {
            var hourLow = TIME_PARTS[0].digits[1];
            var minHigh = TIME_PARTS[1].digits[0];
            var hourLowPos = parseConfigPos(config.get(hourLow.posKey));
            var minHighPos = parseConfigPos(config.get(minHigh.posKey));
            var hourFont = fontFiles(findSpriteFolder(resolution, config.get(hourLow.fontKey)));
            var minFont = fontFiles(findSpriteFolder(resolution, config.get(minHigh.fontKey)));
            if (hourLowPos && minHighPos && hourFont && minFont) {
              var hw = sourceSize(hourFont.images[0]).width;
              var hh = sourceSize(hourFont.images[0]).height;
              var mh = sourceSize(minFont.images[0]).height;
              var cx = (hourLowPos.x + hw + minHighPos.x) / 2;
              var cy = (hourLowPos.y + hh / 2 + minHighPos.y + mh / 2) / 2;
              var colonSize = sourceSize(colonImage);
              push({
                id: elementId("timeSeparator"),
                label: "Time separator",
                kind: "timeSeparator",
                image: colonImage,
                // 取整：整串放大时位置是"整数位移 + 基准位置"，导出的 config 也是整数，
                // 基准取整后预览与导出的冒号才会落在同一像素上。
                bounds: { x: Math.round(cx - colonSize.width / 2), y: Math.round(cy - colonSize.height / 2),
                          w: colonSize.width, h: colonSize.height },
                posKeys: [],
                rectKeys: [],
                fontKey: null,
                visibleKey: "colon_icon",
                colorKeys: ["colon_icon"],
                movable: false,
                resizable: false,
                valueSource: { kind: "static", text: ":" },
                style: {},
                draw: function (ctx, state) {
                  // 冒号属于整串：位置 = "画出来的" 时个位右缘 与 分十位左缘 的中点，
                  // 尺寸 = 自身格子×整串倍数。推导只有一处（timeColonRect），界面选框与
                  // 导出的烘焙都用它；导出的包里由烘焙过的 colon_icon 承担同样的尺寸、并由
                  // config 里（已经是整串展开后的）位置推出同一个中点，所以两条路径落到同一像素。
                  var elements = state && state.scene ? state.scene.elements : null;
                  var r = timeColonRect(this, elements, state && state.glyphGroups, (state && state.styleOverrides) || {});
                  ctx.drawImage(this.image, r.x, r.y, r.w, r.h);
                }
              });
            }
          }
        }
      }

      /* ---- 12.6 arc cut / negative-sign free icon ---------------------- */
      var arcCut = spriteFor("arc_cut_icon");
      var arcCutPos = parseConfigPos(config.get("arc_cut_icon_pos"));
      if (arcCut && arcCutPos) {
        var arcSize = sourceSize(arcCut.image);
        push({
          id: elementId("arcCut"),
          label: "Arc cut icon",
          kind: "icon",
          image: arcCut.image,
          bounds: { x: arcCutPos.x, y: arcCutPos.y, w: arcSize.width, h: arcSize.height },
          posKeys: ["arc_cut_icon_pos"],
          rectKeys: [],
          fontKey: null,
          visibleKey: "arc_cut_icon",
          colorKeys: ["arc_cut_icon"],
          movable: true,
          resizable: false,
          valueSource: { kind: "configAsset", configKey: "arc_cut_icon" },
          style: {},
          draw: function (ctx) {
            ctx.drawImage(this.image, this.bounds.x, this.bounds.y, this.bounds.w, this.bounds.h);
          }
        });
      }

      /* ---- 12.7 battery icon (fixed metric, non-control) --------------- */
      var batteryRect = parseConfigRect(config.get("battery_level_rect"));
      var batteryFont = fontFiles(findSpriteFolder(resolution, config.get("battery_level_font")));
      var batteryFolder = (function () {
        var name = normalizeAssetPath(config.get("battery_icon_dir") || "");
        if (!name) return null;
        return (
          resolution.spriteFolders.filter(function (f) {
            return f.kind === "state" && f.folder === name;
          })[0] || null
        );
      })();
      if (batteryRect && batteryFont) {
        push({
          id: elementId("metric", "battery"),
          label: "Battery data",
          kind: "metric",
          font: batteryFont,
          rect: batteryRect,
          bounds: { x: batteryRect.x0, y: batteryRect.y0, w: batteryRect.x1 - batteryRect.x0, h: batteryRect.y1 - batteryRect.y0 },
          posKeys: [],
          rectKeys: ["battery_level_rect"],
          fontKey: "battery_level_font",
          visibleKey: "battery_level_rect",
          colorKeys: ["battery_level_font_color"],
          movable: true,
          resizable: true,
          valueSource: { kind: "metric", metric: "battery" },
          style: { fontFamily: "", scale: 1, letterSpacing: 0, color: null },
          draw: drawMetricElement
        });
      }
      if (batteryFolder) {
        var batteryState = opts.spriteState != null
          ? opts.spriteState
          : batteryPreviewStateIndex(batteryFolder.files.length);
        var bStateFile = batteryFolder.files[batteryState] || batteryFolder.files[0];
        var bStateImage = img(bStateFile.path);
        if (bStateImage) {
          var iconPos = parseConfigPos(config.get("battery_icon_pos"));
          if (!iconPos) {
            // Fallback derived from the value rect, as CorosLink does.
            var bSize = sourceSize(bStateImage);
            iconPos = {
              x: Math.max(0, batteryRect.x0 - bSize.width - Math.round(W * 0.012)),
              y: batteryRect.y0 + Math.round(((batteryRect.y1 - batteryRect.y0) - bSize.height) / 2)
            };
          }
          var bSize2 = sourceSize(bStateImage);
          push({
            id: elementId("batteryIcon"),
            label: "Battery icon",
            kind: "stateIcon",
            image: bStateImage,
            stateFolder: batteryFolder,
            bounds: { x: iconPos.x, y: iconPos.y, w: bSize2.width, h: bSize2.height },
            posKeys: ["battery_icon_pos"],
            rectKeys: [],
            fontKey: null,
            visibleKey: "battery_icon_dir",
            colorKeys: [],
            movable: true,
            resizable: false,
            valueSource: { kind: "metric", metric: "battery" },
            style: {},
            draw: function (ctx,state) {
              var index=this.stateIndex ?? opts.spriteState ?? batteryPreviewStateIndex(this.stateFolder.files.length,state.values);
              var f = this.stateFolder.files[index];
              var image = f ? images.get(f.path) : null;
              if (!image) image = this.image;
              ctx.drawImage(image, this.bounds.x, this.bounds.y, this.bounds.w, this.bounds.h);
            },
            stateIndex: null,
            defaultState: batteryState
          });
        }
      }

      /* ---- 12.8 weekday / month / day --------------------------------- */
      function dateFont(part) {
        return fontFiles(findSpriteFolder(resolution, config.get(part.fontKey)));
      }

      var weekPart = DATE_PARTS[0];
      var weekRect = parseConfigRect(config.get(weekPart.rectKey));
      var weekFont = dateFont(weekPart);
      if (weekRect && weekFont) {
        push({
          id: elementId("weekday"),
          label: "Weekday",
          kind: "weekday",
          font: weekFont,
          rect: weekRect,
          bounds: { x: weekRect.x0, y: weekRect.y0, w: weekRect.x1 - weekRect.x0, h: weekRect.y1 - weekRect.y0 },
          posKeys: [],
          rectKeys: [weekPart.rectKey],
          fontKey: weekPart.fontKey,
          visibleKey: weekPart.rectKey,
          colorKeys: [weekPart.fontKey.replace(/_font$/, "_font_color")],
          movable: true,
          resizable: true,
          valueSource: { kind: "weekday" },
          style: { fontFamily: "", scale: 1, letterSpacing: 0, color: null },
          draw: function (ctx, state) {
            var st = styleOf(state, this);
            var index = state.time.weekdayIndex;
            var info = weekInfo(this.font, index, st);
            if (!info) return;
            // ORACLE: the weekday sprite is centered in its rect by its full
            // sprite size (verified to 0.25 px on LOWER's 1000x1000 preview).
            var cx = (this.rect.x0 + this.rect.x1) / 2;
            var cy = (this.rect.y0 + this.rect.y1) / 2;
            ctx.drawImage(info.image, cx - info.w / 2, cy - info.h / 2, info.w, info.h);
          }
        });
      }

      var monthPart = DATE_PARTS[1];
      var dayPart = DATE_PARTS[2];
      var monthRect = parseConfigRect(config.get(monthPart.rectKey));
      var dayRect = parseConfigRect(config.get(dayPart.rectKey));
      var monthFont = dateFont(monthPart);
      var dayFont = dateFont(dayPart);
      // COROS supports a second month format: one image per month (00..11).
      var monthUsesLabels = monthFont && monthFont.folder.kind === "month";
      ["month", "day"].forEach(function (which) {
        var rect = which === "month" ? monthRect : dayRect;
        var font = which === "month" ? monthFont : dayFont;
        var part = which === "month" ? monthPart : dayPart;
        if (!rect || !font) return;
        if (which === "month" && monthUsesLabels) return; // drawn as a label instead
        push({
          id: elementId(which === "month" ? "dateMonth" : "dateDay"),
          label: which === "month" ? "Date month" : "Date day",
          kind: which === "month" ? "dateMonth" : "dateDay",
          font: font,
          rect: rect,
          bounds: { x: rect.x0, y: rect.y0, w: rect.x1 - rect.x0, h: rect.y1 - rect.y0 },
          posKeys: [],
          rectKeys: [part.rectKey],
          fontKey: part.fontKey,
          visibleKey: part.rectKey,
          colorKeys: [part.fontKey.replace(/_font$/, "_font_color")],
          movable: true,
          resizable: true,
          valueSource: { kind: "date", part: which },
          style: { fontFamily: "", scale: 1, letterSpacing: 0, color: null },
          draw: drawMetricElement
        });
      });
      if (monthUsesLabels && monthRect && monthFont) {
        push({
          id: elementId("dateMonth"),
          label: "Date month",
          kind: "dateMonth",
          font: monthFont,
          rect: monthRect,
          bounds: { x: monthRect.x0, y: monthRect.y0, w: monthRect.x1 - monthRect.x0, h: monthRect.y1 - monthRect.y0 },
          posKeys: [],
          rectKeys: [monthPart.rectKey],
          fontKey: monthPart.fontKey,
          visibleKey: monthPart.rectKey,
          colorKeys: [monthPart.fontKey.replace(/_font$/, "_font_color")],
          movable: true,
          resizable: true,
          valueSource: { kind: "monthLabel" },
          style: { fontFamily: "", scale: 1, letterSpacing: 0, color: null },
          draw: function (ctx, state) {
            var st = styleOf(state, this);
            var spriteIndex = corosMonthSpriteIndex(state.time.month - 1);
            var image = this.font.images[spriteIndex] || this.font.images[0];
            if (!image) return;
            var cell = glyphCell(image, MONTH_LABELS[state.time.month - 1], st, this.font);
            image = cell.image;
            var w = cell.w, h = cell.h;
            var cx = (this.rect.x0 + this.rect.x1) / 2;
            var cy = (this.rect.y0 + this.rect.y1) / 2;
            ctx.drawImage(image, cx - w / 2, cy - h / 2, w, h);
          }
        });
      }

      // LOWER DOWN anchors its slash to the dial centre via a mostly
      // transparent sprite. Moving the date does not move this artwork.
      // Other faces without a known sprite retain the estimated separator.
      var overlay = lowerDown && centerIcon === "icon/cen.png" && spriteFor("time_center_polygon_icon1");
      var dateSlashOpts =
        opts.dateSlash && typeof opts.dateSlash === "object" ? opts.dateSlash : {};
      var slashGlyph = dateSlashOpts.glyph || "/";
      var slashHeightRatio =
        dateSlashOpts.heightRatio != null ? dateSlashOpts.heightRatio : 0.83;
      if (drawDateSlash && monthRect && dayRect) {
        var slashX = (monthRect.x1 + dayRect.x0) / 2;
        var slashY = (monthRect.y0 + monthRect.y1 + dayRect.y0 + dayRect.y1) / 4;
        var slashTargetH =
          slashHeightRatio * Math.max(monthRect.y1 - monthRect.y0, dayRect.y1 - dayRect.y0);
        var slashFamily = dateSlashOpts.fontFamily || "sans-serif";
        var slashProbe = measureSlashInk(slashFamily, 100, slashGlyph);
        var slashFontPx = (100 * slashTargetH) / Math.max(1, slashProbe.height);
        var slashBoxW = (slashProbe.width * slashFontPx) / 100;
        var slashBounds = {x:slashX-slashBoxW/2, y:slashY-slashTargetH/2, w:slashBoxW, h:slashTargetH};
        if (overlay) {
          var ink = overlayInk(overlay.image);
          var anchor = parseConfigPos(config.get("time_center_pos")) || {x:W/2,y:H/2};
          slashBounds = {x:Math.round(anchor.x-ink.width/2)+ink.x, y:Math.round(anchor.y-ink.height/2)+ink.y, w:ink.w, h:ink.h};
        }
        push({
          id: elementId("dateSeparator"),
          label: "Date separator",
          kind: "dateSeparator",
          slashFontPx: slashFontPx,
          bounds: slashBounds,
          posKeys: [],
          // Never clear the month or day to hide the separator.
          overlayKey: overlay ? "time_center_polygon_icon1" : null,
          rectKeys: [],
          linkedKeys: [monthPart.rectKey, dayPart.rectKey],
          fontKey: monthPart.fontKey,
          visibleKey: null,
          colorKeys: [monthPart.fontKey.replace(/_font$/, "_font_color"), dayPart.fontKey.replace(/_font$/, "_font_color")],
          movable: true,
          resizable: true,
          valueSource: { kind: "static", text: slashGlyph },
          style: { fontFamily: "", scale: 1, letterSpacing: 0, color: null },
          // `slashRatio` keeps the measured font-px : ink-box-height ratio, so
          // resizing the box in the editor scales the glyph with it, and
          // `slashInk` lets `draw` centre the ink instead of the em box.
          slashRatio: slashFontPx / Math.max(0.0001, slashTargetH),
          slashInk: {
            ascent: (slashProbe.ascent * slashFontPx) / 100,
            descent: (slashProbe.descent * slashFontPx) / 100
          },
          draw: function (ctx, state) {
            var st = styleOf(state, this);
            var b = this.bounds;
            if (overlay) {
              if (ink.w && ink.h) ctx.drawImage(overlay.image, ink.x, ink.y, ink.w, ink.h, b.x, b.y, b.w, b.h);
              return;
            }
            var size = b.h * this.slashRatio * (st.scale || 1);
            if (!(size > 0)) return;
            var k = size / Math.max(0.0001, this.slashFontPx);
            var ascent = this.slashInk.ascent * k;
            var descent = this.slashInk.descent * k;
            ctx.save();
            ctx.font = "400 " + size + "px " + quoteFontFamily(st.fontFamily || "sans-serif");
            ctx.fillStyle = st.color || "#000000";
            ctx.textAlign = "center";
            ctx.textBaseline = "alphabetic";
            // Centre the painted ink box on the element box.
            ctx.fillText(slashGlyph, b.x + b.w / 2, b.y + b.h / 2 + (ascent - descent) / 2);
            ctx.restore();
          }
        });
      }

      /* ---- 12.10 fixed metrics (step / kcal / hr / floors / elevation /
       *            temperature / exercise) -------------------------------- */
      FIXED_METRICS.forEach(function (metric) {
        if (metric.id === "battery") return; // already emitted with its icon
        var font = fontFiles(findSpriteFolder(resolution, config.get(metric.fontKey)));
        if (!font) {
          // Fall back to the control font, then to any digit folder, exactly as
          // CorosLink's metricFontFolder does.
          var candidates = [
            config.get("control_" + metric.controlPrefix + "_font"),
            config.get("control_step_font"),
            config.get("time_second_high_font"),
            config.get("time_hour_high_font")
          ];
          for (var ci = 0; ci < candidates.length && !font; ci++) {
            font = fontFiles(findSpriteFolder(resolution, candidates[ci]));
          }
          if (!font) {
            var anyDigits = resolution.spriteFolders.filter(function (f) {
              return f.kind === "digits";
            })[0];
            font = fontFiles(anyDigits);
          }
        }
        if (!font) return;
        var parts = metric.valueParts || [{ rectKey: metric.rectKey, sampleValue: metric.sampleValue }];
        parts.forEach(function (part, partIndex) {
          var rect = parseConfigRect(config.get(part.rectKey));
          if (!rect) return;
          var suffix = parts.length > 1 ? "." + String(partIndex) : "";
          push({
            id: elementId("metric", metric.id + suffix),
            label: metric.label,
            kind: "metric",
            font: font,
            rect: rect,
            bounds: { x: rect.x0, y: rect.y0, w: rect.x1 - rect.x0, h: rect.y1 - rect.y0 },
            posKeys: [],
            rectKeys: [part.rectKey],
            fontKey: metric.fontKey,
            visibleKey: part.rectKey,
            // Every run element has a `<fontKey>_color` key in the shipped configs
            // (battery_level_font_color, step_font_color, kcal_font_color, …); the
            // table only spells it out for battery/temperature, so derive it here.
            colorKeys: [metric.fontColorKey || (metric.fontKey + "_color")],
            movable: true,
            resizable: true,
            valueSource: { kind: "metric", metric: metric.id, part: partIndex, partCount: parts.length },
            style: { fontFamily: "", scale: 1, letterSpacing: 0, color: null },
            draw: drawMetricElement
          });
        });
      });

      /* ---- 12.11 control slot ------------------------------------------ */
      var origin = controlOriginPos(config);
      var available = COMPLICATIONS.filter(function (c) {
        if (c.id === "barometer") return false;
        var keys = complicationRectKeysFor(c);
        var fontKey = complicationFontKey(c);
        if (!fontKey || !config.get(fontKey)) return false;
        return keys.every(function (k) {
          return parseConfigRect(config.get(k)) !== null;
        });
      });
      var selected =
        available.filter(function (c) {
          return c.id === (opts.complication || "steps");
        })[0] ||
        available.filter(function (c) {
          return c.id === opts.complication;
        })[0] ||
        available[0] ||
        null;

      if (selected) {
        var prefix = selected.controlPrefix;
        var fontKey = complicationFontKey(selected);
        var font = fontFiles(findSpriteFolder(resolution, config.get(fontKey)));
        var parts = selected.valueParts || [{ rectSuffix: null, sampleValue: selected.sampleValue }];
        var rects = [];
        parts.forEach(function (part, partIndex) {
          var key = selected.id === "battery"
            ? "control_battery_level_rect"
            : part.rectSuffix
              ? "control_" + prefix + "_" + part.rectSuffix + "_rect"
              : "control_" + prefix + "_rect";
          var rect = parseConfigRect(config.get(key));
          if (rect) rects.push({ key: key, rect: rect, part: part, index: partIndex });
        });

        var runLeftEdge = null;
        var partTexts = parts.map(function (part) {
          return part.sampleValue != null ? String(part.sampleValue) : "";
        });
        parts.forEach(function (part, partIndex) {
          var entry = rects.filter(function (r) {
            return r.index === partIndex;
          })[0];
          if (!entry || !font) return;
          // The control colon only appears between TWO value parts (exercise,
          // sunrise, sunset); a single-part value has no separator.
          var run = buildRunCells(partTexts[partIndex], font, { fontFamily: "", scale: 1, letterSpacing: 0, color: null }, null);
          if (!run.length) return;
          var width = run.reduce(function (s, c) {
            return s + (c.advance != null ? c.advance : c.info.w);
          }, 0);
          if (partIndex === 0) {
            runLeftEdge = origin.x + (entry.rect.x0 + entry.rect.x1) / 2 - width / 2;
          }
          entry.runWidth = width;
        });

        parts.forEach(function (part, partIndex) {
          var entry = rects.filter(function (r) {
            return r.index === partIndex;
          })[0];
          if (!entry) return;
          var absolute = {
            x0: origin.x + entry.rect.x0, y0: origin.y + entry.rect.y0,
            x1: origin.x + entry.rect.x1, y1: origin.y + entry.rect.y1
          };
          push({
            id: elementId("complication", String(partIndex)),
            label: selected.label + (parts.length > 1 ? " (" + (part.rectSuffix || "") + ")" : ""),
            kind: "complication",
            font: font,
            rect: absolute,
            rectOrigin: { x: -origin.x, y: -origin.y },
            labelText: entry.label,
            bounds: { x: absolute.x0, y: absolute.y0, w: absolute.x1 - absolute.x0, h: absolute.y1 - absolute.y0 },
            posKeys: [],
            rectKeys: [entry.key],
            fontKey: fontKey,
            visibleKey: entry.key,
            colorKeys: [fontKey.replace(/_font$/, "_font_color")],
            movable: true,
            resizable: true,
            valueSource: {
              kind: "complication",
              id: selected.id,
              part: partIndex,
              parts: parts.map(function (p2) {
                return p2.sampleValue != null ? String(p2.sampleValue) : "";
              })
            },
            style: { fontFamily: "", scale: 1, letterSpacing: 0, color: null },
            draw: drawMetricElement
          });
        });

        /* colon between two control value parts (ports the firmware's separator) */
        if (rects.length > 1 && controlColonFile()) {
          var sepSprite = controlColonFile();
          var sepSize = sourceSize(sepSprite.image);
          var first = rects[0].rect;
          var second = rects[1].rect;
          var sepCx = origin.x + (first.x1 + second.x0) / 2;
          var sepCy = origin.y + (first.y0 + first.y1 + second.y0 + second.y1) / 4;
          push({
            id: elementId("complicationSeparator"),
            label: selected.label + " separator",
            kind: "timeSeparator",
            image: sepSprite.image,
            bounds: {
              x: sepCx - sepSize.width / 2,
              y: sepCy - sepSize.height / 2,
              w: sepSize.width,
              h: sepSize.height
            },
            posKeys: [],
            rectKeys: [],
            fontKey: null,
            visibleKey: "control_colon_icon",
            colorKeys: ["control_colon_icon"],
            movable: false,
            resizable: false,
            valueSource: { kind: "static", text: ":" },
            style: {},
            draw: function (ctx) {
              ctx.drawImage(this.image, this.bounds.x, this.bounds.y, this.bounds.w, this.bounds.h);
            }
          });
        }

        /* complication icon */
        var iconKey = selected.id === "battery"
          ? null
          : "control_" + prefix + "_icon";
        var iconSprite = iconKey ? spriteFor(iconKey) : null;
        if (!iconSprite && selected.id === "battery") {
          var cf = controlBatteryFolder();
          if (cf) {
            var file = cf.files[opts.spriteState != null ? opts.spriteState : batteryPreviewStateIndex(cf.files.length)] || cf.files[0];
            var im = img(file.path);
            if (im) iconSprite = { file: file, image: im, folder: cf };
          }
        }
        if (iconSprite) {
          // `control_<prefix>_icon` holds the *asset path*; the position lives in
          // the matching `..._icon_pos` key.
          var configPos = parseConfigPos(
            config.get(iconKey ? iconKey + "_pos" : "control_battery_icon_pos")
          );
          var iconSize = sourceSize(iconSprite.image);
          var ix, iy;
          if (iconKey && configPos) {
            // ORACLE: the official previews place the slot icon flush against the
            // left edge of the value run, not at `control_*_icon_pos`.  Verified on
            // LOWER 800 (icon right edge == run left edge == 364), LARGE 280
            // (126 == 126) and LOWER's 280-tree preview (128 == 128).  The
            // configured x is consistently off by ~2% of the face width.
            // Full-canvas LOWER DOWN controls put their own symbols in
            // columns, above the text or next to the opposite edge.
            const absoluteLayout=lowerDown&&origin.x===0&&origin.y===0;
            if (!absoluteLayout && controlIconLayout === "abut" && runLeftEdge != null) {
              ix = runLeftEdge - iconSize.width;
            } else {
              ix = origin.x + configPos.x;
            }
            iy = origin.y + configPos.y;
          } else {
            ix = origin.x + (configPos ? configPos.x : 0);
            iy = origin.y + (configPos ? configPos.y : 0);
          }
          push({
            id: elementId("complicationIcon"),
            label: selected.label + " icon",
            kind: iconKey ? "icon" : "stateIcon",
            image: iconSprite.image,
            stateFolder: iconSprite.folder || null,
            bounds: { x: ix, y: iy, w: iconSize.width, h: iconSize.height },
            posKeys: iconKey ? [iconKey.replace(/_icon$/, "_icon_pos")] : [],
            posOrigin: { x: -origin.x, y: -origin.y },
            rectKeys: [],
            fontKey: null,
            visibleKey: iconKey || "control_battery_icon_dir",
            colorKeys: [],
            movable: true,
            resizable: false,
            valueSource: { kind: "complication", id: selected.id, part: "icon" },
            style: {},
            draw: function (ctx,state) {
              const folder=this.stateFolder;
              const frame=folder?.files[opts.spriteState??batteryPreviewStateIndex(folder.files.length,state.values)];
              ctx.drawImage((frame && img(frame.path)) || this.image, this.bounds.x, this.bounds.y, this.bounds.w, this.bounds.h);
            }
          });
        }
      }

      function controlBatteryFolder() {
        var name = normalizeAssetPath(config.get("control_battery_icon_dir") || "");
        if(!name && config.has("control_battery_icon_dir"))return null;
        if (name) {
          var hit = resolution.spriteFolders.filter(function (f) {
            return f.kind === "state" && f.folder === name;
          })[0];
          if (hit) return hit;
        }
        return (
          resolution.spriteFolders.filter(function (f) {
            return f.kind === "state" && f.folder.replace(/^a\//, "") === "battery";
          })[0] || null
        );
      }

      function controlColonFile() {
        var key = selected && selected.id === "barometer" ? "control_point_icon" : "control_colon_icon";
        return spriteFor(key);
      }

      function complicationFontKey(c) {
        return c.id === "battery" ? "control_battery_level_font" : "control_" + c.controlPrefix + "_font";
      }
      function complicationRectKeysFor(c) {
        if (c.id === "battery") return ["control_battery_level_rect"];
        var parts = c.valueParts || [{ rectSuffix: null }];
        return parts.map(function (p) {
          return p.rectSuffix
            ? "control_" + c.controlPrefix + "_" + p.rectSuffix + "_rect"
            : "control_" + c.controlPrefix + "_rect";
        });
      }

      /* ---- 12.12 control-slot / standalone status icons ---------------- */
      // ORACLE: the shipped previews do NOT paint `control_bluetooth_off_icon`
      // / `control_no_disturb_on_icon`.  Those sprites only appear when the
      // watch is in that state (Bluetooth off, DND on) and the official render
      // is the connected/DND-off state.  CorosLink paints every configured
      // state so its assets can be reviewed; here they are emitted as elements
      // but start hidden, so `visibility:{<id>:true}` or `showHidden:true`
      // previews them.
      CONTROL_STATUS.forEach(function (def) {
        var sprite = spriteFor(def.configKey);
        if (!sprite) return;
        var pos = parseConfigPos(config.get(def.positionKey));
        if (!pos) return;
        var size = sourceSize(sprite.image);
        var x = def.controlRelative ? origin.x + pos.x : pos.x;
        var y = def.controlRelative ? origin.y + pos.y : pos.y;
        push({
          id: elementId("statusIcon", def.group + ":" + def.configKey),
          label: def.label,
          kind: "icon",
          image: sprite.image,
          controlRelative: def.controlRelative,
          bounds: { x: x, y: y, w: size.width, h: size.height },
          posKeys: [def.positionKey],
          posOrigin: def.controlRelative ? { x: -origin.x, y: -origin.y } : { x: 0, y: 0 },
          rectKeys: [],
          fontKey: null,
          visibleKey: def.configKey,
          colorKeys: [],
          movable: true,
          resizable: false,
          defaultVisible: false,
          valueSource: { kind: "configAsset", configKey: def.configKey },
          style: {},
          draw: function (ctx) {
            ctx.drawImage(this.image, this.bounds.x, this.bounds.y, this.bounds.w, this.bounds.h);
          }
        });
      });

      /* ---- 12.13 AM/PM indicator -------------------------------------- */
      var amSprite = (function () {
        var value = normalizeAssetPath(config.get("am_icon") || "");
        if (!value) return null;
        var path = resolution.dir + "/" + value;
        var image = img(path);
        return image ? { path: path, image: image } : null;
      })();
      var pmSprite = (function () {
        var value = normalizeAssetPath(config.get("pm_icon") || "");
        if (!value) return null;
        var path = resolution.dir + "/" + value;
        var image = img(path);
        return image ? { path: path, image: image } : null;
      })();
      var ampmPos = parseConfigPos(config.get("am_pm_icon_pos"));
      if (amSprite && pmSprite && ampmPos) {
        var amSize = sourceSize(amSprite.image);
        push({
          id: elementId("ampm"),
          label: "AM/PM indicator",
          kind: "ampm",
          am: amSprite.image,
          pm: pmSprite.image,
          bounds: { x: ampmPos.x, y: ampmPos.y, w: amSize.width, h: amSize.height },
          posKeys: ["am_pm_icon_pos"],
          rectKeys: [],
          fontKey: "am_icon",
          visibleKey: "am_pm_icon_pos",
          colorKeys: ["am_icon", "pm_icon"],
          movable: true,
          resizable: false,
          valueSource: { kind: "time", part: "ampm" },
          style: {},
          draw: function (ctx, state) {
            var image = state.time.hour < 12 ? this.am : this.pm;
            ctx.drawImage(image, this.bounds.x, this.bounds.y, this.bounds.w, this.bounds.h);
          }
        });
      }

      /* ---- 12.14 analog hands + center overlays ------------------------ */
      // LOWER DOWN uses its centre overlay for the date slash above.
      var center = parseConfigPos(config.get("time_center_pos")) || { x: W / 2, y: H / 2 };
      var hasHand =
        !!spriteFor("time_hour_icon") ||
        !!spriteFor("time_minute_icon") ||
        !!spriteFor("time_second_icon");
      var analogPlan = hasHand
        ? [
            { key: "time_hour_icon", label: "Hour hand", rotation: "hour" },
            { key: "time_minute_icon", label: "Minute hand", rotation: "minute" },
            { key: "time_center_polygon_icon1", label: "Center overlay 1", rotation: null },
            { key: "time_second_icon", label: "Second hand", rotation: "second" },
            { key: "time_center_polygon_icon2", label: "Center overlay 2", rotation: null }
          ]
        : [];
      analogPlan.forEach(function (spec) {
        if (overlay && spec.key === "time_center_polygon_icon1") return;
        var sprite = spriteFor(spec.key);
        if (!sprite) return;
        var size = sourceSize(sprite.image);
        push({
          id: elementId("analog", spec.key),
          label: spec.label,
          kind: "analog",
          image: sprite.image,
          rotation: spec.rotation,
          center: center,
          bounds: { x: center.x - size.width / 2, y: center.y - size.height / 2, w: size.width, h: size.height },
          posKeys: ["time_center_pos"],
          // `time_center_pos` is the rotation origin, not a top-left corner, so
          // a host writing this element's geometry back must add half the glyph
          // box to get the centre (see patchConfigText).
          posOrigin: { x: size.width / 2, y: size.height / 2 },
          rectKeys: [],
          fontKey: null,
          visibleKey: spec.key,
          // The config entry holds a sprite path, never a font colour.
          colorKeys: [],
          movable: true,
          resizable: false,
          valueSource: { kind: "analog", configKey: spec.key, rotation: spec.rotation },
          style: {},
          draw: function (ctx, state) {
            var t = state.time;
            var degrees =
              this.rotation === "hour"
                ? ((t.hour % 12) + t.minute / 60 + t.second / 3600) * 30
                : this.rotation === "minute"
                  ? (t.minute + t.second / 60) * 6
                  : this.rotation === "second"
                    ? t.second * 6
                    : null;
            // The config only stores a center point; the host must centre the
            // artwork itself, which is how the firmware positions hand PNGs.
            var b = this.bounds;
            ctx.save();
            ctx.translate(this.center.x, this.center.y);
            if (degrees !== null) ctx.rotate((degrees * Math.PI) / 180);
            ctx.drawImage(this.image, -b.w / 2, -b.h / 2, b.w, b.h);
            ctx.restore();
          }
        });
      });

      /* ---- shared draw for rect-centred numeric runs ------------------- */
      var sign = spriteFor("control_negative_sign_icon");
      function drawMetricElement(ctx, state) {
        var st = styleOf(state, this);
        var text = resolveValueString(this.valueSource, state.time, state.values);
        if (!text) return;
        if (text === "--" && this.kind === "complication" && sign) {
          var size = sourceSize(sign.image);
          var custom = lowerDown && st.fontFamily;
          var dash = custom ? controlDash(size.width, size.height, st.color) : sign.image;
          var midX = Math.round(this.bounds.x + this.bounds.w/2);
          var top = Math.round(this.bounds.y + (this.bounds.h-size.height)/2);
          ctx.drawImage(dash, midX-size.width, top);
          ctx.drawImage(dash, midX, top);
          return;
        }
        // A font family is applied per glyph cell by digitInfo -> glyphCell, so
        // the run layout (advances, centring) is unchanged and matches the
        // exported PNGs exactly.  Multi-part runs put the colon between the parts
        // (see the control separator element).
        var cells = [];
        for (var i = 0; i < text.length; i++) {
          var code = text.charCodeAt(i);
          if (code < 48 || code > 57) continue;
          var info = digitInfo(this.font, code - 48, st);
          if (!info) continue;
          cells.push({ info: info, advance: info.w });
        }
        if (!cells.length) return;
        var total = cells.reduce(function (s, c) {
          return s + c.advance;
        }, 0);
        var cx = (this.bounds.x + this.bounds.x + this.bounds.w) / 2;
        var cy = (this.bounds.y + this.bounds.y + this.bounds.h) / 2;
        var x = cx - total / 2;
        for (var j = 0; j < cells.length; j++) {
          ctx.drawImage(cells[j].info.image, x, cy - cells[j].info.h / 2, cells[j].info.w, cells[j].info.h);
          x += cells[j].advance;
        }
      }

      // 配置里的 *_font_color / *_icon_color 是真机上的取色来源：渲染器一直没读它，
      // 结果「导出包原样重渲染」把彩色文字画成白的（手表上其实是彩色的）。
      // 在这里统一读进 style.color，绘制侧（makeTextCell / 宿主的 drawTinted）就会用上。
      elements.forEach(function (el) {
        if (el.style && el.style.color) return;
        var keys = el.colorKeys || [];
        for (var ci = 0; ci < keys.length; ci++) {
          if (!keys[ci]) continue;
          var raw = String(config.get(keys[ci]) || "").trim();
          if (!raw) continue;
          el.style = el.style || {};
          el.style.color = normaliseColorValue(raw);
          break;
        }
      });

      var scene = new Scene({
        width: W,
        height: H,
        dir: dir,
        elements: elements,
        configText: resolution.configText,
        config: config,
        aodConfigText: resolution.aodConfigText,
        aodConfig: resolution.aodConfig,
        spriteFolders: resolution.spriteFolders,
        icons: resolution.icons,
        pkg: pkg
      });
      scene.images = images;
      scene.lowerDown = lowerDown;
      // The `/` element needs the month/day rect when the editor moves it.
      elements.forEach(function (el) {
        if (el.kind === "dateSeparator") {
          el.patchRects = { month: monthRect, day: dayRect };
        }
      });
      return scene;
    });
  }

  /**
   * Textually rewrites several config values at once; unknown keys are appended
   * in the `[key] = value` style.  Comments, key order and CRLF survive.
   */
  function setConfigValues(scene, values) {
    var text = scene.configText;
    var pending = new Map();
    Object.keys(values).forEach(function (k) {
      pending.set(k, String(values[k]));
    });
    var lines = text.split(/(\r\n|\n|\r)/);
    var applied = new Set();
    for (var i = 0; i < lines.length; i++) {
      var m = KEY_LINE_RE.exec(lines[i]);
      if (!m) continue;
      var key = m[2].trim();
      if (!pending.has(key)) continue;
      lines[i] = m[1] + m[2] + m[3] + pending.get(key);
      applied.add(key);
    }
    // `split` with a capturing group keeps the separators as odd indices, so the
    // last element of the array is always content (possibly empty).
    var out = lines.join("");
    var missing = [];
    Object.keys(values).forEach(function (k) {
      if (!applied.has(k)) missing.push(k);
    });
    if (missing.length) {
      var eol = /\r\n/.test(text) ? "\r\n" : "\n";
      if (out.length && out.charAt(out.length - 1) !== "\n" && out.charAt(out.length - 1) !== "\r") {
        out += eol;
      }
      var block = missing.map(function (k) {
        return "[" + k + "] = " + values[k] + eol;
      }).join("");
      out += block;
    }
    scene.configText = out;
    scene.config = parseWatchfaceConfigText(out);
    return out;
  }

  /**
   * Reads the full central directory, including entries the package view drops
   * (directories, Thumbs.db, .DS_Store).  Each entry carries its **raw name
   * bytes**, DOS timestamp, flags, method and the original *compressed* payload,
   * so an archiver can rebuild the file without touching entries it does not
   * intend to change.
   */
  function readZipIndex(arrayBuffer) {
    var zip = readCentralDirectory(arrayBuffer);
    var jobs = zip.entries.map(function (e) {
      var localNameLen = u16(zip.dv, e.localOffset + 26);
      var localExtraLen = u16(zip.dv, e.localOffset + 28);
      var nameStart = e.localOffset + 30 + localExtraLen;
      return readEntryBytes(zip, e).then(function (bytes) {
        // CRC / sizes / flags come from the CENTRAL directory: entries written
        // with a data descriptor (general-purpose flag bit 3) carry zeros in
        // their local header, which would produce a corrupt archive if copied.
        return {
          name: e.name,
          rawName: new Uint8Array(zip.bytes.subarray(nameStart, nameStart + localNameLen)),
          rawNameCentral: new Uint8Array(zip.bytes.subarray(e.cdNameOffset, e.cdNameOffset + e.nameLength)),
          isDirectory: e.name.charAt(e.name.length - 1) === "/",
          flags: e.flags,
          usesDataDescriptor: (e.flags & 0x08) !== 0,
          method: e.method,
          time: u16(zip.dv, e.localOffset + 10),
          date: u16(zip.dv, e.localOffset + 12),
          crc32: u32(zip.dv, e.cdOffset + 16),
          compressedSize: e.compSize,
          uncompressedSize: e.uncompSize,
          rawPayload: new Uint8Array(entryPayload(zip, e)),
          bytes: bytes
        };
      });
    });
    // Keep the ORIGINAL entry order: an archiver rebuilding this file should not
    // reshuffle it (byte-for-byte fidelity for everything it does not change).
    return Promise.all(jobs).then(function (entries) {
      return { entries: entries };
    });
  }

  /** CRC-32 (IEEE) over a byte array. */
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

  /**
   * Rasterises `text` into a canvas of exactly `w` x `h` using the same font
   * fitting / centring the preview uses.  The exporter bakes glyph PNGs with
   * this so the baked art matches what the studio previewed.
   */
  function renderTextCell(text, w, h, style, font) {
    return makeTextCell(text, w, h, style || {}, font);
  }

  /* =========================================================================
   * 13. Package
   * =======================================================================*/

  function Package(entries, info, trees, hasCompiledBin) {
    this.entries = entries;
    this.info = info;
    this.trees = trees;
    this.hasCompiledBin = hasCompiledBin;
    this.resolutions = [];
    this._imageCache = new Map();
    this._imagePromises = new Map();
  }

  Package.prototype.entry = function (path) {
    return this.entries.get(path) || null;
  };

  Package.prototype.readText = function (path) {
    var entry = this.entries.get(path);
    if (!entry) return null;
    return decodeConfigText(entry.bytes);
  };

  /** Lazily decodes one image from the archive. */
  Package.prototype.image = function (path) {
    if (this._imageCache.has(path)) return Promise.resolve(this._imageCache.get(path));
    if (this._imagePromises.has(path)) return this._imagePromises.get(path);
    var entry = this.entries.get(path);
    if (!entry) return Promise.resolve(null);
    var self = this;
    var promise = decodeImage(entry.bytes).then(
      function (image) {
        self._imageCache.set(path, image);
        self._imagePromises.delete(path);
        return image;
      },
      function (err) {
        self._imagePromises.delete(path);
        console.warn("COROS renderer: could not decode " + path, err);
        return null;
      }
    );
    this._imagePromises.set(path, promise);
    return promise;
  };

  /** Decodes every sprite + icon image belonging to one resolution tree. */
  Package.prototype.loadTreeImages = function (resolution) {
    if (resolution.__images) return Promise.resolve(resolution.__images);
    if (resolution.__imagesPromise) return resolution.__imagesPromise;
    var paths = [];
    resolution.spriteFolders.forEach(function (folder) {
      folder.files.forEach(function (file) {
        paths.push(file.path);
      });
    });
    resolution.icons.forEach(function (icon) {
      paths.push(icon.path);
    });
    var self = this;
    resolution.__imagesPromise = Promise.all(
      paths.map(function (p) {
        return self.image(p);
      })
    ).then(function () {
      var map = new Map();
      paths.forEach(function (p) {
        var im = self._imageCache.get(p);
        if (im) map.set(p, im);
      });
      resolution.__images = map;
      return map;
    });
    return resolution.__imagesPromise;
  };

  Package.prototype.tree = function (dir) {
    return this.resolutions.filter(function (r) {
      return r.dir === dir;
    })[0] || null;
  };

  /** The master (largest) tree, matching CorosLink's pickPreviewResolution. */
  Package.prototype.previewResolution = function () {
    return this.resolutions.slice().sort(function (a, b) {
      return b.width - a.width;
    })[0] || null;
  };

  /** Prefer the PACE 3 tree, then fall back to another available device. */
  Package.prototype.deviceResolution = function () {
    var pace3 = this.resolutions.find(function(r){ return r.width===240 && r.height===240; });
    if (pace3) return pace3;
    var devices = this.resolutions.filter(function (r) {
      return r.width < 800 && r.height < 800;
    });
    devices.sort(function (a, b) {
      return b.width - a.width;
    });
    return devices[0] || this.previewResolution();
  };

  /** Discovers sprite folders + directly referenced icons for one tree. */
  function discoverResolutionAssets(pkg, tree, configs) {
    var prefix = tree.dir + "/";
    var folderFiles = new Map();
    var iconPaths = [];
    var iconSeen = new Set();

    var directlyReferencedPngs = new Set();
    configs.forEach(function (config) {
      config.forEach(function (value) {
        var v = normalizeAssetPath(value || "");
        if (DIRECT_PNG_RE.test(v)) directlyReferencedPngs.add(v);
      });
    });

    tree.paths.forEach(function (path) {
      var relative = path.slice(prefix.length);
      var m = SPRITE_FILE_RE.exec(relative);
      if (m) {
        var folder = m[1];
        var numbered = folderFiles.get(folder) || new Map();
        numbered.set(Number(m[2]), path);
        folderFiles.set(folder, numbered);
        return;
      }
      if (ICON_RE.test(relative) || POLYGON_RE.test(relative) || directlyReferencedPngs.has(relative)) {
        if (!iconSeen.has(path)) {
          iconSeen.add(path);
          iconPaths.push(path);
        }
      }
    });

    var stateFolders = new Set();
    configs.forEach(function (config) {
      config.forEach(function (value, key) {
        if (/_icon_dir$/.test(key) && value) stateFolders.add(normalizeAssetPath(value));
      });
    });

    var spriteFolders = [];
    folderFiles.forEach(function (numbered, folder) {
      var plain = folder.replace(/^a\//, "");
      var kind =
        stateFolders.has(folder) || stateFolders.has(plain) || STATE_FOLDER_NAME_RE.test(plain)
          ? "state"
          : classifySpriteFolder(new Set(numbered.keys()));
      if (!kind) return;
      var count = kind === "month" ? 12 : kind === "digits" ? 10 : kind === "week" ? 7 : numbered.size;
      var indices = [];
      if (kind === "state") {
        indices = Array.from(numbered.keys()).sort(function (a, b) {
          return a - b;
        });
      } else {
        for (var i = 0; i < count; i++) indices.push(i);
      }
      var files = [];
      indices.forEach(function (index) {
        var path = numbered.get(index);
        if (path) files.push({ index: index, path: path });
      });
      if (!files.length) return;
      spriteFolders.push({ folder: folder, kind: kind, aod: folder === "a" || folder.indexOf("a/") === 0, files: files });
    });
    spriteFolders.sort(function (a, b) {
      return a.folder.localeCompare(b.folder);
    });
    iconPaths.sort();
    return { spriteFolders: spriteFolders, iconPaths: iconPaths, directlyReferencedPngs: directlyReferencedPngs };
  }

  /**
   * Opens a ZIP archive and describes every resolution tree inside it.
   * `o_template_id` is kept as a string because it can exceed
   * Number.MAX_SAFE_INTEGER.
   */
  function openZip(arrayBuffer) {
    var zip = readCentralDirectory(arrayBuffer);
    var wanted = zip.entries.filter(function (e) {
      return !isSkippableName(e.name);
    });

    var pathToEntry = new Map();
    wanted.forEach(function (e) {
      pathToEntry.set(e.name, e);
    });

    return Promise.all(
      wanted.map(function (e) {
        return readEntryBytes(zip, e).then(function (bytes) {
          return { path: e.name, bytes: bytes };
        });
      })
    ).then(function (decoded) {
      var entries = new Map();
      decoded.forEach(function (d) {
        entries.set(d.path, { bytes: d.bytes });
      });

      var info = {};
      if (entries.has("info.json")) {
        try {
          info = JSON.parse(decodeZipName(entries.get("info.json").bytes));
        } catch (err) {
          info = {};
        }
      }
      if (info.o_template_id != null) info.o_template_id = String(info.o_template_id);

      var hasCompiledBin = false;
      entries.forEach(function (_value, path) {
        if (/watchface(_ota)?\.bin$/i.test(path)) hasCompiledBin = true;
      });

      var pkg = new Package(entries, info, [], hasCompiledBin);
      var trees = describeTrees(entries);

      // Attach sprite folders / icons per tree, then load their image sizes.
      var pending = trees.map(function (tree) {
        var configText = entries.has(tree.dir + "/config.txt")
          ? decodeConfigText(entries.get(tree.dir + "/config.txt").bytes)
          : "";
        var config = parseWatchfaceConfigText(configText);
        var aodPath = tree.dir + "/AODconfig.txt";
        var aodConfigText = entries.has(aodPath) ? decodeConfigText(entries.get(aodPath).bytes) : null;
        var aodConfig = aodConfigText ? parseWatchfaceConfigText(aodConfigText) : new Map();
        var assets = discoverResolutionAssets(pkg, tree, [config, aodConfig]);
        var resolution = {
          dir: tree.dir,
          width: tree.width,
          height: tree.height,
          configText: configText,
          config: config,
          aodConfigText: aodConfigText,
          aodConfig: aodConfig,
          hasAod: aodConfig.size > 0,
          spriteFolders: assets.spriteFolders,
          iconPaths: assets.iconPaths,
          icons: []
        };
        pkg.resolutions.push(resolution);
        // Sizes come from the decoded images, so make sure they are decoded.
        var all = [];
        assets.spriteFolders.forEach(function (f) {
          f.files.forEach(function (file) {
            all.push(file.path);
          });
        });
        assets.iconPaths.forEach(function (p) {
          all.push(p);
        });
        return Promise.all(
          all.map(function (p) {
            return pkg.image(p);
          })
        ).then(function () {
          assets.spriteFolders.forEach(function (f) {
            f.files.forEach(function (file) {
              var im = pkg._imageCache.get(file.path);
              var size = im ? sourceSize(im) : { width: 0, height: 0 };
              file.width = size.width;
              file.height = size.height;
            });
          });
          assets.iconPaths.forEach(function (p) {
            var im = pkg._imageCache.get(p);
            var size = im ? sourceSize(im) : { width: 0, height: 0 };
            resolution.icons.push({ path: p, width: size.width, height: size.height });
          });
        });
      });

      return Promise.all(pending).then(function () {
        pkg.resolutions.sort(function (a, b) {
          return a.width - b.width || a.dir.localeCompare(b.dir);
        });
        return pkg;
      });
    });
  }

  /* =========================================================================
   * 14. setElementBounds
   * =======================================================================*/

  /**
   * Rewrites one element's geometry in `scene.configText` in place (preserving
   * comments, key order and CRLF) and refreshes the parsed config map.
   * Returns the patched text.
   */
  function setElementBounds(scene, elementId, bounds) {
    var el = scene.element(elementId);
    if (!el) throw new Error("Unknown element: " + elementId);
    var merged = Object.assign({}, el.bounds, bounds);
    el.bounds = merged;
    if (el.kind === "analog") {
      // All hands and their pivot share time_center_pos in the firmware.
      // Moving any one of them therefore moves the whole mechanism.
      var cx = merged.x + el.posOrigin.x;
      var cy = merged.y + el.posOrigin.y;
      scene.elements.forEach(function (other) {
        if (other.kind !== "analog") return;
        other.center = { x: cx, y: cy };
        other.bounds = Object.assign({}, other.bounds, {
          x: cx - other.posOrigin.x,
          y: cy - other.posOrigin.y
        });
      });
    }
    scene.configText = scene.patchConfig(elementId, merged);
    scene.config = parseWatchfaceConfigText(scene.configText);
    return scene.configText;
  }

  /* =========================================================================
   * 15. Exports
   * =======================================================================*/

  var api = {
    VERSION: VERSION,
    openZip: openZip,
    buildScene: buildScene,
    setElementBounds: setElementBounds,
    setConfigValues: setConfigValues,
    // lower-level helpers, useful for an editor or for tests
    readZipIndex: readZipIndex,
    crc32: crc32,
    renderTextCell: renderTextCell,
    supportsBatteryRing, batteryRingBox, batteryRingFrame, batteryPreviewStateIndex,
    dialFontNames: Object.keys(dialFonts).filter(name=>!dialFonts[name].internal),
    isDialFont: name=>Object.hasOwn(dialFonts,name),
    tabularSarasa: tabularSarasa,
    customCellSize: customCellSize,
    /** 精灵字形按 scale 放大（导出器烘焙同一张图，预览/手表才不会差几个像素）。 */
    scaleSpriteCell: scaleSpriteCell,
    /** 绝对定位字形组的整体缩放（宿主逐元素绘制时用；scene.draw 内部已处理）。 */
    fixedGlyphGroups: scaledGlyphGroups,
    controlDash: controlDash,
    glyphGroupShift: glyphGroupShift,
    /** 界面几何的唯一口径：画出来的矩形（含整串位移与 style scale）+ 它的反解。 */
    paintedRect: paintedRect,
    paintRects: paintRects,
    boundsForPaintedRect: boundsForPaintedRect,
    boundsDeltaForPaintedMove: boundsDeltaForPaintedMove,
    parseWatchfaceConfigText: parseWatchfaceConfigText,
    parseConfigPos: parseConfigPos,
    parseConfigRect: parseConfigRect,
    classifySpriteFolder: classifySpriteFolder,
    layoutGroupForConfigKey: layoutGroupForConfigKey,
    corosWeekdayIndex: corosWeekdayIndex,
    corosMonthSpriteIndex: corosMonthSpriteIndex,
    WEEKDAY_LABELS: WEEKDAY_LABELS,
    MONTH_LABELS: MONTH_LABELS,
    FIXED_METRICS: FIXED_METRICS,
    COMPLICATIONS: COMPLICATIONS,
    CONTROL_STATUS: CONTROL_STATUS,
    TIME_PARTS: TIME_PARTS,
    DATE_PARTS: DATE_PARTS,
    LAYOUT_GROUPS: LAYOUT_GROUPS,
    Scene: Scene,
    Package: Package
  };

  global.CorosWatchface = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : this);

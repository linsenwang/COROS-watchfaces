/*
 * zipgate.mjs — 只读导出包的往返门禁。
 *
 * 这是 A 的验收口径：把导出包重新打开，**只凭 zip 自己的 config.txt + PNG** 建场景并渲染
 * （不传 styleOverrides、不传字体/缩放、不传可见性），再和「导出前的设计预览」比 alpha
 * 掩码 IoU。固件手上没有设计侧状态，所以这才是"手表会看到什么"。
 *
 * 预览侧用的是导出流程自己算的基准画布（可导出子集：几何 + 字体烘焙 + 颜色 + 显隐，
 * 排除旋转/不透明度/字距这些本来就不导出的效果），和导出器 verify 的基准一致。
 */
export function pageZipGate(input) {
  const S = window.CorosFaceStudio.state;
  const CW = window.CorosWatchface;
  const ctxIn = (S.exportCtx && S.exportCtx.input) || {};
  const before = ctxIn.beforeCanvases || {};
  // 时间与示例数值要和应用内校验用的完全一致，否则两边画的是不同时刻
  const time = input.time || ctxIn.time;
  const values = input.values || ctxIn.values || {};
  const bin = atob(input.zipB64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

  const maskOf = (canvas) => {
    const w = canvas.width, h = canvas.height;
    const d = canvas.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    const m = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < m.length; i++, p += 4) m[i] = d[p + 3] > 100 ? 1 : 0;
    return m;
  };

  return CW.openZip(bytes.buffer).then(async (pkg) => {
    const trees = [];
    for (const res of pkg.resolutions) {
      const dir = res.dir;
      const b = before[dir];
      const entry = { dir, width: res.width };
      if (!b) { entry.error = "没有预览基准画布（导出流程没准备这一棵）"; trees.push(entry); continue; }
      // 只给「时间 + 示例数值」，其余一律不传：这就是固件视角。
      const scene = await CW.buildScene(pkg, dir, {});
      const w = b.width, h = b.height;
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.save();
      ctx.scale(w / scene.width, h / scene.height);
      scene.draw(ctx, { time: time, values: values });
      ctx.restore();

      const A = maskOf(b), B = maskOf(c);
      let both = 0, onlyBefore = 0, onlyAfter = 0;
      for (let i = 0; i < A.length; i++) {
        if (A[i] && B[i]) both++;
        else if (A[i]) onlyBefore++;
        else if (B[i]) onlyAfter++;
      }
      const union = both + onlyBefore + onlyAfter;
      entry.iou = union ? both / union : 1;
      entry.both = both; entry.onlyBefore = onlyBefore; entry.onlyAfter = onlyAfter;
      // 逐像素一致率：有设计背景时 alpha 掩码会失去分辨力，这个指标始终灵敏
      const ra = b.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
      const rb = c.getContext("2d", { willReadFrequently: true }).getImageData(0, 0, w, h).data;
      let same = 0, same1 = 0, same8 = 0, worst = 0;
      for (let i = 0, p = 0; i < w * h; i++, p += 4) {
        const d = Math.max(Math.abs(ra[p] - rb[p]), Math.abs(ra[p + 1] - rb[p + 1]),
                           Math.abs(ra[p + 2] - rb[p + 2]), Math.abs(ra[p + 3] - rb[p + 3]));
        if (d > worst) worst = d;
        if (d === 0) same++;
        if (d <= 1) same1++;
        if (d <= 8) same8++;
      }
      entry.match = same / (w * h);
      entry.match1 = same1 / (w * h);
      entry.match8 = same8 / (w * h);
      entry.worstPixel = worst;
      entry.matchSame = same; entry.matchTotal = w * h;
      // 元素清单（导出包里这一棵树到底有什么）——用来确认结构上的改动真的写进去了
      entry.elements = scene.elements.map((e) => e.id);
      entry.config = {
        format: (res.config.get("watchface_time_format") || "").trim(),
        hourHighPos: res.config.get("time_hour_high_pos"),
        hourHighFont: res.config.get("time_hour_high_font"),
        autoRect: res.config.get("autoalign_time_rect")
      };
      trees.push(entry);
    }
    // 有设计背景时 alpha 掩码会退化，这时逐像素一致率才是判据
    const hasBg = !!(S.bg && S.bg.mode && S.bg.mode !== "none");
    return { trees, hasBackground: hasBg };
  });
}

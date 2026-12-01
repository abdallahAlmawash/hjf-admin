// لوحة توقيع باليد أو بالقلم أو بالفأرة، وتُخرج صورة PNG شفافة مقصوصة على حدود التوقيع
export function sigPad(canvas) {
  const ctx = canvas.getContext("2d");
  let drawing = false, dirty = false, last = null;
  const fit = () => {
    const r = canvas.getBoundingClientRect(), k = devicePixelRatio || 1;
    canvas.width = Math.round(r.width * k); canvas.height = Math.round(r.height * k);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.lineWidth = 2.4; ctx.lineCap = ctx.lineJoin = "round"; ctx.strokeStyle = "#14213d";
    dirty = false;
  };
  const pos = (e) => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  canvas.style.touchAction = "none";
  canvas.addEventListener("pointerdown", (e) => { drawing = true; last = pos(e); canvas.setPointerCapture(e.pointerId); ctx.beginPath(); ctx.arc(last.x, last.y, 1.1, 0, 7); ctx.fillStyle = ctx.strokeStyle; ctx.fill(); dirty = true; });
  canvas.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    const p = pos(e);
    ctx.beginPath(); ctx.moveTo(last.x, last.y);
    ctx.quadraticCurveTo(last.x, last.y, (last.x + p.x) / 2, (last.y + p.y) / 2); ctx.lineTo(p.x, p.y); ctx.stroke();
    last = p; dirty = true;
  });
  ["pointerup", "pointercancel", "pointerleave"].forEach((t) => canvas.addEventListener(t, () => (drawing = false)));
  fit();
  return {
    clear: fit,
    isEmpty: () => !dirty,
    /** صورة مقصوصة على حدود الحبر */
    toDataURL() {
      const { width: w, height: h } = canvas, px = ctx.getImageData(0, 0, w, h).data;
      let x0 = w, y0 = h, x1 = 0, y1 = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 10) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      if (x1 <= x0) return "";
      const pad = 8, c = document.createElement("canvas");
      const cw = x1 - x0 + pad * 2, ch = y1 - y0 + pad * 2, s = Math.min(1, 600 / cw);
      c.width = Math.round(cw * s); c.height = Math.round(ch * s);
      c.getContext("2d").drawImage(canvas, x0 - pad, y0 - pad, cw, ch, 0, 0, c.width, c.height);
      return c.toDataURL("image/png");
    },
  };
}

/** بصمة ثابتة لمحتوى العقد: المفاتيح مرتبة حتى تتطابق في المتصفح والخادم */
export function canonical(x) {
  if (Array.isArray(x)) return `[${x.map(canonical).join(",")}]`;
  if (x && typeof x === "object") return `{${Object.keys(x).sort().map((k) => JSON.stringify(k) + ":" + canonical(x[k])).join(",")}}`;
  return JSON.stringify(x ?? null);
}
export const docFingerprintText = (d) => `${d.ref_no}|${d.issue_date}|${canonical(d.data || {})}`;

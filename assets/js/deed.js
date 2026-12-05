// قراءة صك العقار (PDF) داخل المتصفح، بدون رفعه لأي خدمة خارجية.
// يستخرج: رقم الصك وتاريخه، رقم القطعة والمخطط، الحي والمدينة، المساحة، الأطوال والحدود،
// والصور المضمّنة في الصك (الكروكي). النتيجة اقتراح يراجعه الموظف قبل الحفظ.
import { pdfLines, norm } from "./ejar.js";

let pdfjs;
async function lib() {
  if (pdfjs) return pdfjs;
  pdfjs = await import("../vendor/pdfjs/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
  return pdfjs;
}

export const DIRS = ["شمالاً", "جنوباً", "شرقاً", "غرباً"];
const DIR_RE = ["شمال", "جنوب", "شرق", "غرب"];
const N = (s) => norm(s).replace(/[۰-۹]/g, (c) => "۰۱۲۳۴۵۶۷۸۹".indexOf(c)).replace(/[٫]/g, ".").replace(/[٬]/g, ",").replace(/[أإآ]/g, "ا").replace(/‏|‎|‪|‫|‬|⁦|⁧|⁩/g, "")
  .replace(/\)(\s*[0-9][0-9.,]*\s*)\(/g, "($1)"); // أقواس معكوسة في نص PDF العربي
const clean = (s) => String(s || "").replace(/^[\s:：.\-–،,()]+|[\s:：.\-–،,(]+$/g, "").replace(/\s+/g, " ").trim();
const num = (s) => { const x = Number(String(s || "").replace(/,/g, "")); return Number.isFinite(x) && x > 0 ? x : null; };

/** يحوّل نص الصك إلى بيانات (كل حقل قد يكون null إن لم يُعثر عليه) */
export function parseDeed(lines) {
  const T = lines.map(N);
  const all = T.join(" \n ");
  const flat = all.replace(/\s*\n\s*/g, " ");
  const first = (res, src = flat) => { for (const re of res) { const m = src.match(re); if (m) return clean(m[1]); } return null; };
  const out = {};

  out.deed_no = first([/رقم\s*(?:الصك|الوثيقة|وثيقة\s*التملك)\s*[:：]?\s*(\d{8,16})/, /(\d{10,16})\s*[:：]?\s*رقم\s*(?:الصك|الوثيقة)/, /صك\s*(?:رقم|الملكية\s*رقم)\s*[:：]?\s*(\d{8,16})/])
    || (flat.match(/\b([2-9]\d{11})\b/) || [])[1] || null;
  const H = /(1[34]\d{2}\s*[/\-.]\s*\d{1,2}\s*[/\-.]\s*\d{1,2}|\d{1,2}\s*[/\-.]\s*\d{1,2}\s*[/\-.]\s*1[34]\d{2})/;
  const hd = first([new RegExp(`(?:التاريخ|تاريخ\\s*(?:الصك|الوثيقة|الاصدار))\\s*[:：]?\\s*${H.source}`), new RegExp(`${H.source}\\s*هـ?\\s*[:：]?\\s*(?:التاريخ|تاريخ)`)]);
  out.deed_date = hd ? hijriTxt(hd) : null;

  out.parcel_no = first([/رقم\s*القطعة\s*[:：]?\s*([0-9A-Za-zا-ي]+(?:\s*[/\-]\s*[0-9A-Za-zا-ي]+)?)/, /قطعة\s*(?:الارض|الأرض)?\s*(?:رقم|رقمها)\s*[:：]?\s*\(?\s*([0-9]+(?:\s*[/\-]\s*[0-9A-Za-zا-ي]+)?)/, /القطعة\s*رقم\s*\(?\s*([0-9]+(?:\s*[/\-]\s*[0-9A-Za-zا-ي]+)?)/,
    /قطع(?:ة|ه)?\s*(?:الارض)?\s*(?:رقم)?\s*\(?\s*([0-9]+\s*(?:و|،|,)\s*[0-9]+)/]);
  out.plan_no = first([/رقم\s*المخطط\s*[:：]?\s*([0-9]+(?:\s*[/\-]\s*[0-9A-Za-zا-ي]+)*)/, /المخطط\s*(?:المعتمد\s*)?(?:رقم|رقمه)\s*[:：]?\s*\(?\s*([0-9]+(?:\s*[/\-]\s*[0-9A-Za-zا-ي]+)*)/, /مخطط\s*(?:رقم)?\s*\(?\s*([0-9]+(?:\s*[/\-]\s*[0-9A-Za-zا-ي]+)*)/]);
  if (out.plan_no) out.plan_no = out.plan_no.replace(/\s+/g, "");
  if (out.parcel_no) out.parcel_no = out.parcel_no.replace(/\s*([/\-])\s*/g, "$1");

  out.district = first([/(?:اسم\s*)?الحي\s*[:：]\s*([^\n:：،,.]+?)(?=\s+(?:المدينة|رقم|المساحة|البلدية)|\s*[\n،,.]|$)/, /(?:في|ب)\s*حي\s+([^\n،,.]+?)(?=\s*(?:ب?مدينة|بال|في\s|من\s|و?حدود|،|,|\.|$))/, /حي\s+([^\n\s،,.]+(?:\s+[^\n\s،,.:]+)?)/]);
  if (out.district) out.district = out.district.replace(/^حي\s+/, "").replace(/\s+(?:بمدينة|مدينة).*$/, "");
  out.city = first([/المدينة\s*[:：]\s*([^\n:：،,.\s]+(?:\s+[^\n:：،,.\s]+)?)(?=\s+(?:الحي|رقم|المساحة)|\s*[\n،,.]|$)/, /ب?مدينة\s+([^\n\s،,.]+(?:\s+(?:المكرمة|المنورة))?)/, /(?:محافظة)\s+([^\n\s،,.]+)/]);

  const area = first([/(?:ومساحتها|مساحتها|المساحة|بمساحة|مساحة\s*العقار|مساحة\s*الارض)\s*(?:\(\s*م\s*2?\s*\)|م2|م٢)?\s*(?:الاجمالية)?\s*[:：]?\s*(?:قدرها|وقدرها)?\s*\(?\s*([0-9][0-9,]*(?:\.[0-9]+)?)/,
    /([0-9][0-9,]*(?:\.[0-9]+)?)\s*\)?\s*(?:م2|م٢|متر\s*مربع|مترا\s*مربعا|متراً\s*مربعاً)/]);
  out.area = num(area);

  // الأطوال والحدود: في نص الصك "شمالاً: شارع عرض 15م بطول: 20 متر"، أو في جدول "شمال | 20 | شارع"
  const bounds = [];
  DIR_RE.forEach((d, k) => {
    const others = DIR_RE.filter((x) => x !== d).join("|");
    const re = new RegExp(`${d}(?:ا|اً)?\\s*[:：]?\\s*(.{0,160}?)\\s*(?:بطول|وبطول|بطوله|وطوله|طوله|الطول)\\s*[:：]?\\s*\\(?\\s*([0-9]+(?:\\.[0-9]+)?)\\s*\\)?\\s*(?:م|متر|مترا|متر\\s*طولي)?(?=\\s|$|،|,|\\.)`);
    let m = flat.match(re), len = null, desc = null;
    if (m && !new RegExp(`(?:^|\\s)(?:${others})(?:ا|اً)?\\s*[:：]`).test(m[1])) { desc = clean(m[1]); len = m[2]; }
    else {
      // جدول: سطر يبدأ بالاتجاه وفيه رقم الطول والحد
      const line = T.find((l) => l.length < 90 && new RegExp(`^\\s*${d}(?:ا|اً)?(?:\\s|$|[:：])`).test(l) && /[0-9]/.test(l));
      if (line) {
        const rest = line.replace(new RegExp(`${d}(?:ا|اً)?\\s*[:：]?`), " ");
        const lm = rest.match(/(?:بطول|طول)?\s*[:：]?\s*\(?\s*([0-9]+(?:\.[0-9]+)?)\s*\)?\s*(?:م|متر)?(?=\s|$)/);
        if (lm) { len = lm[1]; desc = clean(rest.replace(lm[0], " ").replace(/(?:بطول|الطول|متر)/g, " ")); }
      }
    }
    if (len || desc) bounds.push({ dir: DIRS[k], len: len || "", desc: (desc || "").replace(/\s*(?:بطول|وبطول)\s*$/, "").slice(0, 160) });
  });
  out.bounds = bounds;
  out.found = ["deed_no", "deed_date", "parcel_no", "plan_no", "district", "city", "area"].filter((k) => out[k]).length + (bounds.length ? 1 : 0);
  return out;
}

function hijriTxt(s) {
  const p = s.split(/\s*[/\-.]\s*/);
  const [y, m, d] = p[0].length === 4 ? p : [p[2], p[1], p[0]];
  return `${y}/${String(m).padStart(2, "0")}/${String(d).padStart(2, "0")} هـ`;
}

/** يقرأ نص الصك ويحلّله */
export async function readDeed(file) {
  const lines = await pdfLines(file);
  return { lines, ...parseDeed(lines) };
}

/**
 * الصور المضمّنة في الصك (الكروكي عادة) وصور الصفحات كاملة كبديل.
 * يرجع [{kind:"img"|"page", page, w, h, canvas}] مرتبة: الصور الكبيرة أولاً.
 */
export async function deedImages(file, { maxPages = 4 } = {}) {
  const { getDocument, OPS } = await lib();
  const doc = await getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, disableFontFace: true }).promise;
  const imgs = [], pages = [];
  const getObj = (store, id) => new Promise((res) => { const t = setTimeout(() => res(null), 4000); try { store.get(id, (o) => { clearTimeout(t); res(o); }); } catch { clearTimeout(t); res(null); } });
  for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
    const page = await doc.getPage(p);
    // صورة الصفحة كاملة (يُقص منها لاحقاً إن لزم)
    const vp = page.getViewport({ scale: 1.6 });
    const pc = document.createElement("canvas"); pc.width = Math.round(vp.width); pc.height = Math.round(vp.height);
    await page.render({ canvasContext: pc.getContext("2d"), viewport: vp }).promise;
    pages.push({ kind: "page", page: p, w: pc.width, h: pc.height, canvas: pc });
    // الصور المضمّنة
    try {
      const ops = await page.getOperatorList();
      const seen = new Set();
      for (let i = 0; i < ops.fnArray.length; i++) {
        if (ops.fnArray[i] !== OPS.paintImageXObject) continue;
        const id = ops.argsArray[i][0]; if (seen.has(id)) continue; seen.add(id);
        const o = await getObj(id.startsWith("g_") ? page.commonObjs : page.objs, id);
        const c = o && toCanvas(o);
        if (!c || c.width < 120 || c.height < 120) continue;                      // شعارات وأيقونات صغيرة
        if (Math.abs(c.width - c.height) < 4 && c.width < 600 && isQr(c)) continue; // رمز QR
        imgs.push({ kind: "img", page: p, w: c.width, h: c.height, canvas: c });
      }
    } catch { /* بعض الملفات لا تسمح بقراءة الصور، نكتفي بصور الصفحات */ }
  }
  imgs.sort((a, b) => b.w * b.h - a.w * a.h);
  return [...imgs.slice(0, 6), ...pages];
}

function toCanvas(o) {
  const c = document.createElement("canvas");
  if (o.bitmap) { c.width = o.bitmap.width; c.height = o.bitmap.height; c.getContext("2d").drawImage(o.bitmap, 0, 0); return c; }
  if (!o.data || !o.width || !o.height) return null;
  c.width = o.width; c.height = o.height;
  const ctx = c.getContext("2d"), id = ctx.createImageData(o.width, o.height), px = o.width * o.height;
  if (o.kind === 3 || o.data.length === px * 4) id.data.set(o.data.subarray(0, px * 4));
  else if (o.kind === 2 || o.data.length === px * 3) for (let i = 0, j = 0; i < px; i++) { id.data[j++] = o.data[i * 3]; id.data[j++] = o.data[i * 3 + 1]; id.data[j++] = o.data[i * 3 + 2]; id.data[j++] = 255; }
  else if (o.kind === 1) { const row = (o.width + 7) >> 3; for (let y = 0; y < o.height; y++) for (let x = 0; x < o.width; x++) { const b = (o.data[y * row + (x >> 3)] >> (7 - (x & 7))) & 1, v = b ? 255 : 0, j = (y * o.width + x) * 4; id.data[j] = id.data[j + 1] = id.data[j + 2] = v; id.data[j + 3] = 255; } }
  else return null;
  ctx.putImageData(id, 0, 0);
  return c;
}

// رمز QR: أبيض وأسود فقط تقريباً
function isQr(c) {
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  let bw = 0, n = 0;
  for (let i = 0; i < d.length; i += 4 * 37) { n++; const r = d[i], g = d[i + 1], b = d[i + 2]; if ((r < 40 && g < 40 && b < 40) || (r > 215 && g > 215 && b > 215)) bw++; }
  return bw / n > 0.97;
}

/** يقص منطقة من صورة (نسب من 0 إلى 1) ويصغّرها، ويرجع JPEG */
export function canvasToJpeg(src, crop = { x: 0, y: 0, w: 1, h: 1 }, max = 1600) {
  const sx = Math.round(crop.x * src.width), sy = Math.round(crop.y * src.height), sw = Math.max(1, Math.round(crop.w * src.width)), sh = Math.max(1, Math.round(crop.h * src.height));
  const k = Math.min(1, max / Math.max(sw, sh));
  const c = document.createElement("canvas"); c.width = Math.round(sw * k); c.height = Math.round(sh * k);
  const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob(res, "image/jpeg", 0.88));
}

/** صورة يرفعها الموظف (png/jpg/heic من الجوال) → JPEG بحجم معقول */
export async function imageFileToJpeg(file, max = 1600) {
  const bmp = await createImageBitmap(file);
  const c = document.createElement("canvas"); c.width = bmp.width; c.height = bmp.height; c.getContext("2d").drawImage(bmp, 0, 0);
  return canvasToJpeg(c, undefined, max);
}

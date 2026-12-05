// معاينة الملفات المرفوعة (PDF أو صورة) داخل الصفحة: مصغّر صغير، وعند الضغط نافذة مكبّرة مع خيار التحميل.
// الملف يُجلب كـ blob (سياسة CSP تسمح بـ blob: للصور ولا تسمح بروابط Supabase مباشرة)، وPDF يُرسم بـ pdf.js على canvas.
import { esc, toast, errText } from "./ui.js";

let pdfjs;
async function pdfLib() {
  if (pdfjs) return pdfjs;
  pdfjs = await import("../vendor/pdfjs/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
  return pdfjs;
}

const REG = new Map();   // key → { get, name, mime }
const BLOBS = new Map(); // key → Promise<Blob>
const THUMBS = new Map(); // key → Promise<string|null> (رابط صورة المصغّر)

const extOf = (s) => (String(s || "").match(/\.([a-z0-9]{2,5})(?:$|\?)/i)?.[1] || "").toLowerCase();
export function kindOf(name, mime) {
  const m = String(mime || "").toLowerCase(), e = extOf(name);
  if (m === "application/pdf" || e === "pdf") return "pdf";
  if (m.startsWith("image/") || ["jpg", "jpeg", "png", "webp", "gif"].includes(e)) return "img";
  return "other";
}
const canPreview = (name, mime) => kindOf(name, mime) !== "other";

function blobOf(key) {
  if (!BLOBS.has(key)) {
    const r = REG.get(key);
    const p = (async () => {
      const u = await r.get();
      if (!u) throw new Error("الملف غير متاح في هذا العرض");
      const res = await fetch(u);
      if (!res.ok) throw new Error("تعذّر جلب الملف");
      return res.blob();
    })();
    p.catch(() => BLOBS.delete(key));
    BLOBS.set(key, p);
  }
  return BLOBS.get(key);
}
async function realKind(key) {
  const r = REG.get(key), k = kindOf(r.name, r.mime);
  if (k !== "other") return k;
  const b = await blobOf(key);
  return b.type === "application/pdf" ? "pdf" : b.type.startsWith("image/") ? "img" : "other";
}

async function renderPage(page, width) {
  const v1 = page.getViewport({ scale: 1 }), scale = width / v1.width, vp = page.getViewport({ scale });
  const c = document.createElement("canvas"); c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
  const ctx = c.getContext("2d"); ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return c;
}

/* ---------------- المصغّر ---------------- */
let active = 0; const queue = [];
const slot = () => new Promise((res) => (active < 3 ? (active++, res()) : queue.push(res)));
const done = () => { const n = queue.shift(); if (n) n(); else active--; };

function thumbOf(key) {
  if (!THUMBS.has(key)) {
    THUMBS.set(key, (async () => {
      await slot();
      try {
        const k = await realKind(key), b = await blobOf(key);
        if (k === "img") return URL.createObjectURL(b);
        if (k !== "pdf") return null;
        const L = await pdfLib(), doc = await L.getDocument({ data: new Uint8Array(await b.arrayBuffer()) }).promise;
        const c = await renderPage(await doc.getPage(1), 220); doc.destroy();
        return c.toDataURL("image/jpeg", 0.8);
      } catch { THUMBS.delete(key); return null; } finally { done(); }
    })());
  }
  return THUMBS.get(key);
}

let seq = 0;
/**
 * زر مصغّر الملف. get: دالة ترجع رابط الملف (موقّع أو blob)، وkey ثابت للملف (المسار مثلاً) ليُعاد استخدامه.
 * size: "sm" للجداول (افتراضي) أو "md".
 */
export function fileThumb({ key, get, name = "", mime = "", title = "", size = "sm" }) {
  if (!key) key = "k" + ++seq;
  REG.set(key, { get, name, mime, title: title || name });
  const k = kindOf(name, mime);
  return `<button type="button" class="fthumb ${size}" data-pv="${esc(key)}" title="${esc(title || name || "معاينة")}" aria-label="معاينة ${esc(title || name)}">
    <span class="ph">${k === "img" ? "صورة" : k === "pdf" ? "PDF" : "ملف"}</span></button>`;
}

let io;
/** يربط المصغّرات داخل root: تحميل كسول عند الظهور، والضغط يفتح المعاينة */
export function bindThumbs(root = document) {
  io ||= new IntersectionObserver((ents) => ents.forEach((e) => { if (e.isIntersecting) { io.unobserve(e.target); fill(e.target); } }), { rootMargin: "200px" });
  root.querySelectorAll("[data-pv]:not([data-pvb])").forEach((b) => {
    b.dataset.pvb = "1";
    b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); openPreview(b.dataset.pv); });
    io.observe(b);
  });
}
async function fill(b) {
  b.classList.add("ld");
  const src = await thumbOf(b.dataset.pv);
  b.classList.remove("ld");
  if (src) { const im = new Image(); im.alt = ""; im.src = src; b.querySelector(".ph")?.remove(); b.prepend(im); b.classList.add("ok"); }
}

/* ---------------- نافذة المعاينة ---------------- */
let dl;
function dlgEl() {
  if (dl) return dl;
  dl = document.createElement("dialog"); dl.className = "pvdlg";
  dl.innerHTML = `<div class="pvbar"><b class="pvt"></b><div class="sp"></div>
      <button type="button" class="btn ghost sm" data-z="-">−</button><button type="button" class="btn ghost sm" data-z="+">+</button>
      <a class="btn sec sm" data-dl download>تحميل</a><button type="button" class="btn sm" data-x>إغلاق</button></div>
    <div class="pvbody"></div>`;
  document.body.appendChild(dl);
  dl.querySelector("[data-x]").addEventListener("click", () => dl.close());
  dl.addEventListener("click", (e) => { if (e.target === dl) dl.close(); });
  dl.addEventListener("close", () => { const a = dl.querySelector("[data-dl]"); if (a.href.startsWith("blob:")) URL.revokeObjectURL(a.href); a.removeAttribute("href"); dl.querySelector(".pvbody").innerHTML = ""; dl._gen = (dl._gen || 0) + 1; });
  dl.querySelectorAll("[data-z]").forEach((z) => z.addEventListener("click", () => { dl._zoom = Math.min(3, Math.max(0.5, (dl._zoom || 1) + (z.dataset.z === "+" ? 0.25 : -0.25))); dl._draw?.(); }));
  return dl;
}

/** يفتح المعاينة لملف مسجّل بمفتاحه، أو مباشرة: openPreview({ get, name, mime, title }) */
export async function openPreview(keyOrSpec) {
  let key = keyOrSpec;
  if (typeof keyOrSpec === "object") { key = keyOrSpec.key || "k" + ++seq; REG.set(key, { ...keyOrSpec, title: keyOrSpec.title || keyOrSpec.name }); }
  const r = REG.get(key); if (!r) return;
  const d = dlgEl(), body = d.querySelector(".pvbody"), gen = (d._gen = (d._gen || 0) + 1);
  d.querySelector(".pvt").textContent = r.title || r.name || "معاينة";
  body.innerHTML = '<div class="pvmsg"><span class="spinner"></span> جارٍ فتح الملف</div>';
  d._zoom = 1; d._draw = null;
  if (!d.open) d.showModal();
  try {
    const [k, b] = await Promise.all([realKind(key), blobOf(key)]);
    if (gen !== d._gen) return;
    const a = d.querySelector("[data-dl]"); a.href = URL.createObjectURL(b); a.download = r.name || (k === "pdf" ? "ملف.pdf" : "صورة");
    if (k === "img") {
      const im = new Image(); im.src = a.href; im.alt = r.title || ""; im.className = "pvimg";
      body.innerHTML = ""; body.appendChild(im);
      d._draw = () => { im.style.width = d._zoom === 1 ? "" : `${d._zoom * 100}%`; im.style.maxWidth = d._zoom === 1 ? "" : "none"; };
      im.addEventListener("click", () => { d._zoom = d._zoom === 1 ? 2 : 1; d._draw(); });
    } else if (k === "pdf") {
      const L = await pdfLib(), doc = await L.getDocument({ data: new Uint8Array(await b.arrayBuffer()) }).promise;
      const draw = async () => {
        const g = d._gen, z = d._zoom, w = Math.min(body.clientWidth - 24, 900) * z, dpr = Math.min(2, devicePixelRatio || 1);
        body.innerHTML = "";
        for (let i = 1; i <= doc.numPages; i++) {
          if (g !== d._gen || z !== d._zoom) return;
          const c = await renderPage(await doc.getPage(i), w * dpr); c.style.width = w + "px"; c.className = "pvpage";
          if (g !== d._gen || z !== d._zoom) return;
          body.appendChild(c);
        }
        if (doc.numPages > 1) body.insertAdjacentHTML("beforeend", `<div class="pvmsg">${doc.numPages} صفحات</div>`);
      };
      d._draw = draw; await draw();
    } else {
      body.innerHTML = '<div class="pvmsg">هذا النوع لا يُعرض هنا. استخدم زر التحميل.</div>';
    }
  } catch (x) {
    if (gen === d._gen) body.innerHTML = `<div class="pvmsg">${esc(errText(x))}</div>`;
  }
}

/** يحوّل زراً موجوداً (عرض وتنزيل) إلى فتح معاينة بدل تبويب جديد */
export const previewOr = async (spec) => {
  try { if (canPreview(spec.name, spec.mime) || !spec.name) return await openPreview(spec); const u = await spec.get(); if (u) window.open(u, "_blank", "noopener"); else toast("الملف غير متاح في هذا العرض"); }
  catch (x) { toast(errText(x), true); }
};

// تحويل قالب HTML إلى ملف PDF مقفول.
// الصفحة تُرسم كصورة عالية الدقة (≈300 نقطة/بوصة) فلا يمكن تعديل نصها، والملف مشفّر
// بصلاحية الطباعة فقط (لا تعديل، لا نسخ، لا استخراج صفحات).
import { COMPANY } from "./config.js";

const PAGE = { a5l: { w: 210, h: 148, orientation: "landscape", format: "a5" }, a4: { w: 210, h: 297, orientation: "portrait", format: "a4" } };

async function fontsReady() {
  await Promise.all([
    document.fonts.load('400 16px "Amiri"'), document.fonts.load('700 16px "Amiri"'),
    document.fonts.load('400 16px "IBM Plex Sans Arabic"'), document.fonts.load('600 16px "IBM Plex Sans Arabic"'),
    document.fonts.load('700 16px "IBM Plex Sans Arabic"'),
  ]);
  await document.fonts.ready;
}

async function imagesReady(root) {
  await Promise.all([...root.querySelectorAll("img")].map((im) =>
    im.complete && im.naturalWidth ? null : new Promise((r) => { im.onload = im.onerror = r; })));
}

export async function renderToPdf(el, { size = "a5l", title = "", ref = "" } = {}) {
  const p = PAGE[size];
  // مساحة رسم خارج الشاشة بالحجم الحقيقي
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-10000px;top:0;z-index:-1;pointer-events:none";
  host.appendChild(el);
  document.body.appendChild(host);
  try {
    await fontsReady();
    await imagesReady(el);
    // مستند A4 أطول من صفحة (كشف حساب كثير البنود): يُقسَّم على صفحات عند حدود الصفوف
    const pxPerMm = el.offsetWidth / p.w, pagePx = p.h * pxPerMm;
    if (size === "a4" && el.offsetHeight > pagePx + 2) return await slicedPdf(el, p, pxPerMm, { title, ref });
    const canvas = await window.htmlToImage.toCanvas(el, { pixelRatio: 3.4, backgroundColor: "#FFFEFB", cacheBust: false });
    const img = canvas.toDataURL("image/jpeg", 0.92);
    const owner = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const pdf = new window.jspdf.jsPDF({
      orientation: p.orientation, unit: "mm", format: p.format, compress: true,
      encryption: { userPassword: "", ownerPassword: owner, userPermissions: ["print"] },
    });
    pdf.setProperties({ title: title || ref, subject: ref, author: COMPANY.nameEn, creator: "HJF Admin", keywords: ref });
    pdf.addImage(img, "JPEG", 0, 0, p.w, p.h, undefined, "FAST");
    const blob = pdf.output("blob");
    blob.preview = canvas.toDataURL("image/jpeg", 0.8);
    return blob;
  } finally {
    host.remove();
  }
}

async function slicedPdf(el, p, pxPerMm, { title, ref }) {
  const top = el.getBoundingClientRect().top, H = el.offsetHeight, pagePx = p.h * pxPerMm;
  const cuts = [...el.querySelectorAll("tr, h3, p, table.tot, .box2, .tt, header.hd, footer")].map((x) => x.getBoundingClientRect().bottom - top).sort((a, b) => a - b);
  const slices = []; let start = 0;
  while (H - start > pagePx - (start ? 6 * pxPerMm : 0)) {
    const limit = start + pagePx - (start ? 18 : 12) * pxPerMm; // الصفحات التالية تبدأ بهامش علوي
    const brk = cuts.filter((c) => c > start + 40 * pxPerMm && c <= limit).pop() || limit;
    slices.push([start, brk]); start = brk;
  }
  slices.push([start, H]);
  // لا تبقى الصفحة الأخيرة للتوقيعات وحدها: ننقل معها آخر قسم (من عنوانه)
  if (slices.length > 1 && H - slices[slices.length - 1][0] < 70 * pxPerMm) {
    const [a] = slices[slices.length - 2], b = slices[slices.length - 1][0];
    const heads = [...el.querySelectorAll("h3")].map((x) => x.getBoundingClientRect().top - top - 2 * pxPerMm).filter((y) => y > a + 60 * pxPerMm && y < b);
    if (heads.length) { const y = heads[heads.length - 1]; slices[slices.length - 2][1] = y; slices[slices.length - 1][0] = y; }
  }
  const ratio = 3;
  const full = await window.htmlToImage.toCanvas(el, { pixelRatio: ratio, backgroundColor: "#FFFEFB", cacheBust: false });
  const k = full.height / H;
  const owner = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const pdf = new window.jspdf.jsPDF({ orientation: p.orientation, unit: "mm", format: p.format, compress: true, encryption: { userPassword: "", ownerPassword: owner, userPermissions: ["print"] } });
  pdf.setProperties({ title: title || ref, subject: ref, author: COMPANY.nameEn, creator: "HJF Admin", keywords: ref });
  slices.forEach(([a, b], i) => {
    const c = document.createElement("canvas"); c.width = full.width; c.height = Math.round(pagePx * k);
    const ctx = c.getContext("2d"); ctx.fillStyle = "#FFFEFB"; ctx.fillRect(0, 0, c.width, c.height);
    const y0 = i ? 6 * pxPerMm * k : 0; // مسافة من أعلى الصفحات التالية
    ctx.drawImage(full, 0, Math.round(a * k), full.width, Math.round((b - a) * k), 0, y0, full.width, Math.round((b - a) * k));
    // الإطار والترقيم
    ctx.strokeStyle = "#B08A5A"; ctx.lineWidth = 0.35 * pxPerMm * k; ctx.strokeRect(5 * pxPerMm * k, 5 * pxPerMm * k, c.width - 10 * pxPerMm * k, c.height - 10 * pxPerMm * k);
    ctx.fillStyle = "#9A8688"; ctx.font = `${2.4 * pxPerMm * k}px "IBM Plex Sans Arabic", sans-serif`; ctx.textAlign = "center";
    ctx.fillText(`${i + 1} / ${slices.length}`, c.width / 2, c.height - 2.2 * pxPerMm * k);
    if (i) pdf.addPage(p.format, p.orientation);
    pdf.addImage(c.toDataURL("image/jpeg", 0.9), "JPEG", 0, 0, p.w, p.h, undefined, "FAST");
  });
  const blob = pdf.output("blob");
  blob.preview = full.toDataURL("image/jpeg", 0.6);
  return blob;
}

export function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// عدة صفحات A4 في ملف واحد
export async function pagesToPdf(pages, { title = "", ref = "" } = {}) {
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-10000px;top:0;z-index:-1;pointer-events:none";
  pages.forEach((p) => host.appendChild(p));
  document.body.appendChild(host);
  try {
    await fontsReady();
    await Promise.all(pages.map(imagesReady));
    const owner = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
    const pdf = new window.jspdf.jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true,
      encryption: { userPassword: "", ownerPassword: owner, userPermissions: ["print"] } });
    pdf.setProperties({ title: title || ref, subject: ref, author: COMPANY.nameEn, creator: "HJF Admin", keywords: ref });
    for (let i = 0; i < pages.length; i++) {
      const c = await window.htmlToImage.toCanvas(pages[i], { pixelRatio: 2.6, backgroundColor: "#FFFEFB" });
      if (i) pdf.addPage("a4", "portrait");
      pdf.addImage(c.toDataURL("image/jpeg", 0.88), "JPEG", 0, 0, 210, 297, undefined, "FAST");
    }
    return pdf.output("blob");
  } finally { host.remove(); }
}

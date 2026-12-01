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

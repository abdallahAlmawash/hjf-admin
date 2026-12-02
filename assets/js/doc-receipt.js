// قالب سند القبض (A5 أفقي). يأخذ بيانات السند ويعيد عنصر HTML جاهزاً للمعاينة أو التحويل إلى PDF.
import { COMPANY, CONFIG } from "./config.js";
import { tafqeet } from "./tafqeet.js";
import { draftMark } from "./draft-mark.js";

export const METHODS = { cash: "نقداً", transfer: "تحويل بنكي", cheque: "شيك", card: "شبكة / مدى" };
export const VOUCHER = {
  receipt: { title: "سند قبض", en: "RECEIPT VOUCHER", plural: "سندات القبض", party: "استلمنا من المكرم/ة", partyShort: "استلمنا من", partyEn: "Received from",
    partyLegend: "المستلَم منه", perm: "receipts.create", list: "#receipts", create: "#receipt-new", prefix: "RCV", sigs: [["المستلم عن الشركة", "issuer"], ["المدير المالي", "acct"]] },
  payment: { title: "سند صرف", en: "PAYMENT VOUCHER", plural: "سندات الصرف", party: "صرفنا إلى المكرم/ة", partyShort: "صرفنا إلى", partyEn: "Paid to",
    partyLegend: "المصروف له", perm: "payments.create", list: "#payments", create: "#payment-new", prefix: "PAY", sigs: [["المدير المالي", "acct"], ["توقيع المستلم", ""]] },
};
export const PAY_PURPOSES = ["تحويل صافي إيجار لمالك", "صيانة", "مصروف تشغيلي", "عمولة موظف", "عمولة وسيط متعاون", "رواتب", "إعادة مبلغ تأمين", "أخرى"];
export const PURPOSES = [
  "دفعة إيجار",
  "مبلغ تأمين",
  "عربون حجز",
  "عمولة سعي",
  "أتعاب إدارة أملاك",
  "دفعة من قيمة مبيع",
  "أخرى",
];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function hijri(iso) {
  if (!iso) return "";
  const d = new Date(iso + "T12:00:00+03:00");
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-u-ca-islamic-umalqura-nu-latn",
    { timeZone: "Asia/Riyadh", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d).map((x) => [x.type, x.value]));
  return `${p.year.replace(/\D/g, "")}/${p.month}/${p.day}`;
}
export const greg = (iso) => (iso ? iso.replaceAll("-", "/") : "");

export function verifyUrl(ref, code) {
  return `${CONFIG.SITE_URL}/verify.html?r=${encodeURIComponent(ref)}&c=${encodeURIComponent(code)}`;
}

function qrSvg(text) {
  const q = window.qrcode(0, "M");
  q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 2, margin: 0, scalable: true });
}

function splitAmount(a) {
  const v = Math.round(Number(a || 0) * 100);
  return { r: Math.floor(v / 100).toLocaleString("en-US"), h: String(v % 100).padStart(2, "0") };
}

/**
 * @param {object} doc  { ref_no, verify_code, issue_date, party_name, amount, status, data:{...}, created_by_name }
 * @param {object} opt  { draft: bool, base: "assets/" }
 */
export function renderReceipt(doc, opt = {}) {
  const base = opt.base ?? "assets/";
  const d = doc.data || {};
  const { r, h } = splitAmount(doc.amount);
  const purpose = [d.purpose_type && d.purpose_type !== "أخرى" ? d.purpose_type : "", d.purpose].filter(Boolean).join("، ");
  const methodBoxes = Object.entries(METHODS).map(([k, label]) =>
    `<span class="box${d.method === k ? " on" : ""}"><i></i>${label}</span>`).join("");
  const methodDetail = [
    d.bank ? `البنك: ${esc(d.bank)}` : "",
    d.method_ref ? `${d.method === "cheque" ? "رقم الشيك" : "رقم العملية"}: <span class="ltr">${esc(d.method_ref)}</span>` : "",
    d.method === "cheque" && d.cheque_date ? `تاريخ الاستحقاق: <span class="ltr">${greg(d.cheque_date)}</span>` : "",
  ].filter(Boolean).join("&nbsp;&nbsp;·&nbsp;&nbsp;");
  const V = VOUCHER[doc.doc_type] || VOUCHER.receipt;
  const ref = doc.ref_no || `HJF-${V.prefix}-____-____`;
  const qr = doc.ref_no && doc.verify_code ? qrSvg(verifyUrl(doc.ref_no, doc.verify_code)) :
    `<svg viewBox="0 0 10 10"><rect x=".3" y=".3" width="9.4" height="9.4" fill="none" stroke="#C9B6A4" stroke-width=".25" stroke-dasharray=".6 .5"/></svg>`;

  const el = document.createElement("div");
  el.className = "doc a5l";
  el.setAttribute("dir", "rtl");
  el.innerHTML = `
    <div class="frame"></div>
    <div class="wm"><img src="${base}img/mark-copper.png" alt=""></div>
    ${opt.draft ? draftMark(opt.draft) : ""}
    ${doc.status === "void" ? `<div class="void"><span>ملغى</span></div>` : ""}

    <header class="hd">
      <img class="logo" src="${base}img/logo-copper.png" alt="">
      <div class="co"><b>${COMPANY.name}</b><i class="ltr">${COMPANY.nameEn}</i></div>
      <div class="reg">
        <div>الرقم الوطني الموحد <b class="ltr">${COMPANY.unified}</b></div>
        <div>فال وساطة وتسويق <b class="ltr">${COMPANY.falBrokerage}</b> · فال إدارة أملاك <b class="ltr">${COMPANY.falPM}</b></div>
        <div>${COMPANY.city}</div>
      </div>
    </header>
    <div class="rule"></div>

    <div class="tt">
      <div class="no">رقم السند<span class="v ltr">${esc(ref)}</span></div>
      <div class="ttl"><h1>${V.title}</h1><small>${V.en}</small></div>
      <div class="amt">
        <div><span class="k">ريال سعودي SAR</span><span class="v ltr">${doc.amount ? r : "&nbsp;"}</span></div>
        <div><span class="k">هللة</span><span class="v ltr">${doc.amount ? h : "&nbsp;"}</span></div>
      </div>
    </div>

    <div class="dates">
      <span>التاريخ: <b class="ltr">${hijri(doc.issue_date)}</b> هـ</span>
      <span>الموافق: <b class="ltr">${greg(doc.issue_date)}</b> م</span>
    </div>

    <div class="ln"><span class="k">${V.party}</span><span class="v">${esc(doc.party_name) || "&nbsp;"}</span><span class="en">${V.partyEn}</span></div>
    ${d.party_id || d.party_phone ? `
    <div class="ln split">
      <span><span class="k">رقم الهوية / السجل</span><span class="v ltr">${esc(d.party_id) || "&nbsp;"}</span></span>
      <span><span class="k">الجوال</span><span class="v ltr">${esc(d.party_phone) || "&nbsp;"}</span></span>
    </div>` : ""}
    <div class="ln"><span class="k">مبلغاً وقدره</span><span class="v tw">${esc(tafqeet(doc.amount)) || "&nbsp;"}</span><span class="en">The sum of</span></div>
    <div class="ln"><span class="k">وذلك عن</span><span class="v">${esc(purpose) || "&nbsp;"}</span><span class="en">Being</span></div>
    ${d.property ? `<div class="ln"><span class="k">العقار / الوحدة</span><span class="v">${esc(d.property)}</span><span class="en">Property</span></div>` : ""}
    ${d.notes ? `<div class="ln"><span class="k">ملاحظات</span><span class="v">${esc(d.notes)}</span></div>` : ""}

    <div class="pay"><span class="k">طريقة الدفع:</span>${methodBoxes}</div>
    ${methodDetail ? `<div class="ln" style="padding-top:0"><span class="v" style="border:0;font-size:3.3mm;color:#4a3a3c">${methodDetail}</span></div>` : ""}

    <footer class="ft">
      ${V.sigs.map(([label, who]) => `<div class="sig">${label}<small>${esc(who === "issuer" ? doc.created_by_name || "" : who === "acct" ? COMPANY.accountant || "" : "")}</small></div>`).join("")}
      ${opt.draft || opt.stamp === false ? `<div class="sig stamp">الختم</div>` : `<div class="sig stamp on"><img src="${base}img/stamp.png" alt="ختم الشركة"></div>`}
      <div class="qr">${qr}<small>امسح للتحقق<br>من صحة السند</small></div>
    </footer>
    <div class="micro">
      <span>صدر إلكترونياً من نظام هجف العقارية، وأي كشط أو تعديل يُبطل السند</span>
      <span class="ltr">${COMPANY.web} · ${COMPANY.phone}${doc.verify_code ? " · " + doc.verify_code.toUpperCase() : ""}</span>
    </div>`;
  return el;
}

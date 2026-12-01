import { store } from "./store.js";
import { greg, hijri } from "./doc-receipt.js";
import { sar } from "./tafqeet.js";

const TYPES = { receipt: "سند قبض", payment: "سند صرف", invoice: "فاتورة", contract: "عقد" };
const $ = (id) => document.getElementById(id);
const out = $("out");
await store.init();

const q = new URLSearchParams(location.search);
if (q.get("r")) { $("r").value = q.get("r"); $("c").value = q.get("c") || ""; check(); }
$("f").addEventListener("submit", (e) => { e.preventDefault(); check(); });

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const OK = '<svg viewBox="0 0 24 24" fill="none" stroke="#103B2C" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M7.5 12.5l3 3 6-6.5"/></svg>';
const NO = '<svg viewBox="0 0 24 24" fill="none" stroke="#9B1C24" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M8 8l8 8M16 8l-8 8"/></svg>';

async function check() {
  const ref = $("r").value.trim().toUpperCase(), code = $("c").value.trim();
  if (!ref || !code) { out.innerHTML = '<div class="alert err">اكتب رقم المستند ورمز التحقق.</div>'; return; }
  out.innerHTML = '<p class="muted">جارٍ التحقق…</p>';
  try {
    const d = await store.verify(ref, code);
    if (!d) { out.innerHTML = `<div class="alert err"><div class="head">${NO}لم يُعثر على مستند بهذه البيانات</div>تأكد من الرقم والرمز. إذا استمر الخطأ فقد يكون المستند غير صادر من هجف العقارية.</div>`; return; }
    const voided = d.status === "void";
    out.innerHTML = `<div class="alert ${voided ? "err" : "ok"}">
      <div class="head">${voided ? NO : OK}${voided ? "مستند صحيح لكنه ملغى" : "مستند صحيح وصادر من هجف العقارية"}</div>
      <dl>
        <dt>النوع</dt><dd>${TYPES[d.doc_type] || esc(d.doc_type)}</dd>
        <dt>الرقم</dt><dd class="ltr">${esc(d.ref_no)}</dd>
        <dt>التاريخ</dt><dd><span class="ltr">${hijri(d.issue_date)}</span> هـ · <span class="ltr">${greg(d.issue_date)}</span> م</dd>
        <dt>باسم</dt><dd>${esc(d.party_hint)}</dd>
        ${d.amount ? `<dt>المبلغ</dt><dd><span class="ltr">${sar(d.amount)}</span> ريال</dd>` : ""}
      </dl></div>`;
  } catch {
    out.innerHTML = '<div class="alert err">تعذر الاتصال. حاول مرة أخرى.</div>';
  }
}

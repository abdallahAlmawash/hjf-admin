// إدارة الأملاك: الملاك، المستأجرون، عقود الإيجار، الدفعات، كشف حساب المالك
import { store, can, normalizePhone, localPhone, riyadhToday } from "./store.js";
import { $, $$, esc, view, dlg, icon, toast, modal, busy, errText, fmtDate, setHead } from "./ui.js";
import { sar } from "./tafqeet.js";
import { renderStatement, stmtTotals } from "./doc-statement.js";
import { renderToPdf, downloadBlob } from "./pdf.js";
import { askPdf } from "./pdfopts.js";
import { reasonFields, readReason } from "./reasons.js";
import { deleteItemDialog } from "./trash.js";
import { pdfLines, parseEjar } from "./ejar.js";
import { fileThumb, bindThumbs, openPreview, previewOr } from "./preview.js";

export const PREFILL_KEY = "hjf_receipt_prefill";
export const CYCLES = { monthly: ["شهري", 1], quarterly: ["ربع سنوي", 3], semiannual: ["نصف سنوي", 6], annual: ["سنوي", 12] };

/* ---------- تواريخ ---------- */
const toD = (iso) => new Date(iso + "T00:00:00Z");
const toISO = (d) => d.toISOString().slice(0, 10);
export function addMonths(iso, n) {
  const d = toD(iso), day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return toISO(d);
}
export const daysBetween = (a, b) => Math.round((toD(b) - toD(a)) / 86400000);
export const addDays = (iso, n) => { const d = toD(iso); d.setUTCDate(d.getUTCDate() + n); return toISO(d); };

/* ---------- قواعد عقود إيجار ---------- */
// إيجار يجدد العقد تلقائياً لمدة مماثلة ما لم يُبلَّغ الطرف الآخر قبل ٦٠ يوماً من نهايته، فنبدأ التذكير قبل ٧٥ يوماً
export const NOTICE_DAYS = 60, END_REMIND = 75, PAY_REMIND = 3;
export const noticeBy = (l) => addDays(l.end_date, -(Number(l.details?.notice_days) || NOTICE_DAYS));
export const usageTag = (u) => (u === "تجاري" ? '<span class="tag use-c">تجاري</span>' : u === "سكني" ? '<span class="tag use-r">سكني</span>' : '<span class="tag">النوع غير محدد</span>');
export const RENEW = { pending: "لم يُحدَّد بعد", renew: "يُجدَّد", no_renew: "لا يُجدَّد" };

export function buildSchedule(lease) {
  const step = CYCLES[lease.cycle][1];
  const months = Math.max(1, Math.round(daysBetween(lease.start_date, lease.end_date) / 30.44));
  const n = Math.max(1, Math.ceil(months / step));
  const total = Math.round(Number(lease.annual_rent) * (months / 12) * 100);
  const each = Math.floor(total / n);
  return Array.from({ length: n }, (_, i) => ({
    seq: i + 1, due_date: addMonths(lease.start_date, i * step),
    amount: (i === n - 1 ? total - each * (n - 1) : each) / 100, paid_at: null, receipt_ref: null,
  }));
}

/* ---------- المدفوع والمتبقي (الدفعة قد تُسدَّد على أكثر من سند) ---------- */
export const paysOf = (i) => (i.pays?.length ? i.pays : i.paid_at && !Number(i.paid_amount) ? [{ receipt_ref: i.receipt_ref || "", amount: Number(i.amount), paid_on: i.paid_at }] : []);
export const paidAmt = (i) => Math.round(paysOf(i).reduce((s, p) => s + Number(p.amount), 0) * 100) / 100;
// دفعة سدّدها المستأجر للمالك عبر منصة إيجار: تُقفل بلا سند ولا قيد
export const ejarAmt = (i) => Math.round((i.ejar || []).reduce((s, e) => s + Number(e.amount), 0) * 100) / 100;
export const remainOf = (i) => Math.max(0, Math.round((Number(i.amount) - paidAmt(i) - ejarAmt(i)) * 100) / 100);
export const settledAmt = (i) => paidAmt(i) + ejarAmt(i);
// العقد المنتهي أو المفسوخ: ما استحق قبل إنهائه يبقى متأخرات، وما بعده يسقط
export const endCut = (l) => (l.status === "active" ? null : l.ended_at || l.end_date);
export const isOpen = (l, i) => remainOf(i) > 0.009 && (l.status === "active" || i.due_date <= endCut(l));

/* ---------- أتعاب الإدارة ----------
   لا أتعاب افتراضياً. الأتعاب فقط لعقد إيجار مربوط بعقار مُدار (له عقد إدارة)،
   وبنسبة ذلك العقار، وخلال مدة عقد الإدارة إن كانت محددة. */
export function feePct(l, date) {
  const p = l?.property;
  if (!p || !(Number(p.mgmt_fee_pct) > 0)) return 0;
  if (p.contract_start && date && date < p.contract_start) return 0;
  if (p.contract_end && date && date > p.contract_end) return 0;
  if (p.status === "ended" && !p.contract_end) return 0;
  return Number(p.mgmt_fee_pct);
}
/* ---------- التحصيل خلال فترة ----------
   المستأجر يدفع عبر منصة إيجار ويُحوَّل المبلغ للمالك مباشرة (بدون سند ولا يمر على هجف)،
   أو يُحصَّل عن طريق هجف بسند قبض. السداد عبر إيجار بدون تاريخ يُحسب بتاريخ استحقاق الدفعة. */
export const ejarDay = (e, i) => e.paid_on || i.due_date;
const r2 = (x) => Math.round(x * 100) / 100;
export function collectStats(leases, from, to) {
  const inst = leases.flatMap((l) => l.inst.map((i) => ({ i, l })));
  const due = inst.filter(({ i }) => i.due_date >= from && i.due_date <= to);
  const dueT = r2(due.reduce((s, { i }) => s + Number(i.amount), 0));
  const ejarDue = r2(due.reduce((s, { i }) => s + (i.ejar || []).filter((e) => ejarDay(e, i) <= to).reduce((a, e) => a + Number(e.amount), 0), 0));
  const hjfDue = r2(due.reduce((s, { i }) => s + paysOf(i).filter((p) => p.paid_on <= to).reduce((a, p) => a + Number(p.amount), 0), 0));
  const ejarLines = inst.flatMap(({ i, l }) => (i.ejar || []).filter((e) => { const d = ejarDay(e, i); return d >= from && d <= to; })
    .map((e) => { const amount = Number(e.amount), pct = feePct(l, ejarDay(e, i)); return { unit: l.unit_label, tenant: l.tenant?.full_name || "", due: i.due_date, paid: e.paid_on || null, amount, pct, fee: r2((amount * pct) / 100) }; }))
    .sort((a, b) => (a.paid || a.due).localeCompare(b.paid || b.due));
  const pctOf = (x) => (dueT ? Math.round((x / dueT) * 100) : 0);
  return { dueT, ejarDue, hjfDue, rest: r2(Math.max(0, dueT - ejarDue - hjfDue)), ejarPct: pctOf(ejarDue), hjfPct: pctOf(hjfDue),
    ejarLines, ejarT: r2(ejarLines.reduce((s, x) => s + x.amount, 0)), ejarFee: r2(ejarLines.reduce((s, x) => s + x.fee, 0)) };
}
const OFFER_L = { sale: "بيع", rent: "إيجار", invest: "استثمار" };
const MKT_L = { preparing: "قيد التجهيز", marketing: "قيد التسويق", negotiating: "مفاوضات جارية", reserved: "محجوز (عربون)", sold: "تم البيع", rented: "تم التأجير", invested: "تم الاستثمار", paused: "متوقف مؤقتاً" };
export const propLabel = (p) => (p ? `${p.name}${Number(p.mgmt_fee_pct) ? ` · أتعاب ${Number(p.mgmt_fee_pct)}٪` : ""}` : "بدون إدارة أملاك");

/* ---------- تحميل البيانات ---------- */
export async function loadAll() {
  const [owners, tenants, leases, inst, expenses, pays, ejar, props] = await Promise.all(
    ["pm_owners", "pm_tenants", "pm_leases", "pm_installments", "pm_owner_expenses", "pm_inst_payments", "pm_ejar_payments", "pm_properties"].map((t) => store.pm.list(t).catch((x) => (["pm_inst_payments", "pm_ejar_payments", "pm_properties"].includes(t) ? [] : Promise.reject(x)))));
  const P = {}, EJ = {};
  ejar.forEach((e) => (EJ[e.installment_id] ||= []).push(e));
  inst.forEach((i) => (i.ejar = (EJ[i.id] || []).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))));
  pays.forEach((p) => (P[p.installment_id] ||= []).push(p));
  inst.forEach((i) => (i.pays = (P[i.id] || []).sort((a, b) => a.paid_on.localeCompare(b.paid_on))));
  const O = Object.fromEntries(owners.map((o) => [o.id, o])), T = Object.fromEntries(tenants.map((t) => [t.id, t]));
  const byLease = {};
  inst.forEach((i) => (byLease[i.lease_id] ||= []).push(i));
  Object.values(byLease).forEach((a) => a.sort((x, y) => x.seq - y.seq));
  const PR = Object.fromEntries(props.map((p) => [p.id, p]));
  props.forEach((p) => (p.owner = O[p.owner_id]));
  leases.forEach((l) => { l.owner = O[l.owner_id]; l.tenant = T[l.tenant_id]; l.inst = byLease[l.id] || []; l.property = PR[l.property_id] || null; });
  return { owners, tenants, leases, inst, expenses, pays, props, O, T, PR };
}

/* ---------- التذكيرات (تُستخدم في الرئيسية) ---------- */
export async function pmReminders(pre) {
  const today = riyadhToday();
  const { leases } = pre || (await loadAll());
  const out = [];
  for (const l of leases) {
    const href = `#lease~${l.id}`, who = l.tenant?.full_name || "";
    const left = daysBetween(today, l.end_date);
    if (l.status === "active" && left <= END_REMIND) {
      const nb = noticeBy(l), nLeft = daysBetween(today, nb), dec = l.renew_decision || "pending", auto = l.auto_renew !== false;
      const sub = `${usageOf(l)} · المستأجر: ${who} · نهاية العقد ${fmtDate(l.end_date)}`;
      if (left < 0) out.push({ kind: "late", days: left, sort: left, href, sub, text: `انتهى عقد ${l.unit_label} منذ ${-left} يوم ولم يُحدَّث في النظام` });
      else if (auto && dec === "pending") out.push({ kind: nLeft < 7 ? "late" : "soon", days: nLeft, sort: nLeft, href, sub,
        text: nLeft >= 0 ? `قرّر تجديد عقد ${l.unit_label}: آخر موعد لإيقاف التجديد التلقائي في إيجار ${fmtDate(nb)} (بعد ${nLeft} يوم)` : `فات موعد إيقاف التجديد التلقائي لعقد ${l.unit_label}، وسيتجدد تلقائياً بعد ${left} يوم` });
      else if (dec !== "renew" || left <= 30) out.push({ kind: "soon", days: left, sort: left, href, sub,
        text: `عقد ${l.unit_label} ينتهي خلال ${left} يوم${dec !== "pending" ? ` · القرار: ${RENEW[dec]}` : ""}` });
    }
    for (const i of l.inst.filter((x) => isOpen(l, x))) {
      const d = daysBetween(today, i.due_date), g = i.grace_until ? daysBetween(today, i.grace_until) : null;
      if (d > PAY_REMIND) continue;
      const sub = `${who}${l.tenant?.phone ? " · " + localPhone(l.tenant.phone) : ""} · ${sar(remainOf(i))} ر.س${paidAmt(i) ? " متبقية" : ""}`;
      if (d > 0) out.push({ kind: "soon", days: d, sort: d, href, sub, text: `ذكّر المستأجر: دفعة ${l.unit_label} تستحق بعد ${d} يوم (${fmtDate(i.due_date)})` });
      else if (d === 0) out.push({ kind: "soon", days: 0, sort: 0, href, sub, text: `دفعة مستحقة اليوم: ${l.unit_label}` });
      else if (g != null && g >= 0) out.push({ kind: "late", days: g, sort: d, href, sub, text: g === 0 ? `اليوم آخر يوم في مهلة السداد: ${l.unit_label}` : `مهلة سداد دفعة ${l.unit_label} تنتهي بعد ${g} يوم (${fmtDate(i.grace_until)})` });
      else out.push({ kind: "late", days: d, sort: d, href, sub, text: `دفعة متأخرة ${-d} يوم: ${l.unit_label}${g != null ? "، وانتهت مهلة السداد" : ""}${l.status !== "active" ? " (عقد منتهٍ)" : ""}` });
    }
  }
  return out.sort((a, b) => a.sort - b.sort);
}
const usageOf = (l) => l.usage || "النوع غير محدد";

/* ---------- عناصر مشتركة ---------- */
export const tabs = (cur) => `<div class="tabs">${[["pm", "عقود الإيجار"], ["pm-dues", "الدفعات والتحصيل"], ["pm-people", "الملاك والمستأجرون"], ["pm-report", "التقرير الدوري للمالك"], ["pm-statement", "كشف حساب مالك"]]
  .map(([h, l]) => `<a href="#${h}"${h === cur ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</div>`;

export function leaseState(l, today) {
  if (l.status === "terminated") return '<span class="tag no">مفسوخ</span>';
  if (l.status === "ended") return '<span class="tag">منتهٍ</span>';
  const left = daysBetween(today, l.end_date);
  if (left < 0) return '<span class="tag no">انتهى ولم يُجدَّد</span>';
  if (left <= END_REMIND) return `<span class="tag cu">ينتهي خلال ${left} يوم</span>`;
  return '<span class="tag ok">سارٍ</span>';
}
const paidOf = (l) => l.inst.reduce((s, i) => s + settledAmt(i), 0);
const totalOf = (l) => l.inst.reduce((s, i) => s + Number(i.amount), 0);

/* ================================================================== */
/* العقود                                                              */
/* ================================================================== */
async function viewLeases(me) {
  setHead("الإيجار", "عقود الإيجار", can(me, "pm.manage") ? `<a class="btn" href="#pm-lease-new">${icon("plus")}عقد إيجار جديد</a>` : "");
  const today = riyadhToday();
  const { leases } = await loadAll();
  const active = leases.filter((l) => l.status === "active");
  const unpaid = leases.flatMap((l) => l.inst.filter((i) => isOpen(l, i)));
  const overdue = unpaid.filter((i) => i.due_date < today);
  const due30 = unpaid.filter((i) => i.due_date >= today && daysBetween(today, i.due_date) <= 30);
  const ending = active.filter((l) => daysBetween(today, l.end_date) <= END_REMIND);
  const sum = (a) => a.reduce((s, i) => s + remainOf(i), 0);
  view.innerHTML = `${tabs("pm")}
    <div class="stats">
      <div class="stat"><span>عقود سارية</span><b>${active.length}</b></div>
      <div class="stat"><span>متأخرات</span><b class="${overdue.length ? "neg" : ""}">${sar(sum(overdue))}<small>ر.س · ${overdue.length} دفعة</small></b></div>
      <div class="stat"><span>مستحق خلال ٣٠ يوماً</span><b>${sar(sum(due30))}<small>ر.س</small></b></div>
      <div class="stat"><span>عقود تنتهي خلال ٧٥ يوماً</span><b>${ending.length}</b></div>
    </div>
    <div class="tools"><input class="in" id="q" type="search" placeholder="بحث بالوحدة أو المستأجر أو المالك">
      <select class="in" id="st"><option value="active">السارية</option><option value="">الكل</option><option value="ended">المنتهية والمفسوخة</option><option value="arrears">عليها متأخرات</option></select>
      <select class="in" id="us"><option value="">سكني وتجاري</option><option>سكني</option><option>تجاري</option></select></div>
    <section class="panel" id="list"></section>`;
  const draw = () => {
    const q = $("#q").value.trim(), st = $("#st").value, us = $("#us").value;
    const rows = leases.filter((l) => (!us || l.usage === us) && (!st || (st === "ended" ? l.status !== "active" : st === "arrears" ? l.inst.some((i) => isOpen(l, i) && i.due_date < today) : l.status === st)) && (!q || [l.unit_label, l.tenant?.full_name, l.owner?.full_name, l.ejar_no].some((x) => (x || "").includes(q))))
      .sort((a, b) => a.end_date.localeCompare(b.end_date));
    $("#list").innerHTML = !rows.length ? `<div class="empty"><b>لا توجد عقود</b>${can(me, "pm.manage") ? 'ابدأ بإضافة المالك والمستأجر، ثم <a href="#pm-lease-new">أنشئ عقد إيجار</a>.' : ""}</div>` :
      `<div class="scroll"><table class="t"><thead><tr><th>العقار / الوحدة</th><th>النوع</th><th>المستأجر</th><th class="hide-m">المالك</th><th class="hide-m">المدة</th><th class="amt">الإيجار السنوي</th><th class="hide-m">الدفع</th><th>المحصّل</th><th>الحالة</th><th></th></tr></thead><tbody>
      ${rows.map((l) => { const p = paidOf(l), t = totalOf(l); return `<tr data-id="${l.id}">
        <td><a href="#lease~${l.id}"><b style="font-weight:600">${esc(l.unit_label)}</b></a>${l.ejar_no ? `<br><small class="muted ltr">إيجار ${esc(l.ejar_no)}</small>` : ""}</td>
        <td>${usageTag(l.usage)}</td><td>${esc(l.tenant?.full_name)}</td><td class="hide-m">${esc(l.owner?.full_name)}</td>
        <td class="hide-m num" style="white-space:nowrap">${fmtDate(l.start_date)} ← ${fmtDate(l.end_date)}</td>
        <td class="amt ltr">${sar(l.annual_rent)}</td><td class="hide-m">${CYCLES[l.cycle][0]}</td>
        <td style="min-width:110px"><div class="meter"><i style="width:${t ? Math.round((p / t) * 100) : 0}%"></i></div><small class="muted num">${sar(p)} من ${sar(t)}</small></td>
        <td>${leaseState(l, today)}</td><td class="acts"><a class="btn ghost sm" href="#lease~${l.id}">فتح العقد</a></td></tr>`; }).join("")}
      </tbody></table></div>`;
  };
  ["#q", "#st", "#us"].forEach((k) => $(k).addEventListener("input", draw));
  draw();
}

function collect(l, i) {
  sessionStorage.setItem(PREFILL_KEY, JSON.stringify({
    installment_id: i.id, party_name: l.tenant?.full_name || "", party_id: l.tenant?.national_id || "", party_phone: l.tenant?.phone ? localPhone(l.tenant.phone) : "",
    amount: remainOf(i), remaining: remainOf(i), purpose_type: "دفعة إيجار", purpose: `${paidAmt(i) ? "المتبقي من " : ""}الدفعة ${i.seq} من ${l.inst.length} المستحقة في ${fmtDate(i.due_date)}`, property: l.unit_label,
  }));
  dlg.open && dlg.close();
  location.hash = "#receipt-new";
}

const waLink = (l, i) => l.tenant?.phone ? `https://wa.me/${esc(l.tenant.phone)}?text=${encodeURIComponent(`السلام عليكم ${l.tenant.full_name}، نذكّركم بدفعة الإيجار المستحقة بتاريخ ${fmtDate(i.due_date)} بمبلغ ${sar(remainOf(i))} ريال عن ${l.unit_label}${i.grace_until ? `، وتنتهي مهلة السداد في ${fmtDate(i.grace_until)}` : ""}. شركة هجف العقارية`)}` : "";
export const instStatus = (l, i, today) => {
  const pd = settledAmt(i), rem = remainOf(i);
  if (rem <= 0.009) return ejarAmt(i) && !paidAmt(i) ? '<span class="tag ok">مسددة عبر إيجار</span>' : '<span class="tag ok">مدفوعة</span>';
  if (!isOpen(l, i)) return '<span class="tag">ساقطة بإنهاء العقد</span>';
  const part = pd ? `<span class="tag cu">جزئية، متبقٍ ${sar(rem)}</span> ` : "";
  if (i.due_date >= today) return part + (i.due_date === today ? '<span class="tag cu">تستحق اليوم</span>' : pd ? "" : `<span class="tag">بعد ${daysBetween(today, i.due_date)} يوم</span>`);
  if (i.grace_until && i.grace_until >= today) return part + `<span class="tag cu">في مهلة السداد، باقي ${daysBetween(today, i.grace_until)} يوم</span>`;
  return part + `<span class="tag no">متأخرة ${daysBetween(i.due_date, today)} يوم</span>`;
};
const kvRows = (a) => a.filter(([, v]) => v != null && v !== "").map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");

/* ================================================================== */
/* صفحة عقد الإيجار                                                    */
/* ================================================================== */
async function viewLease(me, id) {
  const today = riyadhToday();
  const { leases } = await loadAll();
  const l = leases.find((x) => x.id === id);
  if (!l) { setHead("الإيجار", "عقد غير موجود"); view.innerHTML = `${tabs("pm")}<div class="empty"><b>العقد غير موجود</b><a href="#pm">رجوع لعقود الإيجار</a></div>`; return; }
  const M = can(me, "pm.manage"), D = l.details || {}, t = l.tenant || {}, o = l.owner || {};
  const left = daysBetween(today, l.end_date), nb = noticeBy(l), nLeft = daysBetween(today, nb), dec = l.renew_decision || "pending";
  const p = paidOf(l), tot = totalOf(l), late = l.inst.filter((i) => isOpen(l, i) && i.due_date < today), lateSum = late.reduce((s, i) => s + remainOf(i), 0);
  const next = l.inst.find((i) => isOpen(l, i) && i.due_date >= today);
  setHead(l.unit_label, `عقد إيجار ${l.usage || ""}${l.ejar_no ? ` · رقم \u2066${l.ejar_no}\u2069` : ""}`,
    M ? `<button class="btn sec" id="edit" type="button">تعديل البيانات</button>` : "");
  const unit = [D.unit_type && !String(D.unit_no || "").includes(D.unit_type) && `نوع الوحدة: ${esc(D.unit_type)}`, D.unit_no && `رقم الوحدة: ${esc(D.unit_no)}`, D.floor && `الدور ${esc(D.floor)}`, D.area && `المساحة ${esc(D.area)} م²`].filter(Boolean).join(" · ");
  const fu = [...(l.followups || [])].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  view.innerHTML = `${tabs("pm")}
    <div class="lease-top">${usageTag(l.usage)} ${leaseState(l, today)} ${l.auto_renew !== false ? '<span class="tag">يتجدد تلقائياً في إيجار</span>' : '<span class="tag">لا يتجدد تلقائياً</span>'}
      ${l.property ? `<a class="tag" href="#pm-props~${l.owner_id}">إدارة أملاك: ${esc(l.property.name)} · ${Number(l.property.mgmt_fee_pct)}٪</a>` : '<span class="tag">بدون إدارة أملاك (لا أتعاب)</span>'}
      ${l.file_path ? `<button class="btn ghost sm" id="fview" type="button">${icon("dl")}ملف العقد</button>` : ""}<a class="btn ghost sm" href="#pm">كل العقود</a></div>
    ${l.usage === "تجاري" ? `<div class="alert warn">عقد <b>تجاري</b>: إيجار المحلات والمكاتب يخضع لضريبة القيمة المضافة ١٥٪ إذا كان المؤجر مسجلاً في الضريبة، بخلاف السكني المعفى. ${D.vat ? `قيمة الضريبة في العقد: <b class="ltr">${sar(D.vat)}</b> ر.س.` : "راجع هل مبلغ الإيجار شامل الضريبة أم لا قبل إصدار السند."}</div>` : ""}
    ${!l.usage ? `<div class="alert warn">حدّد نوع العقد (سكني أو تجاري) من «تعديل البيانات»، لأن الضريبة والإجراءات تختلف بينهما.</div>` : ""}
    <div class="stats">
      <div class="stat"><span>المسدد</span><b>${sar(p)}<small>ر.س من ${sar(tot)}${l.inst.some((i) => ejarAmt(i)) ? ` · منها ${sar(l.inst.reduce((s, i) => s + ejarAmt(i), 0))} عبر إيجار` : ""}</small></b></div>
      <div class="stat"><span>متأخرات</span><b class="${late.length ? "neg" : ""}">${sar(lateSum)}<small>ر.س · ${late.length} دفعة</small></b></div>
      <div class="stat"><span>الدفعة القادمة</span><b>${next ? `${sar(remainOf(next))}<small>ر.س · ${fmtDate(next.due_date)}</small>` : "—"}</b></div>
      <div class="stat"><span>نهاية العقد</span><b>${l.status === "active" ? (left >= 0 ? `${left}<small>يوم · ${fmtDate(l.end_date)}</small>` : `<span class="neg">انتهى</span>`) : '<small>منتهٍ</small>'}</b></div>
    </div>
    <div class="grid2">
      <div>
        <section class="panel"><header><h2>جدول الدفعات والتحصيل</h2></header>
          <div class="scroll"><table class="t"><thead><tr><th>#</th><th>الاستحقاق</th><th class="hide-m">نهاية المهلة</th><th class="amt">المبلغ</th><th class="amt">المدفوع</th><th>الحالة</th><th></th></tr></thead><tbody>
          ${l.inst.map((i) => { const pd = settledAmt(i), open = isOpen(l, i); return `<tr><td class="num">${i.seq}</td><td class="num">${fmtDate(i.due_date)}</td><td class="num hide-m">${i.grace_until ? fmtDate(i.grace_until) : ""}</td>
            <td class="amt ltr">${sar(i.amount)}</td><td class="amt ltr">${pd ? sar(pd) : ""}</td>
            <td>${instStatus(l, i, today)}${paysOf(i).map((x) => `<br><small class="muted ltr">${esc(x.receipt_ref)} · ${sar(x.amount)}</small>`).join("")}${(i.ejar || []).map((x) => `<br><small class="muted">عبر إيجار · <span class="ltr">${sar(x.amount)}</span>${x.paid_on ? ` · ${fmtDate(x.paid_on)}` : ""}</small>${M ? ` <button class="linkx" data-unejar="${x.id}" title="تراجع عن هذا السداد">تراجع</button>` : ""}`).join("")}</td>
            <td class="acts">${open && waLink(l, i) ? `<a class="btn ghost sm" target="_blank" rel="noopener" href="${waLink(l, i)}">واتساب</a>` : ""}${open && M ? `<button class="btn sec sm" data-ejar="${i.id}">سداد عبر إيجار</button>` : ""}${open && can(me, "receipts.create") ? `<button class="btn ghost sm" data-pay="${i.id}" title="إذا استلمنا المبلغ نحن">استلام بسند</button>` : ""}</td></tr>`; }).join("")}
          </tbody></table></div>
          <p class="muted" style="font-size:14px;margin:10px 16px 14px">التذكير يظهر في الرئيسية قبل الاستحقاق بـ${PAY_REMIND} أيام، ويوم الاستحقاق، وطوال مهلة السداد، ثم كمتأخرات. «سداد عبر إيجار» يسجل المبلغ (كامل أو جزئي) ويُقفل الدفعة عند اكتمالها، بدون سند ولا قيد ولا إيراد، لأن المستأجر يدفع للمالك مباشرة عبر المنصة. «استلام بسند» فقط إذا استلمنا المبلغ نحن.</p>
        </section>
        <section class="panel"><header><h2>سجل المتابعة</h2></header>
          ${M ? `<form class="fu-add" id="fu"><select class="in" name="kind"><option>اتصال</option><option>رسالة واتساب</option><option>وعد بالسداد</option><option>زيارة</option><option>تجديد العقد</option><option>أخرى</option></select>
            <input class="in" name="text" data-sg="pm.followup" autocomplete="off" maxlength="300" placeholder="ماذا حصل؟ مثال: اتصلت عليه ووعد بالسداد يوم الأحد" required><button class="btn sec" type="submit">إضافة</button></form>` : ""}
          ${fu.length ? `<ul class="fu-list">${fu.map((x) => `<li><b>${esc(x.kind || "متابعة")}</b> ${esc(x.text)}<small class="muted">${esc(x.by_name || "")} · ${fmtDate(String(x.at).slice(0, 10))}</small></li>`).join("")}</ul>` : '<div class="empty" style="padding:18px">لا توجد متابعات مسجلة بعد</div>'}
        </section>
      </div>
      <div>
        <section class="panel"><header><h2>التجديد</h2></header><div class="pad">
          <dl class="kv">${kvRows([["نهاية العقد", fmtDate(l.end_date)], ["التجديد التلقائي", l.auto_renew !== false ? "نعم، لمدة مماثلة" : "لا"],
            ["آخر موعد لإيقاف التجديد", l.auto_renew !== false ? `${fmtDate(nb)} <small class="muted">${nLeft >= 0 ? `(بعد ${nLeft} يوم)` : "(فات)"}</small>` : ""], ["القرار", RENEW[dec]], ["ملاحظة القرار", esc(l.renew_note || "")]])}</dl>
          <p class="muted" style="font-size:14px;margin:10px 0">في إيجار يتجدد العقد تلقائياً ما لم يُبلَّغ الطرف الآخر قبل ${Number(D.notice_days) || NOTICE_DAYS} يوماً من نهايته. التذكير يبدأ قبل ${END_REMIND} يوماً، ويتوقف بعد تسجيل القرار.</p>
          ${M && l.status === "active" ? `<form id="rn" class="rn"><div class="seg">${Object.entries(RENEW).map(([k, v]) => `<label><input type="radio" name="d" value="${k}"${k === dec ? " checked" : ""}><span>${v}</span></label>`).join("")}</div>
            <input class="in" name="note" data-sg="pm.renew_note" autocomplete="off" maxlength="300" placeholder="ملاحظة (اختياري): مثال تم الاتفاق على رفع الإيجار" value="${esc(l.renew_note || "")}"><button class="btn sec sm" type="submit">حفظ القرار</button></form>` : ""}
        </div></section>
        <section class="panel"><header><h2>بيانات العقد</h2></header><div class="pad"><dl class="kv">${kvRows([
          ["النوع", l.usage ? `${usageTag(l.usage)}${D.property_usage ? ` <small class="muted">${esc(D.property_usage)}</small>` : ""}` : "غير محدد"],
          ["رقم عقد إيجار", l.ejar_no ? `<span class="ltr">${esc(l.ejar_no)}</span>` : ""],
          ["المستأجر", `${esc(t.full_name)}${t.phone ? ` <span class="muted ltr" style="font-weight:400">${localPhone(t.phone)}</span>` : ""}${t.national_id ? `<br><small class="muted">هوية ${esc(t.national_id)}</small>` : ""}${D.tenant_nationality ? `<small class="muted"> · ${esc(D.tenant_nationality)}</small>` : ""}`],
          ["المالك", `<a href="#owner~${o.id}">${esc(o.full_name)}</a>`],
          ["المؤجر في العقد", D.lessor_name && D.lessor_name !== o.full_name ? esc(D.lessor_name) : ""],
          ["الوحدة", unit], ["العنوان", esc(D.address || "")], ["صك الملكية", D.deed_no ? `<span class="ltr">${esc(D.deed_no)}</span>` : ""],
          ["المدة", `<span class="num">${fmtDate(l.start_date)} إلى ${fmtDate(l.end_date)}</span>`],
          ["الإيجار", `<span class="ltr">${sar(l.annual_rent)}</span> ر.س سنوياً، ${CYCLES[l.cycle][0]}`],
          ["إجمالي العقد", D.total ? `<span class="ltr">${sar(D.total)}</span> ر.س` : ""], ["ضريبة القيمة المضافة", D.vat ? `<span class="ltr">${sar(D.vat)}</span> ر.س` : ""],
          ["التأمين", l.deposit ? `<span class="ltr">${sar(l.deposit)}</span> ر.س` : ""],
          ["أُنهي", l.status !== "active" ? `${l.ended_at ? fmtDate(l.ended_at) : ""}${l.end_reason ? ` · ${esc(l.end_reason)}` : ""}` : ""],
        ])}</dl></div></section>
        <section class="panel"><header><h2>ملاحظات</h2>${l.notes_updated_at ? `<div class="sp"></div><small class="muted">آخر تعديل ${fmtDate(l.notes_updated_at.slice(0, 10))}</small>` : ""}</header><div class="pad">
          ${M ? `<textarea class="in" id="nt" rows="4" maxlength="2000" placeholder="أي ملاحظة على العقد أو المستأجر">${esc(l.notes || "")}</textarea><button class="btn sec sm" id="ntgo" type="button" style="margin-top:8px">حفظ الملاحظات</button>` : `<p>${esc(l.notes || "لا توجد ملاحظات")}</p>`}
        </div></section>
        <section class="panel"><header><h2>ملف العقد</h2></header><div class="pad">
          ${l.file_path ? `<div class="fcell" style="margin:0 0 10px">${fileThumb({ key: "lease:" + l.file_path, get: () => store.leaseFile.url(l), name: l.file_name || "عقد الإيجار.pdf", mime: "application/pdf", title: l.file_name || "ملف عقد الإيجار", size: "md" })}<div><p class="ltr" style="margin:0 0 8px;text-align:right;word-break:break-all">${esc(l.file_name || "عقد الإيجار.pdf")}</p><button class="btn sec sm" id="fview2" type="button">معاينة</button></div></div>` : '<p class="muted" style="margin:0 0 8px">لم يُرفع ملف العقد بعد.</p>'}
          ${M ? `<label class="btn ghost sm" style="cursor:pointer">${l.file_path ? "استبدال الملف" : "رفع ملف العقد (PDF)"}<input type="file" id="fup" accept="application/pdf" hidden></label>` : ""}
        </div></section>
        ${M ? `<div class="lease-acts">${l.status === "active" ? '<button class="btn danger sm" id="end" type="button">إنهاء العقد</button>' : ""}<button class="btn ghost sm" id="del" type="button">حذف العقد</button></div>` : ""}
      </div>
    </div>`;
  const reload = () => dispatchEvent(new HashChangeEvent("hashchange"));
  const save = async (patch, msg, B) => { busy(B, true); try { await store.pm.update("pm_leases", l.id, patch); toast(msg); reload(); } catch (x) { toast(errText(x)); busy(B, false); } };
  $$("[data-pay]", view).forEach((b) => b.addEventListener("click", () => collect(l, l.inst.find((i) => i.id === b.dataset.pay))));
  $$("[data-ejar]", view).forEach((b) => b.addEventListener("click", () => ejarDialog(l, l.inst.find((i) => i.id === b.dataset.ejar), reload)));
  $$("[data-unejar]", view).forEach((b) => b.addEventListener("click", async () => { busy(b, true); try { await store.pm.ejarUndo(b.dataset.unejar); toast("أُلغي السداد ونُقل إلى المحذوفات"); reload(); } catch (x) { toast(errText(x), true); busy(b, false); } }));
  const openFile = () => openPreview({ key: "lease:" + l.file_path, get: () => store.leaseFile.url(l), name: l.file_name || "عقد الإيجار.pdf", mime: "application/pdf", title: l.file_name || "ملف عقد الإيجار" });
  bindThumbs(view);
  $("#fview")?.addEventListener("click", openFile); $("#fview2")?.addEventListener("click", openFile);
  $("#fup")?.addEventListener("change", async (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (f.type !== "application/pdf" || f.size > 15e6) return toast("الملف يجب أن يكون PDF وحجمه أقل من 15 ميجا");
    try { await store.leaseFile.upload(l, f); toast("تم رفع ملف العقد"); reload(); } catch (x) { toast(errText(x)); }
  });
  $("#fu")?.addEventListener("submit", (e) => {
    e.preventDefault(); const v = Object.fromEntries(new FormData(e.target));
    if (v.text.trim().length < 2) return;
    save({ followups: [...(l.followups || []), { at: new Date().toISOString(), by: me.id, by_name: me.full_name, kind: v.kind, text: v.text.trim().slice(0, 300) }] }, "أُضيفت المتابعة", $("button", e.target));
  });
  $("#rn")?.addEventListener("submit", (e) => {
    e.preventDefault(); const v = Object.fromEntries(new FormData(e.target));
    save({ renew_decision: v.d, renew_note: v.note.trim() || null, followups: v.d !== dec ? [...(l.followups || []), { at: new Date().toISOString(), by: me.id, by_name: me.full_name, kind: "تجديد العقد", text: `القرار: ${RENEW[v.d]}${v.note.trim() ? ` · ${v.note.trim()}` : ""}` }] : l.followups || [] }, "تم حفظ قرار التجديد", $("button", e.target));
  });
  $("#ntgo")?.addEventListener("click", (e) => save({ notes: $("#nt").value.trim() || null, notes_updated_at: new Date().toISOString() }, "تم حفظ الملاحظات", e.currentTarget));
  $("#end")?.addEventListener("click", () => endLeaseDialog(l));
  $("#del")?.addEventListener("click", () => deleteItemDialog("pm_leases", l.id, `عقد ${l.unit_label}`, () => (location.hash = "#pm")));
  $("#edit")?.addEventListener("click", () => editLeaseDialog(l, reload));
}

/** تسجيل سداد عبر منصة إيجار: كامل أو جزئي، والتاريخ اختياري */
export function ejarDialog(l, i, done) {
  const today = riyadhToday(), rem = remainOf(i);
  modal(`<header><h3>سداد عبر إيجار</h3></header>
    <div class="db">
      <dl class="kv"><dt>العقد</dt><dd>${esc(l.unit_label)}</dd><dt>المستأجر</dt><dd>${esc(l.tenant?.full_name || "")}</dd><dt>الدفعة</dt><dd>${i.seq} · ${fmtDate(i.due_date)} · <span class="ltr">${sar(i.amount)}</span> ر.س</dd>
      ${settledAmt(i) ? `<dt>سُدّد منها</dt><dd class="ltr" style="text-align:right">${sar(settledAmt(i))}</dd>` : ""}<dt>المتبقي</dt><dd><span class="ltr">${sar(rem)}</span> ر.س</dd></dl>
      <div class="seg" id="ejk"><label><input type="radio" name="ejk" value="full" checked><span>سداد كامل المتبقي</span></label><label><input type="radio" name="ejk" value="part"><span>سداد جزئي</span></label></div>
      <label class="field" id="ejaw" hidden><span>المبلغ المسدد (ر.س)</span><input class="in ltr" id="eja" inputmode="decimal" style="text-align:right;font-weight:600" placeholder="مثال: ${sar(Math.round(rem / 2))}"></label>
      <label class="field"><span>تاريخ السداد <em>(اختياري)</em></span><input class="in ltr" type="date" id="ejd" max="${today}" style="text-align:right"></label>
      <p class="muted" style="margin:0;font-size:14.5px">لا يصدر سند، ولا يدخل شيء في الإيرادات أو الدفاتر أو أمانات المالك، لأن المستأجر دفع للمالك مباشرة عبر المنصة. السداد الجزئي يُبقي الباقي مستحقاً أو متأخراً حتى يكتمل.</p>
      <div class="alert err" id="eje" hidden></div>
    </div>
    <footer><button class="btn" id="ejgo" type="button">تسجيل السداد</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    const part = () => $("[name=ejk]:checked", d).value === "part";
    $$("[name=ejk]", d).forEach((r) => r.addEventListener("change", () => { $("#ejaw", d).hidden = !part(); if (part()) $("#eja", d).focus(); }));
    $("#ejgo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, v = $("#ejd", d).value || null, er = $("#eje", d);
      const amt = part() ? Number(String($("#eja", d).value).replace(/[٠-٩]/g, (c) => "٠١٢٣٤٥٦٧٨٩".indexOf(c)).replace(/[,٬\s]/g, "").replace("٫", ".")) : null;
      const p = v && v > today ? "تاريخ السداد لا يكون في المستقبل" : part() && !(amt > 0) ? "اكتب المبلغ المسدد" : part() && amt > rem + 0.009 ? `المبلغ أكبر من المتبقي (${sar(rem)} ر.س)` : null;
      if (p) { er.textContent = p; er.hidden = false; return; }
      busy(B, true);
      try { await store.pm.ejarPaid(i.id, amt, v); dlg.close(); toast(part() && amt < rem - 0.009 ? `سُجّل سداد جزئي، والمتبقي ${sar(rem - amt)} ر.س` : "سُجّلت الدفعة مسددة عبر إيجار"); done(); }
      catch (x) { er.textContent = errText(x); er.hidden = false; busy(B, false); }
    });
  });
}

async function editLeaseDialog(l, done) {
  const D = l.details || {};
  const props = (await store.pm.list("pm_properties").catch(() => [])).filter((p) => p.owner_id === l.owner_id);
  modal(`<header><h3>تعديل بيانات العقد</h3></header>
    <form class="db" id="ef" novalidate>
      <label class="field"><span>نوع العقد</span><div class="seg">${["سكني", "تجاري"].map((u) => `<label><input type="radio" name="usage" value="${u}"${l.usage === u ? " checked" : ""}><span>${u}</span></label>`).join("")}</div></label>
      <label class="field"><span>العقار / الوحدة</span><input class="in" name="unit_label" maxlength="100" value="${esc(l.unit_label)}"></label>
      <div class="row c2"><label class="field"><span>رقم العقد في إيجار</span><input class="in ltr" name="ejar_no" maxlength="30" value="${esc(l.ejar_no || "")}" style="text-align:right"></label>
      <label class="field"><span>مبلغ التأمين</span><input class="in ltr" name="deposit" inputmode="decimal" value="${Number(l.deposit) || ""}" style="text-align:right"></label></div>
      <div class="row c2"><label class="field"><span>ضريبة القيمة المضافة في العقد <em>(للتجاري)</em></span><input class="in ltr" name="vat" inputmode="decimal" value="${D.vat || ""}" style="text-align:right"></label>
      <label class="field"><span>مهلة الإشعار قبل النهاية (يوم)</span><input class="in ltr" name="notice" inputmode="numeric" value="${Number(D.notice_days) || NOTICE_DAYS}" style="text-align:right"></label></div>
      <label class="field"><span>إدارة الأملاك <em>(الأتعاب تُحسب فقط إذا كان العقار مُداراً بعقد)</em></span><select class="in" name="property_id"><option value="">بدون إدارة أملاك (لا أتعاب)</option>${props.map((p) => `<option value="${p.id}"${l.property_id === p.id ? " selected" : ""}>${esc(p.name)} · أتعاب ${Number(p.mgmt_fee_pct)}٪${p.status === "ended" ? " (انتهت الإدارة)" : ""}</option>`).join("")}</select></label>
      <label class="chk"><input type="checkbox" name="auto_renew"${l.auto_renew !== false ? " checked" : ""}> العقد يتجدد تلقائياً في إيجار</label>
      <p class="muted" style="font-size:14px;margin:0">المدة والإيجار وجدول الدفعات لا تُعدَّل هنا حتى لا تختلف عن السندات. إن كان فيها خطأ احذف العقد وأدخله من جديد.</p>
      <div class="alert err" id="ee" hidden></div>
    </form>
    <footer><button class="btn" id="ego" type="button">حفظ</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    $("#ego", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, f = $("#ef", d), v = Object.fromEntries(new FormData(f)), ee = $("#ee", d);
      const n = (x) => Number(String(x || "").replace(/[,\s]/g, "")) || 0;
      const p = !v.usage ? "حدّد نوع العقد: سكني أو تجاري" : v.unit_label.trim().length < 2 ? "اكتب العقار / الوحدة" : !(n(v.notice) >= 1 && n(v.notice) <= 365) ? "مهلة الإشعار غير صحيحة" : null;
      if (p) { ee.textContent = p; ee.hidden = false; return; }
      busy(B, true);
      try {
        await store.pm.update("pm_leases", l.id, { usage: v.usage, unit_label: v.unit_label.trim(), ejar_no: v.ejar_no.trim() || null, deposit: n(v.deposit), auto_renew: !!v.auto_renew, property_id: v.property_id || null,
          details: { ...D, vat: n(v.vat) || undefined, notice_days: n(v.notice) } });
        dlg.close(); toast("تم الحفظ"); done();
      } catch (x) { ee.textContent = errText(x); ee.hidden = false; busy(B, false); }
    });
  });
}

/** إنهاء العقد: تأكيد + سبب من القائمة + تفاصيل + تاريخ، والمتأخرات تبقى ظاهرة */
function endLeaseDialog(l) {
  const today = riyadhToday();
  const arrears = l.inst.filter((i) => remainOf(i) > 0.009 && i.due_date <= today);
  const later = l.inst.filter((i) => remainOf(i) > 0.009 && i.due_date > today);
  modal(`<header><h3>إنهاء عقد ${esc(l.unit_label)}</h3></header>
    <div class="db">
      <div class="alert warn">بعد الإنهاء لا يمكن إرجاع العقد سارياً.${arrears.length ? ` <b>${arrears.length} دفعة متأخرة بمبلغ ${sar(arrears.reduce((s, i) => s + remainOf(i), 0))} ر.س تبقى ظاهرة كمتأخرات</b> حتى تُحصَّل.` : ""}${later.length ? ` والدفعات التي تستحق بعد تاريخ الإنهاء (${later.length}) تسقط.` : ""}</div>
      <label class="field"><span>تاريخ الإنهاء</span><input class="in ltr" type="date" id="ed" value="${today}" style="text-align:right"></label>
      ${reasonFields("lease.end", "سبب إنهاء العقد")}
      <label class="chk"><input type="checkbox" id="ok"> أؤكد إنهاء هذا العقد</label>
      <div class="alert err" id="rsErr" hidden></div>
    </div>
    <footer><button class="btn danger" id="go" type="button">إنهاء العقد</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    $("#go", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, r = readReason(d), err = $("#rsErr", d), ed = $("#ed", d).value;
      const p = r.error || (!ed ? "اختر تاريخ الإنهاء" : !$("#ok", d).checked ? "ضع علامة التأكيد" : null);
      if (p) { err.textContent = p; err.hidden = false; return; }
      busy(B, true);
      try {
        await store.pm.update("pm_leases", l.id, { status: ed >= l.end_date ? "ended" : "terminated", ended_at: ed, end_reason: r.full });
        dlg.close(); toast("تم إنهاء العقد"); dispatchEvent(new HashChangeEvent("hashchange"));
      } catch (x) { err.textContent = errText(x); err.hidden = false; busy(B, false); }
    });
  });
}

/* ================================================================== */
/* الدفعات المستحقة                                                    */
/* ================================================================== */
async function viewDues(me) {
  setHead("الإيجار", "الدفعات والتحصيل");
  const today = riyadhToday();
  const { leases } = await loadAll();
  const rows = leases.flatMap((l) => l.inst.filter((i) => isOpen(l, i)).map((i) => ({ l, i })))
    .sort((a, b) => a.i.due_date.localeCompare(b.i.due_date));
  view.innerHTML = `${tabs("pm-dues")}
    <div class="tools"><select class="in" id="w"><option value="60">المتأخرة والمستحقة خلال شهرين</option><option value="0">المتأخرة فقط</option><option value="9999">كل الدفعات غير المدفوعة</option></select><div class="sp"></div><span class="muted" id="sum" style="font-size:15px"></span></div>
    <section class="panel" id="list"></section>`;
  const draw = () => {
    const w = Number($("#w").value);
    const f = rows.filter(({ i }) => daysBetween(today, i.due_date) <= w);
    $("#sum").innerHTML = `${f.length} دفعة · <b class="ltr">${sar(f.reduce((s, { i }) => s + remainOf(i), 0))}</b> ر.س`;
    $("#list").innerHTML = !f.length ? '<div class="empty"><b>لا توجد دفعات في هذه الفترة</b>كل الدفعات محصّلة.</div>' :
      `<div class="scroll"><table class="t"><thead><tr><th>الاستحقاق</th><th>العقار / الوحدة</th><th>المستأجر</th><th class="hide-m">الجوال</th><th class="amt">المبلغ</th><th>الحالة</th><th></th></tr></thead><tbody>
      ${f.map(({ l, i }) => { const d = daysBetween(today, i.due_date); return `<tr data-l="${l.id}" data-i="${i.id}">
        <td class="num">${fmtDate(i.due_date)}${i.grace_until ? `<br><small class="muted">المهلة ${fmtDate(i.grace_until)}</small>` : ""}</td><td><a href="#lease~${l.id}">${esc(l.unit_label)}</a> ${usageTag(l.usage)} <small class="muted">(${i.seq} من ${l.inst.length})</small>${l.status !== "active" ? ' <span class="tag">عقد منتهٍ</span>' : ""}</td><td>${esc(l.tenant?.full_name)}</td>
        <td class="hide-m ltr num" style="text-align:right">${l.tenant?.phone ? localPhone(l.tenant.phone) : ""}</td><td class="amt ltr">${sar(remainOf(i))}${paidAmt(i) ? `<br><small class="muted">من ${sar(i.amount)}</small>` : ""}</td>
        <td>${instStatus(l, i, today)}</td>
        <td class="acts">${waLink(l, i) ? `<a class="btn ghost sm" target="_blank" rel="noopener" href="${waLink(l, i)}">تذكير واتساب</a>` : ""}${can(me, "pm.manage") ? '<button class="btn sec sm" data-ejar>سداد عبر إيجار</button>' : ""}${can(me, "receipts.create") ? '<button class="btn ghost sm" data-pay>استلام بسند</button>' : ""}</td></tr>`; }).join("")}
      </tbody></table></div>`;
    $$("[data-pay]", view).forEach((b) => b.addEventListener("click", () => {
      const tr = b.closest("tr"); const { l, i } = rows.find((r) => r.i.id === tr.dataset.i); collect(l, i);
    }));
    $$("[data-ejar]", view).forEach((b) => b.addEventListener("click", () => {
      const tr = b.closest("tr"); const { l, i } = rows.find((r) => r.i.id === tr.dataset.i); ejarDialog(l, i, () => dispatchEvent(new HashChangeEvent("hashchange")));
    }));
  };
  $("#w").addEventListener("input", draw); draw();
}

/* ================================================================== */
/* الملاك والمستأجرون                                                  */
/* ================================================================== */
async function viewPeople(me) {
  setHead("الإيجار", "الملاك والمستأجرون");
  const { owners, tenants, leases, props } = await loadAll();
  const m = can(me, "pm.manage");
  const count = (k, id) => leases.filter((l) => l[k] === id && l.status === "active").length;
  view.innerHTML = `${tabs("pm-people")}<div class="grid2 even">
    <section class="panel"><header><h2>الملاك</h2><div class="sp"></div>${m ? '<button class="btn sec sm" data-add="owner">إضافة مالك</button>' : ""}</header>
      ${owners.length ? `<table class="t"><thead><tr><th>الاسم <small class="muted" style="font-weight:400">(اضغط لفتح ملف المالك)</small></th><th>الجوال</th><th>إدارة الأملاك</th><th>عقود سارية</th></tr></thead><tbody>${owners.map((o) => { const mp = props.filter((p) => p.owner_id === o.id && p.status === "active"); return `<tr><td><a href="#owner~${o.id}"><b style="font-weight:600">${esc(o.full_name)}</b></a></td><td class="ltr num" style="text-align:right">${o.phone ? localPhone(o.phone) : ""}</td><td>${mp.length ? `<a href="#pm-props~${o.id}">${mp.length} عقار مُدار</a>` : '<small class="muted">بدون إدارة</small>'}</td><td class="num">${count("owner_id", o.id)}</td></tr>`; }).join("")}</tbody></table>` : '<div class="empty">لا يوجد ملاك بعد</div>'}
    </section>
    <section class="panel"><header><h2>المستأجرون</h2><div class="sp"></div>${m ? '<button class="btn sec sm" data-add="tenant">إضافة مستأجر</button>' : ""}</header>
      ${tenants.length ? `<table class="t"><thead><tr><th>الاسم</th><th>الجوال</th><th>الهوية</th><th>عقود سارية</th></tr></thead><tbody>${tenants.map((t) => `<tr><td>${esc(t.full_name)}</td><td class="ltr num" style="text-align:right">${t.phone ? localPhone(t.phone) : ""}</td><td class="ltr num" style="text-align:right">${esc(t.national_id || "")}</td><td class="num">${count("tenant_id", t.id)}</td></tr>`).join("")}</tbody></table>` : '<div class="empty">لا يوجد مستأجرون بعد</div>'}
    </section></div>`;
  $$("[data-add]", view).forEach((b) => b.addEventListener("click", () => personDialog(b.dataset.add, () => dispatchEvent(new HashChangeEvent("hashchange")))));
}

function personDialog(kind, done) {
  const owner = kind === "owner";
  modal(`<header><h3>${owner ? "إضافة مالك" : "إضافة مستأجر"}</h3></header>
    <form class="db" id="pf" novalidate>
      <label class="field"><span>الاسم الكامل</span><input class="in" name="full_name" maxlength="120" required></label>
      <div class="row c2"><label class="field"><span>الجوال</span><input class="in ltr" name="phone" placeholder="05XXXXXXXX" style="text-align:right"></label>
      <label class="field"><span>رقم الهوية / السجل <em>(اختياري)</em></span><input class="in ltr" name="national_id" maxlength="20" style="text-align:right"></label></div>
      ${owner ? `<label class="field"><span>الآيبان <em>(لتحويل صافي الإيجار)</em></span><input class="in ltr" name="iban" maxlength="34" placeholder="SA" style="text-align:right"></label>
      <p class="muted" style="font-size:14px;margin:0">المالك يُضاف بدون أتعاب إدارة. إذا صار بينكم عقد إدارة أملاك، أضف عقاره من «إدارة الأملاك» وحدّد نسبة الأتعاب حسب العقد.</p>` : ""}
      <div class="alert err" id="pe" hidden></div>
    </form>
    <footer><button class="btn" id="pgo" type="button">حفظ</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    $("#pgo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget;
      const v = Object.fromEntries(new FormData($("#pf", d))); const pe = $("#pe", d);
      const phone = v.phone ? normalizePhone(v.phone) : null;
      const p = v.full_name.trim().length < 2 ? "اكتب الاسم" : v.phone && !phone ? "رقم الجوال غير صحيح" : null;
      if (p) { pe.textContent = p; pe.hidden = false; return; }
      busy(B, true);
      try {
        const row = await store.pm.insert(owner ? "pm_owners" : "pm_tenants", { full_name: v.full_name.trim(), phone, national_id: v.national_id.trim() || null,
          ...(owner ? { mgmt_fee_pct: 0, iban: v.iban.replace(/\s/g, "").toUpperCase() || null } : {}) });
        dlg.close(); toast("تم الحفظ"); done?.(row);
      } catch (x) { pe.textContent = errText(x); pe.hidden = false; busy(B, false); }
    });
  });
}

/* ================================================================== */
/* عقد إيجار جديد                                                      */
/* ================================================================== */
const sameName = (a, b) => String(a || "").replace(/\s+/g, " ").trim().toLowerCase() === String(b || "").replace(/\s+/g, " ").trim().toLowerCase();
const findPerson = (list, x) => x && (list.find((p) => x.national_id && p.national_id === x.national_id) || list.find((p) => x.name && sameName(p.full_name, x.name)));

async function viewNewLease(me) {
  if (!can(me, "pm.manage")) return (location.hash = "#pm");
  setHead("عقد إيجار جديد", "الإيجار");
  const { owners, tenants, leases } = await loadAll();
  const opts = (a, sel) => '<option value="">اختر…</option>' + a.map((x) => `<option value="${x.id}"${x.id === sel ? " selected" : ""}>${esc(x.full_name)}</option>`).join("");
  const today = riyadhToday();
  let pdf = null, parsed = null;
  view.innerHTML = `<div class="composer">
    <section class="panel"><form id="lf" novalidate>
      <fieldset><legend>ملف العقد من منصة إيجار</legend>
        <label class="drop" id="drop"><input type="file" id="pdf" accept="application/pdf" hidden>
          <b>${icon("dl")} ارفع عقد الإيجار (PDF)</b><span>تُقرأ البيانات وتُعبّأ الحقول تحت تلقائياً، وتراجعها قبل الحفظ. القراءة داخل المتصفح، والملف يُحفظ مع العقد.</span></label>
        <div id="pr"></div>
      </fieldset>
      <fieldset><legend>نوع العقد</legend>
        <div class="seg usage">${["سكني", "تجاري"].map((u) => `<label><input type="radio" name="usage" value="${u}"><span>${u}</span></label>`).join("")}</div>
        <p class="muted" id="usehint" style="font-size:14px;margin:8px 0 0">السكني معفى من ضريبة القيمة المضافة، والتجاري (محل، مكتب، معرض، مستودع) تُضاف عليه ١٥٪ إذا كان المؤجر مسجلاً في الضريبة.</p>
      </fieldset>
      <fieldset><legend>الأطراف</legend>
        <label class="field"><span>المالك (المؤجر)</span><div class="pwbox"><select class="in" name="owner_id">${opts(owners)}</select><button class="btn sec" type="button" data-new="owner">جديد</button></div></label>
        <label class="field"><span>المستأجر</span><div class="pwbox"><select class="in" name="tenant_id">${opts(tenants)}</select><button class="btn sec" type="button" data-new="tenant">جديد</button></div></label>
      </fieldset>
      <fieldset><legend>العقار</legend>
        <label class="field"><span>العقار / الوحدة</span><input class="in" name="unit_label" maxlength="100" placeholder="مثال: أدوار القيروان، الدور الأول"></label>
        <label class="field"><span>رقم العقد في منصة إيجار <em>(اختياري)</em></span><input class="in ltr" name="ejar_no" maxlength="30" style="text-align:right"></label>
      </fieldset>
      <fieldset><legend>المدة والإيجار</legend>
        <div class="row c2"><label class="field"><span>بداية العقد</span><input class="in ltr" type="date" name="start_date" value="${today}" style="text-align:right"></label>
        <label class="field"><span>نهاية العقد</span><input class="in ltr" type="date" name="end_date" value="${addMonths(today, 12)}" style="text-align:right"></label></div>
        <div class="row c2"><label class="field"><span>الإيجار السنوي (ر.س)</span><input class="in ltr" name="annual_rent" inputmode="decimal" style="text-align:right;font-weight:600"></label>
        <label class="field"><span>مبلغ التأمين <em>(اختياري)</em></span><input class="in ltr" name="deposit" inputmode="decimal" style="text-align:right"></label></div>
        <label class="field"><span>دورية الدفع</span><div class="seg">${Object.entries(CYCLES).map(([k, [l]]) => `<label><input type="radio" name="cycle" value="${k}"${k === "semiannual" ? " checked" : ""}><span>${l}</span></label>`).join("")}</div></label>
        <label class="chk"><input type="checkbox" name="auto_renew" checked> يتجدد تلقائياً في إيجار ما لم يُبلَّغ قبل ٦٠ يوماً من نهايته</label>
      </fieldset>
      <div class="alert err" id="le" hidden style="margin:0 18px 14px"></div>
      <div class="foot"><button class="btn" type="submit">حفظ العقد وجدول الدفعات</button><a class="btn sec" href="#pm">إلغاء</a></div>
    </form></section>
    <div class="preview-wrap"><div class="lbl"><span>جدول الدفعات</span><span id="schsrc">يُحسب تلقائياً من المدة والدورية</span></div><section class="panel" id="sched"></section></div>
  </div>`;
  const f = $("#lf");
  const n = (x) => Number(String(x || "").replace(/[,\s]/g, "")) || 0;
  const read = () => { const v = Object.fromEntries(new FormData(f)); return { ...v, annual_rent: n(v.annual_rent), deposit: n(v.deposit) }; };
  // جدول الدفعات من ملف العقد يُعتمد ما دامت المدة والإيجار كما قُرئت
  const pdfSched = (v) => parsed?.schedule && v.start_date === parsed.start_date && v.end_date === parsed.end_date && v.annual_rent === parsed.annual_rent && v.cycle === parsed.cycle
    ? parsed.schedule.map((x, k) => ({ seq: k + 1, due_date: x.due_date, grace_until: x.grace_until, amount: x.amount, paid_at: null, receipt_ref: null })) : null;
  const schedOf = (v) => pdfSched(v) || buildSchedule(v);
  const draw = () => {
    const v = read();
    if (!v.annual_rent || !v.start_date || !v.end_date || v.end_date <= v.start_date) { $("#sched").innerHTML = '<div class="empty">اكتب الإيجار السنوي والمدة ليظهر الجدول</div>'; return; }
    const fromPdf = !!pdfSched(v), s = schedOf(v);
    $("#schsrc").textContent = fromPdf ? "من جدول السداد في ملف العقد" : "يُحسب تلقائياً من المدة والدورية";
    $("#sched").innerHTML = `<table class="t"><thead><tr><th>#</th><th>تاريخ الاستحقاق</th>${fromPdf ? "<th>نهاية المهلة</th>" : ""}<th class="amt">المبلغ (ر.س)</th></tr></thead><tbody>${s.map((i) => `<tr><td class="num">${i.seq}</td><td class="num">${fmtDate(i.due_date)}</td>${fromPdf ? `<td class="num">${i.grace_until ? fmtDate(i.grace_until) : ""}</td>` : ""}<td class="amt ltr">${sar(i.amount)}</td></tr>`).join("")}
      <tr><td></td><td><b>الإجمالي</b></td>${fromPdf ? "<td></td>" : ""}<td class="amt ltr"><b>${sar(s.reduce((a, i) => a + i.amount, 0))}</b></td></tr></tbody></table>`;
  };
  f.addEventListener("input", draw); draw();
  const addOpt = (sel, row) => sel.add(new Option(row.full_name, row.id, true, true));
  $$("[data-new]", f).forEach((b) => b.addEventListener("click", () => personDialog(b.dataset.new, (row) => addOpt(f[b.dataset.new === "owner" ? "owner_id" : "tenant_id"], row))));

  // قراءة ملف العقد وتعبئة الحقول
  const party = (sel, list, x, kind) => {
    [...sel.options].filter((o) => o.value.startsWith("new:")).forEach((o) => o.remove());
    if (!x?.name) return "";
    const hit = findPerson(list, x);
    if (hit) { sel.value = hit.id; return `${kind}: <b>${esc(hit.full_name)}</b> <span class="muted">(موجود مسبقاً)</span>`; }
    sel.add(new Option(`جديد من العقد: ${x.name}`, "new:" + kind, true, true));
    return `${kind}: <b>${esc(x.name)}</b> <span class="muted">(يُضاف عند الحفظ)</span>`;
  };
  $("#pdf").addEventListener("change", async (e) => {
    const file = e.target.files[0]; if (!file) return;
    const pr = $("#pr");
    if (file.type !== "application/pdf" || file.size > 15e6) { pr.innerHTML = '<div class="alert err">الملف يجب أن يكون PDF وحجمه أقل من 15 ميجا</div>'; return; }
    pr.innerHTML = '<div class="alert">جارٍ قراءة العقد…</div>';
    try {
      const r = parseEjar(await pdfLines(file));
      pdf = file; parsed = r;
      const set = (k, val) => { if (val != null && val !== "") f[k].value = val; };
      set("unit_label", (r.unit_label || "").slice(0, 100)); set("ejar_no", r.ejar_no); set("start_date", r.start_date); set("end_date", r.end_date);
      set("annual_rent", r.annual_rent); set("deposit", r.deposit);
      if (r.cycle) f.querySelector(`[name=cycle][value=${r.cycle}]`).checked = true;
      $$("[name=usage]", f).forEach((x) => (x.checked = x.value === r.usage));
      f.auto_renew.checked = r.auto_renew !== false;
      const who = [party(f.owner_id, owners, r.lessor, "المؤجر"), party(f.tenant_id, tenants, r.tenant, "المستأجر")].filter(Boolean);
      const dup = r.ejar_no && leases.find((l) => l.ejar_no === r.ejar_no);
      pr.innerHTML = `${dup ? `<div class="alert err">هذا العقد مضاف مسبقاً: <a href="#lease~${dup.id}">${esc(dup.unit_label)}</a></div>` : ""}
        <div class="alert ${r.usage ? "ok" : "warn"}">${r.usage ? `العقد <b>${r.usage}</b>${r.details.property_usage ? ` (${esc(r.details.property_usage)})` : ""}.` : "لم يتبيّن من الملف هل العقد سكني أو تجاري، اختر النوع يدوياً."}
        ${r.usage === "تجاري" ? `<br>عقد تجاري: ${r.details.vat ? `الضريبة في العقد ${sar(r.details.vat)} ر.س.` : "تأكد هل الإيجار شامل ضريبة القيمة المضافة."}` : ""}</div>
        <div class="parsed"><div>قُرئ من الملف: ${r.found.map(esc).join("، ") || "لا شيء"}</div>${who.length ? `<div>${who.join("<br>")}</div>` : ""}
        ${r.missing.length ? `<div class="muted">لم يُقرأ، اكتبه يدوياً: ${r.missing.map(esc).join("، ")}</div>` : ""}</div>`;
      draw();
    } catch (x) { console.error(x); pdf = null; parsed = null; pr.innerHTML = '<div class="alert err">تعذّرت قراءة الملف. تأكد أنه نسخة العقد من منصة إيجار (PDF نصي وليس صورة)، أو أدخل البيانات يدوياً.</div>'; }
  });

  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const v = read(), le = $("#le");
    const p = !v.usage ? "حدّد نوع العقد: سكني أو تجاري" : !v.owner_id ? "اختر المالك" : !v.tenant_id ? "اختر المستأجر" : v.unit_label.trim().length < 2 ? "اكتب العقار / الوحدة"
      : !v.annual_rent ? "اكتب الإيجار السنوي" : v.end_date <= v.start_date ? "نهاية العقد يجب أن تكون بعد بدايته"
      : v.ejar_no.trim() && leases.some((l) => l.ejar_no === v.ejar_no.trim()) ? "رقم عقد إيجار هذا مضاف مسبقاً" : null;
    if (p) { le.textContent = p; le.hidden = false; return; }
    const b = $('button[type="submit"]', f); busy(b, true);
    try {
      const mk = async (table, x) => (await store.pm.insert(table, { full_name: x.name.slice(0, 120), national_id: x.national_id || null, phone: normalizePhone(x.phone) || null })).id;
      const owner_id = v.owner_id.startsWith("new:") ? await mk("pm_owners", parsed.lessor) : v.owner_id;
      const tenant_id = v.tenant_id.startsWith("new:") ? await mk("pm_tenants", parsed.tenant) : v.tenant_id;
      const details = parsed ? { ...parsed.details, lessor_name: parsed.lessor?.name, tenant_nationality: parsed.tenant?.nationality, read_from_pdf: true } : {};
      const lease = await store.pm.insert("pm_leases", { owner_id, tenant_id, unit_label: v.unit_label.trim(), ejar_no: v.ejar_no.trim() || null, usage: v.usage, auto_renew: !!v.auto_renew,
        start_date: v.start_date, end_date: v.end_date, annual_rent: v.annual_rent, deposit: v.deposit, cycle: v.cycle, status: "active",
        details: Object.fromEntries(Object.entries(details).filter(([, x]) => x != null && x !== "")) });
      await store.pm.insertMany("pm_installments", schedOf(v).map((i) => ({ ...i, lease_id: lease.id })));
      if (pdf) { try { await store.leaseFile.upload(lease, pdf); } catch (x) { console.error(x); toast("حُفظ العقد، لكن تعذّر رفع الملف. ارفعه من صفحة العقد"); } }
      toast("تم حفظ العقد"); location.hash = `#lease~${lease.id}`;
    } catch (x) { le.textContent = errText(x); le.hidden = false; busy(b, false); }
  });
}

/* ================================================================== */
/* كشف حساب المالك                                                     */
/* ================================================================== */
async function viewStatement(me, arg) {
  setHead("الإيجار", "كشف حساب مالك");
  const data = await loadAll();
  const today = riyadhToday(), M = can(me, "pm.manage");
  // تعديل كشف صادر من السجل (قبل تسليمه للمالك)
  const editDoc = arg ? await store.pm.list("pm_owner_docs").then((a) => a.find((x) => x.id === arg && x.kind === "statement")).catch(() => null) : null;
  const pre = editDoc?.data?.in || { owner: arg && data.O[arg] ? arg : "", from: today.slice(0, 8) + "01", to: today };
  const locked = editDoc && editDoc.status === "delivered";
  view.innerHTML = `${tabs("pm-statement")}
    ${editDoc ? `<div class="alert ${locked ? "warn" : ""}" style="margin-bottom:14px">${locked ? `هذا الكشف <b>سُلِّم للمالك</b> في ${fmtDate(new Date(new Date(editDoc.delivered_at).getTime() + 3 * 3600e3).toISOString().slice(0, 10))} ولا يُعدَّل. تقدر تنزله فقط، أو تصدر كشفاً جديداً.` : `تعدّل كشفاً صدر في ${fmtDate(new Date(new Date(editDoc.created_at).getTime() + 3 * 3600e3).toISOString().slice(0, 10))} ولم يُسلَّم بعد. بعد الحفظ يتحدث في <a href="#pm-docs">سجل الكشوفات</a>.`}</div>` : ""}
    <div class="composer">
    <section class="panel"><form id="sf" novalidate>
      <fieldset><legend>الكشف</legend>
        <label class="field"><span>المالك</span><select class="in" name="owner"${editDoc ? " disabled" : ""}>${'<option value="">اختر…</option>' + data.owners.map((o) => `<option value="${o.id}"${pre.owner === o.id ? " selected" : ""}>${esc(o.full_name)}</option>`).join("")}</select></label>
        <label class="field"><span>العقار</span><select class="in" name="prop"></select></label>
        <div class="row c2"><label class="field"><span>من</span><input class="in ltr" type="date" name="from" value="${esc(pre.from)}" style="text-align:right"></label>
        <label class="field"><span>إلى</span><input class="in ltr" type="date" name="to" value="${esc(pre.to)}" style="text-align:right"></label></div>
        <label class="field"><span>ملاحظة تظهر للمالك <em>(اختياري)</em></span><textarea class="in" name="note" rows="2" maxlength="600">${esc(pre.note || "")}</textarea></label>
      </fieldset>
      <fieldset><legend>المصروفات على عقار المالك <em class="muted" style="font-weight:400">(تُخصم من الكشف)</em></legend>
        <div id="expl"></div>
        ${M ? `<label class="field"><span>البيان</span><input class="in" name="exp_desc" data-sg="pm.exp" autocomplete="off" maxlength="100" placeholder="صيانة سباكة، الدور الأول"></label>
        <div class="row c2"><label class="field"><span>المبلغ</span><input class="in ltr" name="exp_amt" inputmode="decimal" style="text-align:right"></label>
        <label class="field"><span>تاريخ المصروف</span><input class="in ltr" type="date" name="exp_date" value="${today}" style="text-align:right"></label></div>
        <div><button class="btn sec sm" type="button" id="addExp">إضافة المصروف</button></div>` : ""}
      </fieldset>
      <div class="foot">${M && !locked ? `<button class="btn" type="button" id="save">${editDoc ? "حفظ التعديل" : "إصدار وحفظ في السجل"}</button>` : ""}<button class="btn sec" type="button" id="dl">${icon("dl")}تنزيل PDF</button><a class="btn ghost" href="#pm-docs">سجل الكشوفات</a></div>
    </form></section>
    <div class="preview-wrap"><div class="lbl"><span>معاينة</span><span>A4</span></div><div class="paper" id="paper"><div class="stage" id="stage"></div></div></div>
  </div>`;
  const f = $("#sf"), paper = $("#paper"), stage = $("#stage");
  const fillProps = () => {
    const ps = data.props.filter((p) => p.owner_id === f.owner.value);
    const cur = f.prop.value || pre.prop || "";
    f.prop.innerHTML = `<option value="">كل عقارات المالك</option>${ps.map((p) => `<option value="${p.id}"${cur === p.id ? " selected" : ""}>${esc(p.name)} · ${p.mode === "marketing" ? "قيد التسويق" : `أتعاب ${Number(p.mgmt_fee_pct)}٪`}</option>`).join("")}`;
  };
  const inPeriod = (x) => x.owner_id === f.owner.value && x.spent_on >= f.from.value && x.spent_on <= f.to.value && (!f.prop.value || x.property_id === f.prop.value);
  const compute = () => {
    const o = data.O[f.owner.value]; if (!o) return null;
    const from = f.from.value, to = f.to.value, pid = f.prop.value, P = pid ? data.PR[pid] : null;
    const mine = data.leases.filter((l) => l.owner_id === o.id && (!pid || l.property_id === pid));
    const lines = mine.flatMap((l) => l.inst.flatMap((i) => paysOf(i).filter((p) => p.paid_on >= from && p.paid_on <= to)
      .map((p) => { const pct = feePct(l, p.paid_on), amount = Number(p.amount); return { unit: l.unit_label, tenant: l.tenant?.full_name || "", due: i.due_date, paid: p.paid_on, ref: p.receipt_ref || "", amount, pct, fee: Math.round(amount * pct) / 100 }; })))
      .sort((a, b) => a.paid.localeCompare(b.paid));
    const PN = Object.fromEntries(data.props.map((p) => [p.id, p.name]));
    const exAll = data.expenses.filter(inPeriod).map((x) => ({ spent_on: x.spent_on, description: x.description + (x.property_id && data.PR[x.property_id]?.mode === "marketing" ? ` (${PN[x.property_id]})` : ""), amount: Number(x.amount), on_owner: x.on_owner !== false, property_id: x.property_id || null }));
    const expenses = exAll.filter((x) => x.on_owner), hjfExp = exAll.filter((x) => !x.on_owner);
    const pending = mine.flatMap((l) => l.inst.filter((i) => isOpen(l, i) && i.due_date <= to).map((i) => ({ unit: l.unit_label, tenant: l.tenant?.full_name, due: i.due_date, amount: remainOf(i) })));
    const C = collectStats(mine, from, to);
    const col = { dueT: C.dueT, ejarDue: C.ejarDue, ejarPct: C.ejarPct, hjfDue: C.hjfDue, hjfPct: C.hjfPct, rest: C.rest, ejarT: C.ejarT, ejarFee: C.ejarFee };
    const sumX = (pid, pred) => data.expenses.filter((x) => x.property_id === pid && pred(x)).reduce((a, x) => a + Number(x.amount), 0);
    const mkt = data.props.filter((p) => p.owner_id === o.id && p.mode === "marketing" && (!pid || p.id === pid) && (p.status === "active" || String(p.updated_at || "").slice(0, 10) >= from))
      .map((p) => ({ name: p.name, kind: p.kind || "", loc: [p.district ? `حي ${p.district}` : "", p.city].filter(Boolean).join("، "), area: p.area ? Number(p.area) : null, plan: p.plan_no || "", parcel: p.parcel_no || "", deed: p.deed_no || "",
        offer: (p.offer_types || []).map((k) => OFFER_L[k]).filter(Boolean).join(" / "), price: p.asking_price != null ? Number(p.asking_price) : null, status: p.status === "active" ? MKT_L[p.mkt_status] || "قيد التسويق" : "انتهى التسويق",
        expP: sumX(p.id, (x) => x.spent_on >= from && x.spent_on <= to), expHjfP: sumX(p.id, (x) => x.on_owner === false && x.spent_on >= from && x.spent_on <= to), expAll: sumX(p.id, (x) => x.spent_on <= to) }));
    return { owner: { full_name: o.full_name, iban: o.iban || "" }, property: P ? { name: P.name, pct: Number(P.mgmt_fee_pct) } : null, from, to, lines, expenses, hjfExp, pending, ejar: C.ejarLines, col, mkt,
      note: f.note.value.trim(), issued: editDoc?.data?.s?.issued || today };
  };
  const drawExp = () => {
    const xs = data.expenses.filter(inPeriod).sort((a, b) => a.spent_on.localeCompare(b.spent_on));
    $("#expl").innerHTML = !f.owner.value ? "" : xs.length ? `<ul class="explist">${xs.map((x) => `<li data-id="${x.id}"><span>${esc(x.description)}<small class="muted"> · ${fmtDate(x.spent_on)}${x.property_id && data.PR[x.property_id] ? ` · ${esc(data.PR[x.property_id].name)}` : ""}${x.on_owner === false ? " · على حساب هجف (لا يُخصم)" : ""}</small></span><b class="ltr">${sar(x.amount)}</b>${M && !locked ? '<button class="btn ghost sm" type="button" data-delx>حذف</button>' : ""}</li>`).join("")}</ul>` : '<p class="muted" style="font-size:14px;margin:0 0 8px">لا توجد مصروفات في هذه الفترة.</p>';
    $$("[data-delx]", f).forEach((b) => b.addEventListener("click", () => {
      const x = data.expenses.find((e) => e.id === b.closest("li").dataset.id);
      deleteItemDialog("pm_owner_expenses", x.id, `المصروف «${x.description}» (${sar(x.amount)} ر.س)`, () => { data.expenses = data.expenses.filter((e) => e.id !== x.id); draw(); });
    }));
  };
  const draw = () => {
    drawExp();
    const s = compute();
    stage.replaceChildren(s ? renderStatement(s) : Object.assign(document.createElement("div"), { className: "empty", textContent: "اختر المالك والفترة" }));
    const k = Math.min(1, (paper.clientWidth - 36) / 793.7);
    if (s) { stage.style.cssText = `width:793.7px;transform:scale(${k})`; paper.style.height = stage.firstChild.offsetHeight * k + 36 + "px"; } else { stage.style.cssText = ""; paper.style.height = ""; }
  };
  fillProps();
  f.owner.addEventListener("change", () => { fillProps(); draw(); });
  f.addEventListener("input", (e) => { if (!String(e.target.name).startsWith("exp_")) draw(); });
  draw();
  $("#addExp")?.addEventListener("click", async (e) => {
    const B = e.currentTarget;
    const amt = Number(String(f.exp_amt.value).replace(/[,\s]/g, ""));
    if (!f.owner.value || !f.exp_desc.value.trim() || !(amt > 0) || !f.exp_date.value) return toast("اختر المالك واكتب البيان والمبلغ والتاريخ", true);
    busy(B, true);
    try {
      const r = await store.pm.insert("pm_owner_expenses", { owner_id: f.owner.value, property_id: f.prop.value || null, spent_on: f.exp_date.value, description: f.exp_desc.value.trim(), amount: amt });
      data.expenses.push(r); f.exp_desc.value = f.exp_amt.value = ""; draw(); toast("أُضيف المصروف");
    } catch (x) { toast(errText(x), true); } finally { busy(B, false); }
  });
  const pdf = async (s, op) => downloadBlob(await renderToPdf(renderStatement(s, op), { size: "a4", ref: `Statement ${s.from} ${s.to}` }), `${op.draft ? "مسودة " : ""}كشف حساب ${s.owner.full_name} ${s.from} - ${s.to}.pdf`);
  $("#save")?.addEventListener("click", async (e) => {
    const B = e.currentTarget;
    const s = compute(); if (!s) return toast("اختر المالك", true);
    if (!s.from || !s.to || s.to < s.from) return toast("حدد الفترة", true);
    const row = { property_id: f.prop.value || null, period_from: s.from, period_to: s.to, title: `كشف حساب ${s.owner.full_name}${s.property ? ` · ${s.property.name}` : ""}`,
      net: stmtTotals(s).net, data: { in: { owner: f.owner.value, prop: f.prop.value, from: s.from, to: s.to, note: s.note }, s } };
    busy(B, true);
    try {
      if (editDoc) await store.pm.update("pm_owner_docs", editDoc.id, row);
      else await store.pm.insert("pm_owner_docs", { owner_id: f.owner.value, kind: "statement", status: "issued", ...row });
      toast(editDoc ? "حُفظ التعديل" : "صدر الكشف وحُفظ في السجل");
      const op = await askPdf({ title: "تنزيل كشف حساب المالك" });
      if (op) await pdf(s, op);
      location.hash = "#pm-docs";
    } catch (x) { toast(errText(x), true); busy(B, false); }
  });
  $("#dl").addEventListener("click", async (e) => {
    const B = e.currentTarget;
    const s = locked ? editDoc.data.s : compute(); if (!s) return toast("اختر المالك", true);
    const op = await askPdf({ title: "تنزيل كشف حساب المالك" }); if (!op) return;
    busy(B, true);
    try { await pdf(s, op); } catch (x) { toast(errText(x), true); } finally { busy(B, false); }
  });
}

/* ---------- بعد إصدار سند لدفعة إيجار ---------- */
export async function linkPaidInstallment(prefill, row) {
  if (!prefill?.installment_id) return;
  await store.pm.update("pm_installments", prefill.installment_id, { paid_at: row.issue_date, receipt_ref: row.ref_no });
}

export const pmRoutes = { pm: viewLeases, lease: viewLease, "pm-dues": viewDues, "pm-people": viewPeople, "pm-lease-new": viewNewLease, "pm-statement": viewStatement };

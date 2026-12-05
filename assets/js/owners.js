// ملف المالك: كل ما يخص المالك في مكان واحد، وتقرير دوري يصدر منه
import { store, can, localPhone, riyadhToday } from "./store.js";
import { $, $$, esc, view, icon, toast, busy, errText, fmtDate, setHead } from "./ui.js";
import { sar } from "./tafqeet.js";
import { loadAll, leaseState, daysBetween, addMonths, paysOf, paidAmt, remainOf, isOpen, settledAmt, ejarDay } from "./pm.js";
import { tplById, expiryOf, expiryTag } from "./contracts.js";
import { renderContract } from "./doc-contract.js";
import { pagesToPdf, downloadBlob, renderToPdf } from "./pdf.js";
import { deleteItemDialog } from "./trash.js";
import { askPdf } from "./pdfopts.js";
import { renderReceipt } from "./doc-receipt.js";

export const OWNER_REF_KEY = "hjf_owner_ref";
const norm = (s) => String(s || "").replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/\s+/g, " ").trim();
const SERVICE = { brokerage: "تسويق ووساطة", "pm-contract": "إدارة أملاك", development: "تطوير عقاري", maintenance: "صيانة", handover: "تسليم واستلام" };

/** كل بيانات المالك من الجداول والمستندات */
export async function ownerData(id) {
  const data = await loadAll();
  const o = data.O[id];
  if (!o) return null;
  const leases = data.leases.filter((l) => l.owner_id === id);
  const refs = new Set(leases.flatMap((l) => l.inst.flatMap((i) => paysOf(i).map((p) => p.receipt_ref)).filter(Boolean)));
  const n = norm(o.full_name);
  const mine = (r) => r.data?.owner_ref === id || (n.length > 3 && (norm(r.party_name) === n || norm(r.data?.owner_name) === n));
  const [contracts, receipts, payments] = await Promise.all(["contract", "receipt", "payment"].map((t) => store.listDocuments({ type: t }).catch(() => [])));
  return {
    o, leases, expenses: data.expenses.filter((x) => x.owner_id === id), props: data.props.filter((p) => p.owner_id === id),
    contracts: contracts.filter(mine),
    receipts: receipts.filter((r) => refs.has(r.ref_no) || r.data?.owner_ref === id),
    payments: payments.filter(mine),
  };
}

/* ================================================================== */
/* الصفحة                                                              */
/* ================================================================== */
async function viewOwner(me, id) {
  const D = id && (await ownerData(id));
  if (!D) { setHead("ملف المالك", "إدارة الأملاك"); view.innerHTML = '<div class="alert err">المالك غير موجود. <a href="#pm-people">رجوع لقائمة الملاك</a></div>'; return; }
  const { o, leases, contracts, receipts, payments, expenses, props } = D;
  const M = can(me, "pm.manage"), managed = props.filter((p) => p.status === "active");
  const today = riyadhToday(), year = today.slice(0, 4);
  setHead(o.full_name, "إدارة الأملاك · ملف المالك",
    can(me, "contracts.create") ? `<a class="btn sec" href="#contract-pm-contract" data-ref>${icon("plus")}عقد إدارة</a> <a class="btn sec" href="#contract-brokerage" data-ref>${icon("plus")}تسويق حصري</a>` : "");
  const active = leases.filter((l) => l.status === "active");
  const inst = leases.flatMap((l) => l.inst.map((i) => ({ ...i, l })));
  const collectedY = inst.flatMap((i) => paysOf(i)).filter((p) => p.paid_on?.startsWith(year)).reduce((s, p) => s + Number(p.amount), 0);
  const ejarY = inst.flatMap((i) => (i.ejar || []).filter((e) => ejarDay(e, i).startsWith(year))).reduce((s, e) => s + Number(e.amount), 0);
  const overdue = inst.filter((i) => isOpen(i.l, i) && i.due_date < today);
  const paidOut = payments.filter((p) => p.status !== "void" && p.issue_date.startsWith(year)).reduce((s, p) => s + Number(p.amount || 0), 0);
  const services = [...new Set(contracts.filter((c) => c.status !== "void").map((c) => SERVICE[c.data?.tpl]).filter(Boolean))];
  if (managed.some((p) => p.mode !== "marketing") && !services.includes("إدارة أملاك")) services.unshift("إدارة أملاك");
  if (managed.some((p) => p.mode === "marketing") && !services.includes("تسويق ووساطة")) services.push("تسويق ووساطة");

  const tbl = (head, rows, empty) => rows.length ? `<div class="scroll"><table class="t"><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>` : `<div class="empty">${empty}</div>`;
  const docBtn = (r) => `<button class="btn ghost sm" data-dl="${r.id}" title="تنزيل">${icon("dl")}<span class="sr">تنزيل</span></button>`;

  view.innerHTML = `
    <section class="panel owner-card"><div class="oc">
      <div><span>الجوال</span><b class="ltr num">${o.phone ? localPhone(o.phone) : "—"}</b></div>
      <div><span>الهوية / السجل</span><b class="ltr num">${esc(o.national_id || "—")}</b></div>
      <div><span>الآيبان</span><b class="ltr num">${esc(o.iban || "—")}</b></div>
      <div><span>إدارة الأملاك</span><b>${managed.filter((p) => p.mode !== "marketing").length ? managed.filter((p) => p.mode !== "marketing").map((p) => `${esc(p.name)} <small class="muted">${Number(p.mgmt_fee_pct)}٪</small>`).join("، ") : '<span class="muted" style="font-weight:400">بدون إدارة (لا أتعاب)</span>'}</b></div>
      ${managed.some((p) => p.mode === "marketing") ? `<div><span>قيد التسويق</span><b>${managed.filter((p) => p.mode === "marketing").map((p) => esc(p.name)).join("، ")}</b></div>` : ""}
      <div><span>الخدمات</span><b>${services.length ? services.join("، ") : "—"}</b></div>
    </div></section>
    <div class="stats">
      <div class="stat"><span>عقود إيجار سارية</span><b>${active.length}</b></div>
      <div class="stat"><span>المسدَّد في ${year}</span><b>${sar(collectedY + ejarY)}<small>ر.س${ejarY ? ` · منها ${sar(ejarY)} عبر إيجار للمالك مباشرة` : ""}</small></b></div>
      <div class="stat"><span>دفعات متأخرة</span><b>${overdue.length}${overdue.length ? `<small> · ${sar(overdue.reduce((s, i) => s + remainOf(i), 0))} ر.س</small>` : ""}</b></div>
      <div class="stat"><span>المحوّل للمالك في ${year}</span><b>${sar(paidOut)}<small>ر.س</small></b></div>
    </div>

    <div class="owner-acts">
      <a class="btn sec" href="#pm-report~${o.id}">التقرير الدوري للمالك</a>
      <a class="btn sec" href="#pm-statement~${o.id}">كشف حساب</a>
      <a class="btn ghost" href="#pm-props~${o.id}">عقارات المالك${props.length ? ` (${props.length})` : ""}</a>
      <a class="btn ghost" href="#pm-docs">سجل الكشوفات والتقارير</a>
    </div>

    <div class="grid2 even">
    <section class="panel"><header><h2>العقود مع هجف</h2><div class="sp"></div><span class="muted" style="font-size:14px">${contracts.length}</span></header>
      ${tbl(["العقد", "الرقم", "الحالة", "الانتهاء", ""], contracts.map((r) => `<tr data-id="${r.id}"><td>${esc(tplById[r.data?.tpl]?.title || "")}</td><td class="ref ltr">${esc(r.ref_no)}</td>
        <td>${r.status === "void" ? '<span class="tag no">ملغى</span>' : r.signed_at ? '<span class="tag ok">موقّع</span>' : '<span class="tag cu">بانتظار التوقيع</span>'}</td><td>${expiryTag(expiryOf(r))}</td><td class="acts">${docBtn(r)}</td></tr>`),
        'لا توجد عقود مرتبطة. اربط العقد بالمالك من خانة "ملف المالك" عند إنشائه.')}
    </section>
    <section class="panel"><header><h2>عقود الإيجار</h2><div class="sp"></div><span class="muted" style="font-size:14px">${leases.length}</span></header>
      ${tbl(["الوحدة", "المستأجر", "النهاية", "المحصّل", "الحالة"], leases.map((l) => `<tr><td>${esc(l.unit_label)}</td><td>${esc(l.tenant?.full_name || "")}</td><td class="num">${fmtDate(l.end_date)}</td>
        <td class="num">${sar(l.inst.reduce((s, i) => s + settledAmt(i), 0))} / ${sar(l.inst.reduce((s, i) => s + Number(i.amount), 0))}</td><td>${leaseState(l, today)}</td></tr>`), "لا توجد عقود إيجار")}
    </section>
    <section class="panel"><header><h2>سندات القبض</h2><div class="sp"></div><span class="muted" style="font-size:14px">${receipts.length}</span></header>
      ${tbl(["الرقم", "التاريخ", "من", "المبلغ", ""], receipts.map((r) => `<tr data-id="${r.id}" class="${r.status === "void" ? "void" : ""}"><td class="ref ltr">${esc(r.ref_no)}</td><td class="num">${fmtDate(r.issue_date)}</td><td>${esc(r.party_name)}</td><td class="num">${sar(r.amount)}</td><td class="acts">${docBtn(r)}</td></tr>`), "لا توجد سندات قبض مرتبطة بوحدات المالك")}
    </section>
    <section class="panel"><header><h2>سندات الصرف والمصروفات</h2><div class="sp"></div></header>
      ${tbl(["البيان", "التاريخ", "المبلغ", ""], [
        ...payments.map((r) => `<tr data-id="${r.id}" class="${r.status === "void" ? "void" : ""}"><td>${esc(r.data?.purpose_type || "سند صرف")} <a class="ref ltr" style="font-size:13.5px" href="#payments~${encodeURIComponent(r.ref_no)}">${esc(r.ref_no)}</a></td><td class="num">${fmtDate(r.issue_date)}</td><td class="num">${sar(r.amount)}</td><td class="acts">${docBtn(r)}</td></tr>`),
        ...expenses.map((x) => `<tr data-x="${x.id}"><td>مصروف: ${esc(x.description)}</td><td class="num">${fmtDate(x.spent_on)}</td><td class="num">${sar(x.amount)}</td><td class="acts">${M ? '<button class="btn ghost sm" data-delx>حذف</button>' : ""}</td></tr>`)], "لا توجد سندات صرف أو مصروفات")}
      ${payments.length ? '<p class="muted" style="font-size:14px;margin:8px 16px 12px">سند الصرف يُلغى من صفحة <a href="#payments">سندات الصرف</a> (اضغط رقمه هناك ثم «إلغاء السند»). المصروف يُحذف من هنا ويروح لسلة المحذوفات.</p>' : ""}
    </section></div>`;

  // روابط إنشاء عقد مرتبط بهذا المالك
  $$("[data-ref]").forEach((a) => a.addEventListener("click", () => sessionStorage.setItem(OWNER_REF_KEY, id)));
  // تنزيل أي مستند
  const all = [...contracts, ...receipts, ...payments];
  $$("[data-dl]", view).forEach((b) => b.addEventListener("click", async () => {
    const r = all.find((x) => x.id === b.dataset.dl);
    const o = await askPdf({ title: `تنزيل ${r.ref_no}` }); if (!o) return;
    busy(b, true);
    try {
      const blob = r.doc_type === "contract" ? await pagesToPdf(await renderContract(tplById[r.data.tpl], r, o), { ref: r.ref_no }) : await renderToPdf(renderReceipt(r, o), { ref: r.ref_no, title: r.ref_no });
      downloadBlob(blob, `${r.ref_no}${o.draft ? "-مسودة" : ""}.pdf`);
    } catch (x) { toast(errText(x), true); } finally { busy(b, false); }
  }));

  $$("[data-delx]", view).forEach((b) => b.addEventListener("click", () => {
    const x = expenses.find((e) => e.id === b.closest("tr").dataset.x);
    deleteItemDialog("pm_owner_expenses", x.id, `المصروف «${x.description}» (${sar(x.amount)} ر.س)`, () => dispatchEvent(new HashChangeEvent("hashchange")));
  }));
}

export const ownerRoutes = { owner: viewOwner };

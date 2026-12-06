// بوابة المالك: حساب عرض مربوط بمالك واحد (قراءة فقط).
// الخادم لا يعيد لهذا الحساب إلا بيانات مالكه (025_client_view.sql)، وهذه الصفحة تجمع له
// ما يستلمه المالك من هجف في مكان واحد: عقاراته، ونماذج التقرير الدوري وكشف الحساب والسند والعقود.
import { COMPANY } from "./config.js";
import { store, riyadhToday, localPhone } from "./store.js";
import { $, $$, esc, view, dlg, icon, toast, modal, busy, errText, fmtDate, setHead } from "./ui.js";
import { sar } from "./tafqeet.js";
import { loadAll, addMonths, collectStats, feePct } from "./pm.js";
import { reportDoc, withImages } from "./pm-props.js";
import { renderContract } from "./doc-contract.js";
import { renderStatement } from "./doc-statement.js";
import { renderReceipt, hijri, greg } from "./doc-receipt.js";
import { pagesToPdf, renderToPdf, downloadBlob } from "./pdf.js";
import { tplById } from "./contracts.js";
import { draftMark } from "./draft-mark.js";

// المسارات المسموحة لحساب العرض (أي مسار غيرها يرجع للرئيسية)
export const CLIENT_ROUTES = ["home", "client", "pm", "lease", "pm-dues", "pm-people", "owner", "pm-report", "pm-statement", "pm-props", "pm-docs"];
// نفس قائمة الموظفين، بدون الحسابات والإدارة والسندات والمسودات
export const CLIENT_NAV = [
  { href: "#home", label: "الرئيسية", ic: "home" },
  { grp: "الإيجار" },
  { href: "#pm", label: "عقود الإيجار", ic: "key" },
  { href: "#pm-dues", label: "الدفعات والتحصيل", ic: "rcv" },
  { href: "#pm-people", label: "الملاك والمستأجرون", ic: "staff" },
  { href: "#pm-report", label: "التقرير الدوري للمالك", ic: "inv" },
  { href: "#pm-statement", label: "كشف حساب مالك", ic: "stm" },
  { grp: "إدارة الأملاك" },
  { href: "#pm-props", label: "العقارات المُدارة", ic: "home" },
  { href: "#pm-docs", label: "سجل الكشوفات والتقارير", ic: "ctr" },
];

const FEE = 5;
const SAMPLE_REF = "HJF-RCV-2026-0000"; // نسبة أتعاب افتراضية للنماذج فقط
const r2 = (x) => Math.round(x * 100) / 100;
const lastDay = (iso) => new Date(Date.parse(addMonths(iso.slice(0, 8) + "01", 1) + "T00:00:00Z") - 864e5).toISOString().slice(0, 10);

/** علامة "مسودة" واضحة على كل صفحة (مع إبقاء الختم ظاهراً تحتها في السند والكشف) */
function tag(el) {
  el.insertAdjacentHTML("beforeend", draftMark(true));
  return el;
}

/** بيانات المالك الحقيقية (المسموحة للحساب) + عقار ودفعات توضيحية للنماذج */
async function sampleData() {
  const data = await loadAll();
  const o = data.owners[0] || { id: "sample", full_name: "المالك" };
  const realProp = data.props.find((p) => p.status === "active" && p.mode !== "marketing");
  const l0 = data.leases.find((l) => l.status === "active") || data.leases[0];
  const P = { id: realProp?.id || "sample-prop", owner_id: o.id, name: realProp?.name || (l0 ? "عقار " + (l0.unit_label.split("،").pop().trim() || "المالك") : "عقار المالك"),
    kind: realProp?.kind || "دور سكني", district: realProp?.district || "", city: realProp?.city || "الرياض", status: "active", mode: "manage",
    mgmt_fee_pct: Number(realProp?.mgmt_fee_pct) || FEE, contract_start: null, contract_end: null };
  const start = l0?.start_date || riyadhToday().slice(0, 8) + "01";
  const lease = {
    id: l0?.id || "sample-lease", owner_id: o.id, property_id: P.id, property: P, status: "active",
    unit_label: l0?.unit_label || "الوحدة رقم ١", tenant: { full_name: l0?.tenant?.full_name || "المستأجر" },
    start_date: start, end_date: l0?.end_date || addMonths(start, 12), annual_rent: Number(l0?.annual_rent) || 60000, cycle: l0?.cycle || "annual", details: {},
  };
  const amt = l0?.inst?.[0] ? Number(l0.inst[0].amount) : lease.annual_rent;
  const due = l0?.inst?.[0]?.due_date || start;
  // الدفعة الأولى تُحصَّل عن طريق هجف بسند قبض في موعدها (توضيحي)
  lease.inst = [{ id: "s-i1", lease_id: lease.id, seq: 1, due_date: due, amount: amt, pays: [{ receipt_ref: SAMPLE_REF, amount: amt, paid_on: due }], ejar: [] }];
  const from = due.slice(0, 8) + "01", to = lastDay(due), issued = addMonths(from, 1);
  const expenses = [
    { id: "s-x1", owner_id: o.id, property_id: P.id, spent_on: addDaysISO(due, 3), description: "صيانة وقائية للتكييف", amount: 450, on_owner: true },
    { id: "s-x2", owner_id: o.id, property_id: P.id, spent_on: addDaysISO(due, -10), description: "تصوير الوحدة وتجهيز إعلان التأجير", amount: 300, on_owner: false },
  ].filter((x) => x.spent_on >= from && x.spent_on <= to);
  return { o, P, lease, expenses, from, to, issued, data };
}
function addDaysISO(iso, n) { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

/* ---------------- النماذج ---------------- */
async function samplePages(kind) {
  const S = await sampleData();
  const { o, P, lease, expenses, from, to, issued } = S;
  if (kind === "report") {
    // التقرير المثال المحفوظ في سجل الكشوفات (إن وُجد) يُعرض بدل المبني تلقائياً
    const saved = (await store.pm.list("pm_owner_docs").catch(() => [])).filter((d) => d.kind === "report" && d.owner_id === o.id && d.data?.tpl)
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0];
    if (saved) return { pages: await renderContract(await withImages(saved.data.tpl), saved.data.doc, { draft: true }), name: `مسودة ${saved.data.tpl.title} - ${o.full_name}` };
    const D = { o, leases: [lease], expenses, props: [P, ...S.data.props.filter((p) => p.mode === "marketing" && p.status === "active")], contracts: [], receipts: [], payments: [] };
    const f = { kind: "m", from, to,
      done_opts: ["معاينة دورية للعقار", "تصوير الوحدات", "توثيق عقد إيجار في منصة إيجار"], done: "",
      pending_opts: ["اعتماد عرض سعر صيانة"], pending: "",
      plan_opts: ["معاينة دورية", "صيانة وقائية للتكييف قبل الصيف", "دراسة أسعار الإيجار في الحي"], plan: "" };
    const [tpl, doc] = reportDoc(D, f, issued, null);
    const pages = await renderContract(await withImages(tpl), doc);
    return { pages: pages.map(tag), name: `مسودة التقرير الدوري - ${o.full_name}` };
  }
  if (kind === "statement") {
    const C = collectStats([lease], from, to);
    const s = { owner: { full_name: o.full_name, iban: o.iban || "" }, property: { name: P.name, pct: Number(P.mgmt_fee_pct) }, from, to,
      lines: lease.inst.flatMap((i) => i.pays.map((p) => { const pct = feePct(lease, p.paid_on); return { unit: lease.unit_label, tenant: lease.tenant.full_name, due: i.due_date, paid: p.paid_on, ref: p.receipt_ref, amount: Number(p.amount), pct, fee: Math.round(Number(p.amount) * pct) / 100 }; })),
      expenses: expenses.filter((x) => x.on_owner).map((x) => ({ spent_on: x.spent_on, description: x.description, amount: x.amount, on_owner: true })),
      hjfExp: expenses.filter((x) => !x.on_owner).map((x) => ({ spent_on: x.spent_on, description: x.description, amount: x.amount, on_owner: false })),
      pending: [], ejar: C.ejarLines, col: { dueT: C.dueT, ejarDue: C.ejarDue, ejarPct: C.ejarPct, hjfDue: C.hjfDue, hjfPct: C.hjfPct, rest: C.rest, ejarT: C.ejarT, ejarFee: C.ejarFee },
      mkt: [], note: "", issued };
    return { el: tag(renderStatement(s)), size: "a4", name: `مسودة كشف حساب - ${o.full_name}` };
  }
  if (kind === "receipt") {
    const amount = r2(lease.inst[0].amount);
    const doc = { doc_type: "receipt", ref_no: SAMPLE_REF, issue_date: lease.inst[0].due_date, party_name: lease.tenant.full_name, amount, status: "issued",
      created_by_name: "", data: { method: "transfer", bank: "مصرف الراجحي", method_ref: "000000", purpose_type: "دفعة إيجار", purpose: lease.cycle === "annual" ? "الإيجار السنوي" : "الدفعة الأولى من عقد الإيجار", property: lease.unit_label } };
    return { el: tag(renderReceipt(doc)), size: "a5l", name: `مسودة سند قبض` };
  }
  // العقود: مسودة معبّأة ببيانات المالك وعقاره
  const tpl = tplById[kind === "pm" ? "pm-contract" : "brokerage"];
  const base = { owner_name: o.full_name, owner_id_no: o.national_id || "", owner_phone: o.phone ? localPhone(o.phone) : "", owner_iban: o.iban || "",
    property_name: P.name, district: P.district || (lease.unit_label.includes("القيروان") ? "القيروان" : ""), city: P.city || "الرياض", hjf_rep_name: "", owner_kind: "فرد" };
  const data = kind === "pm"
    ? { ...base, fee_pct: P.mgmt_fee_pct, units_count: 1, units_desc: lease.unit_label }
    : { ...base, deal_type: "البيع" };
  const doc = { doc_type: "contract", issue_date: riyadhToday(), party_name: o.full_name, amount: null, data: { tpl: tpl.id, ...data } };
  const pages = await renderContract(tpl, doc, { draft: true });
  return { pages, name: `مسودة ${tpl.title} - ${o.full_name}` };
}

function showDoc(kind, title) {
  modal(`<header><h3>${esc(title)}</h3></header>
    <div class="db"><div class="paper pages" id="cp"><div class="empty">جارٍ التجهيز…</div></div></div>
    <footer><button class="btn" id="cdl" type="button" disabled>${icon("dl")}تنزيل PDF</button><button class="btn sec" data-close type="button">إغلاق</button></footer>`, async (d) => {
    dlg.style.maxWidth = "900px";
    dlg.addEventListener("close", () => (dlg.style.maxWidth = ""), { once: true });
    try {
      const r = await samplePages(kind);
      const paper = $("#cp", d);
      const list = r.pages || [r.el];
      const W = r.size === "a5l" ? 793.7 : 793.7, H = r.size === "a5l" ? 559.4 : 1122.5;
      const k = Math.min(1, (paper.clientWidth - 36) / W);
      paper.replaceChildren(...list.map((p) => { const w = document.createElement("div"); w.className = "pgwrap"; w.style.cssText = `width:${W * k}px;height:${(r.size === "a4" ? p.offsetHeight || H : H) * k}px`; p.style.transform = `scale(${k})`; p.style.transformOrigin = "top right"; w.appendChild(p); return w; }));
      if (r.size === "a4") requestAnimationFrame(() => { const p = list[0]; p.parentElement.style.height = p.offsetHeight * k + "px"; });
      const b = $("#cdl", d); b.disabled = false;
      b.addEventListener("click", async () => {
        busy(b, true, "جارٍ الإعداد");
        try {
          const again = await samplePages(kind);
          const blob = again.pages ? await pagesToPdf(again.pages, { title: again.name, ref: "SAMPLE" }) : await renderToPdf(again.el, { size: again.size, title: again.name, ref: "SAMPLE" });
          downloadBlob(blob, `${again.name}.pdf`);
        } catch (x) { toast(errText(x), true); } finally { busy(b, false); }
      });
    } catch (x) { console.error(x); $("#cp", d).innerHTML = `<div class="alert err">${esc(errText(x))}</div>`; }
  });
}

/* ---------------- الصفحة ---------------- */
async function viewClient(me) {
  if (me.role !== "client") return (location.hash = "#home");
  const today = riyadhToday();
  setHead("الرئيسية", hijri(today) + " هـ · " + greg(today) + " م", "", "حساب عرض");
  view.innerHTML = '<div class="empty">جارٍ التجهيز…</div>';
  const data = await loadAll();
  const o = data.owners[0];
  const props = data.props.filter((p) => p.status === "active");
  const leases = data.leases.filter((l) => l.status === "active");
  const rent = leases.reduce((s, l) => s + Number(l.annual_rent || 0), 0);
  const card = (k, ic, t, sub, cta) => `<button class="cl-card" type="button" data-doc="${k}"><span class="cl-ic">${icon(ic)}</span><b>${t}</b><small>${sub}</small><em>${cta}</em></button>`;
  const link = (href, ic, t, sub) => `<a class="cl-card" href="${href}"><span class="cl-ic">${icon(ic)}</span><b>${t}</b><small>${sub}</small><em>فتح</em></a>`;
  view.innerHTML = `
    <section class="panel cl-hero"><div class="body">
      <small class="muted">المالك</small>
      <h2>${esc(o?.full_name || "لا يوجد مالك مربوط بهذا الحساب")}</h2>
      <p class="muted">هذا الحساب للعرض فقط، ويظهر فيه هذا المالك وحده: عقاراته وعقود إيجاره ودفعاتها وتقاريره وكشوفاته.</p>
    </div>
    <div class="stats" style="margin:0;border:0;border-top:1px solid var(--line);border-radius:0">
      <div class="stat"><span>العقارات المُدارة</span><b>${props.length || (leases.length ? 1 : 0)}</b></div>
      <div class="stat"><span>عقود الإيجار السارية</span><b>${leases.length}</b></div>
      <div class="stat"><span>إجمالي الإيجار السنوي</span><b class="ltr">${sar(rent)}<small>ر.س</small></b></div>
      <div class="stat"><span>أقرب استحقاق</span><b>${(() => { const n = data.inst.filter((i) => i.due_date >= today).sort((a, b) => a.due_date.localeCompare(b.due_date))[0]; return n ? fmtDate(n.due_date) : "—"; })()}</b></div>
    </div></section>

    <h3 class="cl-h">بيانات المالك</h3>
    <div class="cl-grid">
      ${link("#pm-props", "home", "العقارات المُدارة", "بيانات كل عقار والصك والكروكي وحالة التسويق")}
      ${link("#pm", "key", "عقود الإيجار والدفعات", "المستأجرون ومواعيد الاستحقاق وما سُدّد عبر منصة إيجار")}
      ${o ? link(`#owner~${o.id}`, "staff", "ملف المالك", "العقود والسندات والمصروفات في صفحة واحدة") : ""}
    </div>

    <h3 class="cl-h">ما يستلمه المالك <small class="muted">مسودات للعرض، اضغط على أي منها لمعاينتها وتنزيلها</small></h3>
    <div class="cl-grid">
      ${card("report", "inv", "التقرير الدوري", "ما تم خلال الشهر، وما يحتاج قرار المالك، وخطة الشهر القادم", "معاينة المسودة")}
      ${card("statement", "stm", "كشف حساب المالك", "التحصيل عبر إيجار وعن طريق هجف، والأتعاب والمصروفات والصافي", "معاينة المسودة")}
      ${card("receipt", "rcv", "سند قبض مختوم", "يصدر مرقّماً من النظام، عليه الختم ورمز QR للتحقق من صحته", "معاينة المسودة")}
    </div>

    <h3 class="cl-h">العقود <small class="muted">مسودات معبّأة ببيانات المالك، وتُوقَّع إلكترونياً من الجوال</small></h3>
    <div class="cl-grid">
      ${card("pm", "ctr", "عقد إدارة أملاك", "إدارة وتأجير وتحصيل وصيانة بنسبة أتعاب من المحصّل", "معاينة المسودة")}
      ${card("brokerage", "ctr", "عقد تسويق حصري", "تسويق ووساطة حصرية للبيع أو التأجير", "معاينة المسودة")}
    </div>`;
  $$("[data-doc]", view).forEach((b) => b.addEventListener("click", () => showDoc(b.dataset.doc, b.querySelector("b").textContent)));
}

export const clientRoutes = { client: viewClient };
export { viewClient };

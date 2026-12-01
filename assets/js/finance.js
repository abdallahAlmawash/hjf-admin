// المالية الداخلية: الدخل والمصروفات الشهرية من السندات، وسجل العمولات حسب الصفقة والموظف
// ملاحظة: هذه دفاتر داخلية، وليست فوترة إلكترونية لهيئة الزكاة.
import { store, can, riyadhToday } from "./store.js";
import { $, $$, esc, view, dlg, icon, toast, modal, busy, errText, fmtDate, setHead } from "./ui.js";
import { sar } from "./tafqeet.js";

const T = "fin_deals";
const MONTHS = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const DEAL_TYPES = ["بيع", "تأجير", "إدارة أملاك", "تطوير", "أخرى"];
const tabs = (cur) => `<div class="tabs">${[["finance", "الدخل والمصروفات"], ["fin-ledger", "الدفتر وكشف الحساب"], ["fin-tax", "الزكاة والضريبة والصدقة"], ["finance-commissions", "العمولات"]]
  .map(([h, l]) => `<a href="#${h}"${h === cur ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</div>`;
const num = (x) => Number(String(x ?? "").replace(/[,\s]/g, "")) || 0;

/* ================================================================== */
async function viewMonthly(me) {
  setHead("المالية", "الدخل والمصروفات");
  const [rc, py] = await Promise.all([store.listDocuments({ type: "receipt" }), store.listDocuments({ type: "payment" })]);
  const live = (a) => a.filter((r) => r.status !== "void");
  const today = riyadhToday();
  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1 - i, 1)); return d.toISOString().slice(0, 7); });
  const sum = (a, m) => a.filter((r) => r.issue_date.startsWith(m)).reduce((s, r) => s + Number(r.amount), 0);
  const R = live(rc), P = live(py);
  const rows = months.map((m) => ({ m, inc: sum(R, m), exp: sum(P, m) }));
  const cur = rows[0];
  const byCat = (a, m) => { const o = {}; a.filter((r) => r.issue_date.startsWith(m)).forEach((r) => (o[r.data?.purpose_type || "أخرى"] = (o[r.data?.purpose_type || "أخرى"] || 0) + Number(r.amount))); return Object.entries(o).sort((x, y) => y[1] - x[1]); };
  const max = Math.max(1, ...rows.map((r) => Math.max(r.inc, r.exp)));
  const label = (m) => `${MONTHS[+m.slice(5) - 1]} ${m.slice(0, 4)}`;
  view.innerHTML = `${tabs("finance")}
    <div class="stats">
      <div class="stat"><span>مقبوضات ${MONTHS[+cur.m.slice(5) - 1]}</span><b>${sar(cur.inc)}<small>ر.س</small></b></div>
      <div class="stat"><span>مصروفات ${MONTHS[+cur.m.slice(5) - 1]}</span><b>${sar(cur.exp)}<small>ر.س</small></b></div>
      <div class="stat"><span>الصافي</span><b class="${cur.inc - cur.exp < 0 ? "neg" : ""}">${sar(cur.inc - cur.exp)}<small>ر.س</small></b></div>
      <div class="stat"><span>الصافي آخر ١٢ شهراً</span><b>${sar(rows.reduce((s, r) => s + r.inc - r.exp, 0))}<small>ر.س</small></b></div>
    </div>
    <div class="grid2">
      <section class="panel"><header><h2>آخر ١٢ شهراً</h2><div class="sp"></div><span class="lg"><i class="inc"></i>مقبوضات</span><span class="lg"><i class="exp"></i>مصروفات</span></header>
        <div class="scroll"><table class="t"><thead><tr><th>الشهر</th><th style="width:40%"></th><th class="amt">المقبوضات</th><th class="amt">المصروفات</th><th class="amt">الصافي</th></tr></thead><tbody>
        ${rows.map((r) => `<tr><td style="white-space:nowrap">${label(r.m)}</td><td><div class="bars"><i class="inc" style="width:${(r.inc / max) * 100}%"></i><i class="exp" style="width:${(r.exp / max) * 100}%"></i></div></td>
          <td class="amt ltr">${sar(r.inc)}</td><td class="amt ltr">${sar(r.exp)}</td><td class="amt ltr${r.inc - r.exp < 0 ? " neg" : ""}">${sar(r.inc - r.exp)}</td></tr>`).join("")}
        </tbody></table></div></section>
      <div style="display:flex;flex-direction:column;gap:20px">
        <section class="panel"><header><h2>مصادر الدخل هذا الشهر</h2></header>${catTable(byCat(R, cur.m))}</section>
        <section class="panel"><header><h2>أبواب الصرف هذا الشهر</h2></header>${catTable(byCat(P, cur.m))}</section>
      </div>
    </div>
    <p class="muted" style="font-size:13px;margin-top:14px">الأرقام محسوبة من سندات القبض والصرف السارية فقط (الملغاة مستبعدة). هذه دفاتر داخلية، والفواتير الضريبية تصدر من مزوّد معتمد لدى هيئة الزكاة.</p>`;
}
const catTable = (a) => !a.length ? '<div class="empty">لا توجد حركة</div>' :
  `<table class="t"><tbody>${a.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="amt ltr">${sar(v)}</td></tr>`).join("")}</tbody></table>`;

/* ================================================================== */
async function viewCommissions(me) {
  const m = can(me, "finance.manage");
  setHead("المالية", "العمولات", m ? `<button class="btn" id="add">${icon("plus")}تسجيل صفقة</button>` : "");
  const [deals, staff] = await Promise.all([store.pm.list(T), can(me, "staff.manage") ? store.listStaff() : store.listStaff().catch(() => [me])]);
  const S = Object.fromEntries(staff.map((s) => [s.id, s]));
  const year = riyadhToday().slice(0, 4);
  const per = {};
  deals.filter((d) => d.deal_date.startsWith(year)).forEach((d) => {
    const p = (per[d.employee_id] ||= { deals: 0, value: 0, total: 0, emp: 0, unpaid: 0 });
    p.deals++; p.value += num(d.deal_value); p.total += num(d.commission); p.emp += empShare(d); if (!d.paid_ref) p.unpaid += empShare(d);
  });
  view.innerHTML = `${tabs("finance-commissions")}
    <section class="panel" style="margin-bottom:20px"><header><h2>أداء الموظفين في ${year}</h2></header>
      ${Object.keys(per).length ? `<div class="scroll"><table class="t"><thead><tr><th>الموظف</th><th>الصفقات</th><th class="amt">قيمة الصفقات</th><th class="amt">عمولة الشركة</th><th class="amt">نصيب الموظف</th><th class="amt">غير مصروف</th></tr></thead><tbody>
      ${Object.entries(per).sort((a, b) => b[1].total - a[1].total).map(([id, p]) => `<tr><td>${esc(S[id]?.full_name || "موظف سابق")}</td><td class="num">${p.deals}</td><td class="amt ltr">${sar(p.value)}</td><td class="amt ltr">${sar(p.total)}</td><td class="amt ltr">${sar(p.emp)}</td><td class="amt ltr${p.unpaid ? " neg" : ""}">${sar(p.unpaid)}</td></tr>`).join("")}
      </tbody></table></div>` : '<div class="empty">لا توجد صفقات مسجلة هذا العام</div>'}</section>
    <section class="panel"><header><h2>سجل الصفقات</h2></header>
      ${deals.length ? `<div class="scroll"><table class="t"><thead><tr><th>التاريخ</th><th>الصفقة</th><th>النوع</th><th>الموظف</th><th class="amt">القيمة</th><th class="amt">العمولة</th><th class="amt">نصيب الموظف</th><th>الصرف</th><th></th></tr></thead><tbody>
      ${deals.sort((a, b) => b.deal_date.localeCompare(a.deal_date)).map((d) => `<tr data-id="${d.id}"><td class="num">${fmtDate(d.deal_date)}</td><td>${esc(d.title)}${d.client ? `<br><small class="muted">${esc(d.client)}</small>` : ""}</td><td>${esc(d.deal_type)}</td>
        <td>${esc(S[d.employee_id]?.full_name || "")}</td><td class="amt ltr">${sar(d.deal_value)}</td><td class="amt ltr">${sar(d.commission)}</td><td class="amt ltr">${sar(empShare(d))} <small class="muted">(${num(d.employee_pct)}٪)</small></td>
        <td>${d.paid_ref ? `<span class="tag ok">مصروفة</span> <small class="muted ltr">${esc(d.paid_ref)}</small>` : '<span class="tag cu">مستحقة</span>'}</td>
        <td class="acts">${m && !d.paid_ref && can(me, "payments.create") ? '<button class="btn sec sm" data-pay>صرف</button>' : ""}</td></tr>`).join("")}
      </tbody></table></div>` : '<div class="empty"><b>لا توجد صفقات</b>سجّل كل صفقة تُغلق مع عمولتها ونصيب الموظف منها.</div>'}</section>`;
  const reload = () => dispatchEvent(new HashChangeEvent("hashchange"));
  $("#add")?.addEventListener("click", () => dealDialog(staff, reload));
  $$("[data-pay]", view).forEach((b) => b.addEventListener("click", () => {
    const d = deals.find((x) => x.id === b.closest("tr").dataset.id);
    sessionStorage.setItem("hjf_payment_prefill", JSON.stringify({ deal_id: d.id, party_name: S[d.employee_id]?.full_name || "", amount: empShare(d), purpose_type: "عمولة موظف", purpose: `نصيبه من عمولة صفقة ${d.title}` }));
    location.hash = "#payment-new";
  }));
}
const empShare = (d) => Math.round(num(d.commission) * num(d.employee_pct)) / 100;

function dealDialog(staff, done) {
  modal(`<header><h3>تسجيل صفقة</h3></header>
    <form class="db" id="df" novalidate>
      <label class="field"><span>الصفقة</span><input class="in" name="title" maxlength="100" placeholder="مثال: بيع فيلا حي الملقا"></label>
      <div class="row c2"><label class="field"><span>النوع</span><select class="in" name="deal_type">${DEAL_TYPES.map((x) => `<option>${x}</option>`).join("")}</select></label>
      <label class="field"><span>التاريخ</span><input class="in ltr" type="date" name="deal_date" value="${riyadhToday()}" style="text-align:right"></label></div>
      <label class="field"><span>العميل <em>(اختياري)</em></span><input class="in" name="client" maxlength="100"></label>
      <div class="row c2"><label class="field"><span>قيمة الصفقة (ر.س)</span><input class="in ltr" name="deal_value" inputmode="decimal" style="text-align:right"></label>
      <label class="field"><span>عمولة الشركة (ر.س)</span><input class="in ltr" name="commission" inputmode="decimal" style="text-align:right"></label></div>
      <div class="row c2"><label class="field"><span>الموظف</span><select class="in" name="employee_id">${staff.filter((s) => s.active).map((s) => `<option value="${s.id}">${esc(s.full_name)}</option>`).join("")}</select></label>
      <label class="field"><span>نصيب الموظف ٪ من العمولة</span><input class="in ltr" name="employee_pct" value="25" inputmode="decimal" style="text-align:right"></label></div>
      <div class="words" id="dw" hidden></div>
      <label class="field"><span>رقم سند القبض للعمولة <em>(اختياري)</em></span><input class="in ltr" name="receipt_ref" placeholder="HJF-RCV-2026-0001" style="text-align:right"></label>
      <div class="alert err" id="de" hidden></div>
    </form>
    <footer><button class="btn" id="dgo" type="button">حفظ</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    const f = $("#df", d);
    f.addEventListener("input", () => { const c = num(f.commission.value), p = num(f.employee_pct.value); $("#dw", d).hidden = !c; $("#dw", d).textContent = `نصيب الموظف ${sar((c * p) / 100)} ر.س، ونصيب الشركة ${sar(c - (c * p) / 100)} ر.س`; });
    $("#dgo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, v = Object.fromEntries(new FormData(f)), de = $("#de", d);
      const p = v.title.trim().length < 2 ? "اكتب اسم الصفقة" : !(num(v.commission) > 0) ? "اكتب العمولة" : !(num(v.employee_pct) >= 0 && num(v.employee_pct) <= 100) ? "النسبة بين ٠ و١٠٠" : null;
      if (p) { de.textContent = p; de.hidden = false; return; }
      busy(B, true);
      try {
        await store.pm.insert(T, { title: v.title.trim(), deal_type: v.deal_type, deal_date: v.deal_date, client: v.client.trim() || null, deal_value: num(v.deal_value), commission: num(v.commission),
          employee_id: v.employee_id, employee_pct: num(v.employee_pct), receipt_ref: v.receipt_ref.trim() || null, paid_ref: null });
        dlg.close(); toast("تم تسجيل الصفقة"); done();
      } catch (x) { de.textContent = errText(x); de.hidden = false; busy(B, false); }
    });
  });
}

export async function linkPaidDeal(prefill, row) {
  if (prefill?.deal_id) await store.pm.update(T, prefill.deal_id, { paid_ref: row.ref_no });
}
export const PAY_PREFILL_KEY = "hjf_payment_prefill";
export const financeRoutes = { finance: viewMonthly, "finance-commissions": viewCommissions };

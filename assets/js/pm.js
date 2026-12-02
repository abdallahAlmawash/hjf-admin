// إدارة الأملاك: الملاك، المستأجرون، عقود الإيجار، الدفعات، كشف حساب المالك
import { store, can, normalizePhone, localPhone, riyadhToday } from "./store.js";
import { $, $$, esc, view, dlg, icon, toast, modal, busy, errText, fmtDate, setHead } from "./ui.js";
import { sar } from "./tafqeet.js";
import { renderStatement } from "./doc-statement.js";
import { renderToPdf, downloadBlob } from "./pdf.js";
import { askPdf } from "./pdfopts.js";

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

/* ---------- تحميل البيانات ---------- */
export async function loadAll() {
  const [owners, tenants, leases, inst, expenses] = await Promise.all(
    ["pm_owners", "pm_tenants", "pm_leases", "pm_installments", "pm_owner_expenses"].map((t) => store.pm.list(t)));
  const O = Object.fromEntries(owners.map((o) => [o.id, o])), T = Object.fromEntries(tenants.map((t) => [t.id, t]));
  const byLease = {};
  inst.forEach((i) => (byLease[i.lease_id] ||= []).push(i));
  Object.values(byLease).forEach((a) => a.sort((x, y) => x.seq - y.seq));
  leases.forEach((l) => { l.owner = O[l.owner_id]; l.tenant = T[l.tenant_id]; l.inst = byLease[l.id] || []; });
  return { owners, tenants, leases, inst, expenses, O, T };
}

/* ---------- التذكيرات (تُستخدم في الرئيسية) ---------- */
export async function pmReminders() {
  const today = riyadhToday();
  const { leases } = await loadAll();
  const out = [];
  for (const l of leases.filter((x) => x.status === "active")) {
    const left = daysBetween(today, l.end_date);
    if (left <= 60) out.push({ kind: left < 0 ? "late" : "soon", days: left, sort: left, text: left < 0 ? `انتهى عقد ${l.unit_label} منذ ${-left} يوم ولم يُجدَّد` : `عقد ${l.unit_label} ينتهي خلال ${left} يوم`, sub: `المستأجر: ${l.tenant?.full_name || ""} · نهاية العقد ${fmtDate(l.end_date)}`, href: "#pm" });
    for (const i of l.inst.filter((x) => !x.paid_at)) {
      const d = daysBetween(today, i.due_date);
      if (d <= 7) out.push({ kind: d < 0 ? "late" : "soon", days: d, sort: d, text: d < 0 ? `دفعة متأخرة ${-d} يوم: ${l.unit_label}` : d === 0 ? `دفعة مستحقة اليوم: ${l.unit_label}` : `دفعة مستحقة خلال ${d} يوم: ${l.unit_label}`, sub: `${l.tenant?.full_name || ""} · ${sar(i.amount)} ر.س`, href: "#pm-dues" });
    }
  }
  return out.sort((a, b) => a.sort - b.sort);
}

/* ---------- عناصر مشتركة ---------- */
const tabs = (cur) => `<div class="tabs">${[["pm", "العقود"], ["pm-dues", "الدفعات"], ["pm-people", "الملاك والمستأجرون"], ["pm-statement", "كشف حساب مالك"]]
  .map(([h, l]) => `<a href="#${h}"${h === cur ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</div>`;

export function leaseState(l, today) {
  if (l.status === "terminated") return '<span class="tag no">مفسوخ</span>';
  if (l.status === "ended") return '<span class="tag">منتهٍ</span>';
  const left = daysBetween(today, l.end_date);
  if (left < 0) return '<span class="tag no">انتهى ولم يُجدَّد</span>';
  if (left <= 60) return `<span class="tag cu">ينتهي خلال ${left} يوم</span>`;
  return '<span class="tag ok">سارٍ</span>';
}
const paidOf = (l) => l.inst.filter((i) => i.paid_at).reduce((s, i) => s + Number(i.amount), 0);
const totalOf = (l) => l.inst.reduce((s, i) => s + Number(i.amount), 0);

/* ================================================================== */
/* العقود                                                              */
/* ================================================================== */
async function viewLeases(me) {
  setHead("إدارة الأملاك", "عقود الإيجار", can(me, "pm.manage") ? `<a class="btn" href="#pm-lease-new">${icon("plus")}عقد إيجار جديد</a>` : "");
  const today = riyadhToday();
  const { leases } = await loadAll();
  const active = leases.filter((l) => l.status === "active");
  const unpaid = active.flatMap((l) => l.inst.filter((i) => !i.paid_at));
  const overdue = unpaid.filter((i) => i.due_date < today);
  const due30 = unpaid.filter((i) => i.due_date >= today && daysBetween(today, i.due_date) <= 30);
  const ending = active.filter((l) => daysBetween(today, l.end_date) <= 60);
  const sum = (a) => a.reduce((s, i) => s + Number(i.amount), 0);
  view.innerHTML = `${tabs("pm")}
    <div class="stats">
      <div class="stat"><span>عقود سارية</span><b>${active.length}</b></div>
      <div class="stat"><span>متأخرات</span><b class="${overdue.length ? "neg" : ""}">${sar(sum(overdue))}<small>ر.س · ${overdue.length} دفعة</small></b></div>
      <div class="stat"><span>مستحق خلال ٣٠ يوماً</span><b>${sar(sum(due30))}<small>ر.س</small></b></div>
      <div class="stat"><span>عقود تنتهي خلال شهرين</span><b>${ending.length}</b></div>
    </div>
    <div class="tools"><input class="in" id="q" type="search" placeholder="بحث بالوحدة أو المستأجر أو المالك">
      <select class="in" id="st"><option value="active">السارية</option><option value="">الكل</option><option value="ended">المنتهية</option></select></div>
    <section class="panel" id="list"></section>`;
  const draw = () => {
    const q = $("#q").value.trim(), st = $("#st").value;
    const rows = leases.filter((l) => (!st || l.status === st) && (!q || [l.unit_label, l.tenant?.full_name, l.owner?.full_name, l.ejar_no].some((x) => (x || "").includes(q))))
      .sort((a, b) => a.end_date.localeCompare(b.end_date));
    $("#list").innerHTML = !rows.length ? `<div class="empty"><b>لا توجد عقود</b>${can(me, "pm.manage") ? 'ابدأ بإضافة المالك والمستأجر، ثم <a href="#pm-lease-new">أنشئ عقد إيجار</a>.' : ""}</div>` :
      `<div class="scroll"><table class="t"><thead><tr><th>العقار / الوحدة</th><th>المستأجر</th><th class="hide-m">المالك</th><th class="hide-m">المدة</th><th class="amt">الإيجار السنوي</th><th class="hide-m">الدفع</th><th>المحصّل</th><th>الحالة</th><th></th></tr></thead><tbody>
      ${rows.map((l) => { const p = paidOf(l), t = totalOf(l); return `<tr data-id="${l.id}">
        <td><b style="font-weight:600">${esc(l.unit_label)}</b>${l.ejar_no ? `<br><small class="muted ltr">إيجار ${esc(l.ejar_no)}</small>` : ""}</td>
        <td>${esc(l.tenant?.full_name)}</td><td class="hide-m">${esc(l.owner?.full_name)}</td>
        <td class="hide-m num" style="white-space:nowrap">${fmtDate(l.start_date)} ← ${fmtDate(l.end_date)}</td>
        <td class="amt ltr">${sar(l.annual_rent)}</td><td class="hide-m">${CYCLES[l.cycle][0]}</td>
        <td style="min-width:110px"><div class="meter"><i style="width:${t ? Math.round((p / t) * 100) : 0}%"></i></div><small class="muted num">${sar(p)} من ${sar(t)}</small></td>
        <td>${leaseState(l, today)}</td><td class="acts"><button class="btn ghost sm" data-open>التفاصيل</button></td></tr>`; }).join("")}
      </tbody></table></div>`;
    $$("[data-open]", view).forEach((b) => b.addEventListener("click", () => leaseDialog(me, rows.find((l) => l.id === b.closest("tr").dataset.id))));
  };
  $("#q").addEventListener("input", draw); $("#st").addEventListener("input", draw);
  draw();
}

function collect(l, i) {
  sessionStorage.setItem(PREFILL_KEY, JSON.stringify({
    installment_id: i.id, party_name: l.tenant?.full_name || "", party_id: l.tenant?.national_id || "", party_phone: l.tenant?.phone ? localPhone(l.tenant.phone) : "",
    amount: i.amount, purpose_type: "دفعة إيجار", purpose: `الدفعة ${i.seq} من ${l.inst.length} المستحقة في ${fmtDate(i.due_date)}`, property: l.unit_label,
  }));
  dlg.open && dlg.close();
  location.hash = "#receipt-new";
}

function leaseDialog(me, l) {
  const today = riyadhToday();
  modal(`<header><h3>${esc(l.unit_label)}</h3></header>
    <div class="db">
      <dl class="kv"><dt>المستأجر</dt><dd>${esc(l.tenant?.full_name)} <span class="muted ltr" style="font-weight:400">${l.tenant?.phone ? localPhone(l.tenant.phone) : ""}</span></dd>
      <dt>المالك</dt><dd>${esc(l.owner?.full_name)}</dd><dt>المدة</dt><dd class="num">${fmtDate(l.start_date)} إلى ${fmtDate(l.end_date)}</dd>
      <dt>الإيجار</dt><dd><span class="ltr">${sar(l.annual_rent)}</span> ر.س سنوياً، ${CYCLES[l.cycle][0]}</dd>${l.deposit ? `<dt>التأمين</dt><dd class="ltr" style="text-align:right">${sar(l.deposit)}</dd>` : ""}</dl>
      <table class="t"><thead><tr><th>#</th><th>الاستحقاق</th><th class="amt">المبلغ</th><th>الحالة</th><th></th></tr></thead><tbody>
      ${l.inst.map((i) => `<tr><td class="num">${i.seq}</td><td class="num">${fmtDate(i.due_date)}</td><td class="amt ltr">${sar(i.amount)}</td>
        <td>${i.paid_at ? `<span class="tag ok">مدفوعة</span> <small class="muted ltr">${esc(i.receipt_ref || "")}</small>` : i.due_date < today ? `<span class="tag no">متأخرة ${daysBetween(i.due_date, today)} يوم</span>` : '<span class="tag">قادمة</span>'}</td>
        <td class="acts">${!i.paid_at && can(me, "receipts.create") ? `<button class="btn sec sm" data-pay="${i.id}">استلام</button>` : ""}</td></tr>`).join("")}
      </tbody></table>
    </div>
    <footer>${can(me, "pm.manage") && l.status === "active" ? '<button class="btn danger" id="end" type="button">إنهاء العقد</button>' : ""}<button class="btn sec" data-close type="button">إغلاق</button></footer>`, (d) => {
    $$("[data-pay]", d).forEach((b) => b.addEventListener("click", () => collect(l, l.inst.find((i) => i.id === b.dataset.pay))));
    $("#end", d)?.addEventListener("click", async (e) => {
      const B = e.currentTarget;
      busy(B, true);
      try { await store.pm.update("pm_leases", l.id, { status: daysBetween(today, l.end_date) <= 0 ? "ended" : "terminated" }); dlg.close(); toast("تم إنهاء العقد"); dispatchEvent(new HashChangeEvent("hashchange")); }
      catch (x) { toast(errText(x), true); busy(B, false); }
    });
  });
  dlg.style.maxWidth = "680px";
  dlg.addEventListener("close", () => (dlg.style.maxWidth = ""), { once: true });
}

/* ================================================================== */
/* الدفعات المستحقة                                                    */
/* ================================================================== */
async function viewDues(me) {
  setHead("إدارة الأملاك", "الدفعات");
  const today = riyadhToday();
  const { leases } = await loadAll();
  const rows = leases.filter((l) => l.status === "active").flatMap((l) => l.inst.filter((i) => !i.paid_at).map((i) => ({ l, i })))
    .sort((a, b) => a.i.due_date.localeCompare(b.i.due_date));
  view.innerHTML = `${tabs("pm-dues")}
    <div class="tools"><select class="in" id="w"><option value="60">المتأخرة والمستحقة خلال شهرين</option><option value="0">المتأخرة فقط</option><option value="9999">كل الدفعات غير المدفوعة</option></select><div class="sp"></div><span class="muted" id="sum" style="font-size:13.5px"></span></div>
    <section class="panel" id="list"></section>`;
  const draw = () => {
    const w = Number($("#w").value);
    const f = rows.filter(({ i }) => daysBetween(today, i.due_date) <= w);
    $("#sum").innerHTML = `${f.length} دفعة · <b class="ltr">${sar(f.reduce((s, { i }) => s + Number(i.amount), 0))}</b> ر.س`;
    $("#list").innerHTML = !f.length ? '<div class="empty"><b>لا توجد دفعات في هذه الفترة</b>كل الدفعات محصّلة.</div>' :
      `<div class="scroll"><table class="t"><thead><tr><th>الاستحقاق</th><th>العقار / الوحدة</th><th>المستأجر</th><th class="hide-m">الجوال</th><th class="amt">المبلغ</th><th>الحالة</th><th></th></tr></thead><tbody>
      ${f.map(({ l, i }) => { const d = daysBetween(today, i.due_date); return `<tr data-l="${l.id}" data-i="${i.id}">
        <td class="num">${fmtDate(i.due_date)}</td><td>${esc(l.unit_label)} <small class="muted">(${i.seq} من ${l.inst.length})</small></td><td>${esc(l.tenant?.full_name)}</td>
        <td class="hide-m ltr num" style="text-align:right">${l.tenant?.phone ? localPhone(l.tenant.phone) : ""}</td><td class="amt ltr">${sar(i.amount)}</td>
        <td>${d < 0 ? `<span class="tag no">متأخرة ${-d} يوم</span>` : d === 0 ? '<span class="tag cu">اليوم</span>' : `<span class="tag">بعد ${d} يوم</span>`}</td>
        <td class="acts">${l.tenant?.phone ? `<a class="btn ghost sm" target="_blank" rel="noopener" href="https://wa.me/${esc(l.tenant.phone)}?text=${encodeURIComponent(`السلام عليكم ${l.tenant.full_name}، نذكّركم بدفعة الإيجار المستحقة بتاريخ ${fmtDate(i.due_date)} بمبلغ ${sar(i.amount)} ريال عن ${l.unit_label}. شركة هجف العقارية`)}">تذكير واتساب</a>` : ""}${can(me, "receipts.create") ? '<button class="btn sec sm" data-pay>استلام</button>' : ""}</td></tr>`; }).join("")}
      </tbody></table></div>`;
    $$("[data-pay]", view).forEach((b) => b.addEventListener("click", () => {
      const tr = b.closest("tr"); const { l, i } = rows.find((r) => r.i.id === tr.dataset.i); collect(l, i);
    }));
  };
  $("#w").addEventListener("input", draw); draw();
}

/* ================================================================== */
/* الملاك والمستأجرون                                                  */
/* ================================================================== */
async function viewPeople(me) {
  setHead("إدارة الأملاك", "الملاك والمستأجرون");
  const { owners, tenants, leases } = await loadAll();
  const m = can(me, "pm.manage");
  const count = (k, id) => leases.filter((l) => l[k] === id && l.status === "active").length;
  view.innerHTML = `${tabs("pm-people")}<div class="grid2 even">
    <section class="panel"><header><h2>الملاك</h2><div class="sp"></div>${m ? '<button class="btn sec sm" data-add="owner">إضافة مالك</button>' : ""}</header>
      ${owners.length ? `<table class="t"><thead><tr><th>الاسم <small class="muted" style="font-weight:400">(اضغط لفتح ملف المالك)</small></th><th>الجوال</th><th>أتعاب الإدارة</th><th>عقود سارية</th></tr></thead><tbody>${owners.map((o) => `<tr><td><a href="#owner~${o.id}"><b style="font-weight:600">${esc(o.full_name)}</b></a></td><td class="ltr num" style="text-align:right">${o.phone ? localPhone(o.phone) : ""}</td><td class="num">${Number(o.mgmt_fee_pct)}٪</td><td class="num">${count("owner_id", o.id)}</td></tr>`).join("")}</tbody></table>` : '<div class="empty">لا يوجد ملاك بعد</div>'}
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
      ${owner ? `<div class="row c2"><label class="field"><span>نسبة أتعاب الإدارة ٪</span><input class="in ltr" name="mgmt_fee_pct" value="5" inputmode="decimal" style="text-align:right"></label>
      <label class="field"><span>الآيبان <em>(لتحويل صافي الإيجار)</em></span><input class="in ltr" name="iban" maxlength="34" placeholder="SA" style="text-align:right"></label></div>` : ""}
      <div class="alert err" id="pe" hidden></div>
    </form>
    <footer><button class="btn" id="pgo" type="button">حفظ</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    $("#pgo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget;
      const v = Object.fromEntries(new FormData($("#pf", d))); const pe = $("#pe", d);
      const phone = v.phone ? normalizePhone(v.phone) : null;
      const p = v.full_name.trim().length < 2 ? "اكتب الاسم" : v.phone && !phone ? "رقم الجوال غير صحيح" : owner && !(Number(v.mgmt_fee_pct) >= 0 && Number(v.mgmt_fee_pct) <= 100) ? "نسبة الأتعاب غير صحيحة" : null;
      if (p) { pe.textContent = p; pe.hidden = false; return; }
      busy(B, true);
      try {
        const row = await store.pm.insert(owner ? "pm_owners" : "pm_tenants", { full_name: v.full_name.trim(), phone, national_id: v.national_id.trim() || null,
          ...(owner ? { mgmt_fee_pct: Number(v.mgmt_fee_pct), iban: v.iban.replace(/\s/g, "").toUpperCase() || null } : {}) });
        dlg.close(); toast("تم الحفظ"); done?.(row);
      } catch (x) { pe.textContent = errText(x); pe.hidden = false; busy(B, false); }
    });
  });
}

/* ================================================================== */
/* عقد إيجار جديد                                                      */
/* ================================================================== */
async function viewNewLease(me) {
  if (!can(me, "pm.manage")) return (location.hash = "#pm");
  setHead("عقد إيجار جديد", "إدارة الأملاك");
  const { owners, tenants } = await loadAll();
  const opts = (a, sel) => '<option value="">اختر…</option>' + a.map((x) => `<option value="${x.id}"${x.id === sel ? " selected" : ""}>${esc(x.full_name)}</option>`).join("");
  const today = riyadhToday();
  view.innerHTML = `<div class="composer">
    <section class="panel"><form id="lf" novalidate>
      <fieldset><legend>الأطراف</legend>
        <label class="field"><span>المالك</span><div class="pwbox"><select class="in" name="owner_id">${opts(owners)}</select><button class="btn sec" type="button" data-new="owner">جديد</button></div></label>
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
        <label class="field"><span>دورية الدفع</span><div class="seg">${Object.entries(CYCLES).map(([k, [l]], i) => `<label><input type="radio" name="cycle" value="${k}"${k === "semiannual" ? " checked" : ""}><span>${l}</span></label>`).join("")}</div></label>
      </fieldset>
      <div class="alert err" id="le" hidden style="margin:0 18px 14px"></div>
      <div class="foot"><button class="btn" type="submit">حفظ العقد وجدول الدفعات</button><a class="btn sec" href="#pm">إلغاء</a></div>
    </form></section>
    <div class="preview-wrap"><div class="lbl"><span>جدول الدفعات</span><span>يُحسب تلقائياً من المدة والدورية</span></div><section class="panel" id="sched"></section></div>
  </div>`;
  const f = $("#lf");
  const read = () => { const v = Object.fromEntries(new FormData(f)); return { ...v, annual_rent: Number(String(v.annual_rent).replace(/[,\s]/g, "")) || 0, deposit: Number(String(v.deposit).replace(/[,\s]/g, "")) || 0 }; };
  const draw = () => {
    const v = read();
    if (!v.annual_rent || !v.start_date || !v.end_date || v.end_date <= v.start_date) { $("#sched").innerHTML = '<div class="empty">اكتب الإيجار السنوي والمدة ليظهر الجدول</div>'; return; }
    const s = buildSchedule(v);
    $("#sched").innerHTML = `<table class="t"><thead><tr><th>#</th><th>تاريخ الاستحقاق</th><th class="amt">المبلغ (ر.س)</th></tr></thead><tbody>${s.map((i) => `<tr><td class="num">${i.seq}</td><td class="num">${fmtDate(i.due_date)}</td><td class="amt ltr">${sar(i.amount)}</td></tr>`).join("")}
      <tr><td></td><td><b>الإجمالي</b></td><td class="amt ltr"><b>${sar(s.reduce((a, i) => a + i.amount, 0))}</b></td></tr></tbody></table>`;
  };
  f.addEventListener("input", draw); draw();
  $$("[data-new]", f).forEach((b) => b.addEventListener("click", () => personDialog(b.dataset.new, (row) => {
    const sel = f[b.dataset.new === "owner" ? "owner_id" : "tenant_id"];
    sel.add(new Option(row.full_name, row.id, true, true));
  })));
  f.addEventListener("submit", async (e) => {
      const B = e.currentTarget;
    e.preventDefault();
    const v = read(), le = $("#le");
    const p = !v.owner_id ? "اختر المالك" : !v.tenant_id ? "اختر المستأجر" : v.unit_label.trim().length < 2 ? "اكتب العقار / الوحدة" : !v.annual_rent ? "اكتب الإيجار السنوي" : v.end_date <= v.start_date ? "نهاية العقد يجب أن تكون بعد بدايته" : null;
    if (p) { le.textContent = p; le.hidden = false; return; }
    const b = $('button[type="submit"]', f); busy(b, true);
    try {
      const lease = await store.pm.insert("pm_leases", { owner_id: v.owner_id, tenant_id: v.tenant_id, unit_label: v.unit_label.trim(), ejar_no: v.ejar_no.trim() || null,
        start_date: v.start_date, end_date: v.end_date, annual_rent: v.annual_rent, deposit: v.deposit, cycle: v.cycle, status: "active" });
      await store.pm.insertMany("pm_installments", buildSchedule(v).map((i) => ({ ...i, lease_id: lease.id })));
      toast("تم حفظ العقد"); location.hash = "#pm";
    } catch (x) { le.textContent = errText(x); le.hidden = false; busy(b, false); }
  });
}

/* ================================================================== */
/* كشف حساب المالك                                                     */
/* ================================================================== */
async function viewStatement(me) {
  setHead("إدارة الأملاك", "كشف حساب مالك");
  const data = await loadAll();
  const today = riyadhToday();
  view.innerHTML = `${tabs("pm-statement")}<div class="composer">
    <section class="panel"><form id="sf" novalidate>
      <fieldset><legend>الكشف</legend>
        <label class="field"><span>المالك</span><select class="in" name="owner">${'<option value="">اختر…</option>' + data.owners.map((o) => `<option value="${o.id}">${esc(o.full_name)}</option>`).join("")}</select></label>
        <div class="row c2"><label class="field"><span>من</span><input class="in ltr" type="date" name="from" value="${today.slice(0, 8)}01" style="text-align:right"></label>
        <label class="field"><span>إلى</span><input class="in ltr" type="date" name="to" value="${today}" style="text-align:right"></label></div>
      </fieldset>
      ${can(me, "pm.manage") ? `<fieldset><legend>مصروف على عقار المالك <em class="muted" style="font-weight:400">(يُخصم من الكشف)</em></legend>
        <div class="row c2"><label class="field"><span>البيان</span><input class="in" name="exp_desc" maxlength="100" placeholder="صيانة سباكة، الدور الأول"></label>
        <label class="field"><span>المبلغ</span><input class="in ltr" name="exp_amt" inputmode="decimal" style="text-align:right"></label></div>
        <div><button class="btn sec sm" type="button" id="addExp">إضافة المصروف</button></div></fieldset>` : ""}
      <div class="foot"><button class="btn" type="button" id="dl">${icon("dl")}تنزيل الكشف PDF</button></div>
    </form></section>
    <div class="preview-wrap"><div class="lbl"><span>معاينة</span><span>A4</span></div><div class="paper" id="paper"><div class="stage" id="stage"></div></div></div>
  </div>`;
  const f = $("#sf"), paper = $("#paper"), stage = $("#stage");
  const compute = () => {
    const o = data.O[f.owner.value]; if (!o) return null;
    const from = f.from.value, to = f.to.value;
    const lines = data.leases.filter((l) => l.owner_id === o.id).flatMap((l) => l.inst.filter((i) => i.paid_at && i.paid_at >= from && i.paid_at <= to)
      .map((i) => ({ unit: l.unit_label, tenant: l.tenant?.full_name || "", due: i.due_date, paid: i.paid_at, ref: i.receipt_ref || "", amount: Number(i.amount) })))
      .sort((a, b) => a.paid.localeCompare(b.paid));
    const expenses = data.expenses.filter((x) => x.owner_id === o.id && x.spent_on >= from && x.spent_on <= to);
    const pending = data.leases.filter((l) => l.owner_id === o.id && l.status === "active").flatMap((l) => l.inst.filter((i) => !i.paid_at && i.due_date <= to).map((i) => ({ unit: l.unit_label, tenant: l.tenant?.full_name, due: i.due_date, amount: Number(i.amount) })));
    return { owner: o, from, to, lines, expenses, pending, issued: today };
  };
  const draw = () => {
    const s = compute();
    stage.replaceChildren(s ? renderStatement(s) : Object.assign(document.createElement("div"), { className: "empty", textContent: "اختر المالك والفترة" }));
    const k = Math.min(1, (paper.clientWidth - 36) / 793.7);
    if (s) { stage.style.cssText = `width:793.7px;transform:scale(${k})`; paper.style.height = 1122.5 * k + 36 + "px"; } else { stage.style.cssText = ""; paper.style.height = ""; }
  };
  f.addEventListener("input", draw); draw();
  $("#addExp")?.addEventListener("click", async (e) => {
      const B = e.currentTarget;
    const amt = Number(String(f.exp_amt.value).replace(/[,\s]/g, ""));
    if (!f.owner.value || !f.exp_desc.value.trim() || !(amt > 0)) return toast("اختر المالك واكتب البيان والمبلغ", true);
    busy(B, true);
    try { const r = await store.pm.insert("pm_owner_expenses", { owner_id: f.owner.value, spent_on: f.to.value, description: f.exp_desc.value.trim(), amount: amt }); data.expenses.push(r); f.exp_desc.value = f.exp_amt.value = ""; draw(); toast("أُضيف المصروف"); }
    catch (x) { toast(errText(x), true); } finally { busy(B, false); }
  });
  $("#dl").addEventListener("click", async (e) => {
      const B = e.currentTarget;
    const s = compute(); if (!s) return toast("اختر المالك", true);
    const op = await askPdf({ title: "تنزيل كشف حساب المالك" }); if (!op) return;
    busy(B, true);
    try { const blob = await renderToPdf(renderStatement(s, op), { size: "a4", ref: `Statement ${s.from} ${s.to}` }); downloadBlob(blob, `${op.draft ? "مسودة " : ""}كشف حساب ${s.owner.full_name} ${s.from} - ${s.to}.pdf`); }
    catch (x) { toast(errText(x), true); } finally { busy(B, false); }
  });
}

/* ---------- بعد إصدار سند لدفعة إيجار ---------- */
export async function linkPaidInstallment(prefill, row) {
  if (!prefill?.installment_id) return;
  await store.pm.update("pm_installments", prefill.installment_id, { paid_at: row.issue_date, receipt_ref: row.ref_no });
}

export const pmRoutes = { pm: viewLeases, "pm-dues": viewDues, "pm-people": viewPeople, "pm-lease-new": viewNewLease, "pm-statement": viewStatement };

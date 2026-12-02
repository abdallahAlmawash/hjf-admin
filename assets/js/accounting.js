// المحاسبة الداخلية: دفتر واحد لكل وارد وصادر، وصدقة، وتقدير الزكاة والضرائب، وكشف حساب
// دفاتر داخلية للإدارة فقط، وليست إقراراً رسمياً ولا فوترة إلكترونية.
import { COMPANY } from "./config.js";
import { store, can, riyadhToday } from "./store.js";
import { $, $$, esc, view, dlg, icon, toast, modal, busy, errText, fmtDate, setHead } from "./ui.js";
import { sar } from "./tafqeet.js";
import { PURPOSES, PAY_PURPOSES } from "./doc-receipt.js";
import { renderContract } from "./doc-contract.js";
import { pagesToPdf, downloadBlob } from "./pdf.js";
import { askPdf } from "./pdfopts.js";

const E = "fin_entries", N = "fin_notes", S = "fin_settings";
const num = (x) => Number(String(x ?? "").replace(/[,\s]/g, "").replace(/[٠-٩]/g, (c) => "٠١٢٣٤٥٦٧٨٩".indexOf(c))) || 0;
const r2 = (x) => Math.round(x * 100) / 100;

/* أنواع المبالغ: تحدد ما يدخل في الربح والزكاة والضريبة */
export const CLASSES = { rev: "إيراد للشركة", exp: "مصروف تشغيلي", trust: "أمانة للملاك أو العملاء", equity: "رأس مال أو مسحوبات شريك", zakat: "زكاة أو ضريبة مدفوعة", sadaqa: "صدقة" };
const IN_CATS = ["إيراد آخر", "إيداع رأس مال من الشريك", "قرض أو تمويل", "استرداد مبلغ"];
const OUT_CATS = ["إيجار مكتب", "رواتب ومكافآت", "اشتراكات وأنظمة", "تسويق وإعلانات", "رسوم حكومية وتراخيص", "صيانة ومستلزمات", "نقل ومواصلات", "أتعاب مهنية", "صدقة", "زكاة", "ضريبة القيمة المضافة", "مسحوبات شريك", "سداد قرض", "أخرى"];
const DEF_CLASS = {
  "دفعة إيجار": "trust", "مبلغ تأمين": "trust", "عربون حجز": "trust", "دفعة من قيمة مبيع": "trust", "عمولة سعي": "rev", "أتعاب إدارة أملاك": "rev",
  "تحويل صافي إيجار لمالك": "trust", "إعادة مبلغ تأمين": "trust", "صيانة": "exp", "مصروف تشغيلي": "exp", "عمولة موظف": "exp", "عمولة وسيط متعاون": "exp", "رواتب": "exp",
  "إيراد آخر": "rev", "إيداع رأس مال من الشريك": "equity", "قرض أو تمويل": "equity", "استرداد مبلغ": "rev", "مسحوبات شريك": "equity", "سداد قرض": "equity",
  "صدقة": "sadaqa", "زكاة": "zakat", "ضريبة القيمة المضافة": "zakat", "أخرى": "exp",
};
const ACCOUNTS = ["البنك", "نقد (الصندوق)", "نقاط البيع / مدى"];
const DEF_SET = { sadaqa_pct: 2.5, sadaqa_base: "net", vat_registered: "لا", vat_inclusive: "نعم", foreign_pct: 0, classes: {} };

const tabs = (cur) => `<div class="tabs">${[["finance", "الدخل والمصروفات"], ["fin-ledger", "الدفتر وكشف الحساب"], ["fin-tax", "الزكاة والضريبة والصدقة"], ["finance-commissions", "العمولات"]]
  .map(([h, l]) => `<a href="#${h}"${h === cur ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</div>`;

/* ------------------------------------------------------------------ */
/* البيانات: السندات + القيود اليدوية في قائمة واحدة                    */
/* ------------------------------------------------------------------ */
async function settings() {
  const rows = await store.pm.list(S).catch(() => []);
  const row = rows[0];
  return { id: row?.id, ...DEF_SET, ...(row?.data || {}) };
}
async function saveSettings(set) {
  const { id, ...data } = set;
  if (id) await store.pm.update(S, id, { data }); else await store.pm.insert(S, { data });
}

export async function ledger() {
  const [rc, py, man, notes, set] = await Promise.all([
    store.listDocuments({ type: "receipt", limit: 1000 }).catch(() => []), store.listDocuments({ type: "payment", limit: 1000 }).catch(() => []),
    store.pm.list(E).catch(() => []), store.pm.list(N).catch(() => []), settings()]);
  const NT = Object.fromEntries(notes.map((n) => [n.ref_no, n]));
  const cls = (cat) => set.classes[cat] || DEF_CLASS[cat] || "exp";
  const v = (d, dir) => ({
    key: d.ref_no, src: "voucher", id: d.id, date: d.issue_date, ref: d.ref_no, dir, amount: Number(d.amount || 0), cat: d.data?.purpose_type || "أخرى",
    desc: [d.data?.purpose, d.data?.property].filter(Boolean).join(" · ") || d.data?.purpose_type || "", party: d.party_name, account: d.data?.method || "",
    notes: NT[d.ref_no]?.note || "", noteId: NT[d.ref_no]?.id, vat: !!NT[d.ref_no]?.vat, void: d.status === "void", by: d.created_by_name,
  });
  const rows = [
    ...rc.map((d) => v(d, "in")), ...py.map((d) => v(d, "out")),
    ...man.map((m) => ({ key: m.id, src: "manual", id: m.id, date: m.entry_date, ref: m.ref_no || "قيد يدوي", dir: m.direction, amount: Number(m.amount), cat: m.category,
      desc: m.description || "", party: m.party || "", account: m.account || "", notes: m.notes || "", vat: !!m.has_vat, void: !!m.void_reason, voidReason: m.void_reason })),
  ].map((r) => ({ ...r, cls: cls(r.cat) }));
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref));
  return { rows, set };
}

/** ملخص فترة: الإيراد والمصروف والأمانات والرصيد */
export function summarize(rows, from = "0000", to = "9999") {
  const live = rows.filter((r) => !r.void);
  const inP = live.filter((r) => r.date >= from && r.date <= to);
  const sum = (a, f) => r2(a.filter(f).reduce((s, r) => s + r.amount, 0));
  const opening = sum(live.filter((r) => r.date < from), (r) => r.dir === "in") - sum(live.filter((r) => r.date < from), (r) => r.dir === "out");
  const o = {
    opening: r2(opening),
    totalIn: sum(inP, (r) => r.dir === "in"), totalOut: sum(inP, (r) => r.dir === "out"),
    rev: sum(inP, (r) => r.dir === "in" && r.cls === "rev"), exp: sum(inP, (r) => r.dir === "out" && r.cls === "exp") - sum(inP, (r) => r.dir === "in" && r.cls === "exp"),
    trustIn: sum(inP, (r) => r.dir === "in" && r.cls === "trust"), trustOut: sum(inP, (r) => r.dir === "out" && r.cls === "trust"),
    equityIn: sum(inP, (r) => r.dir === "in" && r.cls === "equity"), equityOut: sum(inP, (r) => r.dir === "out" && r.cls === "equity"),
    zakatPaid: sum(inP, (r) => r.dir === "out" && r.cls === "zakat"), sadaqaPaid: sum(inP, (r) => r.dir === "out" && r.cls === "sadaqa"),
    vatIn: sum(inP, (r) => r.dir === "out" && r.vat),
  };
  o.net = r2(o.rev - o.exp);
  o.closing = r2(o.opening + o.totalIn - o.totalOut);
  // رصيد الأمانات المتراكم (مستحق للملاك) حتى نهاية الفترة
  const upto = live.filter((r) => r.date <= to && r.cls === "trust");
  o.trustBalance = r2(upto.filter((r) => r.dir === "in").reduce((s, r) => s + r.amount, 0) - upto.filter((r) => r.dir === "out").reduce((s, r) => s + r.amount, 0));
  return o;
}

/* ================================================================== */
/* الدفتر وكشف الحساب                                                  */
/* ================================================================== */
async function viewLedger(me) {
  const m = can(me, "finance.manage");
  setHead("المحاسبة", "الدفتر وكشف الحساب", m ? `<button class="btn" id="add">${icon("plus")}قيد وارد أو صادر</button>` : "");
  const { rows, set } = await ledger();
  const today = riyadhToday(), y = today.slice(0, 4);
  const first = rows[0]?.date || today;
  view.innerHTML = `${tabs("fin-ledger")}
    <div class="stats" id="st"></div>
    <div class="tools">
      <label class="field sm"><span>من</span><input class="in ltr" type="date" id="from" value="${y}-01-01" style="text-align:right"></label>
      <label class="field sm"><span>إلى</span><input class="in ltr" type="date" id="to" value="${today}" style="text-align:right"></label>
      <button class="btn ghost sm" type="button" id="all">كامل المدة</button>
      <select class="in" id="fd"><option value="">الوارد والصادر</option><option value="in">الوارد فقط</option><option value="out">الصادر فقط</option></select>
      <select class="in" id="fc"><option value="">كل الأنواع</option>${Object.entries(CLASSES).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>
      <input class="in" id="q" type="search" placeholder="بحث في البيان والملاحظات">
      <div class="sp"></div>
      <button class="btn sec" type="button" id="pdf">${icon("dl")}كشف حساب PDF</button>
    </div>
    <section class="panel" id="list"></section>
    <p class="muted" style="font-size:12.5px;margin-top:12px">سندات القبض والصرف تدخل الدفتر تلقائياً، والقيود اليدوية لما لا يصدر له سند (رسوم حكومية، اشتراكات، صدقة، إيداع شريك...). الأمانات (إيجارات الملاك والتأمينات) تظهر في الرصيد لكنها لا تُحسب دخلاً للشركة. لتغيير تصنيف أي نوع افتح "الزكاة والضريبة والصدقة".</p>`;
  const draw = () => {
    const from = $("#from").value || "0000", to = $("#to").value || "9999", fd = $("#fd").value, fc = $("#fc").value, q = $("#q").value.trim();
    const s = summarize(rows, from, to);
    $("#st").innerHTML = `
      <div class="stat"><span>الرصيد في نهاية الفترة</span><b class="${s.closing < 0 ? "neg" : ""}">${sar(s.closing)}<small>ر.س</small></b></div>
      <div class="stat"><span>إيراد الشركة</span><b>${sar(s.rev)}<small>ر.س</small></b></div>
      <div class="stat"><span>المصروفات</span><b>${sar(s.exp)}<small>ر.س</small></b></div>
      <div class="stat"><span>صافي الربح</span><b class="${s.net < 0 ? "neg" : ""}">${sar(s.net)}<small>ر.س</small></b></div>`;
    let bal = s.opening;
    const inP = rows.filter((r) => r.date >= from && r.date <= to).map((r) => { if (!r.void) bal = r2(bal + (r.dir === "in" ? r.amount : -r.amount)); return { ...r, bal }; });
    const f = inP.filter((r) => (!fd || r.dir === fd) && (!fc || r.cls === fc) && (!q || [r.desc, r.notes, r.party, r.ref, r.cat].join(" ").includes(q))).reverse();
    $("#list").innerHTML = !f.length ? '<div class="empty"><b>لا توجد حركة في هذه الفترة</b>كل سند قبض أو صرف يظهر هنا تلقائياً، وتقدر تضيف قيداً يدوياً.</div>' :
      `<div class="scroll"><table class="t"><thead><tr><th>التاريخ</th><th>المرجع</th><th>البيان</th><th class="hide-m">النوع</th><th class="amt">وارد</th><th class="amt">صادر</th><th class="amt hide-m">الرصيد</th><th>ملاحظات</th><th></th></tr></thead><tbody>
      ${f.map((r) => `<tr data-k="${esc(r.key)}" class="${r.void ? "void" : ""}"><td class="num" style="white-space:nowrap">${fmtDate(r.date)}</td><td class="ref ltr" style="font-size:12.5px">${esc(r.ref)}</td>
        <td><b style="font-weight:600">${esc(r.cat)}</b>${r.desc ? `<br><small class="muted">${esc(r.desc)}</small>` : ""}${r.party ? `<br><small class="muted">${esc(r.party)}</small>` : ""}${r.void ? `<br><span class="tag no">${r.src === "voucher" ? "سند ملغى" : "قيد معكوس"}</span>` : ""}</td>
        <td class="hide-m"><span class="tag ${r.cls === "rev" ? "ok" : r.cls === "trust" ? "" : r.cls === "exp" ? "cu" : ""}">${CLASSES[r.cls]}</span>${r.vat ? ' <small class="muted">فاتورة ضريبية</small>' : ""}</td>
        <td class="amt ltr">${r.dir === "in" ? sar(r.amount) : ""}</td><td class="amt ltr">${r.dir === "out" ? sar(r.amount) : ""}</td><td class="amt ltr hide-m${r.bal < 0 ? " neg" : ""}">${sar(r.bal)}</td>
        <td style="max-width:240px;font-size:13px">${esc(r.notes)}</td>
        <td class="acts">${m && !r.void ? `<button class="btn ghost sm" data-note>${r.notes ? "تعديل" : "ملاحظة"}</button>${r.src === "manual" ? '<button class="btn ghost sm" data-rev>عكس</button>' : ""}` : ""}</td></tr>`).join("")}
      </tbody></table></div>`;
    $$("[data-note]", view).forEach((b) => b.addEventListener("click", () => noteDialog(rows.find((r) => r.key === b.closest("tr").dataset.k), reload)));
    $$("[data-rev]", view).forEach((b) => b.addEventListener("click", () => reverseDialog(rows.find((r) => r.key === b.closest("tr").dataset.k), reload)));
  };
  const reload = () => dispatchEvent(new HashChangeEvent("hashchange"));
  ["from", "to", "fd", "fc", "q"].forEach((id) => $("#" + id).addEventListener("input", draw));
  $("#all").addEventListener("click", () => { $("#from").value = first; $("#to").value = today; draw(); });
  $("#add")?.addEventListener("click", () => entryDialog(reload));
  $("#pdf").addEventListener("click", async (e) => {
    const B = e.currentTarget, from = $("#from").value || first, to = $("#to").value || today;
    const op = await askPdf({ title: "تنزيل كشف الحساب" }); if (!op) return;
    busy(B, true, "جارٍ الإعداد");
    try {
      const pages = await renderContract(...statementDoc(rows, set, from, to, today), op);
      downloadBlob(await pagesToPdf(pages, { ref: `Ledger ${from} ${to}`, title: "كشف حساب هجف" }), `${op.draft ? "مسودة " : ""}كشف حساب هجف ${from} - ${to}.pdf`);
    } catch (x) { toast(errText(x), true); } finally { busy(B, false); }
  });
  draw();
}

function entryDialog(done, preset) {
  modal(`<header><h3>قيد وارد أو صادر</h3></header>
    <form class="db" id="ef" novalidate>
      <div class="row c2"><label class="field"><span>الحركة</span><select class="in" name="direction"><option value="out">صادر (دفعنا)</option><option value="in">وارد (استلمنا)</option></select></label>
      <label class="field"><span>التاريخ</span><input class="in ltr" type="date" name="entry_date" value="${riyadhToday()}" style="text-align:right"></label></div>
      <div class="row c2"><label class="field"><span>المبلغ (ر.س)</span><input class="in ltr" name="amount" inputmode="decimal" style="text-align:right"></label>
      <label class="field"><span>النوع</span><select class="in" name="category"></select></label></div>
      <div class="row c2"><label class="field"><span>الحساب</span><select class="in" name="account">${ACCOUNTS.map((a) => `<option>${a}</option>`).join("")}</select></label>
      <label class="field"><span>الطرف <em>(اختياري)</em></span><input class="in" name="party" maxlength="100" placeholder="مثال: وزارة التجارة"></label></div>
      <label class="field"><span>البيان</span><input class="in" name="description" maxlength="140" placeholder="مثال: تجديد اشتراك منصة إيجار"></label>
      <label class="field"><span>السبب أو الملاحظة</span><textarea class="in" name="notes" rows="3" maxlength="1000" placeholder="مثال: طُلب مني دفع الرسوم لإصدار تصريح الإعلان، والإيصال محفوظ في البريد"></textarea></label>
      <div class="row c2"><label class="field"><span>رقم الإيصال أو الفاتورة <em>(اختياري)</em></span><input class="in ltr" name="ref_no" maxlength="40" style="text-align:right"></label>
      <label class="chk" style="align-self:end;padding-bottom:10px" id="vatw"><input type="checkbox" name="has_vat"> عليه فاتورة ضريبية (ضريبة مدخلات)</label></div>
      <div class="alert err" id="ee" hidden></div>
    </form>
    <footer><button class="btn" id="ego" type="button">حفظ القيد</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    const f = $("#ef", d);
    const cats = () => { f.category.innerHTML = (f.direction.value === "in" ? IN_CATS : OUT_CATS).map((c) => `<option>${c}</option>`).join(""); $("#vatw", d).hidden = f.direction.value === "in"; };
    f.direction.addEventListener("change", cats); cats();
    if (preset) { f.category.value = preset; f.description.value = preset; }
    $("#ego", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, v = Object.fromEntries(new FormData(f)), ee = $("#ee", d);
      const p = !(num(v.amount) > 0) ? "اكتب المبلغ" : !v.entry_date ? "اختر التاريخ" : v.description.trim().length < 2 && v.notes.trim().length < 2 ? "اكتب البيان أو السبب" : null;
      if (p) { ee.textContent = p; ee.hidden = false; return; }
      busy(B, true);
      try {
        await store.pm.insert(E, { entry_date: v.entry_date, direction: v.direction, amount: r2(num(v.amount)), category: v.category, account: v.account, party: v.party.trim() || null,
          description: v.description.trim() || null, notes: v.notes.trim() || null, ref_no: v.ref_no.trim() || null, has_vat: v.direction === "out" && !!v.has_vat, void_reason: null });
        dlg.close(); toast("سُجّل القيد"); done();
      } catch (x) { ee.textContent = errText(x); ee.hidden = false; busy(B, false); }
    });
  });
}

function noteDialog(r, done) {
  modal(`<header><h3>ملاحظة على ${esc(r.ref)}</h3></header>
    <form class="db" id="nf" novalidate>
      <p class="muted" style="margin:0;font-size:13.5px">${esc(r.cat)} · ${sar(r.amount)} ر.س · ${fmtDate(r.date)}</p>
      <label class="field"><span>السبب أو الملاحظة</span><textarea class="in" name="note" rows="4" maxlength="1000">${esc(r.notes)}</textarea></label>
      ${r.dir === "out" && r.src === "voucher" ? `<label class="chk"><input type="checkbox" name="vat"${r.vat ? " checked" : ""}> عليه فاتورة ضريبية (ضريبة مدخلات)</label>` : ""}
      <div class="alert err" id="ne" hidden></div>
    </form>
    <footer><button class="btn" id="ngo" type="button">حفظ</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    $("#ngo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, f = $("#nf", d), note = f.note.value.trim(); busy(B, true);
      try {
        if (r.src === "manual") await store.pm.update(E, r.id, { notes: note || null });
        else if (r.noteId) await store.pm.update(N, r.noteId, { note: note || null, vat: !!f.vat?.checked });
        else await store.pm.insert(N, { ref_no: r.ref, note: note || null, vat: !!f.vat?.checked });
        dlg.close(); toast("حُفظت الملاحظة"); done();
      } catch (x) { $("#ne", d).textContent = errText(x); $("#ne", d).hidden = false; busy(B, false); }
    });
  });
}

function reverseDialog(r, done) {
  modal(`<header><h3>عكس القيد</h3></header>
    <div class="db"><div class="alert warn">القيد لا يُحذف، بل يبقى في الدفتر بعلامة "معكوس" ويخرج من الأرصدة.</div>
    <label class="field"><span>السبب</span><textarea class="in" id="rr" maxlength="300"></textarea></label><div class="alert err" id="re" hidden></div></div>
    <footer><button class="btn danger" id="rgo" type="button">عكس القيد</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    $("#rgo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, why = $("#rr", d).value.trim();
      if (why.length < 3) { $("#re", d).textContent = "اكتب السبب"; $("#re", d).hidden = false; return; }
      busy(B, true);
      try { await store.pm.update(E, r.id, { void_reason: why }); dlg.close(); toast("عُكس القيد"); done(); }
      catch (x) { $("#re", d).textContent = errText(x); $("#re", d).hidden = false; busy(B, false); }
    });
  });
}

/* ================================================================== */
/* الزكاة والضريبة والصدقة                                             */
/* ================================================================== */
export function estimate(s, set, z = {}) {
  // الصدقة
  const base = set.sadaqa_base === "rev" ? s.rev : Math.max(0, s.net);
  const sadaqaDue = r2((base * num(set.sadaqa_pct)) / 100);
  // ضريبة القيمة المضافة: على إيراد الشركة الخاضع، وتُخصم ضريبة المدخلات
  const vatOut = set.vat_registered === "نعم" ? r2(set.vat_inclusive === "نعم" ? (s.rev * 15) / 115 : s.rev * 0.15) : 0;
  const vatInput = set.vat_registered === "نعم" ? r2((s.vatIn * 15) / 115) : 0;
  // ضريبة الدخل ٢٠٪ على حصة الشريك غير السعودي/غير الخليجي من صافي الربح، والزكاة على الحصة السعودية
  const fp = Math.min(100, Math.max(0, num(set.foreign_pct))) / 100;
  const incomeTax = r2(Math.max(0, s.net) * fp * 0.2);
  const adds = ["capital", "retained", "reserves", "provisions", "long_loans", "owner_current"].reduce((a, k) => a + num(z[k]), 0) + Math.max(0, s.net);
  const deds = ["fixed_assets", "investments", "losses"].reduce((a, k) => a + num(z[k]), 0);
  const zBase = Math.max(adds - deds, Math.max(0, s.net));
  const rate = z.calendar === "هجرية" ? 0.025 : 0.025777;
  const zakat = r2(zBase * rate * (1 - fp));
  return { sadaqaDue, sadaqaBase: base, vatOut, vatInput, vatNet: r2(vatOut - vatInput), incomeTax, zBase: r2(zBase), zakat, rate };
}

async function viewTax(me) {
  const m = can(me, "finance.manage");
  setHead("المحاسبة", "الزكاة والضريبة والصدقة");
  const { rows, set } = await ledger();
  const today = riyadhToday(), y = today.slice(0, 4);
  const zKey = "hjf_zakat_inputs";
  let z = {}; try { z = JSON.parse(localStorage.getItem(zKey) || "{}"); } catch {}
  const inp = (k, l, ph = "") => `<label class="field"><span>${l}</span><input class="in ltr" name="${k}" value="${esc(z[k] ?? "")}" inputmode="decimal" placeholder="${ph}" style="text-align:right"></label>`;
  const cats = [...new Set([...PURPOSES, ...PAY_PURPOSES, ...IN_CATS, ...OUT_CATS])];
  view.innerHTML = `${tabs("fin-tax")}
    <div class="alert warn" style="margin-bottom:18px;font-size:13.5px">كل الأرقام هنا <b>تقديرية</b> للتخطيط الداخلي، وتُحسب من الدفتر. الإقرار الرسمي للزكاة والضريبة يُقدَّم في منصة هيئة الزكاة والضريبة والجمارك، ويُراجع مع محاسب قانوني.</div>
    <div class="tools">
      <label class="field sm"><span>من</span><input class="in ltr" type="date" id="from" value="${y}-01-01" style="text-align:right"></label>
      <label class="field sm"><span>إلى</span><input class="in ltr" type="date" id="to" value="${y}-12-31" style="text-align:right"></label>
      <button class="btn ghost sm" type="button" data-p="y">هذه السنة</button><button class="btn ghost sm" type="button" data-p="q">هذا الربع</button><button class="btn ghost sm" type="button" data-p="ly">السنة الماضية</button>
    </div>
    <div class="stats" id="st"></div>
    <div class="grid2 even">
      <section class="panel"><header><h2>الصدقة</h2></header><div class="db" style="padding:16px 20px">
        <form id="sf" class="row c2">
          <label class="field"><span>نسبة الصدقة ٪</span><input class="in ltr" name="sadaqa_pct" value="${esc(set.sadaqa_pct)}" inputmode="decimal" style="text-align:right"${m ? "" : " disabled"}></label>
          <label class="field"><span>تُحسب من</span><select class="in" name="sadaqa_base"${m ? "" : " disabled"}><option value="net"${set.sadaqa_base === "net" ? " selected" : ""}>صافي الربح</option><option value="rev"${set.sadaqa_base === "rev" ? " selected" : ""}>إجمالي إيراد الشركة</option></select></label>
        </form>
        <div id="sad"></div>
        ${m ? '<div><button class="btn sec sm" type="button" id="paySad">تسجيل صدقة مدفوعة</button></div>' : ""}
      </div></section>
      <section class="panel"><header><h2>ضريبة القيمة المضافة</h2></header><div class="db" style="padding:16px 20px">
        <form id="vf" class="row c2">
          <label class="field"><span>الشركة مسجلة في ضريبة القيمة المضافة؟</span><select class="in" name="vat_registered"${m ? "" : " disabled"}>${["لا", "نعم"].map((x) => `<option${set.vat_registered === x ? " selected" : ""}>${x}</option>`).join("")}</select></label>
          <label class="field"><span>مبالغ العمولات والأتعاب</span><select class="in" name="vat_inclusive"${m ? "" : " disabled"}><option value="نعم"${set.vat_inclusive === "نعم" ? " selected" : ""}>شاملة الضريبة</option><option value="لا"${set.vat_inclusive === "لا" ? " selected" : ""}>غير شاملة</option></select></label>
        </form>
        <div id="vat"></div>
      </div></section>
      <section class="panel"><header><h2>الزكاة وضريبة الدخل</h2><div class="sp"></div><span class="muted" style="font-size:12.5px">أدخل أرصدة نهاية السنة</span></header><form id="zf" class="db" style="padding:16px 20px">
        <div class="row c2">${inp("capital", "رأس المال")}${inp("retained", "أرباح مبقاة أو مرحّلة")}</div>
        <div class="row c2">${inp("reserves", "الاحتياطيات")}${inp("provisions", "المخصصات (مثل نهاية الخدمة)")}</div>
        <div class="row c2">${inp("long_loans", "قروض وتمويل طويل الأجل")}${inp("owner_current", "جاري الشريك الدائن")}</div>
        <p class="muted" style="margin:0;font-size:12.5px">يُخصم من الوعاء:</p>
        <div class="row c3">${inp("fixed_assets", "صافي الأصول الثابتة")}${inp("investments", "استثمارات في منشآت")}${inp("losses", "خسائر مرحّلة")}</div>
        <div class="row c2"><label class="field"><span>السنة المالية</span><select class="in" name="calendar">${["ميلادية", "هجرية"].map((x) => `<option${z.calendar === x ? " selected" : ""}>${x}</option>`).join("")}</select></label>
        <label class="field"><span>نسبة ملكية الشريك غير السعودي وغير الخليجي ٪</span><input class="in ltr" name="foreign_pct" value="${esc(set.foreign_pct)}" inputmode="decimal" style="text-align:right"${m ? "" : " disabled"}></label></div>
        <div id="zk"></div>
      </form></section>
      <section class="panel"><header><h2>تصنيف الأنواع</h2></header><div class="db" style="padding:16px 20px">
        <p class="muted" style="margin:0;font-size:13px">يحدد هل يُحسب المبلغ دخلاً للشركة، أو مصروفاً، أو أمانة تُحوَّل للمالك، فيتغير الربح والزكاة والصدقة تبعاً له.</p>
        <div class="scroll" style="max-height:420px"><table class="t"><tbody>${cats.map((c) => `<tr><td>${esc(c)}</td><td><select class="in" data-cat="${esc(c)}"${m ? "" : " disabled"}>${Object.entries(CLASSES).map(([k, l]) => `<option value="${k}"${(set.classes[c] || DEF_CLASS[c] || "exp") === k ? " selected" : ""}>${l}</option>`).join("")}</select></td></tr>`).join("")}</tbody></table></div>
      </div></section>
    </div>`;
  const P = () => ({ from: $("#from").value || "0000", to: $("#to").value || "9999" });
  const draw = () => {
    const { from, to } = P(), s = summarize(rows, from, to);
    z = Object.fromEntries(new FormData($("#zf"))); localStorage.setItem(zKey, JSON.stringify(z));
    const x = estimate(s, set, z);
    $("#st").innerHTML = `
      <div class="stat"><span>إيراد الشركة</span><b>${sar(s.rev)}<small>ر.س</small></b></div>
      <div class="stat"><span>المصروفات</span><b>${sar(s.exp)}<small>ر.س</small></b></div>
      <div class="stat"><span>صافي الربح</span><b class="${s.net < 0 ? "neg" : ""}">${sar(s.net)}<small>ر.س</small></b></div>
      <div class="stat"><span>أمانات الملاك لدينا</span><b>${sar(s.trustBalance)}<small>ر.س</small></b></div>`;
    $("#sad").innerHTML = `<table class="t"><tbody>
      <tr><td>الوعاء (${set.sadaqa_base === "rev" ? "إيراد الشركة" : "صافي الربح"})</td><td class="amt ltr">${sar(x.sadaqaBase)}</td></tr>
      <tr><td>الصدقة المستحقة (${num(set.sadaqa_pct)}٪)</td><td class="amt ltr"><b>${sar(x.sadaqaDue)}</b></td></tr>
      <tr><td>المدفوع في الفترة</td><td class="amt ltr">${sar(s.sadaqaPaid)}</td></tr>
      <tr><td><b>${x.sadaqaDue - s.sadaqaPaid > 0 ? "المتبقي" : "مدفوع زيادة"}</b></td><td class="amt ltr ${x.sadaqaDue - s.sadaqaPaid > 0 ? "neg" : ""}"><b>${sar(Math.abs(x.sadaqaDue - s.sadaqaPaid))}</b></td></tr></tbody></table>`;
    $("#vat").innerHTML = set.vat_registered !== "نعم" ? `<p class="muted" style="margin:0;font-size:13px">غير مسجلة. التسجيل إلزامي إذا تجاوزت الإيرادات الخاضعة <b>٣٧٥,٠٠٠ ر.س</b> خلال ١٢ شهراً، واختياري من ١٨٧,٥٠٠ ر.س. إيراد الشركة آخر ١٢ شهراً: <b class="ltr">${sar(summarize(rows, new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10), today).rev)}</b> ر.س.</p>` :
      `<table class="t"><tbody><tr><td>ضريبة المخرجات (١٥٪ على العمولات والأتعاب)</td><td class="amt ltr">${sar(x.vatOut)}</td></tr>
       <tr><td>ضريبة المدخلات (مصروفات عليها فاتورة ضريبية)</td><td class="amt ltr">(${sar(x.vatInput)})</td></tr>
       <tr><td><b>الصافي المستحق للفترة</b></td><td class="amt ltr"><b>${sar(x.vatNet)}</b></td></tr></tbody></table>
       <p class="muted" style="margin:8px 0 0;font-size:12px">إيجارات المساكن معفاة، والإيجار التجاري خاضع، وبيع العقار عليه ضريبة التصرفات العقارية ٥٪ على المشتري. إيجارات الملاك أمانات ولا تدخل هنا.</p>`;
    $("#zk").innerHTML = `<table class="t"><tbody><tr><td>الوعاء الزكوي التقديري (لا يقل عن صافي الربح)</td><td class="amt ltr">${sar(x.zBase)}</td></tr>
      <tr><td>الزكاة (${x.rate === 0.025 ? "٢٫٥٪ سنة هجرية" : "٢٫٥٧٧٧٪ سنة ميلادية"}${num(set.foreign_pct) ? "، على الحصة السعودية" : ""})</td><td class="amt ltr"><b>${sar(x.zakat)}</b></td></tr>
      <tr><td>ضريبة الدخل (٢٠٪ على حصة الشريك غير السعودي)</td><td class="amt ltr"><b>${sar(x.incomeTax)}</b></td></tr>
      <tr><td>المدفوع من زكاة وضرائب في الفترة</td><td class="amt ltr">${sar(s.zakatPaid)}</td></tr></tbody></table>`;
  };
  const setPeriod = (p) => {
    const yy = +y, mm = +today.slice(5, 7);
    if (p === "y") { $("#from").value = `${y}-01-01`; $("#to").value = `${y}-12-31`; }
    if (p === "ly") { $("#from").value = `${yy - 1}-01-01`; $("#to").value = `${yy - 1}-12-31`; }
    if (p === "q") { const q0 = Math.floor((mm - 1) / 3) * 3 + 1; $("#from").value = `${y}-${String(q0).padStart(2, "0")}-01`; $("#to").value = new Date(Date.UTC(yy, q0 + 2, 0)).toISOString().slice(0, 10); }
    draw();
  };
  $$("[data-p]").forEach((b) => b.addEventListener("click", () => setPeriod(b.dataset.p)));
  ["from", "to"].forEach((id) => $("#" + id).addEventListener("input", draw));
  $("#zf").addEventListener("input", draw);
  // حفظ الإعدادات
  let t;
  const persist = () => { clearTimeout(t); t = setTimeout(async () => { try { const before = set.id; await saveSettings(set); if (!before) Object.assign(set, await settings()); } catch (x) { toast(errText(x), true); } }, 500); };
  if (m) {
    ["#sf", "#vf"].forEach((s) => $(s).addEventListener("input", (e) => { set[e.target.name] = e.target.value; draw(); persist(); }));
    $("#zf [name=foreign_pct]").addEventListener("input", (e) => { set.foreign_pct = e.target.value; draw(); persist(); });
    $$("[data-cat]").forEach((sel) => sel.addEventListener("change", () => {
      set.classes = { ...set.classes, [sel.dataset.cat]: sel.value };
      rows.forEach((r) => { if (r.cat === sel.dataset.cat) r.cls = sel.value; });
      draw(); persist();
    }));
    $("#paySad").addEventListener("click", () => entryDialog(() => dispatchEvent(new HashChangeEvent("hashchange")), "صدقة"));
  }
  draw();
}

/* ================================================================== */
/* كشف الحساب PDF                                                      */
/* ================================================================== */
function statementDoc(rows, set, from, to, today) {
  const s = summarize(rows, from, to), x = estimate(s, set, (() => { try { return JSON.parse(localStorage.getItem("hjf_zakat_inputs") || "{}"); } catch { return {}; } })());
  let bal = s.opening;
  const list = rows.filter((r) => r.date >= from && r.date <= to && !r.void).map((r) => {
    bal = r2(bal + (r.dir === "in" ? r.amount : -r.amount));
    return [fmtDate(r.date), r.ref, `${r.cat}${r.desc ? ": " + r.desc : ""}${r.party ? " (" + r.party + ")" : ""}${r.notes ? " · ملاحظة: " + r.notes : ""}`,
      r.dir === "in" ? sar(r.amount) : "", r.dir === "out" ? sar(r.amount) : "", sar(bal)];
  });
  const head = ["التاريخ", "المرجع", "البيان والملاحظات", "وارد", "صادر", "الرصيد"];
  const chunks = [];
  for (let i = 0; i < list.length; i += 14) chunks.push({ t: "tbl", r: [head, ...list.slice(i, i + 14)] });
  const voided = rows.filter((r) => r.date >= from && r.date <= to && r.void);
  const blocks = [
    { t: "h", x: "أولاً: الملخص" },
    { t: "tbl", r: [["البند", "المبلغ (ر.س)"], ["الرصيد الافتتاحي", sar(s.opening)], ["إجمالي الوارد", sar(s.totalIn)], ["إجمالي الصادر", sar(s.totalOut)], ["**الرصيد الختامي**", `**${sar(s.closing)}**`]] },
    { t: "tbl", r: [["التصنيف", "المبلغ (ر.س)"], ["إيراد الشركة", sar(s.rev)], ["المصروفات التشغيلية", sar(s.exp)], ["**صافي الربح**", `**${sar(s.net)}**`],
      ["أمانات مقبوضة للملاك والعملاء", sar(s.trustIn)], ["أمانات محوّلة", sar(s.trustOut)], ["رصيد الأمانات المستحق للملاك", sar(s.trustBalance)],
      ["رأس مال وتمويل وارد", sar(s.equityIn)], ["مسحوبات وسداد", sar(s.equityOut)], [`الصدقة المستحقة (${num(set.sadaqa_pct)}٪) / المدفوعة`, `${sar(x.sadaqaDue)} / ${sar(s.sadaqaPaid)}`],
      ["زكاة وضرائب مدفوعة", sar(s.zakatPaid)]] },
    { t: "h", x: "ثانياً: الحركات" },
    ...(chunks.length ? chunks : [{ t: "p", x: "لا توجد حركة في هذه الفترة." }]),
    ...(voided.length ? [{ t: "h", x: "ثالثاً: سندات ملغاة وقيود معكوسة (للعلم، خارج الأرصدة)" }, { t: "tbl", r: [["التاريخ", "المرجع", "البيان", "المبلغ"], ...voided.map((r) => [fmtDate(r.date), r.ref, r.cat + (r.voidReason ? " · " + r.voidReason : ""), sar(r.amount)])] }] : []),
    { t: "p", x: "كشف داخلي للإدارة مستخرج من سجلات هجف، ولا يُعد إقراراً زكوياً أو ضريبياً." },
    { t: "tbl", r: [["المدير المالي", "اعتمده", "الختم"], [COMPANY.accountant || "", "", ""]] },
  ];
  const tpl = { id: "ledger", kind: "form", title: "كشف حساب الشركة", en: "COMPANY LEDGER STATEMENT", initials: [], groups: [], blocks, refLabel: "الفترة",
    micro: "كشف داخلي صدر من نظام هجف العقارية" };
  return [tpl, { issue_date: today, ref_no: `${fmtDate(from)} – ${fmtDate(to)}`, data: {} }];
}

export const accountingRoutes = { "fin-ledger": viewLedger, "fin-tax": viewTax };

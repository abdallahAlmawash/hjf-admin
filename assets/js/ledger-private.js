// دفتر المدير المالي: كل ريال يدخل الشركة أو يخرج منها.
// يتحدّث تلقائياً من سندات القبض والصرف والقيود، ويستورد ويصدّر Excel.
// المدير المالي: إضافة وتعديل وحذف وترتيب. المدير العام: اطلاع فقط. غيرهما لا يراه.
import { store, can, riyadhToday } from "./store.js";
import { $, $$, esc, view, dlg, icon, toast, modal, busy, errText, fmtDate, setHead } from "./ui.js";
import { sar } from "./tafqeet.js";
import { CLASSES, DEF_CLASS, settings, feeIndex, feeFor } from "./accounting.js";
import { deleteItemDialog } from "./trash.js";
import { PURPOSES, PAY_PURPOSES } from "./doc-receipt.js";

const r2 = (x) => Math.round(x * 100) / 100;
const num = (x) => {
  if (typeof x === "number") return x;
  let t = String(x ?? "").trim().replace(/[٠-٩]/g, (c) => "٠١٢٣٤٥٦٧٨٩".indexOf(c)).replace(/[۰-۹]/g, (c) => "۰۱۲۳۴۵۶۷۸۹".indexOf(c));
  const neg = /^\(.*\)$/.test(t) || /-/.test(t);
  t = t.replace(/[٬,\s]|ر\.?س|SAR|ريال/gi, "").replace("٫", ".").replace(/[()\-]/g, "");
  const n = Number(t);
  return isFinite(n) ? (neg ? -n : n) : 0;
};
const SRC = { voucher: "من سند", entry: "من قيد", manual: "يدوي", import: "مستورد" };
const srcOf = (g) => (g.src_ref ? (g.src_ref.startsWith("ENT-") ? "entry" : "voucher") : g.batch ? "import" : "manual");
const XL = () => import("../vendor/excel.js");

/* ------------------------------------------------------------------ */
async function viewGl(me) {
  const edit = can(me, "ledger.private");
  if (!edit && !can(me, "ledger.view")) return (location.hash = "#home");
  setHead("دفتر المدير المالي", edit ? "الحسابات" : "الحسابات · اطلاع فقط",
    `${edit ? `<button class="btn" id="add">${icon("plus")}قيد جديد</button> <button class="btn sec" id="imp">استيراد Excel</button> ` : ""}<button class="btn sec" id="imps">سجل الاستيراد</button> ${edit ? `<button class="btn sec" id="exp">${icon("dl")}تصدير Excel</button>` : ""}`);
  const [list, set, fx] = await Promise.all([store.gl.list(), settings().catch(() => ({ classes: {} })), feeIndex().catch(() => ({ byRef: {}, byOwner: {} }))]);
  const clsOf = (g) => (g.category ? set.classes?.[g.category] || DEF_CLASS[g.category] : null);
  const rows = list.map((g) => {
    const debit = Number(g.debit || 0), credit = Number(g.credit || 0), cls = clsOf(g);
    const fee = debit ? feeFor(fx, g.src_ref, g.category, debit, g.extra?.owner_ref) : 0;
    return { ...g, debit, credit, cls, fee, src: srcOf(g) };
  }).sort((a, b) => String(a.entry_date).localeCompare(String(b.entry_date)) || Number(a.seq || 0) - Number(b.seq || 0));
  const today = riyadhToday(), first = rows[0]?.entry_date || today;
  view.innerHTML = `
    ${edit ? "" : '<div class="alert" style="margin-bottom:14px;font-size:13.5px">اطلاع فقط. الإضافة والتعديل والحذف للمدير المالي.</div>'}
    <div class="stats" id="st"></div>
    <div class="tools">
      <label class="field sm"><span>من</span><input class="in ltr" type="date" id="from" value="${first.slice(0, 10)}" style="text-align:right"></label>
      <label class="field sm"><span>إلى</span><input class="in ltr" type="date" id="to" value="${today}" style="text-align:right"></label>
      <select class="in" id="fs"><option value="">كل المصادر</option>${Object.entries(SRC).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>
      <select class="in" id="fc"><option value="">كل الأنواع</option>${Object.entries(CLASSES).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}<option value="none">بدون نوع</option></select>
      <label class="chk"><input type="checkbox" id="fv"> إظهار الملغاة</label>
      <input class="in" id="q" type="search" placeholder="بحث بالاسم أو البيان أو المرجع">
    </div>
    <section class="panel" id="list"></section>
    <p class="muted" style="font-size:12.5px;margin-top:12px">كل سند قبض يُضاف هنا تلقائياً في خانة <b>مدين</b> (وارد)، وكل سند صرف في خانة <b>دائن</b> (صادر)، وكذلك القيود اليدوية في صفحة الدفتر. إلغاء السند يجعل قيده "ملغى" ويخرجه من الرصيد. إيجارات الملاك أمانة لهم وليست دخلاً للشركة، وأتعاب الإدارة منها تُحسب إيراداً.</p>`;
  const draw = () => {
    const from = $("#from").value || "0000", to = $("#to").value || "9999", fs = $("#fs").value, fc = $("#fc").value, fv = $("#fv").checked, q = $("#q").value.trim();
    const live = rows.filter((r) => !r.voided);
    let bal = r2(live.filter((r) => r.entry_date < from).reduce((a, r) => a + r.debit - r.credit, 0));
    const opening = bal;
    const inP = rows.filter((r) => r.entry_date >= from && r.entry_date <= to).map((r) => { if (!r.voided) bal = r2(bal + r.debit - r.credit); return { ...r, bal }; });
    const L = inP.filter((r) => !r.voided);
    const tD = r2(L.reduce((a, r) => a + r.debit, 0)), tC = r2(L.reduce((a, r) => a + r.credit, 0));
    const fees = r2(L.reduce((a, r) => a + (r.cls === "trust" ? r.fee : 0), 0));
    const rev = r2(L.filter((r) => r.cls === "rev").reduce((a, r) => a + r.debit - r.credit, 0) + fees);
    const trust = r2(L.filter((r) => r.cls === "trust").reduce((a, r) => a + r.debit - r.credit, 0) - fees);
    $("#st").innerHTML = `
      <div class="stat"><span>الرصيد في نهاية الفترة</span><b class="${bal < 0 ? "neg" : ""}">${sar(bal)}<small>ر.س</small></b></div>
      <div class="stat"><span>مدين (وارد)</span><b>${sar(tD)}<small>ر.س</small></b></div>
      <div class="stat"><span>دائن (صادر)</span><b>${sar(tC)}<small>ر.س</small></b></div>
      <div class="stat"><span>إيراد الشركة / أمانات الملاك</span><b>${sar(rev)}<small> / ${sar(trust)} ر.س</small></b></div>`;
    const f = inP.filter((r) => (fv || !r.voided) && (!fs || r.src === fs) && (!fc || (fc === "none" ? !r.cls : r.cls === fc))
      && (!q || [r.name, r.description, r.note, r.reason, r.ref, r.category].join(" ").includes(q))).reverse();
    $("#list").innerHTML = !f.length ? `<div class="empty"><b>لا توجد قيود في هذه الفترة</b>${edit ? "أضف قيداً، أو استورد ملف Excel." : ""}</div>` :
      `<div class="scroll"><table class="t"><thead><tr><th>التاريخ</th><th>المرجع</th><th>الاسم والبيان</th><th class="hide-m">النوع</th><th class="amt">مدين</th><th class="amt">دائن</th><th class="amt hide-m">الرصيد</th><th>الملاحظة والسبب</th>${edit ? "<th></th>" : ""}</tr></thead><tbody>
      <tr><td colspan="${edit ? 9 : 8}" class="muted" style="font-size:12.5px">الرصيد الافتتاحي قبل ${fmtDate(from)}: <b class="ltr">${sar(opening)}</b> ر.س</td></tr>
      ${f.map((r) => `<tr data-id="${r.id}" class="${r.voided ? "void" : ""}"><td class="num" style="white-space:nowrap">${fmtDate(r.entry_date)}<br><small class="muted">${SRC[r.src]}</small></td>
        <td class="ref ltr" style="font-size:12.5px">${esc(r.ref || "")}</td>
        <td>${r.name ? `<b style="font-weight:600">${esc(r.name)}</b><br>` : ""}<small class="muted">${esc(r.description || "")}</small>${r.extra?.owner_name ? `<br><small class="muted">المالك: ${esc(r.extra.owner_name)}</small>` : ""}${r.voided ? `<br><span class="tag no">ملغى</span> <small class="muted">${esc(r.void_reason || "")}</small>` : ""}</td>
        <td class="hide-m">${r.cls ? `<span class="tag ${r.cls === "rev" ? "ok" : r.cls === "exp" ? "cu" : ""}">${CLASSES[r.cls]}</span>` : `<small class="muted">${esc(r.category || "")}</small>`}${r.fee && r.cls === "trust" ? `<br><small class="muted">أتعاب إدارة ${sar(r.fee)}</small>` : ""}</td>
        <td class="amt ltr">${r.debit ? sar(r.debit) : ""}</td><td class="amt ltr">${r.credit ? sar(r.credit) : ""}</td><td class="amt ltr hide-m${r.bal < 0 ? " neg" : ""}">${sar(r.bal)}</td>
        <td style="max-width:240px;font-size:13px">${esc(r.note || "")}${r.reason ? `<br><small class="muted">السبب: ${esc(r.reason)}</small>` : ""}</td>
        ${edit ? `<td class="acts"><button class="btn ghost sm" data-up title="تقديم">▲</button><button class="btn ghost sm" data-dn title="تأخير">▼</button><button class="btn ghost sm" data-ed>تعديل</button><button class="btn ghost sm" data-del>حذف</button></td>` : ""}</tr>`).join("")}
      </tbody></table></div>`;
    if (!edit) return;
    const rowOf = (b) => rows.find((x) => x.id === b.closest("tr").dataset.id);
    $$("[data-ed]", view).forEach((b) => b.addEventListener("click", () => entryDialog(rowOf(b), set)));
    $$("[data-del]", view).forEach((b) => b.addEventListener("click", () => { const r = rowOf(b); deleteItemDialog("gl_entries", r.id, `القيد ${r.name || r.description || ""} (${sar(r.debit || r.credit)} ر.س)`, reload); }));
    // الترتيب داخل نفس اليوم: تبديل الرقم التسلسلي مع القيد المجاور
    const move = async (b, dir) => {
      const r = rowOf(b), same = rows.filter((x) => x.entry_date === r.entry_date), i = same.indexOf(r), o = same[i + dir];
      if (!o) return toast("لا يوجد قيد في نفس اليوم للتبديل معه");
      busy(b, true);
      try { const a = r.seq, c = o.seq; await store.gl.update(r.id, { seq: c }); await store.gl.update(o.id, { seq: a }); reload(); } catch (x) { toast(errText(x), true); busy(b, false); }
    };
    $$("[data-up]", view).forEach((b) => b.addEventListener("click", () => move(b, -1)));
    $$("[data-dn]", view).forEach((b) => b.addEventListener("click", () => move(b, 1)));
  };
  ["from", "to", "fs", "fc", "fv", "q"].forEach((id) => $("#" + id).addEventListener("input", draw));
  $("#add")?.addEventListener("click", () => entryDialog(null, set));
  $("#imp")?.addEventListener("click", () => importDialog(rows));
  $("#imps").addEventListener("click", () => importsDialog(list, edit));
  $("#exp")?.addEventListener("click", async (e) => {
    const B = e.currentTarget; busy(B, true);
    try { await exportXlsx(rows, $("#from").value || first, $("#to").value || today, $("#fv").checked); } catch (x) { toast(errText(x), true); } finally { busy(B, false); }
  });
  draw();
}
const reload = () => dispatchEvent(new HashChangeEvent("hashchange"));

/* ---------- إضافة وتعديل ---------- */
function entryDialog(r, set) {
  const cats = [...new Set([...PURPOSES, ...PAY_PURPOSES, ...Object.keys(DEF_CLASS), ...Object.keys(set.classes || {})])];
  modal(`<header><h3>${r ? "تعديل قيد" : "قيد جديد"}</h3></header>
    <form class="db" id="gf" novalidate>
      ${r?.src_ref ? `<div class="alert" style="font-size:13px">هذا القيد أُنشئ تلقائياً من ${esc(r.src_ref.startsWith("ENT-") ? "قيد في الدفتر" : "السند " + r.src_ref)}. تعديلك هنا يخص دفترك فقط ولا يغيّر السند.</div>` : ""}
      <div class="row c2"><label class="field"><span>التاريخ</span><input class="in ltr" type="date" name="entry_date" value="${esc(r?.entry_date || riyadhToday())}" style="text-align:right"></label>
      <label class="field"><span>المرجع <em>(رقم سند أو حوالة)</em></span><input class="in ltr" name="ref" maxlength="60" value="${esc(r?.ref || "")}" style="text-align:right"></label></div>
      <label class="field"><span>الاسم</span><input class="in" name="name" maxlength="200" value="${esc(r?.name || "")}" placeholder="مثال: فهد الدوسري، أو بنك الراجحي"></label>
      <label class="field"><span>البيان</span><input class="in" name="description" maxlength="500" value="${esc(r?.description || "")}" placeholder="مثال: دفعة إيجار الدور الأول"></label>
      <div class="row c2"><label class="field"><span>مدين (وارد) ر.س</span><input class="in ltr" name="debit" inputmode="decimal" value="${r?.debit || ""}" style="text-align:right"></label>
      <label class="field"><span>دائن (صادر) ر.س</span><input class="in ltr" name="credit" inputmode="decimal" value="${r?.credit || ""}" style="text-align:right"></label></div>
      <label class="field"><span>النوع <em>(يحدد هل هو إيراد أو مصروف أو أمانة)</em></span><select class="in" name="category"><option value="">بدون</option>${cats.map((c) => `<option${r?.category === c ? " selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      <label class="field"><span>الملاحظة</span><textarea class="in" name="note" rows="2" maxlength="1000">${esc(r?.note || "")}</textarea></label>
      <label class="field"><span>السبب</span><input class="in" name="reason" maxlength="500" value="${esc(r?.reason || "")}"></label>
      ${r?.voided ? `<label class="chk"><input type="checkbox" name="unvoid"> إرجاع القيد ضمن الرصيد (إلغاء علامة "ملغى")</label>` : ""}
      <div class="alert err" id="ge" hidden></div>
    </form>
    <footer><button class="btn" id="ggo" type="button">حفظ</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    $("#ggo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, v = Object.fromEntries(new FormData($("#gf", d))), ge = $("#ge", d);
      const debit = r2(Math.abs(num(v.debit))), credit = r2(Math.abs(num(v.credit)));
      const p = !v.entry_date ? "اختر التاريخ" : !(debit || credit) ? "اكتب المبلغ في مدين أو دائن" : !(v.name.trim() || v.description.trim()) ? "اكتب الاسم أو البيان" : null;
      if (p) { ge.textContent = p; ge.hidden = false; return; }
      const row = { entry_date: v.entry_date, ref: v.ref.trim() || null, name: v.name.trim() || null, description: v.description.trim() || null, debit, credit,
        category: v.category || null, note: v.note.trim() || null, reason: v.reason.trim() || null, ...(v.unvoid ? { voided: false, void_reason: null } : {}) };
      busy(B, true);
      try { r ? await store.gl.update(r.id, row) : await store.gl.insert(row); dlg.close(); toast("تم الحفظ"); reload(); }
      catch (x) { ge.textContent = errText(x); ge.hidden = false; busy(B, false); }
    });
  });
  dlg.style.maxWidth = "620px"; dlg.addEventListener("close", () => (dlg.style.maxWidth = ""), { once: true });
}

/* ---------- الاستيراد ---------- */
// t: نوع العمود المطلوب (amount رقم، text نص، date تاريخ). الترتيب مهم: الأعمدة الرقمية تُحجز أولاً
const FIELDS = [
  ["entry_date", "التاريخ", /تاريخ|date|day/i, "date"],
  ["debit", "مدين (داخل)", /مدين|debit|وارد|إيداع|ايداع|إيراد|ايراد|تحصيل|مقبوض|قبض|collection|income|receipts?$|received|deposit|cash\s*in|money\s*in|^in$/i, "amount"],
  ["credit", "دائن (خارج)", /دائن|credit|صادر|سحب|مصروف|مصاريف|مدفوع|صرف|expense|expenditure|^payments?$|paid|withdraw|cash\s*out|money\s*out|^out$/i, "amount"],
  ["amount", "مبلغ واحد (موجب داخل، سالب خارج)", /^المبلغ$|^مبلغ$|^amount$|^value$/i, "amount"],
  ["balance", "الرصيد في الملف (للمطابقة فقط)", /رصيد|balance/i, "amount"],
  ["ref", "المرجع / رقم السند", /مرجع|رقم السند|رقم العملية|ref|voucher|invoice/i, "text"],
  ["description", "البيان", /بيان|وصف|تفاصيل|description|details|particulars|narration|memo|expense|مصروف|مصاريف/i, "text"],
  ["name", "الاسم", /اسم|الطرف|العميل|المستفيد|name|party|customer|client|payee/i, "text"],
  ["note", "الملاحظة", /ملاحظ|note|remark|comment/i, "text"],
  ["reason", "السبب", /سبب|reason|purpose/i, "text"],
  ["category", "النوع", /نوع|تصنيف|category|type|class/i, "text"],
];
const AMT = new Set(["debit", "credit", "amount", "balance"]);
const isNum = (c) => typeof c === "number" || (/^[\s(\-]*[\d٠-٩۰-۹][\d٠-٩۰-۹,٬.\s]*\)?\s*(ر\.?س|SAR|ريال)?$/i.test(String(c ?? "").trim()) && String(c).trim() !== "");
const blank = (c) => c == null || String(c).trim() === "" || /^(-|—|n\/?a|null)$/i.test(String(c).trim());
function toISO(v) {
  if (v instanceof Date && !isNaN(v)) return new Date(v.getTime() - v.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + v * 864e5).toISOString().slice(0, 10);
  const t = String(v ?? "").trim().replace(/[٠-٩]/g, (c) => "٠١٢٣٤٥٦٧٨٩".indexOf(c));
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);   // يوم/شهر/سنة
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}
function parseCsv(text) {
  const out = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === "," || c === ";" || c === "\t") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); out.push(row); row = []; cell = ""; } else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); out.push(row); }
  return out;
}
function importDialog(existing) {
  modal(`<header><h3>استيراد قيود من Excel</h3></header>
    <div class="db" id="ib">
      <p class="muted" style="margin:0;font-size:13.5px">ارفع ملف ‎.xlsx‎ (أو ‎.csv‎). بعدها تختار أي عمود هو التاريخ ومدين ودائن والاسم...، وتشوف معاينة قبل الحفظ. القيود المكررة (نفس التاريخ والمبلغ والبيان) تُتخطى تلقائياً.</p>
      <label class="field"><span>الملف</span><input class="in" type="file" id="ifile" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"></label>
      <div id="imap"></div>
      <div class="alert err" id="ie" hidden></div>
    </div>
    <footer><button class="btn" id="igo" type="button" disabled>استيراد</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    let sheets = [], data = [], hdr = 0, parsed = [], srcFile = null;
    const ie = $("#ie", d), err = (m) => { ie.textContent = m; ie.hidden = !m; };
    $("#ifile", d).addEventListener("change", async (e) => {
      const file = e.target.files[0]; if (!file) return;
      err(""); srcFile = file;
      try {
        if (/\.csv$/i.test(file.name)) sheets = [{ sheet: "CSV", data: parseCsv(await file.text()) }];
        else if (/\.xls$/i.test(file.name)) throw new Error("صيغة ‎.xls‎ القديمة غير مدعومة. افتح الملف في Excel واحفظه باسم ‎.xlsx‎ ثم ارفعه.");
        else { const { readExcel } = await XL(); sheets = await readExcel(file); }
        if (!sheets.length) throw new Error("الملف فارغ");
        mapUi(0);
      } catch (x) { err(errText(x)); }
    });
    const mapUi = (si) => {
      data = (sheets[si].data || []).map((r) => r.map((c) => (c == null ? "" : c)));
      hdr = Math.max(0, data.findIndex((r) => r.filter((c) => String(c).trim()).length >= 3));
      const H = data[hdr] || [];
      // نوع كل عمود من محتواه: رقمي، نصي، أو مختلط (مثل عمود مصروفات فيه مبالغ وأوصاف)
      const body = data.slice(hdr + 1, hdr + 400);
      const kind = H.map((_, i) => { const v = body.map((r) => r[i]).filter((c) => !blank(c)); if (!v.length) return "empty"; const n = v.filter((c) => isNum(c) || c instanceof Date).length / v.length; return n >= 0.8 ? "num" : n >= 0.15 ? "mixed" : "text"; });
      const used = new Set(), guess = {};
      for (const [k, , re, t] of FIELDS) {
        const ok = (i) => !used.has(i) && re.test(String(H[i] ?? "").trim()) && (t === "date" ? true : t === "amount" ? kind[i] === "num" || kind[i] === "mixed" : kind[i] === "text" || kind[i] === "mixed");
        guess[k] = H.findIndex((_, i) => ok(i));
        if (guess[k] >= 0 && t !== "text") used.add(guess[k]);
        else if (guess[k] >= 0 && kind[guess[k]] !== "mixed") used.add(guess[k]);
      }
      if (guess.amount >= 0 && (guess.debit >= 0 || guess.credit >= 0)) guess.amount = -1;
      // عمود مختلط اختير مبلغاً: نصوصه تُستعمل بياناً إن لم يوجد عمود بيان
      if (guess.description >= 0 && [guess.debit, guess.credit].includes(guess.description)) guess.description = -1;
      const opt = (k) => `<option value="-1">— لا يوجد —</option>${H.map((h, i) => `<option value="${i}"${guess[k] === i ? " selected" : ""}>${esc(String(h || `عمود ${i + 1}`))}</option>`).join("")}`;
      $("#imap", d).innerHTML = `
        ${sheets.length > 1 ? `<label class="field"><span>الورقة</span><select class="in" id="isheet">${sheets.map((s, i) => `<option value="${i}"${i === si ? " selected" : ""}>${esc(s.sheet)}</option>`).join("")}</select></label>` : ""}
        <label class="field"><span>صف العناوين</span><input class="in ltr" id="ihdr" type="number" min="1" value="${hdr + 1}" style="text-align:right;max-width:120px"></label>
        <div class="row c2">${FIELDS.map(([k, l]) => `<label class="field"><span>${l}</span><select class="in" data-f="${k}">${opt(k)}</select></label>`).join("")}</div>
        <div id="iprev"></div>`;
      $("#isheet", d)?.addEventListener("change", (e) => mapUi(Number(e.target.value)));
      $("#ihdr", d).addEventListener("change", (e) => { hdr = Math.max(0, Number(e.target.value) - 1); preview(); });
      $$("[data-f]", d).forEach((s) => s.addEventListener("change", preview));
      preview();
    };
    const preview = () => {
      const col = Object.fromEntries($$("[data-f]", d).map((s) => [s.dataset.f, Number(s.value)]));
      const get = (r, k) => (col[k] >= 0 ? r[col[k]] : "");
      // حماية من ربط خاطئ: العمود الواحد لا يكون مدين ودائن، ولا مبلغاً ونصاً
      const amtCols = ["debit", "credit", "amount"].filter((k) => col[k] >= 0).map((k) => col[k]);
      const clash = new Set(amtCols).size !== amtCols.length ? "اخترت نفس العمود لأكثر من خانة مبلغ (مدين ودائن). كل خانة لها عمود مختلف."
        : ["ref", "name", "note", "reason", "category"].some((k) => col[k] >= 0 && amtCols.includes(col[k])) ? "اخترت عمود المبلغ لخانة نصية (الاسم أو المرجع...). اختر لها عموداً آخر أو «لا يوجد»."
        : col.entry_date < 0 ? "اختر عمود التاريخ" : !amtCols.length ? "اختر عمود المبلغ: مدين أو دائن أو مبلغ واحد" : null;
      if (clash) { parsed = []; $("#iprev", d).innerHTML = `<div class="alert err" style="font-size:13.5px">${clash}</div>`; $("#igo", d).disabled = true; return; }
      const H = data[hdr] || [];
      const seen = new Set(existing.map((g) => `${g.entry_date}|${r2(g.debit)}|${r2(g.credit)}|${(g.description || g.name || "").trim()}`));
      let bad = 0, dup = 0;
      parsed = [];
      for (const r of data.slice(hdr + 1)) {
        if (!r.some((c) => String(c).trim())) continue;
        const date = toISO(get(r, "entry_date"));
        // خلية نصية في عمود مبلغ (عمود مختلط): تُعامل بياناً لا مبلغاً
        const txt = [];
        const amt = (k) => { const c = get(r, k); if (blank(c)) return 0; if (isNum(c)) return num(c); txt.push(String(c).trim()); return 0; };
        let debit = amt("debit"), credit = amt("credit");
        if (col.amount >= 0) { const a = amt("amount"); if (a > 0) debit = a; else credit = -a; }
        if (debit < 0) { credit += -debit; debit = 0; } if (credit < 0) { debit += -credit; credit = 0; }
        debit = r2(debit); credit = r2(credit);
        if (!date || !(debit || credit)) { bad++; continue; }
        const g = { entry_date: date, ref: String(get(r, "ref") || "").trim().slice(0, 60) || null, name: String(get(r, "name") || "").trim().slice(0, 200) || null,
          description: (blank(get(r, "description")) ? txt.join(" · ") : String(get(r, "description")).trim()).slice(0, 500) || null, note: String(get(r, "note") || "").trim().slice(0, 1000) || null,
          reason: String(get(r, "reason") || "").trim().slice(0, 500) || null, category: String(get(r, "category") || "").trim().slice(0, 60) || null, debit, credit,
          extra: { cols: Object.fromEntries(H.map((h, i) => [String(h || `عمود ${i + 1}`), r[i] instanceof Date ? toISO(r[i]) : r[i]]).filter(([, v]) => v !== "" && v != null)) } };
        const key = `${g.entry_date}|${debit}|${credit}|${(g.description || g.name || "").trim()}`;
        if (seen.has(key)) { dup++; continue; }
        seen.add(key); parsed.push(g);
        if (col.balance >= 0 && !blank(get(r, "balance"))) g._bal = num(get(r, "balance"));
      }
      // مطابقة الرصيد مع عمود الرصيد في الملف: يكشف صفوفاً لم تُقرأ أو أعمدة مربوطة خطأ
      let balNote = "";
      if (col.balance >= 0 && parsed.length) {
        const ordered = [...parsed];
        let run = ordered[0]._bal != null ? r2(ordered[0]._bal - ordered[0].debit + ordered[0].credit) : 0, miss = 0;
        ordered.forEach((g) => { run = r2(run + g.debit - g.credit); if (g._bal != null && Math.abs(run - g._bal) > 0.05) { miss++; run = g._bal; } });
        balNote = miss ? `<div class="alert warn" style="font-size:13px">رصيد ${miss} صف لا يطابق عمود الرصيد في الملف. غالباً فيه صفوف لم تُقرأ (مثل مصروفات في عمود آخر) أو عمود مربوط خطأ. راجع الربط قبل الاستيراد.</div>`
          : '<div class="alert ok" style="font-size:13px">الرصيد يطابق عمود الرصيد في الملف في كل الصفوف.</div>';
      }
      parsed.forEach((g) => delete g._bal);
      const tD = r2(parsed.reduce((a, g) => a + g.debit, 0)), tC = r2(parsed.reduce((a, g) => a + g.credit, 0));
      const dates = parsed.map((g) => g.entry_date).sort();
      $("#iprev", d).innerHTML = balNote + `<div class="alert ${parsed.length ? "" : "err"}" style="font-size:13.5px"><b>${parsed.length}</b> قيد جاهز للاستيراد${dates.length ? ` من ${fmtDate(dates[0])} إلى ${fmtDate(dates.at(-1))}` : ""} · مدين <b class="ltr">${sar(tD)}</b> · دائن <b class="ltr">${sar(tC)}</b>${dup ? ` · ${dup} مكرر سيُتخطى` : ""}${bad ? ` · ${bad} صف بدون تاريخ أو مبلغ سيُتخطى` : ""}</div>
        ${parsed.length ? `<div class="scroll" style="max-height:260px"><table class="t"><thead><tr><th>التاريخ</th><th>الاسم</th><th>البيان</th><th class="amt">مدين</th><th class="amt">دائن</th></tr></thead><tbody>
        ${parsed.slice(0, 12).map((g) => `<tr><td class="num">${fmtDate(g.entry_date)}</td><td>${esc(g.name || "")}</td><td>${esc(g.description || "")}</td><td class="amt ltr">${g.debit ? sar(g.debit) : ""}</td><td class="amt ltr">${g.credit ? sar(g.credit) : ""}</td></tr>`).join("")}
        </tbody></table></div>${parsed.length > 12 ? `<p class="muted" style="font-size:12px;margin:4px 0 0">أول ١٢ قيداً للمعاينة فقط.</p>` : ""}` : ""}`;
      $("#igo", d).disabled = !parsed.length;
    };
    $("#igo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget; busy(B, true, "جارٍ الحفظ");
      const batch = `${riyadhToday()}-${Math.random().toString(36).slice(2, 7)}`;
      try {
        await store.gl.insertMany(parsed.map((g) => ({ ...g, batch })));
        const mapping = Object.fromEntries($$("[data-f]", d).map((x) => [x.dataset.f, x.value >= 0 ? String((data[hdr] || [])[Number(x.value)] ?? "") : null]));
        await store.gl.saveImport({ batch, file: srcFile, sheet: sheets.length > 1 ? $("#isheet", d)?.selectedOptions[0]?.text : null, mapping, rows: parsed.length,
          debit: r2(parsed.reduce((a, g) => a + g.debit, 0)), credit: r2(parsed.reduce((a, g) => a + g.credit, 0)) }).catch((x) => toast("استُوردت القيود، لكن تعذّر حفظ الملف الأصلي: " + errText(x), true));
        dlg.close(); toast(`استُورد ${parsed.length} قيد، وحُفظ الملف الأصلي`); reload();
      }
      catch (x) { err(errText(x)); busy(B, false); }
    });
  });
  dlg.style.maxWidth = "760px"; dlg.addEventListener("close", () => (dlg.style.maxWidth = ""), { once: true });
}

/* ---------- سجل الاستيراد: الملف الأصلي كما رُفع، وحذف استيراد كامل ---------- */
async function importsDialog(list, edit) {
  const saved = await store.gl.imports().catch(() => []);
  const byBatch = {};
  list.filter((g) => g.batch && !g.src_ref).forEach((g) => { const b = (byBatch[g.batch] ||= { n: 0, d: 0, c: 0, live: 0 }); b.n++; if (!g.voided) { b.live++; b.d += Number(g.debit || 0); b.c += Number(g.credit || 0); } });
  const rows = [...saved.map((x) => ({ ...x, cur: byBatch[x.batch] })), ...Object.keys(byBatch).filter((b) => !saved.some((x) => x.batch === b)).map((b) => ({ batch: b, legacy: true, cur: byBatch[b] }))]
    .sort((a, b) => String(b.created_at || b.batch).localeCompare(String(a.created_at || a.batch)));
  modal(`<header><h3>سجل الاستيراد</h3></header><div class="db">
    ${rows.length ? `<div class="scroll"><table class="t"><thead><tr><th>التاريخ</th><th>الملف</th><th class="amt">قيود</th><th class="amt">مدين</th><th class="amt">دائن</th><th></th></tr></thead><tbody>
    ${rows.map((x) => `<tr data-b="${esc(x.batch)}"><td class="num">${fmtDate(x.batch.slice(0, 10))}</td><td>${x.file_name ? esc(x.file_name) : `<span class="muted">${x.legacy ? "قبل حفظ الملفات الأصلية" : "بدون ملف"}</span>`}</td>
      <td class="amt num">${x.cur?.live ?? 0}</td><td class="amt ltr">${sar(x.cur?.d || 0)}</td><td class="amt ltr">${sar(x.cur?.c || 0)}</td>
      <td class="acts">${x.file_path && edit ? `<button class="btn sec sm" data-dl>${icon("dl")}الملف الأصلي</button>` : ""}${edit && x.cur?.n ? '<button class="btn ghost sm" data-delb>حذف القيود</button>' : ""}</td></tr>`).join("")}
    </tbody></table></div>` : '<div class="empty">لا يوجد استيراد بعد</div>'}
    <p class="muted" style="font-size:12.5px;margin:0">من الآن يُحفظ ملف Excel الأصلي مع كل استيراد كما هو. حذف القيود يُرجع الدفتر كما كان قبل الاستيراد، وكل قيد يُنقل إلى سلة المحذوفات.</p>
    </div><footer><button class="btn sec" data-close type="button">إغلاق</button></footer>`, (d) => {
    const of = (b) => rows.find((x) => x.batch === b.closest("tr").dataset.b);
    $$("[data-dl]", d).forEach((b) => b.addEventListener("click", async () => { try { const u = await store.gl.importUrl(of(b)); if (u) window.open(u, "_blank", "noopener"); else toast("الملف غير متاح في هذا العرض"); } catch (x) { toast(errText(x), true); } }));
    $$("[data-delb]", d).forEach((b) => b.addEventListener("click", () => { const x = of(b); deleteItemDialog("gl_entries", null, `${x.cur.n} قيد من استيراد ${fmtDate(x.batch.slice(0, 10))}`, () => dispatchEvent(new HashChangeEvent("hashchange")), (r) => store.gl.deleteBatch(x.batch, r.code, r.text)); }));
  });
  dlg.style.maxWidth = "760px"; dlg.addEventListener("close", () => (dlg.style.maxWidth = ""), { once: true });
}

/* ---------- التصدير ---------- */
async function exportXlsx(rows, from, to, withVoid) {
  const { writeExcel } = await XL();
  const live = rows.filter((r) => !r.voided);
  let bal = r2(live.filter((r) => r.entry_date < from).reduce((a, r) => a + r.debit - r.credit, 0));
  const head = ["التاريخ", "المرجع", "الاسم", "البيان", "مدين", "دائن", "الرصيد", "الملاحظة", "السبب", "النوع", "المصدر", "الحالة"]
    .map((h) => ({ value: h, fontWeight: "bold", backgroundColor: "#EFE6DA" }));
  const D = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number); return new Date(y, m - 1, d); };
  const body = [[{ value: `الرصيد الافتتاحي قبل ${from}` }, null, null, null, null, null, { type: Number, value: bal, format: "#,##0.00" }, null, null, null, null, null]];
  rows.filter((r) => r.entry_date >= from && r.entry_date <= to && (withVoid || !r.voided)).forEach((r) => {
    if (!r.voided) bal = r2(bal + r.debit - r.credit);
    body.push([
      { type: Date, value: D(r.entry_date), format: "yyyy-mm-dd" }, { value: r.ref || "" }, { value: r.name || "" }, { value: r.description || "" },
      r.debit ? { type: Number, value: r.debit, format: "#,##0.00" } : null, r.credit ? { type: Number, value: r.credit, format: "#,##0.00" } : null,
      { type: Number, value: bal, format: "#,##0.00" }, { value: r.note || "" }, { value: r.reason || "" }, { value: r.cls ? CLASSES[r.cls] : r.category || "" },
      { value: SRC[r.src] }, { value: r.voided ? `ملغى: ${r.void_reason || ""}` : "" },
    ]);
  });
  const blob = await writeExcel([head, ...body], {
    sheet: "دفتر الحسابات", rightToLeft: true, stickyRowsCount: 1, fontFamily: "Arial",
    columns: [{ width: 12 }, { width: 18 }, { width: 26 }, { width: 40 }, { width: 14 }, { width: 14 }, { width: 15 }, { width: 30 }, { width: 24 }, { width: 18 }, { width: 10 }, { width: 22 }],
  }).toBlob();
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `دفتر المدير المالي ${from} - ${to}.xlsx` });
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export const glRoutes = { gl: viewGl };

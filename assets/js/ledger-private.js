// دفتر المدير المالي: كل ريال يدخل الشركة أو يخرج منها.
// يتحدّث تلقائياً من سندات القبض والصرف والقيود، ويستورد ويصدّر Excel.
// المدير المالي: إضافة وتعديل وحذف وترتيب. المدير العام: اطلاع فقط. غيرهما لا يراه.
import { store, can, riyadhToday } from "./store.js";
import { $, $$, esc, view, dlg, icon, toast, modal, busy, errText, fmtDate, setHead } from "./ui.js";
import { sar } from "./tafqeet.js";
import { CLASSES, DEF_CLASS, settings, feeIndex, feeFor } from "./accounting.js";
import { deleteItemDialog } from "./trash.js";
import { PURPOSES, PAY_PURPOSES } from "./doc-receipt.js";
import { glTabs, claimFields, readClaim, partnerRoutes, setMe, reviewStatus, savedMsg } from "./ledger-partners.js";

const r2 = (x) => Math.round(x * 100) / 100;
const num = (x) => {
  if (typeof x === "number") return x;
  let t = String(x ?? "").trim().replace(/[٠-٩]/g, (c) => "٠١٢٣٤٥٦٧٨٩".indexOf(c)).replace(/[۰-۹]/g, (c) => "۰۱۲۳۴۵۶۷۸۹".indexOf(c));
  const neg = /^\(.*\)$/.test(t) || /-/.test(t);
  t = t.replace(/[٬,\s]|ر\.?س|SAR|ريال/gi, "").replace("٫", ".").replace(/[()\-]/g, "");
  const n = Number(t);
  return isFinite(n) ? (neg ? -n : n) : 0;
};
const SRC = { voucher: "من سند", entry: "من قيد", partner: "تحويل لشريك", manual: "يدوي", import: "مستورد" };
const srcOf = (g) => (g.src_ref ? (g.src_ref.startsWith("ENT-") ? "entry" : g.src_ref.startsWith("PCL-") ? "partner" : "voucher") : g.batch ? "import" : "manual");
const XL = () => import("../vendor/excel.js");

/* ------------------------------------------------------------------ */
async function viewGl(me) {
  const edit = can(me, "ledger.private");
  if (!edit && !can(me, "ledger.view")) return (location.hash = "#home");
  setMe(me);
  setHead("دفتر المدير المالي", edit ? "الحسابات" : "الحسابات · اطلاع فقط",
    `${edit ? `<button class="btn" id="add">${icon("plus")}حركة جديدة</button> <button class="btn sec" id="imp">استيراد Excel</button> ` : ""}<button class="btn sec" id="imps">سجل الاستيراد</button> ${edit ? `<button class="btn sec" id="exp">${icon("dl")}تصدير Excel</button>` : ""}`);
  const [list, set, fx, partners, claims] = await Promise.all([store.gl.list(), settings().catch(() => ({ classes: {} })), feeIndex().catch(() => ({ byRef: {}, byOwner: {} })),
    store.partners.list().catch(() => []), store.partners.claims().catch(() => [])]);
  const due = r2(claims.filter((c) => c.status === "open").reduce((a, c) => a + Number(c.amount || 0), 0));
  const clsOf = (g) => (g.category ? set.classes?.[g.category] || DEF_CLASS[g.category] : null);
  const rows = list.map((g) => {
    const debit = Number(g.debit || 0), credit = Number(g.credit || 0), cls = clsOf(g);
    const fee = debit ? feeFor(fx, g.src_ref, g.category, debit, g.extra?.owner_ref) : 0;
    return { ...g, debit, credit, cls, fee, src: srcOf(g) };
  }).sort((a, b) => String(a.entry_date).localeCompare(String(b.entry_date)) || Number(a.seq || 0) - Number(b.seq || 0));
  const today = riyadhToday(), first = rows[0]?.entry_date || today;
  view.innerHTML = `${glTabs("gl", due)}
    ${edit ? "" : '<div class="alert" style="margin-bottom:14px;font-size:15px">اطلاع فقط. الإضافة والتعديل والحذف للمدير المالي.</div>'}
    ${due ? `<div class="alert" style="margin-bottom:14px;font-size:15px">على الشركة <b class="ltr">${sar(due)}</b> ر.س مستحقة للشركاء (مصروفات دفعوها من حساباتهم ولم تُحوَّل لهم بعد). <a href="#gl-partners">حسابات الشركاء</a></div>` : ""}
    <div class="stats" id="st"></div>
    <div class="tools">
      <label class="field sm"><span>من</span><input class="in ltr" type="date" id="from" value="${first.slice(0, 10)}" style="text-align:right"></label>
      <label class="field sm"><span>إلى</span><input class="in ltr" type="date" id="to" value="${today}" style="text-align:right"></label>
      <select class="in" id="fs"><option value="">كل المصادر</option>${Object.entries(SRC).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}</select>
      <select class="in" id="fc"><option value="">كل الأنواع</option>${Object.entries(CLASSES).map(([k, l]) => `<option value="${k}">${l}</option>`).join("")}<option value="none">بدون نوع</option></select>
      <label class="chk"><input type="checkbox" id="fv"> إظهار الملغاة</label>
      <label class="chk"><input type="checkbox" id="fo" checked> الأحدث أولاً</label>
      <input class="in" id="q" type="search" placeholder="بحث في البيان أو المرجع">
    </div>
    <section class="panel" id="list"></section>
    <p class="muted" style="font-size:14px;margin-top:12px">نفس أعمدة ملف المدير المالي: كل مبلغ يدخل في <b>المقبوضات</b>، وكل مبلغ يخرج (مصروف أو حوالة أو عمولة تحويل) في <b>المدفوعات</b>، والرصيد يتحدث بعد كل حركة. سندات القبض والصرف تنضاف هنا تلقائياً. إلغاء السند يجعل قيده "ملغى" ويخرجه من الرصيد. إيجارات الملاك أمانة لهم وليست دخلاً للشركة، وأتعاب الإدارة منها تُحسب إيراداً.</p>`;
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
    const anyCls = L.some((r) => r.cls);
    $("#st").innerHTML = `
      <div class="stat"><span>الرصيد (Balance)</span><b class="${bal < 0 ? "neg" : ""}">${sar(bal)}<small>ر.س</small></b></div>
      <div class="stat"><span>إجمالي المقبوضات (Total Collection)</span><b>${sar(tD)}<small>ر.س</small></b></div>
      <div class="stat"><span>إجمالي المدفوعات (Total Payment)</span><b>${sar(tC)}<small>ر.س</small></b></div>
      ${anyCls ? `<div class="stat"><span>إيراد الشركة / أمانات الملاك</span><b>${sar(rev)}<small> / ${sar(trust)} ر.س</small></b></div>`
        : `<div class="stat"><span>عدد الحركات</span><b>${L.length}<small>حركة: ${L.filter((r) => r.debit).length} قبض و${L.filter((r) => r.credit).length} صرف</small></b></div>`}`;
    const f = inP.filter((r) => (fv || !r.voided) && (!fs || r.src === fs) && (!fc || (fc === "none" ? !r.cls : r.cls === fc))
      && (!q || [r.name, r.description, r.note, r.reason, r.ref, r.category].join(" ").includes(q)));
    const newest = $("#fo").checked;
    if (newest) f.reverse();
    const refOf = (r) => (blank(r.ref) ? "" : r.ref);
    const openRow = `<tr class="open"><td colspan="5">الرصيد الافتتاحي قبل ${fmtDate(from)}</td><td class="amt ltr${opening < 0 ? " neg" : ""}">${sar(opening)}</td>${edit ? "<td></td>" : ""}</tr>`;
    const totRow = `<tr class="tot"><td colspan="2">المجموع</td><td class="amt ltr">${sar(tD)}</td><td class="amt ltr">${sar(tC)}</td><td></td><td class="amt ltr${bal < 0 ? " neg" : ""}">${sar(bal)}</td>${edit ? "<td></td>" : ""}</tr>`;
    $("#list").innerHTML = !f.length ? `<div class="empty"><b>لا توجد حركات في هذه الفترة</b>${edit ? "أضف حركة، أو استورد ملف Excel." : ""}</div>` :
      `<div class="scroll"><table class="t gl"><thead><tr><th>التاريخ<small>Date</small></th><th>البيان<small>Expenses</small></th><th class="amt">المقبوضات<small>Total Collection</small></th><th class="amt">المدفوعات<small>Total Payment</small></th><th>مرجع الدفع<small>Payment Reference</small></th><th class="amt">الرصيد<small>Balance</small></th>${edit ? "<th></th>" : ""}</tr></thead><tbody>
      ${newest ? totRow : openRow}
      ${f.map((r) => `<tr data-id="${r.id}" class="${r.voided ? "void" : ""}"><td class="num" style="white-space:nowrap">${fmtDate(r.entry_date)}${r.src !== "import" ? `<br><small class="muted">${SRC[r.src]}</small>` : ""}</td>
        <td class="desc">${esc(r.description || r.name || "")}${r.name && r.description ? `<small>${esc(r.name)}</small>` : ""}${r.extra?.owner_name ? `<small>المالك: ${esc(r.extra.owner_name)}</small>` : ""}${r.cls ? ` <span class="tag ${r.cls === "rev" ? "ok" : r.cls === "exp" ? "cu" : ""}">${CLASSES[r.cls]}</span>` : r.category ? ` <span class="tag">${esc(r.category)}</span>` : ""}${r.fee && r.cls === "trust" ? `<small>أتعاب إدارة ${sar(r.fee)}</small>` : ""}${r.note ? `<small>ملاحظة: ${esc(r.note)}</small>` : ""}${r.reason ? `<small>السبب: ${esc(r.reason)}</small>` : ""}${r.voided ? `<small><span class="tag no">ملغى</span> ${esc(r.void_reason || "")}</small>` : ""}</td>
        <td class="amt ltr cin">${r.debit ? sar(r.debit) : ""}</td><td class="amt ltr cout">${r.credit ? sar(r.credit) : ""}</td>
        <td class="ref ltr">${refOf(r) ? esc(refOf(r)) : '<span class="muted">—</span>'}</td>
        <td class="amt ltr bal${r.bal < 0 ? " neg" : ""}">${sar(r.bal)}</td>
        ${edit ? `<td class="acts"><button class="btn ghost sm" data-up title="تقديم">▲</button><button class="btn ghost sm" data-dn title="تأخير">▼</button><button class="btn ghost sm" data-ed>تعديل</button><button class="btn ghost sm" data-del>حذف</button></td>` : ""}</tr>`).join("")}
      ${newest ? openRow : ""}</tbody>${newest ? "" : `<tfoot>${totRow}</tfoot>`}</table></div>`;
    if (!edit) return;
    const rowOf = (b) => rows.find((x) => x.id === b.closest("tr").dataset.id);
    $$("[data-ed]", view).forEach((b) => b.addEventListener("click", () => entryDialog(rowOf(b), set, [], rows)));
    $$("[data-del]", view).forEach((b) => b.addEventListener("click", () => { const r = rowOf(b); deleteItemDialog("gl_entries", r.id, `الحركة ${r.description || r.name || ""} (${sar(r.debit || r.credit)} ر.س)`, reload); }));
    // الترتيب داخل نفس اليوم: تبديل الرقم التسلسلي مع القيد المجاور
    const move = async (b, dir) => {
      const r = rowOf(b), same = rows.filter((x) => x.entry_date === r.entry_date), i = same.indexOf(r), o = same[i + dir];
      if (!o) return toast("لا توجد حركة في نفس اليوم للتبديل معها");
      busy(b, true);
      try { const a = r.seq, c = o.seq; await store.gl.update(r.id, { seq: c }); await store.gl.update(o.id, { seq: a }); reload(); } catch (x) { toast(errText(x), true); busy(b, false); }
    };
    $$("[data-up]", view).forEach((b) => b.addEventListener("click", () => move(b, $("#fo").checked ? 1 : -1)));
    $$("[data-dn]", view).forEach((b) => b.addEventListener("click", () => move(b, $("#fo").checked ? -1 : 1)));
  };
  ["from", "to", "fs", "fc", "fv", "fo", "q"].forEach((id) => $("#" + id).addEventListener("input", draw));
  $("#add")?.addEventListener("click", () => entryDialog(null, set, partners));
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
function entryDialog(r, set, partners = [], rows = []) {
  const act = partners.filter((p) => p.active);
  const cats = [...new Set([...PURPOSES, ...PAY_PURPOSES, ...Object.keys(DEF_CLASS), ...Object.keys(set.classes || {})])];
  modal(`<header><h3>${r ? "تعديل حركة" : "حركة جديدة"}</h3></header>
    <form class="db" id="gf" novalidate>
      ${r?.src_ref ? `<div class="alert" style="font-size:14.5px">هذا القيد أُنشئ تلقائياً من ${esc(r.src_ref.startsWith("ENT-") ? "قيد في الدفتر" : r.src_ref.startsWith("PCL-") ? "تحويل مستحق للشريك " + (r.extra?.partner_name || "") : "السند " + r.src_ref)}. تعديلك هنا يخص دفترك فقط${r.src_ref.startsWith("PCL-") ? "، وللتراجع عن التحويل استخدم «حسابات الشركاء»" : " ولا يغيّر السند"}.</div>` : ""}
      ${r ? "" : `<div class="field"><span>دُفع من</span><div class="seg" id="gsrc" role="radiogroup"><label><input type="radio" name="paid_from" value="co" checked><span>حساب الشركة</span></label><label><input type="radio" name="paid_from" value="pt"><span>حساب شريك (من حسابه الخاص)</span></label></div></div>
      <fieldset class="fs" id="gpart" hidden disabled>${act.length ? `<div class="alert" style="font-size:14.5px">يُسجَّل مصروفاً على الشركة بنوعه، ومستحقاً للشريك، ولا ينقص رصيد الشركة. لما تحوّل له المبلغ اضغط «تم التحويل» من «حسابات الشركاء».</div>${claimFields(partners)}`
        : '<div class="alert warn" style="font-size:15px">أضف أسماء الشركاء أولاً من <a href="#gl-partners">حسابات الشركاء</a> ثم زر «الشركاء».</div>'}</fieldset>`}
      <fieldset class="fs" id="gco">
      <div class="row c2"><label class="field"><span>التاريخ <em>Date</em></span><input class="in ltr" type="date" name="entry_date" value="${esc(r?.entry_date || riyadhToday())}" style="text-align:right"></label>
      <label class="field"><span>مرجع الدفع <em>Payment Reference (اختياري)</em></span><input class="in ltr" name="ref" maxlength="60" value="${esc(blank(r?.ref) ? "" : r.ref)}" style="text-align:right" placeholder="رقم الحوالة أو السند"></label></div>
      <label class="field"><span>البيان <em>Expenses</em></span><input class="in" name="description" data-sg="gl.desc" autocomplete="off" maxlength="500" value="${esc(r?.description || "")}" placeholder="مثال: حوالة لنايف رسوم التراخيص، أو سعي تأجير مستودع"></label>
      <div class="row c2"><label class="field"><span>المقبوضات <em>Total Collection</em></span><input class="in ltr" name="debit" inputmode="decimal" value="${r?.debit || ""}" style="text-align:right" placeholder="المبلغ الداخل"></label>
      <label class="field"><span>المدفوعات <em>Total Payment</em></span><input class="in ltr" name="credit" inputmode="decimal" value="${r?.credit || ""}" style="text-align:right" placeholder="المبلغ الخارج"></label></div>
      <label class="chk" id="gfee"${r && (r.description === "عمولة تحويل" || r.debit) ? " hidden" : ""}><input type="checkbox" name="fee"> أضف سطر «عمولة تحويل» بعدها <input class="in ltr sm" name="fee_amt" inputmode="decimal" value="0.58" style="width:80px;text-align:right;display:inline-block"> ر.س</label>
      <details${r && (r.name || r.category || r.note || r.reason) ? " open" : ""}><summary class="muted" style="cursor:pointer;font-size:15px">تفاصيل إضافية (الاسم، النوع، ملاحظة)</summary>
      <label class="field"><span>الاسم</span><input class="in" name="name" data-sg="gl.name" autocomplete="off" maxlength="200" value="${esc(r?.name || "")}" placeholder="مثال: فهد الدوسري، أو بنك الراجحي"></label>
      <label class="field"><span>النوع <em>(يحدد هل هو إيراد أو مصروف أو أمانة)</em></span><select class="in" name="category"><option value="">بدون</option>${cats.map((c) => `<option${r?.category === c ? " selected" : ""}>${esc(c)}</option>`).join("")}</select></label>
      <label class="field"><span>الملاحظة</span><textarea class="in" name="note" rows="2" maxlength="1000">${esc(r?.note || "")}</textarea></label>
      <label class="field"><span>السبب</span><input class="in" name="reason" data-sg="gl.reason" autocomplete="off" maxlength="500" value="${esc(r?.reason || "")}"></label>
      </details>
      ${r?.voided ? `<label class="chk"><input type="checkbox" name="unvoid"> إرجاع القيد ضمن الرصيد (إلغاء علامة "ملغى")</label>` : ""}
      </fieldset>
      <div class="alert err" id="ge" hidden></div>
    </form>
    <footer><button class="btn" id="ggo" type="button">حفظ</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    let pt = false;
    $$("#gsrc input", d).forEach((b) => b.addEventListener("change", () => {
      pt = b.checked && b.value === "pt";
      $("#gpart", d).hidden = $("#gpart", d).disabled = !pt; $("#gco", d).hidden = $("#gco", d).disabled = pt; $("#ggo", d).disabled = pt && !act.length;
    }));
    $("#ggo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, v = Object.fromEntries(new FormData($("#gf", d))), ge = $("#ge", d);
      if (pt) {
        const { err, file, row } = readClaim($("#gf", d));
        if (err) { ge.textContent = err; ge.hidden = false; return; }
        busy(B, true);
        const st = reviewStatus();
        try { await store.partners.addClaim({ ...row, status: st }, file); dlg.close(); toast(savedMsg(st)); location.hash = "#gl-partners"; }
        catch (x) { ge.textContent = errText(x); ge.hidden = false; busy(B, false); }
        return;
      }
      const debit = r2(Math.abs(num(v.debit))), credit = r2(Math.abs(num(v.credit)));
      const p = !v.entry_date ? "اختر التاريخ" : !(debit || credit) ? "اكتب المبلغ في المقبوضات أو المدفوعات" : debit && credit ? "الحركة الواحدة إما مقبوضات أو مدفوعات، مو الاثنين" : !(v.name.trim() || v.description.trim()) ? "اكتب البيان" : null;
      if (p) { ge.textContent = p; ge.hidden = false; return; }
      const row = { entry_date: v.entry_date, ref: v.ref.trim() || null, name: v.name.trim() || null, description: v.description.trim() || null, debit, credit,
        category: v.category || null, note: v.note.trim() || null, reason: v.reason.trim() || null, ...(v.unvoid ? { voided: false, void_reason: null } : {}) };
      busy(B, true);
      const fee = v.fee ? r2(Math.abs(num(v.fee_amt))) : 0;
      try {
        if (r) {
          await store.gl.update(r.id, row);
          if (fee) {
            // سطر العمولة المنسي: يُضاف ثم يُنقل ليكون مباشرة بعد الحركة نفسها في نفس اليوم
            const f = await store.gl.insert({ entry_date: v.entry_date, description: "عمولة تحويل", debit: 0, credit: fee, ref: row.ref });
            const after = rows.filter((x) => x.id !== r.id && x.entry_date === v.entry_date && Number(x.seq) > Number(r.seq)).sort((a, b) => Number(a.seq) - Number(b.seq));
            if (v.entry_date === r.entry_date && after.length && f?.seq != null) {
              // نعيد توزيع نفس الأرقام التسلسلية مرتبة: الحركة، ثم العمولة، ثم ما بعدها
              const order = [r, f, ...after], seqs = order.map((x) => Number(x.seq)).sort((a, b) => a - b);
              for (let i = 0; i < order.length; i++) if (Number(order[i].seq) !== seqs[i]) await store.gl.update(order[i].id, { seq: seqs[i] });
            }
          }
        }
        else { await store.gl.insert(row); if (fee) await store.gl.insert({ entry_date: v.entry_date, description: "عمولة تحويل", debit: 0, credit: fee, ref: row.ref }); }
        dlg.close(); toast("تم الحفظ"); reload();
      }
      catch (x) { ge.textContent = errText(x); ge.hidden = false; busy(B, false); }
    });
  });
  dlg.style.maxWidth = "620px"; dlg.addEventListener("close", () => (dlg.style.maxWidth = ""), { once: true });
}

/* ---------- الاستيراد ---------- */
// t: نوع العمود المطلوب (amount رقم، text نص، date تاريخ). الترتيب مهم: الأعمدة الرقمية تُحجز أولاً
const FIELDS = [
  ["entry_date", "التاريخ", /تاريخ|date|day/i, "date"],
  ["debit", "المقبوضات (Total Collection)", /total\s*collection|مدين|debit|وارد|إيداع|ايداع|إيراد|ايراد|تحصيل|مقبوض|قبض|collection|income|receipts?$|received|deposit|cash\s*in|money\s*in|^in$/i, "amount"],
  ["credit", "المدفوعات (Total Payment)", /total\s*payments?|^payments?$|دائن|credit|صادر|سحب|مصروف|مصاريف|مدفوع|صرف|expense|expenditure|^payments?$|paid|withdraw|cash\s*out|money\s*out|^out$/i, "amount"],
  ["amount", "مبلغ واحد (موجب داخل، سالب خارج)", /^المبلغ$|^مبلغ$|^amount$|^value$/i, "amount"],
  ["balance", "الرصيد Balance (للمطابقة فقط)", /رصيد|balance/i, "amount"],
  ["ref", "مرجع الدفع (Payment Reference)", /payment\s*refe?r[ae]nce|مرجع|رقم السند|رقم العملية|ref|voucher|invoice/i, "text"],
  ["description", "البيان (Expenses)", /^expenses?$|بيان|وصف|تفاصيل|description|details|particulars|narration|memo|expense|مصروف|مصاريف/i, "text"],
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
// Excel أحياناً يقرأ التاريخ المكتوب يوم/شهر كأنه شهر/يوم (1/5 يصير 5 يناير بدل 1 مايو).
// إذا الملف يكتب تواريخه نصاً بصيغة يوم/شهر، فالخلايا اللي صارت تاريخاً حقيقياً واليوم فيها ≤ 12
// تُقلب، ونختار القراءة اللي تناسب ترتيب الحركات بين الصف اللي قبلها واللي بعدها.
function fixDates(cells) {
  const out = cells.map((c) => ({ iso: toISO(c), real: c instanceof Date || typeof c === "number" }));
  const txt = cells.filter((c) => typeof c === "string" && /^\s*\d{1,2}[-/.]\d{1,2}[-/.]\d{4}/.test(c));
  const dmy = txt.some((c) => Number(c.trim().split(/[-/.]/)[0]) > 12);
  if (!dmy) return out;
  const sw = (iso) => { const [y, m, d] = iso.split("-"); return Number(d) <= 12 && d !== m ? `${y}-${d}-${m}` : null; };
  const anchor = (i, dir) => { for (let j = i + dir; j >= 0 && j < out.length; j += dir) if (out[j].iso && !out[j].real) return out[j].iso; return null; };
  out.forEach((o, i) => {
    if (!o.real || !o.iso) return;
    const alt = sw(o.iso); if (!alt) return;
    const lo = anchor(i, -1), hi = anchor(i, 1);
    const fits = (x) => (!lo || x >= lo) && (!hi || x <= hi);
    if (fits(alt) || !fits(o.iso)) { o.iso = alt; o.swapped = true; }
  });
  return out;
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
      <p class="muted" style="margin:0;font-size:15px">ارفع ملف ‎.xlsx‎ (أو ‎.csv‎). بعدها تختار أي عمود هو التاريخ ومدين ودائن والاسم...، وتشوف معاينة قبل الحفظ. الحركات الموجودة مسبقاً في الدفتر (نفس التاريخ والمبلغ والبيان) تُتخطى تلقائياً.</p>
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
        const ok = (i) => !used.has(i) && re.test(String(H[i] ?? "").trim()) && (t === "date" ? true : t === "amount" ? kind[i] === "num" || kind[i] === "mixed" : kind[i] !== "num");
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
      if (clash) { parsed = []; $("#iprev", d).innerHTML = `<div class="alert err" style="font-size:15px">${clash}</div>`; $("#igo", d).disabled = true; return; }
      const H = data[hdr] || [];
      const seen = new Set(existing.map((g) => `${g.entry_date}|${r2(g.debit)}|${r2(g.credit)}|${(g.description || g.name || "").trim()}`));
      let bad = 0, dup = 0, swapped = 0;
      parsed = [];
      const body = data.slice(hdr + 1).filter((r) => r.some((c) => String(c).trim()));
      const dates = fixDates(body.map((r) => get(r, "entry_date")));
      body.forEach((r, i) => { r._d = dates[i].iso; if (dates[i].swapped) swapped++; });
      for (const r of body) {
        const date = r._d;
        // خلية نصية في عمود مبلغ (عمود مختلط): تُعامل بياناً لا مبلغاً
        const txt = [];
        const amt = (k) => { const c = get(r, k); if (blank(c)) return 0; if (isNum(c)) return num(c); txt.push(String(c).trim()); return 0; };
        let debit = amt("debit"), credit = amt("credit");
        if (col.amount >= 0) { const a = amt("amount"); if (a > 0) debit = a; else credit = -a; }
        if (debit < 0) { credit += -debit; debit = 0; } if (credit < 0) { debit += -credit; credit = 0; }
        debit = r2(debit); credit = r2(credit);
        if (!date || !(debit || credit)) { bad++; continue; }
        const g = { entry_date: date, ref: blank(get(r, "ref")) ? null : String(get(r, "ref")).trim().slice(0, 60), name: String(get(r, "name") || "").trim().slice(0, 200) || null,
          description: (blank(get(r, "description")) ? txt.join(" · ") : String(get(r, "description")).trim()).slice(0, 500) || null, note: String(get(r, "note") || "").trim().slice(0, 1000) || null,
          reason: String(get(r, "reason") || "").trim().slice(0, 500) || null, category: String(get(r, "category") || "").trim().slice(0, 60) || null, debit, credit,
          extra: { cols: Object.fromEntries(H.map((h, i) => [String(h || `عمود ${i + 1}`), r[i] instanceof Date ? (i === col.entry_date ? date : toISO(r[i])) : r[i]]).filter(([, v]) => v !== "" && v != null)) } };
        const key = `${g.entry_date}|${debit}|${credit}|${(g.description || g.name || "").trim()}`;
        // المكرر يُتخطى فقط إذا كان موجوداً في الدفتر قبل الاستيراد؛ تكرار نفس الحركة داخل الملف حقيقي (مثل دفعتين بنفس المبلغ واليوم)
        if (seen.has(key)) { dup++; continue; }
        parsed.push(g);
        if (col.balance >= 0 && !blank(get(r, "balance"))) g._bal = num(get(r, "balance"));
      }
      // مطابقة الرصيد مع عمود الرصيد في الملف: يكشف صفوفاً لم تُقرأ أو أعمدة مربوطة خطأ
      let balNote = "";
      if (col.balance >= 0 && parsed.length) {
        const ordered = [...parsed];
        let run = ordered[0]._bal != null ? r2(ordered[0]._bal - ordered[0].debit + ordered[0].credit) : 0, miss = 0;
        ordered.forEach((g) => { run = r2(run + g.debit - g.credit); if (g._bal != null && Math.abs(run - g._bal) > 0.05) { miss++; run = g._bal; } });
        balNote = miss ? `<div class="alert warn" style="font-size:14.5px">رصيد ${miss} صف لا يطابق عمود الرصيد في الملف. غالباً فيه صفوف لم تُقرأ (مثل مصروفات في عمود آخر) أو عمود مربوط خطأ. راجع الربط قبل الاستيراد.</div>`
          : '<div class="alert ok" style="font-size:14.5px">الرصيد يطابق عمود الرصيد في الملف في كل الصفوف.</div>';
      }
      parsed.forEach((g) => delete g._bal);
      const tD = r2(parsed.reduce((a, g) => a + g.debit, 0)), tC = r2(parsed.reduce((a, g) => a + g.credit, 0));
      const dts = parsed.map((g) => g.entry_date).sort();
      const swNote = swapped ? `<div class="alert" style="font-size:14.5px">صححت ${swapped} تاريخ قلبها Excel (اليوم مكان الشهر)، مثل 1/5 انقرأت 5 يناير وهي 1 مايو. التصحيح حسب ترتيب الحركات في الملف.</div>` : "";
      $("#iprev", d).innerHTML = swNote + balNote + `<div class="alert ${parsed.length ? "" : "err"}" style="font-size:15px"><b>${parsed.length}</b> قيد جاهز للاستيراد${dts.length ? ` من ${fmtDate(dts[0])} إلى ${fmtDate(dts.at(-1))}` : ""} · المقبوضات <b class="ltr">${sar(tD)}</b> · المدفوعات <b class="ltr">${sar(tC)}</b> · الرصيد <b class="ltr">${sar(r2(tD - tC))}</b>${dup ? ` · ${dup} مكرر سيُتخطى` : ""}${bad ? ` · ${bad} صف بدون تاريخ أو مبلغ سيُتخطى` : ""}</div>
        ${parsed.length ? `<div class="scroll" style="max-height:260px"><table class="t"><thead><tr><th>التاريخ</th><th>البيان</th><th class="amt">المقبوضات</th><th class="amt">المدفوعات</th></tr></thead><tbody>
        ${parsed.slice(0, 12).map((g) => `<tr><td class="num">${fmtDate(g.entry_date)}</td><td>${esc(g.description || g.name || "")}</td><td class="amt ltr">${g.debit ? sar(g.debit) : ""}</td><td class="amt ltr">${g.credit ? sar(g.credit) : ""}</td></tr>`).join("")}
        </tbody></table></div>${parsed.length > 12 ? `<p class="muted" style="font-size:13.5px;margin:4px 0 0">أول ١٢ قيداً للمعاينة فقط.</p>` : ""}` : ""}`;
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
    ${rows.length ? `<div class="scroll"><table class="t"><thead><tr><th>التاريخ</th><th>الملف</th><th class="amt">حركات</th><th class="amt">المقبوضات</th><th class="amt">المدفوعات</th><th></th></tr></thead><tbody>
    ${rows.map((x) => `<tr data-b="${esc(x.batch)}"><td class="num">${fmtDate(x.batch.slice(0, 10))}</td><td>${x.file_name ? esc(x.file_name) : `<span class="muted">${x.legacy ? "قبل حفظ الملفات الأصلية" : "بدون ملف"}</span>`}</td>
      <td class="amt num">${x.cur?.live ?? 0}</td><td class="amt ltr">${sar(x.cur?.d || 0)}</td><td class="amt ltr">${sar(x.cur?.c || 0)}</td>
      <td class="acts">${x.file_path && edit ? `<button class="btn sec sm" data-dl>${icon("dl")}الملف الأصلي</button>` : ""}${!x.file_path && !x.legacy && edit ? '<button class="btn sec sm" data-att>إرفاق الملف الأصلي</button>' : ""}${edit && x.cur?.n ? '<button class="btn ghost sm" data-delb>حذف القيود</button>' : ""}</td></tr>`).join("")}
    </tbody></table></div>` : '<div class="empty">لا يوجد استيراد بعد</div>'}
    <p class="muted" style="font-size:14px;margin:0">من الآن يُحفظ ملف Excel الأصلي مع كل استيراد كما هو. حذف القيود يُرجع الدفتر كما كان قبل الاستيراد، وكل قيد يُنقل إلى سلة المحذوفات.</p>
    </div><footer><button class="btn sec" data-close type="button">إغلاق</button></footer>`, (d) => {
    const of = (b) => rows.find((x) => x.batch === b.closest("tr").dataset.b);
    $$("[data-dl]", d).forEach((b) => b.addEventListener("click", async () => { try { const u = await store.gl.importUrl(of(b)); if (u) window.open(u, "_blank", "noopener"); else toast("الملف غير متاح في هذا العرض"); } catch (x) { toast(errText(x), true); } }));
    $$("[data-att]", d).forEach((b) => b.addEventListener("click", () => {
      const x = of(b), inp = Object.assign(document.createElement("input"), { type: "file", accept: ".xlsx,.csv" });
      inp.addEventListener("change", async () => {
        const f = inp.files[0]; if (!f) return;
        if (f.size > 10 * 1024 * 1024) return toast("الملف أكبر من 10MB", true);
        busy(b, true);
        try { await store.gl.attachFile(x.batch, f); toast("أُرفق الملف الأصلي"); dlg.close(); importsDialog(list, edit); } catch (e) { toast(errText(e), true); busy(b, false); }
      });
      inp.click();
    }));
    $$("[data-delb]", d).forEach((b) => b.addEventListener("click", () => { const x = of(b); deleteItemDialog("gl_entries", null, `${x.cur.n} قيد من استيراد ${fmtDate(x.batch.slice(0, 10))}`, () => dispatchEvent(new HashChangeEvent("hashchange")), (r) => store.gl.deleteBatch(x.batch, r.code, r.text)); }));
  });
  dlg.style.maxWidth = "760px"; dlg.addEventListener("close", () => (dlg.style.maxWidth = ""), { once: true });
}

/* ---------- التصدير: نفس ترتيب أعمدة ملف المدير المالي ---------- */
async function exportXlsx(rows, from, to, withVoid) {
  const { writeExcel } = await XL();
  const live = rows.filter((r) => !r.voided);
  let bal = r2(live.filter((r) => r.entry_date < from).reduce((a, r) => a + r.debit - r.credit, 0));
  const H = (h) => ({ value: h, fontWeight: "bold", backgroundColor: "#EFE6DA" });
  const head = ["Total Collection", "Total Payment", "Date", "Expenses", "Payment Reference", "Balance", "الاسم", "النوع", "ملاحظة", "الحالة"].map(H);
  const D = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
  const N = (v) => ({ type: Number, value: v, format: "#,##0.00" });
  const body = [];
  if (bal) body.push([null, null, null, { value: `رصيد افتتاحي قبل ${from}` }, null, N(bal), null, null, null, null]);
  let tD = 0, tC = 0;
  rows.filter((r) => r.entry_date >= from && r.entry_date <= to && (withVoid || !r.voided)).forEach((r) => {
    if (!r.voided) { bal = r2(bal + r.debit - r.credit); tD += r.debit; tC += r.credit; }
    body.push([
      r.debit ? N(r.debit) : null, r.credit ? N(r.credit) : null, { type: Date, value: D(r.entry_date), format: "dd/mm/yyyy" },
      { value: r.description || r.name || "" }, { value: blank(r.ref) ? "N/A" : r.ref }, N(bal),
      { value: r.description ? r.name || "" : "" }, { value: r.cls ? CLASSES[r.cls] : r.category || "" }, { value: [r.note, r.reason].filter(Boolean).join(" · ") },
      { value: r.voided ? `ملغى: ${r.void_reason || ""}` : "" },
    ]);
  });
  body.push([{ ...N(r2(tD)), fontWeight: "bold" }, { ...N(r2(tC)), fontWeight: "bold" }, null, { value: "المجموع", fontWeight: "bold" }, null, { ...N(bal), fontWeight: "bold" }, null, null, null, null]);
  const blob = await writeExcel([head, ...body], {
    sheet: "هجف", stickyRowsCount: 1, fontFamily: "Arial",
    columns: [{ width: 19 }, { width: 21 }, { width: 13 }, { width: 50 }, { width: 22 }, { width: 18 }, { width: 22 }, { width: 16 }, { width: 30 }, { width: 20 }],
  }).toBlob();
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `دفتر المدير المالي ${from} - ${to}.xlsx` });
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

export const glRoutes = { gl: viewGl, ...partnerRoutes };

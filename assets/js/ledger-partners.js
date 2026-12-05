// حسابات الشركاء (داخل دفتر المدير المالي):
// مصروف دفعه شريك من حسابه الخاص يُسجَّل مستحقاً له على الشركة، ولا ينقص رصيد الشركة.
// "تم التحويل" يُنزل في الدفتر سطر مدفوعات بنفس نوع المصروف فينقص رصيد الشركة.
// المصروف يُحسب في الربح مرة واحدة بتاريخ دفع الشريك، والتحويل سداد للدين لا مصروف جديد.
import { COMPANY } from "./config.js";
import { store, can, riyadhToday } from "./store.js";
import { $, $$, esc, view, dlg, toast, modal, busy, errText, fmtDate, setHead, icon } from "./ui.js";
import { sar } from "./tafqeet.js";
import { OUT_CATS } from "./accounting.js";
import { renderContract } from "./doc-contract.js";
import { pagesToPdf, downloadBlob } from "./pdf.js";
import { askPdf } from "./pdfopts.js";
import { fileThumb, bindThumbs, openPreview, previewOr } from "./preview.js";
const pcSpec = (c) => ({ key: "pc:" + c.file_path, get: () => store.partners.fileUrl(c), name: c.file_name || c.file_path, title: c.file_name || "الإيصال" });
const pcThumb = (c, size = "sm") => fileThumb({ ...pcSpec(c), size });

const r2 = (x) => Math.round(x * 100) / 100;
const num = (x) => Number(String(x ?? "").replace(/[,٬\s]/g, "").replace("٫", ".").replace(/[٠-٩]/g, (c) => "٠١٢٣٤٥٦٧٨٩".indexOf(c))) || 0;
const reload = () => dispatchEvent(new HashChangeEvent("hashchange"));
// أنواع المصروف اللي ممكن يدفعها الشريك عن الشركة (بدون مسحوبات الشريك وسداد القروض)
export const PARTNER_CATS = OUT_CATS.filter((c) => !["مسحوبات شريك", "سداد قرض"].includes(c));
const ST = { pending: ["بانتظار المراجعة", ""], open: ["معتمد · مستحق له", "cu"], settled: ["تم التحويل", "ok"], void: ["ملغى", "no"] };
const stOf = (c) => (c.status === "void" && c.reviewed_at && !c.settle_gl_id ? ["مرفوض", "no"] : ST[c.status]);
const counted = (c) => c.status === "open" || c.status === "settled";
// المراجع هو المدير المالي: أي مبلغ يسجّله غيره (حتى المدير العام) يدخل «بانتظار المراجعة»
let ME = null;
export const setMe = (m) => (ME = m);
export const reviewStatus = () => (ME?.role === "accountant" ? "open" : "pending");
export const savedMsg = (st) => (st === "pending" ? "أُرسل للمدير المالي للمراجعة والاعتماد" : "سُجّل المبلغ مستحقاً للشريك");

/** تنبيهات الرئيسية: مطالبات تحتاج مراجعة، ومستحقات معتمدة لم تُحوَّل */
export async function partnerActions(me) {
  if (!can(me, "ledger.private")) return [];
  const [partners, claims] = await Promise.all([store.partners.list(), store.partners.claims()]);
  const N = Object.fromEntries(partners.map((p) => [p.id, p.name]));
  const out = claims.filter((c) => c.status === "pending" && (me.role === "accountant" || c.created_by !== me.id))
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))
    .map((c) => ({ lv: "bad", href: "#gl-partners", text: `${N[c.partner_id] || "شريك"} رفع مطالبة بمبلغ ${sar(c.amount)} ر.س وتحتاج ${me.role === "accountant" ? "مراجعتك واعتمادك" : "اعتماد المدير المالي"}`,
      sub: `دفعها ${fmtDate(c.paid_on)}${c.note ? " · " + String(c.note).slice(0, 90) : ""}` }));
  const open = claims.filter((c) => c.status === "open");
  if (open.length && me.role === "accountant") {
    const by = {}; open.forEach((c) => (by[c.partner_id] = r2((by[c.partner_id] || 0) + Number(c.amount))));
    Object.entries(by).forEach(([pid, amt]) => out.push({ lv: "warn", href: "#gl-partners", text: `مستحق للشريك ${N[pid] || ""} ${sar(amt)} ر.س معتمد ولم يُحوَّل له`, sub: "بعد التحويل اضغط «تم التحويل»" }));
  }
  return out;
}

export const glTabs = (cur, due) => `<div class="tabs">${[["gl", "الحركات"], ["gl-partners", `حسابات الشركاء${due ? ` <small class="muted">(${sar(due)})</small>` : ""}`]]
  .map(([h, l]) => `<a href="#${h}"${h === cur ? ' aria-current="page"' : ""}>${l}</a>`).join("")}</div>`;

/** ملخص كل شريك: دفع، تم تحويله له، الباقي له */
export function partnerTotals(partners, claims) {
  const by = Object.fromEntries(partners.map((p) => [p.id, { p, paid: 0, settled: 0, due: 0, n: 0, pend: 0 }]));
  claims.forEach((c) => {
    const t = by[c.partner_id]; if (!t) return;
    if (c.status === "pending") { t.pend++; t.n++; return; }
    if (!counted(c)) return;
    const a = Number(c.amount || 0);
    t.paid = r2(t.paid + a); t.n++;
    if (c.status === "settled") t.settled = r2(t.settled + a); else t.due = r2(t.due + a);
  });
  return by;
}
export async function partnerDue() {
  const c = await store.partners.claims().catch(() => []);
  return r2(c.filter((x) => x.status === "open").reduce((a, x) => a + Number(x.amount || 0), 0));
}

/* ------------------------------------------------------------------ */
async function viewPartners(me) {
  setMe(me);
  const edit = can(me, "ledger.private");
  if (!edit && !can(me, "ledger.view")) return (location.hash = "#home");
  setHead("دفتر المدير المالي", edit ? "حسابات الشركاء" : "حسابات الشركاء · اطلاع فقط",
    edit ? `<button class="btn" id="add">${icon("plus")}مبلغ دفعه شريك</button> <button class="btn sec" id="mgr">الشركاء</button>` : "");
  const [partners, claims] = await Promise.all([store.partners.list(), store.partners.claims()]);
  const P = Object.fromEntries(partners.map((p) => [p.id, p]));
  const T = partnerTotals(partners, claims);
  const all = Object.values(T), tot = (k) => r2(all.reduce((a, t) => a + t[k], 0));
  const shown = partners.filter((p) => p.active || T[p.id].n);
  view.innerHTML = `${glTabs("gl-partners", tot("due"))}
    ${edit ? "" : '<div class="alert" style="margin-bottom:14px;font-size:15px">اطلاع فقط. التسجيل والتحويل للمدير المالي.</div>'}
    <div class="stats">
      <div class="stat"><span>دفعه الشركاء من حساباتهم</span><b>${sar(tot("paid"))}<small>ر.س</small></b></div>
      <div class="stat"><span>تم تحويله لهم</span><b>${sar(tot("settled"))}<small>ر.س</small></b></div>
      <div class="stat"><span>الباقي لهم على الشركة</span><b class="${tot("due") > 0 ? "neg" : ""}">${sar(tot("due"))}<small>ر.س</small></b></div>
      <div class="stat"><span>بانتظار المراجعة</span><b>${claims.filter((c) => c.status === "pending").length}<small>مطالبة</small></b></div>
    </div>
    ${(() => { const pend = claims.filter((c) => c.status === "pending").sort((a, b) => a.created_at.localeCompare(b.created_at)); return pend.length ? `<section class="panel" style="margin-bottom:20px"><header><h2>مطالبات بانتظار المراجعة</h2><div class="sp"></div><span class="muted" style="font-size:14px">رفعها الشركاء بأنفسهم، ولا تدخل الحسابات قبل الاعتماد</span></header>
      <div class="scroll"><table class="t"><thead><tr><th>تاريخ الدفع</th><th>الشريك</th><th class="amt">المبلغ</th><th>الملاحظة</th><th>المرفق</th><th></th></tr></thead><tbody>
      ${pend.map((c) => `<tr data-id="${c.id}"><td class="num">${fmtDate(c.paid_on)}</td><td>${esc(P[c.partner_id]?.name || "")}</td><td class="amt ltr">${sar(c.amount)}</td>
        <td style="max-width:320px;font-size:14.5px;white-space:pre-wrap">${esc(c.note || c.description || "")}</td><td>${c.file_path ? pcThumb(c) : '<span class="muted">—</span>'}</td>
        <td class="acts">${edit ? '<button class="btn sm" data-rev>مراجعة واعتماد</button><button class="btn ghost sm" data-rej>رفض</button>' : ""}</td></tr>`).join("")}
      </tbody></table></div></section>` : ""; })()}
    ${!shown.length ? `<section class="panel"><div class="empty"><b>لم تُضف أسماء الشركاء بعد</b>${edit ? 'اضغط «الشركاء» وأضف كل شريك مرة واحدة، بعدها سجّل أي مبلغ دفعه من حسابه.' : ""}</div></section>` :
    `<div class="pcards">${shown.map((p) => { const t = T[p.id]; return `<section class="panel pcard" data-p="${p.id}">
      <header><h2>${esc(p.name)}${p.active ? "" : ' <span class="tag">موقوف</span>'}</h2></header>
      <div class="pc-nums"><div><span>دفع من حسابه</span><b class="ltr">${sar(t.paid)}</b></div><div><span>تم تحويله له</span><b class="ltr">${sar(t.settled)}</b></div>
      <div class="due"><span>الباقي له</span><b class="ltr">${sar(t.due)}</b></div></div>
      <div class="pc-acts">${edit && t.due > 0 ? `<button class="btn sm" data-settle>تم التحويل</button>` : ""}<button class="btn sec sm" data-show>عرض الكشف</button><button class="btn sec sm" data-pdf>${icon("dl")}كشف PDF</button></div>
    </section>`; }).join("")}</div>`}
    <div class="tools" style="margin-top:20px">
      <select class="in" id="fp"><option value="">كل الشركاء</option>${partners.map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join("")}</select>
      <select class="in" id="fs"><option value="">كل الحالات</option>${Object.entries(ST).map(([k, [l]]) => `<option value="${k}">${l}</option>`).join("")}</select>
      <input class="in" id="q" type="search" placeholder="بحث في البيان أو رقم الإيصال">
    </div>
    <section class="panel" id="list"></section>
    <p class="muted" style="font-size:14px;margin-top:12px">المبلغ اللي يدفعه الشريك من حسابه يُحسب <b>مصروفاً على الشركة بنوعه</b> بتاريخ دفعه، ويبقى <b>مستحقاً للشريك</b> بدون ما ينقص رصيد الشركة. لما يحوّل المدير المالي المبلغ للشريك ويضغط <b>«تم التحويل»</b>، ينزل في الحركات سطر مدفوعات بنفس النوع وينقص رصيد الشركة. المصروف ما يتكرر في الربح والزكاة، لأن التحويل سداد للمستحق وليس مصروفاً جديداً. الباقي للشركاء يظهر تلقائياً في خانة «جاري الشريك الدائن» بصفحة الزكاة.</p>`;
  const draw = () => {
    const fp = $("#fp").value, fs = $("#fs").value, q = $("#q").value.trim();
    const f = claims.filter((c) => (!fp || c.partner_id === fp) && (fs ? c.status === fs : true) && (!q || [c.description, c.ref, c.note, c.category].join(" ").includes(q)))
      .sort((a, b) => b.paid_on.localeCompare(a.paid_on) || String(b.created_at).localeCompare(String(a.created_at)));
    $("#list").innerHTML = !f.length ? `<div class="empty"><b>لا توجد مبالغ</b>${edit ? "سجّل أي مصروف دفعه شريك من حسابه الخاص من زر «مبلغ دفعه شريك»." : ""}</div>` :
      `<div class="scroll"><table class="t"><thead><tr><th>تاريخ الدفع</th><th>الشريك</th><th>البيان</th><th class="hide-m">الإيصال</th><th class="amt">المبلغ</th><th>الحالة</th><th></th></tr></thead><tbody>
      ${f.map((c) => `<tr data-id="${c.id}" class="${c.status === "void" ? "void" : ""}"><td class="num" style="white-space:nowrap">${fmtDate(c.paid_on)}</td><td>${esc(P[c.partner_id]?.name || "")}</td>
        <td><b style="font-weight:600">${esc(c.category || "لم يُحدد النوع")}</b>${c.description ? `<br><small class="muted">${esc(c.description)}</small>` : ""}${c.note ? `<br><small class="muted">ملاحظة: ${esc(c.note)}</small>` : ""}${c.void_reason ? `<br><small class="muted">سبب الإلغاء: ${esc(c.void_reason)}</small>` : ""}</td>
        <td class="hide-m">${c.ref ? `<span class="ltr">${esc(c.ref)}</span>` : ""}${c.file_path ? `${c.ref ? "<br>" : ""}${pcThumb(c)}` : c.ref ? "" : '<span class="muted">—</span>'}</td>
        <td class="amt ltr">${sar(c.amount)}</td>
        <td><span class="tag ${stOf(c)[1]}">${stOf(c)[0]}</span>${c.status === "settled" ? `<br><small class="muted">${fmtDate(c.settled_on)}${c.settle_ref ? ` · <span class="ltr">${esc(c.settle_ref)}</span>` : ""}</small>` : ""}</td>
        <td class="acts">${edit && c.status === "pending" ? '<button class="btn ghost sm" data-rev>مراجعة</button><button class="btn ghost sm" data-rej>رفض</button>' : ""}${edit && c.status === "open" ? '<button class="btn ghost sm" data-ed>تعديل</button><button class="btn ghost sm" data-void>إلغاء</button>' : ""}${edit && c.status === "settled" ? '<button class="btn ghost sm" data-unset>تراجع عن التحويل</button>' : ""}</td></tr>`).join("")}
      </tbody></table></div>`;
    const of = (b) => claims.find((c) => c.id === b.closest("tr").dataset.id);
    $$("[data-rev]", view).forEach((b) => b.addEventListener("click", () => reviewDialog(partners, of(b))));
    $$("[data-rej]", view).forEach((b) => b.addEventListener("click", () => voidDialog(of(b), true)));
    bindThumbs(view);
    $$("[data-ed]", view).forEach((b) => b.addEventListener("click", () => claimDialog(partners, of(b))));
    $$("[data-void]", view).forEach((b) => b.addEventListener("click", () => voidDialog(of(b))));
    $$("[data-unset]", view).forEach((b) => b.addEventListener("click", () => unsettleDialog(of(b), P)));
  };
  ["fp", "fs", "q"].forEach((id) => $("#" + id).addEventListener("input", draw));
  $$("[data-show]", view).forEach((b) => b.addEventListener("click", () => { $("#fp").value = b.closest("[data-p]").dataset.p; $("#fs").value = ""; draw(); $("#list").scrollIntoView({ behavior: "smooth" }); }));
  $$("[data-settle]", view).forEach((b) => b.addEventListener("click", () => settleDialog(P[b.closest("[data-p]").dataset.p], claims)));
  $$("[data-pdf]", view).forEach((b) => b.addEventListener("click", async () => {
    const p = P[b.closest("[data-p]").dataset.p], op = await askPdf({ title: `كشف حساب الشريك ${p.name}` }); if (!op) return;
    busy(b, true, "جارٍ الإعداد");
    try {
      const pages = await renderContract(...statementDoc(p, claims.filter((c) => c.partner_id === p.id), riyadhToday()), op);
      downloadBlob(await pagesToPdf(pages, { ref: `Partner ${p.name}`, title: `كشف حساب الشريك ${p.name}` }), `${op.draft ? "مسودة " : ""}كشف حساب الشريك ${p.name} ${riyadhToday()}.pdf`);
    } catch (x) { toast(errText(x), true); } finally { busy(b, false); }
  }));
  $("#add")?.addEventListener("click", () => partners.some((p) => p.active) ? claimDialog(partners) : partnersDialog(partners));
  $("#mgr")?.addEventListener("click", () => partnersDialog(partners));
  draw();
}

/* ---------- تسجيل مبلغ دفعه شريك (يُستدعى أيضاً من «حركة جديدة» في الدفتر) ---------- */
export function claimFields(partners, c, pre = {}) {
  const cats = [...new Set([...PARTNER_CATS, ...(c?.category ? [c.category] : [])])];
  return `<div class="row c2"><label class="field"><span>الشريك</span><select class="in" name="partner_id">${partners.filter((p) => p.active || p.id === c?.partner_id).map((p) => `<option value="${p.id}"${c?.partner_id === p.id ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
      <label class="field"><span>نوع المصروف <em>(يُحسب على الشركة بهذا النوع)</em></span><select class="in" name="category">${cats.map((x) => `<option${(c?.category || pre.category) === x ? " selected" : ""}>${esc(x)}</option>`).join("")}</select></label></div>
    <div class="row c2"><label class="field"><span>تاريخ الدفع</span><input class="in ltr" type="date" name="paid_on" value="${esc(c?.paid_on || pre.date || riyadhToday())}" style="text-align:right"></label>
      <label class="field"><span>المبلغ (ر.س)</span><input class="in ltr" name="amount" inputmode="decimal" value="${c?.amount ?? pre.amount ?? ""}" style="text-align:right"></label></div>
    <label class="field"><span>البيان</span><input class="in" name="description" data-sg="gl.desc" autocomplete="off" maxlength="500" value="${esc(c?.description ?? pre.description ?? "")}" placeholder="مثال: رسوم تجديد السجل التجاري"></label>
    <div class="row c2"><label class="field"><span>رقم الإيصال أو الفاتورة <em>(اختياري)</em></span><input class="in ltr" name="ref" maxlength="60" value="${esc(c?.ref ?? pre.ref ?? "")}" style="text-align:right"></label>
      <label class="field"><span>صورة الإيصال <em>(اختياري، PDF أو صورة)</em></span>${c?.file_path ? `<small class="muted" style="display:block;padding:10px 0">مرفق: ${esc(c.file_name || "إيصال")}</small>` : '<input class="in" type="file" name="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,image/*,application/pdf">'}</label></div>
    <label class="field"><span>ملاحظة <em>(اختياري)</em></span><textarea class="in" name="note" rows="2" maxlength="1000">${esc(c?.note ?? pre.note ?? "")}</textarea></label>`;
}
export function readClaim(f) {
  const v = Object.fromEntries(new FormData(f)), amount = r2(Math.abs(num(v.amount))), file = f.file?.files?.[0] || null;
  const err = !v.partner_id ? "اختر الشريك" : !v.paid_on ? "اختر تاريخ الدفع" : !(amount > 0) ? "اكتب المبلغ" : !v.category ? "اختر نوع المصروف"
    : file && file.size > 10 * 1024 * 1024 ? "الإيصال أكبر من 10MB" : null;
  return { err, file, row: { partner_id: v.partner_id, paid_on: v.paid_on, amount, category: v.category, description: v.description.trim() || null, ref: v.ref.trim() || null, note: v.note.trim() || null } };
}
function claimDialog(partners, c) {
  modal(`<header><h3>${c ? "تعديل مبلغ دفعه شريك" : "مبلغ دفعه شريك من حسابه"}</h3></header>
    <form class="db" id="cf" novalidate>
      <div class="alert" style="font-size:14.5px">يُسجَّل مستحقاً للشريك على الشركة، ولا ينقص رصيد الشركة حتى تضغط «تم التحويل».</div>
      ${claimFields(partners, c)}
      <div class="alert err" id="ce" hidden></div>
    </form>
    <footer><button class="btn" id="cgo" type="button">حفظ</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    $("#cgo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, ce = $("#ce", d), { err, file, row } = readClaim($("#cf", d));
      if (err) { ce.textContent = err; ce.hidden = false; return; }
      busy(B, true);
      const st = reviewStatus();
      try { if (c) await store.partners.updateClaim(c.id, row, file); else await store.partners.addClaim({ ...row, status: st }, file); dlg.close(); toast(c ? "حُفظ" : savedMsg(st)); reload(); }
      catch (x) { ce.textContent = errText(x); ce.hidden = false; busy(B, false); }
    });
  });
  dlg.style.maxWidth = "640px"; dlg.addEventListener("close", () => (dlg.style.maxWidth = ""), { once: true });
}

/* ---------- تم التحويل: بضغطة يُسجَّل في الدفتر وينقص رصيد الشركة ---------- */
// التحويل يغطي المبالغ من الأقدم للأحدث، وآخر مبلغ ممكن يتغطى جزء منه
export function allocate(open, amount) {
  let rem = r2(amount); const out = [];
  for (const c of open) { if (rem <= 0) break; const part = r2(Math.min(rem, Number(c.amount))); out.push({ c, part, partial: part < Number(c.amount) }); rem = r2(rem - part); }
  return out;
}
// اقتراحات عمولة التحويل: الشائعة + ما استُخدم قبل في الدفتر (الأكثر تكراراً)
export const FEE_DEFAULTS = [0.58, 1.15];
export async function feeChoices() {
  const gl = await store.gl.list().catch(() => []), n = {};
  gl.filter((g) => !g.voided && String(g.description || "").trim() === "عمولة تحويل" && Number(g.credit) > 0).forEach((g) => { const k = r2(Number(g.credit)); n[k] = (n[k] || 0) + 1; });
  const used = Object.entries(n).sort((a, b) => b[1] - a[1]).map(([k]) => Number(k));
  return [...new Set([...FEE_DEFAULTS, ...used])].slice(0, 6);
}

function settleDialog(p, claims) {
  const open = claims.filter((c) => c.partner_id === p.id && c.status === "open").sort((a, b) => a.paid_on.localeCompare(b.paid_on) || String(a.created_at).localeCompare(String(b.created_at)));
  modal(`<header><h3>تحويل المستحق للشريك ${esc(p.name)}</h3></header>
    <form class="db" id="sf" novalidate>
      <div class="field"><span>كم حوّلت له؟</span><div class="chips" id="smode">
        <label class="chip"><input type="radio" name="mode" value="full" checked>المبلغ كامل</label>
        <label class="chip"><input type="radio" name="mode" value="half">٥٠٪</label>
        <label class="chip"><input type="radio" name="mode" value="part">جزء من المبلغ</label></div></div>
      <label class="field" id="samtw" hidden><span>المبلغ المحوَّل (ر.س)</span><input class="in ltr" name="amt" inputmode="decimal" autocomplete="off" style="text-align:right" placeholder="مثال: 5000"></label>
      <details${open.length > 1 ? "" : " hidden"}><summary class="muted" style="cursor:pointer;font-size:14.5px">المبالغ المشمولة (${open.length})، والتحويل يغطيها من الأقدم</summary>
      <div class="scroll" style="max-height:260px"><table class="t"><thead><tr><th><input type="checkbox" id="sall" checked aria-label="الكل"></th><th>تاريخ الدفع</th><th>البيان</th><th class="amt">المبلغ</th></tr></thead><tbody>
      ${open.map((c) => `<tr><td><input type="checkbox" name="ids" value="${c.id}" checked></td><td class="num">${fmtDate(c.paid_on)}</td><td>${esc(c.category)}${c.description ? `<br><small class="muted">${esc(c.description)}</small>` : ""}</td><td class="amt ltr">${sar(c.amount)}</td></tr>`).join("")}
      </tbody></table></div></details>
      <div class="row c2"><label class="field"><span>تاريخ التحويل</span><input class="in ltr" type="date" name="date" value="${riyadhToday()}" style="text-align:right"></label>
      <label class="field"><span>مرجع الحوالة <em>(اختياري)</em></span><input class="in ltr" name="ref" maxlength="60" style="text-align:right" placeholder="رقم الحوالة البنكية"></label></div>
      <label class="chk"><input type="checkbox" name="fee"> أضف سطر «عمولة تحويل» بعدها</label>
      <div class="field" id="sfeew" hidden><div class="chips" id="sfees"></div>
        <input class="in ltr" name="fee_amt" inputmode="decimal" autocomplete="off" style="text-align:right;margin-top:8px" placeholder="أو اكتب مبلغ العمولة"></div>
      <div class="alert ok" id="stot" style="font-size:15px"></div>
      <div class="alert err" id="se" hidden></div>
    </form>
    <footer><button class="btn" id="sgo" type="button">تم التحويل</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    const f = $("#sf", d), boxes = $$("[name=ids]", d), se = $("#se", d);
    const fees = $("#sfees", d);
    const drawFees = (list) => (fees.innerHTML = list.map((v) => `<button type="button" class="chip" data-fee="${v}"><span class="ltr">${sar(v)}</span></button>`).join(""));
    drawFees(FEE_DEFAULTS); feeChoices().then(drawFees);
    fees.addEventListener("click", (e) => { const b = e.target.closest("[data-fee]"); if (!b) return; f.fee_amt.value = b.dataset.fee; calc(); });
    const calc = () => {
      const ids = boxes.filter((b) => b.checked).map((b) => b.value), sel = open.filter((c) => ids.includes(c.id));
      const tot = r2(sel.reduce((a, c) => a + Number(c.amount), 0)), mode = f.mode.value;
      $("#samtw", d).hidden = mode !== "part"; $("#sfeew", d).hidden = !f.fee.checked;
      const amt = mode === "full" ? tot : mode === "half" ? r2(tot / 2) : r2(Math.abs(num(f.amt.value)));
      const fee = f.fee.checked ? r2(Math.abs(num(f.fee_amt.value))) : 0;
      $$("[data-fee]", d).forEach((b) => b.classList.toggle("on", f.fee.checked && Number(b.dataset.fee) === fee));
      const lines = amt > 0 && amt <= tot ? allocate(sel, amt) : [];
      $("#stot", d).innerHTML = `المحوَّل الآن: <b class="ltr">${sar(amt)}</b> ر.س من <b class="ltr">${sar(tot)}</b> ر.س، ويبقى له <b class="ltr">${sar(r2(Math.max(tot - amt, 0)))}</b> ر.س`
        + (lines.length ? `<br><small>ينزل في الحركات: ${lines.map((l) => `${esc(l.c.category)} <span class="ltr">${sar(l.part)}</span>${l.partial ? " (جزء)" : ""}`).join("، ")}${fee ? `، ثم عمولة تحويل <span class="ltr">${sar(fee)}</span>` : ""}</small>` : "");
      return { ids, tot, amt, fee, mode };
    };
    $("#sall", d).addEventListener("change", (e) => { boxes.forEach((b) => (b.checked = e.target.checked)); calc(); });
    f.addEventListener("input", calc); f.addEventListener("change", calc); calc();
    $("#sgo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, v = calc();
      const p2 = !v.ids.length ? "اختر مبلغاً واحداً على الأقل" : !(v.amt > 0) ? "اكتب المبلغ المحوَّل" : v.amt > v.tot ? `المبلغ أكبر من المستحق (${sar(v.tot)} ر.س)`
        : !f.date.value ? "اختر تاريخ التحويل" : f.fee.checked && !(v.fee > 0) ? "اختر عمولة التحويل أو اكتبها" : null;
      if (p2) { se.textContent = p2; se.hidden = false; return; }
      busy(B, true);
      try {
        await store.partners.settle(v.ids, f.date.value, f.ref.value.trim(), { amount: v.mode === "full" ? null : v.amt, fee: v.fee });
        dlg.close(); toast(`سُجّل تحويل ${sar(v.amt)} ر.س${v.fee ? " وعمولته" : ""} في الحركات`); reload();
      } catch (x) { se.textContent = errText(x); se.hidden = false; busy(B, false); }
    });
  });
  dlg.style.maxWidth = "640px"; dlg.addEventListener("close", () => (dlg.style.maxWidth = ""), { once: true });
}

function voidDialog(c, reject = false) {
  modal(`<header><h3>${reject ? "رفض المطالبة" : "إلغاء المبلغ"}</h3></header>
    <form class="db" id="vf" novalidate><div class="alert warn">${reject ? "يشوف الشريك أنها مرفوضة مع السبب، ولا تدخل الحسابات." : "يبقى في السجل بعلامة «ملغى»، ولا يُحسب مصروفاً ولا مستحقاً للشريك."}</div>
      <p class="muted" style="margin:0">${esc(c.category || "")} ${sar(c.amount)} ر.س · ${fmtDate(c.paid_on)}</p>
      <label class="field"><span>${reject ? "سبب الرفض (يظهر للشريك)" : "سبب الإلغاء"}</span><input class="in" name="reason" data-sg="${reject ? "partner.reject" : "partner.void"}" autocomplete="off" maxlength="500" placeholder="${reject ? "مثال: المبلغ شخصي وليس للشركة" : "مثال: سُجّل مرتين"}"></label>
      <div class="alert err" id="ve" hidden></div></form>
    <footer><button class="btn danger" id="vgo" type="button">${reject ? "رفض" : "إلغاء المبلغ"}</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    $("#vgo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, reason = $("#vf", d).reason.value.trim(), ve = $("#ve", d);
      if (reason.length < 3) { ve.textContent = "اكتب سبب الإلغاء"; ve.hidden = false; return; }
      busy(B, true);
      try { await store.partners.updateClaim(c.id, { status: "void", void_reason: reason }); dlg.close(); toast(reject ? "رُفضت المطالبة" : "أُلغي المبلغ"); reload(); }
      catch (x) { ve.textContent = errText(x); ve.hidden = false; busy(B, false); }
    });
  });
}

function unsettleDialog(c, P) {
  modal(`<header><h3>تراجع عن التحويل</h3></header>
    <form class="db" id="uf" novalidate><div class="alert warn">سطر التحويل في الحركات يصير «ملغى» ويرجع لرصيد الشركة، والمبلغ يرجع مستحقاً للشريك ${esc(P[c.partner_id]?.name || "")}${c.split_from ? " ويرجع مع باقيه سطراً واحداً" : ""}. لو كان للتحويل عمولة، تُلغى لما تتراجع عن كل مبالغ نفس التحويل.</div>
      <p class="muted" style="margin:0">${esc(c.category)} · ${sar(c.amount)} ر.س · حُوّل ${fmtDate(c.settled_on)}</p>
      <label class="field"><span>السبب</span><input class="in" name="reason" data-sg="partner.undo" autocomplete="off" maxlength="400" placeholder="مثال: الحوالة لم تتم"></label>
      <div class="alert err" id="ue" hidden></div></form>
    <footer><button class="btn danger" id="ugo" type="button">تراجع</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    $("#ugo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, reason = $("#uf", d).reason.value.trim(), ue = $("#ue", d);
      if (reason.length < 3) { ue.textContent = "اكتب السبب"; ue.hidden = false; return; }
      busy(B, true);
      try { await store.partners.unsettle(c.id, reason); dlg.close(); toast("رجع المبلغ مستحقاً للشريك"); reload(); }
      catch (x) { ue.textContent = errText(x); ue.hidden = false; busy(B, false); }
    });
  });
}

/* ---------- قائمة الشركاء ---------- */
async function partnersDialog(partners) {
  const staff = await store.listStaff().catch(() => []);
  const free = staff.filter((s) => s.active !== false && !partners.some((p) => p.staff_id === s.id || p.name === s.full_name));
  modal(`<header><h3>الشركاء</h3></header>
    <div class="db">
      <p class="muted" style="margin:0;font-size:15px">أضف كل شريك مرة واحدة. الشريك اللي عليه مبالغ ما يُحذف، لكن تقدر توقفه فيختفي من القوائم.</p>
      ${partners.length ? `<table class="t"><thead><tr><th>الاسم</th><th>حساب الدخول <small class="muted">(يرفع منه مطالباته)</small></th><th></th></tr></thead><tbody>${partners.map((p) => `<tr data-id="${p.id}"><td><input class="in" value="${esc(p.name)}" maxlength="120" data-name></td>
        <td><select class="in" data-staff><option value="">— غير مربوط —</option>${staff.filter((st) => st.id === p.staff_id || !partners.some((x) => x.staff_id === st.id)).map((st) => `<option value="${st.id}"${st.id === p.staff_id ? " selected" : ""}>${esc(st.full_name)}</option>`).join("")}</select></td>
        <td class="acts"><button class="btn ghost sm" data-save>حفظ</button><button class="btn ghost sm" data-tog>${p.active ? "إيقاف" : "تفعيل"}</button></td></tr>`).join("")}</tbody></table>` : ""}
      <div class="row c2" style="align-items:end">
        ${free.length ? `<label class="field"><span>من الموظفين</span><select class="in" id="pst"><option value="">— اختر —</option>${free.map((s) => `<option value="${s.id}">${esc(s.full_name)}${s.job_title ? ` (${esc(s.job_title)})` : ""}</option>`).join("")}</select></label>` : ""}
        <label class="field"><span>أو اكتب الاسم</span><input class="in" id="pnm" maxlength="120" placeholder="اسم الشريك"></label>
      </div>
      <div><button class="btn sec sm" id="padd" type="button">${icon("plus")}إضافة الشريك</button></div>
      <div class="alert err" id="pe" hidden></div>
    </div>
    <footer><button class="btn sec" id="pdone" type="button">تم</button></footer>`, (d) => {
    const pe = $("#pe", d), fail = (x) => { pe.textContent = errText(x); pe.hidden = false; };
    $("#pst", d)?.addEventListener("change", (e) => { const s = free.find((x) => x.id === e.target.value); if (s) $("#pnm", d).value = s.full_name.replace(/\s*\(تجريبي\)$/, ""); });
    $("#padd", d).addEventListener("click", async (e) => {
      const name = $("#pnm", d).value.trim(); if (name.length < 2) { pe.textContent = "اكتب اسم الشريك"; pe.hidden = false; return; }
      if (partners.some((p) => p.name === name)) { pe.textContent = "الاسم مضاف مسبقاً"; pe.hidden = false; return; }
      busy(e.currentTarget, true);
      try { partners.push(await store.partners.add(name, $("#pst", d)?.value || null)); toast("أُضيف الشريك"); dlg.close(); partnersDialog(partners); } catch (x) { fail(x); busy(e.currentTarget, false); }
    });
    const of = (b) => partners.find((p) => p.id === b.closest("tr").dataset.id);
    $$("[data-save]", d).forEach((b) => b.addEventListener("click", async () => {
      const p = of(b), tr = b.closest("tr"), name = tr.querySelector("[data-name]").value.trim(), staff_id = tr.querySelector("[data-staff]").value || null; if (name.length < 2) return;
      try { Object.assign(p, await store.partners.update(p.id, { name, staff_id })); toast("حُفظ"); } catch (x) { fail(x); }
    }));
    $$("[data-tog]", d).forEach((b) => b.addEventListener("click", async () => {
      const p = of(b); try { Object.assign(p, await store.partners.update(p.id, { active: !p.active })); dlg.close(); partnersDialog(partners); } catch (x) { fail(x); }
    }));
    $("#pdone", d).addEventListener("click", () => dlg.close());
    dlg.addEventListener("close", reload, { once: true });
  });
}

/* ---------- كشف حساب الشريك PDF ---------- */
function statementDoc(p, claims, today) {
  const live = claims.filter(counted).sort((a, b) => a.paid_on.localeCompare(b.paid_on));
  const paid = r2(live.reduce((a, c) => a + Number(c.amount), 0)), settled = r2(live.filter((c) => c.status === "settled").reduce((a, c) => a + Number(c.amount), 0));
  // حركة الحساب: كل مبلغ دفعه الشريك له، وكل تحويل من الشركة عليه، والرصيد = الباقي له
  const mv = [];
  live.forEach((c) => {
    mv.push({ d: c.paid_on, k: 0, t: `دفع من حسابه: ${c.category}${c.description ? " · " + c.description : ""}${c.ref ? " · إيصال " + c.ref : ""}`, in: Number(c.amount), out: 0 });
    if (c.status === "settled") mv.push({ d: c.settled_on, k: 1, t: `تحويل من الشركة: ${c.category}${c.settle_ref ? " · مرجع " + c.settle_ref : ""}`, in: 0, out: Number(c.amount) });
  });
  mv.sort((a, b) => a.d.localeCompare(b.d) || a.k - b.k);
  let bal = 0;
  const list = mv.map((m) => { bal = r2(bal + m.in - m.out); return [fmtDate(m.d), m.t, m.in ? sar(m.in) : "", m.out ? sar(m.out) : "", sar(bal)]; });
  const head = ["التاريخ", "البيان", "دفعه الشريك", "حُوّل له", "الباقي له"];
  const chunks = [];
  for (let i = 0; i < list.length; i += 16) chunks.push({ t: "tbl", r: [head, ...list.slice(i, i + 16)] });
  const open = live.filter((c) => c.status === "open");
  const blocks = [
    { t: "h", x: "أولاً: الملخص" },
    { t: "tbl", r: [["البند", "المبلغ (ر.س)"], ["إجمالي ما دفعه الشريك من حسابه عن الشركة", sar(paid)], ["إجمالي ما حُوّل له من الشركة", sar(settled)], ["**الباقي له على الشركة**", `**${sar(r2(paid - settled))}**`]] },
    { t: "h", x: "ثانياً: الحركات" },
    ...(chunks.length ? chunks : [{ t: "p", x: "لا توجد مبالغ مسجلة لهذا الشريك." }]),
    ...(open.length ? [{ t: "h", x: "ثالثاً: المبالغ المستحقة له ولم تُحوّل بعد" }, { t: "tbl", r: [["تاريخ الدفع", "النوع والبيان", "الإيصال", "المبلغ"], ...open.map((c) => [fmtDate(c.paid_on), `${c.category}${c.description ? " · " + c.description : ""}`, c.ref || (c.file_path ? "مرفق" : "—"), sar(c.amount)])] }] : []),
    { t: "p", x: "كشف داخلي للإدارة مستخرج من دفتر المدير المالي في نظام هجف. المبالغ التي دفعها الشريك تُحسب مصروفاً على الشركة بنوعها، والباقي له دين على الشركة (جاري الشريك الدائن)." },
    { t: "tbl", r: [["المدير المالي", "الشريك", "الختم"], [COMPANY.accountant || "", p.name, ""]] },
  ];
  const tpl = { id: "partner-statement", kind: "form", title: `كشف حساب الشريك: ${p.name}`, en: "PARTNER CURRENT ACCOUNT", initials: [], groups: [], blocks, refLabel: "حتى تاريخ",
    micro: "كشف داخلي صدر من نظام هجف العقارية" };
  return [tpl, { issue_date: today, ref_no: fmtDate(today), data: {} }];
}

/* ---------- مراجعة مطالبة رفعها شريك واعتمادها ---------- */
function reviewDialog(partners, c) {
  modal(`<header><h3>مراجعة مطالبة ${esc(partners.find((p) => p.id === c.partner_id)?.name || "")}</h3></header>
    <form class="db" id="cf" novalidate>
      ${c.note ? `<div class="alert" style="font-size:14.5px;white-space:pre-wrap"><b>ملاحظة الشريك:</b>\n${esc(c.note)}</div>` : ""}
      ${c.file_path ? `<div class="fcell">${pcThumb(c, "md")}<button class="btn sec sm" type="button" id="rfile">معاينة المرفق</button></div>` : ""}
      <p class="muted" style="margin:0;font-size:14.5px">راجع المبلغ والتاريخ، واختر نوع المصروف. بعد الاعتماد يصير مستحقاً للشريك ويُحسب مصروفاً على الشركة، وتحوّله له بزر «تم التحويل».</p>
      ${claimFields(partners, c, { category: "" })}
      <div class="alert err" id="ce" hidden></div>
    </form>
    <footer><button class="btn" id="cgo" type="button">اعتماد</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    const f = $("#cf", d);
    if (!c.category) f.category.insertAdjacentHTML("afterbegin", '<option value="" selected>— اختر النوع —</option>');
    $("[name=partner_id]", d).disabled = true;
    bindThumbs(d); $("#rfile", d)?.addEventListener("click", () => previewOr(pcSpec(c)));
    $("#cgo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, ce = $("#ce", d);
      $("[name=partner_id]", d).disabled = false; const { err, file, row } = readClaim(f); $("[name=partner_id]", d).disabled = true;
      if (err) { ce.textContent = err; ce.hidden = false; return; }
      delete row.partner_id;
      busy(B, true);
      try { await store.partners.updateClaim(c.id, { ...row, status: "open" }, file); dlg.close(); toast("اعتُمدت المطالبة وصارت مستحقة للشريك"); reload(); }
      catch (x) { ce.textContent = errText(x); ce.hidden = false; busy(B, false); }
    });
  });
  dlg.style.maxWidth = "640px"; dlg.addEventListener("close", () => (dlg.style.maxWidth = ""), { once: true });
}

/* ---------- مطالباتي: الشريك يرفع ما دفعه من حسابه ويتابع حالته ---------- */
async function viewMine(me) {
  setHead("مطالباتي", "مبالغ دفعتها من حسابي للشركة");
  const [p, claims] = await Promise.all([store.partners.mine().catch(() => null), store.partners.claims().catch(() => [])]);
  if (!p) { view.innerHTML = '<section class="panel"><div class="empty"><b>حسابك غير مربوط بشريك</b>هذه الصفحة للشركاء. اطلب من المدير المالي ربط حسابك من دفتر المدير المالي ← حسابات الشركاء ← «الشركاء».</div></section>'; return; }
  const mine = claims.filter((c) => c.partner_id === p.id).sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const sum = (f) => r2(mine.filter(f).reduce((a, c) => a + Number(c.amount || 0), 0));
  view.innerHTML = `
    <div class="stats">
      <div class="stat"><span>بانتظار المراجعة</span><b>${sar(sum((c) => c.status === "pending"))}<small>ر.س</small></b></div>
      <div class="stat"><span>معتمد ولم يُحوَّل لك</span><b>${sar(sum((c) => c.status === "open"))}<small>ر.س</small></b></div>
      <div class="stat"><span>حُوِّل لك</span><b>${sar(sum((c) => c.status === "settled"))}<small>ر.س</small></b></div>
      <div class="stat"><span>الشريك</span><b style="font-size:18px">${esc(p.name)}</b></div>
    </div>
    <section class="panel" style="margin-bottom:20px"><header><h2>تسجيل مبلغ دفعته من حسابي</h2></header>
      <form class="db" id="mf" novalidate style="padding:16px 20px;display:flex;flex-direction:column;gap:14px">
        <div class="row c2"><label class="field"><span>المبلغ (ر.س)</span><input class="in ltr" name="amount" inputmode="decimal" style="text-align:right"></label>
        <label class="field"><span>تاريخ الدفع</span><input class="in ltr" type="date" name="paid_on" value="${riyadhToday()}" style="text-align:right"></label></div>
        <label class="field"><span>ملاحظة <em>(الصق رسالة الدفع النصية أو اكتب وش دفعت)</em></span><textarea class="in" name="note" rows="4" maxlength="1000" placeholder="مثال: رسالة البنك: تم خصم 1,150.00 ر.س لمنصة عقار..."></textarea></label>
        <label class="field"><span>مرفق <em>(اختياري: صورة الإيصال أو سكرين شوت أو PDF)</em></span><input class="in" type="file" name="file" accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,image/*,application/pdf"></label>
        <div class="alert err" id="me" hidden></div>
        <div><button class="btn" type="button" id="mgo">${icon("plus")}إرسال للمراجعة</button></div>
        <p class="muted" style="margin:0;font-size:14px">يوصل للمدير المالي يراجعه. ما يدخل الحسابات إلا بعد اعتماده، وبعدها يحوّل لك المبلغ.</p>
      </form></section>
    <section class="panel">${!mine.length ? '<div class="empty"><b>ما رفعت أي مبلغ بعد</b>سجّل أي مصروف دفعته عن الشركة من حسابك الخاص.</div>' :
      `<div class="scroll"><table class="t"><thead><tr><th>تاريخ الدفع</th><th class="amt">المبلغ</th><th>الملاحظة</th><th>الحالة</th><th></th></tr></thead><tbody>
      ${mine.map((c) => `<tr data-id="${c.id}"><td class="num">${fmtDate(c.paid_on)}</td><td class="amt ltr">${sar(c.amount)}</td>
        <td style="max-width:360px;font-size:14.5px;white-space:pre-wrap">${c.category ? `<b style="font-weight:600">${esc(c.category)}</b>\n` : ""}${esc(c.note || c.description || "")}</td>
        <td><span class="tag ${stOf(c)[1]}">${stOf(c)[0]}</span>${c.status === "settled" ? `<br><small class="muted">${fmtDate(c.settled_on)}</small>` : ""}${c.status === "void" && c.void_reason ? `<br><small class="muted">${esc(c.void_reason)}</small>` : ""}</td>
        <td>${c.file_path ? pcThumb(c) : ""}</td></tr>`).join("")}
      </tbody></table></div>`}</section>`;
  bindThumbs(view);
  $("#mgo").addEventListener("click", async (e) => {
    const B = e.currentTarget, f = $("#mf"), me2 = $("#me"), amount = r2(Math.abs(num(f.amount.value))), file = f.file.files[0] || null;
    const err = !(amount > 0) ? "اكتب المبلغ" : !f.paid_on.value ? "اختر تاريخ الدفع" : !f.note.value.trim() && !file ? "اكتب ملاحظة أو أرفق إيصالاً" : file && file.size > 10 * 1024 * 1024 ? "المرفق أكبر من 10MB" : null;
    if (err) { me2.textContent = err; me2.hidden = false; return; }
    busy(B, true, "جارٍ الإرسال");
    try { await store.partners.submit({ amount, paid_on: f.paid_on.value, note: f.note.value.trim() || null }, file); toast("وصل للمدير المالي للمراجعة"); reload(); }
    catch (x) { me2.textContent = errText(x); me2.hidden = false; busy(B, false); }
  });
}

export const partnerRoutes = { "gl-partners": viewPartners, "my-claims": viewMine };

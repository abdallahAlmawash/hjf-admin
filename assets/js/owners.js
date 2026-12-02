// ملف المالك: كل ما يخص المالك في مكان واحد، وتقرير دوري يصدر منه
import { store, can, localPhone, riyadhToday } from "./store.js";
import { $, $$, esc, view, icon, toast, busy, errText, fmtDate, setHead } from "./ui.js";
import { sar } from "./tafqeet.js";
import { loadAll, leaseState, daysBetween, addMonths, paysOf, paidAmt, remainOf, isOpen, settledAmt } from "./pm.js";
import { tplById, expiryOf, expiryTag } from "./contracts.js";
import { renderContract } from "./doc-contract.js";
import { pagesToPdf, downloadBlob, renderToPdf } from "./pdf.js";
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
    o, leases, expenses: data.expenses.filter((x) => x.owner_id === id),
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
  const { o, leases, contracts, receipts, payments, expenses } = D;
  const today = riyadhToday(), year = today.slice(0, 4);
  setHead(o.full_name, "إدارة الأملاك · ملف المالك",
    can(me, "contracts.create") ? `<a class="btn sec" href="#contract-pm-contract" data-ref>${icon("plus")}عقد إدارة</a> <a class="btn sec" href="#contract-brokerage" data-ref>${icon("plus")}تسويق حصري</a>` : "");
  const active = leases.filter((l) => l.status === "active");
  const inst = leases.flatMap((l) => l.inst.map((i) => ({ ...i, l })));
  const collectedY = inst.flatMap((i) => paysOf(i)).filter((p) => p.paid_on?.startsWith(year)).reduce((s, p) => s + Number(p.amount), 0);
  const overdue = inst.filter((i) => isOpen(i.l, i) && i.due_date < today);
  const paidOut = payments.filter((p) => p.status !== "void" && p.issue_date.startsWith(year)).reduce((s, p) => s + Number(p.amount || 0), 0);
  const services = [...new Set(contracts.filter((c) => c.status !== "void").map((c) => SERVICE[c.data?.tpl]).filter(Boolean))];
  if (active.length && !services.includes("إدارة أملاك")) services.unshift("إدارة أملاك");

  const tbl = (head, rows, empty) => rows.length ? `<div class="scroll"><table class="t"><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.join("")}</tbody></table></div>` : `<div class="empty">${empty}</div>`;
  const docBtn = (r) => `<button class="btn ghost sm" data-dl="${r.id}" title="تنزيل">${icon("dl")}<span class="sr">تنزيل</span></button>`;

  view.innerHTML = `
    <section class="panel owner-card"><div class="oc">
      <div><span>الجوال</span><b class="ltr num">${o.phone ? localPhone(o.phone) : "—"}</b></div>
      <div><span>الهوية / السجل</span><b class="ltr num">${esc(o.national_id || "—")}</b></div>
      <div><span>الآيبان</span><b class="ltr num">${esc(o.iban || "—")}</b></div>
      <div><span>أتعاب الإدارة</span><b class="num">${Number(o.mgmt_fee_pct)}٪</b></div>
      <div><span>الخدمات</span><b>${services.length ? services.join("، ") : "—"}</b></div>
    </div></section>
    <div class="stats">
      <div class="stat"><span>عقود إيجار سارية</span><b>${active.length}</b></div>
      <div class="stat"><span>المحصّل في ${year}</span><b>${sar(collectedY)}<small>ر.س</small></b></div>
      <div class="stat"><span>دفعات متأخرة</span><b>${overdue.length}${overdue.length ? `<small> · ${sar(overdue.reduce((s, i) => s + remainOf(i), 0))} ر.س</small>` : ""}</b></div>
      <div class="stat"><span>المحوّل للمالك في ${year}</span><b>${sar(paidOut)}<small>ر.س</small></b></div>
    </div>

    <section class="panel" id="rep"><header><h2>تقرير دوري للمالك</h2><div class="sp"></div><span class="muted" style="font-size:12.5px">ملخص ما تم وما لم يتم، يُرسل للمالك PDF</span></header>
      <form id="rf" class="rep" novalidate>
        <div class="row c4">
          <label class="field"><span>نوع التقرير</span><select class="in" name="kind"><option value="m">شهري</option><option value="q">ربع سنوي</option><option value="c">فترة مخصصة</option></select></label>
          <label class="field"><span>من</span><input class="in ltr" type="date" name="from" style="text-align:right"></label>
          <label class="field"><span>إلى</span><input class="in ltr" type="date" name="to" style="text-align:right"></label>
          <div class="field"><span>&nbsp;</span><div class="quick"><button class="btn ghost sm" type="button" data-q="prev">الفترة السابقة</button><button class="btn ghost sm" type="button" data-q="cur">الحالية</button></div></div>
        </div>
        <div class="row c3">
          <label class="field"><span>أعمال تمت <em>(تُضاف لما يسجله النظام، كل سطر بند)</em></span><textarea class="in" name="done" rows="4" maxlength="2000" placeholder="مثال: معاينة دورية للعمارة وتصوير الواجهة&#10;تجديد عقد الحارس"></textarea></label>
          <label class="field"><span>لم يتم أو يحتاج قرار المالك</span><textarea class="in" name="pending" rows="4" maxlength="2000" placeholder="مثال: عرض سعر صيانة المصعد بانتظار موافقتكم"></textarea></label>
          <label class="field"><span>خطة الفترة القادمة</span><textarea class="in" name="plan" rows="4" maxlength="2000" placeholder="مثال: تسويق الشقة الشاغرة رقم ٤"></textarea></label>
        </div>
        <div class="foot" style="padding:0"><button class="btn" type="button" id="rdl">${icon("dl")}تنزيل التقرير PDF</button><button class="btn sec" type="button" id="rpv">معاينة</button><a class="btn ghost" href="#pm-statement">كشف حساب تفصيلي</a></div>
      </form>
      <div class="paper pages" id="rpaper" hidden></div>
    </section>

    <div class="grid2 even">
    <section class="panel"><header><h2>العقود مع هجف</h2><div class="sp"></div><span class="muted" style="font-size:12.5px">${contracts.length}</span></header>
      ${tbl(["العقد", "الرقم", "الحالة", "الانتهاء", ""], contracts.map((r) => `<tr data-id="${r.id}"><td>${esc(tplById[r.data?.tpl]?.title || "")}</td><td class="ref ltr">${esc(r.ref_no)}</td>
        <td>${r.status === "void" ? '<span class="tag no">ملغى</span>' : r.signed_at ? '<span class="tag ok">موقّع</span>' : '<span class="tag cu">بانتظار التوقيع</span>'}</td><td>${expiryTag(expiryOf(r))}</td><td class="acts">${docBtn(r)}</td></tr>`),
        'لا توجد عقود مرتبطة. اربط العقد بالمالك من خانة "ملف المالك" عند إنشائه.')}
    </section>
    <section class="panel"><header><h2>عقود الإيجار</h2><div class="sp"></div><span class="muted" style="font-size:12.5px">${leases.length}</span></header>
      ${tbl(["الوحدة", "المستأجر", "النهاية", "المحصّل", "الحالة"], leases.map((l) => `<tr><td>${esc(l.unit_label)}</td><td>${esc(l.tenant?.full_name || "")}</td><td class="num">${fmtDate(l.end_date)}</td>
        <td class="num">${sar(l.inst.reduce((s, i) => s + settledAmt(i), 0))} / ${sar(l.inst.reduce((s, i) => s + Number(i.amount), 0))}</td><td>${leaseState(l, today)}</td></tr>`), "لا توجد عقود إيجار")}
    </section>
    <section class="panel"><header><h2>سندات القبض</h2><div class="sp"></div><span class="muted" style="font-size:12.5px">${receipts.length}</span></header>
      ${tbl(["الرقم", "التاريخ", "من", "المبلغ", ""], receipts.map((r) => `<tr data-id="${r.id}" class="${r.status === "void" ? "void" : ""}"><td class="ref ltr">${esc(r.ref_no)}</td><td class="num">${fmtDate(r.issue_date)}</td><td>${esc(r.party_name)}</td><td class="num">${sar(r.amount)}</td><td class="acts">${docBtn(r)}</td></tr>`), "لا توجد سندات قبض مرتبطة بوحدات المالك")}
    </section>
    <section class="panel"><header><h2>سندات الصرف والمصروفات</h2><div class="sp"></div></header>
      ${tbl(["البيان", "التاريخ", "المبلغ", ""], [
        ...payments.map((r) => `<tr data-id="${r.id}" class="${r.status === "void" ? "void" : ""}"><td>${esc(r.data?.purpose_type || "سند صرف")} <small class="muted ltr">${esc(r.ref_no)}</small></td><td class="num">${fmtDate(r.issue_date)}</td><td class="num">${sar(r.amount)}</td><td class="acts">${docBtn(r)}</td></tr>`),
        ...expenses.map((x) => `<tr><td>مصروف: ${esc(x.description)}</td><td class="num">${fmtDate(x.spent_on)}</td><td class="num">${sar(x.amount)}</td><td></td></tr>`)], "لا توجد سندات صرف أو مصروفات")}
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

  // الفترة
  const f = $("#rf");
  const setPeriod = (which) => {
    const k = f.kind.value; if (k === "c") return;
    const step = k === "q" ? 3 : 1;
    let start = today.slice(0, 5) + String(k === "q" ? Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1 : Number(today.slice(5, 7))).padStart(2, "0") + "-01";
    if (which === "prev") start = addMonths(start, -step);
    f.from.value = start; f.to.value = addMonths(start, step).replace(/-\d\d$/, "-01");
    f.to.value = new Date(Date.parse(f.to.value + "T00:00:00Z") - 864e5).toISOString().slice(0, 10);
  };
  setPeriod("prev");
  f.kind.addEventListener("change", () => setPeriod("prev"));
  $$("[data-q]", f).forEach((b) => b.addEventListener("click", () => { if (f.kind.value === "c") f.kind.value = "m"; setPeriod(b.dataset.q); }));
  const build = async (opt = {}) => {
    const v = Object.fromEntries(new FormData(f));
    if (!v.from || !v.to || v.to < v.from) throw new Error("حدد الفترة");
    return renderContract(...reportDoc(D, v, today), opt);
  };
  $("#rpv").addEventListener("click", async (e) => {
    const B = e.currentTarget; busy(B, true);
    try {
      const pages = await build(), paper = $("#rpaper"); paper.hidden = false;
      const k = Math.min(1, (paper.clientWidth - 36) / 793.7);
      paper.replaceChildren(...pages.map((p) => { const w = document.createElement("div"); w.className = "pgwrap"; w.style.cssText = `width:${793.7 * k}px;height:${1122.5 * k}px`; p.style.transform = `scale(${k})`; p.style.transformOrigin = "top right"; w.appendChild(p); return w; }));
    } catch (x) { toast(errText(x), true); } finally { busy(B, false); }
  });
  $("#rdl").addEventListener("click", async (e) => {
    const B = e.currentTarget;
    const op = await askPdf({ title: "تنزيل تقرير المالك" }); if (!op) return;
    busy(B, true, "جارٍ الإعداد");
    try {
      const pages = await build(op);
      const v = Object.fromEntries(new FormData(f));
      downloadBlob(await pagesToPdf(pages, { ref: `Owner report ${v.from} ${v.to}`, title: `تقرير ${o.full_name}` }), `${op.draft ? "مسودة " : ""}تقرير ${o.full_name} ${v.from} - ${v.to}.pdf`);
    } catch (x) { toast(errText(x), true); } finally { busy(B, false); }
  });
}

/* ================================================================== */
/* التقرير الدوري: يُبنى كقالب ويُطبع بمحرك العقود نفسه                  */
/* ================================================================== */
function reportDoc(D, f, today) {
  const { o, leases, contracts, payments, expenses } = D;
  const from = f.from, to = f.to;
  const inP = (d) => d && d >= from && d <= to;
  const span = daysBetween(from, to) + 1;
  const nextTo = new Date(Date.parse(to + "T00:00:00Z") + span * 864e5).toISOString().slice(0, 10);
  const lines = (s) => String(s || "").split(/\r?\n/).map((x) => x.replace(/^\s*(?:[-•*]|\d+[.)-])\s*/, "").trim()).filter(Boolean);
  const pct = Number(o.mgmt_fee_pct || 0);

  const inst = leases.flatMap((l) => l.inst.map((i) => ({ ...i, l })));
  const dueP = inst.filter((i) => inP(i.due_date));
  const paidP = inst.flatMap((i) => paysOf(i).filter((p) => inP(p.paid_on)).map((p) => ({ ...p, l: i.l })));
  const gross = paidP.reduce((s, p) => s + Number(p.amount), 0);
  const fee = Math.round(gross * pct) / 100;
  const exp = expenses.filter((x) => inP(x.spent_on));
  const expT = exp.reduce((s, x) => s + Number(x.amount), 0);
  const outP = payments.filter((p) => p.status !== "void" && inP(p.issue_date));
  const outT = outP.reduce((s, p) => s + Number(p.amount || 0), 0);
  const dueT = dueP.reduce((s, i) => s + Number(i.amount), 0), dueCollected = dueP.reduce((s, i) => s + paysOf(i).filter((p) => p.paid_on <= to).reduce((a, p) => a + Number(p.amount), 0), 0);
  const live = contracts.filter((c) => c.status !== "void");

  const done = [
    ...paidP.map((p) => `تحصيل دفعة ${p.l.unit_label} من ${p.l.tenant?.full_name || "المستأجر"} بمبلغ ${sar(p.amount)} ر.س بتاريخ ${fmtDate(p.paid_on)}${p.receipt_ref ? `، سند ${p.receipt_ref}` : ""}`),
    ...exp.map((x) => `${x.description}: ${sar(x.amount)} ر.س بتاريخ ${fmtDate(x.spent_on)}`),
    ...outP.map((p) => `تحويل ${sar(p.amount)} ر.س للمالك بتاريخ ${fmtDate(p.issue_date)}، سند ${p.ref_no}`),
    ...leases.filter((l) => inP(l.start_date)).map((l) => `بدء عقد إيجار ${l.unit_label} مع ${l.tenant?.full_name || ""} حتى ${fmtDate(l.end_date)}`),
    ...live.filter((c) => inP(c.issue_date)).map((c) => `إصدار ${tplById[c.data?.tpl]?.title || "عقد"} رقم ${c.ref_no}`),
    ...live.filter((c) => inP(c.signed_at?.slice(0, 10))).map((c) => `توقيع ${tplById[c.data?.tpl]?.title || "عقد"} رقم ${c.ref_no}`),
    ...lines(f.done),
  ];
  const notDone = [
    ...inst.filter((i) => isOpen(i.l, i) && i.due_date <= to).map((i) => `دفعة ${i.l.unit_label} المستحقة في ${fmtDate(i.due_date)}: ${paidAmt(i) ? `حُصّل منها ${sar(paidAmt(i))} وبقي ${sar(remainOf(i))}` : `بمبلغ ${sar(i.amount)}`} ر.س لم تُحصَّل، متأخرة ${Math.max(0, daysBetween(i.due_date, today))} يوماً`),
    ...leases.filter((l) => l.status === "active" && l.end_date < to).map((l) => `انتهى عقد إيجار ${l.unit_label} في ${fmtDate(l.end_date)} ولم يُجدَّد بعد`),
    ...live.filter((c) => !c.signed_at && c.issue_date <= to).map((c) => `${tplById[c.data?.tpl]?.title || "عقد"} رقم ${c.ref_no} بانتظار التوقيع`),
    ...lines(f.pending),
  ];
  const next = [
    ...inst.filter((i) => isOpen(i.l, i) && i.l.status === "active" && i.due_date > to && i.due_date <= nextTo).map((i) => `دفعة ${i.l.unit_label} مستحقة في ${fmtDate(i.due_date)} بمبلغ ${sar(i.amount)} ر.س`),
    ...leases.filter((l) => l.status === "active" && l.end_date > to && daysBetween(to, l.end_date) <= 90).map((l) => `ينتهي عقد إيجار ${l.unit_label} في ${fmtDate(l.end_date)}، ونقترح البدء في التجديد أو التسويق`),
    ...live.map((c) => ({ c, x: expiryOf(c) })).filter(({ x }) => x && x.end > to && daysBetween(to, x.end) <= 90).map(({ c, x }) => `${x.label} (${c.ref_no}) في ${fmtDate(x.end)}${x.noticeBy && x.noticeBy > to ? `، وآخر موعد لإشعار عدم التجديد ${fmtDate(x.noticeBy)}` : ""}`),
    ...lines(f.plan),
  ];
  const kindL = { m: "شهري", q: "ربع سنوي", c: "دوري" }[f.kind];
  const services = [...new Set(live.map((c) => SERVICE[c.data?.tpl]).filter(Boolean))];
  if (leases.some((l) => l.status === "active") && !services.includes("إدارة أملاك")) services.unshift("إدارة أملاك");
  const list = (a, none) => (a.length ? [{ t: "ol", i: a }] : [{ t: "p", x: none }]);

  const blocks = [
    { t: "p", x: `السادة/ **${o.full_name}** المحترمين،` },
    { t: "p", x: `نرفق لكم التقرير ال${kindL} عن الفترة من ${fmtDate(from)} إلى ${fmtDate(to)}، ويتضمن ملخص التحصيل والمصروفات، وما تم إنجازه، وما يحتاج متابعة أو قراراً منكم، والأعمال المخططة للفترة القادمة.` },
    { t: "h", x: "أولاً: بيانات التقرير" },
    { t: "tbl", head: false, r: [["المالك", o.full_name], ["الخدمات المقدّمة من هجف", services.join("، ") || "—"], ["الفترة", `${fmtDate(from)} إلى ${fmtDate(to)} (${kindL})`], ["عدد عقود الإيجار السارية", String(leases.filter((l) => l.status === "active").length)]] },
    { t: "h", x: "ثانياً: الملخص المالي" },
    { t: "tbl", r: [["البند", "المبلغ (ر.س)"], ["الإيجارات المستحقة خلال الفترة", sar(dueT)], ["المحصّل منها حتى نهاية الفترة", `${sar(dueCollected)}${dueT ? ` (${Math.round((dueCollected / dueT) * 100)}٪)` : ""}`],
      ["إجمالي المحصّل خلال الفترة", sar(gross)], [`أتعاب الإدارة (${pct}٪)`, `(${sar(fee)})`], ["المصروفات على العقار", `(${sar(expT)})`], ["**صافي المستحق للمالك عن الفترة**", `**${sar(gross - fee - expT)}**`], ["المحوّل للمالك خلال الفترة", sar(outT)]] },
    ...(leases.length ? [{ t: "h", x: "ثالثاً: الوحدات وعقود الإيجار" },
      { t: "tbl", r: [["الوحدة", "المستأجر", "نهاية العقد", "مستحق الفترة", "المحصّل"], ...leases.filter((l) => l.status === "active" || inP(l.end_date)).map((l) => {
        const d = l.inst.filter((i) => inP(i.due_date)); return [l.unit_label, l.tenant?.full_name || "", fmtDate(l.end_date), sar(d.reduce((s, i) => s + Number(i.amount), 0)), sar(d.reduce((s, i) => s + settledAmt(i), 0))]; })] }] : []),
    { t: "h", x: `${leases.length ? "رابعاً" : "ثالثاً"}: ما تم خلال الفترة` }, ...list(done, "لا توجد أعمال مسجلة خلال هذه الفترة."),
    { t: "h", x: `${leases.length ? "خامساً" : "رابعاً"}: ما لم يتم أو يحتاج متابعة` }, ...list(notDone, "لا توجد بنود معلّقة، والحمد لله."),
    { t: "h", x: `${leases.length ? "سادساً" : "خامساً"}: القادم في الفترة التالية` }, ...list(next, "لا توجد مواعيد أو استحقاقات قريبة."),
    ...(live.length ? [{ t: "h", x: `${leases.length ? "سابعاً" : "سادساً"}: العقود مع هجف` },
      { t: "tbl", r: [["العقد", "الرقم", "الحالة", "الانتهاء"], ...live.map((c) => { const x = expiryOf(c); return [tplById[c.data?.tpl]?.title || "", c.ref_no, c.signed_at ? "موقّع" : "بانتظار التوقيع", x ? `${fmtDate(x.end)}${x.renew ? " (يتجدد تلقائياً)" : ""}` : "—"]; })] }] : []),
    { t: "p", x: "تُعد الأرقام الواردة في هذا التقرير مستخرجة من سجلات هجف حتى تاريخ إصداره، وتُعتمد المبالغ النهائية من كشف الحساب والسندات الرسمية. لأي استفسار أو ملاحظة يسعدنا تواصلكم." },
    { t: "tbl", r: [["أعدّه", "اعتمده", "الختم"], ["", "", ""]] },
  ];
  const tpl = { id: "owner-report", kind: "form", title: `تقرير ${kindL} للمالك`, en: "OWNER PERIODIC REPORT", initials: [], groups: [], blocks,
    refLabel: "الفترة", micro: "صدر إلكترونياً من نظام هجف العقارية للاطلاع، وتُعتمد المبالغ من السندات وكشف الحساب" };
  return [tpl, { issue_date: today, ref_no: `${fmtDate(from)} – ${fmtDate(to)}`, data: {} }];
}

export const ownerRoutes = { owner: viewOwner };

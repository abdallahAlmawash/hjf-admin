// الرئيسية: نظرة شاملة على كل شيء، بدون إجراءات. كل عنصر يفتح صفحته أو السجل نفسه.
import { ROLES } from "./config.js";
import { store, can, riyadhToday } from "./store.js";
import { $, $$, esc, view, setHead, fmtDate } from "./ui.js";
import { sar } from "./tafqeet.js";
import { hijri, greg, VOUCHER } from "./doc-receipt.js";
import { loadAll, pmReminders, isOpen, remainOf, paidAmt, daysBetween, instStatus, usageTag, END_REMIND } from "./pm.js";
import { orgReminders } from "./reminders.js";
import { contractReminders, TEMPLATES } from "./contracts.js";
import { draftKind, draftHref, EXPIRY_WARN } from "./files.js";

const ok = (p) => p.catch((x) => { console.error(x); return null; });
const sum = (a, f = (r) => Number(r.amount || 0)) => a.reduce((s, r) => s + f(r), 0);
const go = (h) => `data-href="${esc(h)}"`;
const docHref = (r) => `#${r.doc_type === "payment" ? "payments" : r.doc_type === "contract" ? "contracts" : "receipts"}~${encodeURIComponent(r.ref_no)}`;

export async function viewHome(me) {
  const today = riyadhToday(), month = today.slice(0, 7), monthName = new Intl.DateTimeFormat("ar-SA-u-ca-gregory", { month: "long" }).format(new Date());
  setHead(`مرحباً، ${esc(me.full_name.split(" ")[0])}`, hijri(today) + " هـ · " + greg(today) + " م", "", ROLES[me.role] || "");
  view.innerHTML = '<div class="empty">جارٍ تجهيز النظرة الشاملة…</div>';

  const seeDocs = can(me, "receipts.create") || can(me, "receipts.view_all");
  const seePay = can(me, "payments.create") || can(me, "receipts.view_all");
  const seeCtr = can(me, "contracts.create") || can(me, "receipts.view_all");
  const seePm = can(me, "pm.view"), seeFin = can(me, "finance.view"), seeGl = can(me, "ledger.private") || can(me, "ledger.view"), seeBin = can(me, "docs.restore");

  const seeDraft = can(me, "receipts.create") || can(me, "payments.create") || can(me, "contracts.create"), seeSF = can(me, "staff.files");
  const odocs = can(me, "pm.view") ? await ok(store.pm.list("pm_owner_docs")).then((a) => (a || []).filter((d) => d.status === "issued")) : null;
  const [rc, py, ct, pm, org, fin, gl, bin, deals, drafts, sfiles, staff] = await Promise.all([
    seeDocs ? ok(store.listDocuments({ type: "receipt" })) : null,
    seePay ? ok(store.listDocuments({ type: "payment" })) : null,
    seeCtr ? ok(store.listDocuments({ type: "contract" })) : null,
    seePm ? ok(loadAll()) : null,
    seePm ? ok(orgReminders()) : null,
    seeFin ? ok(import("./accounting.js").then(async (A) => A.summarize((await A.ledger()).rows, month + "-01", today))) : null,
    seeGl ? ok(store.gl.list()) : null,
    seeBin ? ok(store.listTrash()) : null,
    seeFin ? ok(store.pm.list("fin_deals")) : null,
    seeDraft ? ok(store.drafts.list()) : null,
    seeSF ? ok(store.staffFiles.list()) : null,
    seeSF ? ok(store.listStaff()) : null,
  ]);
  // يحتاج إجراءك: حركات تنتظر مراجعة أو اعتماد من هذا المستخدم (تظهر بالأحمر أعلى الصفحة)
  const acts = seeGl ? (await ok(import("./ledger-partners.js").then((m) => m.partnerActions(me)))) || [] : [];
  const ctrRem = seeCtr ? (await ok(contractReminders())) || [] : [];
  const pmRem = pm ? (await ok(pmReminders(pm))) || [] : [];
  const rem = [...(org || []), ...pmRem, ...ctrRem].sort((a, b) => ((a.kind === "late") === (b.kind === "late") ? a.sort - b.sort : a.kind === "late" ? -1 : 1));
  const late = rem.filter((r) => r.kind === "late");

  // ---------- الإيجار ----------
  let rent = null;
  if (pm) {
    const L = pm.leases, act = L.filter((l) => l.status === "active");
    const open = L.flatMap((l) => l.inst.filter((i) => isOpen(l, i)).map((i) => ({ l, i })));
    const overdue = open.filter(({ i }) => i.due_date < today && !(i.grace_until && i.grace_until >= today));
    const inGrace = open.filter(({ i }) => i.due_date < today && i.grace_until && i.grace_until >= today);
    const soon = open.filter(({ i }) => i.due_date >= today && daysBetween(today, i.due_date) <= 30);
    const collected = sum(pm.pays.filter((p) => String(p.paid_on).startsWith(month)));
    rent = { act, open, overdue, inGrace, soon, collected,
      res: act.filter((l) => l.usage === "سكني").length, com: act.filter((l) => l.usage === "تجاري").length, unk: act.filter((l) => !l.usage).length,
      ending: act.filter((l) => daysBetween(today, l.end_date) <= END_REMIND), annual: sum(act, (l) => Number(l.annual_rent)) };
  }
  const live = (a) => (a || []).filter((r) => r.status !== "void");
  const inMonth = (a) => live(a).filter((r) => r.issue_date.startsWith(month));

  // ---------- البطاقات العلوية ----------
  const stats = [
    rem.length || late.length ? `<a class="stat" href="#alerts" data-jump><span>تنبيهات تحتاج متابعة</span><b class="${late.length ? "neg" : ""}">${rem.length}<small>${late.length ? `منها ${late.length} عاجلة` : "لا يوجد عاجل"}</small></b></a>` : `<div class="stat"><span>التنبيهات</span><b>0<small>كل شيء تمام</small></b></div>`,
    rent && `<a class="stat" href="#pm-dues"><span>متأخرات الإيجار</span><b class="${rent.overdue.length ? "neg" : ""}">${sar(sum(rent.overdue, ({ i }) => remainOf(i)))}<small>ر.س · ${rent.overdue.length} دفعة</small></b></a>`,
    rc && `<a class="stat" href="#receipts"><span>مقبوضات ${monthName}</span><b>${sar(sum(inMonth(rc)))}<small>ر.س · ${inMonth(rc).length} سند</small></b></a>`,
    py && `<a class="stat" href="#payments"><span>مصروفات ${monthName}</span><b>${sar(sum(inMonth(py)))}<small>ر.س · ${inMonth(py).length} سند</small></b></a>`,
    fin && !py && `<a class="stat" href="#finance"><span>صافي ${monthName}</span><b>${sar(fin.rev - fin.exp)}<small>ر.س</small></b></a>`,
  ].filter(Boolean).slice(0, 4);

  const P = (title, href, body, extra = "") => `<section class="panel ov"><header><h2>${title}</h2><div class="sp"></div>${extra}${href ? `<a class="more" href="${href}">فتح ←</a>` : ""}</header>${body}</section>`;
  const mini = (items) => `<div class="minis">${items.filter(Boolean).map(([l, v, h, cls = ""]) => `<a class="mini ${cls}" href="${h}"><span>${l}</span><b>${v}</b></a>`).join("")}</div>`;

  const alertsP = P("التنبيهات", "", rem.length
    ? `<ul class="rem" id="remlist">${rem.map((r, k) => `<li class="${r.kind}"${k >= 8 ? " hidden" : ""}><i></i><div><a href="${r.href}">${esc(r.text)}</a><small>${esc(r.sub)}</small></div></li>`).join("")}</ul>${rem.length > 8 ? `<button class="linkbtn" id="remall" type="button">عرض الكل (${rem.length})</button>` : ""}`
    : '<div class="empty">لا توجد تنبيهات الآن</div>', `<span class="muted cnt">${late.length ? `<b class="neg">${late.length}</b> عاجلة · ` : ""}${rem.length}</span>`);

  const rentP = rent && P("الإيجار", "#pm", mini([
    ["عقود سارية", `${rent.act.length}<small>${[rent.res && `${rent.res} سكني`, rent.com && `${rent.com} تجاري`, rent.unk && `${rent.unk} غير محدد`].filter(Boolean).join(" · ")}</small>`, "#pm"],
    ["تنتهي خلال ٧٥ يوماً", rent.ending.length, "#pm", rent.ending.length ? "warn" : ""],
    ["محصّل هذا الشهر", `${sar(rent.collected)}<small>ر.س</small>`, "#pm-dues"],
    ["مستحق خلال ٣٠ يوماً", `${sar(sum(rent.soon, ({ i }) => remainOf(i)))}<small>ر.س · ${rent.soon.length}</small>`, "#pm-dues"],
    rent.inGrace.length && ["في مهلة السداد", rent.inGrace.length, "#pm-dues", "warn"],
    ["متأخرة", rent.overdue.length, "#pm-dues", rent.overdue.length ? "bad" : ""],
  ]) + (() => {
    const rows = [...rent.overdue, ...rent.inGrace, ...rent.soon].sort((a, b) => a.i.due_date.localeCompare(b.i.due_date)).slice(0, 7);
    return rows.length ? `<table class="t click"><thead><tr><th>الوحدة</th><th class="hide-m">المستأجر</th><th>الاستحقاق</th><th class="amt">المبلغ</th><th>الحالة</th></tr></thead><tbody>
      ${rows.map(({ l, i }) => `<tr ${go(`#lease~${l.id}`)}><td><a href="#lease~${l.id}">${esc(l.unit_label)}</a> ${usageTag(l.usage)}</td><td class="hide-m">${esc(l.tenant?.full_name)}</td><td class="num">${fmtDate(i.due_date)}</td><td class="amt ltr">${sar(remainOf(i))}</td><td>${instStatus(l, i, today)}</td></tr>`).join("")}
      </tbody></table>` : '<div class="empty" style="padding:16px">لا توجد دفعات متأخرة أو قريبة</div>';
  })());

  const recent = [...live(rc).map((r) => ({ ...r, k: "in" })), ...live(py).map((r) => ({ ...r, k: "out" }))].sort((a, b) => (b.issue_date + b.ref_no).localeCompare(a.issue_date + a.ref_no)).slice(0, 7);
  const docsP = (rc || py) && P("السندات", "", mini([
    rc && ["سندات القبض", `${live(rc).length}<small>هذا الشهر ${inMonth(rc).length}</small>`, "#receipts"],
    py && ["سندات الصرف", `${live(py).length}<small>هذا الشهر ${inMonth(py).length}</small>`, "#payments"],
    rc && ["ملغاة هذا الشهر", [...(rc || []), ...(py || [])].filter((r) => r.status === "void" && r.issue_date.startsWith(month)).length, "#receipts"],
  ]) + (recent.length ? `<table class="t click"><thead><tr><th>رقم السند</th><th>الطرف</th><th class="hide-m">التاريخ</th><th class="amt">المبلغ</th></tr></thead><tbody>
      ${recent.map((r) => `<tr ${go(docHref(r))}><td class="ref ltr"><a href="${docHref(r)}">${esc(r.ref_no)}</a></td><td>${esc(r.party_name)} <span class="tag ${r.k === "in" ? "ok" : ""}">${r.k === "in" ? "قبض" : "صرف"}</span></td><td class="num hide-m">${fmtDate(r.issue_date)}</td><td class="amt ltr ${r.k === "out" ? "neg" : ""}">${r.k === "out" ? "−" : ""}${sar(r.amount)}</td></tr>`).join("")}
    </tbody></table>` : '<div class="empty" style="padding:16px">لا توجد سندات بعد</div>'));

  const byTpl = Object.fromEntries(TEMPLATES.map((t) => [t.id, t.title]));
  const ctrP = ct && P("العقود والنماذج", "#contracts", (() => {
    const L = live(ct), signed = L.filter((r) => r.signed_at), waiting = L.filter((r) => !r.signed_at);
    return mini([
      ["الإجمالي", L.length, "#contracts"], ["موقّعة", signed.length, "#contracts"], ["بانتظار التوقيع", waiting.length, "#contracts", waiting.length ? "warn" : ""],
      ["تجديد أو انتهاء قريب", ctrRem.length, "#contracts", ctrRem.length ? "warn" : ""],
    ]) + (L.length ? `<ul class="ovlist">${L.slice(0, 4).map((r) => `<li><a href="${docHref(r)}">${esc(byTpl[r.data?.tpl] || "عقد")}</a><small>${esc(r.party_name)} · <span class="ltr">${esc(r.ref_no)}</span> · ${r.signed_at ? "موقّع" : "غير موقّع"}</small></li>`).join("")}</ul>` : "");
  })());

  const finP = fin && P(`الحسابات · ${monthName}`, "#fin-ledger", mini([
    ["إيرادات الشركة", `${sar(fin.rev)}<small>ر.س</small>`, "#finance"], ["المصروفات", `${sar(fin.exp)}<small>ر.س</small>`, "#finance"],
    ["الصافي", `${sar(fin.rev - fin.exp)}<small>ر.س</small>`, "#finance", fin.rev - fin.exp < 0 ? "bad" : ""], ["أمانات الملاك المقبوضة", `${sar(fin.trustIn)}<small>ر.س</small>`, "#fin-ledger"],
  ]) + `<p class="ovnote"><a href="#fin-tax">الزكاة والضريبة والصدقة</a> · <a href="#finance-commissions">العمولات</a></p>`);

  const glP = gl && (() => {
    const g = gl.filter((r) => !r.voided), bal = sum(g, (r) => Number(r.debit || 0) - Number(r.credit || 0)), m = g.filter((r) => String(r.entry_date).startsWith(month));
    return P("دفتر المدير المالي", "#gl", mini([["الرصيد", `${sar(bal)}<small>ر.س</small>`, "#gl", bal < 0 ? "bad" : ""], ["قيود هذا الشهر", m.length, "#gl"],
      ["داخل الشهر", `${sar(sum(m, (r) => Number(r.debit || 0)))}<small>ر.س</small>`, "#gl"], ["خارج الشهر", `${sar(sum(m, (r) => Number(r.credit || 0)))}<small>ر.س</small>`, "#gl"]]));
  })();

  // ---------- يحتاج انتباهك: كل ما هو معلّق في النظام، غير التنبيهات الزمنية ----------
  const att = [];
  const A = (lv, text, sub, href) => att.push({ lv, text, sub, href });
  if (rent) {
    const od = rent.overdue, owe = {};
    od.forEach(({ l, i }) => ((owe[l.id] ||= { l, n: 0, amt: 0 }).n++, (owe[l.id].amt += remainOf(i))));
    Object.values(owe).sort((a, b) => b.amt - a.amt).slice(0, 4).forEach(({ l, n, amt }) =>
      A("bad", `دين على ${l.tenant?.full_name || "مستأجر"}: ${sar(amt)} ر.س`, `${n} دفعة متأخرة · ${l.unit_label}${l.status !== "active" ? " · العقد منتهٍ" : ""}`, `#lease~${l.id}`));
    if (Object.keys(owe).length > 4) A("bad", `${Object.keys(owe).length - 4} مستأجرين آخرين عليهم متأخرات`, "", "#pm-dues");
    const partial = rent.open.filter(({ i }) => paidAmt(i) > 0);
    if (partial.length) A("warn", `${partial.length} دفعة إيجار مدفوعة جزئياً`, `المتبقي ${sar(sum(partial, ({ i }) => remainOf(i)))} ر.س`, "#pm-dues");
    const noUse = rent.act.filter((l) => !l.usage);
    if (noUse.length) A("warn", `${noUse.length} عقد إيجار بدون تحديد سكني أو تجاري`, noUse.slice(0, 3).map((l) => l.unit_label).join("، "), `#lease~${noUse[0].id}`);
    const noFile = rent.act.filter((l) => !l.file_path);
    if (noFile.length) A("warn", `${noFile.length} عقد إيجار بدون ملف العقد`, "ارفع نسخة إيجار من صفحة العقد", `#lease~${noFile[0].id}`);
    const pend = rent.ending.filter((l) => l.auto_renew !== false && (l.renew_decision || "pending") === "pending");
    if (pend.length) A("warn", `${pend.length} عقد ينتظر قرار التجديد`, pend.slice(0, 3).map((l) => l.unit_label).join("، "), `#lease~${pend[0].id}`);
    const expired = rent.act.filter((l) => l.end_date < today);
    if (expired.length) A("bad", `${expired.length} عقد انتهت مدته وما زال "سارياً" في النظام`, "جدّده أو أنهِه من صفحة العقد", `#lease~${expired[0].id}`);
  }
  if (ct) {
    const L = live(ct), old = L.filter((r) => !r.signed_at && daysBetween(r.issue_date, today) >= 7);
    if (old.length) A("warn", `${old.length} عقد أو نموذج لم يُوقَّع منذ أكثر من أسبوع`, old.slice(0, 2).map((r) => `${r.party_name} (${r.ref_no})`).join("، "), docHref(old[0]));
    const gotSig = L.filter((r) => !r.signed_at && r.esign?.status === "signed");
    if (gotSig.length) A("warn", `${gotSig.length} عقد وقّعه الطرف الثاني وينتظر اعتمادك`, gotSig.map((r) => r.ref_no).join("، "), docHref(gotSig[0]));
    const expLink = L.filter((r) => !r.signed_at && r.esign?.status === "pending" && r.esign.expires_at < new Date().toISOString());
    if (expLink.length) A("warn", `${expLink.length} رابط توقيع انتهى ولم يُوقَّع`, expLink.map((r) => r.ref_no).join("، "), docHref(expLink[0]));
  }
  if (deals) {
    const un = deals.filter((d) => !d.paid_ref && Number(d.commission) > 0 && Number(d.employee_pct) > 0);
    if (un.length) A("warn", `عمولات موظفين مستحقة لم تُصرف: ${sar(sum(un, (d) => Math.round(Number(d.commission) * Number(d.employee_pct)) / 100))} ر.س`, `${un.length} صفقة`, "#finance-commissions");
  }
  if (pm && can(me, "pm.view")) {
    (pm.props || []).filter((p) => p.status === "active" && p.contract_end && daysBetween(today, p.contract_end) <= 60).forEach((p) => {
      const n = daysBetween(today, p.contract_end);
      A(n < 0 ? "bad" : "warn", `عقد إدارة ${p.name} ${n < 0 ? `انتهى منذ ${-n} يوم` : `ينتهي بعد ${n} يوم`}`, `${p.owner?.full_name || ""} · جدّده أو غيّر حالة العقار`, `#pm-props~${p.owner_id}`);
    });
  }
  if (odocs?.length) A("warn", `${odocs.length} كشف أو تقرير صدر ولم يُسلَّم للمالك`, "سلّمه للمالك ثم علّمه «سُلِّم» من السجل", "#pm-docs");
  if (fin && fin.trustBalance > 0.009) A("warn", `أمانات ملاك لدينا: ${sar(fin.trustBalance)} ر.س`, "إيجارات محصّلة لم تُحوَّل للملاك بعد", "#pm-statement");
  const myDrafts = (drafts || []).filter((d) => d.created_by === me.id);
  if (myDrafts.length) A("warn", `${myDrafts.length} مسودة غير مكتملة`, myDrafts.slice(0, 3).map((d) => `${draftKind(d)}: ${d.title}`).join("، "), myDrafts.length === 1 ? draftHref(myDrafts[0]) : "#drafts");
  if (sfiles) {
    const nm = Object.fromEntries((staff || []).map((x) => [x.id, x.full_name]));
    sfiles.filter((f) => f.expires_on && daysBetween(today, f.expires_on) <= EXPIRY_WARN).sort((a, b) => a.expires_on.localeCompare(b.expires_on)).forEach((f) => {
      const n = daysBetween(today, f.expires_on);
      A(n < 0 ? "bad" : "warn", `${f.category} ${nm[f.staff_id] || ""} ${n < 0 ? `منتهية منذ ${-n} يوم` : `تنتهي بعد ${n} يوم`}`, `${f.label} · ${fmtDate(f.expires_on)}`, `#staff-file~${f.staff_id}`);
    });
  }
  const binN0 = bin ? (bin.docs?.length || 0) + (bin.items?.length || 0) : 0;
  if (binN0) A("info", `${binN0} عنصر في سلة المحذوفات`, "راجعها أو استرجع ما حُذف بالخطأ", "#trash");
  const attP = P("يحتاج انتباهك", "", att.length
    ? `<ul class="rem att">${att.sort((a, b) => ({ bad: 0, warn: 1, info: 2 }[a.lv] - { bad: 0, warn: 1, info: 2 }[b.lv])).map((x) => `<li class="${x.lv === "bad" ? "late" : x.lv}"><i></i><div><a href="${x.href}">${esc(x.text)}</a>${x.sub ? `<small>${esc(x.sub)}</small>` : ""}</div></li>`).join("")}</ul>`
    : '<div class="empty">لا يوجد شيء معلّق. كل شيء مرتب.</div>', `<span class="muted cnt">${att.length}</span>`);

  const binN = bin ? (bin.docs?.length || 0) + (bin.items?.length || 0) : 0;
  const binP = bin && binN ? P("سلة المحذوفات", "#trash", `<p class="ovnote" style="margin:12px 16px">${binN} عنصر محذوف يمكن مراجعته أو استرجاعه.</p>`) : "";

  const actP = acts.length ? `<section class="panel actnow"><header><h2>يحتاج إجراءك</h2><div class="sp"></div><span class="cnt">${acts.length}</span></header>
    <ul class="rem">${acts.map((x) => `<li class="${x.lv === "bad" ? "late" : x.lv}"><i></i><div><a href="${x.href}">${esc(x.text)}</a>${x.sub ? `<small>${esc(x.sub)}</small>` : ""}</div></li>`).join("")}</ul></section>` : "";
  view.innerHTML = `${actP}${stats.length ? `<div class="stats">${stats.join("")}</div>` : ""}
    <div class="ovgrid">
      <div class="col">${attP}${[rentP, docsP].filter(Boolean).join("")}</div>
      <div class="col"><div id="alerts">${alertsP}</div>${[ctrP, finP, glP].filter(Boolean).join("")}</div>
    </div>`;
  $$("tr[data-href]").forEach((tr) => tr.addEventListener("click", (e) => { if (!e.target.closest("a")) location.hash = tr.dataset.href; }));
  $("#remall")?.addEventListener("click", (e) => { $$("#remlist li[hidden]").forEach((li) => (li.hidden = false)); e.currentTarget.remove(); });
  $$("[data-jump]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); $("#alerts").scrollIntoView({ behavior: "smooth" }); }));
}

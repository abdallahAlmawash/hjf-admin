import { CONFIG, DEMO, ROLES } from "./config.js";
import { store, can, localPhone, normalizePhone, passwordProblem, riyadhToday, sha256Hex } from "./store.js";
import { renderReceipt, METHODS, PURPOSES, PAY_PURPOSES, VOUCHER, hijri, greg } from "./doc-receipt.js";
import { renderToPdf, downloadBlob } from "./pdf.js";
import { askPdf } from "./pdfopts.js";
import { tafqeet, sar } from "./tafqeet.js";
import { pmRoutes, pmReminders, PREFILL_KEY, linkPaidInstallment } from "./pm.js";
import { reminderRoutes, orgReminders } from "./reminders.js";
import { contractRoutes, contractReminders, TEMPLATES } from "./contracts.js";
import { financeRoutes, linkPaidDeal, PAY_PREFILL_KEY } from "./finance.js";
import { activityRoutes } from "./activity.js";
import { ownerRoutes } from "./owners.js";
import { propRoutes } from "./pm-props.js";
import { accountingRoutes } from "./accounting.js";
import { trashRoutes, voidDialog as voidDocDialog, trashDocDialog } from "./trash.js";
import { glRoutes } from "./ledger-private.js";
import { viewHome as homeView } from "./home.js";
import { fileRoutes, staffDocsPanel, uploadPanel, bindStaffDocs } from "./files.js";
import { initSuggest } from "./suggest.js";
import { clientRoutes, CLIENT_ROUTES, CLIENT_NAV } from "./client.js";
import { $, $$, esc, view, dlg, I, icon, toast, modal, busy, errText, genPassword, fmtDate, fmtDT, setHead } from "./ui.js";

let me = null;

/* ------------------------------------------------------------------ */
/* الجلسة: خروج تلقائي عند عدم النشاط                                   */
/* ------------------------------------------------------------------ */
let idleT;
function armIdle() {
  clearTimeout(idleT);
  idleT = setTimeout(async () => { await store.logout(); location.replace("index.html?m=idle"); }, CONFIG.IDLE_MINUTES * 60000);
}
["pointerdown", "keydown", "scroll", "touchstart"].forEach((e) => addEventListener(e, armIdle, { passive: true }));

/* ------------------------------------------------------------------ */
/* التنقل                                                               */
/* ------------------------------------------------------------------ */
const NAV = [
  { href: "#home", label: "الرئيسية", ic: "home" },
  { grp: "الإيجار" },
  { href: "#pm", label: "عقود الإيجار", ic: "key", perm: ["pm.view"] },
  { href: "#pm-dues", label: "الدفعات والتحصيل", ic: "rcv", perm: ["pm.view"] },
  { href: "#pm-people", label: "الملاك والمستأجرون", ic: "staff", perm: ["pm.view"] },
  { href: "#pm-report", label: "التقرير الدوري للمالك", ic: "inv", perm: ["pm.view"] },
  { href: "#pm-statement", label: "كشف حساب مالك", ic: "stm", perm: ["pm.view"] },
  { grp: "إدارة الأملاك" },
  { href: "#pm-props", label: "العقارات المُدارة", ic: "home", perm: ["pm.view"] },
  { href: "#pm-docs", label: "سجل الكشوفات والتقارير", ic: "ctr", perm: ["pm.view"] },
  { grp: "المستندات" },
  { href: "#receipts", label: "سندات القبض", ic: "rcv", perm: ["receipts.create", "receipts.view_all"] },
  { href: "#payments", label: "سندات الصرف", ic: "pay", perm: ["payments.create", "receipts.view_all"] },
  { href: "#contracts", label: "العقود والنماذج", ic: "ctr", perm: ["contracts.create", "receipts.view_all"] },
  { href: "#drafts", label: "المسودات", ic: "inv", perm: ["receipts.create", "payments.create", "contracts.create", "receipts.view_all"] },
  { grp: "الحسابات" },
  { href: "#finance", label: "الدخل والمصروفات", ic: "stm", perm: ["finance.view"] },
  { href: "#fin-ledger", label: "الدفتر وكشف الحساب", ic: "rcv", perm: ["finance.view"] },
  { href: "#fin-tax", label: "الزكاة والضريبة والصدقة", ic: "pay", perm: ["finance.view"] },
  { href: "#finance-commissions", label: "العمولات", ic: "com", perm: ["finance.view"] },
  { href: "#gl", label: "دفتر المدير المالي", ic: "stm", perm: ["ledger.private", "ledger.view"] },
  { href: "#my-claims", label: "مطالباتي (دفعت من حسابي)", ic: "pay", perm: ["finance.view", "ledger.private"] },
  { grp: "الإدارة" },
  { href: "#reminders", label: "التذكيرات المهمة", ic: "bell", perm: ["pm.view"] },
  { href: "#staff", label: "الموظفون والصلاحيات", ic: "staff", perm: ["staff.manage"] },
  { href: "#staff-files", label: "ملفات الموظفين", ic: "acc", perm: ["staff.files"] },
  { href: "#activity", label: "سجل النشاط والأداء", ic: "stm", perm: ["audit.view"] },
  { href: "#trash", label: "سلة المحذوفات", ic: "trash", perm: ["docs.restore"] },
  { href: "#account", label: "حسابي", ic: "acc" },
];
function drawNav(path) {
  const list = me?.role === "client" ? CLIENT_NAV : NAV;
  if (me?.role === "client" && path === "client") path = "home";
  $("#nav").innerHTML = list.filter((n) => !n.perm || n.perm.some((p) => can(me, p))).map((n) =>
    n.grp ? `<div class="grp">${n.grp}</div>` :
    n.soon ? `<a class="off" aria-disabled="true">${icon(n.ic)}${n.label}<span class="soon">قريباً</span></a>` :
    `<a href="${n.href}"${(n.href.slice(1) === path || (path === "receipt-new" && n.href === "#receipts") || (path === "payment-new" && n.href === "#payments") || (["pm-lease-new", "lease"].includes(path) && n.href === "#pm") || (path === "owner" && n.href === "#pm-people") || (path === "lease" && n.href === "#pm") || (path === "gl-partners" && n.href === "#gl") || (path === "staff-file" && n.href === "#staff-files") || (path.startsWith("contract-") && n.href === "#contracts")) ? ' aria-current="page"' : ""}>${icon(n.ic)}${n.label}</a>`).join("");
}

const routes = {
  home: viewHome,
  receipts: (m, a) => viewReceipts(m, "receipt", a),
  payments: (m, a) => viewReceipts(m, "payment", a),
  "receipt-new": (m, a) => viewNewReceipt(m, "receipt", a),
  "payment-new": (m, a) => viewNewReceipt(m, "payment", a),
  staff: viewStaff,
  account: viewAccount,
  ...pmRoutes,
  ...reminderRoutes,
  ...contractRoutes,
  ...financeRoutes,
  ...activityRoutes,
  ...ownerRoutes,
  ...propRoutes,
  ...accountingRoutes,
  ...trashRoutes,
  ...glRoutes,
  ...fileRoutes,
  ...clientRoutes,
};
async function route() {
  // المسار قد يحمل معاملاً بعد ~ مثل #owner~<id>
  const [base, arg] = location.hash.slice(1).split("~");
  let path = routes[base] ? base : "home";
  me = await store.currentUser();
  if (!me) return location.replace("index.html");
  // بوابة المالك: صفحات محددة فقط، والباقي يرجع للبوابة
  // حساب العرض: صفحات المالك المربوط فقط، والرئيسية عنده صفحة النماذج
  if (me.role === "client") {
    if (!CLIENT_ROUTES.includes(path)) { history.replaceState(null, "", "#home"); path = "home"; }
    if (path === "home") path = "client";
  }
  if (me.must_change_password && path !== "account" && me.role !== "client") return (location.hash = "#account");
  $("#side").classList.remove("open"); $("#scrim")?.classList.remove("on");
  drawNav(path);
  view.innerHTML = "";
  try { await routes[path](me, arg ? decodeURIComponent(arg) : undefined); }
  catch (x) { console.error(x); view.innerHTML = `<div class="alert err">${esc(errText(x))}</div>`; }
  scrollTo(0, 0);
}

/* ------------------------------------------------------------------ */
/* الرئيسية                                                             */
/* ------------------------------------------------------------------ */
function viewHome() { return homeView(me); }

/* ------------------------------------------------------------------ */
/* سندات القبض: القائمة                                                 */
/* ------------------------------------------------------------------ */
function receiptTable(rows, { compact = false, type = "receipt" } = {}) {
  const V = VOUCHER[type];
  if (!rows.length) return `<div class="empty"><b>لا توجد سندات بعد</b>${can(me, V.perm) ? `أول سند تصدره سيظهر هنا. <a href="${V.create}">أنشئ ${V.title}</a>` : ""}</div>`;
  return `<div class="scroll"><table class="t"><thead><tr>
      <th>رقم السند</th><th>التاريخ</th><th>${V.partyShort}</th>${compact ? "" : '<th class="hide-m">عن</th><th class="hide-m">الطريقة</th><th class="hide-m">أصدره</th>'}
      <th class="amt">المبلغ (ر.س)</th><th class="acts"></th></tr></thead><tbody>
    ${rows.map((r) => `<tr class="${r.status === "void" ? "void" : ""}" data-id="${r.id}">
      <td class="ref ltr">${esc(r.ref_no)}</td>
      <td class="num">${fmtDate(r.issue_date)}</td>
      <td>${esc(r.party_name)}${r.status === "void" ? ' <span class="tag no">ملغى</span>' : ""}</td>
      ${compact ? "" : `<td class="hide-m">${esc(r.data?.purpose_type || "")}</td><td class="hide-m">${METHODS[r.data?.method] || ""}</td><td class="hide-m">${esc(r.created_by_name)}</td>`}
      <td class="amt ltr">${sar(r.amount)}</td>
      <td class="acts"><button class="btn ghost sm" data-act="pdf" title="تنزيل PDF">${icon("dl")}<span class="sr">تنزيل</span></button>${!compact && r.status !== "void" && can(me, "receipts.void") ? '<button class="btn ghost sm" data-act="void">إلغاء</button>' : ""}${!compact && r.status === "void" && can(me, "receipts.void") ? '<button class="btn ghost sm" data-act="trash">حذف</button>' : ""}</td>
    </tr>`).join("")}</tbody></table></div>`;
}

function bindReceiptActions(rows) {
  $$("[data-act]", view).forEach((b) => b.addEventListener("click", async () => {
    const row = rows.find((r) => r.id === b.closest("tr").dataset.id);
    if (b.dataset.act === "pdf") return downloadReceipt(row, b);
    if (b.dataset.act === "void") return voidDocDialog(row, route);
    if (b.dataset.act === "trash") return trashDocDialog(row, route);
  }));
}

async function downloadReceipt(row, btn) {
  const o = await askPdf({ title: `تنزيل ${row.ref_no}` });
  if (!o) return;
  busy(btn, true);
  try {
    const blob = await renderToPdf(renderReceipt(row, o), { ref: row.ref_no, title: row.ref_no });
    if (o.stamp && !o.draft && !DEMO && !row.pdf_path && row.created_by === me.id) await store.attachPdf(row, blob, await sha256Hex(new Uint8Array(await blob.arrayBuffer()))).catch(() => {});
    downloadBlob(blob, `${row.ref_no}${o.draft ? "-مسودة" : ""}.pdf`);
  } catch (x) { toast(errText(x), true); }
  finally { busy(btn, false); }
}

async function viewReceipts(_m, type = "receipt", arg) {
  const V = VOUCHER[type];
  setHead(V.plural, "المستندات", can(me, V.perm) ? `<a class="btn" href="${V.create}">${icon("plus")}${V.title} جديد</a>` : "");
  const rows = await store.listDocuments({ type });
  view.innerHTML = `
    <div class="tools">
      <input class="in" id="q" type="search" placeholder="بحث بالاسم أو رقم السند">
      <select class="in" id="fm"><option value="">كل طرق الدفع</option>${Object.entries(METHODS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>
      <input class="in ltr" id="mo" type="month" style="max-width:170px">
      <select class="in" id="fs"><option value="">كل الحالات</option><option value="issued">سارية</option><option value="void">ملغاة</option></select>
      <div class="sp"></div><span class="muted" id="sum" style="font-size:15px"></span>
    </div>
    <section class="panel" id="list"></section>`;
  const draw = () => {
    const q = $("#q").value.trim().toLowerCase(), m = $("#fm").value, mo = $("#mo").value, s = $("#fs").value;
    const f = rows.filter((r) => (!q || r.party_name.toLowerCase().includes(q) || r.ref_no.toLowerCase().includes(q))
      && (!m || r.data?.method === m) && (!mo || r.issue_date.startsWith(mo)) && (!s || r.status === s));
    const total = f.filter((r) => r.status !== "void").reduce((a, r) => a + Number(r.amount), 0);
    $("#sum").innerHTML = `${f.length} سند · الإجمالي الساري <b class="ltr">${sar(total)}</b> ر.س`;
    $("#list").innerHTML = receiptTable(f, { type });
    bindReceiptActions(f);
  };
  ["q", "fm", "mo", "fs"].forEach((id) => $("#" + id).addEventListener("input", draw));
  if (arg) $("#q").value = arg;
  draw();
}

/* ------------------------------------------------------------------ */
/* سند قبض جديد                                                         */
/* ------------------------------------------------------------------ */
async function viewNewReceipt(_m, type = "receipt", draftId) {
  const V = VOUCHER[type];
  if (!can(me, V.perm)) return (location.hash = V.list);
  setHead(`${V.title} جديد`, V.plural);
  view.innerHTML = `
  <div class="composer">
    <section class="panel">
      <form id="rf" novalidate>
        <fieldset>
          <legend>${V.partyLegend}</legend>
          <label class="field"><span>الاسم كاملاً</span><input class="in" name="party_name" required maxlength="120" autocomplete="off"></label>
          <div class="row c2">
            <label class="field"><span>رقم الهوية / السجل <em>(اختياري)</em></span><input class="in ltr" name="party_id" maxlength="20" inputmode="numeric" style="text-align:right"></label>
            <label class="field"><span>الجوال <em>(اختياري)</em></span><input class="in ltr" name="party_phone" maxlength="14" inputmode="tel" style="text-align:right"></label>
          </div>
        </fieldset>
        <fieldset>
          <legend>المبلغ</legend>
          <div class="row c2">
            <label class="field"><span>المبلغ بالريال</span><input class="in ltr" name="amount" required inputmode="decimal" placeholder="0.00" style="text-align:right;font-weight:600"></label>
            <label class="field"><span>تاريخ السند</span><input class="in ltr" name="issue_date" type="date" required style="text-align:right"></label>
          </div>
          <div class="words" id="words" hidden></div>
        </fieldset>
        <fieldset>
          <legend>البيان</legend>
          <label class="field"><span>نوع المبلغ</span><select class="in" name="purpose_type">${(type === "payment" ? PAY_PURPOSES : PURPOSES).map((p) => `<option>${p}</option>`).join("")}</select></label>
          <label class="field"><span>التفاصيل <em>(تظهر بعد نوع المبلغ)</em></span><input class="in" name="purpose" data-sg="${type}.purpose" autocomplete="off" maxlength="140" placeholder="مثال: الدفعة الثانية من عقد الإيجار السنوي"></label>
          <label class="field"><span>العقار / الوحدة <em>(اختياري)</em></span><input class="in" name="property" data-sg="property" autocomplete="off" maxlength="100"></label>
        </fieldset>
        <fieldset>
          <legend>طريقة الدفع</legend>
          <div class="seg" role="radiogroup">${Object.entries(METHODS).map(([k, v], i) => `<label><input type="radio" name="method" value="${k}"${i === 0 ? " checked" : ""}><span>${v}</span></label>`).join("")}</div>
          <div class="row c2" id="mx" hidden>
            <label class="field"><span>البنك</span><input class="in" name="bank" data-sg="bank" autocomplete="off" maxlength="40"></label>
            <label class="field"><span id="mrefL">رقم العملية</span><input class="in ltr" name="method_ref" maxlength="30" style="text-align:right"></label>
          </div>
          <label class="field" id="chq" hidden><span>تاريخ استحقاق الشيك</span><input class="in ltr" name="cheque_date" type="date" style="text-align:right"></label>
          <label class="field"><span>ملاحظات <em>(اختياري)</em></span><input class="in" name="notes" data-sg="${type}.notes" autocomplete="off" maxlength="140"></label>
        </fieldset>
        <div class="alert err" id="fe" hidden style="margin:0 18px 14px"></div>
        <div class="foot"><button class="btn" type="submit" id="issue">إصدار السند</button><button class="btn sec" type="button" id="dsave">حفظ كمسودة</button><button class="btn sec" type="button" id="draftdl">${icon("dl")}تنزيل مسودة PDF</button><a class="btn ghost" href="${V.list}">إلغاء</a></div>
      </form>
    </section>
    <div class="preview-wrap">
      <div class="lbl"><span>معاينة مباشرة</span><span>يُرقَّم السند ويُضاف رمز التحقق عند الإصدار</span></div>
      <div class="paper" id="paper"><div class="stage" id="stage"></div></div>
    </div>
  </div>`;

  const f = $("#rf");
  f.issue_date.value = riyadhToday();
  let prefill = null;
  const PK = type === "payment" ? PAY_PREFILL_KEY : PREFILL_KEY;
  try { prefill = JSON.parse(sessionStorage.getItem(PK) || "null"); } catch {}
  sessionStorage.removeItem(PK);
  // متابعة مسودة محفوظة
  let draft = draftId ? await store.drafts.get(draftId).catch(() => null) : null;
  if (draftId && !draft) toast("المسودة غير موجودة أو صدر منها سند", true);
  if (draft) {
    const g = draft.data || {};
    for (const k of ["issue_date", "party_name", "amount"]) if (g[k] != null) f[k].value = g[k];
    for (const [k, val] of Object.entries(g.data || {})) if (f[k] && val != null) { if (f[k] instanceof RadioNodeList) f[k].value = val; else f[k].value = val; }
    prefill = g._prefill || prefill;
    setHead(`متابعة مسودة ${V.title}`, "المسودات");
  }
  if (prefill && !draft) {
    for (const k of ["party_name", "party_id", "party_phone", "amount", "purpose", "property"]) if (prefill[k] != null) f[k].value = prefill[k];
    f.purpose_type.value = prefill.purpose_type;
    setHead(type === "payment" ? "صرف عمولة" : "استلام دفعة إيجار", type === "payment" ? "العمولات" : "إدارة الأملاك");
  }
  const read = () => {
    const v = Object.fromEntries(new FormData(f));
    const amount = Number(String(v.amount).replace(/[٠-٩]/g, (c) => "٠١٢٣٤٥٦٧٨٩".indexOf(c)).replace(/[,٬\s]/g, "").replace("٫", "."));
    return {
      doc_type: type, issue_date: v.issue_date, party_name: v.party_name.trim(), amount: isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : null,
      data: {
        party_id: v.party_id.trim(), party_phone: v.party_phone.trim(), method: v.method, purpose_type: v.purpose_type, purpose: v.purpose.trim(),
        property: v.property.trim(), notes: v.notes.trim(),
        ...(v.method !== "cash" ? { bank: v.method === "card" ? "" : v.bank.trim(), method_ref: v.method_ref.trim() } : {}),
        ...(v.method === "cheque" ? { cheque_date: v.cheque_date } : {}),
      },
    };
  };
  const paper = $("#paper"), stage = $("#stage");
  const fit = () => { const w = paper.clientWidth - 36; const s = Math.min(1, w / 793.7); stage.style.transform = `scale(${s})`; stage.style.width = "793.7px"; paper.style.height = 559.4 * s + 36 + "px"; };
  const draw = () => {
    const d = read();
    const m = d.data.method;
    $("#mx").hidden = m === "cash"; $("#chq").hidden = m !== "cheque";
    $("#mx .field:first-child").hidden = m === "card";
    $("#mrefL").textContent = m === "cheque" ? "رقم الشيك" : "رقم العملية";
    $("#words").hidden = !d.amount; $("#words").textContent = d.amount ? tafqeet(d.amount) : "";
    stage.replaceChildren(renderReceipt({ ...d, created_by_name: me.full_name }, { draft: "preview" }));
    fit();
  };
  f.addEventListener("input", draw);
  addEventListener("resize", fit);
  draw();
  if (draft && sessionStorage.getItem("hjf_draft_pdf") === draft.id) { sessionStorage.removeItem("hjf_draft_pdf"); setTimeout(() => $("#draftdl").click(), 50); }
  // مسودة قبل الإصدار: لا تُحفظ ولا تأخذ رقماً، وعليها علامة المسودة بالأحمر
  $("#draftdl").addEventListener("click", async (e) => {
    const B = e.currentTarget, d = read();
    if (!d.party_name || !d.amount) return toast("اكتب الاسم والمبلغ أولاً", true);
    busy(B, true, "جارٍ الإعداد");
    try { downloadBlob(await renderToPdf(renderReceipt({ ...d, ref_no: "", created_by_name: me.full_name }, { draft: true }), { ref: "DRAFT", title: `مسودة ${V.title}` }), `مسودة ${V.title} - ${d.party_name}.pdf`); }
    catch (x) { toast(errText(x), true); } finally { busy(B, false); }
  });

  // حفظ كمسودة: تبقى في "المسودات" بلا رقم ولا ختم، وتُكمَل لاحقاً من أي جهاز
  $("#dsave").addEventListener("click", async (e) => {
    const B = e.currentTarget, d = read();
    busy(B, true, "جارٍ الحفظ");
    try {
      draft = await store.drafts.save({ id: draft?.id, kind: type, title: `${d.party_name || "بدون اسم"}${d.amount ? ` · ${sar(d.amount)} ر.س` : ""}`, data: { ...d, amount: d.amount ?? "", _prefill: prefill || undefined } });
      history.replaceState(null, "", `#${type}-new~${draft.id}`);
      toast("حُفظت المسودة. تجدها في صفحة المسودات");
    } catch (x) { toast(errText(x), true); } finally { busy(B, false); }
  });

  f.addEventListener("submit", (e) => {
    e.preventDefault();
    const d = read(), fe = $("#fe");
    const problems = [];
    if (d.party_name.length < 2) problems.push("الاسم");
    if (!d.amount) problems.push("المبلغ");
    if (!d.issue_date) problems.push("التاريخ");
    if (d.data.method === "cheque" && !d.data.method_ref) problems.push("رقم الشيك");
    if (d.amount && d.amount > 99999999) problems.push("المبلغ أكبر من المسموح");
    if (prefill?.installment_id && d.amount && prefill.remaining && d.amount > Number(prefill.remaining) + 0.009) problems.push(`المبلغ أكبر من المتبقي على الدفعة (${sar(prefill.remaining)} ر.س)`);
    fe.hidden = !problems.length; fe.textContent = problems.length ? "أكمل: " + problems.join("، ") : "";
    $$('[name="party_name"],[name="amount"]', f).forEach((i) => i.setAttribute("aria-invalid", problems.some((p) => i.closest(".field").textContent.includes(p.slice(0, 4))) ? "true" : "false"));
    if (problems.length) return;
    modal(`<header><h3>تأكيد إصدار ${V.title}</h3></header>
      <div class="db">
        <dl class="kv"><dt>${V.partyShort}</dt><dd>${esc(d.party_name)}</dd><dt>المبلغ</dt><dd><span class="ltr">${sar(d.amount)}</span> ر.س</dd>
        <dt>كتابةً</dt><dd style="font-weight:500">${esc(tafqeet(d.amount))}</dd><dt>الطريقة</dt><dd>${METHODS[d.data.method]}</dd><dt>التاريخ</dt><dd class="ltr" style="text-align:right">${greg(d.issue_date)}</dd></dl>
        <p class="muted" style="margin:0;font-size:15px">بعد الإصدار يُقفل السند ولا يمكن تعديله. لتصحيح أي خطأ يُلغى السند ويُصدر غيره.</p>
        <label class="chk"><input type="checkbox" id="istamp" checked> مختوم بختم الشركة</label>
        <div class="alert err" id="ie" hidden></div>
      </div>
      <footer><button class="btn" id="igo" type="button">إصدار وتنزيل PDF</button><button class="btn sec" data-close type="button">مراجعة</button></footer>`, (dd) => {
      $("#igo", dd).addEventListener("click", async (ev) => {
        const b = ev.currentTarget; busy(b, true, "جارٍ الإصدار");
        try {
          const stamp = $("#istamp", dd).checked;
          const row = await store.issueDocument(d);
          // الأرشيف يحفظ النسخة الرسمية المختومة دائماً، والتنزيل حسب اختيارك
          const official = await renderToPdf(renderReceipt(row), { ref: row.ref_no, title: row.ref_no });
          const sha = await sha256Hex(new Uint8Array(await official.arrayBuffer()));
          await store.attachPdf(row, official, sha);
          const blob = stamp ? official : await renderToPdf(renderReceipt(row, { stamp: false }), { ref: row.ref_no, title: row.ref_no });
          await linkPaidDeal(prefill, row).catch((x) => toast("صدر السند، لكن تعذر ربطه بالصفقة: " + errText(x), true));
          await linkPaidInstallment(prefill, row).catch((x) => toast("صدر السند، لكن تعذر ربطه بالدفعة: " + errText(x), true));
          if (draft) await store.drafts.markIssued(draft.id, row.ref_no).catch(() => {});
          downloadBlob(blob, `${row.ref_no}.pdf`);
          issuedDialog(row, blob, { stamp });
        } catch (x) {
          console.error(x);
          $("#ie", dd).textContent = errText(x); $("#ie", dd).hidden = false; busy(b, false);
        }
      });
    });
  });
}

function issuedDialog(row, blob, opt = {}) {
  modal(`<header><h3>صدر السند ${esc(row.ref_no)}</h3></header>
    <div class="db"><p class="muted" style="margin:0;font-size:15px">نُزّل ملف PDF مقفول على جهازك. إذا لم يبدأ التنزيل اضغط "تنزيل مرة أخرى".</p>
    <div class="paper" id="ip"><div class="stage" id="is"></div></div></div>
    <footer><button class="btn" id="again" type="button">${icon("dl")}تنزيل مرة أخرى</button><button class="btn sec" id="done" type="button">تم</button></footer>`, (d) => {
    $("#is", d).appendChild(renderReceipt(row, opt));
    requestAnimationFrame(() => { const w = $("#ip", d).clientWidth - 36, k = Math.min(1, w / 793.7); $("#is", d).style.cssText = `width:793.7px;transform:scale(${k})`; $("#ip", d).style.height = 559.4 * k + 36 + "px"; });
    $("#again", d).addEventListener("click", () => downloadBlob(blob, `${row.ref_no}.pdf`));
    $("#done", d).addEventListener("click", () => { dlg.close(); location.hash = VOUCHER[row.doc_type].list; route(); });
  });
  dlg.style.maxWidth = "760px";
  dlg.addEventListener("close", () => (dlg.style.maxWidth = ""), { once: true });
}

/* ------------------------------------------------------------------ */
/* الموظفون                                                             */
/* ------------------------------------------------------------------ */
async function viewStaff() {
  if (!can(me, "staff.manage")) return (location.hash = "#home");
  setHead("الموظفون والصلاحيات", "الإدارة", `<button class="btn" id="add">${icon("plus")}إضافة موظف</button>`);
  const rows = await store.listStaff();
  const roleOpts = (cur) => Object.entries(ROLES).filter(([k]) => k !== "client" || k === cur).filter(([k]) => me.role === "owner" || !["owner", "admin"].includes(k) || k === cur)
    .map(([k, v]) => `<option value="${k}"${k === cur ? " selected" : ""}>${v}</option>`).join("");
  view.innerHTML = `
    <section class="panel"><div class="scroll"><table class="t"><thead><tr><th>الاسم</th><th>الجوال</th><th class="hide-m">المسمى</th><th>الدور</th><th>الحالة</th><th class="hide-m">آخر دخول</th><th class="acts"></th></tr></thead><tbody>
    ${rows.map((r) => {
      const self = r.id === me.id, locked = self || (r.role === "owner" && me.role !== "owner");
      return `<tr data-id="${r.id}">
        <td>${can(me, "staff.files") ? `<a href="#staff-file~${r.id}" title="الملف الشخصي">` : ""}<b style="font-weight:600">${esc(r.full_name)}</b>${can(me, "staff.files") ? "</a>" : ""}${self ? ' <span class="tag cu">أنت</span>' : ""}</td>
        <td class="ltr num" style="text-align:right">${localPhone(r.phone)}</td>
        <td class="hide-m">${esc(r.job_title || "")}</td>
        <td>${locked ? ROLES[r.role] : `<select class="in" data-role style="height:34px;width:auto">${roleOpts(r.role)}</select>`}</td>
        <td>${r.active ? '<span class="tag ok">فعّال</span>' : '<span class="tag no">موقوف</span>'}${r.must_change_password && r.active ? ' <span class="tag">بانتظار أول دخول</span>' : ""}</td>
        <td class="hide-m num">${fmtDT(r.last_login_at)}</td>
        <td class="acts">${locked ? "" : `<button class="btn ghost sm" data-act="pw">كلمة مرور جديدة</button><button class="btn ${r.active ? "danger" : "sec"} sm" data-act="toggle">${r.active ? "إيقاف" : "تفعيل"}</button>`}</td>
      </tr>`; }).join("")}
    </tbody></table></div></section>
    <section class="panel" style="margin-top:20px"><header><h2>ماذا يستطيع كل دور؟</h2></header>
      <div class="scroll"><table class="t"><thead><tr><th>الدور</th><th>إصدار سندات</th><th>رؤية كل السندات</th><th>إلغاء سند</th><th>إدارة الموظفين</th></tr></thead><tbody>
      ${[["owner", 1, 1, 1, 1], ["admin", 1, 1, 1, 0], ["accountant", 1, 1, 1, 0], ["agent", 1, 0, 0, 0], ["viewer", 0, 1, 0, 0]].map(([k, ...v]) =>
        `<tr><td>${ROLES[k]}</td>${v.map((x) => `<td>${x ? "نعم" : '<span class="muted">لا</span>'}</td>`).join("")}</tr>`).join("")}
      </tbody></table></div>
      <div class="body muted" style="font-size:14.5px;padding-top:10px">موظف المبيعات والتأجير يرى السندات التي أصدرها هو فقط. هذه القواعد مطبّقة على الخادم نفسه، وليست مجرد إخفاء في الواجهة.</div>
    </section>`;

  $("#add").addEventListener("click", addStaffDialog);
  $$("[data-role]", view).forEach((s) => s.addEventListener("change", async () => {
    const id = s.closest("tr").dataset.id;
    try { await store.setRole(id, s.value); toast("تم تغيير الدور"); } catch (x) { toast(errText(x), true); route(); }
  }));
  $$("[data-act]", view).forEach((b) => b.addEventListener("click", async () => {
    const r = rows.find((x) => x.id === b.closest("tr").dataset.id);
    if (b.dataset.act === "toggle") {
      busy(b, true);
      try { await store.setActive(r.id, !r.active); toast(r.active ? `تم إيقاف ${r.full_name}، وأُغلقت جلساته` : `تم تفعيل ${r.full_name}`); route(); }
      catch (x) { toast(errText(x), true); busy(b, false); }
    } else {
      const pw = genPassword();
      modal(`<header><h3>كلمة مرور جديدة لـ ${esc(r.full_name)}</h3></header>
        <div class="db"><label class="field"><span>كلمة المرور المؤقتة</span><div class="pwbox"><input class="in ltr" id="np" value="${pw}" maxlength="72"><button class="btn sec" type="button" id="cp">نسخ</button></div>
        <small>سلّمها للموظف بنفسك. سيُطلب منه تغييرها أول ما يدخل.</small></label><div class="alert err" id="pe" hidden></div></div>
        <footer><button class="btn" id="pgo" type="button">حفظ</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
        $("#cp", d).addEventListener("click", () => navigator.clipboard?.writeText($("#np", d).value).then(() => toast("تم النسخ")));
        $("#pgo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget;
          busy(B, true);
          try { await store.resetPassword(r.id, $("#np", d).value); dlg.close(); toast("تم تعيين كلمة المرور"); route(); }
          catch (x) { $("#pe", d).textContent = errText(x); $("#pe", d).hidden = false; busy(B, false); }
        });
      });
    }
  }));

  function addStaffDialog() {
    const pw = genPassword();
    modal(`<header><h3>إضافة موظف</h3></header>
      <form class="db" id="sf" novalidate>
        <label class="field"><span>الاسم الكامل</span><input class="in" name="full_name" required maxlength="80"></label>
        <div class="row c2">
          <label class="field"><span>رقم الجوال</span><input class="in ltr" name="phone" required inputmode="numeric" placeholder="05XXXXXXXX" style="text-align:right"></label>
          <label class="field"><span>المسمى الوظيفي <em>(اختياري)</em></span><input class="in" name="job_title" data-sg="job_title" autocomplete="off" maxlength="60"></label>
        </div>
        <label class="field"><span>الدور</span><select class="in" name="role">${roleOpts("agent")}</select></label>
        <label class="field"><span>كلمة المرور المؤقتة</span><div class="pwbox"><input class="in ltr" name="password" value="${pw}" maxlength="72"><button class="btn sec" type="button" id="cp">نسخ</button></div>
          <small>سلّمها للموظف مع رقمه. سيُطلب منه تغييرها أول ما يدخل.</small></label>
        <div class="alert err" id="se" hidden></div>
      </form>
      <footer><button class="btn" id="sgo" type="button">إنشاء الحساب</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
      const f = $("#sf", d);
      $("#cp", d).addEventListener("click", () => navigator.clipboard?.writeText(f.password.value).then(() => toast("تم النسخ")));
      $("#sgo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget;
        const v = Object.fromEntries(new FormData(f)); const se = $("#se", d);
        const p = !v.full_name.trim() ? "اكتب الاسم" : !normalizePhone(v.phone) ? "رقم الجوال غير صحيح" : passwordProblem(v.password);
        if (p) { se.textContent = p; se.hidden = false; return; }
        busy(B, true);
        try { await store.createStaff({ ...v, full_name: v.full_name.trim() }); dlg.close(); toast(`تم إنشاء حساب ${v.full_name.trim()}`); route(); }
        catch (x) { se.textContent = errText(x); se.hidden = false; busy(B, false); }
      });
    });
  }
}

/* ------------------------------------------------------------------ */
/* حسابي                                                                */
/* ------------------------------------------------------------------ */
async function viewAccount() {
  setHead("حسابي", "الإدارة");
  let myDocs = [];
  try { myDocs = (await store.staffFiles.list(me.id)).sort((a, b) => a.category.localeCompare(b.category) || b.created_at.localeCompare(a.created_at)); } catch { myDocs = []; }
  const first = me.must_change_password;
  view.innerHTML = `
    ${first ? '<div class="alert warn" style="margin-bottom:18px">هذه أول مرة تدخل فيها. اختر كلمة مرور خاصة بك قبل المتابعة.</div>' : ""}
    <div class="grid2">
      <section class="panel"><header><h2>تغيير كلمة المرور</h2></header>
        <form class="body row" id="cf" novalidate style="max-width:460px">
          <label class="field"><span>كلمة المرور الحالية</span><input class="in ltr" type="password" name="cur" autocomplete="current-password" style="text-align:right"></label>
          <label class="field"><span>كلمة المرور الجديدة</span><input class="in ltr" type="password" name="nw" autocomplete="new-password" style="text-align:right"><small>١٠ أحرف على الأقل، فيها حروف وأرقام. لا تستخدم رقم جوالك أو تاريخ ميلادك.</small></label>
          <label class="field"><span>تأكيد كلمة المرور الجديدة</span><input class="in ltr" type="password" name="nw2" autocomplete="new-password" style="text-align:right"></label>
          <div class="alert err" id="ce" hidden></div>
          <div><button class="btn" type="submit">حفظ كلمة المرور</button></div>
        </form>
      </section>
      <div>
      <section class="panel"><header><h2>بيانات الحساب</h2></header>
        <div class="body"><dl class="kv" style="display:grid;grid-template-columns:auto 1fr;gap:8px 18px;margin:0">
          <dt class="muted">الاسم</dt><dd style="margin:0;font-weight:600">${esc(me.full_name)}</dd>
          <dt class="muted">الجوال</dt><dd style="margin:0" class="ltr">${localPhone(me.phone)}</dd>
          <dt class="muted">الدور</dt><dd style="margin:0">${ROLES[me.role]}</dd>
        </dl>
        <p class="muted" style="font-size:14.5px;margin:16px 0 0">لتغيير الاسم أو الرقم تواصل مع الإدارة.</p></div>
      </section>
      ${uploadPanel("ارفع هويتك أو إقامتك أو رخصك وغيرها، وتظهر في ملفك عند الإدارة.")}
      </div>
    </div>
    <div style="margin-top:20px">${staffDocsPanel(myDocs, { canDel: can(me, "staff.files"), empty: "لم ترفع أي مستند بعد" })}</div>`;
  bindStaffDocs(me.id, myDocs);
  $("#cf").addEventListener("submit", async (e) => {
      const B = e.currentTarget;
    e.preventDefault();
    const f = e.currentTarget, ce = $("#ce"), b = $("button", f);
    const p = !f.cur.value ? "اكتب كلمة المرور الحالية" : passwordProblem(f.nw.value) || (f.nw.value !== f.nw2.value ? "التأكيد لا يطابق كلمة المرور الجديدة" : f.nw.value === f.cur.value ? "اختر كلمة مرور مختلفة عن الحالية" : null);
    if (p) { ce.textContent = p; ce.hidden = false; return; }
    busy(b, true);
    try { await store.changePassword(f.cur.value, f.nw.value); toast("تم تغيير كلمة المرور"); location.hash = "#home"; }
    catch (x) { ce.textContent = errText(x); ce.hidden = false; }
    finally { busy(b, false); }
  });
}

/* ------------------------------------------------------------------ */
/* تشغيل                                                                */
/* ------------------------------------------------------------------ */
await store.init();
initSuggest();
me = await store.currentUser();
if (!me) location.replace("index.html");
else {
  $("#shell").hidden = false;
  $("#demoBar").hidden = !DEMO;
  $("#meName").textContent = me.full_name;
  $("#meRole").textContent = ROLES[me.role];
  $("#meAv").textContent = me.full_name.trim()[0];
  $("#logout").addEventListener("click", async () => { await store.logout(); location.replace("index.html"); });
  const menu = (open) => { $("#side").classList.toggle("open", open); $("#scrim").classList.toggle("on", open); $("#menuBtn").setAttribute("aria-expanded", String(open)); };
  $("#menuBtn").addEventListener("click", () => menu(!$("#side").classList.contains("open")));
  $("#scrim").addEventListener("click", () => menu(false));
  addEventListener("keydown", (e) => { if (e.key === "Escape" && $("#side").classList.contains("open")) menu(false); });
  $("#resetDemo")?.addEventListener("click", async () => { if (store.resetDemo) { await store.resetDemo(); location.replace("index.html"); } });
  addEventListener("hashchange", route);
  armIdle();
  route();
}

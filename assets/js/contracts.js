// العقود والنماذج: إنشاء من القوالب، إصدار PDF، أرشيف مع رفع النسخة الموقّعة
import { store, can, riyadhToday, sha256Hex, localPhone, normalizePhone } from "./store.js";
import { sigPad, docFingerprintText } from "./sigpad.js";
import { DEMO } from "./config.js";
import { $, $$, esc, view, dlg, icon, toast, modal, busy, errText, fmtDate, setHead } from "./ui.js";
import { renderContract, matches, values } from "./doc-contract.js";
import { isoAddDays, isoAddMonths } from "./tpl/common.js";
import { daysBetween } from "./pm.js";
import { pagesToPdf, downloadBlob } from "./pdf.js";
import { askPdf } from "./pdfopts.js";
import { voidDialog, trashDocDialog } from "./trash.js";
import development from "./tpl/development.js";
import brokerage from "./tpl/brokerage.js";
import pmContract from "./tpl/pm-contract.js";
import handover from "./tpl/handover.js";
import brokerCoop from "./tpl/broker-coop.js";
import nda from "./tpl/nda.js";
import maintenance from "./tpl/maintenance.js";
import { fileThumb, bindThumbs, openPreview, previewOr } from "./preview.js";

export const TEMPLATES = [brokerage, nda, brokerCoop, pmContract, maintenance, development, handover];
// خانة الشروط الإضافية في كل النماذج
const EXTRA_FIELD = { k: "extra_terms", label: "شروط إضافية (كل سطر بند مستقل، وتظهر قبل التوقيعات)", type: "area", rows: 6, max: 5000, def: "",
  ph: "مثال: يلتزم الطرف الثاني بتسليم نسخة من صك الملكية خلال ثلاثة أيام.\nاتركها فارغة إذا لا توجد شروط إضافية." };
TEMPLATES.forEach((t) => { if (!t.groups.some((g) => g.fields.some((f) => f.k === "extra_terms"))) t.groups.push({ title: "شروط إضافية", fields: [EXTRA_FIELD] }); });
const byId = Object.fromEntries(TEMPLATES.map((t) => [t.id, t]));
export const tplById = byId;

/* ------------------------------------------------------------------ */
/* تواريخ الانتهاء: لكل قالب تاريخ ينتهي فيه العقد أو مهلة مهمة          */
/* ------------------------------------------------------------------ */
const ISO = /^\d{4}-\d{2}-\d{2}$/;
const autoRenew = (v) => String(v.renewal || "").startsWith("يتجدد");
const EXPIRY = {
  brokerage: (v) => ({ end: isoAddDays(v.__date, Number(v.exclusive_days) - 1), label: "انتهاء حصرية التسويق", warn: 14 }),
  nda: (v) => ({ end: isoAddDays(isoAddMonths(v.__date, v.term_months), -1), label: "انتهاء اتفاقية السرية", warn: 30 }),
  "broker-coop": (v) => ({ end: isoAddDays(isoAddMonths(v.__date, v.term_months), -1), label: "انتهاء اتفاقية التعاون", warn: 30, notice: v.notice_days, renew: true, term: v.term_months }),
  "pm-contract": (v) => ({ end: isoAddDays(isoAddMonths(v.__date, v.term_months), -1), label: "انتهاء عقد إدارة الأملاك", warn: 30, notice: v.notice_days, renew: autoRenew(v), term: v.term_months }),
  maintenance: (v) => ({ end: isoAddDays(isoAddMonths(ISO.test(v.start_date || "") ? v.start_date : v.__date, v.term_months), -1), label: "انتهاء عقد الصيانة", warn: 30, notice: v.notice_days, renew: autoRenew(v), term: v.term_months }),
  development: (v) => ({ end: isoAddMonths(v.__date, v.start_deadline), label: "آخر موعد لبدء التنفيذ", warn: 60 }),
};

/** تاريخ انتهاء العقد ومهلة الإشعار (إن وُجدت) */
export function expiryOf(row) {
  const tpl = byId[row.data?.tpl], f = EXPIRY[row.data?.tpl];
  if (!tpl || !f || row.status === "void") return null;
  const v = values(tpl, row), e = f(v);
  if (!e.end || !ISO.test(e.end)) return null;
  const today = riyadhToday();
  // العقد المتجدد تلقائياً: ننقل تاريخ الانتهاء إلى نهاية الدورة الحالية
  let cycles = 0;
  while (e.renew && Number(e.term) > 0 && e.end < today && cycles < 50) { e.end = isoAddDays(isoAddMonths(isoAddDays(e.end, 1), e.term), -1); cycles++; }
  if (cycles) e.label += ` (تجدّد ${cycles === 1 ? "مرة" : cycles + " مرات"})`;
  const days = daysBetween(today, e.end);
  // للعقود المتجددة تلقائياً: آخر يوم للإشعار بعدم التجديد هو الأهم
  const noticeBy = e.renew && Number(e.notice) ? isoAddDays(e.end, -Number(e.notice)) : null;
  return { ...e, days, noticeBy, noticeDays: noticeBy ? daysBetween(today, noticeBy) : null };
}

export function expiryTag(x) {
  if (!x) return '<span class="muted">—</span>';
  if (x.days < 0) return `<span class="tag">انتهى</span> <small class="muted num">${fmtDate(x.end)}</small>`;
  if (x.days <= x.warn) return `<span class="tag cu">${x.renew ? "يتجدد بعد" : "باقي"} ${x.days} يوم</span> <small class="muted num">${fmtDate(x.end)}</small>`;
  return `<span class="num">${fmtDate(x.end)}</span>`;
}

/** تنبيهات العقود للرئيسية وصفحة التذكيرات */
export async function contractReminders() {
  const rows = await store.listDocuments({ type: "contract" }).catch(() => []);
  const out = [];
  for (const r of rows) {
    const x = expiryOf(r); if (!x) continue;
    const name = `${byId[r.data.tpl].title} مع ${r.party_name}`;
    if (x.noticeBy && x.noticeDays >= 0 && x.noticeDays <= 14)
      out.push({ kind: "soon", sort: x.noticeDays, href: `#contracts~${encodeURIComponent(r.ref_no)}`, text: `آخر موعد لإشعار عدم التجديد بعد ${x.noticeDays} يوم`, sub: `${name} · ${r.ref_no} · يتجدد تلقائياً في ${fmtDate(x.end)}` });
    else if (x.renew && x.days >= 0 && x.days <= x.warn)
      out.push({ kind: "soon", sort: x.days, href: `#contracts~${encodeURIComponent(r.ref_no)}`, text: `${name.split(" مع ")[0]} يتجدد تلقائياً خلال ${x.days} يوم`, sub: `${r.party_name} · ${r.ref_no} · فات موعد إشعار عدم التجديد` });
    else if (x.days >= -7 && x.days <= x.warn)
      out.push({ kind: x.days < 0 ? "late" : "soon", sort: x.days, href: `#contracts~${encodeURIComponent(r.ref_no)}`,
        text: x.days < 0 ? `${x.label}: انتهى منذ ${-x.days} يوم` : x.days === 0 ? `${x.label} اليوم` : `${x.label} خلال ${x.days} يوم`,
        sub: `${name} · ${r.ref_no} · ${fmtDate(x.end)}` });
  }
  return out;
}
const DESC = {
  brokerage: "تسويق حصري يمنع المالك من إعطاء العقار لمكتب آخر خلال المدة، ومرتبط بعقد المنصة",
  nda: "سرية مع شركة أو مؤسسة أو فرد أو وسيط أو شريك، مع عدم الالتفاف والشرط الجزائي",
  maintenance: "صيانة مع شركة أو مؤسسة أو مقاول أو فني مستقل، بمهل استجابة وغرامات",
  "broker-coop": "وسيط مرخّص يحيل ملاكاً لهجف مقابل نسبة من السعي، مع حماية الإحالات",
  "pm-contract": "إدارة عقار نيابة عن المالك مع الأتعاب وتحويل الإيجارات",
  development: "تطوير أرض مع مالكها بأربعة نماذج للعوض والتعاقد من الباطن",
  handover: "معاينة وتسليم أو استلام وحدة مع العدادات والمفاتيح وحالة كل بند",
};
const OWNER_TPLS = ["brokerage", "pm-contract", "development", "maintenance", "handover"];
const draftKey = (id) => `hjf_contract_draft_${id}`;

/* ================================================================== */
/* الأرشيف                                                             */
/* ================================================================== */
async function viewArchive(me, arg) {
  setHead("العقود والنماذج", "المستندات");
  const rows = await store.listDocuments({ type: "contract" });
  // آخر طلب توقيع إلكتروني لكل عقد
  const esign = {};
  if (can(me, "contracts.create")) (await store.esignList().catch(() => [])).forEach((q) => { const o = esign[q.document_id]; if (!o || o.created_at < q.created_at) esign[q.document_id] = q; });
  rows.forEach((r) => (r.esign = esign[r.id]));
  view.innerHTML = `
    ${can(me, "contracts.create") ? `<div class="tpls">${TEMPLATES.map((t) => `<a class="tpl" href="#contract-${t.id}"><b>${t.title}</b><span>${DESC[t.id]}</span><em>إنشاء ${t.kind === "form" ? "محضر" : "عقد"}</em></a>`).join("")}</div>` : ""}
    <div class="tools">
      <input class="in" id="q" type="search" placeholder="بحث بالاسم أو رقم العقد">
      <select class="in" id="ft"><option value="">كل الأنواع</option>${TEMPLATES.map((t) => `<option value="${t.id}">${t.title}</option>`).join("")}</select>
      <select class="in" id="fs"><option value="">كل الحالات</option><option value="unsigned">بانتظار التوقيع</option><option value="signed">موقّع ومؤرشف</option><option value="void">ملغى</option></select>
      <div class="sp"></div><span class="muted" id="cnt" style="font-size:15px"></span>
    </div>
    <section class="panel" id="list"></section>`;
  const draw = () => {
    const q = $("#q").value.trim().toLowerCase(), ft = $("#ft").value, fs = $("#fs").value;
    const f = rows.filter((r) => (!q || r.party_name.toLowerCase().includes(q) || r.ref_no.toLowerCase().includes(q) || JSON.stringify(r.data).toLowerCase().includes(q))
      && (!ft || r.data?.tpl === ft)
      && (!fs || (fs === "void" ? r.status === "void" : r.status !== "void" && (fs === "signed") === !!r.signed_at)));
    $("#cnt").textContent = `${f.length} مستند`;
    $("#list").innerHTML = !f.length ? '<div class="empty"><b>لا توجد عقود في الأرشيف</b>اختر نموذجاً من الأعلى لإنشاء أول عقد.</div>' :
      `<div class="scroll"><table class="t"><thead><tr><th>الرقم</th><th>النوع</th><th>الطرف</th><th>التاريخ</th><th class="hide-m">أصدره</th><th class="hide-m">الانتهاء</th><th>الحالة</th><th></th></tr></thead><tbody>
      ${f.map((r) => `<tr data-id="${r.id}" class="${r.status === "void" ? "void" : ""}"><td class="ref ltr">${esc(r.ref_no)}</td><td>${esc(byId[r.data?.tpl]?.title || "")}</td><td>${esc(r.party_name)}</td>
        <td class="num">${fmtDate(r.issue_date)}</td><td class="hide-m">${esc(r.created_by_name)}</td>
        <td class="hide-m">${expiryTag(expiryOf(r))}</td>
        <td>${statusTag(r)}</td>
        <td class="acts"><button class="btn ghost sm" data-act="pdf" title="تنزيل النسخة الصادرة">${icon("dl")}<span class="sr">تنزيل</span></button>
          ${r.signed_at && r.signed_name ? '<button class="btn ghost sm" data-act="signed">الموقّعة</button>' : ""}
          ${!r.signed_at && r.status !== "void" && can(me, "contracts.create") ? (r.esign?.status === "signed" ? '<button class="btn sm" data-act="finalize">اعتماد الموقّعة</button>'
            : `<button class="btn sec sm" data-act="esign">${r.esign?.status === "pending" ? "رابط جديد" : "توقيع إلكتروني"}</button><button class="btn ghost sm" data-act="upload">رفع الموقّعة</button>`) : ""}
          ${r.status !== "void" && can(me, "receipts.void") ? '<button class="btn ghost sm" data-act="void">إلغاء</button>' : ""}${r.status === "void" && can(me, "receipts.void") ? '<button class="btn ghost sm" data-act="trash">حذف</button>' : ""}</td></tr>`).join("")}
      </tbody></table></div>`;
    $$("[data-act]", view).forEach((b) => b.addEventListener("click", () => act(me, b, f.find((r) => r.id === b.closest("tr").dataset.id))));
  };
  ["q", "ft", "fs"].forEach((id) => $("#" + id).addEventListener("input", draw));
  if (arg) $("#q").value = arg;
  draw();
}

function statusTag(r) {
  if (r.status === "void") return '<span class="tag no">ملغى</span>';
  if (r.signed_at) return `<span class="tag ok">موقّع${r.esign?.status === "signed" ? " إلكترونياً" : ""}</span> <small class="muted num">${fmtDate(r.signed_at)}</small>`;
  const q = r.esign;
  if (q?.status === "signed") return `<span class="tag ok">وقّع الطرف الثاني</span> <small class="muted">اعتمد النسخة</small>`;
  if (q?.status === "pending") return q.expires_at < new Date().toISOString() ? '<span class="tag no">انتهى رابط التوقيع</span>' : '<span class="tag cu">أُرسل رابط التوقيع</span>';
  return '<span class="tag cu">بانتظار التوقيع</span>';
}

/** الجوال المناسب للطرف الثاني من بيانات العقد */
function partyPhone(row) {
  const d = row.data || {}, tpl = byId[d.tpl];
  const base = tpl?.partyKey?.replace(/_name$/, "");
  return d[`${base}_phone`] || d.party_phone || d.owner_phone || "";
}

function signUrl(token) {
  return new URL(`sign.html#t=${token}`, location.href.replace(/#.*$/, "")).href;
}

/* ---------- التوقيع الإلكتروني: ممثل هجف يوقّع، ثم يُرسل الرابط للطرف الثاني ---------- */
function esignDialog(me, row, reload) {
  const tpl = byId[row.data.tpl];
  modal(`<header><h3>توقيع إلكتروني: ${esc(row.ref_no)}</h3></header>
    <form class="db" id="ef" novalidate>
      <p class="muted" style="margin:0;font-size:15px">يوقّع ممثل هجف هنا، ثم يُرسل رابط خاص للطرف الثاني عبر واتساب فيطّلع على العقد كاملاً ويوقّع من جواله. بعد توقيعه تعتمد النسخة الموقّعة من الأرشيف.</p>
      ${row.esign?.status === "pending" ? '<div class="alert warn" style="font-size:14.5px">يوجد رابط سابق لم يُوقَّع بعد، وسيُلغى عند إنشاء الرابط الجديد.</div>' : ""}
      <div class="row c2"><label class="field"><span>ممثل هجف الموقّع</span><input class="in" name="signer" data-sg="hjf_rep_name" autocomplete="off" maxlength="80" value="${esc(row.data.hjf_rep_name || me.full_name)}"></label>
      <label class="field"><span>جوال ${esc(row.party_name)}</span><input class="in ltr" name="phone" value="${esc(partyPhone(row))}" placeholder="05XXXXXXXX" style="text-align:right"></label></div>
      <label class="field"><span>صلاحية الرابط</span><select class="in" name="days"><option value="3">٣ أيام</option><option value="7" selected>٧ أيام</option><option value="14">١٤ يوماً</option><option value="30">٣٠ يوماً</option></select></label>
      <div class="field"><span>توقيع ممثل هجف <button class="btn ghost sm" type="button" id="eclr" style="margin-inline-start:8px">مسح</button></span><canvas class="sigpad" id="epad"></canvas></div>
      <label class="chk"><input type="checkbox" name="auth"> أقرّ بأني مفوّض بالتوقيع عن شركة هجف العقارية على هذا ${tpl.kind === "form" ? "المحضر" : "العقد"}.</label>
      <div class="alert err" id="ee" hidden></div>
    </form>
    <footer><button class="btn" id="ego" type="button">توقيع وإنشاء الرابط</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    const pad = sigPad($("#epad", d)), f = $("#ef", d), ee = $("#ee", d);
    $("#eclr", d).addEventListener("click", () => pad.clear());
    $("#ego", d).addEventListener("click", async (e) => {
      const B = e.currentTarget;
      const phone = f.phone.value.trim() ? normalizePhone(f.phone.value) : null;
      const p = f.signer.value.trim().length < 3 ? "اكتب اسم ممثل هجف" : f.phone.value.trim() && !phone ? "رقم الجوال غير صحيح" : pad.isEmpty() ? "وقّع في المربع" : !f.auth.checked ? "يلزم الإقرار بالتفويض" : null;
      if (p) { ee.textContent = p; ee.hidden = false; return; }
      busy(B, true);
      try {
        if (row.esign?.status === "pending") await store.esignCancel(row.esign.id);
        const days = Number(f.days.value);
        const { token } = await store.esignCreate(row, { party_phone: phone, hjf_sig: pad.toDataURL(), hjf_signer: f.signer.value.trim(), days });
        sendDialog(row, tpl, signUrl(token), phone, days, reload);
      } catch (x) { ee.textContent = errText(x); ee.hidden = false; busy(B, false); }
    });
  });
}

function sendDialog(row, tpl, url, phone, days, reload) {
  const msg = `السلام عليكم ${row.party_name}،\nنرسل لكم ${tpl.title} رقم ${row.ref_no} من شركة هجف العقارية للاطلاع والتوقيع الإلكتروني من الرابط التالي:\n${url}\nصلاحية الرابط ${days} أيام. لأي استفسار: 0570707301`;
  const wa = `https://wa.me/${phone || ""}?text=${encodeURIComponent(msg)}`;
  modal(`<header><h3>الرابط جاهز</h3></header>
    <div class="db">
      <div class="alert ok" style="font-size:15px">وقّعت هجف. أرسل الرابط الآن للطرف الثاني، ولن يظهر هذا الرابط مرة أخرى (يمكنك إنشاء رابط جديد لاحقاً).</div>
      <input class="in ltr" id="lnk" readonly value="${esc(url)}" style="text-align:left;font-size:14px">
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <a class="btn" href="${esc(wa)}" target="_blank" rel="noopener">إرسال عبر واتساب</a>
        <button class="btn sec" type="button" id="cp">نسخ الرابط</button>
        ${DEMO ? '<button class="btn ghost" type="button" id="try">تجربة التوقيع كطرف ثانٍ</button>' : ""}
      </div>
      ${DEMO ? '<p class="muted" style="margin:0;font-size:14px">في النسخة التجريبية يعمل الرابط على هذا المتصفح فقط. بعد ربط قاعدة البيانات يعمل من أي جوال.</p>' : ""}
    </div>
    <footer><button class="btn sec" type="button" id="dn">تم</button></footer>`, (d) => {
    $("#cp", d).addEventListener("click", async () => { try { await navigator.clipboard.writeText(url); toast("نُسخ الرابط"); } catch { $("#lnk", d).select(); } });
    $("#dn", d).addEventListener("click", () => { dlg.close(); reload(); });
    // في النسخة التجريبية: صفحة الطرف الثاني داخل نافذة بحجم جوال
    $("#try", d)?.addEventListener("click", () => modal(`<header><h3>كما يراها الطرف الثاني على جواله</h3></header>
      <div style="padding:12px;display:flex;justify-content:center;background:#EFE8DF"><iframe src="${esc(url)}" title="صفحة التوقيع" style="width:390px;max-width:100%;height:70vh;border:1px solid #d8cbbd;border-radius:14px;background:#fff"></iframe></div>
      <footer><button class="btn sec" type="button" id="dn2">إغلاق</button></footer>`, (d2) => $("#dn2", d2).addEventListener("click", () => { dlg.close(); reload(); })));
  });
}

/** يُنتج النسخة الموقّعة إلكترونياً (التوقيعات في كل صفحة + شهادة التوقيع) ويؤرشفها */
async function finalizeSigned(row, b, reload) {
  const q = row.esign, tpl = byId[row.data.tpl];
  busy(b, true, "جارٍ الإعداد");
  try {
    const fp = await sha256Hex(docFingerprintText(row));
    if (q.doc_sha256 && fp !== q.doc_sha256) throw new Error("محتوى العقد تغيّر بعد التوقيع، فلا يمكن اعتماده");
    const sigs = { hjf: { img: q.hjf_sig, name: q.hjf_signer }, party: { img: q.party_sig, name: q.signer_name }, cert: { ...q, doc_sha256: q.doc_sha256 || fp } };
    const blob = await pagesToPdf(await renderContract(tpl, row, { sigs }), { ref: row.ref_no, title: `${row.ref_no} موقّع` });
    const file = new File([blob], `${row.ref_no}-signed.pdf`, { type: "application/pdf" });
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date(q.signed_at));
    await store.attachSigned(row, file, day);
    downloadBlob(blob, `${row.ref_no}-موقع.pdf`);
    toast("اعتُمدت النسخة الموقّعة إلكترونياً وأُرشفت"); reload();
  } catch (x) { toast(errText(x), true); busy(b, false); }
}

async function act(me, b, row) {
  const reload = () => dispatchEvent(new HashChangeEvent("hashchange"));
  if (b.dataset.act === "esign") return esignDialog(me, row, reload);
  if (b.dataset.act === "finalize") return finalizeSigned(row, b, reload);
  if (b.dataset.act === "pdf") {
    const o = await askPdf({ title: `تنزيل ${row.ref_no}` });
    if (!o) return;
    busy(b, true);
    try {
      const blob = await pagesToPdf(await renderContract(byId[row.data.tpl], row, o), { ref: row.ref_no });
      downloadBlob(blob, `${row.ref_no}${o.draft ? "-مسودة" : ""}.pdf`);
    } catch (x) { toast(errText(x), true); } finally { busy(b, false); }
  } else if (b.dataset.act === "signed") {
    previewOr({ key: "signed:" + (row.signed_path || row.id), get: () => store.signedUrl(row), name: row.signed_name || "", title: `${row.ref_no} (النسخة الموقّعة)` });
  } else if (b.dataset.act === "upload") {
    modal(`<header><h3>أرشفة النسخة الموقّعة من ${esc(row.ref_no)}</h3></header>
      <div class="db"><p class="muted" style="margin:0;font-size:15px">صوّر العقد بعد توقيع الطرفين وختمه، وارفعه هنا بصيغة PDF أو صورة. يُحفظ مع العقد ولا يمكن استبداله.</p>
        <input class="in" type="file" id="sf" accept="application/pdf,image/jpeg,image/png" style="padding:8px;height:auto">
        <label class="field"><span>تاريخ التوقيع</span><input class="in ltr" type="date" id="sd" value="${riyadhToday()}" style="text-align:right"></label>
        <div class="alert err" id="se" hidden></div></div>
      <footer><button class="btn" id="sgo" type="button">أرشفة</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
      $("#sgo", d).addEventListener("click", async (e) => {
        const B = e.currentTarget, file = $("#sf", d).files[0], se = $("#se", d);
        if (!file) { se.textContent = "اختر الملف"; se.hidden = false; return; }
        if (file.size > 10 * 1024 * 1024) { se.textContent = "حجم الملف أكبر من ١٠ ميجابايت"; se.hidden = false; return; }
        busy(B, true);
        try { await store.attachSigned(row, file, $("#sd", d).value); dlg.close(); toast("تمت أرشفة النسخة الموقّعة"); reload(); }
        catch (x) { se.textContent = errText(x); se.hidden = false; busy(B, false); }
      });
    });
  } else if (b.dataset.act === "void") {
    voidDialog(row, reload);
  } else if (b.dataset.act === "trash") {
    trashDocDialog(row, reload);
  }
}

/* ================================================================== */
/* إنشاء عقد من قالب                                                   */
/* ================================================================== */
// حقول العقود المكتوبة يدوياً التي تتكرر: كل حقل له قائمة محفوظة (الحقول المتشابهة تشترك في قائمة واحدة)
const SG = {
  city: "city", contract_city: "city", dispute_city: "city", work_city: "city", district: "district", deed_source: "deed_source",
  owner_bank: "bank", partner_bank: "bank", owner_nationality: "nationality", party_nationality: "nationality",
  owner_rep_capacity: "rep_title", owner_rep_title: "rep_title", party_rep_title: "rep_title", provider_rep_title: "rep_title", hjf_rep_title: "rep_title",
  owner_authority: "authority", party_authority: "authority", owners_authority: "authority", owner_rep_doc: "authority",
  hjf_rep_name: "hjf_rep_name", hjf_contact: "hjf_contact", hjf_referral_contact: "hjf_contact", provider_supervisor: "provider_supervisor",
  company_form: "company_form", classification_field: "classification_field", party_registrar: "party_registrar", party_role: "party_role", provider_trade: "provider_trade",
  platforms: "platforms", paid_ads: "paid_ads", photo_scope: "photo_scope", signboard: "signboard", social: "social", report_channel: "report_channel",
  units_type: "units_type", excluded_items: "excluded_items", docs_other: "docs_other", remotes: "remotes", lease_term: "lease_term",
  delay_penalty: "delay_penalty", payment_schedule: "payment_schedule", purpose_other: "purpose_other", unit: "property", property_name: "property",
};
function fieldHtml(f, v, tplId) {
  const val = v[f.k] ?? "";
  const sg = f.k === "extra_terms" ? ` data-sg="terms.${tplId}" data-sg-lines autocomplete="off"` : (!f.type || f.type === "text") && SG[f.k] ? ` data-sg="${SG[f.k]}" autocomplete="off"` : "";
  const style = f.ltr || f.type === "num" ? ' style="text-align:right"' : "";
  const cls = `in${f.ltr || f.type === "num" ? " ltr" : ""}`;
  let input;
  if (f.type === "select") input = `<select class="in" name="${f.k}">${f.options.map((o) => `<option value="${esc(o)}"${o === val ? " selected" : ""}>${esc(f.labels?.[o] || o)}</option>`).join("")}</select>`;
  else if (f.type === "multi") {
    const on = String(val).split("، ").filter(Boolean);
    input = `<div class="checks">${f.options.map((o) => `<label class="chk"><input type="checkbox" name="${f.k}" value="${esc(o)}"${on.includes(o) ? " checked" : ""}> ${esc(o)}</label>`).join("")}</div>`;
  }
  else if (f.type === "area") input = `<textarea class="in" name="${f.k}"${sg} rows="${f.rows || 2}" maxlength="${f.max || 600}"${f.ph ? ` placeholder="${esc(f.ph)}"` : ""}>${esc(val)}</textarea>`;
  else input = `<input class="${cls}" name="${f.k}"${sg} value="${esc(val)}"${f.type === "num" ? ' inputmode="decimal"' : ""}${f.ph ? ` placeholder="${esc(f.ph)}"` : ""} maxlength="200"${style}>`;
  const tag = f.type === "multi" ? "div" : "label";
  return `<${tag} class="field${f.small ? " sm" : ""}${f.type === "multi" || f.wide ? " wide" : ""}" data-k="${f.k}"><span>${esc(f.label)}${f.req ? " <em>*</em>" : ""}</span>${input}${f.hint ? `<small>${esc(f.hint)}</small>` : ""}</${tag}>`;
}

async function viewComposer(me, tpl, draftId) {
  if (!can(me, "contracts.create")) return (location.hash = "#contracts");
  setHead(`${tpl.title} جديد`, "العقود والنماذج");
  let saved = {};
  let draft = draftId ? await store.drafts.get(draftId).catch(() => null) : null;
  if (draftId && !draft) toast("المسودة غير موجودة أو صدر منها مستند", true);
  if (draft) { saved = draft.data || {}; setHead(`متابعة مسودة ${tpl.title}`, "المسودات"); }
  else try { saved = JSON.parse(localStorage.getItem(draftKey(tpl.id)) || "{}"); } catch {}
  const v = {};
  tpl.groups.forEach((g) => g.fields.forEach((f) => (v[f.k] = saved[f.k] ?? f.def ?? "")));
  // ربط العقد بملف مالك (يظهر في ملفه وتقاريره)
  const ownerTpl = OWNER_TPLS.includes(tpl.id) && can(me, "pm.view");
  const owners = ownerTpl ? await store.pm.list("pm_owners").catch(() => []) : [];
  const preRef = sessionStorage.getItem("hjf_owner_ref") || saved.owner_ref || "";
  sessionStorage.removeItem("hjf_owner_ref");
  view.innerHTML = `<div class="composer wide">
    <section class="panel"><form id="cf" novalidate>
      <fieldset><legend>تاريخ ${tpl.kind === "form" ? "المحضر" : "العقد"}</legend><label class="field"><span>التاريخ</span><input class="in ltr" type="date" name="__date" value="${saved.__date || riyadhToday()}" style="text-align:right"></label>
        ${owners.length ? `<label class="field"><span>ملف المالك <em>(اختياري، يربط العقد بملفه وتقاريره)</em></span><select class="in" name="owner_ref"><option value="">بدون ربط</option>${owners.map((x) => `<option value="${x.id}"${x.id === preRef ? " selected" : ""}>${esc(x.full_name)}</option>`).join("")}</select></label>` : ""}</fieldset>
      ${tpl.groups.map((g, i) => `<details class="grp"${i < 2 ? " open" : ""}><summary>${g.title}</summary><fieldset>${g.fields.map((f) => fieldHtml(f, v, tpl.id)).join("")}</fieldset></details>`).join("")}
      ${tpl.note ? `<div class="alert warn" style="margin:14px 18px 0;font-size:14.5px">${esc(tpl.note)}</div>` : ""}
      <div class="alert err" id="ce" hidden style="margin:14px 18px 0"></div>
      <div class="foot"><label class="chk" style="width:100%"><input type="checkbox" id="cstamp" checked> مختوم بختم الشركة عند الإصدار</label><button class="btn" type="submit">إصدار وتنزيل PDF</button><button class="btn sec" type="button" id="csave">حفظ كمسودة</button><button class="btn sec" type="button" id="cdraft">${icon("dl")}تنزيل مسودة PDF</button><button class="btn ghost" type="button" id="clr">تفريغ الحقول</button></div>
    </form></section>
    <div class="preview-wrap"><div class="lbl"><span>معاينة مباشرة · <b id="pc"></b></span><span>الحقول الفارغة تظهر نقاطاً للتعبئة اليدوية</span></div><div class="paper pages" id="paper"></div></div>
  </div>`;
  const f = $("#cf"), paper = $("#paper");
  const multi = tpl.groups.flatMap((g) => g.fields).filter((fd) => fd.type === "multi");
  const read = () => {
    const fd = new FormData(f), o = Object.fromEntries(fd);
    multi.forEach((m) => (o[m.k] = fd.getAll(m.k).join("، ")));
    return o;
  };
  const toggle = () => { const o = read(); tpl.groups.forEach((g) => g.fields.forEach((fd) => { const el = $(`[data-k="${fd.k}"]`, f); if (el) el.hidden = !matches(fd.when, o); })); };
  const doc = (o) => {
    const { __date, ...data } = o;
    tpl.groups.forEach((g) => g.fields.forEach((fd) => { if (!matches(fd.when, o)) delete data[fd.k]; }));
    return { doc_type: "contract", issue_date: __date, party_name: String(data[tpl.partyKey] || "").trim(), amount: null, data: { tpl: tpl.id, ...data } };
  };
  let seq = 0, timer;
  const draw = async () => {
    const my = ++seq; const o = read();
    if (!draft) localStorage.setItem(draftKey(tpl.id), JSON.stringify(o));
    toggle();
    const pages = await renderContract(tpl, doc(o), { draft: "preview" });
    if (my !== seq) return;
    const k = Math.min(1, (paper.clientWidth - 36) / 793.7);
    paper.replaceChildren(...pages.map((p) => { const w = document.createElement("div"); w.className = "pgwrap"; w.style.cssText = `width:${793.7 * k}px;height:${1122.5 * k}px`; p.style.transform = `scale(${k})`; p.style.transformOrigin = "top right"; w.appendChild(p); return w; }));
    $("#pc").textContent = `${pages.length} صفحة`;
  };
  // اختيار المالك يعبّئ اسمه وهويته وجواله إن كانت الخانات فارغة
  const fillOwner = () => {
    const x = owners.find((w) => w.id === f.owner_ref?.value); if (!x) return;
    [["owner_name", x.full_name], ["owner_id_no", x.national_id], ["owner_phone", x.phone ? localPhone(x.phone) : ""]].forEach(([k, val]) => { if (f[k] && !f[k].value.trim() && val) f[k].value = val; });
  };
  f.owner_ref?.addEventListener("change", () => { fillOwner(); draw(); });
  if (preRef) fillOwner();
  f.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(draw, 250); });
  $("#clr").addEventListener("click", () => { localStorage.removeItem(draftKey(tpl.id)); dispatchEvent(new HashChangeEvent("hashchange")); });
  // مسودة للمراجعة (العميل، المحامي) قبل الإصدار: لا تُحفظ ولا تأخذ رقماً
  $("#cdraft").addEventListener("click", async (e) => {
    const B = e.currentTarget; busy(B, true, "جارٍ الإعداد");
    try {
      const d = doc(read());
      const blob = await pagesToPdf(await renderContract(tpl, d, { draft: true }), { ref: "DRAFT", title: `مسودة ${tpl.title}` });
      downloadBlob(blob, `مسودة ${tpl.title}${d.party_name ? " - " + d.party_name : ""}.pdf`);
    } catch (x) { toast(errText(x), true); } finally { busy(B, false); }
  });
  // حفظ كمسودة في النظام: بلا رقم ولا ختم، وتُكمَل لاحقاً من صفحة المسودات
  $("#csave").addEventListener("click", async (e) => {
    const B = e.currentTarget, o = read(), d = doc(o);
    busy(B, true, "جارٍ الحفظ");
    try {
      draft = await store.drafts.save({ id: draft?.id, kind: "contract", tpl: tpl.id, title: `${tpl.title}${d.party_name ? " · " + d.party_name : ""}`, data: o });
      localStorage.removeItem(draftKey(tpl.id));
      history.replaceState(null, "", `#contract-${tpl.id}~${draft.id}`);
      toast("حُفظت المسودة. تجدها في صفحة المسودات");
    } catch (x) { toast(errText(x), true); } finally { busy(B, false); }
  });
  await draw();
  if (draft && sessionStorage.getItem("hjf_draft_pdf") === draft.id) { sessionStorage.removeItem("hjf_draft_pdf"); $("#cdraft").click(); }

  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const o = read(), d = doc(o), ce = $("#ce");
    const missing = tpl.groups.flatMap((g) => g.fields).filter((fd) => fd.req && matches(fd.when, o) && !String(o[fd.k] || "").trim()).map((fd) => fd.label);
    if (missing.length || d.party_name.length < 2) { ce.textContent = "أكمل: " + (missing.join("، ") || "اسم الطرف"); ce.hidden = false; return; }
    ce.hidden = true;
    const B = $('button[type="submit"]', f); busy(B, true, "جارٍ الإصدار");
    try {
      const stamp = $("#cstamp").checked;
      const row = await store.issueDocument(d);
      // الأرشيف يحفظ النسخة الرسمية المختومة، والتنزيل حسب اختيارك
      const official = await pagesToPdf(await renderContract(tpl, row), { ref: row.ref_no, title: row.ref_no });
      await store.attachPdf(row, official, await sha256Hex(new Uint8Array(await official.arrayBuffer())));
      const blob = stamp ? official : await pagesToPdf(await renderContract(tpl, row, { stamp: false }), { ref: row.ref_no, title: row.ref_no });
      downloadBlob(blob, `${row.ref_no}.pdf`);
      localStorage.removeItem(draftKey(tpl.id));
      if (draft) await store.drafts.markIssued(draft.id, row.ref_no).catch(() => {});
      toast(`صدر ${row.ref_no}. اطبعه للتوقيع، ثم ارفع النسخة الموقّعة من الأرشيف.`);
      location.hash = "#contracts";
    } catch (x) { ce.textContent = errText(x); ce.hidden = false; busy(B, false); }
  });
}

export const contractRoutes = {
  contracts: viewArchive,
  ...Object.fromEntries(TEMPLATES.map((t) => [`contract-${t.id}`, (me, a) => viewComposer(me, t, a)])),
};

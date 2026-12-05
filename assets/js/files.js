// المسودات المحفوظة، وملفات الموظفين (الهوية، الإقامة، الرخص...)
import { ROLES } from "./config.js";
import { store, can, riyadhToday, localPhone } from "./store.js";
import { $, $$, esc, view, setHead, fmtDate, fmtDT, toast, busy, errText, icon } from "./ui.js";
import { VOUCHER } from "./doc-receipt.js";
import { TEMPLATES } from "./contracts.js";
import { daysBetween } from "./pm.js";
import { deleteItemDialog } from "./trash.js";
import { fileThumb, bindThumbs, openPreview } from "./preview.js";

/* ================================================================== */
/* المسودات                                                            */
/* ================================================================== */
const TPL = Object.fromEntries(TEMPLATES.map((t) => [t.id, t.title]));
export const draftKind = (d) => (d.kind === "contract" ? TPL[d.tpl] || "عقد أو نموذج" : VOUCHER[d.kind]?.title || d.kind);
export const draftHref = (d) => (d.kind === "contract" ? `#contract-${d.tpl}~${d.id}` : `#${d.kind}-new~${d.id}`);
const canDraft = (me) => can(me, "receipts.create") || can(me, "payments.create") || can(me, "contracts.create");

async function viewDrafts(me) {
  if (!canDraft(me) && !can(me, "receipts.view_all")) return (location.hash = "#home");
  setHead("المسودات", "المستندات");
  const rows = await store.drafts.list();
  view.innerHTML = `<p class="muted" style="margin:0 0 14px;font-size:15px">المسودة لا تأخذ رقماً ولا ختماً، وملف PDF منها مكتوب عليه "مسودة، لا يُعتد بها نظامياً". افتحها لتكملها، وعند الإصدار تختفي من هنا.</p>
    <div class="tools"><input class="in" id="q" type="search" placeholder="بحث"><select class="in" id="k"><option value="">كل الأنواع</option><option value="receipt">سندات القبض</option><option value="payment">سندات الصرف</option><option value="contract">العقود والنماذج</option></select></div>
    <section class="panel" id="list"></section>`;
  const draw = () => {
    const q = $("#q").value.trim(), k = $("#k").value;
    const f = rows.filter((d) => (!k || d.kind === k) && (!q || (d.title + draftKind(d)).includes(q)));
    $("#list").innerHTML = !f.length ? '<div class="empty"><b>لا توجد مسودات</b>من أي سند أو عقد اضغط "حفظ كمسودة" لتكمله لاحقاً.</div>' :
      `<div class="scroll"><table class="t"><thead><tr><th>النوع</th><th>المسودة</th><th class="hide-m">بواسطة</th><th>آخر تعديل</th><th></th></tr></thead><tbody>
      ${f.map((d) => `<tr data-id="${d.id}"><td><span class="tag">${esc(draftKind(d))}</span></td><td><a href="${draftHref(d)}"><b style="font-weight:600">${esc(d.title || "بدون عنوان")}</b></a></td>
        <td class="hide-m">${esc(d.created_by_name || "")}</td><td class="num">${fmtDT(d.updated_at)}</td>
        <td class="acts">${d.created_by === me.id ? `<a class="btn sec sm" href="${draftHref(d)}">إكمال</a>` : `<a class="btn ghost sm" href="${draftHref(d)}">عرض</a>`}<button class="btn ghost sm" data-pdf>${icon("dl")}PDF مسودة</button>${d.created_by === me.id || can(me, "docs.restore") ? '<button class="btn ghost sm" data-del>حذف</button>' : ""}</td></tr>`).join("")}
      </tbody></table></div>`;
    $$("[data-pdf]", view).forEach((b) => b.addEventListener("click", () => { const d = rows.find((x) => x.id === b.closest("tr").dataset.id); sessionStorage.setItem("hjf_draft_pdf", d.id); location.hash = draftHref(d); }));
    $$("[data-del]", view).forEach((b) => b.addEventListener("click", () => { const d = rows.find((x) => x.id === b.closest("tr").dataset.id); deleteItemDialog("drafts", d.id, `مسودة ${draftKind(d)}`); }));
  };
  ["#q", "#k"].forEach((s) => $(s).addEventListener("input", draw)); draw();
}

/* ================================================================== */
/* ملفات الموظفين                                                       */
/* ================================================================== */
export const FILE_CATS = ["هوية", "إقامة", "جواز سفر", "رخصة فال", "رخصة قيادة", "عقد عمل", "شهادة", "تأمين طبي", "أخرى"];
export const EXPIRY_WARN = 60;
export const expTag = (d, today = riyadhToday()) => {
  if (!d) return '<span class="muted">—</span>';
  const n = daysBetween(today, d);
  return n < 0 ? `<span class="tag no">منتهية منذ ${-n} يوم</span>` : n <= EXPIRY_WARN ? `<span class="tag cu">تنتهي بعد ${n} يوم</span>` : `<span class="num">${fmtDate(d)}</span>`;
};
const kb = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} م.ب` : `${Math.max(1, Math.round(n / 1024))} ك.ب`);

async function viewStaffFiles(me) {
  if (!can(me, "staff.files")) return (location.hash = "#home");
  setHead("ملفات الموظفين", "الإدارة");
  const today = riyadhToday();
  const [staff, files] = await Promise.all([store.listStaff(), store.staffFiles.list()]);
  const by = {}; files.forEach((f) => (by[f.staff_id] ||= []).push(f));
  view.innerHTML = `<section class="panel"><div class="scroll"><table class="t click"><thead><tr><th>الموظف</th><th class="hide-m">المسمى</th><th>الملفات</th><th>انتهاء قريب</th><th></th></tr></thead><tbody>
    ${staff.map((s) => { const F = by[s.id] || [], soon = F.filter((f) => f.expires_on && daysBetween(today, f.expires_on) <= EXPIRY_WARN); return `<tr data-href="#staff-file~${s.id}">
      <td><a href="#staff-file~${s.id}"><b style="font-weight:600">${esc(s.full_name)}</b></a>${s.active ? "" : ' <span class="tag">موقوف</span>'}<br><small class="muted">${ROLES[s.role] || ""}</small></td>
      <td class="hide-m">${esc(s.job_title || "")}</td><td class="num">${F.length || '<span class="muted">لا يوجد</span>'}</td>
      <td>${soon.length ? soon.map((f) => `${esc(f.category)}: ${expTag(f.expires_on, today)}`).join("<br>") : '<span class="muted">—</span>'}</td>
      <td class="acts"><a class="btn sec sm" href="#staff-file~${s.id}">فتح الملف</a></td></tr>`; }).join("")}
    </tbody></table></div></section>`;
  $$("tr[data-href]", view).forEach((tr) => tr.addEventListener("click", (e) => { if (!e.target.closest("a")) location.hash = tr.dataset.href; }));
}

/** جدول مستندات موظف مع مصغّر لكل ملف يفتح المعاينة */
export function staffDocsPanel(rows, { today = riyadhToday(), canDel = false, empty = "لم يُرفع أي مستند لهذا الموظف بعد" } = {}) {
  return `<section class="panel"><header><h2>المستندات</h2><div class="sp"></div><span class="muted cnt" style="font-size:14px">${rows.length}</span></header>
    ${rows.length ? `<div class="scroll"><table class="t"><thead><tr><th>الملف</th><th>النوع</th><th class="hide-m">الرقم</th><th>الانتهاء</th><th class="hide-m">أُضيف</th><th></th></tr></thead><tbody>
    ${rows.map((f) => `<tr data-id="${f.id}"><td><div class="fcell">${fileThumb({ key: "staff:" + f.path, get: () => store.staffFiles.url(f), name: f.file_name || f.path, mime: f.mime, title: f.label })}
        <div><b style="font-weight:600">${esc(f.label)}</b>${f.note ? `<br><small class="muted">${esc(f.note)}</small>` : ""}<br><small class="muted ltr">${esc(f.file_name || "")}${f.size_bytes ? ` · ${kb(f.size_bytes)}` : ""}</small></div></div></td>
      <td><span class="tag">${esc(f.category)}</span></td>
      <td class="hide-m ltr num" style="text-align:right">${esc(f.doc_no || "")}</td><td>${expTag(f.expires_on, today)}</td><td class="hide-m num">${fmtDate(String(f.created_at).slice(0, 10))}</td>
      <td class="acts"><button class="btn sec sm" data-open>معاينة</button>${canDel ? '<button class="btn ghost sm" data-del>حذف</button>' : ""}</td></tr>`).join("")}
    </tbody></table></div>` : `<div class="empty">${empty}</div>`}
  </section>`;
}

/** نموذج رفع مستند (يُستخدم في ملف الموظف وفي صفحة حسابي) */
export const uploadPanel = (hint = "") => `<section class="panel"><header><h2>رفع مستند</h2></header>
  <form class="db" id="uf" novalidate style="padding:14px 16px;display:grid;gap:10px">
    ${hint ? `<p class="muted" style="margin:0;font-size:14px">${hint}</p>` : ""}
    <div class="row c2"><label class="field"><span>النوع</span><select class="in" name="category">${FILE_CATS.map((c) => `<option>${c}</option>`).join("")}</select></label>
    <label class="field"><span>الوصف</span><input class="in" name="label" data-sg="file.label" autocomplete="off" maxlength="120" placeholder="مثال: الهوية الوطنية"></label></div>
    <div class="row c2"><label class="field"><span>الرقم <em>(اختياري)</em></span><input class="in ltr" name="doc_no" maxlength="40" style="text-align:right"></label>
    <label class="field"><span>تاريخ الانتهاء <em>(للتنبيه)</em></span><input class="in ltr" type="date" name="expires_on" style="text-align:right"></label></div>
    <label class="field"><span>ملاحظة <em>(اختياري)</em></span><input class="in" name="note" data-sg="file.note" autocomplete="off" maxlength="300"></label>
    <label class="field"><span>الملف (PDF أو صورة، حتى ١٠ ميجا)</span><input class="in" type="file" name="file" accept="application/pdf,image/jpeg,image/png" style="padding:8px;height:auto"></label>
    <div id="upv" class="fgrid" hidden></div>
    <div class="alert err" id="ue" hidden></div>
    <button class="btn" type="submit">رفع المستند</button>
  </form></section>`;

/** يربط النموذج والجدول: الرفع، والمعاينة قبل الرفع وبعده، والحذف */
export function bindStaffDocs(staffId, rows, delName = "") {
  const f = $("#uf");
  if (f) {
    f.category.addEventListener("change", () => { if (!f.label.dataset.typed) f.label.value = f.category.value === "أخرى" ? "" : f.category.value; });
    f.label.addEventListener("input", () => (f.label.dataset.typed = "1"));
    f.label.value = f.category.value;
    let local;
    f.file.addEventListener("change", () => {
      const file = f.file.files[0], pv = $("#upv"); if (local) URL.revokeObjectURL(local); local = null;
      if (!file || !["application/pdf", "image/jpeg", "image/png"].includes(file.type)) { pv.hidden = true; pv.innerHTML = ""; return; }
      local = URL.createObjectURL(file);
      pv.innerHTML = `<div class="fcell">${fileThumb({ key: "local:" + local, get: async () => local, name: file.name, mime: file.type, title: file.name, size: "md" })}<small class="muted">اضغط على الملف لمعاينته قبل الرفع</small></div>`;
      pv.hidden = false; bindThumbs(pv);
    });
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const file = f.file.files[0], ue = $("#ue"), label = f.label.value.trim();
      const p = !file ? "اختر الملف" : !["application/pdf", "image/jpeg", "image/png"].includes(file.type) ? "الملف يجب أن يكون PDF أو صورة JPG/PNG" : file.size > 10485760 ? "حجم الملف أكبر من ١٠ ميجا" : label.length < 2 ? "اكتب وصف المستند" : null;
      if (p) { ue.textContent = p; ue.hidden = false; return; }
      const B = $('button[type="submit"]', f); busy(B, true, "جارٍ الرفع");
      try {
        await store.staffFiles.upload(staffId, file, { category: f.category.value, label, doc_no: f.doc_no.value.trim() || null, expires_on: f.expires_on.value || null, note: f.note.value.trim() || null });
        toast("تم رفع المستند"); dispatchEvent(new HashChangeEvent("hashchange"));
      } catch (x) { ue.textContent = errText(x); ue.hidden = false; busy(B, false); }
    });
  }
  bindThumbs(view);
  const rowOf = (b) => rows.find((x) => x.id === b.closest("tr").dataset.id);
  $$("[data-open]", view).forEach((b) => b.addEventListener("click", () => { const r = rowOf(b); openPreview({ key: "staff:" + r.path, get: () => store.staffFiles.url(r), name: r.file_name || r.path, mime: r.mime, title: r.label }); }));
  $$("[data-del]", view).forEach((b) => b.addEventListener("click", () => { const r = rowOf(b); deleteItemDialog("staff_files", r.id, `${r.label}${delName ? ` (${delName})` : ""}`); }));
}
const sortDocs = (files) => [...files].sort((a, b) => a.category.localeCompare(b.category) || b.created_at.localeCompare(a.created_at));

async function viewStaffFile(me, id) {
  if (!can(me, "staff.files")) return (location.hash = "#home");
  const today = riyadhToday();
  const [staff, files] = await Promise.all([store.listStaff(), store.staffFiles.list(id)]);
  const s = staff.find((x) => x.id === id);
  if (!s) { setHead("ملفات الموظفين", "موظف غير موجود"); view.innerHTML = '<div class="empty"><b>الموظف غير موجود</b><a href="#staff-files">رجوع</a></div>'; return; }
  setHead(s.full_name, `الملف الشخصي · ${ROLES[s.role] || ""}`);
  const rows = sortDocs(files);
  view.innerHTML = `<div class="lease-top"><a class="btn ghost sm" href="#staff-files">كل الموظفين</a></div>
    <div class="grid2">
      ${staffDocsPanel(rows, { today, canDel: true })}
      <div>
        <section class="panel"><header><h2>بيانات الموظف</h2></header><div class="pad"><dl class="kv">
          <dt>الاسم</dt><dd>${esc(s.full_name)}</dd><dt>الجوال</dt><dd class="ltr" style="text-align:right">${s.phone ? localPhone(s.phone) : ""}</dd>
          <dt>المسمى</dt><dd>${esc(s.job_title || "—")}</dd><dt>الدور</dt><dd>${ROLES[s.role] || ""}</dd><dt>الحالة</dt><dd>${s.active ? "نشط" : "موقوف"}</dd></dl></div></section>
        ${uploadPanel()}
      </div>
    </div>`;
  bindStaffDocs(s.id, rows, s.full_name);
}

export const fileRoutes = { drafts: viewDrafts, "staff-files": viewStaffFiles, "staff-file": viewStaffFile };

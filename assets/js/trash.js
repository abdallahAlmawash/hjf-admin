// الإلغاء والحذف وسلة المحذوفات (للمدير العام): لا شيء يُمسح نهائياً من اللوحة
import { store, can } from "./store.js";
import { $, $$, esc, view, dlg, icon, toast, modal, busy, errText, fmtDate, fmtDT, setHead } from "./ui.js";
import { sar } from "./tafqeet.js";
import { reasonFields, readReason } from "./reasons.js";
import { renderReceipt } from "./doc-receipt.js";
import { renderContract } from "./doc-contract.js";
import { renderToPdf, pagesToPdf, downloadBlob } from "./pdf.js";
import { askPdf } from "./pdfopts.js";

const DOC_LABEL = { receipt: "سند قبض", payment: "سند صرف", contract: "عقد / نموذج", invoice: "فاتورة" };
export const ITEM_LABEL = { org_reminders: "تذكير مهم", fin_deals: "صفقة وعمولة", fin_entries: "قيد في الدفتر", pm_owner_expenses: "مصروف على عقار مالك", gl_entries: "قيد في دفتر المدير المالي", pm_leases: "عقد إيجار", drafts: "مسودة", staff_files: "مستند موظف", pm_ejar_payments: "سداد عبر إيجار", pm_properties: "عقار مُدار", pm_owner_docs: "كشف أو تقرير مالك" };
const FIELD = {
  title: "العنوان", description: "البيان", name: "الاسم", category: "النوع", amount: "المبلغ", debit: "مدين", credit: "دائن", entry_date: "التاريخ", spent_on: "التاريخ",
  deal_date: "التاريخ", deal_type: "نوع الصفقة", client: "العميل", deal_value: "قيمة الصفقة", commission: "العمولة", employee_pct: "نسبة الموظف", note: "ملاحظة", notes: "ملاحظات",
  reason: "السبب", ref: "المرجع", ref_no: "المرجع", party: "الطرف", account: "الحساب", direction: "الحركة", expires_on: "تاريخ الانتهاء", remind_days: "التذكير قبل (يوم)",
  unit_label: "الوحدة", ejar_no: "رقم عقد إيجار", usage: "نوع العقد", start_date: "البداية", end_date: "النهاية", annual_rent: "الإيجار السنوي", cycle: "الدفع", deposit: "التأمين", status: "الحالة", auto_renew: "تجديد تلقائي", file_name: "ملف العقد", label: "الوصف", doc_no: "الرقم", expires_on: "تاريخ الانتهاء", kind: "النوع",
};
const HIDE = new Set(["id", "created_by", "created_at", "updated_by", "updated_at", "owner_id", "lease_id", "employee_id", "seq", "batch", "extra", "tenant_id", "file_path", "renew_decision", "notes_updated_at", "staff_id", "path", "mime", "size_bytes", "uploaded_by", "data", "tpl", "installment_id"]);

const reload = () => dispatchEvent(new HashChangeEvent("hashchange"));
const showErr = (d, m) => { const e = $("#rsErr", d); e.textContent = m; e.hidden = false; };

/** إلغاء سند أو عقد: سبب من القائمة + تفاصيل */
export function voidDialog(row, done = reload) {
  const kind = `void.${row.doc_type}`;
  modal(`<header><h3>إلغاء ${esc(row.ref_no)}</h3></header>
    <div class="db">
      <div class="alert warn">الإلغاء نهائي. يبقى المستند محفوظاً بختم "ملغى" ويظهر ملغى عند التحقق منه.${row.doc_type === "receipt" ? " إذا كان مربوطاً بدفعة إيجار ترجع الدفعة غير مدفوعة." : row.doc_type === "payment" ? " إذا كان صرف عمولة ترجع العمولة مستحقة." : ""}</div>
      ${reasonFields(kind)}
      <div class="alert err" id="rsErr" hidden></div>
    </div>
    <footer><button class="btn danger" id="rsGo" type="button">تأكيد الإلغاء</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    $("#rsGo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, r = readReason(d);
      if (r.error) return showErr(d, r.error);
      busy(B, true);
      try { await store.voidDocument(row.id, r.full); dlg.close(); toast("تم الإلغاء"); done(); }
      catch (x) { showErr(d, errText(x)); busy(B, false); }
    });
  });
}

/** حذف مستند ملغى: يختفي من القائمة ويذهب للمحذوفات */
export function trashDocDialog(row, done = reload) {
  modal(`<header><h3>حذف ${esc(row.ref_no)} من القائمة</h3></header>
    <div class="db">
      <div class="alert warn">ينتقل المستند إلى سلة المحذوفات عند المدير العام، ويستطيع الاطلاع عليه واسترجاعه. رقمه يبقى محجوزاً، ورمز التحقق يظهره ملغى.</div>
      ${reasonFields("trash.doc", "سبب الحذف")}
      <div class="alert err" id="rsErr" hidden></div>
    </div>
    <footer><button class="btn danger" id="rsGo" type="button">حذف</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    $("#rsGo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, r = readReason(d);
      if (r.error) return showErr(d, r.error);
      busy(B, true);
      try { await store.trashDocument(row.id, r.code, r.text); dlg.close(); toast("نُقل إلى المحذوفات"); done(); }
      catch (x) { showErr(d, errText(x)); busy(B, false); }
    });
  });
}

/** حذف أي سجل آخر (تذكير، صفقة، قيد، مصروف...) */
export function deleteItemDialog(table, id, what, done = reload, run) {
  modal(`<header><h3>حذف ${esc(what)}</h3></header>
    <div class="db">
      <div class="alert warn">يُنقل إلى سلة المحذوفات عند المدير العام، ويمكن استرجاعه كما كان.</div>
      ${reasonFields(`del.${table}`, "سبب الحذف")}
      <div class="alert err" id="rsErr" hidden></div>
    </div>
    <footer><button class="btn danger" id="rsGo" type="button">حذف</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    $("#rsGo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, r = readReason(d);
      if (r.error) return showErr(d, r.error);
      busy(B, true);
      try { await (run ? run(r) : store.deleteItem(table, id, r.code, r.text)); dlg.close(); toast("نُقل إلى المحذوفات"); done(); }
      catch (x) { showErr(d, errText(x)); busy(B, false); }
    });
  });
}

/* ================================================================== */
/* سلة المحذوفات                                                        */
/* ================================================================== */
const fieldVal = (k, v) => v == null || v === "" ? "" : typeof v === "boolean" ? (v ? "نعم" : "لا") : /^(amount|debit|credit|commission|deal_value|annual_rent|deposit)$/.test(k) ? sar(v) : /date|_on$/.test(k) ? fmtDate(v) : String(v);
const itemRows = (t) => Object.entries(t.payload || {}).filter(([k, v]) => !HIDE.has(k) && v != null && v !== "" && typeof v !== "object").map(([k, v]) => [FIELD[k] || k, fieldVal(k, v)]);

async function viewTrash(me) {
  if (!can(me, "docs.restore")) return (location.hash = "#home");
  setHead("سلة المحذوفات", "الإدارة");
  const { docs, items } = await store.listTrash();
  view.innerHTML = `
    <p class="muted" style="margin:0 0 16px;font-size:13.5px">كل ما يحذفه أي موظف يصل هنا، ولا يراه غيرك. تقدر تطّلع عليه وتنزّله وتعرف من حذفه ولماذا، وتسترجعه فيرجع لمكانه كما كان.</p>
    <section class="panel" style="margin-bottom:20px"><header><h2>السندات والعقود المحذوفة</h2><div class="sp"></div><span class="muted" style="font-size:12.5px">${docs.length}</span></header>
      ${docs.length ? `<div class="scroll"><table class="t"><thead><tr><th>المستند</th><th>الطرف</th><th class="amt">المبلغ</th><th>سبب الإلغاء</th><th>حذفه</th><th>سبب الحذف</th><th></th></tr></thead><tbody>
      ${docs.map((r) => `<tr data-id="${r.id}"><td><b style="font-weight:600">${DOC_LABEL[r.doc_type] || ""}</b><br><span class="ref ltr" style="font-size:12.5px">${esc(r.ref_no)}</span><br><small class="muted">${fmtDate(r.issue_date)} · أصدره ${esc(r.created_by_name)}</small></td>
        <td>${esc(r.party_name)}</td><td class="amt ltr">${r.amount ? sar(r.amount) : ""}</td><td style="max-width:220px;font-size:13px">${esc(r.void_reason || "")}</td>
        <td>${esc(r.deleted_by_name)}<br><small class="muted">${fmtDT(r.deleted_at)}</small></td>
        <td style="max-width:220px;font-size:13px"><b style="font-weight:600">${esc(r.delete_code || "")}</b>${r.delete_reason ? `<br>${esc(r.delete_reason)}` : ""}</td>
        <td class="acts"><button class="btn ghost sm" data-dl>${icon("dl")}<span class="sr">تنزيل</span></button><button class="btn sec sm" data-rd>استرجاع</button></td></tr>`).join("")}
      </tbody></table></div>` : '<div class="empty">لا توجد مستندات محذوفة</div>'}
    </section>
    <section class="panel"><header><h2>سجلات أخرى محذوفة</h2><div class="sp"></div><span class="muted" style="font-size:12.5px">${items.length}</span></header>
      ${items.length ? `<div class="scroll"><table class="t"><thead><tr><th>النوع</th><th>البيان</th><th>حذفه</th><th>سبب الحذف</th><th></th></tr></thead><tbody>
      ${items.map((t) => `<tr data-t="${t.id}"><td>${esc(ITEM_LABEL[t.src_table] || t.src_table)}</td><td>${esc(t.title || "")}${t.payload?.amount || t.payload?.debit || t.payload?.credit ? `<br><small class="muted ltr">${sar(t.payload.amount || t.payload.debit || t.payload.credit)}</small>` : ""}</td>
        <td>${esc(t.deleted_by_name)}<br><small class="muted">${fmtDT(t.deleted_at)}</small></td>
        <td style="max-width:260px;font-size:13px"><b style="font-weight:600">${esc(t.reason_code || "")}</b>${t.reason ? `<br>${esc(t.reason)}` : ""}</td>
        <td class="acts"><button class="btn ghost sm" data-show>عرض</button><button class="btn ghost sm" data-csv>${icon("dl")}<span class="sr">تنزيل</span></button><button class="btn sec sm" data-ri>استرجاع</button></td></tr>`).join("")}
      </tbody></table></div>` : '<div class="empty">لا توجد سجلات محذوفة</div>'}
    </section>`;

  const confirmRestore = (what, run) => modal(`<header><h3>استرجاع ${esc(what)}</h3></header><div class="db"><p style="margin:0">يرجع لمكانه الأصلي كما كان قبل الحذف.</p><div class="alert err" id="rsErr" hidden></div></div>
    <footer><button class="btn" id="go" type="button">استرجاع</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    $("#go", d).addEventListener("click", async (e) => {
      const B = e.currentTarget; busy(B, true);
      try { await run(); dlg.close(); toast("تم الاسترجاع"); reload(); } catch (x) { showErr(d, errText(x)); busy(B, false); }
    });
  });

  $$("[data-rd]", view).forEach((b) => b.addEventListener("click", () => { const r = docs.find((x) => x.id === b.closest("tr").dataset.id); confirmRestore(r.ref_no, () => store.restoreDocument(r.id)); }));
  $$("[data-dl]", view).forEach((b) => b.addEventListener("click", async () => {
    const r = docs.find((x) => x.id === b.closest("tr").dataset.id);
    const o = await askPdf({ title: `تنزيل ${r.ref_no}` }); if (!o) return;
    busy(b, true);
    try {
      const { tplById } = await import("./contracts.js");
      const blob = r.doc_type === "contract" ? await pagesToPdf(await renderContract(tplById[r.data?.tpl], r, o), { ref: r.ref_no }) : await renderToPdf(renderReceipt(r, o), { ref: r.ref_no, title: r.ref_no });
      downloadBlob(blob, `${r.ref_no}${o.draft ? "-مسودة" : ""}.pdf`);
    } catch (x) { toast(errText(x), true); } finally { busy(b, false); }
  }));
  const itemOf = (b) => items.find((x) => x.id === b.closest("tr").dataset.t);
  $$("[data-ri]", view).forEach((b) => b.addEventListener("click", () => { const t = itemOf(b); confirmRestore(ITEM_LABEL[t.src_table] || "السجل", () => store.restoreItem(t.id)); }));
  $$("[data-show]", view).forEach((b) => b.addEventListener("click", () => {
    const t = itemOf(b);
    modal(`<header><h3>${esc(ITEM_LABEL[t.src_table] || "سجل محذوف")}</h3></header><div class="db">
      <dl class="kv">${itemRows(t).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}
      <dt>حذفه</dt><dd>${esc(t.deleted_by_name)} · ${fmtDT(t.deleted_at)}</dd><dt>سبب الحذف</dt><dd>${esc(t.reason_code || "")}${t.reason ? ": " + esc(t.reason) : ""}</dd></dl></div>
      <footer><button class="btn sec" data-close type="button">إغلاق</button></footer>`);
  }));
  $$("[data-csv]", view).forEach((b) => b.addEventListener("click", () => {
    const t = itemOf(b);
    const rows = [["البند", "القيمة"], ["النوع", ITEM_LABEL[t.src_table] || t.src_table], ...itemRows(t), ["حذفه", t.deleted_by_name], ["وقت الحذف", fmtDT(t.deleted_at)], ["سبب الحذف", t.reason_code || ""], ["التفاصيل", t.reason || ""]];
    const csv = "﻿" + rows.map((r) => r.map((c) => `"${String(c ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
    downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), `محذوف - ${ITEM_LABEL[t.src_table] || t.src_table} - ${(t.deleted_at || "").slice(0, 10)}.csv`);
  }));
}

export const trashRoutes = { trash: viewTrash };

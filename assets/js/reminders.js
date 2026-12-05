// التذكيرات المهمة: تراخيص فال، السجل التجاري، تصاريح الإعلانات، وغيرها
import { store, can, riyadhToday } from "./store.js";
import { $, $$, esc, view, dlg, icon, toast, modal, busy, errText, fmtDate, setHead } from "./ui.js";
import { daysBetween, loadAll, leaseState } from "./pm.js";
import { expiryOf, expiryTag, tplById } from "./contracts.js";
import { deleteItemDialog } from "./trash.js";

export const CATS = { fal: "رخصة فال", cr: "السجل التجاري", ad: "تصريح إعلان", gov: "اشتراك أو رخصة حكومية", other: "أخرى" };
const T = "org_reminders";

function state(r, today) {
  if (!r.expires_on) return { cls: "soon", tag: '<span class="tag cu">أدخل تاريخ الانتهاء</span>', d: -99999 };
  const d = daysBetween(today, r.expires_on);
  if (d < 0) return { cls: "late", tag: `<span class="tag no">منتهٍ منذ ${-d} يوم</span>`, d };
  if (d <= (r.remind_days ?? 60)) return { cls: "soon", tag: `<span class="tag cu">ينتهي خلال ${d} يوم</span>`, d };
  return { cls: "", tag: `<span class="tag ok">سارٍ، باقي ${d} يوم</span>`, d };
}

export async function orgReminders() {
  const today = riyadhToday();
  const rows = await store.pm.list(T).catch(() => []);
  return rows.map((r) => ({ r, s: state(r, today) })).filter(({ s }) => s.cls)
    .map(({ r, s }) => ({ kind: s.cls, sort: s.d, href: "#reminders",
      text: !r.expires_on ? `${r.title}: لم يُسجَّل تاريخ الانتهاء` : s.d < 0 ? `انتهى ${r.title}` : `${r.title} ينتهي خلال ${s.d} يوم`,
      sub: [CATS[r.category], r.ref_no, r.expires_on ? `الانتهاء ${fmtDate(r.expires_on)}` : ""].filter(Boolean).join(" · ") }));
}

async function viewReminders(me) {
  const m = can(me, "pm.manage");
  setHead("التذكيرات المهمة", "الإدارة", m ? `<button class="btn" id="add">${icon("plus")}إضافة تذكير</button>` : "");
  const today = riyadhToday();
  const rows = (await store.pm.list(T)).map((r) => ({ ...r, s: state(r, today) })).sort((a, b) => a.s.d - b.s.d);
  view.innerHTML = `<section class="panel">${!rows.length ? '<div class="empty"><b>لا توجد تذكيرات</b>أضف تواريخ انتهاء الرخص والتصاريح ليصلك تنبيه قبلها.</div>' :
    `<div class="scroll"><table class="t"><thead><tr><th>البند</th><th>النوع</th><th class="hide-m">الرقم</th><th>تاريخ الانتهاء</th><th class="hide-m">التنبيه قبل</th><th>الحالة</th><th></th></tr></thead><tbody>
    ${rows.map((r) => `<tr data-id="${r.id}"><td><b style="font-weight:600">${esc(r.title)}</b>${r.notes ? `<br><small class="muted">${esc(r.notes)}</small>` : ""}</td><td>${CATS[r.category] || ""}</td>
      <td class="hide-m ltr num" style="text-align:right">${esc(r.ref_no || "")}</td><td class="num">${r.expires_on ? fmtDate(r.expires_on) : "—"}</td>
      <td class="hide-m num">${r.remind_days ?? 60} يوم</td><td>${r.s.tag}</td><td class="acts">${m ? '<button class="btn ghost sm" data-edit>تعديل</button><button class="btn ghost sm" data-del>حذف</button>' : ""}</td></tr>`).join("")}
    </tbody></table></div>`}</section>
    ${await contractsPanel()}
    <p class="muted" style="font-size:14.5px;margin-top:12px">تظهر هذه التذكيرات في الصفحة الرئيسية لكل من يملك صلاحية إدارة الأملاك، قبل موعد الانتهاء بالمدة المحددة.</p>`;
  const reload = () => dispatchEvent(new HashChangeEvent("hashchange"));
  $("#add")?.addEventListener("click", () => editDialog(null, reload));
  $$("[data-edit]", view).forEach((b) => b.addEventListener("click", () => editDialog(rows.find((r) => r.id === b.closest("tr").dataset.id), reload)));
  $$("[data-del]", view).forEach((b) => b.addEventListener("click", () => { const r = rows.find((x) => x.id === b.closest("tr").dataset.id); deleteItemDialog(T, r.id, `التذكير: ${r.title}`, reload); }));
}

function editDialog(r, done) {
  modal(`<header><h3>${r ? "تعديل تذكير" : "إضافة تذكير"}</h3></header>
    <form class="db" id="rf" novalidate>
      <label class="field"><span>البند</span><input class="in" name="title" data-sg="reminder.title" autocomplete="off" maxlength="80" value="${esc(r?.title || "")}" placeholder="مثال: تصريح إعلان لوحة أدوار القيروان"></label>
      <div class="row c2"><label class="field"><span>النوع</span><select class="in" name="category">${Object.entries(CATS).map(([k, v]) => `<option value="${k}"${r?.category === k ? " selected" : ""}>${v}</option>`).join("")}</select></label>
      <label class="field"><span>الرقم <em>(اختياري)</em></span><input class="in ltr" name="ref_no" maxlength="40" value="${esc(r?.ref_no || "")}" style="text-align:right"></label></div>
      <div class="row c2"><label class="field"><span>تاريخ الانتهاء</span><input class="in ltr" type="date" name="expires_on" value="${r?.expires_on || ""}" style="text-align:right"></label>
      <label class="field"><span>نبّهني قبل (يوم)</span><input class="in ltr" name="remind_days" inputmode="numeric" value="${r?.remind_days ?? 60}" style="text-align:right"></label></div>
      <label class="field"><span>ملاحظات <em>(اختياري)</em></span><input class="in" name="notes" data-sg="reminder.notes" autocomplete="off" maxlength="140" value="${esc(r?.notes || "")}"></label>
      <div class="alert err" id="re" hidden></div>
    </form>
    <footer><button class="btn" id="rgo" type="button">حفظ</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    $("#rgo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget;
      const v = Object.fromEntries(new FormData($("#rf", d))); const re = $("#re", d);
      const days = Number(v.remind_days);
      const p = v.title.trim().length < 2 ? "اكتب البند" : !(days >= 1 && days <= 365) ? "مدة التنبيه بين ١ و٣٦٥ يوماً" : null;
      if (p) { re.textContent = p; re.hidden = false; return; }
      const row = { title: v.title.trim(), category: v.category, ref_no: v.ref_no.trim() || null, expires_on: v.expires_on || null, remind_days: days, notes: v.notes.trim() || null };
      busy(B, true);
      try { r ? await store.pm.update(T, r.id, row) : await store.pm.insert(T, row); dlg.close(); toast("تم الحفظ"); done(); }
      catch (x) { re.textContent = errText(x); re.hidden = false; busy(B, false); }
    });
  });
}

/** كل ما له تاريخ انتهاء: العقود المصدرة من اللوحة وعقود الإيجار */
async function contractsPanel() {
  const docs = (await store.listDocuments({ type: "contract" }).catch(() => [])).map((r) => ({ r, x: expiryOf(r) })).filter((o) => o.x)
    .map(({ r, x }) => ({ title: tplById[r.data.tpl].title, party: r.party_name, ref: r.ref_no, d: x.days, tag: expiryTag(x), label: x.label,
      note: x.noticeBy ? `يتجدد تلقائياً. آخر موعد لإشعار عدم التجديد ${fmtDate(x.noticeBy)}` : "" }));
  const today = riyadhToday();
  const leases = ((await loadAll().catch(() => null))?.leases || []).filter((l) => l.status === "active").sort((a, b) => a.end_date.localeCompare(b.end_date));
  const rows = docs.sort((a, b) => (a.d < -30) - (b.d < -30) || a.d - b.d);
  return `<section class="panel" style="margin-top:20px"><header><h2>انتهاء العقود</h2><div class="sp"></div><a class="btn ghost sm" href="#contracts">الأرشيف</a></header>
    ${!rows.length && !leases.length ? '<div class="empty">لا توجد عقود لها تاريخ انتهاء بعد</div>' : `<div class="scroll"><table class="t"><thead><tr><th>العقد</th><th>الطرف</th><th class="hide-m">الرقم</th><th>الانتهاء</th></tr></thead><tbody>
    ${leases.map((l) => `<tr><td><b style="font-weight:600">عقد إيجار: ${esc(l.unit_label)}</b><br><small class="muted">المستأجر ${esc(l.tenant?.full_name || "")} · المالك ${esc(l.owner?.full_name || "")}</small></td><td>${esc(l.tenant?.full_name || "")}</td><td class="hide-m ltr num">${esc(l.ejar_no || "")}</td><td>${leaseState(l, today)} <small class="muted num">${fmtDate(l.end_date)}</small></td></tr>`).join("")}
    ${rows.map((o) => `<tr><td><b style="font-weight:600">${esc(o.title)}</b><br><small class="muted">${esc(o.label)}${o.note ? " · " + esc(o.note) : ""}</small></td><td>${esc(o.party)}</td><td class="hide-m ref ltr">${esc(o.ref)}</td><td>${o.tag}</td></tr>`).join("")}
    </tbody></table></div>`}
    <p class="muted" style="font-size:14px;margin:10px 18px 14px">تنبيه الحصرية قبل ١٤ يوماً، والسرية والصيانة وإدارة الأملاك والتعاون قبل ٣٠ يوماً، وعقود الإيجار قبل ٦٠ يوماً. وللعقود المتجددة تلقائياً يأتي التنبيه قبل آخر موعد لإشعار عدم التجديد.</p></section>`;
}

export const reminderRoutes = { reminders: viewReminders };

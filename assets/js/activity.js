// سجل النشاط وأداء الموظفين
import { store, can, riyadhToday } from "./store.js";
import { $, esc, view, fmtDT, setHead } from "./ui.js";
import { sar } from "./tafqeet.js";

const ACTIONS = {
  "auth.login": "تسجيل دخول", "auth.password_changed": "تغيير كلمة المرور", "document.issue": "إصدار مستند", "document.void": "إلغاء مستند", "document.signed": "أرشفة نسخة موقّعة", "esign.create": "إرسال رابط توقيع إلكتروني", "esign.signed": "توقيع إلكتروني من الطرف الثاني", "esign.cancelled": "إلغاء رابط توقيع", "fin.entry": "قيد محاسبي", "fin.reverse": "عكس قيد", "fin.note": "ملاحظة على قيد",
  "staff.create": "إضافة موظف", "staff.activate": "تفعيل موظف", "staff.deactivate": "إيقاف موظف", "staff.set_role": "تغيير دور", "staff.reset_password": "إعادة تعيين كلمة مرور",
};
const actionLabel = (a) => ACTIONS[a] || (a.startsWith("pm.insert.") ? "إضافة سجل في إدارة الأملاك" : a);

async function viewActivity(me) {
  setHead("سجل النشاط والأداء", "الإدارة");
  const [log, staff, rc, py, ct] = await Promise.all([store.listAudit(), store.listStaff(),
    store.listDocuments({ type: "receipt" }), store.listDocuments({ type: "payment" }), store.listDocuments({ type: "contract" })]);
  const S = Object.fromEntries(staff.map((s) => [s.id, s.full_name]));
  const month = riyadhToday().slice(0, 7);
  const per = Object.fromEntries(staff.map((s) => [s.id, { r: 0, rv: 0, p: 0, c: 0, v: 0, last: s.last_login_at }]));
  for (const d of [...rc, ...py, ...ct]) {
    if (!d.issue_date.startsWith(month) || !per[d.created_by]) continue;
    const p = per[d.created_by];
    if (d.status === "void") { p.v++; continue; }
    if (d.doc_type === "receipt") { p.r++; p.rv += Number(d.amount); } else if (d.doc_type === "payment") p.p++; else p.c++;
  }
  view.innerHTML = `
    <section class="panel" style="margin-bottom:20px"><header><h2>أداء هذا الشهر</h2></header><div class="scroll"><table class="t"><thead><tr>
      <th>الموظف</th><th>سندات قبض</th><th class="amt">قيمتها</th><th>سندات صرف</th><th>عقود ونماذج</th><th>ملغاة</th><th class="hide-m">آخر دخول</th></tr></thead><tbody>
      ${staff.map((s) => { const p = per[s.id]; return `<tr><td>${esc(s.full_name)}${s.active ? "" : ' <span class="tag no">موقوف</span>'}</td><td class="num">${p.r}</td><td class="amt ltr">${sar(p.rv)}</td><td class="num">${p.p}</td><td class="num">${p.c}</td><td class="num">${p.v}</td><td class="hide-m num">${fmtDT(p.last)}</td></tr>`; }).join("")}
    </tbody></table></div></section>
    <div class="tools"><select class="in" id="who"><option value="">كل الموظفين</option>${staff.map((s) => `<option value="${s.id}">${esc(s.full_name)}</option>`).join("")}</select></div>
    <section class="panel" id="log"></section>`;
  const draw = () => {
    const w = $("#who").value, rows = log.filter((l) => !w || l.actor === w).slice(0, 300);
    $("#log").innerHTML = !rows.length ? '<div class="empty">لا يوجد نشاط</div>' : `<div class="scroll"><table class="t"><thead><tr><th>الوقت</th><th>الموظف</th><th>العملية</th><th>التفاصيل</th></tr></thead><tbody>
      ${rows.map((l) => `<tr><td class="num" style="white-space:nowrap">${fmtDT(l.at)}</td><td>${esc(S[l.actor] || "")}</td><td>${esc(actionLabel(l.action))}</td><td class="ltr" style="text-align:right">${esc(l.target || "")}${l.details?.reason ? ` <span class="muted">(${esc(l.details.reason)})</span>` : ""}</td></tr>`).join("")}
      </tbody></table></div>`;
  };
  $("#who").addEventListener("input", draw); draw();
}
export const activityRoutes = { activity: viewActivity };

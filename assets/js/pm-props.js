// إدارة الأملاك: العقارات المُدارة لكل مالك (بنسبة أتعاب من عقد الإدارة)،
// والتقرير الدوري للمالك، وسجل الكشوفات والتقارير الصادرة.
import { store, can, riyadhToday } from "./store.js";
import { $, $$, esc, view, dlg, icon, toast, modal, busy, errText, fmtDate, setHead } from "./ui.js";
import { sar } from "./tafqeet.js";
import { loadAll, tabs, feePct, daysBetween, addMonths, paysOf, paidAmt, remainOf, isOpen, settledAmt } from "./pm.js";
import { tplById, expiryOf } from "./contracts.js";
import { renderContract, values } from "./doc-contract.js";
import { renderStatement } from "./doc-statement.js";
import { pagesToPdf, renderToPdf, downloadBlob } from "./pdf.js";
import { askPdf } from "./pdfopts.js";
import { deleteItemDialog } from "./trash.js";
import { ownerData } from "./owners.js";

export const PROP_KINDS = ["عمارة سكنية", "عمارة تجارية", "عمارة مختلطة", "فيلا", "أدوار / شقق", "مجمع سكني", "مجمع تجاري", "محلات / معارض", "مستودعات", "مكاتب", "أرض", "استراحة", "أخرى"];
const FEES = [2, 3, 4, 5, 7, 10];
const reload = () => dispatchEvent(new HashChangeEvent("hashchange"));
const rday = (ts) => (ts ? new Date(new Date(ts).getTime() + 3 * 3600e3).toISOString().slice(0, 10) : "");
const pmTabs = (cur) => `<div class="tabs">${[["pm-props", "العقارات المُدارة"], ["pm-docs", "سجل الكشوفات والتقارير"]]
  .map(([h, l]) => `<a href="#${h}"${h === cur ? ' aria-current="page"' : ""}>${l}</a>`).join("")}<a href="#pm-report">التقرير الدوري</a><a href="#pm-statement">كشف حساب مالك</a></div>`;

/* ================================================================== */
/* العقارات المُدارة                                                   */
/* ================================================================== */
async function viewProps(me, ownerFilter) {
  const M = can(me, "pm.manage"), today = riyadhToday();
  setHead("إدارة الأملاك", "العقارات المُدارة", M ? `<button class="btn" id="addp">${icon("plus")}عقار مُدار</button>` : "");
  const data = await loadAll();
  const { owners, leases, props, O } = data;
  const act = props.filter((p) => p.status === "active");
  const soon = act.filter((p) => p.contract_end && daysBetween(today, p.contract_end) <= 60);
  const linked = (p) => leases.filter((l) => l.property_id === p.id);
  const noMgmt = owners.filter((o) => leases.some((l) => l.owner_id === o.id && l.status === "active") && !act.some((p) => p.owner_id === o.id));
  view.innerHTML = `${pmTabs("pm-props")}
    <div class="stats">
      <div class="stat"><span>عقارات مُدارة</span><b>${act.length}<small>${props.length - act.length ? `· ${props.length - act.length} انتهت إدارتها` : ""}</small></b></div>
      <div class="stat"><span>ملاك لديهم إدارة أملاك</span><b>${new Set(act.map((p) => p.owner_id)).size}</b></div>
      <div class="stat"><span>عقود إيجار تحت الإدارة</span><b>${leases.filter((l) => l.status === "active" && l.property?.status === "active").length}<small>من ${leases.filter((l) => l.status === "active").length} سارية</small></b></div>
      <div class="stat"><span>عقود إدارة تنتهي خلال ٦٠ يوماً</span><b class="${soon.length ? "neg" : ""}">${soon.length}</b></div>
    </div>
    <div class="tools"><select class="in" id="fo"><option value="">كل الملاك</option>${owners.map((o) => `<option value="${o.id}"${ownerFilter === o.id ? " selected" : ""}>${esc(o.full_name)}</option>`).join("")}</select>
      <label class="chk"><input type="checkbox" id="fe"> إظهار العقارات المنتهية إدارتها</label></div>
    <section class="panel" id="plist"></section>
    ${noMgmt.length ? `<section class="panel"><header><h2>ملاك بدون إدارة أملاك</h2><div class="sp"></div><span class="muted" style="font-size:14px">عقودهم بدون أتعاب إدارة (٠٪)</span></header>
      <div class="pad" style="display:flex;flex-wrap:wrap;gap:8px">${noMgmt.map((o) => `<a class="tag" href="#owner~${o.id}">${esc(o.full_name)}</a>`).join("")}</div></section>` : ""}
    <p class="muted" style="font-size:14px">المالك يُضاف بدون أتعاب. لما يصير بينكم عقد إدارة أملاك، أضف العقار هنا بنسبة الأتعاب اللي في العقد، واربط به عقود الإيجار. الأتعاب تنحسب فقط على الدفعات المحصّلة خلال مدة عقد الإدارة.</p>`;
  const draw = () => {
    const fo = $("#fo").value, fe = $("#fe").checked;
    const list = props.filter((p) => (!fo || p.owner_id === fo) && (fe || p.status === "active"));
    const byOwner = {};
    list.forEach((p) => (byOwner[p.owner_id] ||= []).push(p));
    $("#plist").innerHTML = !list.length ? `<div class="empty"><b>لا توجد عقارات مُدارة${fo ? " لهذا المالك" : ""}</b>${M ? "أضف عقاراً مُداراً عند توقيع عقد إدارة أملاك مع المالك." : ""}</div>` :
      `<div class="scroll"><table class="t"><thead><tr><th>العقار</th><th>المالك</th><th class="amt">الأتعاب</th><th>عقد الإدارة</th><th class="amt">عقود الإيجار</th><th>الحالة</th>${M ? "<th></th>" : ""}</tr></thead><tbody>
      ${Object.entries(byOwner).map(([oid, ps]) => ps.map((p) => { const ls = linked(p), end = p.contract_end, left = end ? daysBetween(today, end) : null; return `<tr data-id="${p.id}">
        <td><b style="font-weight:600">${esc(p.name)}</b><br><small class="muted">${[p.kind, p.district, p.city, p.units ? `${p.units} وحدة` : ""].filter(Boolean).map(esc).join(" · ")}</small></td>
        <td><a href="#owner~${oid}">${esc(O[oid]?.full_name || "")}</a></td>
        <td class="amt num">${Number(p.mgmt_fee_pct)}٪</td>
        <td>${p.contract_ref ? `<span class="ref ltr">${esc(p.contract_ref)}</span><br>` : '<small class="muted">عقد خارج النظام</small><br>'}<small class="muted">${p.contract_start ? fmtDate(p.contract_start) : "—"} إلى ${end ? fmtDate(end) : "مفتوح"}</small>${left != null && left <= 60 && p.status === "active" ? `<br><span class="tag ${left < 0 ? "no" : "cu"}">${left < 0 ? "انتهى" : `ينتهي بعد ${left} يوم`}</span>` : ""}</td>
        <td class="amt num">${ls.filter((l) => l.status === "active").length}${ls.length ? `<br><small class="muted">${ls.map((l) => esc(l.unit_label)).slice(0, 2).join("، ")}${ls.length > 2 ? "…" : ""}</small>` : ""}</td>
        <td>${p.status === "active" ? '<span class="tag ok">تحت الإدارة</span>' : '<span class="tag">انتهت الإدارة</span>'}</td>
        ${M ? `<td class="acts"><button class="btn ghost sm" data-ed>تعديل</button><button class="btn ghost sm" data-del>حذف</button></td>` : ""}</tr>`; }).join("")).join("")}
      </tbody></table></div>`;
    $$("[data-ed]", view).forEach((b) => b.addEventListener("click", () => propDialog(data, props.find((p) => p.id === b.closest("tr").dataset.id))));
    $$("[data-del]", view).forEach((b) => b.addEventListener("click", () => { const p = props.find((x) => x.id === b.closest("tr").dataset.id); deleteItemDialog("pm_properties", p.id, `العقار المُدار «${p.name}»`, reload); }));
  };
  ["fo", "fe"].forEach((x) => $("#" + x).addEventListener("input", draw));
  $("#addp")?.addEventListener("click", () => propDialog(data, null, $("#fo").value));
  draw();
}

async function propDialog(data, p, ownerPre) {
  const contracts = (await store.listDocuments({ type: "contract" }).catch(() => [])).filter((c) => c.data?.tpl === "pm-contract" && c.status !== "void");
  const used = new Set(data.props.filter((x) => x.id !== p?.id && x.contract_ref).map((x) => x.contract_ref));
  modal(`<header><h3>${p ? "تعديل عقار مُدار" : "عقار مُدار جديد"}</h3></header>
    <form class="db" id="qf" novalidate>
      <label class="field"><span>المالك</span><select class="in" name="owner_id"${p ? " disabled" : ""}><option value="">اختر…</option>${data.owners.map((o) => `<option value="${o.id}"${(p?.owner_id || ownerPre) === o.id ? " selected" : ""}>${esc(o.full_name)}</option>`).join("")}</select></label>
      <label class="field"><span>عقد إدارة الأملاك <em>(اختياري: اختيار العقد يعبّي البيانات منه)</em></span><select class="in" name="contract_ref"></select></label>
      <div class="row c2"><label class="field"><span>اسم العقار</span><input class="in" name="name" maxlength="120" value="${esc(p?.name || "")}" placeholder="مثال: عمارة الياسمين، أدوار القيروان"></label>
      <label class="field"><span>نوع العقار</span><select class="in" name="kind"><option value="">—</option>${PROP_KINDS.map((k) => `<option${p?.kind === k ? " selected" : ""}>${k}</option>`).join("")}</select></label></div>
      <div class="row c3"><label class="field"><span>المدينة</span><input class="in" name="city" maxlength="60" value="${esc(p?.city ?? "الرياض")}"></label>
      <label class="field"><span>الحي</span><input class="in" name="district" maxlength="80" value="${esc(p?.district || "")}"></label>
      <label class="field"><span>عدد الوحدات</span><input class="in ltr" name="units" inputmode="numeric" value="${p?.units ?? ""}" style="text-align:right"></label></div>
      <div class="row c2"><label class="field"><span>رقم الصك <em>(اختياري)</em></span><input class="in ltr" name="deed_no" maxlength="40" value="${esc(p?.deed_no || "")}" style="text-align:right"></label>
      <label class="field"><span>العنوان <em>(اختياري)</em></span><input class="in" name="address" maxlength="300" value="${esc(p?.address || "")}"></label></div>
      <div class="field"><span>أتعاب الإدارة ٪ من الإيجار المحصّل <em>(حسب عقد الإدارة)</em></span>
        <div class="chips" id="feech">${FEES.map((x) => `<button type="button" class="chip" data-fee="${x}">${x}٪</button>`).join("")}<input class="in ltr" name="mgmt_fee_pct" inputmode="decimal" value="${p ? Number(p.mgmt_fee_pct) : ""}" placeholder="نسبة أخرى" style="width:110px;text-align:right"></div></div>
      <div class="row c3"><label class="field"><span>بداية عقد الإدارة</span><input class="in ltr" type="date" name="contract_start" value="${esc(p?.contract_start || "")}" style="text-align:right"></label>
      <label class="field"><span>نهاية عقد الإدارة <em>(فارغ = مفتوح)</em></span><input class="in ltr" type="date" name="contract_end" value="${esc(p?.contract_end || "")}" style="text-align:right"></label>
      <label class="field"><span>الحالة</span><select class="in" name="status"><option value="active"${p?.status !== "ended" ? " selected" : ""}>تحت الإدارة</option><option value="ended"${p?.status === "ended" ? " selected" : ""}>انتهت الإدارة</option></select></label></div>
      <div class="field"><span>عقود الإيجار في هذا العقار <em>(الأتعاب تنحسب عليها)</em></span><div id="ql" class="checks"></div></div>
      <label class="field"><span>ملاحظات</span><textarea class="in" name="notes" rows="2" maxlength="2000">${esc(p?.notes || "")}</textarea></label>
      <div class="alert err" id="qe" hidden></div>
    </form>
    <footer><button class="btn" id="qgo" type="button">حفظ</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    const f = $("#qf", d);
    const syncChips = () => $$("[data-fee]", d).forEach((b) => b.classList.toggle("on", Number(b.dataset.fee) === Number(f.mgmt_fee_pct.value)));
    $$("[data-fee]", d).forEach((b) => b.addEventListener("click", () => { f.mgmt_fee_pct.value = b.dataset.fee; syncChips(); }));
    f.mgmt_fee_pct.addEventListener("input", syncChips); syncChips();
    const fillOwner = () => {
      const oid = f.owner_id.value, o = data.O[oid];
      const n = (s) => String(s || "").replace(/\s+/g, " ").trim();
      const mine = contracts.filter((c) => c.data?.owner_ref === oid || (o && n(values(tplById["pm-contract"], c).owner_name) === n(o.full_name)));
      f.contract_ref.innerHTML = `<option value="">بدون عقد في النظام (عقد ورقي أو خارجي)</option>${mine.map((c) => `<option value="${esc(c.ref_no)}"${p?.contract_ref === c.ref_no ? " selected" : ""}${used.has(c.ref_no) ? " disabled" : ""}>${esc(c.ref_no)} · ${esc(values(tplById["pm-contract"], c).property_name || "")} · ${fmtDate(c.issue_date)}${used.has(c.ref_no) ? " (مربوط بعقار آخر)" : ""}</option>`).join("")}`;
      const ls = data.leases.filter((l) => l.owner_id === oid);
      $("#ql", d).innerHTML = !oid ? '<small class="muted">اختر المالك أولاً</small>' : ls.length ? ls.map((l) => `<label class="chk"><input type="checkbox" name="lease" value="${l.id}"${(p ? l.property_id === p.id : false) ? " checked" : ""}${l.property_id && l.property_id !== p?.id ? " data-other" : ""}> ${esc(l.unit_label)} <small class="muted">· ${esc(l.tenant?.full_name || "")}${l.status !== "active" ? " · منتهٍ" : ""}${l.property_id && l.property_id !== p?.id ? ` · مربوط بـ${esc(data.PR[l.property_id]?.name || "عقار آخر")}` : ""}</small></label>`).join("") : '<small class="muted">لا توجد عقود إيجار لهذا المالك بعد</small>';
    };
    f.owner_id.addEventListener("change", fillOwner); fillOwner();
    f.contract_ref.addEventListener("change", () => {
      const c = contracts.find((x) => x.ref_no === f.contract_ref.value); if (!c) return;
      const v = values(tplById["pm-contract"], c), x = expiryOf(c);
      if (v.property_name) f.name.value = v.property_name;
      if (v.city) f.city.value = v.city; if (v.district) f.district.value = v.district;
      if (v.deed_no) f.deed_no.value = v.deed_no; if (Number(v.units_count)) f.units.value = Number(v.units_count);
      if (v.fee_pct !== "" && v.fee_pct != null) { f.mgmt_fee_pct.value = Number(v.fee_pct); syncChips(); }
      if (v.__date) f.contract_start.value = v.__date;
      if (x?.end) f.contract_end.value = x.renew ? "" : x.end;
      toast("عُبّئت البيانات من العقد. راجعها قبل الحفظ");
    });
    $("#qgo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, v = Object.fromEntries(new FormData(f)), qe = $("#qe", d);
      const oid = p?.owner_id || f.owner_id.value, pct = Number(String(v.mgmt_fee_pct).replace("٫", "."));
      const err = !oid ? "اختر المالك" : v.name.trim().length < 2 ? "اكتب اسم العقار" : !(String(v.mgmt_fee_pct).trim() !== "" && pct >= 0 && pct <= 100) ? "حدّد نسبة أتعاب الإدارة حسب العقد"
        : v.contract_start && v.contract_end && v.contract_end < v.contract_start ? "نهاية عقد الإدارة قبل بدايته" : null;
      if (err) { qe.textContent = err; qe.hidden = false; return; }
      const row = { name: v.name.trim(), kind: v.kind || null, city: v.city.trim() || null, district: v.district.trim() || null, address: v.address.trim() || null, deed_no: v.deed_no.trim() || null,
        units: v.units ? Number(v.units) : null, mgmt_fee_pct: pct, contract_ref: v.contract_ref || null, contract_start: v.contract_start || null, contract_end: v.contract_end || null, status: v.status, notes: v.notes.trim() || null };
      busy(B, true);
      try {
        const saved = p ? await store.pm.update("pm_properties", p.id, row) : await store.pm.insert("pm_properties", { owner_id: oid, ...row });
        const pick = new Set($$("[name=lease]", d).filter((x) => x.checked).map((x) => x.value));
        for (const l of data.leases.filter((l) => l.owner_id === oid)) {
          const want = pick.has(l.id) ? saved.id : l.property_id === saved.id ? null : l.property_id;
          if ((want || null) !== (l.property_id || null)) await store.pm.update("pm_leases", l.id, { property_id: want });
        }
        dlg.close(); toast("تم الحفظ"); reload();
      } catch (x) { qe.textContent = errText(x); qe.hidden = false; busy(B, false); }
    });
  });
  dlg.style.maxWidth = "760px"; dlg.addEventListener("close", () => (dlg.style.maxWidth = ""), { once: true });
}

/* ================================================================== */
/* التقرير الدوري للمالك                                               */
/* ================================================================== */
export const REPORT_OPTS = {
  done: ["معاينة دورية للعقار", "تصوير الواجهة", "تصوير الوحدات", "تصوير الوحدة بعد الإخلاء", "صيانة كهرباء", "صيانة سباكة", "صيانة التكييف", "صيانة المصاعد", "تنظيف المداخل والممرات", "تنظيف خزانات المياه",
    "مكافحة حشرات", "فحص أنظمة السلامة والإطفاء", "دفع راتب الحارس", "تجديد عقد الحارس", "تجديد إقامة الحارس", "سداد فاتورة الكهرباء المشتركة", "سداد فاتورة المياه", "تسويق الوحدات الشاغرة",
    "عرض الوحدات على مستأجرين", "توثيق عقد إيجار في منصة إيجار", "تجديد عقد إيجار", "استلام وحدة بعد الإخلاء", "تسليم وحدة لمستأجر جديد", "متابعة المتأخرات مع المستأجرين", "إرسال مطالبة لمستأجر متأخر", "تجديد تصريح اللوحة الإعلانية"],
  pending: ["اعتماد عرض سعر صيانة", "الموافقة على تجديد عقد مستأجر", "الموافقة على تعديل قيمة الإيجار", "اعتماد مستأجر جديد", "قرار بشأن مستأجر متأخر عن السداد", "قرار رفع طلب تنفيذ على مستأجر",
    "اعتماد ترميم وحدة شاغرة", "اعتماد تغيير الحارس", "تجديد عقد الحارس بانتظار الموافقة", "فاتورة بانتظار السداد من المالك", "وحدة شاغرة لم تؤجَّر بعد", "صيانة لم تُنفَّذ بانتظار المقاول",
    "مخالفة من البلدية تحتاج معالجة", "تجديد التأمين على العقار", "اعتماد ميزانية الصيانة السنوية"],
  plan: ["معاينة دورية", "تصوير الواجهة", "تصوير الوحدات", "تجديد عقد الحارس", "دفع راتب الحارس", "صيانة وقائية للتكييف قبل الصيف", "صيانة المصاعد", "تنظيف خزانات المياه", "مكافحة حشرات",
    "تسويق الوحدات الشاغرة", "تجديد عقود الإيجار المنتهية", "تحصيل الدفعات المستحقة", "متابعة المتأخرات", "فحص أنظمة السلامة والإطفاء", "تجديد تصريح اللوحة الإعلانية", "تجديد التأمين على العقار",
    "دهان وترميم الواجهة", "دراسة أسعار الإيجار في الحي"],
};
const SEC = { done: ["أعمال تمت", "تُضاف لما يسجله النظام تلقائياً (التحصيل، التحويلات، العقود)"], pending: ["لم يتم أو يحتاج قرار المالك", "المتأخرات والعقود المنتهية تُضاف تلقائياً"], plan: ["خطة الفترة القادمة", "الاستحقاقات والتجديدات القريبة تُضاف تلقائياً"] };

async function viewReport(me, arg) {
  setHead("الإيجار", "التقرير الدوري للمالك");
  const data = await loadAll(), today = riyadhToday(), M = can(me, "pm.manage");
  const editDoc = arg?.startsWith("doc:") ? await store.pm.list("pm_owner_docs").then((a) => a.find((x) => x.id === arg.slice(4) && x.kind === "report")).catch(() => null) : null;
  const pre = editDoc?.data?.in || { owner: arg && data.O[arg] ? arg : "", kind: "m" };
  const locked = editDoc?.status === "delivered";
  const opt = (k, x) => `<label><input type="checkbox" name="${k}_opt" value="${esc(x)}"${(pre[k + "_opts"] || []).includes(x) ? " checked" : ""}>${esc(x)}</label>`;
  view.innerHTML = `${tabs("pm-report")}
    ${editDoc ? `<div class="alert ${locked ? "warn" : ""}" style="margin-bottom:14px">${locked ? "هذا التقرير <b>سُلِّم للمالك</b> ولا يُعدَّل. تقدر تنزله فقط." : `تعدّل تقريراً صدر في ${fmtDate(rday(editDoc.created_at))} ولم يُسلَّم بعد.`}</div>` : ""}
    <section class="panel"><form id="rf" class="rep" novalidate><div class="pad">
      <div class="row c4">
        <label class="field"><span>المالك</span><select class="in" name="owner"${editDoc ? " disabled" : ""}><option value="">اختر…</option>${data.owners.map((o) => `<option value="${o.id}"${pre.owner === o.id ? " selected" : ""}>${esc(o.full_name)}</option>`).join("")}</select></label>
        <label class="field"><span>العقار</span><select class="in" name="prop"></select></label>
        <label class="field"><span>نوع التقرير</span><select class="in" name="kind">${[["m", "شهري"], ["q", "ربع سنوي"], ["c", "فترة مخصصة"]].map(([k, l]) => `<option value="${k}"${pre.kind === k ? " selected" : ""}>${l}</option>`).join("")}</select></label>
        <div class="field"><span>&nbsp;</span><div class="quick"><button class="btn ghost sm" type="button" data-q="prev">الفترة السابقة</button><button class="btn ghost sm" type="button" data-q="cur">الحالية</button></div></div>
      </div>
      <div class="row c4"><label class="field"><span>من</span><input class="in ltr" type="date" name="from" value="${esc(pre.from || "")}" style="text-align:right"></label>
        <label class="field"><span>إلى</span><input class="in ltr" type="date" name="to" value="${esc(pre.to || "")}" style="text-align:right"></label></div>
      <div class="repcols">${Object.entries(SEC).map(([k, [t, hint]]) => `<div class="repcol"><h3>${t}</h3><small class="muted">${hint}</small>
        <details class="mpick" data-k="${k}"><summary><span>اختر من القائمة</span><b hidden>0</b></summary><div class="mp-list">${REPORT_OPTS[k].map((x) => opt(k, x)).join("")}</div></details>
        <div class="mp-sel" data-sel="${k}"></div>
        <textarea class="in" name="${k}" rows="3" maxlength="2000" placeholder="إضافة بنود أخرى، كل سطر بند">${esc(pre[k] || "")}</textarea></div>`).join("")}</div>
      <div class="foot" style="padding:0">${M && !locked ? `<button class="btn" type="button" id="rsave">${editDoc ? "حفظ التعديل" : "إصدار وحفظ في السجل"}</button>` : ""}<button class="btn sec" type="button" id="rdl">${icon("dl")}تنزيل PDF</button><button class="btn ghost" type="button" id="rpv">معاينة</button><a class="btn ghost" href="#pm-docs">سجل التقارير</a></div>
    </div></form><div class="paper pages" id="rpaper" hidden></div></section>`;
  const f = $("#rf");
  // القوائم المنسدلة متعددة الاختيار: عدد المختار، والمختار يظهر تحتها ويُشال بضغطة
  const syncPick = (k) => {
    const on = $$(`[name=${k}_opt]`, f).filter((x) => x.checked), b = $(`.mpick[data-k=${k}] summary b`, f);
    b.textContent = on.length; b.hidden = !on.length;
    $(`[data-sel=${k}]`, f).innerHTML = on.map((x) => `<span>${esc(x.value)}<button type="button" data-un="${esc(x.value)}" aria-label="إزالة">×</button></span>`).join("");
    $$(`[data-sel=${k}] [data-un]`, f).forEach((u) => u.addEventListener("click", () => { on.find((x) => x.value === u.dataset.un).checked = false; syncPick(k); }));
  };
  Object.keys(SEC).forEach((k) => { syncPick(k); $$(`[name=${k}_opt]`, f).forEach((x) => x.addEventListener("change", () => syncPick(k))); });
  const closePicks = (e) => $$(".mpick[open]", f).forEach((d) => { if (!d.contains(e.target)) d.open = false; });
  document.addEventListener("click", closePicks);
  addEventListener("hashchange", () => document.removeEventListener("click", closePicks), { once: true });
  $$(".mpick", f).forEach((d) => d.addEventListener("toggle", () => { if (d.open) $$(".mpick[open]", f).forEach((o) => o !== d && (o.open = false)); }));
  const fillProps = () => {
    const ps = data.props.filter((p) => p.owner_id === f.owner.value);
    f.prop.innerHTML = `<option value="">كل عقارات المالك</option>${ps.map((p) => `<option value="${p.id}"${pre.prop === p.id ? " selected" : ""}>${esc(p.name)}</option>`).join("")}`;
  };
  fillProps(); f.owner.addEventListener("change", fillProps);
  const setPeriod = (which) => {
    const k = f.kind.value; if (k === "c") return;
    const step = k === "q" ? 3 : 1;
    let start = today.slice(0, 5) + String(k === "q" ? Math.floor((Number(today.slice(5, 7)) - 1) / 3) * 3 + 1 : Number(today.slice(5, 7))).padStart(2, "0") + "-01";
    if (which === "prev") start = addMonths(start, -step);
    f.from.value = start;
    f.to.value = new Date(Date.parse(addMonths(start, step) + "T00:00:00Z") - 864e5).toISOString().slice(0, 10);
  };
  if (!pre.from) setPeriod("prev");
  f.kind.addEventListener("change", () => setPeriod("prev"));
  $$("[data-q]", f).forEach((b) => b.addEventListener("click", () => { if (f.kind.value === "c") f.kind.value = "m"; setPeriod(b.dataset.q); }));
  const inputs = () => {
    const v = { owner: f.owner.value, prop: f.prop.value, kind: f.kind.value, from: f.from.value, to: f.to.value };
    for (const k of Object.keys(SEC)) { v[k + "_opts"] = $$(`[name=${k}_opt]`, f).filter((x) => x.checked).map((x) => x.value); v[k] = f[k].value; }
    return v;
  };
  const build = async () => {
    const v = inputs();
    if (!v.owner) throw new Error("اختر المالك");
    if (!v.from || !v.to || v.to < v.from) throw new Error("حدد الفترة");
    const D = await ownerData(v.owner);
    const [tpl, doc] = reportDoc(D, v, today, data.PR[v.prop]);
    return { v, tpl, doc, name: D.o.full_name };
  };
  const pagesOf = (tpl, doc, opt) => renderContract(tpl, doc, opt);
  $("#rpv").addEventListener("click", async (e) => {
    const B = e.currentTarget; busy(B, true);
    try {
      const r = locked ? editDoc.data : await build(), pages = await pagesOf(r.tpl, r.doc), paper = $("#rpaper"); paper.hidden = false;
      const k = Math.min(1, (paper.clientWidth - 36) / 793.7);
      paper.replaceChildren(...pages.map((p) => { const w = document.createElement("div"); w.className = "pgwrap"; w.style.cssText = `width:${793.7 * k}px;height:${1122.5 * k}px`; p.style.transform = `scale(${k})`; p.style.transformOrigin = "top right"; w.appendChild(p); return w; }));
    } catch (x) { toast(errText(x), true); } finally { busy(B, false); }
  });
  const download = async (r, op) => downloadBlob(await pagesToPdf(await pagesOf(r.tpl, r.doc, op), { ref: `Owner report ${r.v.from} ${r.v.to}`, title: `تقرير ${r.name}` }), `${op.draft ? "مسودة " : ""}تقرير ${r.name} ${r.v.from} - ${r.v.to}.pdf`);
  $("#rdl").addEventListener("click", async (e) => {
    const B = e.currentTarget;
    const op = await askPdf({ title: "تنزيل تقرير المالك" }); if (!op) return;
    busy(B, true, "جارٍ الإعداد");
    try { await download(locked ? { ...editDoc.data, v: editDoc.data.in, name: editDoc.data.name } : await build(), op); } catch (x) { toast(errText(x), true); } finally { busy(B, false); }
  });
  $("#rsave")?.addEventListener("click", async (e) => {
    const B = e.currentTarget; busy(B, true);
    try {
      const r = await build();
      const row = { property_id: r.v.prop || null, period_from: r.v.from, period_to: r.v.to, title: `${r.tpl.title} · ${r.name}${r.v.prop ? ` · ${data.PR[r.v.prop]?.name || ""}` : ""}`, data: { in: r.v, tpl: r.tpl, doc: r.doc, name: r.name } };
      if (editDoc) await store.pm.update("pm_owner_docs", editDoc.id, row);
      else await store.pm.insert("pm_owner_docs", { owner_id: r.v.owner, kind: "report", status: "issued", ...row });
      toast(editDoc ? "حُفظ التعديل" : "صدر التقرير وحُفظ في السجل");
      const op = await askPdf({ title: "تنزيل تقرير المالك" });
      if (op) await download(r, op);
      location.hash = "#pm-docs";
    } catch (x) { toast(errText(x), true); busy(B, false); }
  });
}

/** التقرير يُبنى كنموذج ويُطبع بمحرك العقود نفسه */
function reportDoc(D, f, today, P) {
  const { o, contracts, payments } = D;
  const leases = P ? D.leases.filter((l) => l.property_id === P.id) : D.leases;
  const expenses = P ? D.expenses.filter((x) => x.property_id === P.id) : D.expenses;
  const from = f.from, to = f.to;
  const inP = (d) => d && d >= from && d <= to;
  const span = daysBetween(from, to) + 1;
  const nextTo = new Date(Date.parse(to + "T00:00:00Z") + span * 864e5).toISOString().slice(0, 10);
  const lines = (s) => String(s || "").split(/\r?\n/).map((x) => x.replace(/^\s*(?:[-•*]|\d+[.)-])\s*/, "").trim()).filter(Boolean);

  const inst = leases.flatMap((l) => l.inst.map((i) => ({ ...i, l })));
  const dueP = inst.filter((i) => inP(i.due_date));
  const paidP = inst.flatMap((i) => paysOf(i).filter((p) => inP(p.paid_on)).map((p) => ({ ...p, l: i.l })));
  const gross = paidP.reduce((s, p) => s + Number(p.amount), 0);
  const fee = Math.round(paidP.reduce((s, p) => s + Number(p.amount) * feePct(p.l, p.paid_on), 0)) / 100;
  const pcts = [...new Set(paidP.map((p) => feePct(p.l, p.paid_on)).filter((x) => x > 0))];
  const exp = expenses.filter((x) => inP(x.spent_on));
  const expT = exp.reduce((s, x) => s + Number(x.amount), 0);
  const outP = P ? [] : payments.filter((p) => p.status !== "void" && inP(p.issue_date));
  const outT = outP.reduce((s, p) => s + Number(p.amount || 0), 0);
  const dueT = dueP.reduce((s, i) => s + Number(i.amount), 0), dueCollected = dueP.reduce((s, i) => s + paysOf(i).filter((p) => p.paid_on <= to).reduce((a, p) => a + Number(p.amount), 0), 0);
  const live = contracts.filter((c) => c.status !== "void");
  const managed = D.props.filter((p) => p.status === "active" && (!P || p.id === P.id));

  const done = [
    ...paidP.map((p) => `تحصيل دفعة ${p.l.unit_label} من ${p.l.tenant?.full_name || "المستأجر"} بمبلغ ${sar(p.amount)} ر.س بتاريخ ${fmtDate(p.paid_on)}${p.receipt_ref ? `، سند ${p.receipt_ref}` : ""}`),
    ...exp.map((x) => `${x.description}: ${sar(x.amount)} ر.س بتاريخ ${fmtDate(x.spent_on)}`),
    ...outP.map((p) => `تحويل ${sar(p.amount)} ر.س للمالك بتاريخ ${fmtDate(p.issue_date)}، سند ${p.ref_no}`),
    ...leases.filter((l) => inP(l.start_date)).map((l) => `بدء عقد إيجار ${l.unit_label} مع ${l.tenant?.full_name || ""} حتى ${fmtDate(l.end_date)}`),
    ...(P ? [] : live.filter((c) => inP(c.issue_date)).map((c) => `إصدار ${tplById[c.data?.tpl]?.title || "عقد"} رقم ${c.ref_no}`)),
    ...(f.done_opts || []), ...lines(f.done),
  ];
  const notDone = [
    ...inst.filter((i) => isOpen(i.l, i) && i.due_date <= to).map((i) => `دفعة ${i.l.unit_label} المستحقة في ${fmtDate(i.due_date)}: ${paidAmt(i) ? `حُصّل منها ${sar(paidAmt(i))} وبقي ${sar(remainOf(i))}` : `بمبلغ ${sar(i.amount)}`} ر.س لم تُحصَّل، متأخرة ${Math.max(0, daysBetween(i.due_date, today))} يوماً`),
    ...leases.filter((l) => l.status === "active" && l.end_date < to).map((l) => `انتهى عقد إيجار ${l.unit_label} في ${fmtDate(l.end_date)} ولم يُجدَّد بعد`),
    ...(P ? [] : live.filter((c) => !c.signed_at && c.issue_date <= to).map((c) => `${tplById[c.data?.tpl]?.title || "عقد"} رقم ${c.ref_no} بانتظار التوقيع`)),
    ...(f.pending_opts || []), ...lines(f.pending),
  ];
  const next = [
    ...inst.filter((i) => isOpen(i.l, i) && i.l.status === "active" && i.due_date > to && i.due_date <= nextTo).map((i) => `دفعة ${i.l.unit_label} مستحقة في ${fmtDate(i.due_date)} بمبلغ ${sar(i.amount)} ر.س`),
    ...leases.filter((l) => l.status === "active" && l.end_date > to && daysBetween(to, l.end_date) <= 90).map((l) => `ينتهي عقد إيجار ${l.unit_label} في ${fmtDate(l.end_date)}، ونقترح البدء في التجديد أو التسويق`),
    ...managed.filter((p) => p.contract_end && p.contract_end > to && daysBetween(to, p.contract_end) <= 90).map((p) => `ينتهي عقد إدارة ${p.name} في ${fmtDate(p.contract_end)}`),
    ...(f.plan_opts || []), ...lines(f.plan),
  ];
  const kindL = { m: "شهري", q: "ربع سنوي", c: "دوري" }[f.kind] || "دوري";
  const list = (a, none) => (a.length ? [{ t: "ol", i: a }] : [{ t: "p", x: none }]);
  const ord = ["أولاً", "ثانياً", "ثالثاً", "رابعاً", "خامساً", "سادساً", "سابعاً"];
  let n = 0; const H = (x) => ({ t: "h", x: `${ord[n++]}: ${x}` });

  const blocks = [
    { t: "p", x: `السادة/ **${o.full_name}** المحترمين،` },
    { t: "p", x: `نرفق لكم التقرير ال${kindL} عن الفترة من ${fmtDate(from)} إلى ${fmtDate(to)}${P ? ` لعقار **${P.name}**` : ""}، ويتضمن ملخص التحصيل والمصروفات، وما تم إنجازه، وما يحتاج متابعة أو قراراً منكم، والأعمال المخططة للفترة القادمة.` },
    H("بيانات التقرير"),
    { t: "tbl", head: false, r: [["المالك", o.full_name], ...(P ? [["العقار", [P.name, P.kind, P.district, P.city].filter(Boolean).join("، ")]] : managed.length ? [["العقارات المُدارة", managed.map((p) => p.name).join("، ")]] : []),
      ["الفترة", `${fmtDate(from)} إلى ${fmtDate(to)} (${kindL})`], ["عدد عقود الإيجار السارية", String(leases.filter((l) => l.status === "active").length)]] },
    H("الملخص المالي"),
    { t: "tbl", r: [["البند", "المبلغ (ر.س)"], ["الإيجارات المستحقة خلال الفترة", sar(dueT)], ["المحصّل منها حتى نهاية الفترة", `${sar(dueCollected)}${dueT ? ` (${Math.round((dueCollected / dueT) * 100)}٪)` : ""}`],
      ["إجمالي المحصّل خلال الفترة", sar(gross)], ...(fee ? [[`أتعاب الإدارة (${pcts.length === 1 ? pcts[0] + "٪" : "حسب العقار"})`, `(${sar(fee)})`]] : []), ["المصروفات على العقار", `(${sar(expT)})`],
      ["**صافي المستحق للمالك عن الفترة**", `**${sar(gross - fee - expT)}**`], ...(P ? [] : [["المحوّل للمالك خلال الفترة", sar(outT)]])] },
    ...(leases.length ? [H("الوحدات وعقود الإيجار"),
      { t: "tbl", r: [["الوحدة", "المستأجر", "نهاية العقد", "مستحق الفترة", "المحصّل"], ...leases.filter((l) => l.status === "active" || inP(l.end_date)).map((l) => {
        const d = l.inst.filter((i) => inP(i.due_date)); return [l.unit_label, l.tenant?.full_name || "", fmtDate(l.end_date), sar(d.reduce((s, i) => s + Number(i.amount), 0)), sar(d.reduce((s, i) => s + settledAmt(i), 0))]; })] }] : []),
    H("ما تم خلال الفترة"), ...list(done, "لا توجد أعمال مسجلة خلال هذه الفترة."),
    H("ما لم يتم أو يحتاج قراركم"), ...list(notDone, "لا توجد بنود معلّقة، والحمد لله."),
    H("خطة الفترة القادمة"), ...list(next, "لا توجد مواعيد أو استحقاقات قريبة."),
    { t: "p", x: "تُعد الأرقام الواردة في هذا التقرير مستخرجة من سجلات هجف حتى تاريخ إصداره، وتُعتمد المبالغ النهائية من كشف الحساب والسندات الرسمية. لأي استفسار أو ملاحظة يسعدنا تواصلكم." },
    { t: "tbl", r: [["أعدّه", "اعتمده", "الختم"], ["", "", ""]] },
  ];
  const tpl = { id: "owner-report", kind: "form", title: `تقرير ${kindL} للمالك`, en: "OWNER PERIODIC REPORT", initials: [], groups: [], blocks,
    refLabel: "الفترة", micro: "صدر إلكترونياً من نظام هجف العقارية للاطلاع، وتُعتمد المبالغ من السندات وكشف الحساب" };
  return [tpl, { issue_date: today, ref_no: `${fmtDate(from)} – ${fmtDate(to)}`, data: {} }];
}

/* ================================================================== */
/* سجل الكشوفات والتقارير                                              */
/* ================================================================== */
async function viewDocs(me) {
  const M = can(me, "pm.manage");
  setHead("إدارة الأملاك", "سجل الكشوفات والتقارير", M ? `<a class="btn sec" href="#pm-statement">${icon("plus")}كشف حساب</a> <a class="btn sec" href="#pm-report">${icon("plus")}تقرير دوري</a>` : "");
  const [docs, data] = await Promise.all([store.pm.list("pm_owner_docs").catch(() => []), loadAll()]);
  const { O, PR } = data;
  docs.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  const waiting = docs.filter((d) => d.status === "issued");
  view.innerHTML = `${pmTabs("pm-docs")}
    <div class="tools"><select class="in" id="fk"><option value="">الكشوفات والتقارير</option><option value="statement">كشوفات الحساب</option><option value="report">التقارير الدورية</option></select>
      <select class="in" id="fo"><option value="">كل الملاك</option>${data.owners.map((o) => `<option value="${o.id}">${esc(o.full_name)}</option>`).join("")}</select>
      <select class="in" id="fs"><option value="">كل الحالات</option><option value="issued">لم يُسلَّم للمالك</option><option value="delivered">سُلِّم للمالك</option></select></div>
    ${waiting.length ? `<div class="alert" style="margin-bottom:14px">${waiting.length} لم يُسلَّم للمالك بعد. تقدر تعدّله قبل التسليم، وبعد ما تسلّمه اضغط «سُلِّم للمالك» عشان يتقفل.</div>` : ""}
    <section class="panel" id="dlist"></section>`;
  const draw = () => {
    const fk = $("#fk").value, fo = $("#fo").value, fs = $("#fs").value;
    const L = docs.filter((d) => (!fk || d.kind === fk) && (!fo || d.owner_id === fo) && (!fs || d.status === fs));
    $("#dlist").innerHTML = !L.length ? '<div class="empty"><b>لا يوجد شيء صادر بعد</b>الكشوفات والتقارير اللي تصدرها تنحفظ هنا.</div>' :
      `<div class="scroll"><table class="t"><thead><tr><th>النوع</th><th>المالك</th><th>الفترة</th><th class="amt">الصافي للمالك</th><th>صدر</th><th>الحالة</th><th></th></tr></thead><tbody>
      ${L.map((d) => `<tr data-id="${d.id}"><td>${d.kind === "statement" ? "كشف حساب" : "تقرير دوري"}${d.property_id ? `<br><small class="muted">${esc(PR[d.property_id]?.name || "")}</small>` : ""}</td>
        <td><a href="#owner~${d.owner_id}">${esc(O[d.owner_id]?.full_name || "")}</a></td>
        <td class="num">${fmtDate(d.period_from)}<br><small class="muted">إلى ${fmtDate(d.period_to)}</small></td>
        <td class="amt ltr">${d.net != null ? sar(d.net) : "—"}</td>
        <td class="num">${fmtDate(rday(d.created_at))}${d.updated_at && d.status === "issued" ? '<br><small class="muted">عُدِّل</small>' : ""}</td>
        <td>${d.status === "delivered" ? `<span class="tag ok">سُلِّم للمالك</span><br><small class="muted">${fmtDate(rday(d.delivered_at))}</small>` : '<span class="tag cu">لم يُسلَّم</span>'}</td>
        <td class="acts"><button class="btn sec sm" data-dl>${icon("dl")}PDF</button>${M && d.status === "issued" ? `<a class="btn ghost sm" href="${d.kind === "statement" ? `#pm-statement~${d.id}` : `#pm-report~doc:${d.id}`}">تعديل</a><button class="btn ghost sm" data-dv>سُلِّم للمالك</button><button class="btn ghost sm" data-del>حذف</button>` : ""}${M && d.status === "delivered" && can(me, "docs.restore") ? '<button class="btn ghost sm" data-undo>إلغاء التسليم</button>' : ""}</td></tr>`).join("")}
      </tbody></table></div>`;
    const of = (b) => docs.find((x) => x.id === b.closest("tr").dataset.id);
    $$("[data-dl]", view).forEach((b) => b.addEventListener("click", async () => {
      const d = of(b), op = await askPdf({ title: "تنزيل" }); if (!op) return;
      busy(b, true);
      try {
        const name = O[d.owner_id]?.full_name || "";
        if (d.kind === "statement") downloadBlob(await renderToPdf(renderStatement(d.data.s, op), { size: "a4", ref: `Statement ${d.period_from} ${d.period_to}` }), `${op.draft ? "مسودة " : ""}كشف حساب ${name} ${d.period_from} - ${d.period_to}.pdf`);
        else downloadBlob(await pagesToPdf(await renderContract(d.data.tpl, d.data.doc, op), { ref: `Owner report ${d.period_from} ${d.period_to}`, title: `تقرير ${name}` }), `${op.draft ? "مسودة " : ""}تقرير ${name} ${d.period_from} - ${d.period_to}.pdf`);
      } catch (x) { toast(errText(x), true); } finally { busy(b, false); }
    }));
    $$("[data-dv]", view).forEach((b) => b.addEventListener("click", async () => {
      const d = of(b); busy(b, true);
      try { await store.pm.update("pm_owner_docs", d.id, { status: "delivered" }); toast("سُجِّل التسليم، وما عاد يتعدّل"); reload(); } catch (x) { toast(errText(x), true); busy(b, false); }
    }));
    $$("[data-undo]", view).forEach((b) => b.addEventListener("click", async () => {
      const d = of(b); busy(b, true);
      try { await store.pm.update("pm_owner_docs", d.id, { status: "issued" }); toast("رجع قابلاً للتعديل"); reload(); } catch (x) { toast(errText(x), true); busy(b, false); }
    }));
    $$("[data-del]", view).forEach((b) => b.addEventListener("click", () => { const d = of(b); deleteItemDialog("pm_owner_docs", d.id, `${d.kind === "statement" ? "كشف حساب" : "تقرير"} ${O[d.owner_id]?.full_name || ""} (${fmtDate(d.period_from)} – ${fmtDate(d.period_to)})`, reload); }));
  };
  ["fk", "fo", "fs"].forEach((x) => $("#" + x).addEventListener("input", draw));
  draw();
}

export const propRoutes = { "pm-props": viewProps, "pm-report": viewReport, "pm-docs": viewDocs };

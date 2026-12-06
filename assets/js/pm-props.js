// إدارة الأملاك: العقارات المُدارة لكل مالك (بنسبة أتعاب من عقد الإدارة)،
// والتقرير الدوري للمالك، وسجل الكشوفات والتقارير الصادرة.
import { store, can, riyadhToday } from "./store.js";
import { $, $$, esc, view, dlg, icon, toast, modal, busy, errText, fmtDate, setHead } from "./ui.js";
import { sar } from "./tafqeet.js";
import { loadAll, tabs, feePct, daysBetween, addMonths, paysOf, paidAmt, remainOf, isOpen, settledAmt, ejarAmt, collectStats } from "./pm.js";
import { savedValues, removeValue, norm } from "./suggest.js";
import { tplById, expiryOf } from "./contracts.js";
import { renderContract, values } from "./doc-contract.js";
import { renderStatement } from "./doc-statement.js";
import { pagesToPdf, renderToPdf, downloadBlob } from "./pdf.js";
import { askPdf } from "./pdfopts.js";
import { deleteItemDialog } from "./trash.js";
import { ownerData } from "./owners.js";
import { readDeed, deedImages, canvasToJpeg, imageFileToJpeg, DIRS } from "./deed.js";
import { fileThumb, bindThumbs, openPreview, previewOr } from "./preview.js";

export const KIND_GROUPS = {
  "سكني": ["شقة", "دور", "فيلا", "دبلكس", "تاون هاوس", "أدوار / شقق", "عمارة سكنية", "مجمع سكني"],
  "تجاري": ["عمارة تجارية", "عمارة مختلطة", "مجمع تجاري", "محلات / معارض", "مكاتب", "مستودعات"],
  "أراضٍ": ["أرض سكنية", "أرض تجارية", "أرض سكنية تجارية", "أرض زراعية", "أرض"],
  "أخرى": ["مزرعة", "استراحة", "أخرى"],
};
export const PROP_KINDS = Object.values(KIND_GROUPS).flat();
/** حالة التسويق، ونوع العرض */
export const MKT = { preparing: "قيد التجهيز للتسويق", marketing: "قيد التسويق", negotiating: "مفاوضات جارية", reserved: "محجوز (عربون)", sold: "تم البيع", rented: "تم التأجير", invested: "تم الاستثمار", paused: "التسويق متوقف مؤقتاً" };
export const MKT_DONE = ["sold", "rented", "invested"];
export const OFFER = { sale: "بيع", rent: "إيجار", invest: "استثمار" };
export const isMkt = (p) => p?.mode === "marketing";
export const offerTxt = (p) => (p.offer_types || []).map((k) => OFFER[k]).filter(Boolean).join(" أو ");
const EXP_CATS = ["تسويق", "إعلانات", "تصوير", "لوحة إعلانية", "رسوم حكومية", "صيانة", "خدمات وفواتير", "أخرى"];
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
  setHead("إدارة الأملاك", "العقارات المُدارة", M ? `<button class="btn" id="addp">${icon("plus")}إضافة عقار للمالك</button>` : "");
  const data = await loadAll();
  const { owners, leases, props, O } = data;
  const act = props.filter((p) => p.status === "active");
  const mg = act.filter((p) => !isMkt(p)), mk = act.filter(isMkt);
  const soon = mg.filter((p) => p.contract_end && daysBetween(today, p.contract_end) <= 60);
  const linked = (p) => leases.filter((l) => l.property_id === p.id);
  const noMgmt = owners.filter((o) => leases.some((l) => l.owner_id === o.id && l.status === "active") && !mg.some((p) => p.owner_id === o.id));
  const expOf = (p) => data.expenses.filter((x) => x.property_id === p.id);
  view.innerHTML = `${pmTabs("pm-props")}
    <div class="stats">
      <div class="stat"><span>عقارات تحت الإدارة</span><b>${mg.length}<small>${props.length - act.length ? `· ${props.length - act.length} انتهت` : ""}</small></b></div>
      <div class="stat"><span>عقارات وأراضٍ قيد التسويق</span><b>${mk.filter((p) => !MKT_DONE.includes(p.mkt_status)).length}<small>${mk.some((p) => MKT_DONE.includes(p.mkt_status)) ? `· ${mk.filter((p) => MKT_DONE.includes(p.mkt_status)).length} أُنجزت` : ""}</small></b></div>
      <div class="stat"><span>عقود إيجار تحت الإدارة</span><b>${leases.filter((l) => l.status === "active" && l.property?.status === "active").length}<small>من ${leases.filter((l) => l.status === "active").length} سارية</small></b></div>
      <div class="stat"><span>عقود إدارة تنتهي خلال ٦٠ يوماً</span><b class="${soon.length ? "neg" : ""}">${soon.length}</b></div>
    </div>
    <div class="tools"><select class="in" id="fo"><option value="">كل الملاك</option>${owners.map((o) => `<option value="${o.id}"${ownerFilter === o.id ? " selected" : ""}>${esc(o.full_name)}</option>`).join("")}</select>
      <select class="in" id="fm"><option value="">إدارة وتسويق</option><option value="manage">تحت الإدارة والتأجير</option><option value="marketing">قيد التسويق (بيع، إيجار، استثمار)</option></select>
      <label class="chk"><input type="checkbox" id="fe"> إظهار المنتهية</label></div>
    <section class="panel" id="plist"></section>
    ${noMgmt.length ? `<section class="panel"><header><h2>ملاك بدون إدارة أملاك</h2><div class="sp"></div><span class="muted" style="font-size:14px">عقودهم بدون أتعاب إدارة (٠٪)</span></header>
      <div class="pad" style="display:flex;flex-wrap:wrap;gap:8px">${noMgmt.map((o) => `<a class="tag" href="#owner~${o.id}">${esc(o.full_name)}</a>`).join("")}</div></section>` : ""}
    <p class="muted" style="font-size:14px">كل عقار يخص المالك يُضاف هنا: شقة، دور، فيلا، دبلكس، تاون هاوس، عمارة، مزرعة، استراحة، أو أرض. اختر «إدارة وتأجير» لما يكون بينكم عقد إدارة أملاك (الأتعاب تنحسب على الإيجار المحصّل خلال مدة العقد)، أو «تسويق» للعقار المعروض للبيع أو الإيجار أو الاستثمار. كله يظهر في التقرير الدوري وكشف حساب المالك.</p>`;
  const draw = () => {
    const fo = $("#fo").value, fe = $("#fe").checked, fm = $("#fm").value;
    const list = props.filter((p) => (!fo || p.owner_id === fo) && (fe || p.status === "active") && (!fm || (fm === "marketing") === isMkt(p)));
    const byOwner = {};
    list.forEach((p) => (byOwner[p.owner_id] ||= []).push(p));
    $("#plist").innerHTML = !list.length ? `<div class="empty"><b>لا توجد عقارات${fo ? " لهذا المالك" : ""}</b>${M ? "أضف عقار المالك سواء تحت الإدارة أو قيد التسويق." : ""}</div>` :
      `<div class="scroll"><table class="t"><thead><tr><th>العقار</th><th>المالك</th><th>التعامل</th><th>العقد / المدة</th><th class="amt">الإيجار / المصروفات</th><th>الحالة</th><th></th></tr></thead><tbody>
      ${Object.entries(byOwner).map(([oid, ps]) => ps.map((p) => { const ls = linked(p), end = p.contract_end, left = end ? daysBetween(today, end) : null, mkt = isMkt(p), xs = expOf(p); return `<tr data-id="${p.id}">
        <td><b style="font-weight:600">${esc(p.name)}</b><br><small class="muted">${[p.kind, p.district, p.city, p.units ? `${p.units} وحدة` : "", p.area ? `${sar(p.area).replace(/\.00$/, "")} م²` : "", p.plan_no ? `مخطط ${p.plan_no}` : "", p.parcel_no ? `قطعة ${p.parcel_no}` : ""].filter(Boolean).map(esc).join(" · ")}</small></td>
        <td><a href="#owner~${oid}">${esc(O[oid]?.full_name || "")}</a></td>
        <td>${mkt ? `<span class="tag cu">تسويق${offerTxt(p) ? `: ${esc(offerTxt(p))}` : ""}</span>${p.asking_price ? `<br><small class="muted">السعر المطلوب <span class="ltr">${sar(p.asking_price)}</span>${p.price_note ? ` · ${esc(p.price_note)}` : ""}</small>` : ""}` : `<span class="tag ok">إدارة ${Number(p.mgmt_fee_pct)}٪</span>`}</td>
        <td>${mkt ? `<small class="muted">${p.mkt_since ? `منذ ${fmtDate(p.mkt_since)}` : "—"}${p.commission_pct != null ? `<br>السعي ${Number(p.commission_pct)}٪` : ""}</small>` : `${p.contract_ref ? `<span class="ref ltr">${esc(p.contract_ref)}</span><br>` : '<small class="muted">عقد خارج النظام</small><br>'}<small class="muted">${p.contract_start ? fmtDate(p.contract_start) : "—"} إلى ${end ? fmtDate(end) : "مفتوح"}</small>${left != null && left <= 60 && p.status === "active" ? `<br><span class="tag ${left < 0 ? "no" : "cu"}">${left < 0 ? "انتهى" : `ينتهي بعد ${left} يوم`}</span>` : ""}`}</td>
        <td class="amt num">${mkt ? (xs.length ? `${sar(xs.reduce((s, x) => s + Number(x.amount), 0))}<br><small class="muted">${xs.length} مصروف</small>` : "—") : `${ls.filter((l) => l.status === "active").length} عقد${ls.length ? `<br><small class="muted">${ls.map((l) => esc(l.unit_label)).slice(0, 2).join("، ")}${ls.length > 2 ? "…" : ""}</small>` : ""}`}</td>
        <td>${p.status !== "active" ? `<span class="tag">${mkt ? "انتهى التسويق" : "انتهت الإدارة"}</span>` : mkt ? `<span class="tag ${MKT_DONE.includes(p.mkt_status) ? "ok" : "cu"}">${MKT[p.mkt_status] || "قيد التسويق"}</span>` : '<span class="tag ok">تحت الإدارة</span>'}</td>
        <td class="acts">${p.deed_path ? fileThumb({ key: "prop:" + p.deed_path, get: () => store.propFile.url(p.deed_path), name: p.deed_name || "صك.pdf", mime: "application/pdf", title: `صك ${p.deed_no || ""}`.trim() }) : ""}${M ? `<button class="btn ghost sm" data-exp>المصروفات</button><button class="btn ghost sm" data-ed>تعديل</button><button class="btn ghost sm" data-del>حذف</button>` : ""}</td></tr>`; }).join("")).join("")}
      </tbody></table></div>`;
    const of = (b) => props.find((p) => p.id === b.closest("tr").dataset.id);
    $$("[data-ed]", view).forEach((b) => b.addEventListener("click", () => propDialog(data, of(b))));
    $$("[data-exp]", view).forEach((b) => b.addEventListener("click", () => expDialog(data, of(b))));
    bindThumbs(view);
    $$("[data-del]", view).forEach((b) => b.addEventListener("click", () => { const p = of(b); deleteItemDialog("pm_properties", p.id, `العقار «${p.name}»`, reload); }));
  };
  ["fo", "fe", "fm"].forEach((x) => $("#" + x).addEventListener("input", draw));
  $("#addp")?.addEventListener("click", () => propDialog(data, null, $("#fo").value));
  draw();
}

const openFile = (path) => openPreview({ key: "prop:" + path, get: () => store.propFile.url(path), name: "صك.pdf", mime: "application/pdf", title: "الصك" });

/** مصروفات العقار (تسويق، صيانة، رسوم...): على حساب المالك تُخصم من كشفه، وعلى حساب هجف للعلم فقط */
function expDialog(data, p) {
  const today = riyadhToday();
  const draw = (d) => {
    const xs = data.expenses.filter((x) => x.property_id === p.id).sort((a, b) => b.spent_on.localeCompare(a.spent_on));
    $("#xl", d).innerHTML = xs.length ? `<ul class="explist">${xs.map((x) => `<li data-id="${x.id}"><span>${esc(x.description)}<small class="muted"> · ${fmtDate(x.spent_on)}${x.category ? ` · ${esc(x.category)}` : ""} · ${x.on_owner === false ? "على حساب هجف" : "على حساب المالك"}</small></span><b class="ltr">${sar(x.amount)}</b><button class="btn ghost sm" type="button" data-delx>حذف</button></li>`).join("")}</ul>`
      : '<p class="muted" style="font-size:14px;margin:0 0 8px">لا توجد مصروفات مسجلة على هذا العقار.</p>';
    $$("[data-delx]", d).forEach((b) => b.addEventListener("click", () => {
      const x = data.expenses.find((e) => e.id === b.closest("li").dataset.id);
      deleteItemDialog("pm_owner_expenses", x.id, `المصروف «${x.description}» (${sar(x.amount)} ر.س)`, reload);
    }));
  };
  modal(`<header><h3>مصروفات: ${esc(p.name)}</h3></header>
    <form class="db" id="xf" novalidate>
      <div id="xl"></div>
      <label class="field"><span>البيان</span><input class="in" name="description" data-sg="pm.exp" autocomplete="off" maxlength="100" placeholder="${isMkt(p) ? "إعلانات ممولة، تصوير، لوحة إعلانية، رسوم منصة" : "صيانة سباكة، الدور الأول"}"></label>
      <div class="row c3"><label class="field"><span>المبلغ</span><input class="in ltr" name="amount" inputmode="decimal" style="text-align:right"></label>
        <label class="field"><span>التاريخ</span><input class="in ltr" type="date" name="spent_on" value="${today}" style="text-align:right"></label>
        <label class="field"><span>التصنيف</span><select class="in" name="category">${EXP_CATS.map((c) => `<option${(isMkt(p) ? "تسويق" : "صيانة") === c ? " selected" : ""}>${c}</option>`).join("")}</select></label></div>
      <div class="field"><span>على حساب</span><div class="seg" role="radiogroup"><label><input type="radio" name="on" value="owner" checked><span>المالك (يُخصم من كشف حسابه)</span></label><label><input type="radio" name="on" value="hjf"><span>هجف (يظهر للمالك للعلم فقط)</span></label></div></div>
      <div class="alert err" id="xe" hidden></div>
    </form>
    <footer><button class="btn" id="xgo" type="button">إضافة المصروف</button><button class="btn sec" data-close type="button">إغلاق</button></footer>`, (d) => {
    draw(d);
    d.addEventListener("close", () => reload(), { once: true });
    $("#xgo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, f = $("#xf", d), xe = $("#xe", d);
      const amt = Number(String(f.amount.value).replace(/[,\s]/g, "").replace("٫", "."));
      if (!f.description.value.trim() || !(amt > 0) || !f.spent_on.value) { xe.textContent = "اكتب البيان والمبلغ والتاريخ"; xe.hidden = false; return; }
      busy(B, true);
      try {
        const r = await store.pm.insert("pm_owner_expenses", { owner_id: p.owner_id, property_id: p.id, spent_on: f.spent_on.value, description: f.description.value.trim(), amount: amt, category: f.category.value || null, on_owner: f.on.value === "owner" });
        data.expenses.push(r); f.description.value = f.amount.value = ""; xe.hidden = true; draw(d); toast("أُضيف المصروف");
      } catch (x) { xe.textContent = errText(x); xe.hidden = false; } finally { busy(B, false); }
    });
  });
  dlg.style.maxWidth = "680px"; dlg.addEventListener("close", () => (dlg.style.maxWidth = ""), { once: true });
}

async function propDialog(data, p, ownerPre) {
  const contracts = (await store.listDocuments({ type: "contract" }).catch(() => [])).filter((c) => c.data?.tpl === "pm-contract" && c.status !== "void");
  const used = new Set(data.props.filter((x) => x.id !== p?.id && x.contract_ref).map((x) => x.contract_ref));
  const id = p?.id || crypto.randomUUID();
  const mode0 = p ? (isMkt(p) ? "marketing" : "manage") : "manage";
  const bnd = (k) => (p?.bounds || []).find((b) => b.dir === DIRS[k]) || {};
  const kindOpts = (cur) => Object.entries(KIND_GROUPS).map(([g, ks]) => `<optgroup label="${g}">${ks.map((k) => `<option${cur === k ? " selected" : ""}>${k}</option>`).join("")}</optgroup>`).join("") + (cur && !PROP_KINDS.includes(cur) ? `<option selected>${esc(cur)}</option>` : "");
  let deedFile = null, sketchBlob = null, sketchUrl = null;
  modal(`<header><h3>${p ? "تعديل عقار" : "إضافة عقار للمالك"}</h3></header>
    <form class="db" id="qf" novalidate>
      <label class="field"><span>المالك</span><select class="in" name="owner_id"${p ? " disabled" : ""}><option value="">اختر…</option>${data.owners.map((o) => `<option value="${o.id}"${(p?.owner_id || ownerPre) === o.id ? " selected" : ""}>${esc(o.full_name)}</option>`).join("")}</select></label>
      <div class="field"><span>نوع التعامل</span><div class="seg" role="radiogroup"><label><input type="radio" name="mode" value="manage"${mode0 === "manage" ? " checked" : ""}><span>إدارة وتأجير (عقد إدارة أملاك)</span></label><label><input type="radio" name="mode" value="marketing"${mode0 === "marketing" ? " checked" : ""}><span>تسويق (بيع، إيجار، استثمار)</span></label></div></div>
      <div class="row c2"><label class="field"><span>نوع العقار</span><select class="in" name="kind"><option value="">—</option>${kindOpts(p?.kind)}</select></label>
      <label class="field"><span>اسم العقار <em>(يظهر للمالك في التقرير)</em></span><input class="in" name="name" maxlength="120" value="${esc(p?.name || "")}" placeholder="مثال: أرض النرجس قطعة ٥١٢، فيلا الملقا"></label></div>

      <fieldset class="pset"><legend>الصك وبيانات العقار</legend>
        <div class="field"><span>ملف الصك PDF <em>(اختياري: نقرأ منه البيانات والكروكي تلقائياً، وراجعها قبل الحفظ)</em></span>
          <div class="chips"><input class="in" type="file" name="deed" accept="application/pdf" style="max-width:320px">${p?.deed_path ? `<button class="btn ghost sm" type="button" id="deedv">عرض الصك الحالي</button>` : ""}<span class="muted" id="deeds" style="font-size:14px"></span></div></div>
        <div class="row c3"><label class="field"><span>رقم الصك</span><input class="in ltr" name="deed_no" maxlength="40" value="${esc(p?.deed_no || "")}" style="text-align:right"></label>
          <label class="field"><span>تاريخ الصك</span><input class="in" name="deed_date" maxlength="30" value="${esc(p?.deed_date || "")}" placeholder="1445/05/20 هـ"></label>
          <label class="field"><span>المساحة م²</span><input class="in ltr" name="area" inputmode="decimal" value="${p?.area ?? ""}" style="text-align:right"></label></div>
        <div class="row c4e"><label class="field"><span>المدينة</span><input class="in" name="city" data-sg="city" autocomplete="off" maxlength="60" value="${esc(p?.city ?? "الرياض")}"></label>
          <label class="field"><span>الحي</span><input class="in" name="district" data-sg="district" autocomplete="off" maxlength="80" value="${esc(p?.district || "")}"></label>
          <label class="field"><span>رقم المخطط</span><input class="in ltr" name="plan_no" maxlength="40" value="${esc(p?.plan_no || "")}" style="text-align:right"></label>
          <label class="field"><span>رقم القطعة</span><input class="in ltr" name="parcel_no" maxlength="60" value="${esc(p?.parcel_no || "")}" style="text-align:right"></label></div>
        <div class="row c2"><label class="field"><span>العنوان <em>(اختياري)</em></span><input class="in" name="address" maxlength="300" value="${esc(p?.address || "")}"></label>
          <label class="field"><span>رابط الموقع على الخريطة <em>(اختياري)</em></span><input class="in ltr" name="location_url" maxlength="500" value="${esc(p?.location_url || "")}" placeholder="https://maps.app.goo.gl/..." style="text-align:right"></label></div>
        <div class="field"><span>الأطوال والحدود</span>
          <table class="t bnd"><thead><tr><th>الاتجاه</th><th style="width:110px">الطول (م)</th><th>الحد</th></tr></thead><tbody>
          ${DIRS.map((d, k) => `<tr><td>${d}</td><td><input class="in ltr" name="bl${k}" maxlength="12" value="${esc(bnd(k).len || "")}" style="text-align:right"></td><td><input class="in" name="bd${k}" data-sg="boundary" autocomplete="off" maxlength="160" value="${esc(bnd(k).desc || "")}" placeholder="شارع عرض 20م / القطعة رقم 513"></td></tr>`).join("")}
          </tbody></table></div>
        <div class="field"><span>صورة الكروكي <em>(من الصك أو صورة ترفعها)</em></span>
          <div id="skc" class="sketch-cur">${p?.sketch_path ? '<small class="muted">جارٍ التحميل…</small>' : '<small class="muted">لا توجد صورة</small>'}</div>
          <div id="skp" class="sketch-pick" hidden></div>
          <div class="chips" style="margin-top:6px"><input class="in" type="file" name="sketch" accept="image/*" style="max-width:320px"><button class="btn ghost sm" type="button" id="skx" ${p?.sketch_path ? "" : "hidden"}>إزالة الصورة</button></div></div>
        <div class="row c2" data-m="manage"><label class="field"><span>عدد الوحدات</span><input class="in ltr" name="units" inputmode="numeric" value="${p?.units ?? ""}" style="text-align:right"></label></div>
      </fieldset>

      <fieldset class="pset" data-m="marketing"><legend>التسويق</legend>
        <div class="field"><span>معروض لـ</span><div class="chips">${Object.entries(OFFER).map(([k, l]) => `<label class="chip"><input type="checkbox" name="offer" value="${k}"${(p?.offer_types || []).includes(k) ? " checked" : ""}>${l}</label>`).join("")}</div></div>
        <div class="row c3"><label class="field"><span>حالة التسويق</span><select class="in" name="mkt_status">${Object.entries(MKT).map(([k, l]) => `<option value="${k}"${(p?.mkt_status || "marketing") === k ? " selected" : ""}>${l}</option>`).join("")}</select></label>
          <label class="field"><span>السعر المطلوب (ر.س)</span><input class="in ltr" name="asking_price" inputmode="decimal" value="${p?.asking_price ?? ""}" style="text-align:right"></label>
          <label class="field"><span>ملاحظة السعر</span><input class="in" name="price_note" data-sg="price_note" autocomplete="off" maxlength="120" value="${esc(p?.price_note || "")}" placeholder="قابل للتفاوض / سنوياً / للمتر"></label></div>
        <div class="row c3"><label class="field"><span>بداية التسويق</span><input class="in ltr" type="date" name="mkt_since" value="${esc(p?.mkt_since || "")}" style="text-align:right"></label>
          <label class="field"><span>السعي ٪ <em>(اختياري)</em></span><input class="in ltr" name="commission_pct" inputmode="decimal" value="${p?.commission_pct ?? ""}" style="text-align:right"></label>
          <label class="field"><span>عقد التسويق <em>(اختياري)</em></span><input class="in ltr" name="mkt_ref" maxlength="40" value="${esc(isMkt(p || {}) ? p?.contract_ref || "" : "")}" placeholder="HJF-BRK-..." style="text-align:right"></label></div>
        <label class="field"><span>آخر مستجدات التسويق <em>(تظهر للمالك في التقرير)</em></span><textarea class="in" name="mkt_notes" rows="2" maxlength="2000" placeholder="عُرضت على ٣ مستثمرين، ووصل عرض مبدئي…">${esc(p?.mkt_notes || "")}</textarea></label>
      </fieldset>

      <fieldset class="pset" data-m="manage"><legend>عقد إدارة الأملاك</legend>
        <label class="field"><span>عقد إدارة الأملاك <em>(اختياري: اختيار العقد يعبّي البيانات منه)</em></span><select class="in" name="contract_ref"></select></label>
        <div class="field"><span>أتعاب الإدارة ٪ من الإيجار المحصّل <em>(حسب عقد الإدارة)</em></span>
          <div class="chips" id="feech">${FEES.map((x) => `<button type="button" class="chip" data-fee="${x}">${x}٪</button>`).join("")}<input class="in ltr" name="mgmt_fee_pct" inputmode="decimal" value="${p && !isMkt(p) ? Number(p.mgmt_fee_pct) : ""}" placeholder="نسبة أخرى" style="width:110px;text-align:right"></div></div>
        <div class="row c2"><label class="field"><span>بداية عقد الإدارة</span><input class="in ltr" type="date" name="contract_start" value="${esc(p?.contract_start || "")}" style="text-align:right"></label>
        <label class="field"><span>نهاية عقد الإدارة <em>(فارغ = مفتوح)</em></span><input class="in ltr" type="date" name="contract_end" value="${esc(p?.contract_end || "")}" style="text-align:right"></label></div>
        <div class="field"><span>عقود الإيجار في هذا العقار <em>(الأتعاب تنحسب عليها)</em></span><div id="ql" class="checks"></div></div>
      </fieldset>
      <div class="row c2"><label class="field"><span>الحالة</span><select class="in" name="status"><option value="active"${p?.status !== "ended" ? " selected" : ""} data-l="تحت الإدارة|سارٍ مع هجف">تحت الإدارة</option><option value="ended"${p?.status === "ended" ? " selected" : ""} data-l="انتهت الإدارة|انتهى التسويق مع هجف">انتهت الإدارة</option></select></label></div>
      <label class="field"><span>ملاحظات داخلية</span><textarea class="in" name="notes" rows="2" maxlength="2000">${esc(p?.notes || "")}</textarea></label>
      <div class="alert err" id="qe" hidden></div>
    </form>
    <footer><button class="btn" id="qgo" type="button">حفظ</button><button class="btn sec" data-close type="button">رجوع</button></footer>`, (d) => {
    const f = $("#qf", d);
    const mode = () => f.mode.value;
    const syncMode = () => {
      $$("[data-m]", d).forEach((x) => (x.hidden = x.dataset.m !== mode()));
      $$("[name=status] option", d).forEach((o) => (o.textContent = o.dataset.l.split("|")[mode() === "marketing" ? 1 : 0]));
    };
    $$("[name=mode]", d).forEach((r) => r.addEventListener("change", syncMode));
    f.kind.addEventListener("change", () => { if (!p && /^أرض|مزرعة/.test(f.kind.value) && !$$("[name=mode]", d).some((r) => r.checked && r.value === "marketing")) { f.mode.value = "marketing"; syncMode(); } });
    syncMode();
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

    // الكروكي: الحالية، أو المختارة من الصك، أو صورة مرفوعة
    let removeSketch = false;
    const showSketch = (url, note) => { $("#skc", d).innerHTML = url ? `<img src="${url}" alt="الكروكي"><small class="muted">${note || ""}</small>` : '<small class="muted">لا توجد صورة</small>'; $("#skx", d).hidden = !url; };
    if (p?.sketch_path) store.propFile.url(p.sketch_path).then(async (u) => { if (!u) return showSketch(null); if (u.startsWith("blob:")) return showSketch(u, "الصورة الحالية"); sketchUrl = URL.createObjectURL(await (await fetch(u)).blob()); showSketch(sketchUrl, "الصورة الحالية"); }).catch(() => showSketch(null));
    $("#skx", d).addEventListener("click", () => { sketchBlob = null; removeSketch = true; showSketch(null); });
    const setSketch = (blob, note) => { sketchBlob = blob; removeSketch = false; if (sketchUrl) URL.revokeObjectURL(sketchUrl); sketchUrl = URL.createObjectURL(blob); showSketch(sketchUrl, note); };
    f.sketch.addEventListener("change", async () => {
      const file = f.sketch.files[0]; if (!file) return;
      try { setSketch(await imageFileToJpeg(file), "صورة جديدة (تُحفظ مع العقار)"); } catch { toast("تعذّر قراءة الصورة. جرّب PNG أو JPG", true); }
    });
    $("#deedv", d)?.addEventListener("click", () => openFile(p.deed_path));

    // قراءة الصك
    f.deed.addEventListener("change", async () => {
      const file = f.deed.files[0]; deedFile = null; if (!file) return;
      const st = $("#deeds", d);
      if (file.type && file.type !== "application/pdf") { st.textContent = "الملف لازم يكون PDF"; return; }
      if (file.size > 15e6) { st.textContent = "حجم الملف أكبر من ١٥ ميجا"; return; }
      deedFile = file; st.innerHTML = '<span class="spinner"></span> جارٍ قراءة الصك…';
      try {
        const r = await readDeed(file);
        const set = (k, v) => { if (v != null && v !== "" && !String(f[k].value).trim()) f[k].value = v; };
        set("deed_no", r.deed_no); set("deed_date", r.deed_date); set("area", r.area); set("plan_no", r.plan_no); set("parcel_no", r.parcel_no); set("district", r.district);
        if (r.city && (!f.city.value.trim() || f.city.value === "الرياض")) f.city.value = r.city;
        r.bounds.forEach((b) => { const k = DIRS.indexOf(b.dir); if (k < 0) return; if (!f["bl" + k].value.trim()) f["bl" + k].value = b.len; if (!f["bd" + k].value.trim()) f["bd" + k].value = b.desc; });
        if (!f.name.value.trim() && (r.parcel_no || r.district)) f.name.value = [f.kind.value || "أرض", r.district, r.parcel_no ? `قطعة ${r.parcel_no}` : ""].filter(Boolean).join(" ").slice(0, 120);
        st.textContent = r.found ? `قرأنا ${r.found} من ٨ بيانات من الصك. راجعها وكمّل الناقص.` : "ما قدرنا نقرأ نص الصك (غالباً صورة ممسوحة). عبّ البيانات يدوياً، والصك ينحفظ مع العقار.";
      } catch { st.textContent = "تعذّرت قراءة الصك. عبّ البيانات يدوياً، والصك ينحفظ مع العقار."; }
      // صور الصك: اختر الكروكي
      try {
        const imgs = await deedImages(file), box = $("#skp", d);
        if (!imgs.length) return;
        box.hidden = false;
        box.innerHTML = `<small class="muted">اختر صورة الكروكي من الصك${imgs.some((x) => x.kind === "img") ? "" : " (ما لقينا صورة مستقلة، تقدر تختار الصفحة كاملة)"}:</small><div class="thumbs">${imgs.map((x, i) => `<button type="button" class="thumb" data-i="${i}" title="${x.kind === "img" ? `صورة من الصفحة ${x.page}` : `الصفحة ${x.page} كاملة`}"><img src="${x.canvas.toDataURL("image/jpeg", 0.7)}" alt=""><span>${x.kind === "img" ? `صورة · ص${x.page}` : `الصفحة ${x.page}`}</span></button>`).join("")}</div>`;
        $$("[data-i]", box).forEach((b) => b.addEventListener("click", async () => {
          $$(".thumb", box).forEach((t) => t.classList.toggle("on", t === b));
          setSketch(await canvasToJpeg(imgs[+b.dataset.i].canvas), "من الصك (تُحفظ مع العقار)");
        }));
      } catch { /* لا صور */ }
    });

    $("#qgo", d).addEventListener("click", async (e) => {
      const B = e.currentTarget, v = Object.fromEntries(new FormData(f)), qe = $("#qe", d), M = mode() === "marketing";
      const oid = p?.owner_id || f.owner_id.value, pct = Number(String(v.mgmt_fee_pct).replace("٫", "."));
      const numOf = (s) => (String(s ?? "").trim() === "" ? null : Number(String(s).replace(/[,\s]/g, "").replace("٫", ".")));
      const area = numOf(v.area), price = numOf(v.asking_price), comm = numOf(v.commission_pct);
      const offers = $$("[name=offer]", d).filter((x) => x.checked).map((x) => x.value);
      const err = !oid ? "اختر المالك" : v.name.trim().length < 2 ? "اكتب اسم العقار" : !v.kind ? "اختر نوع العقار"
        : !M && !(String(v.mgmt_fee_pct).trim() !== "" && pct >= 0 && pct <= 100) ? "حدّد نسبة أتعاب الإدارة حسب العقد"
        : M && !offers.length ? "حدّد العقار معروض لبيع أو إيجار أو استثمار"
        : (area != null && !(area >= 0)) || (price != null && !(price >= 0)) || (comm != null && !(comm >= 0 && comm <= 100)) ? "تأكد من الأرقام (المساحة، السعر، السعي)"
        : v.location_url.trim() && !/^https:\/\//.test(v.location_url.trim()) ? "رابط الموقع لازم يبدأ بـ https://"
        : !M && v.contract_start && v.contract_end && v.contract_end < v.contract_start ? "نهاية عقد الإدارة قبل بدايته" : null;
      if (err) { qe.textContent = err; qe.hidden = false; qe.scrollIntoView({ block: "nearest" }); return; }
      const bounds = DIRS.map((dir, k) => ({ dir, len: String(v["bl" + k] || "").trim(), desc: String(v["bd" + k] || "").trim() })).filter((b) => b.len || b.desc);
      const row = { name: v.name.trim(), kind: v.kind || null, city: v.city.trim() || null, district: v.district.trim() || null, address: v.address.trim() || null, deed_no: v.deed_no.trim() || null,
        deed_date: v.deed_date.trim() || null, area, plan_no: v.plan_no.trim() || null, parcel_no: v.parcel_no.trim() || null, location_url: v.location_url.trim() || null, bounds,
        mode: M ? "marketing" : "manage", status: v.status, notes: v.notes.trim() || null,
        ...(M ? { offer_types: offers, mkt_status: v.mkt_status, asking_price: price, price_note: v.price_note.trim() || null, commission_pct: comm, mkt_since: v.mkt_since || null, mkt_notes: v.mkt_notes.trim() || null,
                  mgmt_fee_pct: 0, contract_ref: v.mkt_ref.trim() || null, contract_start: null, contract_end: null, units: null }
              : { units: v.units ? Number(v.units) : null, mgmt_fee_pct: pct, contract_ref: v.contract_ref || null, contract_start: v.contract_start || null, contract_end: v.contract_end || null, offer_types: [], mkt_status: null }) };
      busy(B, true);
      try {
        if (deedFile) { row.deed_path = await store.propFile.upload({ id }, "deed", deedFile); row.deed_name = String(deedFile.name || "صك.pdf").slice(0, 160); }
        if (sketchBlob) row.sketch_path = await store.propFile.upload({ id }, "sketch", sketchBlob);
        else if (removeSketch) row.sketch_path = null;
        const saved = p ? await store.pm.update("pm_properties", p.id, row) : await store.pm.insert("pm_properties", { id, owner_id: oid, ...row });
        const pick = new Set(M ? [] : $$("[name=lease]", d).filter((x) => x.checked).map((x) => x.value));
        for (const l of data.leases.filter((l) => l.owner_id === oid)) {
          const want = pick.has(l.id) ? saved.id : l.property_id === saved.id ? null : l.property_id;
          if ((want || null) !== (l.property_id || null)) await store.pm.update("pm_leases", l.id, { property_id: want });
        }
        dlg.close(); toast("تم الحفظ"); reload();
      } catch (x) { qe.textContent = errText(x); qe.hidden = false; busy(B, false); }
    });
  });
  dlg.style.maxWidth = "820px"; dlg.addEventListener("close", () => { dlg.style.maxWidth = ""; if (sketchUrl) URL.revokeObjectURL(sketchUrl); }, { once: true });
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
  const opt = (k, x, del) => `<label><input type="checkbox" name="${k}_opt" value="${esc(x)}"${(pre[k + "_opts"] || []).includes(x) ? " checked" : ""}>${esc(x)}${del ? `<button type="button" class="mp-del" data-del="${esc(x)}" title="حذف من القائمة">×</button>` : ""}</label>`;
  // البنود التي كُتبت يدوياً في تقارير سابقة تُضاف لنفس القائمة
  const extra = {};
  for (const k of Object.keys(SEC)) { const base = new Set(REPORT_OPTS[k].map(norm)); extra[k] = (await savedValues(`report.${k}`)).filter((x) => !base.has(norm(x))); }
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
        <details class="mpick" data-k="${k}"><summary><span>اختر من القائمة</span><b hidden>0</b></summary><div class="mp-list">${REPORT_OPTS[k].map((x) => opt(k, x)).join("")}${extra[k].map((x) => opt(k, x, true)).join("")}</div></details>
        <div class="mp-sel" data-sel="${k}"></div>
        <textarea class="in" name="${k}" data-sg="report.${k}" data-sg-lines data-sg-nopop rows="3" maxlength="2000" placeholder="إضافة بنود أخرى، كل سطر بند (تُحفظ في القائمة للمرة القادمة)">${esc(pre[k] || "")}</textarea></div>`).join("")}</div>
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
  // حذف بند محفوظ خاطئ من القائمة
  $$(".mp-del", f).forEach((b) => b.addEventListener("click", async (e) => {
    e.preventDefault(); e.stopPropagation();
    if (!b.classList.contains("arm")) { b.classList.add("arm"); b.textContent = "حذف؟"; return; }
    const lab = b.closest("label"), k = lab.closest(".mpick").dataset.k;
    try { await removeValue(`report.${k}`, b.dataset.del); if (!lab.querySelector("input").checked) lab.remove(); else b.remove(); toast("حُذف من القائمة"); }
    catch { toast("تعذر الحذف من القائمة", true); }
  }));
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
  const pagesOf = async (tpl, doc, opt) => renderContract(await withImages(tpl), doc, opt);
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
export function reportDoc(D, f, today, P) {
  const { o, contracts, payments } = D;
  const leases = P ? D.leases.filter((l) => l.property_id === P.id) : D.leases;
  const expenses = P ? D.expenses.filter((x) => x.property_id === P.id) : D.expenses;
  const from = f.from, to = f.to;
  const inP = (d) => d && d >= from && d <= to;
  const span = daysBetween(from, to) + 1;
  const nextTo = new Date(Date.parse(to + "T00:00:00Z") + span * 864e5).toISOString().slice(0, 10);
  const lines = (s) => String(s || "").split(/\r?\n/).map((x) => x.replace(/^\s*(?:[-•*]|\d+[.)-])\s*/, "").trim()).filter(Boolean);
  const r2 = (x) => Math.round(x * 100) / 100;

  const inst = leases.flatMap((l) => l.inst.map((i) => ({ ...i, l })));
  const paidP = inst.flatMap((i) => paysOf(i).filter((p) => inP(p.paid_on)).map((p) => ({ ...p, l: i.l })));
  const gross = r2(paidP.reduce((s, p) => s + Number(p.amount), 0));
  const fee = Math.round(paidP.reduce((s, p) => s + Number(p.amount) * feePct(p.l, p.paid_on), 0)) / 100;
  const pcts = [...new Set(paidP.map((p) => feePct(p.l, p.paid_on)).filter((x) => x > 0))];
  const C = collectStats(leases, from, to);
  const ejPcts = [...new Set(C.ejarLines.map((x) => x.pct).filter((x) => x > 0))];
  const exp = expenses.filter((x) => inP(x.spent_on));
  const expOwner = exp.filter((x) => x.on_owner !== false), expHjf = exp.filter((x) => x.on_owner === false);
  const expT = r2(expOwner.reduce((s, x) => s + Number(x.amount), 0)), expHjfT = r2(expHjf.reduce((s, x) => s + Number(x.amount), 0));
  const outP = P ? [] : payments.filter((p) => p.status !== "void" && inP(p.issue_date));
  const outT = outP.reduce((s, p) => s + Number(p.amount || 0), 0);
  const live = contracts.filter((c) => c.status !== "void");
  const managed = D.props.filter((p) => p.status === "active" && !isMkt(p) && (!P || p.id === P.id));
  const mkts = D.props.filter((p) => isMkt(p) && (!P || p.id === P.id) && (p.status === "active" || String(p.updated_at || "").slice(0, 10) >= from));
  const PN = Object.fromEntries(D.props.map((p) => [p.id, p.name]));
  const net = r2(gross - fee - expT);

  const done = [
    ...C.ejarLines.map((x) => `سداد دفعة ${x.unit} من ${x.tenant || "المستأجر"} عبر منصة إيجار بمبلغ ${sar(x.amount)} ر.س${x.paid ? ` بتاريخ ${fmtDate(x.paid)}` : ` (استحقاق ${fmtDate(x.due)})`}، ويُحوَّل للمالك مباشرة من المنصة`),
    ...paidP.map((p) => `تحصيل دفعة ${p.l.unit_label} من ${p.l.tenant?.full_name || "المستأجر"} عن طريق هجف بمبلغ ${sar(p.amount)} ر.س بتاريخ ${fmtDate(p.paid_on)}${p.receipt_ref ? `، سند ${p.receipt_ref}` : ""}`),
    ...exp.map((x) => `${x.description}${x.property_id && PN[x.property_id] && mkts.some((m) => m.id === x.property_id) ? ` (${PN[x.property_id]})` : ""}: ${sar(x.amount)} ر.س بتاريخ ${fmtDate(x.spent_on)}${x.on_owner === false ? "، على حساب هجف" : ""}`),
    ...outP.map((p) => `تحويل ${sar(p.amount)} ر.س للمالك بتاريخ ${fmtDate(p.issue_date)}، سند ${p.ref_no}`),
    ...leases.filter((l) => inP(l.start_date)).map((l) => `بدء عقد إيجار ${l.unit_label} مع ${l.tenant?.full_name || ""} حتى ${fmtDate(l.end_date)}`),
    ...(P ? [] : live.filter((c) => inP(c.issue_date)).map((c) => `إصدار ${tplById[c.data?.tpl]?.title || "عقد"} رقم ${c.ref_no}`)),
    ...(f.done_opts || []), ...lines(f.done),
  ];
  const notDone = [
    ...inst.filter((i) => isOpen(i.l, i) && i.due_date <= to).map((i) => `دفعة ${i.l.unit_label} المستحقة في ${fmtDate(i.due_date)}: ${settledAmt(i) ? `سُدّد منها ${sar(settledAmt(i))} وبقي ${sar(remainOf(i))}` : `بمبلغ ${sar(i.amount)}`} ر.س لم تُسدَّد، متأخرة ${Math.max(0, daysBetween(i.due_date, today))} يوماً`),
    ...leases.filter((l) => l.status === "active" && l.end_date < to).map((l) => `انتهى عقد إيجار ${l.unit_label} في ${fmtDate(l.end_date)} ولم يُجدَّد بعد`),
    ...(P ? [] : live.filter((c) => !c.signed_at && c.issue_date <= to).map((c) => `${tplById[c.data?.tpl]?.title || "عقد"} رقم ${c.ref_no} بانتظار التوقيع`)),
    ...(f.pending_opts || []), ...lines(f.pending),
  ];
  const next = [
    ...inst.filter((i) => isOpen(i.l, i) && i.l.status === "active" && i.due_date > to && i.due_date <= nextTo).map((i) => `دفعة ${i.l.unit_label} مستحقة في ${fmtDate(i.due_date)} بمبلغ ${sar(i.amount)} ر.س`),
    ...leases.filter((l) => l.status === "active" && l.end_date > to && daysBetween(to, l.end_date) <= 90).map((l) => `ينتهي عقد إيجار ${l.unit_label} في ${fmtDate(l.end_date)}، ونقترح البدء في التجديد أو التسويق`),
    ...managed.filter((p) => p.contract_end && p.contract_end > to && daysBetween(to, p.contract_end) <= 90).map((p) => `ينتهي عقد إدارة ${p.name} في ${fmtDate(p.contract_end)}`),
    ...mkts.filter((p) => p.status === "active" && !MKT_DONE.includes(p.mkt_status)).map((p) => `مواصلة تسويق ${p.name}${offerTxt(p) ? ` لل${offerTxt(p).replace(/ أو /g, " أو لل")}` : ""}، ورفع العروض الواصلة لكم أولاً بأول`),
    ...(f.plan_opts || []), ...lines(f.plan),
  ];
  const kindL = { m: "شهري", q: "ربع سنوي", c: "دوري" }[f.kind] || "دوري";
  const list = (a, none) => (a.length ? [{ t: "ol", i: a }] : [{ t: "p", x: none }]);
  const ord = ["أولاً", "ثانياً", "ثالثاً", "رابعاً", "خامساً", "سادساً", "سابعاً", "ثامناً", "تاسعاً"];
  let n = 0; const H = (x) => ({ t: "h", x: `${ord[n++]}: ${x}` });
  const pc = (x) => (C.dueT ? ` (${x}٪)` : "");

  // الملخص المالي: التحصيل، ثم حساب المالك لدى هجف
  const hasRent = leases.length > 0;
  const colRows = hasRent ? [["التحصيل", "المبلغ (ر.س)"], ["الإيجارات المستحقة خلال الفترة", sar(C.dueT)],
    ["المحصّل عبر منصة إيجار حتى نهاية الفترة (حُوّل للمالك مباشرة)", `${sar(C.ejarDue)}${pc(C.ejarPct)}`],
    ...(C.hjfDue ? [["المحصّل عن طريق هجف حتى نهاية الفترة", `${sar(C.hjfDue)}${pc(C.hjfPct)}`]] : []),
    ["المتبقي غير المسدَّد من مستحقات الفترة", `${sar(C.rest)}${C.dueT ? ` (${Math.max(0, 100 - C.ejarPct - C.hjfPct)}٪)` : ""}`],
    ...(C.ejarT && C.ejarT !== C.ejarDue ? [["إجمالي ما سُدّد عبر إيجار خلال الفترة (يشمل دفعات فترات أخرى)", sar(C.ejarT)]] : [])] : [];
  const accRows = [
    ...(gross ? [["المحصّل عن طريق هجف خلال الفترة", sar(gross)]] : []),
    ...(fee ? [[`يُخصم: أتعاب الإدارة (${pcts.length === 1 ? pcts[0] + "٪" : "حسب العقار"})`, `(${sar(fee)})`]] : []),
    ...(expT ? [["يُخصم: مصروفات على حساب المالك", `(${sar(expT)})`]] : []),
    ...(gross || expT ? [[net >= 0 ? "**صافي المستحق للمالك لدى هجف عن الفترة**" : "**المستحق لهجف على المالك عن الفترة**", `**${sar(Math.abs(net))}**`]] : []),
    ...(!P && (outT || gross) ? [["المحوّل للمالك خلال الفترة", sar(outT)]] : []),
    ...(C.ejarFee ? [[`أتعاب الإدارة على المحصّل عبر إيجار (${ejPcts.length === 1 ? ejPcts[0] + "٪" : "حسب العقار"})، تصدر بها فاتورة`, sar(C.ejarFee)]] : []),
    ...(expHjfT ? [["مصروفات تحمّلتها هجف (للعلم، لا تُخصم من المالك)", sar(expHjfT)]] : []),
  ];

  // العقارات قيد التسويق
  const mktBlocks = mkts.flatMap((p, k) => {
    const xs = expenses.filter((x) => x.property_id === p.id), xsP = xs.filter((x) => inP(x.spent_on)), sum = (a) => a.reduce((s, x) => s + Number(x.amount), 0);
    const loc = [p.district ? `حي ${p.district}` : "", p.city].filter(Boolean).join("، ");
    return [
      { t: "p", x: `**${k + 1}. ${p.name}**` },
      { t: "tbl", head: false, r: [
        ["نوع العقار", p.kind || "—"], ...(loc ? [["الموقع", loc + (p.address ? `، ${p.address}` : "")]] : []),
        ...(p.plan_no || p.parcel_no ? [["المخطط / القطعة", [p.plan_no ? `مخطط ${p.plan_no}` : "", p.parcel_no ? `قطعة ${p.parcel_no}` : ""].filter(Boolean).join("، ")]] : []),
        ...(p.area ? [["المساحة", `${sar(p.area).replace(/\.00$/, "")} م²`]] : []),
        ...(p.deed_no ? [["رقم الصك", `${p.deed_no}${p.deed_date ? ` بتاريخ ${p.deed_date}` : ""}`]] : []),
        ["معروض لـ", offerTxt(p) || "—"],
        ...(p.asking_price ? [["السعر المطلوب", `${sar(p.asking_price)} ر.س${p.price_note ? ` (${p.price_note})` : ""}`]] : []),
        ["حالة التسويق", p.status === "active" ? MKT[p.mkt_status] || "قيد التسويق" : "انتهى التسويق مع هجف"],
        ...(p.mkt_since ? [["في التسويق منذ", fmtDate(p.mkt_since)]] : []),
        ["مصروفات التسويق خلال الفترة", `${sar(sum(xsP))} ر.س${xsP.some((x) => x.on_owner === false) ? ` (منها ${sar(sum(xsP.filter((x) => x.on_owner === false)))} على حساب هجف)` : ""}`],
        ["إجمالي مصروفات التسويق حتى تاريخه", `${sar(sum(xs.filter((x) => x.spent_on <= to)))} ر.س`],
        ...(p.mkt_notes ? [["آخر المستجدات", p.mkt_notes]] : []),
      ] },
      ...((p.bounds || []).length ? [{ t: "tbl", r: [["الاتجاه", "الطول", "الحد"], ...p.bounds.map((b) => [b.dir, b.len ? `${b.len} م` : "—", b.desc || "—"])] }] : []),
      ...(p.sketch_path ? [{ t: "img", path: p.sketch_path, cap: `كروكي ${p.name}`, h: 52 }] : []),
      ...(xsP.length ? [{ t: "tbl", r: [["التاريخ", "مصروف التسويق", "على حساب", "المبلغ"], ...xsP.sort((a, b) => a.spent_on.localeCompare(b.spent_on)).map((x) => [fmtDate(x.spent_on), x.description, x.on_owner === false ? "هجف" : "المالك", sar(x.amount)])] }] : []),
    ];
  });

  const blocks = [
    { t: "p", x: `السادة/ **${o.full_name}** المحترمين،` },
    { t: "p", x: `نرفق لكم التقرير ال${kindL} عن الفترة من ${fmtDate(from)} إلى ${fmtDate(to)}${P ? ` لعقار **${P.name}**` : ""}، ويتضمن ${[hasRent ? "ملخص التحصيل والمصروفات" : "", mkts.length ? "العقارات التي نسوّقها لكم" : "", "ما تم إنجازه، وما يحتاج متابعة أو قراراً منكم، والأعمال المخططة للفترة القادمة"].filter(Boolean).join("، و")}.` },
    H("بيانات التقرير"),
    { t: "tbl", head: false, r: [["المالك", o.full_name], ...(P ? [["العقار", [P.name, P.kind, P.district, P.city].filter(Boolean).join("، ")]] : managed.length ? [["العقارات المُدارة", managed.map((p) => p.name).join("، ")]] : []),
      ...(!P && mkts.length ? [["عقارات قيد التسويق", mkts.map((p) => p.name).join("، ")]] : []),
      ["الفترة", `${fmtDate(from)} إلى ${fmtDate(to)} (${kindL})`], ...(hasRent ? [["عدد عقود الإيجار السارية", String(leases.filter((l) => l.status === "active").length)]] : [])] },
    ...(colRows.length || accRows.length ? [H("الملخص المالي"), ...(colRows.length ? [{ t: "tbl", r: colRows }] : []),
      ...(hasRent && C.ejarDue ? [{ t: "p", x: "المستأجر يسدد عبر منصة إيجار، وتحوّل المنصة المبلغ لحساب المالك مباشرة خلال ٥ أيام عمل تقريباً، فلا يمر على حساب هجف." }] : []),
      ...(accRows.length ? [{ t: "tbl", r: [["حساب المالك لدى هجف", "المبلغ (ر.س)"], ...accRows] }] : [])] : []),
    ...(hasRent ? [H("الوحدات وعقود الإيجار"),
      { t: "tbl", r: [["الوحدة", "المستأجر", "نهاية العقد", "مستحق الفترة", "المسدَّد", "النسبة"], ...leases.filter((l) => l.status === "active" || inP(l.end_date)).map((l) => {
        const d = l.inst.filter((i) => inP(i.due_date)), dt = d.reduce((s, i) => s + Number(i.amount), 0), st = d.reduce((s, i) => s + settledAmt(i), 0);
        return [l.unit_label, l.tenant?.full_name || "", fmtDate(l.end_date), sar(dt), `${sar(st)}${d.some((i) => ejarAmt(i)) ? " (إيجار)" : ""}`, dt ? `${Math.round((st / dt) * 100)}٪` : "—"]; })] }] : []),
    ...(mkts.length ? [H("العقارات قيد التسويق"), ...mktBlocks] : []),
    H("ما تم خلال الفترة"), ...list(done, "لا توجد أعمال مسجلة خلال هذه الفترة."),
    H("ما لم يتم أو يحتاج قراركم"), ...list(notDone, "لا توجد بنود معلّقة، والحمد لله."),
    H("خطة الفترة القادمة"), ...list(next, "لا توجد مواعيد أو استحقاقات قريبة."),
    { t: "p", keep: true, x: "تُعد الأرقام الواردة في هذا التقرير مستخرجة من سجلات هجف حتى تاريخ إصداره، وتُعتمد المبالغ النهائية من كشف الحساب والسندات الرسمية. لأي استفسار أو ملاحظة يسعدنا تواصلكم." },
    { t: "tbl", r: [["أعدّه", "اعتمده", "الختم"], ["", "", ""]] },
  ];
  const tpl = { id: "owner-report", kind: "form", title: `تقرير ${kindL} للمالك`, en: "OWNER PERIODIC REPORT", initials: [], groups: [], blocks,
    refLabel: "الفترة", micro: "صدر إلكترونياً من نظام هجف العقارية للاطلاع، وتُعتمد المبالغ من السندات وكشف الحساب" };
  return [tpl, { issue_date: today, ref_no: `${fmtDate(from)} – ${fmtDate(to)}`, data: {} }];
}

/** صور الكروكي في التقرير: تُجلب وقت الطباعة من الحاوية الخاصة (لا تُخزّن داخل التقرير) */
export async function withImages(tpl) {
  if (!tpl.blocks.some((b) => b.t === "img" && b.path && !b.src)) return tpl;
  const blocks = await Promise.all(tpl.blocks.map(async (b) => {
    if (b.t !== "img" || b.src || !b.path) return b;
    try {
      const u = await store.propFile.url(b.path); if (!u) return null;
      const blob = await (await fetch(u)).blob();
      const src = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(blob); });
      return { ...b, src };
    } catch { return null; }
  }));
  return { ...tpl, blocks: blocks.filter(Boolean) };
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
        else downloadBlob(await pagesToPdf(await renderContract(await withImages(d.data.tpl), d.data.doc, op), { ref: `Owner report ${d.period_from} ${d.period_to}`, title: `تقرير ${name}` }), `${op.draft ? "مسودة " : ""}تقرير ${name} ${d.period_from} - ${d.period_to}.pdf`);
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

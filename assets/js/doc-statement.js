// كشف حساب مالك (A4 عمودي)
import { COMPANY } from "./config.js";
import { draftMark } from "./draft-mark.js";
import { sar } from "./tafqeet.js";
import { hijri, greg } from "./doc-receipt.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export function docHeader(base = "assets/") {
  return `<div class="frame"></div>
    <div class="wm"><img src="${base}img/mark-copper.png" alt=""></div>
    <header class="hd">
      <img class="logo" src="${base}img/logo-copper.png" alt="">
      <div class="co"><b>${COMPANY.name}</b><i class="ltr">${COMPANY.nameEn}</i></div>
      <div class="reg">
        <div>الرقم الوطني الموحد <b class="ltr">${COMPANY.unified}</b></div>
        <div>فال وساطة وتسويق <b class="ltr">${COMPANY.falBrokerage}</b> · فال إدارة أملاك <b class="ltr">${COMPANY.falPM}</b></div>
        <div>${COMPANY.city}</div>
      </div>
    </header>
    <div class="rule"></div>`;
}

/** المجاميع: الأتعاب لكل دفعة حسب عقارها (لا أتعاب لعقد بدون إدارة أملاك) */
export function stmtTotals(s) {
  const r = (x) => Math.round(x * 100) / 100;
  const gross = r(s.lines.reduce((a, x) => a + Number(x.amount), 0));
  const fee = r(s.lines.reduce((a, x) => a + (x.fee != null ? Number(x.fee) : (Number(x.amount) * Number(s.owner?.mgmt_fee_pct || 0)) / 100), 0));
  const exp = r(s.expenses.reduce((a, x) => a + Number(x.amount), 0));
  const pcts = [...new Set(s.lines.map((x) => Number(x.pct ?? s.owner?.mgmt_fee_pct ?? 0)).filter((x) => x > 0))];
  return { gross, fee, exp, net: r(gross - fee - exp), pcts };
}

export function renderStatement(s, opt = {}) {
  const o = s.owner;
  const { gross, fee, exp, net, pcts } = stmtTotals(s);
  const allP = [...new Set([...pcts, ...(s.ejar || []).map((x) => Number(x.pct)).filter((x) => x > 0)])];
  const pctTxt = s.property ? `${s.property.pct}%` : allP.length === 1 ? `${allP[0]}%` : allP.length ? "حسب العقار" : "لا يوجد";
  const feeCol = s.lines.some((x) => Number(x.fee) > 0);
  const ej = s.ejar || [], col = s.col, mkt = s.mkt || [], hjfExp = s.hjfExp || [];
  const isNew = !!s.col;                       // كشوفات قديمة محفوظة بدون بيانات إيجار
  const pcT = (x) => (col?.dueT ? ` <small>(${x}٪)</small>` : "");
  const el = document.createElement("div");
  el.className = "doc a4p stmt";
  el.setAttribute("dir", "rtl");
  el.innerHTML = `${docHeader(opt.base)}
    ${opt.draft ? draftMark(opt.draft) : ""}
    <div class="tt" style="grid-template-columns:1fr auto 1fr">
      <div class="no">تاريخ الإصدار<span class="v ltr" style="font-size:3.2mm">${greg(s.issued)}</span></div>
      <div class="ttl"><h1>كشف حساب مالك</h1><small>OWNER STATEMENT</small></div>
      <div class="no" style="text-align:left">الفترة<span class="v ltr" style="font-size:3.2mm">${greg(s.from)} – ${greg(s.to)}</span></div>
    </div>
    <div class="box2">
      <div><span>المالك</span><b>${esc(o.full_name)}</b></div>
      <div><span>${s.property ? "العقار" : "أتعاب الإدارة"}</span><b>${s.property ? `${esc(s.property.name)} <small class="ltr">(${pctTxt})</small>` : `<span class="ltr">${pctTxt}</span>`}</b></div>
      <div><span>الآيبان</span><b class="ltr">${esc(o.iban || "—")}</b></div>
    </div>

    ${isNew && col.dueT ? `<h3 class="sec">ملخص التحصيل</h3>
    <table class="dt"><tbody>
      <tr><td>الإيجارات المستحقة خلال الفترة</td><td class="n ltr">${sar(col.dueT)}</td></tr>
      <tr><td><b>المحصّل عبر منصة إيجار حتى نهاية الفترة</b> <small>(حُوّل للمالك مباشرة)</small></td><td class="n ltr"><b>${sar(col.ejarDue)}</b>${pcT(col.ejarPct)}</td></tr>
      ${col.hjfDue ? `<tr><td>المحصّل عن طريق هجف حتى نهاية الفترة</td><td class="n ltr">${sar(col.hjfDue)}${pcT(col.hjfPct)}</td></tr>` : ""}
      <tr><td>المتبقي غير المسدَّد من مستحقات الفترة</td><td class="n ltr">${sar(col.rest)}${pcT(Math.max(0, 100 - col.ejarPct - col.hjfPct))}</td></tr>
    </tbody></table>` : ""}

    ${ej.length ? `<h3 class="sec">المسدَّد عبر منصة إيجار <small style="font-weight:400">(يُحوَّل للمالك مباشرة ولا يمر على حساب هجف)</small></h3>
    <table class="dt"><thead><tr><th>العقار / الوحدة</th><th>المستأجر</th><th>الاستحقاق</th><th>السداد</th><th class="n">المبلغ</th></tr></thead><tbody>
    ${ej.map((x) => `<tr><td>${esc(x.unit)}</td><td>${esc(x.tenant)}</td><td class="ltr">${greg(x.due)}</td><td class="ltr">${x.paid ? greg(x.paid) : "—"}</td><td class="n ltr">${sar(x.amount)}</td></tr>`).join("")}
    <tr><td colspan="4"><b>الإجمالي</b></td><td class="n ltr"><b>${sar(ej.reduce((a, x) => a + Number(x.amount), 0))}</b></td></tr>
    </tbody></table>` : ""}

    ${s.lines.length || !isNew || !ej.length ? `<h3 class="sec">${isNew ? "الإيجارات المحصّلة عن طريق هجف" : "الإيجارات المحصّلة"}</h3>
    <table class="dt"><thead><tr><th>العقار / الوحدة</th><th>المستأجر</th><th>الاستحقاق</th><th>التحصيل</th><th>السند</th>${feeCol ? '<th class="n">الأتعاب</th>' : ""}<th class="n">المبلغ</th></tr></thead><tbody>
    ${s.lines.length ? s.lines.map((x) => `<tr><td>${esc(x.unit)}</td><td>${esc(x.tenant)}</td><td class="ltr">${greg(x.due)}</td><td class="ltr">${greg(x.paid)}</td><td class="ltr">${esc(x.ref)}</td>${feeCol ? `<td class="n ltr">${Number(x.fee) ? `${sar(x.fee)} <small>(${x.pct}%)</small>` : "—"}</td>` : ""}<td class="n ltr">${sar(x.amount)}</td></tr>`).join("")
      : `<tr><td colspan="${feeCol ? 7 : 6}" class="none">لا توجد إيجارات محصّلة في هذه الفترة</td></tr>`}
    </tbody></table>` : ""}

    ${s.expenses.length ? `<h3 class="sec">المصروفات</h3><table class="dt"><thead><tr><th>التاريخ</th><th>البيان</th><th class="n">المبلغ</th></tr></thead><tbody>
      ${s.expenses.map((x) => `<tr><td class="ltr" style="width:30mm">${greg(x.spent_on)}</td><td>${esc(x.description)}</td><td class="n ltr">${sar(x.amount)}</td></tr>`).join("")}</tbody></table>` : ""}

    ${mkt.length ? `<h3 class="sec">عقارات قيد التسويق</h3>
    <table class="dt"><thead><tr><th>العقار</th><th>الموقع والمساحة</th><th>معروض لـ</th><th>الحالة</th><th class="n">السعر المطلوب</th><th class="n">مصروفات الفترة</th></tr></thead><tbody>
    ${mkt.map((m) => `<tr><td>${esc(m.name)}${m.kind ? `<br><small>${esc(m.kind)}</small>` : ""}</td><td>${esc(m.loc)}${m.plan || m.parcel ? `<br><small>${[m.plan ? `مخطط ${esc(m.plan)}` : "", m.parcel ? `قطعة ${esc(m.parcel)}` : ""].filter(Boolean).join("، ")}</small>` : ""}${m.area ? `<br><small>${sar(m.area).replace(/\.00$/, "")} م²</small>` : ""}</td>
      <td>${esc(m.offer || "—")}</td><td>${esc(m.status)}</td><td class="n ltr">${m.price != null ? sar(m.price) : "—"}</td><td class="n ltr">${sar(m.expP)}${m.expHjfP ? `<br><small>منها ${sar(m.expHjfP)} على هجف</small>` : ""}</td></tr>`).join("")}
    </tbody></table>` : ""}

    <table class="tot">
      <tr><td>${isNew ? "إجمالي المحصّل عن طريق هجف" : "إجمالي المحصّل"}</td><td class="ltr">${sar(gross)}</td></tr>
      ${fee ? `<tr><td>يُخصم: أتعاب الإدارة (${pctTxt})</td><td class="ltr">(${sar(fee)})</td></tr>` : ""}
      ${exp ? `<tr><td>يُخصم: المصروفات${isNew ? " على حساب المالك" : ""}</td><td class="ltr">(${sar(exp)})</td></tr>` : ""}
      <tr class="net"><td>${net < 0 ? "المستحق لهجف على المالك" : "الصافي المستحق للمالك"}</td><td class="ltr">${sar(Math.abs(net))} <small>ر.س</small></td></tr>
    </table>
    ${col?.ejarFee || hjfExp.length ? `<p style="margin:-2mm 0 4mm;font-size:3mm;line-height:1.7;color:#5A4A4C">${[
      col?.ejarFee ? `أتعاب الإدارة على المسدَّد عبر منصة إيجار: <b class="ltr">${sar(col.ejarFee)}</b> ر.س، تصدر بها فاتورة منفصلة ولا تُخصم في هذا الكشف.` : "",
      hjfExp.length ? `مصروفات تحمّلتها هجف للعلم ولا تُخصم من المالك: ${hjfExp.map((x) => `${esc(x.description)} <span class="ltr">${sar(x.amount)}</span>`).join("، ")}.` : ""].filter(Boolean).join("<br>")}</p>` : ""}

    ${s.pending.length ? `<h3 class="sec">دفعات مستحقة لم تُحصَّل حتى نهاية الفترة</h3><table class="dt"><thead><tr><th>العقار / الوحدة</th><th>المستأجر</th><th>الاستحقاق</th><th class="n">المبلغ</th></tr></thead><tbody>
      ${s.pending.map((x) => `<tr><td>${esc(x.unit)}</td><td>${esc(x.tenant)}</td><td class="ltr">${greg(x.due)}</td><td class="n ltr">${sar(x.amount)}</td></tr>`).join("")}</tbody></table>` : ""}

    ${s.note ? `<h3 class="sec">ملاحظة</h3><p style="margin:0 0 4mm;font-size:3.3mm;line-height:1.7">${esc(s.note).replace(/\n/g, "<br>")}</p>` : ""}
    <footer class="ft a4">
      <div class="sig">المدير المالي<small>${esc(COMPANY.accountant || "")}</small></div>
      <div class="sig">المدير العام<small></small></div>
      ${opt.draft || opt.stamp === false ? `<div class="sig stamp">الختم</div>` : `<div class="sig stamp on"><img src="${opt.base ?? "assets/"}img/stamp.png" alt="ختم الشركة"></div>`}
    </footer>
    <div class="micro"><span>صدر إلكترونياً من نظام هجف العقارية · التاريخ الهجري ${hijri(s.issued)} هـ</span><span class="ltr">${COMPANY.web} · ${COMPANY.phone}</span></div>`;
  return el;
}

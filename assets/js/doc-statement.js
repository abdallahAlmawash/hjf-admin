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

export function renderStatement(s, opt = {}) {
  const o = s.owner, pct = Number(o.mgmt_fee_pct || 0);
  const gross = s.lines.reduce((a, x) => a + x.amount, 0);
  const fee = Math.round(gross * pct) / 100;
  const exp = s.expenses.reduce((a, x) => a + Number(x.amount), 0);
  const net = gross - fee - exp;
  const el = document.createElement("div");
  el.className = "doc a4p";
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
      <div><span>أتعاب الإدارة</span><b class="ltr">${pct}%</b></div>
      <div><span>الآيبان</span><b class="ltr">${esc(o.iban || "—")}</b></div>
    </div>

    <h3 class="sec">الإيجارات المحصّلة</h3>
    <table class="dt"><thead><tr><th>العقار / الوحدة</th><th>المستأجر</th><th>الاستحقاق</th><th>التحصيل</th><th>السند</th><th class="n">المبلغ</th></tr></thead><tbody>
    ${s.lines.length ? s.lines.map((x) => `<tr><td>${esc(x.unit)}</td><td>${esc(x.tenant)}</td><td class="ltr">${greg(x.due)}</td><td class="ltr">${greg(x.paid)}</td><td class="ltr">${esc(x.ref)}</td><td class="n ltr">${sar(x.amount)}</td></tr>`).join("")
      : '<tr><td colspan="6" class="none">لا توجد إيجارات محصّلة في هذه الفترة</td></tr>'}
    </tbody></table>

    ${s.expenses.length ? `<h3 class="sec">المصروفات</h3><table class="dt"><thead><tr><th>التاريخ</th><th>البيان</th><th class="n">المبلغ</th></tr></thead><tbody>
      ${s.expenses.map((x) => `<tr><td class="ltr" style="width:30mm">${greg(x.spent_on)}</td><td>${esc(x.description)}</td><td class="n ltr">${sar(x.amount)}</td></tr>`).join("")}</tbody></table>` : ""}

    <table class="tot">
      <tr><td>إجمالي المحصّل</td><td class="ltr">${sar(gross)}</td></tr>
      <tr><td>يُخصم: أتعاب الإدارة (${pct}%)</td><td class="ltr">(${sar(fee)})</td></tr>
      ${exp ? `<tr><td>يُخصم: المصروفات</td><td class="ltr">(${sar(exp)})</td></tr>` : ""}
      <tr class="net"><td>الصافي المستحق للمالك</td><td class="ltr">${sar(net)} <small>ر.س</small></td></tr>
    </table>

    ${s.pending.length ? `<h3 class="sec">دفعات مستحقة لم تُحصَّل حتى نهاية الفترة</h3><table class="dt"><thead><tr><th>العقار / الوحدة</th><th>المستأجر</th><th>الاستحقاق</th><th class="n">المبلغ</th></tr></thead><tbody>
      ${s.pending.map((x) => `<tr><td>${esc(x.unit)}</td><td>${esc(x.tenant)}</td><td class="ltr">${greg(x.due)}</td><td class="n ltr">${sar(x.amount)}</td></tr>`).join("")}</tbody></table>` : ""}

    <footer class="ft a4">
      <div class="sig">المدير المالي<small>${esc(COMPANY.accountant || "")}</small></div>
      <div class="sig">المدير العام<small></small></div>
      ${opt.draft || opt.stamp === false ? `<div class="sig stamp">الختم</div>` : `<div class="sig stamp on"><img src="${opt.base ?? "assets/"}img/stamp.png" alt="ختم الشركة"></div>`}
    </footer>
    <div class="micro"><span>صدر إلكترونياً من نظام هجف العقارية · التاريخ الهجري ${hijri(s.issued)} هـ</span><span class="ltr">${COMPANY.web} · ${COMPANY.phone}</span></div>`;
  return el;
}

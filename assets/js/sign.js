// صفحة توقيع الطرف الثاني: تُفتح من رابط واتساب، ولا تحتاج تسجيل دخول
import { store } from "./store.js";
import { tplById } from "./contracts.js";
import { renderContract } from "./doc-contract.js";
import { sigPad } from "./sigpad.js";

const app = document.getElementById("app");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const OK = '<svg viewBox="0 0 24 24" fill="none" stroke="#103B2C" stroke-width="1.6"><circle cx="12" cy="12" r="10"/><path d="M7.5 12.5l3 3 6-6.5"/></svg>';
const msg = (title, text, ok) => (app.innerHTML = `<section class="panel"><div class="done">${ok ? OK : ""}<h2 style="margin:0 0 8px;font-size:19px">${title}</h2><p class="muted" style="margin:0">${text}</p></div></section>`);

// الرمز في جزء الرابط بعد # فلا يصل لأي خادم ولا يُسجَّل
const token = new URLSearchParams(location.hash.slice(1)).get("t") || "";
await store.init();

let R = null;
try { R = token ? await store.esignPublicGet(token) : null; } catch { R = undefined; }
const tpl = R && tplById[R.doc.data?.tpl];
if (R === undefined) msg("تعذر الاتصال", "تحقق من الإنترنت ثم افتح الرابط مرة أخرى.");
else if (!R || !tpl) msg("الرابط غير صحيح", "تأكد أنك فتحت الرابط كاملاً كما وصلك، أو تواصل مع هجف لإرسال رابط جديد.");
else if (R.status === "signed") msg("تم التوقيع", "وقّعت على هذا المستند مسبقاً. ستصلك النسخة النهائية الموقّعة من هجف العقارية.", true);
else if (R.status === "expired") msg("انتهت صلاحية الرابط", "تواصل مع هجف العقارية لإرسال رابط جديد.");
else if (R.status !== "pending") msg("الرابط لم يعد متاحاً", "أُلغي هذا الرابط أو لم يعد المستند متاحاً للتوقيع. تواصل مع هجف العقارية.");
else await show();

async function show() {
  const kind = tpl.kind === "form" ? "المحضر" : "العقد";
  const until = new Intl.DateTimeFormat("ar-SA-u-ca-gregory-nu-latn", { dateStyle: "long", timeZone: "Asia/Riyadh" }).format(new Date(R.expires_at));
  app.innerHTML = `
    <section class="panel intro">السلام عليكم <b>${esc(R.party_name)}</b>،<br>أرسلت لك شركة هجف العقارية <b>${esc(tpl.title)}</b> رقم <b class="ltr">${esc(R.doc.ref_no)}</b>، ووقّعه ممثلها <b>${esc(R.hjf_signer)}</b>. اقرأ ${kind} كاملاً، ثم وقّع في أسفل الصفحة (يمكنك تكبير الصفحات بإصبعين). صلاحية الرابط حتى ${until}.</section>
    <div class="paper pages" id="paper"></div>
    <section class="panel"><form id="f" novalidate>
      <h2 style="margin:0;font-size:17px">التوقيع</h2>
      <div class="row c2"><label class="field"><span>اسمك الكامل</span><input class="in" name="name" maxlength="120" autocomplete="name"></label>
      <label class="field"><span>آخر ٤ أرقام من رقم الهوية أو السجل</span><input class="in ltr" name="id4" inputmode="numeric" maxlength="4" style="text-align:right"></label></div>
      <div class="field"><span>وقّع بإصبعك داخل المربع <button class="btn ghost sm" type="button" id="clr" style="margin-inline-start:8px">مسح</button></span><canvas class="sigpad" id="pad"></canvas></div>
      <label class="chk" style="align-items:flex-start;line-height:1.8"><input type="checkbox" name="agree" style="margin-top:5px"> أقرّ بأني اطّلعت على كامل ${kind} ووافقت على جميع بنوده، وأن توقيعي الإلكتروني هذا ملزم لي ويقوم مقام توقيعي الخطي وفق نظام التعاملات الإلكترونية في المملكة العربية السعودية.</label>
      <div class="alert err" id="e" hidden></div>
      <button class="btn" type="submit" style="align-self:flex-start">توقيع واعتماد</button>
    </form></section>`;
  const paper = document.getElementById("paper");
  const doc = { ...R.doc };
  const pages = await renderContract(tpl, doc, { sigs: { hjf: { img: R.hjf_sig, name: R.hjf_signer } } });
  const k = Math.min(1, (paper.clientWidth - 24) / 793.7);
  paper.replaceChildren(...pages.map((p) => { const w = document.createElement("div"); w.className = "pgwrap"; w.style.cssText = `width:${793.7 * k}px;height:${1122.5 * k}px`; p.style.transform = `scale(${k})`; p.style.transformOrigin = "top right"; w.appendChild(p); return w; }));
  const f = document.getElementById("f"), e = document.getElementById("e"), pad = sigPad(document.getElementById("pad"));
  document.getElementById("clr").addEventListener("click", () => pad.clear());
  f.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const name = f.name.value.trim(), id4 = f.id4.value.replace(/[٠-٩]/g, (c) => "٠١٢٣٤٥٦٧٨٩".indexOf(c)).trim();
    const p = name.length < 3 ? "اكتب اسمك الكامل" : !/^\d{4}$/.test(id4) ? "اكتب آخر ٤ أرقام من الهوية" : pad.isEmpty() ? "وقّع داخل المربع" : !f.agree.checked ? "يلزم الإقرار بالاطلاع والموافقة" : null;
    if (p) { e.textContent = p; e.hidden = false; return; }
    const B = f.querySelector('button[type="submit"]'); B.disabled = true; B.textContent = "جارٍ الحفظ…";
    try {
      await store.esignPublicSign(token, { sig: pad.toDataURL(), name, id4, agree: true });
      msg("تم التوقيع بنجاح", `شكراً ${esc(name)}. وصل توقيعك إلى هجف العقارية، وستصلك النسخة النهائية الموقّعة من الطرفين.`, true);
      scrollTo(0, 0);
    } catch (x) { e.textContent = x?.message || "تعذر حفظ التوقيع. حاول مرة أخرى."; e.hidden = false; B.disabled = false; B.textContent = "توقيع واعتماد"; }
  });
}

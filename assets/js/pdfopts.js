// خيارات التنزيل: مختوم أو بدون ختم، ونسخة نهائية أو مسودة
import { modal, dlg, esc } from "./ui.js";
const KEY = "hjf_pdf_stamp";
const stampPref = () => localStorage.getItem(KEY) !== "0";

/** يعرض نافذة صغيرة ويعيد { stamp, draft } أو null عند الإلغاء */
export function askPdf({ title = "تنزيل PDF", draft = true } = {}) {
  return new Promise((res) => {
    let done = false;
    modal(`<header><h3>${esc(title)}</h3></header>
      <div class="db pdfopt">
        <label class="opt"><input type="checkbox" name="stamp"${stampPref() ? " checked" : ""}><span><b>مختوم بختم الشركة</b><small>يظهر الختم في مكانه على المستند</small></span></label>
        ${draft ? `<label class="opt red"><input type="checkbox" name="draft"><span><b>نسخة مسودة</b><small>تُكتب عليها كلمة "مسودة" بالأحمر في كل صفحة، ولا يُعتد بها نظامياً. للعرض على العميل أو المحامي قبل الاعتماد.</small></span></label>` : ""}
      </div>
      <footer><button class="btn" id="pgo" type="button">تنزيل</button><button class="btn sec" data-close type="button">إلغاء</button></footer>`, (d) => {
      const s = d.querySelector("[name=stamp]"), dr = d.querySelector("[name=draft]");
      dr?.addEventListener("change", () => { s.disabled = dr.checked; s.checked = dr.checked ? false : stampPref(); });
      d.querySelector("#pgo").addEventListener("click", () => {
        const isDraft = !!dr?.checked;
        if (!isDraft) localStorage.setItem(KEY, s.checked ? "1" : "0");
        done = true; dlg.close(); res({ stamp: s.checked && !isDraft, draft: isDraft });
      });
      dlg.addEventListener("close", () => { if (!done) res(null); }, { once: true });
    });
  });
}

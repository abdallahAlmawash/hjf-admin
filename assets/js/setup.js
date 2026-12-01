// تهيئة أول حساب (المالك) عبر دالة الخادم، وتعمل فقط ما دام لا يوجد أي حساب
import { CONFIG, DEMO } from "./config.js";
import { normalizePhone, passwordProblem } from "./store.js";
const $ = (id) => document.getElementById(id);
const err = (t) => { $("e").textContent = t; $("e").hidden = !t; };
if (DEMO) err("اللوحة غير مربوطة بقاعدة البيانات بعد: ضع SUPABASE_URL و SUPABASE_ANON_KEY في config.js.");
$("f").addEventListener("submit", async (ev) => {
  ev.preventDefault(); err("");
  const phone = normalizePhone($("ph").value), pw = $("p1").value;
  const p = !$("tk").value.trim() ? "اكتب رمز التهيئة" : $("nm").value.trim().length < 3 ? "اكتب اسمك الكامل" : !phone ? "رقم الجوال غير صحيح" : passwordProblem(pw) || (pw !== $("p2").value ? "كلمتا المرور غير متطابقتين" : null);
  if (p) return err(p);
  const B = ev.submitter; B.disabled = true;
  try {
    const sb = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, { auth: { persistSession: false } });
    const { error } = await sb.functions.invoke("admin-users", { body: { action: "bootstrap", token: $("tk").value.trim(), phone, full_name: $("nm").value.trim(), password: pw } });
    if (error) {
      let c = {}; try { c = await error.context.json(); } catch {}
      throw new Error(c.error === "forbidden" ? "رمز التهيئة غير صحيح" : c.error === "already_bootstrapped" ? "يوجد حساب مسبقاً، فالتهيئة مقفلة. ادخل من صفحة الدخول." : c.error === "server" ? "خطأ في الخادم: " + (c.detail || "") : c.error ? c.error + (c.detail ? ": " + c.detail : "") : error.message);
    }
    $("f").hidden = true; $("ok").hidden = false;
  } catch (x) { err(x.message || "تعذر الاتصال"); B.disabled = false; }
});

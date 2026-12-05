import { DEMO } from "./config.js";
import { store, normalizePhone } from "./store.js";

const $ = (id) => document.getElementById(id);
const err = $("err"), go = $("go");

await store.init();
if (DEMO) $("demoNote").hidden = false;
if (await store.currentUser()) location.replace("app.html");

const msg = new URLSearchParams(location.search).get("m");
if (msg === "idle") show("انتهت الجلسة لعدم النشاط. سجّل الدخول من جديد.");

$("eye").addEventListener("click", () => {
  const pw = $("pw"), on = pw.type === "password";
  pw.type = on ? "text" : "password";
  $("eye").textContent = on ? "إخفاء" : "إظهار";
});

function show(t) { err.textContent = t; err.hidden = !t; }
const mins = (s) => { const m = Math.ceil(s / 60); return m >= 60 ? `${Math.ceil(m / 60)} ساعة` : `${m} دقيقة`; };

$("f").addEventListener("submit", async (e) => {
  e.preventDefault();
  show("");
  const phone = normalizePhone($("phone").value);
  const pw = $("pw").value;
  $("phone").setAttribute("aria-invalid", phone ? "false" : "true");
  if (!phone) return show("اكتب رقم الجوال بصيغة 05XXXXXXXX");
  if (!pw) return show("اكتب كلمة المرور");
  go.disabled = true; go.innerHTML = '<span class="spinner"></span>';
  try {
    const r = await store.login(phone, pw);
    location.replace(r.must_change_password ? "app.html#account" : "app.html");
  } catch (x) {
    $("pw").value = "";
    if (x.code === "locked") show(`تم إيقاف الدخول مؤقتاً بسبب محاولات خاطئة متكررة. حاول بعد ${mins(x.retry_after)}.`);
    else if (x.code === "inactive") show("هذا الحساب موقوف. تواصل مع الإدارة.");
    else if (x.code === "invalid") show("رقم الجوال أو كلمة المرور غير صحيحة.");
    else if (x.code === "network") show(x.message);
    else { console.error(x); show(`تعذر الدخول. حدّث الصفحة وحاول مرة أخرى. (${x?.name || "خطأ"}: ${String(x?.message || x).slice(0, 120)})`); }
  } finally {
    go.disabled = false; go.textContent = "دخول";
  }
});

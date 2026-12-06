// إعدادات الربط. بعد إنشاء مشروع Supabase ضع القيمتين هنا (من Project Settings > API).
// المفتاح العام (anon / publishable) آمن للنشر، فالحماية الفعلية في سياسات قاعدة البيانات.
// إذا تُركتا فارغتين تعمل اللوحة في "الوضع التجريبي" وتُحفظ البيانات في هذا المتصفح فقط.
export const CONFIG = {
  SUPABASE_URL: "https://jsjdhviwqjfeitmwfxrq.supabase.co",
  SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImpzamRodml3cWpmZWl0bXdmeHJxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYwODA2ODQsImV4cCI6MjExMTY1NjY4NH0.wkEUCS_dgmZutinn00ZGnhySS6eqGfukB-0K1MLTkL4",
  SITE_URL: "https://admin.h-j-f.com",   // يُستخدم في رابط التحقق داخل رمز QR
  IDLE_MINUTES: 30,                     // خروج تلقائي بعد ٣٠ دقيقة بدون نشاط
};

export const COMPANY = {
  name: "شركة هجف العقارية",
  nameEn: "HJF Real Estate Co.",
  unified: "7049524163",
  falBrokerage: "1200034998",
  falPM: "2200005461",
  city: "الرياض، المملكة العربية السعودية",
  phone: "0570707301",
  email: "info@h-j-f.com",
  web: "h-j-f.com",
  // تظهر في العقود. اكتبها مرة واحدة هنا
  nationalAddress: "",
  poBox: "",
  postalCode: "",
  // المدير المالي المعتمد يظهر اسمه على السندات وكشوف الحساب
  accountant: "نايف الصفيان",
};

export const ROLES = {
  owner: "المدير العام",
  admin: "مدير",
  accountant: "المدير المالي",
  agent: "موظف مبيعات وتأجير",
  viewer: "اطلاع فقط",
  client: "حساب عرض",
};

export const PERMS = {
  owner: ["staff.manage", "staff.files", "docs.restore", "ledger.private", "receipts.create", "receipts.view_all", "receipts.void", "audit.view", "pm.manage", "pm.view", "payments.create", "contracts.create", "finance.view", "finance.manage"],
  admin: ["staff.files", "ledger.view", "receipts.create", "receipts.view_all", "receipts.void", "audit.view", "pm.manage", "pm.view", "payments.create", "contracts.create", "finance.view", "finance.manage"],
  accountant: ["ledger.private", "staff.files", "receipts.create", "receipts.view_all", "receipts.void", "pm.manage", "pm.view", "payments.create", "contracts.create", "finance.view", "finance.manage"],
  agent: ["receipts.create", "pm.view", "contracts.create"],
  viewer: ["receipts.view_all", "pm.view"],
  // حساب عرض (للمدير فقط) مربوط بمالك واحد: قراءة فقط، والخادم لا يعطيه إلا بيانات المالك المربوط به (025_client_view.sql)
  client: ["pm.view", "client.view"],
};

export const DEMO = !CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_ANON_KEY;

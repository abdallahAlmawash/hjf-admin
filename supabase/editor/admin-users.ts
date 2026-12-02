// دالة admin-users: نسخة ملف واحد للصق في محرر Supabase (Edge Functions > Deploy a new function > Via Editor)
// ===== الأدوات المشتركة =====
// أدوات مشتركة لدوال الخادم (Supabase Edge Functions / Deno)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PEPPER = Deno.env.get("LOGIN_PEPPER")!;            // سر عشوائي طويل تضعه أنت في Secrets
// نقبل القيمة حتى لو فيها مسافات أو علامات تنصيص أو / في آخرها
const ALLOWED = (Deno.env.get("ALLOWED_ORIGINS") || "https://admin.h-j-f.com")
  .split(",").map((s) => s.trim().replace(/^["']+|["']+$/g, "").replace(/\/+$/, "").toLowerCase()).filter(Boolean);
if (!ALLOWED.includes("https://admin.h-j-f.com")) ALLOWED.push("https://admin.h-j-f.com");

const admin = () =>
  createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
const anon = () =>
  createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

function cors(req: Request): Record<string, string> {
  const origin = (req.headers.get("origin") ?? "").toLowerCase();
  return {
    "Access-Control-Allow-Origin": ALLOWED.includes(origin) ? origin : ALLOWED[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

// غلاف آمن: أي خطأ غير متوقع يرجع برد فيه ترويسات CORS بدل ما ينقطع الطلب في المتصفح
function serve(handler: (req: Request) => Promise<Response>): void {
  Deno.serve(async (req) => {
    try {
      if (req.method === "GET") return json(req, 405, { error: "method", allowed: ALLOWED });
      return await handler(req);
    } catch (e) {
      console.error(e);
      return json(req, 500, { error: "server", detail: String((e as Error)?.message ?? e).slice(0, 200) });
    }
  });
}

// 05xxxxxxxx أو +9665xxxxxxxx أو 9665xxxxxxxx  ->  9665xxxxxxxx
function normalizePhone(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const d = raw.replace(/[٠-٩]/g, (c) => String("٠١٢٣٤٥٦٧٨٩".indexOf(c))).replace(/\D/g, "");
  let p = d;
  if (p.startsWith("00966")) p = p.slice(2);
  if (p.startsWith("05") && p.length === 10) p = "966" + p.slice(1);
  if (p.startsWith("5") && p.length === 9) p = "966" + p;
  return /^9665\d{8}$/.test(p) ? p : null;
}

// البريد الداخلي مشتق من الرقم بسرّ لا يعرفه إلا الخادم،
// فلا يمكن لأحد تجاوز دالة الدخول (وقفلها) والدخول مباشرة.
async function internalEmail(phone: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(PEPPER), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(phone)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
  return `u${hex}@staff.h-j-f.com`;
}

function passwordProblem(pw: unknown): string | null {
  if (typeof pw !== "string") return "كلمة المرور مطلوبة";
  if (pw.length < 10) return "كلمة المرور لا تقل عن ١٠ أحرف";
  if (pw.length > 72) return "كلمة المرور طويلة جداً";
  if (!/[A-Za-z؀-ۿ]/.test(pw) || !/\d/.test(pw)) return "كلمة المرور يجب أن تحتوي حروفاً وأرقاماً";
  return null;
}

function clientIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
}

// ===== الدالة =====
// إدارة الموظفين: إنشاء حساب، تعطيل/تفعيل، تغيير الدور، إعادة تعيين كلمة المرور،
// وتغيير الموظف لكلمة مروره. كل العمليات على الخادم بمفتاح الخدمة، ولا يصل المتصفح لها مباشرة.

const ROLES = ["owner", "admin", "accountant", "agent", "viewer"] as const;
type Role = typeof ROLES[number];
const BOOTSTRAP_TOKEN = Deno.env.get("BOOTSTRAP_TOKEN") ?? "";

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method !== "POST") return json(req, 405, { error: "method" });

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return json(req, 400, { error: "bad_request" }); }
  const db = admin();

  // --- إنشاء حساب المالك لأول مرة فقط (عندما لا يوجد أي موظف) ---
  if (b.action === "bootstrap") {
    if (!BOOTSTRAP_TOKEN || b.token !== BOOTSTRAP_TOKEN) return json(req, 403, { error: "forbidden" });
    const { count, error: ce } = await db.from("profiles").select("id", { count: "exact", head: true });
    if (ce) return json(req, 500, { error: "server", detail: "profiles: " + ce.message });
    if ((count ?? 0) > 0) return json(req, 409, { error: "already_bootstrapped" });
    return await createStaff(req, db, null, { ...b, role: "owner" });
  }

  // --- بقية العمليات تتطلب مستخدماً مسجلاً ---
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await db.auth.getUser(jwt);
  if (!u?.user) return json(req, 401, { error: "unauthorized" });
  const { data: me } = await db.from("profiles").select("id,role,active,phone").eq("id", u.user.id).single();
  if (!me?.active) return json(req, 403, { error: "inactive" });

  if (b.action === "change_password") {
    const err = passwordProblem(b.new_password);
    if (err) return json(req, 400, { error: err });
    const email = await internalEmail(me.phone);
    const { error: e1 } = await anon().auth.signInWithPassword({ email, password: String(b.current_password ?? "") });
    if (e1) return json(req, 400, { error: "كلمة المرور الحالية غير صحيحة" });
    await db.auth.admin.updateUserById(me.id, { password: String(b.new_password) });
    await db.from("profiles").update({ must_change_password: false }).eq("id", me.id);
    await db.from("audit_log").insert({ actor: me.id, action: "auth.password_changed" });
    return json(req, 200, { ok: true });
  }

  // إدارة الموظفين للمالك فقط
  if (me.role !== "owner") return json(req, 403, { error: "forbidden" });

  if (b.action === "create") return await createStaff(req, db, me, b);

  // عمليات على موظف موجود
  const targetId = String(b.id ?? "");
  const { data: target } = await db.from("profiles").select("id,role,full_name").eq("id", targetId).single();
  if (!target) return json(req, 404, { error: "not_found" });
  if (target.id === me.id) return json(req, 400, { error: "لا يمكنك تعديل حسابك من هنا" });
  if (target.role === "owner" && me.role !== "owner") return json(req, 403, { error: "forbidden" });

  if (b.action === "set_active") {
    const active = b.active === true;
    await db.from("profiles").update({ active }).eq("id", target.id);
    // التعطيل يلغي كل الجلسات فوراً
    await db.auth.admin.updateUserById(target.id, { ban_duration: active ? "none" : "876000h" });
    await log(db, me.id, active ? "staff.activate" : "staff.deactivate", target.full_name);
    return json(req, 200, { ok: true });
  }

  if (b.action === "set_role") {
    const role = b.role as Role;
    if (!ROLES.includes(role)) return json(req, 400, { error: "bad_role" });
    if ((role === "owner" || role === "admin") && me.role !== "owner") return json(req, 403, { error: "forbidden" });
    await db.from("profiles").update({ role }).eq("id", target.id);
    await log(db, me.id, "staff.set_role", target.full_name, { role });
    return json(req, 200, { ok: true });
  }

  if (b.action === "reset_password") {
    const err = passwordProblem(b.password);
    if (err) return json(req, 400, { error: err });
    await db.auth.admin.updateUserById(target.id, { password: String(b.password) });
    await db.from("profiles").update({ must_change_password: true }).eq("id", target.id);
    await log(db, me.id, "staff.reset_password", target.full_name);
    return json(req, 200, { ok: true });
  }

  return json(req, 400, { error: "unknown_action" });
});

async function createStaff(req: Request, db: ReturnType<typeof admin>, me: { id: string; role: string } | null, b: Record<string, unknown>) {
  const phone = normalizePhone(b.phone);
  if (!phone) return json(req, 400, { error: "رقم الجوال غير صحيح" });
  const full_name = String(b.full_name ?? "").trim();
  if (full_name.length < 2) return json(req, 400, { error: "الاسم مطلوب" });
  const role = (b.role ?? "agent") as Role;
  if (!ROLES.includes(role)) return json(req, 400, { error: "bad_role" });
  if (me && (role === "owner" || role === "admin") && me.role !== "owner") return json(req, 403, { error: "forbidden" });
  const err = passwordProblem(b.password);
  if (err) return json(req, 400, { error: err });

  const { data: exists } = await db.from("profiles").select("id").eq("phone", phone).maybeSingle();
  if (exists) return json(req, 409, { error: "هذا الرقم مسجل مسبقاً" });

  const email = await internalEmail(phone);
  let { data: created, error } = await db.auth.admin.createUser({
    email,
    password: String(b.password),
    email_confirm: true,                         // لا رسائل، لا تأكيد بريد
    app_metadata: { staff: true },
  });
  // حساب دخول متبقٍ من محاولة سابقة بدون ملف موظف: نعيد استخدامه
  if (error && /already|exists|registered/i.test(error.message ?? "")) {
    const { data: list } = await db.auth.admin.listUsers({ page: 1, perPage: 1000 });
    const old = list?.users?.find((x) => x.email === email);
    if (old) {
      const { data: upd, error: ue } = await db.auth.admin.updateUserById(old.id, { password: String(b.password), email_confirm: true, app_metadata: { staff: true } });
      created = upd; error = ue;
    }
  }
  if (error || !created?.user) return json(req, 400, { error: "تعذر إنشاء الحساب", detail: "auth: " + (error?.message ?? "no user") });

  const { error: pe } = await db.from("profiles").insert({
    id: created.user.id, phone, full_name, role,
    job_title: b.job_title ? String(b.job_title).slice(0, 60) : null,
    must_change_password: me !== null,           // الموظف يغيّر كلمة المرور أول دخول
    created_by: me?.id ?? null,
  });
  if (pe) {
    await db.auth.admin.deleteUser(created.user.id);
    return json(req, 400, { error: "تعذر إنشاء الحساب", detail: "profiles: " + pe.message });
  }
  await log(db, me?.id ?? created.user.id, "staff.create", full_name, { role });
  return json(req, 200, { ok: true, id: created.user.id });
}

async function log(db: ReturnType<typeof admin>, actor: string, action: string, target: string, details?: unknown) {
  await db.from("audit_log").insert({ actor, action, target, details: details ?? null });
}

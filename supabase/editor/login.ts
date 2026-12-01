// دالة login: نسخة ملف واحد للصق في محرر Supabase (Edge Functions > Deploy a new function > Via Editor)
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
// تسجيل الدخول: رقم الجوال + كلمة المرور، مع قفل تدريجي بعد المحاولات الفاشلة

const MAX_FAILS = 5;                 // بعد ٥ محاولات خاطئة
const LOCK_MIN = [15, 60, 240];      // قفل ١٥ دقيقة، ثم ساعة، ثم ٤ ساعات
const IP_MAX_FAILS = 25;             // حد لكل عنوان IP بغض النظر عن الرقم

type Guard = { key: string; failures: number; locked_until: string | null };

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method !== "POST") return json(req, 405, { error: "method" });

  let body: { phone?: string; password?: string };
  try { body = await req.json(); } catch { return json(req, 400, { error: "bad_request" }); }

  const phone = normalizePhone(body.phone);
  const password = typeof body.password === "string" ? body.password : "";
  if (!phone || !password || password.length > 72) return json(req, 401, { error: "invalid" });

  const db = admin();
  const keys = [`phone:${phone}`, `ip:${clientIp(req)}`];
  const { data: rows } = await db.from("login_guard").select("key,failures,locked_until").in("key", keys);
  const now = Date.now();
  for (const r of (rows ?? []) as Guard[]) {
    if (r.locked_until && new Date(r.locked_until).getTime() > now) {
      const secs = Math.ceil((new Date(r.locked_until).getTime() - now) / 1000);
      return json(req, 429, { error: "locked", retry_after: secs });
    }
  }

  const email = await internalEmail(phone);
  const { data, error } = await anon().auth.signInWithPassword({ email, password });

  if (error || !data.session) {
    for (const key of keys) {
      const prev = ((rows ?? []) as Guard[]).find((r) => r.key === key);
      const failures = (prev?.failures ?? 0) + 1;
      const limit = key.startsWith("ip:") ? IP_MAX_FAILS : MAX_FAILS;
      let locked_until: string | null = null;
      if (failures % limit === 0) {
        const step = Math.min(failures / limit - 1, LOCK_MIN.length - 1);
        locked_until = new Date(now + LOCK_MIN[step] * 60_000).toISOString();
      }
      await db.from("login_guard").upsert({ key, failures, locked_until, updated_at: new Date().toISOString() });
    }
    // تأخير بسيط يبطئ التخمين
    await new Promise((r) => setTimeout(r, 600));
    return json(req, 401, { error: "invalid" });
  }

  const { data: prof } = await db.from("profiles").select("active,must_change_password").eq("id", data.user.id).single();
  if (!prof?.active) {
    await db.auth.admin.signOut(data.session.access_token).catch(() => {});
    return json(req, 403, { error: "inactive" });
  }

  await db.from("login_guard").delete().eq("key", `phone:${phone}`);
  await db.from("profiles").update({ last_login_at: new Date().toISOString() }).eq("id", data.user.id);
  await db.from("audit_log").insert({ actor: data.user.id, action: "auth.login", details: { ip: clientIp(req) } });

  return json(req, 200, {
    access_token: data.session.access_token,
    refresh_token: data.session.refresh_token,
    must_change_password: prof.must_change_password,
  });
});

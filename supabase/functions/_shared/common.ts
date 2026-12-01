// أدوات مشتركة لدوال الخادم (Supabase Edge Functions / Deno)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.119.2";

export const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
export const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;
export const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PEPPER = Deno.env.get("LOGIN_PEPPER")!;            // سر عشوائي طويل تضعه أنت في Secrets
// نقبل القيمة حتى لو فيها مسافات أو علامات تنصيص أو / في آخرها
const ALLOWED = (Deno.env.get("ALLOWED_ORIGINS") || "https://admin.h-j-f.com")
  .split(",").map((s) => s.trim().replace(/^["']+|["']+$/g, "").replace(/\/+$/, "").toLowerCase()).filter(Boolean);
if (!ALLOWED.includes("https://admin.h-j-f.com")) ALLOWED.push("https://admin.h-j-f.com");

export const admin = () =>
  createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
export const anon = () =>
  createClient(SUPABASE_URL, ANON_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

export function cors(req: Request): Record<string, string> {
  const origin = (req.headers.get("origin") ?? "").toLowerCase();
  return {
    "Access-Control-Allow-Origin": ALLOWED.includes(origin) ? origin : ALLOWED[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

export function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

// غلاف آمن: أي خطأ غير متوقع يرجع برد فيه ترويسات CORS بدل ما ينقطع الطلب في المتصفح
export function serve(handler: (req: Request) => Promise<Response>): void {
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
export function normalizePhone(raw: unknown): string | null {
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
export async function internalEmail(phone: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(PEPPER), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(phone)));
  const hex = [...sig].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 24);
  return `u${hex}@staff.h-j-f.com`;
}

export function passwordProblem(pw: unknown): string | null {
  if (typeof pw !== "string") return "كلمة المرور مطلوبة";
  if (pw.length < 10) return "كلمة المرور لا تقل عن ١٠ أحرف";
  if (pw.length > 72) return "كلمة المرور طويلة جداً";
  if (!/[A-Za-z؀-ۿ]/.test(pw) || !/\d/.test(pw)) return "كلمة المرور يجب أن تحتوي حروفاً وأرقاماً";
  return null;
}

export function clientIp(req: Request): string {
  return (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
}

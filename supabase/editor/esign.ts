// دالة esign: نسخة ملف واحد للصق في محرر Supabase (Edge Functions > Deploy a new function > Via Editor)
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
// التوقيع الإلكتروني للطرف الثاني: يفتح العقد برابط فيه رمز، ويوقّع من جواله
// دالة عامة (بدون تسجيل دخول)، والحماية في الرمز العشوائي المجزّأ ومدة الصلاحية
// انشرها بـ: supabase functions deploy esign --no-verify-jwt

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const sha256 = async (s: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
function canonical(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(canonical).join(",")}]`;
  if (x && typeof x === "object") return `{${Object.keys(x as object).sort().map((k) => JSON.stringify(k) + ":" + canonical((x as Record<string, unknown>)[k])).join(",")}}`;
  return JSON.stringify(x ?? null);
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });
  if (req.method !== "POST") return json(req, 405, { error: "method" });
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json(req, 400, { error: "bad_request" }); }
  const t = String(body.t ?? "");
  if (!/^[0-9a-f]{48}$/.test(t)) return json(req, 200, { doc: null });

  const db = admin();
  const { data: r } = await db.from("sign_requests").select("*").eq("token_hash", await sha256(t)).maybeSingle();
  if (!r) { await new Promise((ok) => setTimeout(ok, 400)); return json(req, 200, { doc: null }); }
  const { data: d } = await db.from("documents").select("id,ref_no,issue_date,data,party_name,verify_code,status,signed_path").eq("id", r.document_id).single();
  const expired = new Date(r.expires_at).getTime() < Date.now();
  const status = r.status === "pending" && (d.status !== "issued" || d.signed_path) ? "cancelled" : r.status === "pending" && expired ? "expired" : r.status;

  if (body.action === "get") {
    return json(req, 200, {
      status, party_name: r.party_name, expires_at: r.expires_at, hjf_sig: r.hjf_sig, hjf_signer: r.hjf_signer, signed_at: r.signed_at,
      doc: { ref_no: d.ref_no, issue_date: d.issue_date, data: d.data, party_name: d.party_name, verify_code: d.verify_code, status: d.status },
    });
  }

  if (body.action === "sign") {
    if (status !== "pending") return json(req, 400, { error: "الرابط غير صالح أو انتهت صلاحيته" });
    const sig = String(body.sig ?? ""), name = String(body.name ?? "").trim(), id4 = String(body.id4 ?? "");
    if (!sig.startsWith("data:image/png;base64,") || sig.length > 380000 || sig.length < 200) return json(req, 400, { error: "التوقيع غير صالح" });
    if (name.length < 3 || name.length > 120) return json(req, 400, { error: "اكتب اسمك الكامل" });
    if (!/^\d{4}$/.test(id4)) return json(req, 400, { error: "اكتب آخر ٤ أرقام من الهوية" });
    if (body.agree !== true) return json(req, 400, { error: "يلزم الإقرار بالموافقة" });
    const doc_sha256 = await sha256(`${d.ref_no}|${d.issue_date}|${canonical(d.data ?? {})}`);
    const { data: upd, error } = await db.from("sign_requests").update({
      status: "signed", party_sig: sig, signer_name: name, signer_id_last4: id4, signed_at: new Date().toISOString(),
      ip: clientIp(req), ua: (req.headers.get("user-agent") ?? "").slice(0, 300), doc_sha256,
    }).eq("id", r.id).eq("status", "pending").select("id");
    if (error || !upd?.length) return json(req, 400, { error: "تعذر حفظ التوقيع" });
    return json(req, 200, { ok: true });
  }
  return json(req, 400, { error: "bad_request" });
});

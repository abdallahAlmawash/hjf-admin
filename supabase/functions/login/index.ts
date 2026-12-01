// تسجيل الدخول: رقم الجوال + كلمة المرور، مع قفل تدريجي بعد المحاولات الفاشلة
import { admin, anon, clientIp, cors, internalEmail, json, normalizePhone, serve } from "../_shared/common.ts";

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

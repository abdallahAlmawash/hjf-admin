// إدارة الموظفين: إنشاء حساب، تعطيل/تفعيل، تغيير الدور، إعادة تعيين كلمة المرور،
// وتغيير الموظف لكلمة مروره. كل العمليات على الخادم بمفتاح الخدمة، ولا يصل المتصفح لها مباشرة.
import { admin, anon, cors, internalEmail, json, normalizePhone, passwordProblem, serve } from "../_shared/common.ts";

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

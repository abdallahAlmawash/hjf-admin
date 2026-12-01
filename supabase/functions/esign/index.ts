// التوقيع الإلكتروني للطرف الثاني: يفتح العقد برابط فيه رمز، ويوقّع من جواله
// دالة عامة (بدون تسجيل دخول)، والحماية في الرمز العشوائي المجزّأ ومدة الصلاحية
// انشرها بـ: supabase functions deploy esign --no-verify-jwt
import { admin, clientIp, json, cors, serve } from "../_shared/common.ts";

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

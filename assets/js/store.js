// طبقة البيانات: Supabase في التشغيل الفعلي، أو تخزين محلي في الوضع التجريبي.
import { CONFIG, DEMO, PERMS } from "./config.js";
import { docFingerprintText } from "./sigpad.js";

export class AppError extends Error {
  constructor(code, message, extra = {}) { super(message || code); this.code = code; Object.assign(this, extra); }
}

export function normalizePhone(raw) {
  const d = String(raw || "").replace(/[٠-٩]/g, (c) => "٠١٢٣٤٥٦٧٨٩".indexOf(c)).replace(/\D/g, "");
  let p = d;
  if (p.startsWith("00966")) p = p.slice(2);
  if (p.startsWith("05") && p.length === 10) p = "966" + p.slice(1);
  if (p.startsWith("5") && p.length === 9) p = "966" + p;
  return /^9665\d{8}$/.test(p) ? p : null;
}
const extOf = (f) => { const e = String(f?.name || "").split(".").pop().toLowerCase(); return ["pdf", "jpg", "jpeg", "png", "webp", "heic"].includes(e) ? e : f?.type === "application/pdf" ? "pdf" : "jpg"; };
export const localPhone = (p) => (p ? "0" + String(p).slice(3) : "");

export function passwordProblem(pw) {
  if (!pw || pw.length < 10) return "كلمة المرور لا تقل عن ١٠ أحرف";
  if (!/[A-Za-z؀-ۿ]/.test(pw) || !/\d/.test(pw)) return "كلمة المرور يجب أن تحتوي حروفاً وأرقاماً";
  return null;
}

export const CONTRACT_PREFIX = { development: "DEV", brokerage: "BRK", "pm-contract": "PMA", handover: "HND", "broker-coop": "COP", nda: "NDA", maintenance: "MNT" };

export function can(user, perm) { return !!user && (PERMS[user.role] || []).includes(perm); }

async function sha256Hex(data) {
  const buf = typeof data === "string" ? new TextEncoder().encode(data) : data;
  if (globalThis.crypto?.subtle) {
    try { const h = new Uint8Array(await crypto.subtle.digest("SHA-256", buf)); return [...h].map((b) => b.toString(16).padStart(2, "0")).join(""); } catch {}
  }
  return sha256Js(buf);
}
// احتياط: بعض المتصفحات أو الإطارات المعزولة لا توفّر crypto.subtle
function sha256Js(bytes) {
  const K = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  const H = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const n = ((b.length + 9 + 63) >> 6) << 6, m = new Uint8Array(n);
  m.set(b); m[b.length] = 0x80;
  const bits = b.length * 8; new DataView(m.buffer).setUint32(n - 4, bits >>> 0); new DataView(m.buffer).setUint32(n - 8, Math.floor(bits / 2 ** 32));
  const w = new Uint32Array(64), dv = new DataView(m.buffer), r = (x, k) => (x >>> k) | (x << (32 - k));
  for (let o = 0; o < n; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) { const s0 = r(w[i-15], 7) ^ r(w[i-15], 18) ^ (w[i-15] >>> 3), s1 = r(w[i-2], 17) ^ r(w[i-2], 19) ^ (w[i-2] >>> 10); w[i] = (w[i-16] + s0 + w[i-7] + s1) >>> 0; }
    let [a, bb, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0, t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & bb) ^ (a & c) ^ (bb & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = bb; bb = a; a = (t1 + t2) >>> 0;
    }
    [a, bb, c, d, e, f, g, h].forEach((x, i) => (H[i] = (H[i] + x) >>> 0));
  }
  return H.map((x) => x.toString(16).padStart(8, "0")).join("");
}
// احتياط لـ crypto.randomUUID في السياقات غير الآمنة
if (globalThis.crypto && !crypto.randomUUID) crypto.randomUUID = () => "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
export { sha256Hex };

const riyadhToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());

/* ===================================================================== */
/*  الوضع التجريبي                                                        */
/* ===================================================================== */
// تخزين آمن: إذا منع المتصفح التخزين المحلي تُحفظ البيانات في الذاكرة حتى إغلاق الصفحة
function safeStorage(kind) {
  const m = new Map(), mem = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
  let s;
  try { s = window[kind]; const k = "__t"; s.setItem(k, "1"); s.removeItem(k); } catch { return mem; }
  // إذا امتلأ التخزين أو رُفض لاحقاً نكمل في الذاكرة بدل أن يتعطل الدخول
  let full = false;
  return {
    getItem: (k) => { if (full && m.has(k)) return m.get(k); try { return s.getItem(k); } catch { return m.has(k) ? m.get(k) : null; } },
    setItem: (k, v) => { try { s.setItem(k, v); if (full) m.delete(k); } catch { full = true; m.set(k, String(v)); } },
    removeItem: (k) => { m.delete(k); try { s.removeItem(k); } catch {} },
  };
}

// بيانات تجريبية لإدارة الأملاك (أسماء وأرقام وهمية)
function demoPm(by) {
  const t = riyadhToday(), id = () => crypto.randomUUID();
  const add = (iso, m) => { const d = new Date(iso + "T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString().slice(0, 10); };
  const addDaysIso = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
  const o1 = { id: id(), full_name: "فهد بن ناصر الدوسري (تجريبي)", phone: "966541112222", mgmt_fee_pct: 0, iban: "SA0380000000608010167519" };
  const o2 = { id: id(), full_name: "نورة العبدالله (تجريبي)", phone: "966553334444", mgmt_fee_pct: 0 };
  const pr1 = { id: id(), owner_id: o1.id, name: "أدوار القيروان (تجريبي)", kind: "أدوار / شقق", city: "الرياض", district: "القيروان", units: 3, mgmt_fee_pct: 5, contract_ref: null, contract_start: add(t, -12), contract_end: null, status: "active" };
  const tn = [["سلطان المطيري (تجريبي)", "966501231234", "1098765432"], ["ريم الحربي (تجريبي)", "966565556666", "1087654321"], ["مؤسسة الأفق التجارية (تجريبي)", "966112223333", "7001234567"]]
    .map(([full_name, phone, national_id]) => ({ id: id(), full_name, phone, national_id }));
  const L = [
    { o: o1, t: tn[0], unit: "أدوار القيروان، الدور الأرضي", start: add(t, -10), rent: 48000, cycle: "semiannual", ejar: "10293847561" },
    { o: o1, t: tn[1], unit: "أدوار القيروان، الدور الأول", start: add(t, -4), rent: 52000, cycle: "quarterly", ejar: "10293847562" },
    { o: o2, t: tn[2], unit: "معرض تجاري، طريق الملك فهد", start: add(t, -7), rent: 120000, cycle: "monthly", ejar: "20193847563" },
  ];
  const leases = [], inst = [], ejarPays = [];
  for (const x of L) {
    const l = { id: id(), owner_id: x.o.id, property_id: x.o === o1 ? pr1.id : null, tenant_id: x.t.id, unit_label: x.unit, ejar_no: x.ejar, start_date: x.start, end_date: add(x.start, 12), annual_rent: x.rent, cycle: x.cycle, deposit: 0, status: "active", created_by: by };
    leases.push(l);
    const step = { monthly: 1, quarterly: 3, semiannual: 6 }[x.cycle], n = 12 / step;
    for (let i = 0; i < n; i++) {
      const due = add(x.start, i * step), paid = due < add(t, -1) && !(x.cycle === "monthly" && due > add(t, -2));
      // ملاك إدارة الأملاك يحصّلون عبر منصة إيجار (يحوَّل للمالك مباشرة)، والباقي بسند
      const viaEjar = paid && x.o === o1, row = { id: id(), lease_id: l.id, seq: i + 1, due_date: due, amount: x.rent / n, paid_at: paid && !viaEjar ? due : null, receipt_ref: paid && !viaEjar ? "سند سابق" : null };
      inst.push(row);
      if (viaEjar) ejarPays.push({ id: id(), installment_id: row.id, amount: row.amount, paid_on: addDaysIso(due, 3), created_by: by, created_at: new Date().toISOString() });
    }
  }
  const org_reminders = [
    { title: "السجل التجاري", category: "cr", ref_no: "7049524163", expires_on: null, remind_days: 60 },
    { title: "رخصة فال للوساطة والتسويق", category: "fal", ref_no: "1200034998", expires_on: null, remind_days: 60 },
    { title: "رخصة فال لإدارة الأملاك", category: "fal", ref_no: "2200005461", expires_on: null, remind_days: 60 },
    { title: "تصريح إعلان لوحة أدوار القيروان (تجريبي)", category: "ad", ref_no: "", expires_on: add(t, 1).slice(0, 8) + "15", remind_days: 30 },
  ].map((r) => ({ id: id(), ...r }));
  const fin_deals = [
    { title: "بيع فيلا حي الملقا (تجريبي)", deal_type: "بيع", deal_date: add(t, -1), client: "خالد السبيعي", deal_value: 2750000, commission: 68750, employee_id: by, employee_pct: 25, paid_ref: null },
    { title: "تأجير معرض طريق الملك فهد (تجريبي)", deal_type: "تأجير", deal_date: add(t, -2), client: "مؤسسة الأفق التجارية", deal_value: 120000, commission: 6000, employee_id: by, employee_pct: 30, paid_ref: "سند سابق" },
  ].map((r) => ({ id: id(), ...r }));
  const pr2 = { id: id(), owner_id: o1.id, name: "أرض النرجس، قطعة ٥١٢ (تجريبي)", kind: "أرض سكنية", city: "الرياض", district: "النرجس", mgmt_fee_pct: 0, status: "active", mode: "marketing",
    offer_types: ["sale", "invest"], mkt_status: "marketing", asking_price: 1850000, price_note: "قابل للتفاوض", commission_pct: 2.5, mkt_since: add(t, -2), deed_no: "310112345678", deed_date: "1445/05/20 هـ",
    area: 612.5, plan_no: "3/2845", parcel_no: "512", bounds: [{ dir: "شمالاً", len: "25", desc: "شارع عرض 20م" }, { dir: "جنوباً", len: "25", desc: "القطعة رقم 513" }, { dir: "شرقاً", len: "24.5", desc: "ممر مشاة عرض 6م" }, { dir: "غرباً", len: "24.5", desc: "القطعة رقم 510" }],
    mkt_notes: "عُرضت على ٣ مستثمرين ووصل عرض مبدئي ١٬٧٢٠٬٠٠٠ ر.س، ونتفاوض للوصول للسعر المطلوب." };
  const pm_owner_expenses = [
    { id: id(), owner_id: o1.id, property_id: pr2.id, spent_on: add(t, -1).slice(0, 8) + "05", description: "تصوير جوي للأرض بالدرون", amount: 1200, category: "تسويق", on_owner: false },
    { id: id(), owner_id: o1.id, property_id: pr2.id, spent_on: add(t, -1).slice(0, 8) + "12", description: "إعلانات ممولة (سناب وإنستغرام)", amount: 1500, category: "تسويق", on_owner: true },
    { id: id(), owner_id: o1.id, property_id: pr1.id, spent_on: add(t, -1).slice(0, 8) + "18", description: "صيانة سباكة، الدور الأول", amount: 650, on_owner: true },
  ];
  return { pm_owners: [o1, o2], pm_properties: [pr1, pr2], pm_owner_docs: [], pm_tenants: tn, pm_leases: leases, pm_installments: inst, pm_ejar_payments: ejarPays, pm_owner_expenses, org_reminders, fin_deals };
}

function demoStore() {
  const localStorage = safeStorage("localStorage"), sessionStorage = safeStorage("sessionStorage");
  const KEY = "hjf_demo_v5", SKEY = "hjf_demo_session";
  const load = () => JSON.parse(localStorage.getItem(KEY) || "null");
  const save = (db) => localStorage.setItem(KEY, JSON.stringify(db));
  const randHex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("");

  async function seed() {
    if (load()) return;
    const ownerId = crypto.randomUUID();
    save({
      staff: [{
        id: ownerId, phone: "966500000000", full_name: "عبدالله (تجريبي)", job_title: "المدير العام",
        role: "owner", active: true, must_change_password: false, created_at: new Date().toISOString(),
        pw: await sha256Hex("966500000000:Hjf2026demo"),
      }],
      docs: [], counters: {}, guard: {}, audit: [],
      pm: demoPm(ownerId),
    });
  }

  const me = () => {
    const s = JSON.parse(sessionStorage.getItem(SKEY) || "null");
    if (!s) return null;
    const u = load()?.staff.find((x) => x.id === s.id && x.active);
    if (!u) return null;
    const { pw, ...pub } = u; return pub;
  };
  const audit = (db, action, target, details) => db.audit.unshift({ at: new Date().toISOString(), actor: me()?.id, action, target, details });
  const need = (perm) => { const u = me(); if (!can(u, perm)) throw new AppError("forbidden", "لا تملك الصلاحية"); return u; };
  function demoRecalc(pm, iid) {
    const i = (pm.pm_installments || []).find((x) => x.id === iid); if (!i) return;
    const ps = (pm.pm_inst_payments || []).filter((p) => p.installment_id === iid);
    const s = Math.round(ps.reduce((a, p) => a + Number(p.amount), 0) * 100) / 100;
    i.paid_amount = s; i.paid_at = s >= Number(i.amount) - 0.009 ? ps.map((p) => p.paid_on).sort().pop() : null;
    i.receipt_ref = ps.map((p) => p.receipt_ref).join("، ") || null;
  }
  // الدفتر الخاص يتحدث تلقائياً من السندات والقيود (مثل مشغّلات قاعدة البيانات)
  function glPost(db, g) {
    db.gl ||= [];
    const ex = g.src_ref && db.gl.find((x) => x.src_ref === g.src_ref);
    if (ex) { Object.assign(ex, { voided: g.voided, void_reason: g.void_reason }); return; }
    db.gl.push({ id: crypto.randomUUID(), seq: db.gl.length + 1, created_at: new Date().toISOString(), ...g });
  }
  const glMark = (db, key, reason) => (db.gl || []).filter((x) => x.src_ref === key).forEach((x) => Object.assign(x, { voided: !!reason, void_reason: reason || null }));
  function glFromDoc(db, d) {
    if (!["receipt", "payment"].includes(d.doc_type) || !d.amount) return;
    glPost(db, { entry_date: d.issue_date, name: d.party_name, description: [d.data?.purpose_type, d.data?.purpose, d.data?.property].filter(Boolean).join(" · "),
      note: d.data?.notes || null, ref: d.ref_no, debit: d.doc_type === "receipt" ? Number(d.amount) : 0, credit: d.doc_type === "payment" ? Number(d.amount) : 0,
      category: d.data?.purpose_type || "أخرى", src_ref: d.ref_no, voided: d.status === "void", void_reason: d.void_reason || null, extra: { method: d.data?.method, owner_ref: d.data?.owner_ref }, created_by: d.created_by });
  }
  function glFromEntry(db, e) {
    glPost(db, { entry_date: e.entry_date, name: e.party, description: e.description || e.category, note: e.notes, ref: e.ref_no, debit: e.direction === "in" ? Number(e.amount) : 0,
      credit: e.direction === "out" ? Number(e.amount) : 0, category: e.category, src_ref: "ENT-" + e.id, voided: !!e.void_reason, void_reason: e.void_reason || null, extra: { account: e.account }, created_by: e.created_by });
  }
  const DEL_PERM = { org_reminders: "pm.manage", pm_owner_expenses: "pm.manage", fin_deals: "finance.manage", fin_entries: "finance.manage", gl_entries: "ledger.private", pm_leases: "pm.manage", staff_files: "staff.files", drafts: "-", pm_properties: "pm.manage", pm_owner_docs: "pm.manage" };
  async function demoDelete(table, id, code, reason) {
    const p = DEL_PERM[table]; if (!p) throw new AppError("bad", "هذا النوع لا يُحذف");
    const u = p === "-" ? me() : need(p);
    if (table === "drafts" && !(load().pm?.drafts || []).some((x) => x.id === id && (x.created_by === u.id || can(u, "docs.restore")))) throw new AppError("forbidden", "لا تملك الصلاحية");
    if (!code || (reason || "").trim().length < 3) throw new AppError("bad", "اختر سبب الحذف واكتب التفاصيل");
    const db = load(); const list = table === "gl_entries" ? (db.gl ||= []) : ((db.pm ||= {})[table] ||= []);
    const i = list.findIndex((x) => x.id === id); if (i < 0) throw new AppError("bad", "السجل غير موجود");
    const old = list[i];
    if (table === "fin_deals" && old.paid_ref) throw new AppError("bad", "الصفقة صُرفت عمولتها. ألغِ سند الصرف أولاً");
    let payload = old;
    if (table === "pm_leases") {
      const ins = (db.pm.pm_installments ||= []).filter((x) => x.lease_id === id);
      if (ins.some((x) => x.paid_at || Number(x.paid_amount) > 0)) throw new AppError("bad", "على العقد دفعات محصّلة بسندات. أنهِ العقد بدل حذفه، أو ألغِ السندات أولاً");
      db.pm.pm_installments = db.pm.pm_installments.filter((x) => x.lease_id !== id);
      payload = { ...old, _installments: ins };
    }
    list.splice(i, 1);
    if (table === "fin_entries") glMark(db, "ENT-" + id, "حُذف القيد الأصلي ونُقل إلى المحذوفات");
    (db.trash ||= []).unshift({ id: crypto.randomUUID(), src_table: table, src_id: id, title: old.title || old.label || old.description || old.name || old.category || old.full_name || old.unit_label || "",
      payload, reason_code: code, reason: reason.trim(), deleted_by: u.id, deleted_at: new Date().toISOString() });
    audit(db, "trash.delete", table === "gl_entries" ? "دفتر المدير المالي" : table, { code, reason }); save(db);
  }
  async function demoMarkPaid(iid, ref) {
    const u = need("receipts.create"); const db = load(); const pm = (db.pm ||= {});
    const d = db.docs.find((x) => x.ref_no === ref && x.doc_type === "receipt" && x.status === "issued");
    if (!d) throw new AppError("bad", "السند غير موجود");
    if (d.created_by !== u.id && !can(u, "pm.manage")) throw new AppError("forbidden", "لا تملك الصلاحية");
    const i = (pm.pm_installments || []).find((x) => x.id === iid); if (!i) throw new AppError("bad", "الدفعة غير موجودة");
    const ejarSum = (pm.pm_ejar_payments || []).filter((e) => e.installment_id === iid).reduce((s, e) => s + Number(e.amount), 0);
    pm.pm_inst_payments ||= [];
    if (pm.pm_inst_payments.some((p) => p.receipt_ref === ref)) throw new AppError("bad", "هذا السند مربوط بدفعة أخرى");
    const paid = i.paid_amount != null ? Number(i.paid_amount) : i.paid_at ? Number(i.amount) : 0, remaining = Number(i.amount) - paid - ejarSum;
    if (remaining <= 0.009) throw new AppError("bad", "الدفعة مسددة بالكامل");
    if (Number(d.amount) > remaining + 0.009) throw new AppError("bad", `مبلغ السند (${d.amount}) أكبر من المتبقي على الدفعة (${remaining})`);
    pm.pm_inst_payments.push({ id: crypto.randomUUID(), installment_id: iid, receipt_ref: ref, amount: Number(d.amount), paid_on: d.issue_date, created_at: new Date().toISOString() });
    demoRecalc(pm, iid);
    const l = (pm.pm_leases || []).find((x) => x.id === i.lease_id), g = (db.gl || []).find((x) => x.src_ref === ref);
    if (l && g) g.extra = { ...(g.extra || {}), owner_ref: l.owner_id, unit: l.unit_label };
    save(db); return i;
  }

  return {
    demo: true,
    async init() { await seed(); },
    async login(phoneRaw, password) {
      const phone = normalizePhone(phoneRaw);
      const db = load();
      const g = db.guard[phone] || { failures: 0, locked_until: 0 };
      if (g.locked_until > Date.now()) throw new AppError("locked", "", { retry_after: Math.ceil((g.locked_until - Date.now()) / 1000) });
      const u = phone && db.staff.find((x) => x.phone === phone);
      await new Promise((r) => setTimeout(r, 400));
      if (!u || u.pw !== (await sha256Hex(`${phone}:${password}`))) {
        if (phone) {
          g.failures++;
          if (g.failures % 5 === 0) g.locked_until = Date.now() + [15, 60, 240][Math.min(g.failures / 5 - 1, 2)] * 60000;
          db.guard[phone] = g; save(db);
        }
        throw new AppError("invalid");
      }
      if (!u.active) throw new AppError("inactive");
      delete db.guard[phone];
      u.last_login_at = new Date().toISOString();
      sessionStorage.setItem(SKEY, JSON.stringify({ id: u.id }));
      audit(db, "auth.login"); save(db);
      return { must_change_password: u.must_change_password };
    },
    async logout() { sessionStorage.removeItem(SKEY); },
    async currentUser() { return me(); },
    async changePassword(current, next) {
      const u = me(); const db = load(); const row = db.staff.find((x) => x.id === u.id);
      if (row.pw !== (await sha256Hex(`${row.phone}:${current}`))) throw new AppError("bad", "كلمة المرور الحالية غير صحيحة");
      const p = passwordProblem(next); if (p) throw new AppError("bad", p);
      row.pw = await sha256Hex(`${row.phone}:${next}`); row.must_change_password = false; save(db);
    },
    async listStaff() { if (!can(me(), "finance.view")) need("staff.manage"); return load().staff.map(({ pw, ...r }) => r); },
    async createStaff({ phone: raw, full_name, job_title, role, password }) {
      const actor = need("staff.manage");
      const phone = normalizePhone(raw); if (!phone) throw new AppError("bad", "رقم الجوال غير صحيح");
      if (["owner", "admin"].includes(role) && actor.role !== "owner") throw new AppError("forbidden", "فقط المدير العام يضيف مديرين");
      const p = passwordProblem(password); if (p) throw new AppError("bad", p);
      const db = load();
      if (db.staff.some((x) => x.phone === phone)) throw new AppError("bad", "هذا الرقم مسجل مسبقاً");
      db.staff.push({ id: crypto.randomUUID(), phone, full_name, job_title, role, active: true, must_change_password: true,
        created_at: new Date().toISOString(), created_by: actor.id, pw: await sha256Hex(`${phone}:${password}`) });
      audit(db, "staff.create", full_name, { role }); save(db);
    },
    async setActive(id, active) {
      const actor = need("staff.manage"); const db = load(); const t = db.staff.find((x) => x.id === id);
      if (t.id === actor.id) throw new AppError("bad", "لا يمكنك تعطيل حسابك");
      if (t.role === "owner" && actor.role !== "owner") throw new AppError("forbidden", "لا تملك الصلاحية");
      t.active = active; audit(db, active ? "staff.activate" : "staff.deactivate", t.full_name); save(db);
    },
    async setRole(id, role) {
      const actor = need("staff.manage"); const db = load(); const t = db.staff.find((x) => x.id === id);
      if (t.id === actor.id) throw new AppError("bad", "لا يمكنك تغيير دورك");
      if ((["owner", "admin"].includes(role) || t.role === "owner") && actor.role !== "owner") throw new AppError("forbidden", "لا تملك الصلاحية");
      t.role = role; audit(db, "staff.set_role", t.full_name, { role }); save(db);
    },
    async resetPassword(id, password) {
      need("staff.manage"); const p = passwordProblem(password); if (p) throw new AppError("bad", p);
      const db = load(); const t = db.staff.find((x) => x.id === id);
      t.pw = await sha256Hex(`${t.phone}:${password}`); t.must_change_password = true;
      audit(db, "staff.reset_password", t.full_name); save(db);
    },
    async listDocuments({ type = "receipt" } = {}) {
      const u = me(); const db = load();
      const names = Object.fromEntries(db.staff.map((s) => [s.id, s.full_name]));
      return db.docs.filter((d) => d.doc_type === type && !d.deleted_at && (can(u, "receipts.view_all") || d.created_by === u.id))
        .map((d) => ({ ...d, created_by_name: names[d.created_by] || "" }));
    },
    async listTrash() {
      need("docs.restore"); const db = load();
      const names = Object.fromEntries(db.staff.map((s) => [s.id, s.full_name]));
      return {
        docs: db.docs.filter((d) => d.deleted_at).map((d) => ({ ...d, created_by_name: names[d.created_by] || "", deleted_by_name: names[d.deleted_by] || "" })),
        items: (db.trash || []).filter((t) => !t.restored_at).map((t) => ({ ...t, deleted_by_name: names[t.deleted_by] || "" })),
      };
    },
    async deleteItem(table, id, code, reason) { return demoDelete(table, id, code, reason); },
    async restoreItem(tid) {
      const u = need("docs.restore"); const db = load(); const t = (db.trash || []).find((x) => x.id === tid && !x.restored_at);
      if (!t) throw new AppError("bad", "غير موجود في المحذوفات");
      const { _installments, ...row } = t.payload;
      if (t.src_table === "gl_entries") (db.gl ||= []).push(row); else ((db.pm ||= {})[t.src_table] ||= []).push(row);
      if (_installments) (db.pm.pm_installments ||= []).push(..._installments);
      if (t.src_table === "fin_entries") glMark(db, "ENT-" + t.src_id, null);
      Object.assign(t, { restored_at: new Date().toISOString(), restored_by: u.id }); audit(db, "trash.restore", t.src_table); save(db);
    },
    async trashDocument(id, code, reason) {
      need("receipts.void"); const db = load(); const d = db.docs.find((x) => x.id === id);
      if (!d || d.deleted_at) throw new AppError("bad", "المستند غير متاح");
      if (d.status !== "void") throw new AppError("bad", "ألغِ المستند أولاً، ثم احذفه");
      if (!code || (reason || "").trim().length < 3) throw new AppError("bad", "اختر سبب الحذف واكتب التفاصيل");
      Object.assign(d, { deleted_at: new Date().toISOString(), deleted_by: me().id, delete_code: code, delete_reason: reason.trim().slice(0, 500) });
      audit(db, "document.trash", d.ref_no, { code, reason }); save(db);
    },
    async restoreDocument(id) {
      need("docs.restore"); const db = load(); const d = db.docs.find((x) => x.id === id);
      if (!d?.deleted_at) throw new AppError("bad", "المستند غير موجود في المحذوفات");
      Object.assign(d, { deleted_at: null, deleted_by: null, delete_code: null, delete_reason: null });
      audit(db, "document.restore", d.ref_no); save(db);
    },
    async issueDocument(doc) {
      const u = need({ payment: "payments.create", contract: "contracts.create" }[doc.doc_type] || "receipts.create"); const db = load();
      const y = Number(riyadhToday().slice(0, 4));
      const prefix = doc.doc_type === "contract" ? (CONTRACT_PREFIX[doc.data?.tpl] || "CTR") : { receipt: "RCV", payment: "PAY", invoice: "INV" }[doc.doc_type];
      const k = `${prefix}:${y}`;
      db.counters[k] = (db.counters[k] || 0) + 1;
      const row = { ...doc, id: crypto.randomUUID(), ref_no: `HJF-${prefix}-${y}-${String(db.counters[k]).padStart(4, "0")}`,
        verify_code: randHex(6), status: "issued", created_by: u.id, created_at: new Date().toISOString() };
      db.docs.unshift(row); glFromDoc(db, row); audit(db, "document.issue", row.ref_no, { amount: row.amount }); save(db);
      return { ...row, created_by_name: u.full_name };
    },
    async attachPdf(row, blob, sha) {
      const db = load(); const d = db.docs.find((x) => x.id === row.id);
      if (!d.pdf_sha256) { d.pdf_sha256 = sha; d.pdf_path = "local"; save(db); }
    },
    async pdfUrl() { return null; }, // في التجريبي يُعاد توليد الملف من بياناته
    async listAudit() { need("audit.view"); return [...load().audit]; },
    async attachSigned(row, file, date) {
      need("contracts.create"); const db = load(); const d = db.docs.find((x) => x.id === row.id);
      if (d.signed_at) throw new AppError("bad", "النسخة الموقّعة مؤرشفة مسبقاً");
      Object.assign(d, { signed_at: date, signed_name: file.name }); audit(db, "document.signed", d.ref_no); save(db);
    },
    async signedUrl() { return null; },
    async voidDocument(id, reason) {
      need("receipts.void"); if (!reason || reason.trim().length < 5) throw new AppError("bad", "اكتب سبب الإلغاء");
      const db = load(); const d = db.docs.find((x) => x.id === id);
      if (d.status === "void") throw new AppError("bad", "ملغى مسبقاً");
      Object.assign(d, { status: "void", void_reason: reason.trim(), voided_at: new Date().toISOString(), voided_by: me().id });
      // فك الربط: الدفعة ترجع غير مدفوعة، والصفقة ترجع مستحقة
      const pm = (db.pm ||= {});
      const hit = (pm.pm_inst_payments || []).filter((p) => p.receipt_ref === d.ref_no);
      pm.pm_inst_payments = (pm.pm_inst_payments || []).filter((p) => p.receipt_ref !== d.ref_no);
      hit.forEach((p) => demoRecalc(pm, p.installment_id));
      (pm.pm_installments || []).filter((i) => i.receipt_ref === d.ref_no).forEach((i) => Object.assign(i, { paid_at: null, receipt_ref: null, paid_amount: 0 }));
      (pm.fin_deals || []).forEach((x) => { if (x.paid_ref === d.ref_no) x.paid_ref = null; if (x.receipt_ref === d.ref_no) x.receipt_ref = null; });
      glMark(db, d.ref_no, d.void_reason);
      audit(db, "document.void", d.ref_no, { reason }); save(db);
    },
    async verify(ref, code) {
      const d = load()?.docs.find((x) => x.ref_no === ref && x.verify_code === String(code).toLowerCase());
      if (!d) return null;
      const parts = d.party_name.split(" ");
      return { ref_no: d.ref_no, doc_type: d.doc_type, issue_date: d.issue_date, amount: d.amount, status: d.status,
        party_hint: parts[0] + (parts.length > 1 ? " ***" : "") };
    },
    pm: {
      async list(table) { need("pm.view"); const db = load(); return [...((db.pm || {})[table] || [])]; },
      async insert(table, row) {
        const u = need("pm.manage"); const db = load(); db.pm ||= {}; db.pm[table] ||= [];
        const r = { id: crypto.randomUUID(), created_by: u.id, created_at: new Date().toISOString(), ...row };
        db.pm[table].push(r); if (table === "fin_entries") glFromEntry(db, r); audit(db, `pm.insert.${table}`, r.full_name || r.unit_label || r.description || ""); save(db); return r;
      },
      async insertMany(table, rows) {
        need("pm.manage"); const db = load(); db.pm ||= {}; db.pm[table] ||= [];
        const out = rows.map((row) => ({ id: crypto.randomUUID(), ...row })); db.pm[table].push(...out); save(db); return out;
      },
      async update(table, id, patch) {
        if (table === "pm_installments") return demoMarkPaid(id, patch.receipt_ref);
        const u = need("pm.manage"); const db = load(); const r = (db.pm?.[table] || []).find((x) => x.id === id);
        if (!r) throw new AppError("bad", "السجل غير موجود");
        if (table === "pm_leases" && patch.status && patch.status !== r.status) {
          if (r.status !== "active") throw new AppError("bad", "العقد منتهٍ مسبقاً");
          if ((patch.end_reason || "").trim().length < 5) throw new AppError("bad", "اكتب سبب إنهاء العقد");
          patch = { ...patch, ended_at: patch.ended_at || riyadhToday() };
          audit(db, "pm.lease_end", r.unit_label, { reason: patch.end_reason });
        }
        if (table === "pm_owner_docs") {
          if (r.status === "delivered" && !(patch.status === "issued" && can(u, "docs.restore"))) throw new AppError("bad", "سُلِّم هذا للمالك ولا يُعدَّل. أصدر جديداً بدلاً منه");
          if (patch.status === "delivered") patch = { ...patch, delivered_at: new Date().toISOString(), delivered_by: u.id };
          if (patch.status === "issued") patch = { ...patch, delivered_at: null };
        }
        if (["pm_owner_docs", "pm_properties"].includes(table)) patch = { ...patch, updated_at: new Date().toISOString(), updated_by: u.id };
        Object.assign(r, patch); if (table === "fin_entries") glFromEntry(db, r); save(db); return r;
      },
      async ejarPaid(id, amount, date) {
        const u = need("pm.manage"); const db = load(); const pm = db.pm; const i = (pm?.pm_installments || []).find((x) => x.id === id);
        if (!i) throw new AppError("bad", "الدفعة غير موجودة");
        const L = (pm.pm_ejar_payments ||= []);
        const paid = (pm.pm_inst_payments || []).filter((p) => p.installment_id === id).reduce((s, p) => s + Number(p.amount), 0) || (i.paid_at && !Number(i.paid_amount) ? Number(i.amount) : 0);
        const rem = Math.round((Number(i.amount) - paid - L.filter((e) => e.installment_id === id).reduce((s, e) => s + Number(e.amount), 0)) * 100) / 100;
        if (rem <= 0.009) throw new AppError("bad", "الدفعة مسددة بالكامل");
        const amt = amount ?? rem;
        if (!(amt > 0)) throw new AppError("bad", "اكتب المبلغ المسدد");
        if (amt > rem + 0.009) throw new AppError("bad", `المبلغ (${amt}) أكبر من المتبقي على الدفعة (${rem})`);
        if (date && date > riyadhToday()) throw new AppError("bad", "تاريخ السداد في المستقبل");
        L.push({ id: crypto.randomUUID(), installment_id: id, amount: Math.round(amt * 100) / 100, paid_on: date || null, created_by: u.id, created_at: new Date().toISOString() });
        audit(db, "pm.ejar_paid", ""); save(db);
      },
      async ejarUndo(pid) {
        const u = need("pm.manage"); const db = load(); const L = db.pm?.pm_ejar_payments || []; const k = L.findIndex((e) => e.id === pid);
        if (k < 0) throw new AppError("bad", "السداد غير موجود");
        const [old] = L.splice(k, 1);
        (db.trash ||= []).unshift({ id: crypto.randomUUID(), src_table: "pm_ejar_payments", src_id: pid, title: "", payload: old, reason_code: "تراجع عن سداد عبر إيجار", reason: "سُجّل بالخطأ", deleted_by: u.id, deleted_at: new Date().toISOString() });
        save(db);
      },
    },
    /* القوائم المحفوظة للحقول (مشتركة بين كل المستخدمين) */
    sg: {
      async list() { me(); return (load().suggestions || []).map((x) => ({ ...x })); },
      async add(field, value) { const u = me(); if (!u || u.role === "viewer") return; const db = load(); const L = (db.suggestions ||= []);
        if (!L.some((x) => x.field === field && x.value === value)) { L.push({ field, value, created_at: new Date().toISOString() }); save(db); } },
      async remove(field, value) { const db = load(); db.suggestions = (db.suggestions || []).filter((x) => !(x.field === field && x.value === value)); save(db); },
    },
    /* المسودات */
    drafts: {
      async list() { const u = me(); const db = load(); const names = Object.fromEntries(db.staff.map((x) => [x.id, x.full_name]));
        return ((db.pm || {}).drafts || []).filter((d) => !d.issued_ref && (d.created_by === u.id || can(u, "receipts.view_all"))).map((d) => ({ ...d, created_by_name: names[d.created_by] || "" })).sort((a, b) => b.updated_at.localeCompare(a.updated_at)); },
      async get(id) { return (await this.list()).find((d) => d.id === id) || null; },
      async save(d) {
        const u = need(d.kind === "receipt" ? "receipts.create" : d.kind === "payment" ? "payments.create" : "contracts.create");
        const db = load(); const L = ((db.pm ||= {}).drafts ||= []); const now = new Date().toISOString();
        let r = d.id && L.find((x) => x.id === d.id);
        if (r) { if (r.created_by !== u.id) throw new AppError("forbidden", "المسودة لموظف آخر"); Object.assign(r, { title: d.title, data: d.data, updated_at: now }); }
        else L.push((r = { id: crypto.randomUUID(), kind: d.kind, tpl: d.tpl || null, title: d.title, data: d.data, created_by: u.id, created_at: now, updated_at: now }));
        save(db); return r;
      },
      async markIssued(id, ref) { const db = load(); const r = (db.pm?.drafts || []).find((x) => x.id === id); if (r) { r.issued_ref = ref; save(db); } },
    },
    /* ملفات الموظفين: في وضع التجربة يبقى الملف في ذاكرة الصفحة فقط */
    staffFiles: {
      async list(staffId) { if (!(staffId && staffId === me()?.id)) need("staff.files"); return ((load().pm || {}).staff_files || []).filter((x) => !staffId || x.staff_id === staffId); },
      async upload(staffId, file, meta) {
        const u = staffId === me()?.id ? me() : need("staff.files"); const db = load(); const id = crypto.randomUUID(), ext = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : "jpg";
        (window.__staffFiles ||= {})[id] = URL.createObjectURL(file);
        const r = { id, staff_id: staffId, ...meta, path: `staff/${staffId}/${id}.${ext}`, file_name: file.name, mime: file.type, size_bytes: file.size, uploaded_by: u.id, created_at: new Date().toISOString() };
        ((db.pm ||= {}).staff_files ||= []).push(r); audit(db, "staff.file", meta.label); save(db); return r;
      },
      async update(id, patch) { need("staff.files"); const db = load(); const r = db.pm.staff_files.find((x) => x.id === id); Object.assign(r, patch); save(db); return r; },
      async url(row) { if (row.staff_id !== me()?.id) need("staff.files"); return window.__staffFiles?.[row.id] || null; },
    },
    /* صك العقار وصورة الكروكي: في وضع التجربة تبقى في ذاكرة الصفحة فقط */
    propFile: {
      async upload(prop, kind, blob) {
        need("pm.manage"); const path = `prop/${prop.id}/${kind}-${Date.now()}.${kind === "deed" ? "pdf" : "jpg"}`;
        (window.__propFiles ||= {})[path] = URL.createObjectURL(blob); return path;
      },
      async url(path) { need("pm.view"); return window.__propFiles?.[path] || null; },
    },
    /* ملف عقد الإيجار: في وضع التجربة يبقى في ذاكرة الصفحة فقط */
    leaseFile: {
      async upload(lease, file) {
        need("pm.manage"); (window.__leaseFiles ||= {})[lease.id] = URL.createObjectURL(file);
        return this.__set(lease.id, { file_path: `lease/${lease.id}.pdf`, file_name: file.name });
      },
      async __set(id, patch) { const db = load(); const r = db.pm.pm_leases.find((x) => x.id === id); Object.assign(r, patch); save(db); return r; },
      async url(lease) { need("pm.view"); return window.__leaseFiles?.[lease.id] || null; },
    },
    /* دفتر المدير المالي (له وحده) */
    gl: {
      async list() { if (!can(me(), "ledger.view")) need("ledger.private"); return [...(load().gl || [])]; },
      async insertMany(rows) {
        const u = need("ledger.private"); const db = load(); db.gl ||= []; let n = db.gl.length;
        const out = rows.map((r) => ({ id: crypto.randomUUID(), seq: ++n, created_by: u.id, created_at: new Date().toISOString(), ...r }));
        db.gl.push(...out); audit(db, "gl.insert", "دفتر المدير المالي"); save(db); return out;
      },
      async insert(row) { return (await this.insertMany([row]))[0]; },
      async saveImport(m) {
        const u = need("ledger.private"); const db = load(); const ext = /\.csv$/i.test(m.file?.name || "") ? "csv" : "xlsx";
        if (m.file) (window.__glFiles ||= {})[m.batch] = URL.createObjectURL(m.file);
        (db.gl_imports ||= []).unshift({ batch: m.batch, file_path: m.file ? `glimport/${m.batch}.${ext}` : null, file_name: m.file?.name || null, sheet: m.sheet, mapping: m.mapping, rows: m.rows, debit: m.debit, credit: m.credit, created_by: u.id, created_at: new Date().toISOString() });
        save(db);
      },
      async imports() { if (!can(me(), "ledger.view")) need("ledger.private"); return [...(load().gl_imports || [])]; },
      async importUrl(row) { return window.__glFiles?.[row.batch] || null; },
      async attachFile(batch, file) {
        need("ledger.private"); const db = load(); const x = (db.gl_imports || []).find((i) => i.batch === batch && !i.file_path);
        if (!x) throw new AppError("bad", "هذا الاستيراد غير موجود أو له ملف أصلي مسبقاً");
        (window.__glFiles ||= {})[batch] = URL.createObjectURL(file);
        x.file_path = `glimport/${batch}.${/\.csv$/i.test(file.name) ? "csv" : "xlsx"}`; x.file_name = file.name; save(db);
      },
      async deleteBatch(batch, code, reason) {
        const u = need("ledger.private"); if (!code || (reason || "").trim().length < 3) throw new AppError("bad", "اختر سبب الحذف واكتب التفاصيل");
        const ids = (load().gl || []).filter((g) => g.batch === batch && !g.src_ref).map((g) => g.id);
        if (!ids.length) throw new AppError("bad", "لا توجد قيود لهذا الاستيراد");
        for (const id of ids) await demoDelete("gl_entries", id, code, reason);
        return ids.length;
      },
      async update(id, patch) {
        const u = need("ledger.private"); const db = load(); const r = (db.gl || []).find((x) => x.id === id);
        if (!r) throw new AppError("bad", "القيد غير موجود");
        Object.assign(r, patch, { updated_by: u.id, updated_at: new Date().toISOString() }); audit(db, "gl.update", "دفتر المدير المالي"); save(db); return r;
      },
      async remove(ids, code, reason) { for (const id of [].concat(ids)) await demoDelete("gl_entries", id, code, reason); },
    },
    /* حسابات الشركاء: مصروفات دفعها شريك من حسابه، وتحويلها له من الدفتر */
    partners: {
      async list() { const u = me(); const all = load().gl_partners || []; return can(u, "ledger.view") || can(u, "ledger.private") ? [...all] : all.filter((p) => p.staff_id === u?.id); },
      async mine() { const u = me(); return (load().gl_partners || []).find((p) => p.staff_id === u?.id && p.active) || null; },
      async submit(row, file) {
        const u = me(); const db = load(); const p = (db.gl_partners || []).find((x) => x.staff_id === u?.id && x.active);
        if (!p) throw new AppError("forbidden", "حسابك غير مربوط بشريك. اطلب من المدير المالي ربطه من «الشركاء»");
        const r = { id: crypto.randomUUID(), partner_id: p.id, status: "pending", category: null, created_by: u.id, created_at: new Date().toISOString(), ...row };
        if (file) { (window.__pcFiles ||= {})[r.id] = URL.createObjectURL(file); r.file_path = `partner/${r.id}.${extOf(file)}`; r.file_name = file.name; }
        (db.gl_partner_claims ||= []).push(r); audit(db, "partner.submit", "حسابات الشركاء", { amount: r.amount }); save(db); return r;
      },
      async add(name, staff_id) {
        const u = need("ledger.private"); const db = load(); db.gl_partners ||= [];
        const r = { id: crypto.randomUUID(), name: String(name).trim(), staff_id: staff_id || null, active: true, sort: db.gl_partners.length, created_by: u.id, created_at: new Date().toISOString() };
        db.gl_partners.push(r); save(db); return r;
      },
      async update(id, patch) { need("ledger.private"); const db = load(); const r = (db.gl_partners || []).find((x) => x.id === id); Object.assign(r, patch); save(db); return r; },
      async claims() {
        const u = me(), db = load(), all = db.gl_partner_claims || [];
        if (can(u, "ledger.view") || can(u, "ledger.private")) return [...all];
        const p = (db.gl_partners || []).find((x) => x.staff_id === u?.id); return p ? all.filter((c) => c.partner_id === p.id) : [];
      },
      async addClaim(row, file) {
        const u = need("ledger.private"); const db = load(); db.gl_partner_claims ||= [];
        const r = { id: crypto.randomUUID(), status: "open", created_by: u.id, created_at: new Date().toISOString(), ...row };
        if (file) { (window.__pcFiles ||= {})[r.id] = URL.createObjectURL(file); r.file_path = `partner/${r.id}.${extOf(file)}`; r.file_name = file.name; }
        db.gl_partner_claims.push(r); audit(db, "partner.add", "حسابات الشركاء", { amount: r.amount }); save(db); return r;
      },
      async updateClaim(id, patch, file) {
        const u = need("ledger.private"); const db = load(); const r = (db.gl_partner_claims || []).find((x) => x.id === id);
        if (!r || !["open", "pending"].includes(r.status)) throw new AppError("bad", "هذا المستحق مُسوّى أو ملغى ولا يُعدّل. تراجع عن التسوية أولاً");
        if (r.status === "pending" && patch.status && patch.status !== "pending") patch = { ...patch, reviewed_by: u.id, reviewed_at: new Date().toISOString() };
        if (patch.status === "open" && !(patch.category || r.category)) throw new AppError("bad", "اختر نوع المصروف قبل الاعتماد");
        if (file) { (window.__pcFiles ||= {})[r.id] = URL.createObjectURL(file); patch = { ...patch, file_path: `partner/${r.id}.${extOf(file)}`, file_name: file.name }; }
        Object.assign(r, patch, { updated_by: u.id, updated_at: new Date().toISOString() }); save(db); return r;
      },
      async fileUrl(c) { return window.__pcFiles?.[c.id] || null; },
      async settle(ids, date, ref, opt = {}) {
        const u = need("ledger.private"); const db = load(); db.gl ||= []; let n = 0;
        const P = Object.fromEntries((db.gl_partners || []).map((p) => [p.id, p.name]));
        const L = (db.gl_partner_claims || []).filter((c) => ids.includes(c.id) && c.status === "open")
          .sort((a, b) => a.paid_on.localeCompare(b.paid_on) || String(a.created_at).localeCompare(String(b.created_at)));
        const R = (x) => Math.round(x * 100) / 100, tot = R(L.reduce((a, c) => a + Number(c.amount), 0)), fee = R(Number(opt.fee || 0));
        if (!tot) throw new AppError("bad", "لا توجد مبالغ مستحقة مفتوحة للتحويل");
        let rem = R(opt.amount ?? tot);
        if (!(rem > 0)) throw new AppError("bad", "اكتب المبلغ المحوَّل");
        if (rem > tot) throw new AppError("bad", `المبلغ المحوَّل أكبر من المستحق المختار (${tot})`);
        const batch = crypto.randomUUID(), now = new Date().toISOString(); let last;
        const gl = (g) => { const x = { id: crypto.randomUUID(), seq: Math.max(0, ...db.gl.map((y) => Number(y.seq) || 0)) + 1, created_by: u.id, created_at: now, entry_date: date, ref: ref || null, debit: 0, voided: false, ...g }; db.gl.push(x); return x; };
        for (const c of L) {
          if (rem <= 0) break;
          const part = R(Math.min(rem, Number(c.amount))), partial = part < Number(c.amount), root = c.split_from || c.id;
          if (partial) db.gl_partner_claims.push({ ...c, id: crypto.randomUUID(), amount: R(Number(c.amount) - part), status: "open", split_from: root });
          const g = gl({ name: P[c.partner_id], description: [(partial ? "تحويل جزء من مستحق الشريك " : "تحويل مستحق للشريك ") + P[c.partner_id], c.description].filter(Boolean).join(" · "),
            note: ["دفعه الشريك من حسابه بتاريخ " + c.paid_on, c.ref].filter(Boolean).join(" · "), credit: part, category: c.category, src_ref: `PCL-${c.id}-${Date.now()}${n}`,
            extra: { partner_id: c.partner_id, partner_name: P[c.partner_id], claim_id: c.id, partner_paid_on: c.paid_on, settle_batch: batch } });
          Object.assign(c, { amount: part, status: "settled", settled_on: date, settle_ref: ref || null, settle_gl_id: g.id, settled_by: u.id, settle_batch: batch, ...(partial ? { split_from: root } : {}) });
          rem = R(rem - part); n++; last = c;
        }
        if (fee > 0) gl({ name: P[last.partner_id], description: "عمولة تحويل", note: "عمولة تحويل مستحق الشريك " + P[last.partner_id], credit: fee, src_ref: "PCF-" + batch, extra: { partner_id: last.partner_id, partner_name: P[last.partner_id], settle_batch: batch } });
        audit(db, "partner.settle", "حسابات الشركاء", { count: n, fee }); save(db); return n;
      },
      async unsettle(id, reason) {
        need("ledger.private"); if ((reason || "").trim().length < 3) throw new AppError("bad", "اكتب سبب التراجع");
        const db = load(); const L = db.gl_partner_claims || [], c = L.find((x) => x.id === id);
        if (!c || c.status !== "settled") throw new AppError("bad", "هذا المستحق غير مُسوّى");
        const why = "تراجع عن تحويل مستحق الشريك: " + reason.trim(), batch = c.settle_batch;
        const g = (db.gl || []).find((x) => x.id === c.settle_gl_id); if (g) Object.assign(g, { voided: true, void_reason: why });
        Object.assign(c, { status: "open", settled_on: null, settle_ref: null, settle_gl_id: null, settled_by: null, settle_batch: null });
        if (c.split_from) {
          const s = L.filter((x) => x.status === "open" && x.id !== c.id && (x.split_from || x.id) === c.split_from).sort((a, b) => (b.id === c.split_from) - (a.id === c.split_from))[0];
          if (s) { s.amount = Math.round((Number(s.amount) + Number(c.amount)) * 100) / 100; L.splice(L.indexOf(c), 1); }
        }
        if (batch && !L.some((x) => x.settle_batch === batch && x.status === "settled"))
          (db.gl || []).filter((x) => x.src_ref === "PCF-" + batch && !x.voided).forEach((x) => Object.assign(x, { voided: true, void_reason: why }));
        save(db);
      },
    },
    /* التوقيع الإلكتروني (تجريبي: داخل هذا المتصفح فقط) */
    async esignCreate(row, r) {
      const u = need("contracts.create"); const db = load(); db.esign ||= [];
      const token = randHex(24);
      const req = { id: crypto.randomUUID(), document_id: row.id, token_hash: await sha256Hex(token), party_name: row.party_name, party_phone: r.party_phone || null,
        status: "pending", expires_at: new Date(Date.now() + r.days * 864e5).toISOString(), hjf_sig: r.hjf_sig, hjf_signer: r.hjf_signer,
        created_by: u.id, created_at: new Date().toISOString() };
      db.esign.push(req); audit(db, "esign.create", row.ref_no); save(db);
      return { token, req };
    },
    async esignList() { need("contracts.create"); return (load().esign || []).map(({ token_hash, ...r }) => r); },
    async esignCancel(id) { need("contracts.create"); const db = load(); const r = (db.esign || []).find((x) => x.id === id); if (r && r.status === "pending") { r.status = "cancelled"; save(db); } },
    async esignPublicGet(token) {
      const db = load(); const h = await sha256Hex(String(token));
      const r = (db?.esign || []).find((x) => x.token_hash === h); if (!r) return null;
      const d = db.docs.find((x) => x.id === r.document_id);
      const status = r.status === "pending" && (d.status === "void" || d.signed_at) ? "cancelled" : r.status === "pending" && r.expires_at < new Date().toISOString() ? "expired" : r.status;
      return { status, party_name: r.party_name, expires_at: r.expires_at, hjf_sig: r.hjf_sig, hjf_signer: r.hjf_signer, signed_at: r.signed_at,
        doc: { ref_no: d.ref_no, issue_date: d.issue_date, data: d.data, party_name: d.party_name, verify_code: d.verify_code, status: d.status } };
    },
    async esignPublicSign(token, p) {
      const db = load(); const h = await sha256Hex(String(token));
      const r = (db?.esign || []).find((x) => x.token_hash === h);
      if (!r || r.status !== "pending" || r.expires_at < new Date().toISOString()) throw new AppError("bad", "الرابط غير صالح أو منتهٍ");
      const d = db.docs.find((x) => x.id === r.document_id);
      if (d.status === "void" || d.signed_at) throw new AppError("bad", "العقد لم يعد متاحاً للتوقيع");
      Object.assign(r, { status: "signed", party_sig: p.sig, signer_name: p.name, signer_id_last4: p.id4, signed_at: new Date().toISOString(),
        ip: "تجريبي", ua: navigator.userAgent.slice(0, 300), doc_sha256: await sha256Hex(docFingerprintText(d)) });
      db.audit.unshift({ at: r.signed_at, actor: null, action: "esign.signed", target: d.ref_no, details: { name: p.name } }); save(db);
    },
    async resetDemo() { localStorage.removeItem(KEY); sessionStorage.removeItem(SKEY); await seed(); },
  };
}

/* ===================================================================== */
/*  Supabase                                                              */
/* ===================================================================== */
function supaStore() {
  const sb = window.supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
    auth: { persistSession: true, storage: window.sessionStorage, autoRefreshToken: true, detectSessionInUrl: false },
  });
  let cached = null;

  async function fn(name, body) {
    const { data, error } = await sb.functions.invoke(name, { body });
    if (error) {
      let payload = {};
      try { payload = await error.context.json(); } catch {}
      const status = error.context?.status;
      // الطلب ما وصل للخادم أصلاً (انقطاع إنترنت أو حظر من المتصفح)
      if (!status) throw new AppError("network", "تعذّر الاتصال بالخادم. تأكد من اتصال الإنترنت ثم حاول مرة أخرى.");
      throw new AppError(payload.error === "locked" ? "locked" : payload.error === "inactive" ? "inactive" : status === 401 ? "invalid" : "bad",
        payload.error && !["locked", "inactive", "invalid"].includes(payload.error) ? payload.error : `HTTP ${status}`, payload);
    }
    return data;
  }
  const check = ({ data, error }) => { if (error) throw new AppError("bad", error.message); return data; };
  // جلب كل الصفوف على دفعات (الخادم يعيد ١٠٠٠ صف كحد أقصى في الطلب الواحد)
  async function all(q) {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const rows = check(await q().range(from, from + 999));
      out.push(...rows);
      if (rows.length < 1000) return out;
    }
  }
  async function withNames(rows, keys = ["created_by"]) {
    const ids = [...new Set(rows.flatMap((r) => keys.map((k) => r[k])).filter(Boolean))];
    const names = {};
    for (let i = 0; i < ids.length; i += 150) {
      const { data } = await sb.from("profiles").select("id,full_name").in("id", ids.slice(i, i + 150));
      (data || []).forEach((p) => (names[p.id] = p.full_name));
    }
    return names;
  }

  return {
    demo: false,
    sb,
    async init() {},
    async login(phone, password) {
      const r = await fn("login", { phone, password });
      check(await sb.auth.setSession({ access_token: r.access_token, refresh_token: r.refresh_token }));
      cached = null;
      return { must_change_password: r.must_change_password };
    },
    async logout() { cached = null; await sb.auth.signOut(); },
    async currentUser() {
      const { data: { session } } = await sb.auth.getSession();
      if (!session) return null;
      if (cached && cached.id === session.user.id) return cached;
      const { data } = await sb.from("profiles").select("*").eq("id", session.user.id).maybeSingle();
      if (!data?.active) { await sb.auth.signOut(); return null; }
      return (cached = data);
    },
    async changePassword(current_password, new_password) {
      await fn("admin-users", { action: "change_password", current_password, new_password }); cached = null;
    },
    async listStaff() { return check(await sb.from("profiles").select("*").order("created_at")); },
    async createStaff(s) { await fn("admin-users", { action: "create", ...s }); },
    async setActive(id, active) { await fn("admin-users", { action: "set_active", id, active }); },
    async setRole(id, role) { await fn("admin-users", { action: "set_role", id, role }); },
    async resetPassword(id, password) { await fn("admin-users", { action: "reset_password", id, password }); },
    async listDocuments({ type = "receipt" } = {}) {
      const rows = await all(() => sb.from("documents").select("*").eq("doc_type", type).is("deleted_at", null).order("created_at", { ascending: false }).order("id"));
      const names = await withNames(rows);
      const u = await this.currentUser();
      names[u.id] = u.full_name;
      return rows.map((r) => ({ ...r, created_by_name: names[r.created_by] || "" }));
    },
    async listTrash() {
      const rows = await all(() => sb.from("documents").select("*").not("deleted_at", "is", null).order("deleted_at", { ascending: false }).order("id"));
      const items = await all(() => sb.from("trash_bin").select("*").is("restored_at", null).order("deleted_at", { ascending: false }).order("id"));
      const names = await withNames([...rows, ...items], ["created_by", "deleted_by"]);
      return {
        docs: rows.map((r) => ({ ...r, created_by_name: names[r.created_by] || "", deleted_by_name: names[r.deleted_by] || "" })),
        items: items.map((t) => ({ ...t, deleted_by_name: names[t.deleted_by] || "" })),
      };
    },
    async trashDocument(id, code, reason) { check(await sb.rpc("trash_document", { p_id: id, p_code: code || "", p_reason: reason || "" })); },
    async deleteItem(table, id, code, reason) { check(await sb.rpc("delete_item", { p_table: table, p_id: id, p_code: code || "", p_reason: reason || "" })); },
    async restoreItem(id) { check(await sb.rpc("restore_item", { p_trash: id })); },
    async restoreDocument(id) { check(await sb.rpc("restore_document", { p_id: id })); },
    async issueDocument(doc) {
      const row = check(await sb.from("documents").insert(doc).select().single());
      const u = await this.currentUser();
      return { ...row, created_by_name: u.full_name };
    },
    async attachPdf(row, blob, sha) {
      const path = `${row.doc_type}/${row.issue_date.slice(0, 4)}/${row.ref_no}.pdf`;
      check(await sb.storage.from("documents").upload(path, blob, { contentType: "application/pdf", upsert: false }));
      check(await sb.from("documents").update({ pdf_path: path, pdf_sha256: sha }).eq("id", row.id));
    },
    async pdfUrl(row) {
      if (!row.pdf_path) return null;
      const { data, error } = await sb.storage.from("documents").createSignedUrl(row.pdf_path, 60, { download: `${row.ref_no}.pdf` });
      if (error) throw new AppError("bad", error.message);
      return data.signedUrl;
    },
    async listAudit() { return check(await sb.from("audit_log").select("*").order("at", { ascending: false }).limit(500)); },
    async attachSigned(row, file, date) {
      const ext = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : "jpg";
      const path = `${row.doc_type}/${row.issue_date.slice(0, 4)}/${row.ref_no}-signed.${ext}`;
      check(await sb.storage.from("documents").upload(path, file, { contentType: file.type, upsert: false }));
      check(await sb.rpc("attach_signed", { p_id: row.id, p_path: path, p_date: date, p_name: file.name }));
    },
    async signedUrl(row) {
      if (!row.signed_path) return null;
      const { data, error } = await sb.storage.from("documents").createSignedUrl(row.signed_path, 60, { download: row.signed_name || true });
      if (error) throw new AppError("bad", error.message);
      return data.signedUrl;
    },
    async voidDocument(id, reason) {
      check(await sb.from("documents").update({ status: "void", void_reason: reason }).eq("id", id));
    },
    pm: {
      async list(table) { return all(() => sb.from(table).select("*").order("id")); },
      async insert(table, row) { return check(await sb.from(table).insert(row).select().single()); },
      async insertMany(table, rows) { return check(await sb.from(table).insert(rows).select()); },
      async update(table, id, patch) {
        if (table === "pm_installments") return check(await sb.rpc("mark_installment_paid", { p_id: id, p_ref: patch.receipt_ref }));
        return check(await sb.from(table).update(patch).eq("id", id).select().single());
      },
      async ejarPaid(id, amount, date) { return check(await sb.rpc("add_ejar_payment", { p_id: id, p_amount: amount ?? null, p_date: date || null })); },
      async ejarUndo(pid) { return check(await sb.rpc("undo_ejar_payment", { p_payment: pid })); },
    },
    sg: {
      async list() { return all(() => sb.from("suggestions").select("field,value,created_at").order("created_at")); },
      async add(field, value) { const { error } = await sb.from("suggestions").upsert({ field, value }, { onConflict: "field,value", ignoreDuplicates: true }); if (error) throw new AppError("bad", error.message); },
      async remove(field, value) { check(await sb.from("suggestions").delete().eq("field", field).eq("value", value)); },
    },
    drafts: {
      async list() {
        const [rows, staff] = await Promise.all([all(() => sb.from("drafts").select("*").is("issued_ref", null).order("updated_at", { ascending: false })), this.__names()]);
        return rows.map((d) => ({ ...d, created_by_name: staff[d.created_by] || "" }));
      },
      async __names() { const { data } = await sb.from("profiles").select("id, full_name"); return Object.fromEntries((data || []).map((x) => [x.id, x.full_name])); },
      async get(id) { return check(await sb.from("drafts").select("*").eq("id", id).maybeSingle()); },
      async save(d) {
        if (d.id) return check(await sb.from("drafts").update({ title: d.title, data: d.data }).eq("id", d.id).select().single());
        return check(await sb.from("drafts").insert({ kind: d.kind, tpl: d.tpl || null, title: d.title, data: d.data }).select().single());
      },
      async markIssued(id, ref) { await sb.from("drafts").update({ issued_ref: ref }).eq("id", id); },
    },
    staffFiles: {
      async list(staffId) { return all(() => { let q = sb.from("staff_files").select("*").order("created_at", { ascending: false }); if (staffId) q = q.eq("staff_id", staffId); return q; }); },
      async upload(staffId, file, meta) {
        const id = crypto.randomUUID(), ext = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : "jpg", path = `staff/${staffId}/${id}.${ext}`;
        check(await sb.storage.from("documents").upload(path, file, { contentType: file.type, upsert: false }));
        return check(await sb.from("staff_files").insert({ id, staff_id: staffId, ...meta, path, file_name: String(file.name || "").slice(0, 160), mime: file.type, size_bytes: file.size }).select().single());
      },
      async update(id, patch) { return check(await sb.from("staff_files").update(patch).eq("id", id).select().single()); },
      async url(row) {
        const { data, error } = await sb.storage.from("documents").createSignedUrl(row.path, 120);
        if (error) throw new AppError("bad", error.message);
        return data.signedUrl;
      },
    },
    propFile: {
      async upload(prop, kind, blob) {
        const path = `prop/${prop.id}/${kind}-${Date.now()}.${kind === "deed" ? "pdf" : "jpg"}`;
        check(await sb.storage.from("documents").upload(path, blob, { contentType: kind === "deed" ? "application/pdf" : "image/jpeg", upsert: false }));
        return path;
      },
      async url(path) {
        if (!path) return null;
        const { data, error } = await sb.storage.from("documents").createSignedUrl(path, 120);
        if (error) throw new AppError("bad", error.message);
        return data.signedUrl;
      },
    },
    leaseFile: {
      async upload(lease, file) {
        const path = `lease/${lease.id}${lease.file_path ? "-" + Date.now() : ""}.pdf`;
        check(await sb.storage.from("documents").upload(path, file, { contentType: "application/pdf", upsert: false }));
        return check(await sb.from("pm_leases").update({ file_path: path, file_name: String(file.name || "عقد.pdf").slice(0, 120) }).eq("id", lease.id).select().single());
      },
      async url(lease) {
        if (!lease.file_path) return null;
        const { data, error } = await sb.storage.from("documents").createSignedUrl(lease.file_path, 120);
        if (error) throw new AppError("bad", error.message);
        return data.signedUrl;
      },
    },
    gl: {
      async list() { return all(() => sb.from("gl_entries").select("*").order("entry_date").order("seq")); },
      async insertMany(rows) {
        const out = [];
        for (let i = 0; i < rows.length; i += 500) out.push(...check(await sb.from("gl_entries").insert(rows.slice(i, i + 500)).select()));
        return out;
      },
      async insert(row) { return check(await sb.from("gl_entries").insert(row).select().single()); },
      async update(id, patch) { return check(await sb.from("gl_entries").update(patch).eq("id", id).select().single()); },
      async saveImport(m) {
        let file_path = null;
        if (m.file) {
          file_path = `glimport/${m.batch}.${/\.csv$/i.test(m.file.name) ? "csv" : "xlsx"}`;
          check(await sb.storage.from("documents").upload(file_path, m.file, { contentType: m.file.type || "application/octet-stream", upsert: false }));
        }
        check(await sb.from("gl_imports").insert({ batch: m.batch, file_path, file_name: String(m.file?.name || "").slice(0, 200) || null, sheet: m.sheet || null, mapping: m.mapping || {}, rows: m.rows, debit: m.debit, credit: m.credit }));
      },
      async imports() { return check(await sb.from("gl_imports").select("*").order("created_at", { ascending: false })); },
      async attachFile(batch, file) {
        const path = `glimport/${batch}.${/\.csv$/i.test(file.name) ? "csv" : "xlsx"}`;
        check(await sb.storage.from("documents").upload(path, file, { contentType: file.type || "application/octet-stream", upsert: false }));
        check(await sb.rpc("attach_gl_file", { p_batch: batch, p_name: String(file.name).slice(0, 200) }));
      },
      async importUrl(row) {
        if (!row.file_path) return null;
        const { data, error } = await sb.storage.from("documents").createSignedUrl(row.file_path, 120, { download: row.file_name || true });
        if (error) throw new AppError("bad", error.message);
        return data.signedUrl;
      },
      async deleteBatch(batch, code, reason) { return check(await sb.rpc("delete_gl_batch", { p_batch: batch, p_code: code || "", p_reason: reason || "" })); },
      async remove(ids, code, reason) {
        for (const id of [].concat(ids)) check(await sb.rpc("delete_item", { p_table: "gl_entries", p_id: id, p_code: code || "", p_reason: reason || "" }));
      },
    },
    partners: {
      async list() { return check(await sb.from("gl_partners").select("*").order("sort").order("created_at")); },
      async add(name, staff_id) { return check(await sb.from("gl_partners").insert({ name: String(name).trim(), staff_id: staff_id || null }).select().single()); },
      async update(id, patch) { return check(await sb.from("gl_partners").update(patch).eq("id", id).select().single()); },
      async claims() { return all(() => sb.from("gl_partner_claims").select("*").order("paid_on").order("created_at")); },
      async mine() {
        const { data: { session } } = await sb.auth.getSession(); const user = session?.user;
        const rows = check(await sb.from("gl_partners").select("*").eq("staff_id", user?.id || "00000000-0000-0000-0000-000000000000").eq("active", true));
        return rows[0] || null;
      },
      async submit(row, file) {
        const p = await this.mine();
        if (!p) throw new AppError("forbidden", "حسابك غير مربوط بشريك. اطلب من المدير المالي ربطه من «الشركاء»");
        const id = crypto.randomUUID(); let file_path = null;
        if (file) {
          file_path = `partner/${id}.${extOf(file)}`;
          check(await sb.storage.from("documents").upload(file_path, file, { contentType: file.type || "application/octet-stream", upsert: false }));
        }
        check(await sb.from("gl_partner_claims").insert({ id, partner_id: p.id, status: "pending", ...row, file_path, file_name: file ? String(file.name).slice(0, 200) : null }));
        return { id };
      },
      async addClaim(row, file) {
        const r = check(await sb.from("gl_partner_claims").insert(row).select().single());
        if (!file) return r;
        const path = `partner/${r.id}.${extOf(file)}`;
        try {
          check(await sb.storage.from("documents").upload(path, file, { contentType: file.type || "application/octet-stream", upsert: false }));
          return check(await sb.from("gl_partner_claims").update({ file_path: path, file_name: String(file.name).slice(0, 200) }).eq("id", r.id).select().single());
        } catch (x) { throw new AppError("bad", "سُجّل المبلغ، لكن تعذّر رفع الإيصال: " + x.message); }
      },
      async updateClaim(id, patch, file) {
        if (file) {
          const path = `partner/${id}.${extOf(file)}`;
          const up = await sb.storage.from("documents").upload(path, file, { contentType: file.type || "application/octet-stream", upsert: false });
          if (up.error) throw new AppError("bad", /exists|duplicate/i.test(up.error.message) ? "للمبلغ إيصال مرفق مسبقاً بنفس الصيغة" : up.error.message);
          patch = { ...patch, file_path: path, file_name: String(file.name).slice(0, 200) };
        }
        return check(await sb.from("gl_partner_claims").update(patch).eq("id", id).select().single());
      },
      async fileUrl(c) {
        if (!c.file_path) return null;
        const { data, error } = await sb.storage.from("documents").createSignedUrl(c.file_path, 120);
        if (error) throw new AppError("bad", error.message);
        return data.signedUrl;
      },
      async settle(ids, date, ref, opt = {}) { return check(await sb.rpc("settle_partner_claims2", { p_ids: ids, p_amount: opt.amount ?? null, p_date: date, p_ref: ref || "", p_fee: opt.fee || 0 })); },
      async unsettle(id, reason) { return check(await sb.rpc("unsettle_partner_claim", { p_id: id, p_reason: reason || "" })); },
    },
    /* التوقيع الإلكتروني: الرمز يُنشأ هنا ولا يُحفظ إلا مُجزّأً (hash) */
    async esignCreate(row, r) {
      const token = [...crypto.getRandomValues(new Uint8Array(24))].map((b) => b.toString(16).padStart(2, "0")).join("");
      const req = check(await sb.from("sign_requests").insert({ document_id: row.id, token_hash: await sha256Hex(token), party_name: row.party_name, party_phone: r.party_phone || null,
        expires_at: new Date(Date.now() + r.days * 864e5).toISOString(), hjf_sig: r.hjf_sig, hjf_signer: r.hjf_signer }).select("id,document_id,status,expires_at").single());
      return { token, req };
    },
    async esignList() {
      return check(await sb.from("sign_requests").select("id,document_id,party_name,party_phone,status,expires_at,hjf_sig,hjf_signer,party_sig,signer_name,signer_id_last4,ip,ua,signed_at,doc_sha256,created_at").order("created_at", { ascending: false }).limit(1000));
    },
    async esignCancel(id) { check(await sb.from("sign_requests").update({ status: "cancelled" }).eq("id", id).eq("status", "pending")); },
    async esignPublicGet(token) { const r = await fn("esign", { action: "get", t: token }); return r?.doc ? r : null; },
    async esignPublicSign(token, p) { await fn("esign", { action: "sign", t: token, ...p }); },
    async verify(ref, code) {
      const rows = check(await sb.rpc("verify_document", { p_ref: ref, p_code: code }));
      return rows?.[0] || null;
    },
  };
}

export const store = DEMO ? demoStore() : supaStore();
export { riyadhToday };

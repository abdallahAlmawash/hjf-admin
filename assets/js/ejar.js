// قراءة عقد إيجار (PDF من منصة إيجار) داخل المتصفح، بدون رفعه لأي خدمة خارجية.
// النتيجة اقتراح يراجعه الموظف قبل الحفظ.

let pdfjs;
async function lib() {
  if (pdfjs) return pdfjs;
  pdfjs = await import("../vendor/pdfjs/pdf.min.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.min.mjs", import.meta.url).href;
  return pdfjs;
}

/** توحيد النص: حروف العرض العربية إلى حروف عادية، وحذف التشكيل */
export const norm = (s) => String(s ?? "").normalize("NFKC").replace(/[ً-ٰٟـ]/g, "").replace(/[٠-٩]/g, (c) => "٠١٢٣٤٥٦٧٨٩".indexOf(c));

/** يجمع أجزاء السطر من اليمين لليسار؛ الأجزاء المتلاصقة تُدمج بلا مسافة */
export function joinRow(parts) {
  const p = parts.sort((a, b) => b.x - a.x);
  let out = "", prev = null;
  for (const q of p) {
    if (!norm(q.s).trim()) continue;   // التشكيل (الشدة...) عنصر مستقل يربك المسافات
    if (prev) { const gap = prev.x - (q.x + (q.w || 0)); out += gap > Math.max(1.2, (q.h || 8) * 0.18) ? " " : ""; }
    out += q.s; prev = q;
  }
  return norm(out).replace(/\s+/g, " ").trim();
}

/** يستخرج نص الملف سطراً سطراً (حسب موضع الكلمات في الصفحة) */
export async function pdfLines(file) {
  const { getDocument } = await lib();
  const doc = await getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false, disableFontFace: true }).promise;
  const lines = [];
  for (let p = 1; p <= Math.min(doc.numPages, 12); p++) {
    const { items } = await (await doc.getPage(p)).getTextContent();
    lines.push(...rowsOf(items));
  }
  return lines;
}
export function rowsOf(items) {
  const rows = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const y = it.transform[5];
    let r = rows.find((r) => Math.abs(r.y - y) < 2.5);
    if (!r) rows.push((r = { y, parts: [] }));
    r.parts.push({ x: it.transform[4], w: it.width, h: it.height || Math.abs(it.transform[3]), s: it.str });
  }
  return rows.sort((a, b) => b.y - a.y).map((r) => joinRow(r.parts)).filter(Boolean);
}

const G_DATE = /\b((?:19|20)\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b|\b(\d{1,2})[-/.](\d{1,2})[-/.]((?:19|20)\d{2})\b/g;
const dateOf = (m) => (m[1] ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : `${m[6]}-${m[5].padStart(2, "0")}-${m[4].padStart(2, "0")}`);
const gDates = (s) => [...String(s).matchAll(G_DATE)].map(dateOf).filter((d) => +d.slice(5, 7) >= 1 && +d.slice(5, 7) <= 12 && +d.slice(8) <= 31);
const nums = (s) => [...String(s).replace(G_DATE, " ").replace(/(\d),(\d{3})/g, "$1$2").matchAll(/\d+(?:\.\d{1,2})?/g)].map((m) => Number(m[0]));
const clean = (s) => String(s || "").replace(/^[\s:.\-–]+|[\s:.\-–]+$/g, "").replace(/\s+/g, " ").trim();

export function parseEjar(lines) {
  const T = lines.map(norm);
  const all = T.join("\n");
  // القيمة: النص الواقع قبل العنوان الإنجليزي وبعد ":" في العنوان العربي (السطر مرتب من اليمين)
  const val = (re, from = 0, to = T.length) => {
    for (let i = from; i < to; i++) {
      const m = T[i].match(re); if (!m) continue;
      const pre = T[i].slice(0, m.index);
      const c = pre.lastIndexOf(":");
      // بعد آخر ":" (العنوان العربي)، وإلا ما بعد العنوان الإنجليزي السابق في نفس السطر
      return clean(c >= 0 ? pre.slice(c + 1) : pre.replace(/.*[A-Za-z][A-Za-z .()/]{3,}[:.]?\s/, ""));
    }
    return null;
  };
  const idx = (re, from = 0) => { for (let i = from; i < T.length; i++) if (re.test(T[i])) return i; return -1; };
  const out = { details: {} };

  const cno = val(/Contract No\b/i);
  out.ejar_no = (cno && (cno.match(/\d{8,14}(?:\s*\/\s*[\d-]+)?/) || [])[0]?.replace(/\s+/g, "")) || (all.match(/\b[12]\d{10}\b/) || [])[0] || null;
  out.start_date = gDates(val(/Tenancy Start Date|Start Date/i) || "")[0] || null;
  out.end_date = gDates(val(/Tenancy End Date|End Date/i) || "")[0] || null;
  out.details.sealed_on = gDates(val(/Contract Sealing Date/i) || "")[0];

  // سكني أو تجاري: من الغرض من استخدام العقار، ثم من عنوان العقد
  const use = [val(/Property Usage/i), val(/Unit Usage|Usage/i), T.slice(0, 6).join(" ")].join(" ");
  out.usage = /تجار|Commercial|محل|مكتب|معرض|مستودع/i.test(use) ? "تجاري" : /سكن|Residential|عائل|افراد|أفراد/i.test(use) ? "سكني" : /عقد إيجار تجاري|Commercial Lease/i.test(all) ? "تجاري" : /سكني|Residential/i.test(all) ? "سكني" : null;
  out.details.property_usage = clean(val(/Property Usage/i));

  const party = (head) => {
    const i = idx(head); if (i < 0) return {};
    const end = Math.min(T.length, i + 10);
    const name = clean(val(/\bName\b/, i, end));
    const id = (val(/ID No\b/i, i, end) || "").match(/\d{7,10}/);
    const mob = (val(/Mobile No\b/i, i, end) || "").match(/\+?9665\d{8}|05\d{8}/);
    const nat = clean(val(/Nationality/i, i, end)) || null;
    return { name: name && name.length >= 3 ? name : null, national_id: id ? id[0] : null, phone: mob ? mob[0].replace(/^\+/, "") : null, nationality: nat };
  };
  out.lessor = party(/Lessor Data/i);
  out.tenant = party(/Tenant Data/i);

  // الوحدة والعقار
  const unitType = clean(val(/Unit Type/i)), unitNo = clean(val(/Unit No\b/i)), floor = clean(val(/Floor No\b/i)), area = clean(val(/Unit Area/i));
  const ai = idx(/National Address/i);
  const addrParts = ai >= 0 ? [T[ai - 1], T[ai + 1]].filter((x) => x && !/[A-Za-z]{4}/.test(x)).join("،").split(/[،,]/).map(clean).filter(Boolean) : [];
  const addr = addrParts.join("، ");
  const words = addrParts.filter((x) => !/^\d+$/.test(x));   // الشارع، الحي، المدينة (بدون أرقام المبنى والرمز البريدي)
  Object.assign(out.details, {
    unit_type: unitType || undefined, unit_no: unitNo || undefined, floor: floor || undefined, area: area || undefined,
    deed_no: (val(/Title Deed No/i) || "").match(/\d{6,14}/)?.[0], address: addr || undefined,
    property_type: clean(val(/Property Type/i)) || undefined,
  });
  out.unit_label = [unitNo && unitType && unitNo.includes(unitType) ? unitNo : [unitType, unitNo].filter(Boolean).join(" "), floor ? `الدور ${floor}` : "", words.slice(0, 2).join("، ")].filter(Boolean).join("، ") || null;

  // المبالغ
  out.annual_rent = nums(val(/Annual Rent\b/i) || "").find((n) => n >= 500) || null;
  out.deposit = nums(val(/Security Deposit/i) || T[idx(/Security Deposit/i) + 1] || "").find((n) => n > 0) || null;
  const total = nums(val(/Total Contract value/i) || "").find((n) => n > 0);
  if (total) out.details.total = total;
  const vatLine = val(/VAT|Value Added Tax/i);
  if (vatLine) { const v = nums(vatLine).find((n) => n > 0); if (v) out.details.vat = v; }
  const cyc = [val(/Rent payment cycle/i), all].join(" ");
  out.cycle = /نصف سنو|Semi/i.test(cyc) ? "semiannual" : /ربع سنو|Quarter/i.test(cyc) ? "quarterly" : /شهري|Monthly/i.test(cyc) ? "monthly" : /سنوي|سنوى|Annual|Yearly/i.test(val(/Rent payment cycle/i) || "") ? "annual" : null;

  // جدول الدفعات: رقم، تاريخ الاستحقاق، نهاية مهلة السداد، ... المبلغ
  const si = idx(/Rent Payments Schedule|جدول سداد/i);
  if (si >= 0) {
    const sched = [];
    for (let k = si + 1; k < Math.min(T.length, si + 120); k++) {
      if (/Obligations by Parties|التزامات الأطراف/i.test(T[k])) break;
      const d = gDates(T[k]);
      if (!d.length) continue;
      const a = nums(T[k]).filter((n) => n >= 100 && !(n >= 1400 && n <= 1500 && Number.isInteger(n))).pop();
      if (a) sched.push({ due_date: d[0], grace_until: d[1] && d[1] > d[0] ? d[1] : null, amount: a });
    }
    if (sched.length) out.schedule = sched.sort((a, b) => a.due_date.localeCompare(b.due_date));
  }
  if (!out.annual_rent && total && out.start_date && out.end_date) {
    const months = Math.max(1, Math.round((Date.parse(out.end_date) - Date.parse(out.start_date)) / (30.44 * 864e5)));
    out.annual_rent = Math.round((total * 12) / months);
  }
  // التجديد التلقائي ومهلة الإشعار
  const flat = all.replace(/\s+/g, "");
  const ren = flat.match(/تلقائيا?.{0,160}?\((\d{2,3})\)يوما/);
  out.details.notice_days = ren ? Number(ren[1]) : /تتجدد/.test(flat) ? 60 : undefined;
  out.auto_renew = /تتجددمدةعقدالإيجارتلقائي|يتجددالعقدتلقائي|تجدد[^.]{0,40}تلقائي|Auto(matic)?Renew/i.test(flat) && !/لايتجددتلقائي|لاتتجدد/.test(flat);

  const L = { ejar_no: "رقم العقد", usage: "سكني/تجاري", start_date: "البداية", end_date: "النهاية", cycle: "دورة السداد", annual_rent: "الإيجار السنوي", deposit: "التأمين", unit_label: "الوحدة" };
  out.found = Object.entries(L).filter(([k]) => out[k]).map(([, l]) => l);
  if (out.lessor.name) out.found.push("المؤجر"); if (out.tenant.name) out.found.push("المستأجر"); if (out.schedule) out.found.push(`جدول ${out.schedule.length} دفعات`);
  out.missing = Object.entries(L).filter(([k]) => !out[k]).map(([, l]) => l).concat(out.lessor.name ? [] : ["المؤجر"], out.tenant.name ? [] : ["المستأجر"]);
  out.details = Object.fromEntries(Object.entries(out.details).filter(([, v]) => v != null && v !== ""));
  return out;
}

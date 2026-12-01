// أدوات مشتركة لقوالب العقود
import { tafqeet } from "../tafqeet.js";
import { hijri, greg } from "../doc-receipt.js";

export const n = (k, label, def, extra = {}) => ({ k, label, type: "num", def, ...extra });
export const t = (k, label, def, extra = {}) => ({ k, label, type: "text", def, ...extra });
export const sel = (k, label, options, def, extra = {}) => ({ k, label, type: "select", options, def: def ?? options[0], ...extra });
export const area = (k, label, def = "", extra = {}) => ({ k, label, type: "area", def, ...extra });

/** المبلغ بالحروف بدون «فقط … لا غير» */
export const words = (x) => tafqeet(x).replace(/^فقط /, "").replace(/ لا غير$/, "");
export const money = (x) => (Number(x) ? Number(x).toLocaleString("en-US") : "");

/** تاريخ بعد عدد أيام: هجري وميلادي */
export function afterDays(iso, days) {
  if (!iso || !Number(days)) return "";
  const d = new Date(iso + "T12:00:00+03:00");
  d.setDate(d.getDate() + Number(days) - 1);
  const s = d.toISOString().slice(0, 10);
  return `${hijri(s)} هـ، الموافق ${greg(s)} م`;
}

export const SIGN_NOTE = "يُراجع من محامٍ سعودي مرخّص قبل أول توقيع.";

/** إضافة أيام أو أشهر لتاريخ بصيغة YYYY-MM-DD */
export function isoAddDays(iso, days) {
  if (!iso || !isFinite(Number(days))) return "";
  const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + Number(days)); return d.toISOString().slice(0, 10);
}
export function isoAddMonths(iso, months) {
  if (!iso || !Number(months)) return "";
  const d = new Date(iso + "T00:00:00Z"), day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + Number(months));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last)); return d.toISOString().slice(0, 10);
}

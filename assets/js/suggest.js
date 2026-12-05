// القوائم المحفوظة للحقول المكتوبة يدوياً
// أي حقل عليه data-sg="اسم القائمة" تظهر تحته قائمة بما كُتب فيه سابقاً (من أي مستخدم).
// القيمة الجديدة تُحفظ تلقائياً عند الضغط على زر الحفظ أو الإصدار، ويمكن حذف القيمة الخاطئة من القائمة.
// الحقول متعددة الأسطر (data-sg-lines) تعامل كل سطر كبند مستقل: الاقتراح للسطر الحالي، والحفظ لكل سطر.
import { store } from "./store.js";
import { esc, toast } from "./ui.js";

const MAX_SHOW = 60, STALE_MS = 60_000;
let cache = null, loadedAt = 0, loading = null;
let pop = null, cur = null, items = [], hi = -1, armed = null;

export const norm = (s) => String(s ?? "").replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي")
  .replace(/[٠-٩]/g, (c) => "٠١٢٣٤٥٦٧٨٩".indexOf(c)).replace(/\s+/g, " ").trim().toLowerCase();
const clean = (s) => String(s ?? "").replace(/^[\s\-–•*·]+/, "").replace(/\s+/g, " ").trim();
// لا نحفظ: القصير جداً، أو الأرقام والمبالغ والتواريخ فقط
const worth = (v) => v.length >= 2 && v.length <= 600 && !/^[\d\s.,٫٬\/\-+%٪:()]+$/.test(norm(v));

async function load(force = false) {
  if (cache && !force && Date.now() - loadedAt < STALE_MS) return cache;
  if (loading) return loading;
  loading = store.sg.list().then((rows) => {
    const m = new Map();
    // الأحدث أولاً
    for (const r of [...rows].reverse()) { if (!m.has(r.field)) m.set(r.field, []); m.get(r.field).push(r.value); }
    cache = m; loadedAt = Date.now(); return m;
  }).catch((x) => { console.warn("suggestions", x); cache ||= new Map(); return cache; }).finally(() => (loading = null));
  return loading;
}
const listOf = (field) => cache?.get(field) || [];
/** قيم قائمة محفوظة (لدمجها في قوائم موجودة أصلاً) */
export async function savedValues(field) { await load(); return [...listOf(field)]; }
export async function removeValue(field, v) { await store.sg.remove(field, v); if (cache) cache.set(field, listOf(field).filter((x) => x !== v)); }
const has = (field, v) => listOf(field).some((x) => norm(x) === norm(v));

/* ------------------------------------------------------------------ */
/* الحفظ                                                                */
/* ------------------------------------------------------------------ */
function valuesOf(el) {
  const v = el.value || "";
  return el.hasAttribute("data-sg-lines") ? v.split(/\r?\n/).map(clean).filter(Boolean) : [clean(v)].filter(Boolean);
}
export async function commit(root) {
  const els = [...(root?.querySelectorAll?.("[data-sg]") || [])].filter((el) => !el.matches(":disabled") && !el.closest("[hidden]"));
  if (!els.length) return;
  await load();
  for (const el of els) {
    const field = el.dataset.sg;
    for (const v of valuesOf(el)) {
      if (!worth(v) || has(field, v)) continue;
      const L = cache.get(field) || []; L.unshift(v); cache.set(field, L);
      store.sg.add(field, v).catch((x) => console.warn("suggestion add", x));
    }
  }
}

/* ------------------------------------------------------------------ */
/* القائمة المنسدلة                                                      */
/* ------------------------------------------------------------------ */
function lineInfo(el) {
  const v = el.value, p = el.selectionStart ?? v.length;
  const s = v.lastIndexOf("\n", p - 1) + 1, e = v.indexOf("\n", p);
  return { s, e: e < 0 ? v.length : e, text: v.slice(s, e < 0 ? v.length : e) };
}
function query(el) { return el.hasAttribute("data-sg-lines") ? lineInfo(el).text : el.value; }

function ensurePop() {
  if (!pop) {
    pop = document.createElement("div");
    pop.className = "sg-pop"; pop.setAttribute("role", "listbox");
    pop.addEventListener("mousedown", (e) => e.preventDefault()); // يبقى التركيز في الحقل
    pop.addEventListener("click", onPopClick);
  }
  const host = cur.closest("dialog[open]") || document.body;
  if (pop.parentNode !== host) host.appendChild(pop);
  return pop;
}
function place() {
  if (!pop || !cur) return;
  const r = cur.getBoundingClientRect(), below = innerHeight - r.bottom, up = below < 220 && r.top > below;
  Object.assign(pop.style, { width: `${Math.max(r.width, 220)}px`, right: `${Math.max(8, innerWidth - r.right)}px`, left: "auto",
    top: up ? "auto" : `${r.bottom + 4}px`, bottom: up ? `${innerHeight - r.top + 4}px` : "auto", maxHeight: `${Math.min(280, (up ? r.top : below) - 16)}px` });
}
function close() { if (pop) pop.hidden = true; items = []; hi = -1; armed = null; }

function render() {
  if (!cur) return close();
  const field = cur.dataset.sg, lines = cur.hasAttribute("data-sg-lines"), q = norm(clean(query(cur)));
  const used = lines ? new Set(valuesOf(cur).map(norm)) : new Set();
  items = listOf(field).filter((v) => { const n = norm(v); return n !== q && !used.has(n) && (!q || n.includes(q)); }).slice(0, MAX_SHOW);
  if (!items.length) return close();
  if (hi >= items.length) hi = -1;
  const p = ensurePop();
  p.innerHTML = `<div class="sg-h">${lines ? "بنود محفوظة: اختر لإضافتها" : "من القائمة المحفوظة"}</div>` + items.map((v, i) =>
    `<div class="sg-i${i === hi ? " on" : ""}" role="option" data-i="${i}"><span class="sg-t">${esc(v)}</span><button type="button" class="sg-x${armed === v ? " arm" : ""}" data-del="${i}" title="حذف من القائمة">${armed === v ? "حذف؟" : "×"}</button></div>`).join("");
  p.hidden = false; place();
  p.querySelector(".sg-i.on")?.scrollIntoView({ block: "nearest" });
}

function choose(i) {
  const v = items[i]; if (v == null || !cur) return;
  if (cur.hasAttribute("data-sg-lines")) {
    const { s, e } = lineInfo(cur), val = cur.value;
    cur.value = val.slice(0, s) + v + val.slice(e);
    const pos = s + v.length; cur.setSelectionRange(pos, pos);
  } else cur.value = v;
  cur.dispatchEvent(new Event("input", { bubbles: true }));
  cur.dispatchEvent(new Event("change", { bubbles: true }));
  close();
}

async function remove(i) {
  const v = items[i], field = cur?.dataset.sg; if (v == null) return;
  if (armed !== v) { armed = v; return render(); }
  armed = null;
  try {
    await removeValue(field, v);
    toast("حُذفت من القائمة");
  } catch (x) { toast("تعذر الحذف من القائمة", true); console.warn(x); }
  render();
}

function onPopClick(e) {
  const d = e.target.closest("[data-del]");
  if (d) { e.stopPropagation(); return remove(+d.dataset.del); }
  const it = e.target.closest("[data-i]"); if (it) choose(+it.dataset.i);
}

async function open(el) {
  if (el.hasAttribute("data-sg-nopop")) return; // يُحفظ فقط، والقائمة معروضة في مكان آخر
  cur = el; hi = -1; armed = null;
  await load();
  if (cur === el && document.activeElement === el) render();
}

export function initSuggest() {
  document.addEventListener("focusin", (e) => { const el = e.target.closest?.("[data-sg]"); if (el) open(el); });
  document.addEventListener("focusout", (e) => { if (e.target === cur) setTimeout(() => { if (document.activeElement !== cur) { close(); cur = null; } }, 120); });
  document.addEventListener("input", (e) => { if (e.target === cur) { hi = -1; armed = null; render(); } });
  document.addEventListener("click", (e) => {
    if (e.target === cur && cur.hasAttribute("data-sg-lines")) { hi = -1; render(); } // تغيّر السطر الحالي
    // زر حفظ أو إصدار (ليس رجوع أو إغلاق): تُحفظ القيم الجديدة في القوائم
    const b = e.target.closest?.("button");
    if (!b || b.closest(".sg-pop") || b.hasAttribute("data-close") || b.classList.contains("sec") || b.disabled) return;
    if (b.type !== "submit" && !b.classList.contains("btn")) return;
    const root = b.closest("dialog") || b.closest("form") || document.getElementById("view");
    commit(root);
  }, true);
  document.addEventListener("submit", (e) => commit(e.target.closest("dialog") || e.target), true);
  document.addEventListener("keydown", (e) => {
    if (e.target !== cur) return;
    const vis = pop && !pop.hidden && items.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!vis) { if (e.key === "ArrowDown" && !cur.hasAttribute("data-sg-lines")) { render(); e.preventDefault(); } return; }
      e.preventDefault(); hi = (hi + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length; render();
    } else if (e.key === "Enter" && vis && hi >= 0) { e.preventDefault(); choose(hi); }
    else if (e.key === "Escape" && vis) { e.preventDefault(); e.stopPropagation(); close(); }
  }, true);
  addEventListener("resize", place);
  document.addEventListener("scroll", (e) => { if (pop && !pop.hidden && !pop.contains(e.target)) place(); }, true);
}

import { DEMO } from "./config.js";
import { greg } from "./doc-receipt.js";
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const view = $("#view"), dlg = $("#dlg");

/* ------------------------------------------------------------------ */
/* أيقونات خطية بسيطة                                                   */
/* ------------------------------------------------------------------ */
export const I = {
  home: '<path d="M3 10.5L12 4l9 6.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  rcv: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  pay: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 10h6"/>',
  inv: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h6"/>',
  ctr: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 11h7M9 15h4"/><path d="M14 19l2-2 1.5 1.5"/>',
  stm: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  com: '<circle cx="12" cy="12" r="9"/><path d="M15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .9-3 2s1.3 1.7 3 2 3 .9 3 2-1.3 2-3 2c-1.4 0-2.5-.5-3-1.5M12 6.5v11"/>',
  staff: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.8c1.6.9 2.6 2.6 3 5.2"/>',
  acc: '<rect x="4" y="10" width="16" height="11" rx="1.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  key: '<circle cx="8" cy="15" r="4.5"/><path d="M11.2 11.8L20 3M16.5 6.5l2.5 2.5M14 9l2 2"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  dl: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6"/>',
};
export const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[n]}</svg>`;

/* ------------------------------------------------------------------ */
/* أدوات واجهة                                                          */
/* ------------------------------------------------------------------ */
export function toast(text, err = false) {
  document.querySelectorAll(".toast").forEach((x) => x.remove());
  const t = Object.assign(document.createElement("div"), { className: "toast" + (err ? " err" : ""), textContent: text });
  t.setAttribute("role", "status");
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 4200);
}
export function modal(html, onMount) {
  dlg.innerHTML = html;
  dlg.showModal();
  $$("[data-close]", dlg).forEach((b) => b.addEventListener("click", () => dlg.close()));
  onMount?.(dlg);
}
export function busy(btn, on, label) {
  btn.disabled = on;
  if (on) { btn.dataset.l = btn.innerHTML; btn.innerHTML = '<span class="spinner"></span>' + (label ? ` ${label}` : ""); }
  else if (btn.dataset.l) btn.innerHTML = btn.dataset.l;
}
export const errText = (x) => x?.message && x.message !== x.code ? x.message : "تعذر تنفيذ العملية. حاول مرة أخرى.";
export function genPassword() {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz", D = "23456789";
  const r = (s) => s[crypto.getRandomValues(new Uint32Array(1))[0] % s.length];
  let p = ""; for (let i = 0; i < 8; i++) p += r(A);
  return p.slice(0, 4) + r(D) + r(D) + p.slice(4) + r(D);
}
export const fmtDate = (iso) => (iso ? greg(String(iso).slice(0, 10)) : "");
export const fmtDT = (iso) => (iso ? new Intl.DateTimeFormat("ar-SA-u-nu-latn-ca-gregory", { timeZone: "Asia/Riyadh", dateStyle: "short", timeStyle: "short" }).format(new Date(iso)) : "—");

export function setHead(title, crumb = "", actions = "", sub = "") {
  $("#title").textContent = title; $("#crumb").textContent = crumb; $("#barActions").innerHTML = actions;
  const s = $("#sub"); if (s) { s.textContent = sub; s.hidden = !sub; }
  document.title = `${title} | هجف العقارية`;
}

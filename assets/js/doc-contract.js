// محرك العقود والنماذج: يملأ القالب ويقسّمه على صفحات A4 بترويسة وتذييل
import { COMPANY, CONFIG } from "./config.js";
import { hijri, greg, verifyUrl } from "./doc-receipt.js";
import { docHeader } from "./doc-statement.js";
import { draftMark } from "./draft-mark.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];
const PX = 3.7795; // بكسل لكل مليمتر

export function matches(when, v) {
  if (!when) return true;
  return Object.entries(when).every(([k, want]) => (Array.isArray(want) ? want.includes(v[k]) : v[k] === want));
}

export function values(tpl, doc) {
  const v = {};
  for (const g of tpl.groups) for (const f of g.fields) v[f.k] = doc.data?.[f.k] ?? f.def ?? "";
  const date = doc.issue_date;
  Object.assign(v, {
    contract_no: doc.ref_no || `HJF-${tpl.prefix}-____-____`,
    contract_day: date ? DAYS[new Date(date + "T12:00:00+03:00").getDay()] : "",
    contract_date_h: hijri(date), contract_date_g: greg(date),
    hjf_national_address: COMPANY.nationalAddress, hjf_po_box: COMPANY.poBox, hjf_postal_code: COMPANY.postalCode,
    hjf_phone: COMPANY.phone, hjf_email: COMPANY.email, pages_count: "{PN}", __date: date || "",
  });
  Object.assign(v, tpl.compute?.(v) || {});
  return v;
}

function fill(text, v, draft, depth = 0) {
  return esc(text)
    .replace(/\{\{([a-z_0-9]+)\}\}/g, (_, k) => {
      const x = v[k];
      if (x === undefined || x === null || String(x).trim() === "") return k.startsWith("n_") || k === "notes" ? "—" : `<span class="blank">${draft ? "…………" : "………………"}</span>`;
      // قيمة محسوبة فيها حقول: تُملأ هي أيضاً
      if (depth < 2 && typeof x === "string" && x.includes("{{")) return fill(x, v, draft, depth + 1);
      // البنود المحسوبة الطويلة تظهر نصاً عادياً لا كحقل معبّأ
      if (String(x).length > 80) return esc(x);
      return `<span class="fv">${esc(x)}</span>`;
    })
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
}

// يحوّل القالب إلى عناصر صغيرة قابلة للتقسيم بين الصفحات
const SIG_HEADS = ["التوقيعات", "الإقرار"];

// الشروط الإضافية: كل سطر بند فرعي، وتُدرج قبل التوقيعات وتختفي إذا كانت فارغة
function extraPieces(tpl, v, draft) {
  const lines = String(v.extra_terms || "").split(/\r?\n/).map((s) => s.replace(/^\s*(?:[-•*]|\d+[.)-])\s*/, "").trim()).filter(Boolean);
  if (!lines.length) return [];
  let last = 0;
  for (const b of tpl.blocks) {
    const m = b.t === "h" && matches(b.when, v) && /البند\s*\((\d+)\)/.exec(b.x);
    if (m) last = Math.max(last, +m[1]);
  }
  const h = document.createElement("div");
  h.className = "c-h"; h.dataset.keep = "1";
  h.textContent = last ? `البند (${last + 1}): شروط إضافية` : "شروط إضافية";
  const out = [h];
  const intro = document.createElement("div");
  intro.className = "c-p";
  intro.textContent = `اتفق الطرفان إضافةً إلى ما ورد في هذا ${tpl.kind === "form" ? "المحضر" : "العقد"} على ما يلي، وتُعدّ هذه الشروط جزءاً لا يتجزأ منه:`;
  out.push(intro);
  lines.forEach((t, i) => {
    const li = document.createElement("div");
    li.className = "c-li";
    li.innerHTML = `<span class="n">${i + 1}.</span><span>${fill(t, v, draft)}</span>`;
    out.push(li);
  });
  return out;
}

function pieces(tpl, v, draft) {
  const out = [];
  let olN = 0, extraDone = false;
  const extra = extraPieces(tpl, v, draft);
  for (const b of tpl.blocks) {
    if (!matches(b.when, v)) continue;
    if (!extraDone && b.t === "h" && (b.sig || SIG_HEADS.includes(b.x))) { out.push(...extra); extraDone = true; }
    const el = document.createElement("div");
    if (b.t === "h") { el.className = "c-h"; el.innerHTML = fill(b.x, v, draft); el.dataset.keep = "1"; out.push(el); olN = 0; continue; }
    if (b.t === "p") { el.className = "c-p"; el.innerHTML = fill(b.x, v, draft); if (b.keep) el.dataset.keep = "1"; out.push(el); continue; }
    if (b.t === "ol" || b.t === "ul") {
      // البند قد يكون نصاً، أو {x, when, sub:[...]} لبند مشروط أو بنقاط فرعية
      b.i.forEach((it) => {
        const o = typeof it === "string" ? { x: it } : it;
        if (!matches(o.when, v)) return;
        const li = document.createElement("div");
        li.className = "c-li";
        li.innerHTML = `<span class="n">${b.t === "ol" ? ++olN + "." : "•"}</span><span>${fill(o.x, v, draft)}</span>`;
        out.push(li);
        (o.sub || []).forEach((su) => {
          const so = typeof su === "string" ? { x: su } : su;
          if (!matches(so.when, v)) return;
          const sl = document.createElement("div");
          sl.className = "c-li sub";
          sl.innerHTML = `<span class="n">–</span><span>${fill(so.x, v, draft)}</span>`;
          out.push(sl);
        });
      });
      continue;
    }
    if (b.t === "lines") {
      // جدول من خانة نصية: كل سطر صف، والأعمدة مفصولة بفاصلة؛ وإن كانت فارغة تُطبع صفوف فارغة للتعبئة اليدوية
      const lines = String(v[b.k] || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const rows = lines.length
        ? lines.map((l) => { const c = b.cols.length > 1 ? l.split(/\s*[،,]\s*/) : [l]; const r = c.slice(0, b.cols.length - 1); r.push(c.slice(b.cols.length - 1).join("، ")); while (r.length < b.cols.length) r.push(""); return r; })
        : Array.from({ length: b.blank || 3 }, () => b.cols.map(() => ""));
      el.className = "c-tbl";
      el.innerHTML = `<table><tr><th>م</th>${b.cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr>${rows.map((r, i) => `<tr><td>${i + 1}</td>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</table>`;
      out.push(el);
      continue;
    }
    if (b.t === "img") {
      // صورة (مثل كروكي الصك) بارتفاع ثابت حتى يُحسب تقسيم الصفحات قبل تحميلها
      if (!b.src) continue;
      el.className = "c-img";
      el.style.cssText = `height:${(b.h || 60) + (b.cap ? 5 : 0)}mm;margin:1mm 0 3mm;text-align:center`;
      el.innerHTML = `<img src="${esc(b.src)}" alt="" style="height:${b.h || 60}mm;max-width:100%;object-fit:contain;border:0.15mm solid #D9C8B6;background:#fff">${b.cap ? `<div style="font-size:2.9mm;color:#7A6A6C;margin-top:1mm">${esc(b.cap)}</div>` : ""}`;
      out.push(el);
      continue;
    }
    if (b.t === "tbl") {
      el.className = "c-tbl";
      const rows = b.r.filter((r) => Array.isArray(r) || matches(r.when, v)).map((r) => (Array.isArray(r) ? r : r.c));
      el.innerHTML = `<table>${rows.map((r, i) => `<tr>${r.map((c) => (i === 0 && b.head !== false ? `<th>${fill(c, v, draft)}</th>` : `<td>${fill(c, v, draft)}</td>`)).join("")}</tr>`).join("")}</table>`;
      out.push(el);
    }
  }
  if (!extraDone) out.push(...extra);
  return out;
}

function qr(text) {
  const q = window.qrcode(0, "M"); q.addData(text); q.make();
  return q.createSvgTag({ cellSize: 2, margin: 0, scalable: true });
}

function shell(tpl, doc, v, first, opt) {
  const page = document.createElement("div");
  page.className = "doc a4p contract";
  page.setAttribute("dir", "rtl");
  page.innerHTML = `${docHeader(opt.base)}
    ${opt.draft ? draftMark(opt.draft) : ""}
    ${doc.status === "void" ? '<div class="void"><span>ملغى</span></div>' : ""}
    ${first && tpl.bismillah ? '<div class="c-bsm">بسم الله الرحمن الرحيم</div>' : ""}
    ${first ? `<div class="c-title"><h1>${esc(tpl.title)}</h1><small>${tpl.en}</small>
      <div class="c-meta"><span>${tpl.refLabel || `رقم ${tpl.kind === "form" ? "النموذج" : "العقد"}`}: <b class="ltr">${esc(v.contract_no)}</b></span><span>التاريخ: <b class="ltr">${v.contract_date_h}</b> هـ · <b class="ltr">${v.contract_date_g}</b> م</span>${v.contract_city ? `<span>المدينة: <b>${esc(v.contract_city)}</b></span>` : ""}</div></div>` : ""}
    <div class="c-body"></div>
    <footer class="c-ft${tpl.initials && !tpl.initials.length ? " noini" : ""}">
      ${(tpl.initials || ["الطرف الأول", "الطرف الثاني"]).map((x, i) => { const g = opt.sigs?.[i ? "party" : "hjf"]; return `<div class="ini${g ? " signed" : ""}"><span>${x}</span>${g ? `<img src="${g.img}" alt="">` : "توقيع وختم"}</div>`; }).join("")}
      <div class="c-ref"><b class="ltr">${esc(v.contract_no)}</b><span>صفحة <i class="pg"></i> من <i class="pn"></i></span></div>
      <div class="c-qr">${doc.ref_no && doc.verify_code ? qr(verifyUrl(doc.ref_no, doc.verify_code)) : ""}</div>
    </footer>
    <div class="micro"><span>${tpl.micro || "صدر إلكترونياً من نظام هجف العقارية، ويُعتد بالنسخة الموقّعة من الطرفين"}</span><span class="ltr">${COMPANY.web} · ${COMPANY.phone}${doc.verify_code ? " · " + doc.verify_code.toUpperCase() : ""}</span></div>`;
  return page;
}

/** صفحة شهادة التوقيع الإلكتروني: من وقّع ومتى وكيف، وبصمة المحتوى */
function certPiece(tpl, doc, S) {
  const c = S.cert, el = document.createElement("div");
  el.className = "c-cert"; el.dataset.brk = "1";
  const at = (iso) => { if (!iso) return "—"; const d = new Date(iso), z = { timeZone: "Asia/Riyadh" };
    return `${new Intl.DateTimeFormat("en-CA", z).format(d).replace(/-/g, "/")} ${new Intl.DateTimeFormat("en-GB", { ...z, hour: "2-digit", minute: "2-digit", hour12: false }).format(d)} (KSA)`; };
  el.innerHTML = `<div class="c-h">شهادة التوقيع الإلكتروني</div>
    <p class="c-p">وُقّع هذا ${tpl.kind === "form" ? "المحضر" : "العقد"} إلكترونياً من الطرفين عبر نظام شركة هجف العقارية، ويُعد التوقيع الإلكتروني حجة على صاحبه ومنتجاً لآثاره النظامية كالتوقيع الخطي وفق نظام التعاملات الإلكترونية الصادر بالمرسوم الملكي رقم (م/18) وتاريخ 8/3/1428هـ.</p>
    <div class="c-tbl"><table>
      <tr><th style="width:38mm">المستند</th><td><b class="ltr">${esc(doc.ref_no)}</b> · ${esc(tpl.title)}</td></tr>
      <tr><th>بصمة المحتوى (SHA-256)</th><td class="ltr" style="font-size:2.6mm;word-break:break-all">${esc(c.doc_sha256 || "—")}</td></tr>
    </table></div>
    <div class="cert-sigs">
      <div><h4>الطرف الأول: شركة هجف العقارية</h4><img src="${S.hjf.img}" alt=""><dl><dt>الموقّع</dt><dd>${esc(S.hjf.name)}</dd><dt>وقت التوقيع</dt><dd class="ltr">${at(c.created_at)}</dd></dl></div>
      <div><h4>الطرف الثاني: ${esc(c.party_name)}</h4><img src="${S.party.img}" alt=""><dl><dt>الاسم كما كتبه</dt><dd>${esc(S.party.name)}</dd><dt>آخر ٤ أرقام من الهوية</dt><dd class="ltr">${esc(c.signer_id_last4)}</dd>
        ${c.party_phone ? `<dt>أُرسل الرابط إلى</dt><dd class="ltr">${esc(c.party_phone)}</dd>` : ""}<dt>وقت التوقيع</dt><dd class="ltr">${at(c.signed_at)}</dd><dt>عنوان IP</dt><dd class="ltr">${esc(c.ip || "—")}</dd>
        <dt>الجهاز</dt><dd class="ltr" style="font-size:2.2mm">${esc((c.ua || "—").slice(0, 140))}</dd></dl></div>
    </div>
    <p class="c-p" style="font-size:2.8mm;color:#6b5a4e">أقرّ الطرف الثاني قبل التوقيع بأنه اطّلع على كامل ${tpl.kind === "form" ? "المحضر" : "العقد"} ووافق على جميع بنوده، وأن توقيعه الإلكتروني ملزم له. ويمكن التحقق من المستند بمسح رمز QR أسفل الصفحة.</p>`;
  return el;
}

/** يعيد مصفوفة صفحات جاهزة (عناصر DOM) */
export async function renderContract(tpl, doc, opt = {}) {
  const v = values(tpl, doc);
  const items = pieces(tpl, v, opt.draft);
  if (opt.sigs?.cert) items.push(certPiece(tpl, doc, opt.sigs));
  // ختم الشركة: في خانة هجف من صف "الختم"، أو تحت عمود "الختم" في جداول الاعتماد (لا يُختم المسودّة)
  if (!opt.draft && opt.stamp !== false) {
    const stamp = `<img class="c-stamp" style="width:24mm;height:24mm;object-fit:contain;display:block;margin:0.5mm auto;mix-blend-mode:multiply" src="${opt.base ?? "assets/"}img/stamp.png" alt="ختم الشركة">`;
    items.forEach((el) => el.querySelectorAll?.("table").forEach((tb) => {
      const rows = [...tb.querySelectorAll("tr")];
      rows.forEach((tr) => { const c = tr.children; if (c.length >= 3 && /^الختم$/.test(c[0].textContent.trim())) c[1].innerHTML = stamp; });
      const head = rows[0] ? [...rows[0].children] : [];
      const col = head.findIndex((x) => /^الختم$/.test(x.textContent.trim()));
      if (col > 0 || (col === 0 && head.length > 1)) rows.slice(1).forEach((tr) => { if (tr.children[col]) tr.children[col].innerHTML = stamp; });
    }));
  }
  // صور التوقيع في صف "التوقيع" من جدول التوقيعات
  if (opt.sigs) items.forEach((el) => el.querySelectorAll?.("tr").forEach((tr) => {
    const c = tr.children;
    if (c.length >= 3 && /^التوقيع$/.test(c[0].textContent.trim()))
      [["hjf", 1], ["party", 2]].forEach(([k, i]) => { if (opt.sigs[k]) c[i].innerHTML = `<img class="c-sigimg" src="${opt.sigs[k].img}" alt="">`; });
  }));
  const host = document.createElement("div");
  host.style.cssText = "position:fixed;left:-10000px;top:0;visibility:hidden";
  document.body.appendChild(host);
  await document.fonts.ready;
  const pages = [];
  let page, body, limit;
  const newPage = () => {
    page = shell(tpl, doc, v, pages.length === 0, opt);
    host.appendChild(page);
    body = page.querySelector(".c-body");
    const ft = page.querySelector(".c-ft").getBoundingClientRect().top;
    limit = ft - 4 * PX;
    pages.push(page);
  };
  newPage();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.dataset.brk && body.children.length) newPage();
    body.appendChild(it);
    let over = it.getBoundingClientRect().bottom > limit;
    // لا يبقى عنوان بند وحيداً أسفل الصفحة
    if (!over && it.dataset.keep && items[i + 1]) {
      body.appendChild(items[i + 1]);
      over = items[i + 1].getBoundingClientRect().bottom > limit;
      items[i + 1].remove();
    }
    if (over && body.children.length > 1) { it.remove(); newPage(); body.appendChild(it); }
  }
  pages.forEach((p, i) => { p.querySelector(".pg").textContent = i + 1; p.querySelector(".pn").textContent = pages.length; });
  // عدد الصفحات داخل النص
  pages.forEach((p) => p.querySelectorAll(".fv").forEach((s) => { if (s.textContent === "{PN}") s.textContent = pages.length; }));
  host.remove();
  return pages;
}

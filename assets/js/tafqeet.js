// تفقيط المبالغ بالعربية: 1250.5 -> "ألف ومائتان وخمسون ريالاً وخمسون هللة"
const M = { // مذكر (ريال، ألف، مليون)
  ones: ["", "واحد", "اثنان", "ثلاثة", "أربعة", "خمسة", "ستة", "سبعة", "ثمانية", "تسعة", "عشرة"],
  teens: ["عشرة", "أحد عشر", "اثنا عشر", "ثلاثة عشر", "أربعة عشر", "خمسة عشر", "ستة عشر", "سبعة عشر", "ثمانية عشر", "تسعة عشر"],
};
const F = { // مؤنث (هللة)
  ones: ["", "واحدة", "اثنتان", "ثلاث", "أربع", "خمس", "ست", "سبع", "ثماني", "تسع", "عشر"],
  teens: ["عشر", "إحدى عشرة", "اثنتا عشرة", "ثلاث عشرة", "أربع عشرة", "خمس عشرة", "ست عشرة", "سبع عشرة", "ثماني عشرة", "تسع عشرة"],
};
const TENS = ["", "", "عشرون", "ثلاثون", "أربعون", "خمسون", "ستون", "سبعون", "ثمانون", "تسعون"];
const HUNDREDS = ["", "مائة", "مائتان", "ثلاثمائة", "أربعمائة", "خمسمائة", "ستمائة", "سبعمائة", "ثمانمائة", "تسعمائة"];

function below1000(n, g = M) {
  const h = Math.floor(n / 100), r = n % 100, parts = [];
  if (h) parts.push(HUNDREDS[h]);
  if (r) {
    if (r <= 10) parts.push(g.ones[r]);
    else if (r < 20) parts.push(g.teens[r - 10]);
    else {
      const o = r % 10, t = Math.floor(r / 10);
      parts.push(o ? `${g.ones[o]} و${TENS[t]}` : TENS[t]);
    }
  }
  return parts.join(" و");
}

// صيغة المعدود حسب العدد: [مفرد، مثنى، جمع 3-10، تمييز منصوب 11-99]
function counted(n, forms, g = M, dropOne = true) {
  const [one, two, plural, acc] = forms;
  if (n === 1) return dropOne ? one : (g === F ? `${one} واحدة` : `${one} واحد`);
  if (n === 2) return two;
  const r = n % 100;
  const words = below1000Big(n, g);
  if (r >= 3 && r <= 10) return `${words} ${plural}`;
  if (r >= 11) return `${words} ${acc}`;
  return `${words} ${one}`; // 100، 200، 1000، 101 ...
}

const GROUPS = [
  null,
  ["ألف", "ألفان", "آلاف", "ألفاً"],
  ["مليون", "مليونان", "ملايين", "مليوناً"],
  ["مليار", "ملياران", "مليارات", "ملياراً"],
];

function below1000Big(n, g = M) {
  if (n < 1000) return below1000(n, g);
  const chunks = [];
  let i = 0, x = n;
  while (x > 0) { chunks.push(x % 1000); x = Math.floor(x / 1000); i++; }
  const parts = [];
  for (let k = chunks.length - 1; k >= 0; k--) {
    const c = chunks[k];
    if (!c) continue;
    if (k === 0) parts.push(below1000(c, g));
    else if (c === 1) parts.push(GROUPS[k][0]);
    else if (c === 2) parts.push(GROUPS[k][1]);
    else {
      const r = c % 100;
      const form = r >= 3 && r <= 10 ? GROUPS[k][2] : r >= 11 ? GROUPS[k][3] : GROUPS[k][0];
      parts.push(`${below1000(c)} ${form}`);
    }
  }
  return parts.join(" و");
}

export function tafqeet(amount) {
  const v = Math.round(Number(amount) * 100);
  if (!isFinite(v) || v <= 0) return "";
  const riyals = Math.floor(v / 100), halalas = v % 100;
  const out = [];
  if (riyals) out.push(counted(riyals, ["ريال", "ريالان", "ريالات", "ريالاً"], M, false));
  if (halalas) out.push(counted(halalas, ["هللة", "هللتان", "هللات", "هللة"], F, false));
  // الإضافة: مائتان ريال -> مائتا ريال، ألفان ريال -> ألفا ريال
  const txt = out.join(" و")
    .replace(/(مائت|ألف|مليون|مليار)ان (ألف|مليون|مليار|ريال|هللة)/g, "$1ا $2")
    .replace(/(ألف|مليون|مليار)اً (ريال|هللة)/g, "$1 $2");
  return `فقط ${txt} لا غير`;
}

export const sar = (n) =>
  Number(n || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

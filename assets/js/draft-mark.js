// علامة المسودة: شريط أحمر أعلى وأسفل كل صفحة، وكلمة "مسودة" كبيرة فوق المحتوى، وتكرار خفيف في الخلفية
export const DRAFT_NOTE = "مسودة للمراجعة فقط · غير معتمدة ولا يُعتد بها نظامياً ولا يترتب عليها أي التزام";
export function draftMark(kind) {
  // المعاينة أثناء التعبئة: علامة خفيفة لا تحجب القراءة
  if (kind === "preview") return `<div class="draft soft"><span>مسودة</span></div>`;
  return `<div class="draft"><div class="wmk">${"<b>مسودة</b>".repeat(40)}</div><div class="big">مسودة · غير معتمدة</div><div class="dbar dtop">${DRAFT_NOTE}</div><div class="dbar db2">${DRAFT_NOTE}</div></div>`;
}

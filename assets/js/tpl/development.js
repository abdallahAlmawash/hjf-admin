// عقد تطوير عقاري مع مالك أرض
import { BLOCKS } from "./development-blocks.js";
import { tafqeet, sar } from "../tafqeet.js";

const MODELS = { "أ": "النموذج (أ): المشاركة بحصص عينية من الوحدات", "ب": "النموذج (ب): المشاركة في صافي إيرادات البيع", "ج": "النموذج (ج): التطوير مقابل أتعاب", "د": "النموذج (د): شراء الأرض بقيمة محددة" };
const n = (k, label, def, extra = {}) => ({ k, label, type: "num", def, ...extra });
const t = (k, label, def, extra = {}) => ({ k, label, type: "text", def, ...extra });

export default {
  id: "development",
  title: "عقد تطوير عقاري",
  en: "REAL ESTATE DEVELOPMENT AGREEMENT",
  prefix: "DEV",
  partyKey: "owner_name",
  note: "يُراجع من محامٍ سعودي مرخّص قبل أول توقيع.",
  blocks: BLOCKS,
  groups: [
    { title: "التوقيع", fields: [
      t("contract_city", "مدينة التوقيع", "الرياض"),
      { k: "calendar_type", label: "التقويم المعتمد للمدد", type: "select", options: ["الميلادي", "الهجري"], def: "الميلادي" },
      t("hjf_rep_name", "ممثل هجف الموقّع", ""), t("hjf_rep_title", "صفته", "المدير العام"),
    ] },
    { title: "المالك", fields: [
      t("owner_name", "اسم المالك (فرد أو منشأة)", "", { req: true }),
      { k: "owner_id_type", label: "نوع الوثيقة", type: "select", options: ["هوية وطنية", "إقامة", "سجل تجاري"], def: "هوية وطنية" },
      t("owner_id_no", "رقم الوثيقة", "", { ltr: true, req: true }), t("owner_nationality", "الجنسية", "سعودي"),
      t("owner_phone", "الجوال", "", { ltr: true }), t("owner_email", "البريد الإلكتروني", "", { ltr: true }),
      t("owner_national_address", "العنوان الوطني", "", { ltr: true }),
      t("owner_rep_name", "ممثل المالك في التوقيع", "نفسه"), t("owner_rep_capacity", "صفة الممثل", "أصالة عن نفسه"), t("owner_rep_doc", "وثيقة التفويض (إن وُجد)", "لا يوجد"),
    ] },
    { title: "الأرض", fields: [
      t("deed_no", "رقم الصك", "", { ltr: true, req: true }), { k: "deed_date", label: "تاريخ الصك (هجري)", type: "text", def: "", ltr: true, ph: "1445/02/14" },
      t("deed_source", "جهة الإصدار", "السجل العقاري"), t("plot_no", "رقم القطعة", "", { ltr: true }), t("plan_no", "رقم المخطط", "", { ltr: true }),
      t("district", "الحي", ""), t("city", "المدينة", "الرياض"), n("land_area", "المساحة (م²)", ""),
      { k: "land_boundaries", label: "الحدود والأطوال", type: "area", def: "حسب الصك المرفق في الملحق (1)" },
      { k: "land_use", label: "الاستخدام النظامي", type: "select", options: ["سكني", "تجاري", "سكني تجاري"], def: "سكني" },
      t("opt_existing_encumbrances", "رهون أو إيجارات قائمة", "لا يوجد"),
    ] },
    { title: "المشروع", fields: [
      t("project_name", "اسم المشروع", ""), { k: "project_description", label: "وصف المشروع", type: "area", def: "" },
      n("units_count", "عدد الوحدات", ""), t("units_type", "نوع الوحدات", "شقق سكنية"),
      { k: "opt_offplan", label: "بيع على الخارطة (وافي)", type: "select", options: ["لا", "نعم"], def: "لا" },
      t("opt_developer_reg_no", "رقم قيد هجف في سجل المطوّرين", "", { ltr: true, when: { opt_offplan: "نعم" } }),
      n("offplan_execution_period", "مدة التنفيذ من ترخيص الهيئة (شهر)", 24, { when: { opt_offplan: "نعم" } }),
    ] },
    { title: "نموذج العوض", fields: [
      { k: "dev_model", label: "النموذج", type: "select", options: Object.keys(MODELS), labels: MODELS, def: "أ" },
      n("owner_share_pct", "نسبة المالك ٪", 40, { when: { dev_model: ["أ", "ب"] } }), n("developer_share_pct", "نسبة المطوّر ٪", 60, { when: { dev_model: ["أ", "ب"] } }),
      { k: "share_basis", label: "أساس القسمة", type: "select", options: ["المساحة البيعية", "القيمة السوقية المقيّمة"], def: "المساحة البيعية", when: { dev_model: "أ" } },
      n("land_value", "قيمة الأرض المقيّمة (ر.س)", "", { when: { dev_model: "ب" }, money: true }), n("owner_min_return", "الحد الأدنى لحصة المالك (ر.س)", "", { when: { dev_model: "ب" }, money: true }),
      n("settlement_days", "مهلة التسوية النهائية (يوم)", 60, { when: { dev_model: "ب" } }),
      n("dev_fee_amount", "أتعاب التطوير (ر.س)", "", { when: { dev_model: "ج" }, money: true }), n("dev_fee_pct", "أو نسبة من التكاليف ٪", "", { when: { dev_model: "ج" } }),
      n("budget_tolerance_pct", "تجاوز الميزانية المسموح ٪", 5, { when: { dev_model: "ج" } }),
      n("land_price", "قيمة الأرض (ر.س)", "", { when: { dev_model: "د" }, money: true }), t("owner_iban", "آيبان المالك", "", { ltr: true, when: { dev_model: "د" } }), t("owner_bank", "بنك المالك", "", { when: { dev_model: "د" } }),
      { k: "opt_mortgage_allowed", label: "رهن الأرض للتمويل", type: "select", options: ["لا", "نعم"], def: "لا" },
      n("max_mortgage_amount", "سقف التمويل (ر.س)", "", { when: { opt_mortgage_allowed: "نعم" }, money: true }),
    ] },
    { title: "المدد والمهل", fields: [
      n("design_period", "التصاميم (شهر)", 3), n("permits_period", "التراخيص (شهر)", 4), n("construction_period", "التنفيذ (شهر)", 18), n("handover_period", "الفرز والتسليم (شهر)", 3),
      n("land_handover_days", "تسليم الأرض (يوم)", 15), n("poa_days", "إصدار الوكالة (يوم)", 30), n("platform_approval_days", "الموافقة على المنصات (يوم)", 5), n("deed_annotation_days", "التهميش على الصك (يوم)", 5),
      { k: "report_frequency", label: "دورية تقرير التقدم", type: "select", options: ["شهر", "شهرين", "ثلاثة أشهر"], def: "شهر" },
      n("subcontract_notice_days", "إخطار المالك بالمقاول (يوم)", 7), n("grace_period", "مهلة السماح للتأخير (يوم)", 90),
      t("delay_penalty", "غرامة التأخير", "0.5% من قيمة الأعمال المتأخرة عن كل شهر"), n("delay_penalty_cap", "سقف الغرامة ٪", 10), n("delay_notice_days", "مهلة الإخطار بالتأخير (يوم)", 15),
      n("defects_period", "ضمان العيوب (شهر)", 12), n("notarization_days", "مهلة التوثيق (يوم)", 30),
    ] },
    { title: "الضمانات والإخلال", fields: [
      { k: "guarantee_type", label: "نوع الضمان", type: "select", options: ["لا يوجد", "ضمان بنكي", "سند لأمر"], def: "لا يوجد" },
      n("guarantee_amount", "مبلغ الضمان (ر.س)", "", { money: true }),
      { k: "rett_payer", label: "من يدفع ضريبة التصرفات العقارية", type: "select", options: ["المطوّر", "المالك", "مناصفة"], def: "المطوّر" },
      n("cure_period", "مهلة معالجة الإخلال (يوم)", 30), n("start_deadline", "مهلة بدء التنفيذ (شهر)", 6), n("stoppage_days", "توقف الأعمال المبرر للفسخ (يوم)", 90), n("termination_value_pct", "نسبة قيمة الأعمال عند الفسخ ٪", 80),
      n("fm_notice_days", "إخطار القوة القاهرة (يوم)", 14), n("fm_max_days", "أقصى مدة للقوة القاهرة (يوم)", 180), n("hardship_days", "التفاوض في الظروف الطارئة (يوم)", 30),
      n("confidentiality_years", "مدة السرية (سنة)", 3), n("amicable_days", "مهلة الحل الودي (يوم)", 30),
      { k: "dispute_forum", label: "جهة نظر النزاع", type: "select", options: ["المحكمة المختصة في مدينة الرياض", "التحكيم وفق نظام التحكيم السعودي"], def: "المحكمة المختصة في مدينة الرياض" },
      n("arbitrators_count", "عدد المحكّمين", 3), n("copies_count", "عدد النسخ الأصلية", 2),
      t("witness_1", "الشاهد الأول (اختياري)", "________"), t("witness_2", "الشاهد الثاني (اختياري)", "________"),
    ] },
  ],
  // حقول تُحسب تلقائياً
  compute(v) {
    return {
      dev_model_label: MODELS[v.dev_model] || "",
      land_price: v.land_price ? sar(v.land_price).replace(".00", "") : v.land_price,
      land_price_words: v.land_price ? tafqeet(v.land_price).replace(/^فقط /, "").replace(/ لا غير$/, "") : "",
      mortgage_clause: v.opt_mortgage_allowed === "نعم"
        ? `يجوز رهن الأرض لصالح جهة تمويل مرخّصة لتمويل المشروع، بموافقة المالك الكتابية على مبلغ التمويل وشروطه، وبحد أقصى ${v.max_mortgage_amount ? sar(v.max_mortgage_amount).replace(".00", "") : "________"} ريال، ويلتزم المطوّر بسداده وفك الرهن قبل إفراغ حصة المالك.`
        : "لا يجوز رهن الأرض أو ترتيب أي حق عيني عليها لتمويل المشروع.",
      ...Object.fromEntries(["land_value", "owner_min_return", "dev_fee_amount", "min_total_budget", "guarantee_amount", "max_mortgage_amount"].filter((k) => v[k]).map((k) => [k, sar(v[k]).replace(".00", "")])),
    };
  },
};

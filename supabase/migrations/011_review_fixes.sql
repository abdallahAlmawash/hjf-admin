-- =====================================================================
-- 011: إصلاحات تقرير المراجعة (العاجلة) + المحذوفات + دفتر المدير المالي
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) الدفعات الجزئية: كل سند قبض يُسجَّل في جدول مستقل مربوط بالدفعة
--    والسند الواحد لا يُربط إلا بدفعة واحدة
-- ---------------------------------------------------------------------
alter table public.pm_installments add column if not exists paid_amount numeric(14,2) not null default 0;

create table if not exists public.pm_inst_payments (
  id uuid primary key default gen_random_uuid(),
  installment_id uuid not null references public.pm_installments(id) on delete cascade,
  receipt_ref text not null unique,
  amount numeric(14,2) not null check (amount > 0),
  paid_on date not null,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create index if not exists pm_inst_payments_inst on public.pm_inst_payments(installment_id);
alter table public.pm_inst_payments enable row level security;
drop policy if exists pm_inst_payments_read on public.pm_inst_payments;
create policy pm_inst_payments_read on public.pm_inst_payments for select to authenticated using (public.has_perm('pm.view'));
grant select on public.pm_inst_payments to authenticated;
grant all on public.pm_inst_payments to service_role;
-- لا كتابة من المتصفح: الربط عبر mark_installment_paid فقط

-- نقل الدفعات المسجلة سابقاً (كل دفعة مدفوعة تأخذ سطراً بمبلغها كاملاً)
insert into public.pm_inst_payments(installment_id, receipt_ref, amount, paid_on)
select i.id,
       case when row_number() over (partition by coalesce(i.receipt_ref, i.id::text) order by i.seq) = 1
            then coalesce(i.receipt_ref, 'سابق-' || i.id) else coalesce(i.receipt_ref, '') || ' #' || left(i.id::text, 8) end,
       i.amount, i.paid_at
from public.pm_installments i
where i.paid_at is not null
  and not exists (select 1 from public.pm_inst_payments p where p.installment_id = i.id)
on conflict (receipt_ref) do nothing;

create or replace function public.pm_inst_recalc(p_id uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare s numeric; last date; refs text; amt numeric;
begin
  select coalesce(sum(amount), 0), max(paid_on), string_agg(receipt_ref, '، ' order by paid_on, created_at)
    into s, last, refs from pm_inst_payments where installment_id = p_id;
  select amount into amt from pm_installments where id = p_id;
  update pm_installments set paid_amount = s,
         paid_at = case when s >= amt - 0.009 then last end,
         receipt_ref = refs
   where id = p_id;
end $$;
revoke all on function public.pm_inst_recalc(uuid) from public, anon, authenticated;

do $$ declare r record; begin
  for r in select id from public.pm_installments loop perform public.pm_inst_recalc(r.id); end loop;
end $$;

-- الربط: يتحقق من المبلغ ومن أن السند غير مستخدم
create or replace function public.mark_installment_paid(p_id uuid, p_ref text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare d public.documents; i public.pm_installments; remaining numeric;
begin
  if not public.has_perm('receipts.create') then raise exception 'لا تملك الصلاحية'; end if;
  select * into d from public.documents where ref_no = p_ref and doc_type = 'receipt' and status = 'issued';
  if not found then raise exception 'السند غير موجود'; end if;
  if d.created_by <> auth.uid() and not public.has_perm('pm.manage') then raise exception 'لا تملك الصلاحية'; end if;
  select * into i from public.pm_installments where id = p_id for update;
  if not found then raise exception 'الدفعة غير موجودة'; end if;
  if exists (select 1 from public.pm_inst_payments where receipt_ref = d.ref_no) then raise exception 'هذا السند مربوط بدفعة أخرى'; end if;
  remaining := i.amount - i.paid_amount;
  if remaining <= 0.009 then raise exception 'الدفعة مسددة بالكامل'; end if;
  if d.amount > remaining + 0.009 then raise exception 'مبلغ السند (%) أكبر من المتبقي على الدفعة (%)', d.amount, remaining; end if;
  insert into public.pm_inst_payments(installment_id, receipt_ref, amount, paid_on) values (p_id, d.ref_no, d.amount, d.issue_date);
  perform public.pm_inst_recalc(p_id);
end $$;
revoke all on function public.mark_installment_paid(uuid, text) from public, anon;
grant execute on function public.mark_installment_paid(uuid, text) to authenticated;

-- الدفعات لا تُعدَّل من المتصفح (الربط والفك من الخادم فقط)
revoke update on public.pm_installments from authenticated;

-- الصفقة لا تُربط إلا بسند صرف واحد، والسند لا يُستخدم لصفقتين
create unique index if not exists fin_deals_paid_ref_uq on public.fin_deals(paid_ref) where paid_ref is not null and paid_ref like 'HJF-%';

-- ---------------------------------------------------------------------
-- 2) إلغاء السند يفك ربطه تلقائياً (الدفعة ترجع غير مدفوعة، والصفقة ترجع مستحقة)
-- ---------------------------------------------------------------------
create or replace function public.documents_after_void() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare r record;
begin
  if new.status = 'void' and old.status <> 'void' then
    for r in delete from pm_inst_payments where receipt_ref = new.ref_no returning installment_id loop
      perform pm_inst_recalc(r.installment_id);
    end loop;
    update pm_installments set paid_at = null, receipt_ref = null, paid_amount = 0
     where receipt_ref = new.ref_no and not exists (select 1 from pm_inst_payments p where p.installment_id = pm_installments.id);
    update fin_deals set paid_ref = null where paid_ref = new.ref_no;
    update fin_deals set receipt_ref = null where receipt_ref = new.ref_no;
  end if;
  return new;
end $$;
drop trigger if exists trg_documents_after_void on public.documents;
create trigger trg_documents_after_void after update of status on public.documents
  for each row execute function public.documents_after_void();

-- تنظيف: سندات أُلغيت قبل هذا الإصلاح وما زالت مربوطة
do $$ declare d record; r record; begin
  for d in select ref_no from public.documents where status = 'void' loop
    for r in delete from public.pm_inst_payments where receipt_ref = d.ref_no returning installment_id loop
      perform public.pm_inst_recalc(r.installment_id);
    end loop;
    update public.fin_deals set paid_ref = null where paid_ref = d.ref_no;
    update public.fin_deals set receipt_ref = null where receipt_ref = d.ref_no;
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- 3) إنهاء عقد الإيجار: بسبب مكتوب وتاريخ، ويُسجَّل في سجل النشاط
-- ---------------------------------------------------------------------
alter table public.pm_leases add column if not exists ended_at date;
alter table public.pm_leases add column if not exists end_reason text check (end_reason is null or length(end_reason) <= 500);

create or replace function public.pm_leases_guard() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if new.status is distinct from old.status then
    if old.status <> 'active' then raise exception 'العقد منتهٍ مسبقاً'; end if;
    if coalesce(length(trim(new.end_reason)), 0) < 5 then raise exception 'اكتب سبب إنهاء العقد'; end if;
    new.ended_at := coalesce(new.ended_at, (now() at time zone 'Asia/Riyadh')::date);
    insert into audit_log(actor, action, target, details)
    values (auth.uid(), 'pm.lease_end', new.unit_label, jsonb_build_object('status', new.status, 'reason', new.end_reason, 'date', new.ended_at));
  end if;
  return new;
end $$;
drop trigger if exists pm_leases_guard on public.pm_leases;
create trigger pm_leases_guard before update on public.pm_leases for each row execute function public.pm_leases_guard();

-- ---------------------------------------------------------------------
-- 4) إقفال أعمدة الملفات: لا يُكتب مسار ملف من المتصفح إلا مساره الصحيح،
--    والنسخة الموقّعة لا تُرفق إلا عبر attach_signed
-- ---------------------------------------------------------------------
revoke update on public.documents from authenticated;
grant update (status, void_reason, pdf_path, pdf_sha256) on public.documents to authenticated;

create or replace function public.documents_guard_update() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if (new.ref_no, new.doc_type, new.issue_date, new.party_name, new.amount, new.data,
      new.verify_code, new.created_by, new.created_at)
     is distinct from
     (old.ref_no, old.doc_type, old.issue_date, old.party_name, old.amount, old.data,
      old.verify_code, old.created_by, old.created_at) then
    raise exception 'المستند الصادر لا يُعدَّل. ألغِه وأصدر مستنداً جديداً.';
  end if;
  if old.pdf_path is not null and new.pdf_path is distinct from old.pdf_path then
    raise exception 'ملف المستند مقفول.';
  end if;
  if old.pdf_path is null and new.pdf_path is not null
     and new.pdf_path <> new.doc_type || '/' || extract(year from new.issue_date)::int || '/' || new.ref_no || '.pdf' then
    raise exception 'مسار الملف غير صحيح.';
  end if;
  if old.pdf_sha256 is not null and new.pdf_sha256 is distinct from old.pdf_sha256 then
    raise exception 'بصمة المستند مقفولة.';
  end if;
  if new.status <> old.status then
    if old.status = 'void' then raise exception 'المستند ملغى مسبقاً.'; end if;
    if not public.has_perm('receipts.void') then raise exception 'لا تملك صلاحية الإلغاء.'; end if;
    if coalesce(length(trim(new.void_reason)),0) < 5 then raise exception 'اكتب سبب الإلغاء.'; end if;
    new.voided_by := auth.uid(); new.voided_at := now();
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------
-- 5) المحذوفات: المستند الملغى يُخفى من القوائم (لا يُمسح)، والمدير العام
--    وحده يرى المحذوفات ويسترجعها. الرقم والتحقق يبقيان كما هما.
-- ---------------------------------------------------------------------
alter table public.documents add column if not exists deleted_at timestamptz;
alter table public.documents add column if not exists deleted_by uuid references auth.users(id);
alter table public.documents add column if not exists delete_reason text;

insert into public.role_permissions(role, perm) values ('owner','docs.restore') on conflict do nothing;

drop policy if exists documents_select on public.documents;
create policy documents_select on public.documents for select to authenticated
  using (
    (deleted_at is null and (public.has_perm('receipts.view_all') or (created_by = auth.uid() and public.my_role() is not null)))
    or (deleted_at is not null and public.has_perm('docs.restore'))
  );

alter table public.documents add column if not exists delete_code text;

create or replace function public.trash_document(p_id uuid, p_code text, p_reason text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare d public.documents;
begin
  if not public.has_perm('receipts.void') then raise exception 'لا تملك الصلاحية'; end if;
  select * into d from documents where id = p_id;
  if not found or d.deleted_at is not null then raise exception 'المستند غير متاح'; end if;
  if d.status <> 'void' then raise exception 'ألغِ المستند أولاً، ثم احذفه'; end if;
  if coalesce(length(trim(p_code)), 0) < 2 or coalesce(length(trim(p_reason)), 0) < 3 then raise exception 'اختر سبب الحذف واكتب التفاصيل'; end if;
  update documents set deleted_at = now(), deleted_by = auth.uid(), delete_code = left(trim(p_code), 80), delete_reason = left(trim(p_reason), 500) where id = p_id;
  insert into audit_log(actor, action, target, details) values (auth.uid(), 'document.trash', d.ref_no, jsonb_build_object('code', p_code, 'reason', p_reason));
end $$;
create or replace function public.restore_document(p_id uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare d public.documents;
begin
  if not public.has_perm('docs.restore') then raise exception 'لا تملك الصلاحية'; end if;
  select * into d from documents where id = p_id;
  if not found or d.deleted_at is null then raise exception 'المستند غير موجود في المحذوفات'; end if;
  update documents set deleted_at = null, deleted_by = null, delete_code = null, delete_reason = null where id = p_id;
  insert into audit_log(actor, action, target) values (auth.uid(), 'document.restore', d.ref_no);
end $$;
revoke all on function public.trash_document(uuid, text, text) from public, anon;
revoke all on function public.restore_document(uuid) from public, anon;
grant execute on function public.trash_document(uuid, text, text) to authenticated;
grant execute on function public.restore_document(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 6) دفتر المدير المالي: له وحده (ولا حتى المدير العام)
-- ---------------------------------------------------------------------
-- المدير المالي: إضافة وتعديل وحذف. المدير العام: اطلاع فقط. غيرهما لا يرى شيئاً.
insert into public.role_permissions(role, perm) values ('accountant','ledger.private'), ('owner','ledger.view') on conflict do nothing;

create table if not exists public.gl_entries (
  id uuid primary key default gen_random_uuid(),
  entry_date date not null,
  name text check (name is null or length(name) <= 200),
  description text check (description is null or length(description) <= 500),
  note text check (note is null or length(note) <= 1000),
  reason text check (reason is null or length(reason) <= 500),
  ref text check (ref is null or length(ref) <= 60),
  debit numeric(16,2) not null default 0 check (debit >= 0),
  credit numeric(16,2) not null default 0 check (credit >= 0),
  extra jsonb,
  batch text,
  seq bigint generated by default as identity,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  updated_by uuid, updated_at timestamptz
);
create index if not exists gl_entries_date on public.gl_entries(entry_date, seq);
alter table public.gl_entries enable row level security;
drop policy if exists gl_all on public.gl_entries;
drop policy if exists gl_read on public.gl_entries;
drop policy if exists gl_ins on public.gl_entries;
drop policy if exists gl_upd on public.gl_entries;
create policy gl_read on public.gl_entries for select to authenticated
  using (public.has_perm('ledger.private') or public.has_perm('ledger.view'));
create policy gl_ins on public.gl_entries for insert to authenticated with check (public.has_perm('ledger.private'));
create policy gl_upd on public.gl_entries for update to authenticated
  using (public.has_perm('ledger.private')) with check (public.has_perm('ledger.private'));
grant select, insert, update on public.gl_entries to authenticated;
grant all on public.gl_entries to service_role;

create or replace function public.gl_entries_stamp() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if tg_op = 'UPDATE' then
    new.created_by := old.created_by; new.created_at := old.created_at;
    new.updated_by := auth.uid(); new.updated_at := now();
    insert into audit_log(actor, action, target) values (auth.uid(), 'gl.update', 'دفتر المدير المالي');
  elsif tg_op = 'DELETE' then
    insert into audit_log(actor, action, target) values (auth.uid(), 'gl.delete', 'دفتر المدير المالي');
    return old;
  end if;
  return new;
end $$;
drop trigger if exists gl_entries_stamp on public.gl_entries;
create trigger gl_entries_stamp before update or delete on public.gl_entries for each row execute function public.gl_entries_stamp();

-- ---------------------------------------------------------------------
-- 7) سلة المحذوفات العامة: أي سجل يُحذف من أي جدول مربوط تُحفظ نسخته كاملة هنا
--    (مع من حذفه ومتى ولماذا) ويمكن استرجاعه كما كان.
--    لربط أي جدول جديد مستقبلاً: أضف له المشغّل trg_to_trash وسطراً في delete_item.
-- ---------------------------------------------------------------------
create table if not exists public.trash_bin (
  id uuid primary key default gen_random_uuid(),
  src_table text not null,
  src_id uuid not null,
  title text,
  payload jsonb not null,
  reason_code text,
  reason text,
  private boolean not null default false,       -- محجوز للمستقبل؛ كل المحذوفات حالياً للمدير العام
  deleted_by uuid default auth.uid(),
  deleted_at timestamptz not null default now(),
  restored_at timestamptz, restored_by uuid
);
create index if not exists trash_bin_at on public.trash_bin(deleted_at desc);
alter table public.trash_bin enable row level security;
drop policy if exists trash_bin_read on public.trash_bin;
create policy trash_bin_read on public.trash_bin for select to authenticated
  using ((not private and public.has_perm('docs.restore')) or (private and public.has_perm('ledger.private')));
grant select on public.trash_bin to authenticated;
grant all on public.trash_bin to service_role;

create or replace function public.to_trash() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare j jsonb := to_jsonb(old);
begin
  insert into trash_bin(src_table, src_id, title, payload, reason_code, reason, private, deleted_by)
  values (tg_table_name, old.id,
          coalesce(j->>'title', j->>'description', j->>'name', j->>'category', j->>'full_name', j->>'unit_label', ''),
          j, nullif(current_setting('hjf.reason_code', true), ''), nullif(current_setting('hjf.reason', true), ''),
          false, auth.uid());
  return old;
end $$;

do $$ declare t text; begin
  foreach t in array array['org_reminders','fin_deals','fin_entries','pm_owner_expenses','gl_entries'] loop
    execute format('drop trigger if exists trg_to_trash on public.%I', t);
    execute format('create trigger trg_to_trash before delete on public.%I for each row execute function public.to_trash()', t);
  end loop;
end $$;

create or replace function public.delete_item(p_table text, p_id uuid, p_code text, p_reason text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare need text; n int;
begin
  need := case p_table
    when 'org_reminders' then 'pm.manage'
    when 'pm_owner_expenses' then 'pm.manage'
    when 'fin_deals' then 'finance.manage'
    when 'fin_entries' then 'finance.manage'
    when 'gl_entries' then 'ledger.private'
  end;
  if need is null then raise exception 'هذا النوع لا يُحذف'; end if;
  if not public.has_perm(need) then raise exception 'لا تملك الصلاحية'; end if;
  if coalesce(length(trim(p_code)), 0) < 2 or coalesce(length(trim(p_reason)), 0) < 3 then raise exception 'اختر سبب الحذف واكتب التفاصيل'; end if;
  if p_table = 'fin_deals' and exists (select 1 from fin_deals where id = p_id and paid_ref is not null) then
    raise exception 'الصفقة صُرفت عمولتها. ألغِ سند الصرف أولاً'; end if;
  perform set_config('hjf.reason_code', left(trim(p_code), 80), true);
  perform set_config('hjf.reason', left(trim(p_reason), 500), true);
  execute format('delete from public.%I where id = $1', p_table) using p_id;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'السجل غير موجود'; end if;
  insert into audit_log(actor, action, target, details)
  values (auth.uid(), 'trash.delete', case when p_table = 'gl_entries' then 'دفتر المدير المالي' else p_table end,
          case when p_table = 'gl_entries' then null else jsonb_build_object('code', p_code, 'reason', p_reason) end);
end $$;

create or replace function public.restore_item(p_trash uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare t public.trash_bin;
begin
  select * into t from trash_bin where id = p_trash and restored_at is null;
  if not found then raise exception 'غير موجود في المحذوفات'; end if;
  if (t.private and not public.has_perm('ledger.private')) or (not t.private and not public.has_perm('docs.restore')) then
    raise exception 'لا تملك الصلاحية'; end if;
  execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I, $1)', t.src_table, t.src_table) using t.payload;
  update trash_bin set restored_at = now(), restored_by = auth.uid() where id = p_trash;
  insert into audit_log(actor, action, target) values (auth.uid(), 'trash.restore', case when t.private then 'دفتر المدير المالي' else t.src_table end);
end $$;
revoke all on function public.delete_item(text, uuid, text, text) from public, anon;
revoke all on function public.restore_item(uuid) from public, anon;
grant execute on function public.delete_item(text, uuid, text, text) to authenticated;
grant execute on function public.restore_item(uuid) to authenticated;

-- الحذف المباشر من المتصفح مغلق؛ كل حذف يمر عبر delete_item ليُسجَّل سببه
revoke delete on public.gl_entries from authenticated;

-- ---------------------------------------------------------------------
-- 8) دفتر المدير المالي يتحدّث تلقائياً من السندات
--    كل سند قبض يُضاف مديناً (وارد)، وكل سند صرف دائناً (صادر)، بتفاصيله.
--    إلغاء السند يعلّم قيده "ملغى" فيخرج من الأرصدة. والمدير المالي يعدّل أو يحذف.
-- ---------------------------------------------------------------------
alter table public.gl_entries add column if not exists src_ref text;
alter table public.gl_entries add column if not exists category text;
alter table public.gl_entries add column if not exists voided boolean not null default false;
alter table public.gl_entries add column if not exists void_reason text;
create unique index if not exists gl_entries_src_ref on public.gl_entries(src_ref) where src_ref is not null;

create or replace function public.gl_from_document(d public.documents) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare owner_id uuid; owner_name text;
begin
  if d.doc_type not in ('receipt','payment') or d.amount is null then return; end if;
  select l.owner_id, o.full_name into owner_id, owner_name
    from pm_inst_payments p join pm_installments i on i.id = p.installment_id join pm_leases l on l.id = i.lease_id join pm_owners o on o.id = l.owner_id
   where p.receipt_ref = d.ref_no limit 1;
  insert into gl_entries(entry_date, name, description, note, ref, debit, credit, category, src_ref, voided, void_reason, extra, created_by)
  values (d.issue_date, d.party_name,
          concat_ws(' · ', nullif(d.data->>'purpose_type',''), nullif(d.data->>'purpose',''), nullif(d.data->>'property','')),
          nullif(d.data->>'notes',''), d.ref_no,
          case when d.doc_type = 'receipt' then d.amount else 0 end,
          case when d.doc_type = 'payment' then d.amount else 0 end,
          coalesce(nullif(d.data->>'purpose_type',''), 'أخرى'), d.ref_no, d.status = 'void', d.void_reason,
          jsonb_strip_nulls(jsonb_build_object('method', d.data->>'method', 'owner_ref', coalesce(owner_id::text, d.data->>'owner_ref'), 'owner_name', owner_name)),
          d.created_by)
  on conflict (src_ref) where src_ref is not null do nothing;
end $$;
revoke all on function public.gl_from_document(public.documents) from public, anon, authenticated;

create or replace function public.documents_to_gl() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  perform gl_from_document(new);
  return new;
end $$;
drop trigger if exists trg_documents_to_gl on public.documents;
create trigger trg_documents_to_gl after insert on public.documents for each row execute function public.documents_to_gl();

-- الإلغاء يعلّم القيد التلقائي ملغى
create or replace function public.documents_after_void() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare r record;
begin
  if new.status = 'void' and old.status <> 'void' then
    for r in delete from pm_inst_payments where receipt_ref = new.ref_no returning installment_id loop
      perform pm_inst_recalc(r.installment_id);
    end loop;
    update pm_installments set paid_at = null, receipt_ref = null, paid_amount = 0
     where receipt_ref = new.ref_no and not exists (select 1 from pm_inst_payments p where p.installment_id = pm_installments.id);
    update fin_deals set paid_ref = null where paid_ref = new.ref_no;
    update fin_deals set receipt_ref = null where receipt_ref = new.ref_no;
    update gl_entries set voided = true, void_reason = new.void_reason where src_ref = new.ref_no;
  end if;
  return new;
end $$;

-- ربط المالك بالقيد بعد ربط السند بدفعة الإيجار
create or replace function public.pm_inst_payments_to_gl() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  update gl_entries g set extra = coalesce(g.extra, '{}'::jsonb) || jsonb_build_object('owner_ref', l.owner_id::text, 'owner_name', o.full_name, 'unit', l.unit_label)
    from pm_installments i join pm_leases l on l.id = i.lease_id join pm_owners o on o.id = l.owner_id
   where i.id = new.installment_id and g.src_ref = new.receipt_ref;
  return new;
end $$;
drop trigger if exists trg_pm_inst_payments_to_gl on public.pm_inst_payments;
create trigger trg_pm_inst_payments_to_gl after insert on public.pm_inst_payments for each row execute function public.pm_inst_payments_to_gl();

-- إدخال السندات السابقة في الدفتر مرة واحدة
do $$ declare d public.documents; begin
  for d in select * from public.documents where doc_type in ('receipt','payment') order by issue_date, ref_no loop
    perform public.gl_from_document(d);
  end loop;
end $$;

-- القيود اليدوية (رسوم، اشتراكات، إيداع شريك...) تدخل دفتر المدير المالي أيضاً
create or replace function public.fin_entries_to_gl() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare k text;
begin
  k := 'ENT-' || coalesce(new.id, old.id)::text;
  if tg_op = 'INSERT' then
    insert into gl_entries(entry_date, name, description, note, ref, debit, credit, category, src_ref, voided, void_reason, extra, created_by)
    values (new.entry_date, new.party, coalesce(new.description, new.category), new.notes, new.ref_no,
            case when new.direction = 'in' then new.amount else 0 end, case when new.direction = 'out' then new.amount else 0 end,
            new.category, k, new.void_reason is not null, new.void_reason, jsonb_strip_nulls(jsonb_build_object('account', new.account)), new.created_by)
    on conflict (src_ref) where src_ref is not null do update set voided = excluded.voided, void_reason = excluded.void_reason;
  elsif tg_op = 'UPDATE' then
    update gl_entries set voided = new.void_reason is not null, void_reason = new.void_reason, note = coalesce(new.notes, note) where src_ref = k;
  else
    update gl_entries set voided = true, void_reason = 'حُذف القيد الأصلي ونُقل إلى المحذوفات' where src_ref = k;
    return old;
  end if;
  return new;
end $$;
drop trigger if exists trg_fin_entries_to_gl on public.fin_entries;
create trigger trg_fin_entries_to_gl after insert or update or delete on public.fin_entries for each row execute function public.fin_entries_to_gl();

do $$ declare e public.fin_entries; begin
  for e in select * from public.fin_entries order by entry_date loop
    insert into public.gl_entries(entry_date, name, description, note, ref, debit, credit, category, src_ref, voided, void_reason, created_by)
    values (e.entry_date, e.party, coalesce(e.description, e.category), e.notes, e.ref_no,
            case when e.direction = 'in' then e.amount else 0 end, case when e.direction = 'out' then e.amount else 0 end,
            e.category, 'ENT-' || e.id, e.void_reason is not null, e.void_reason, e.created_by)
    on conflict (src_ref) where src_ref is not null do nothing;
  end loop;
end $$;

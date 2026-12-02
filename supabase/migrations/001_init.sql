-- =====================================================================
-- هجف العقارية: لوحة الموظفين، الأساس (الحسابات، الصلاحيات، السندات)
-- شغّل هذا الملف مرة واحدة من Supabase > SQL Editor
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------
-- 1) الأدوار والحسابات
-- ---------------------------------------------------------------------
do $$ begin
  create type public.staff_role as enum ('owner','admin','accountant','agent','viewer');
exception when duplicate_object then null; end $$;

create table if not exists public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  phone       text not null unique check (phone ~ '^9665[0-9]{8}$'),
  full_name   text not null check (length(full_name) between 2 and 80),
  job_title   text,
  role        public.staff_role not null default 'agent',
  active      boolean not null default true,
  must_change_password boolean not null default true,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users(id),
  last_login_at timestamptz
);

-- صلاحيات كل دور (تُقرأ من الواجهة ومن سياسات الأمان)
create table if not exists public.role_permissions (
  role public.staff_role not null,
  perm text not null,
  primary key (role, perm)
);

insert into public.role_permissions(role, perm) values
  ('owner','staff.manage'),('owner','receipts.create'),('owner','receipts.view_all'),('owner','receipts.void'),('owner','audit.view'),
  ('admin','staff.manage'),('admin','receipts.create'),('admin','receipts.view_all'),('admin','receipts.void'),('admin','audit.view'),
  ('accountant','receipts.create'),('accountant','receipts.view_all'),('accountant','receipts.void'),
  ('agent','receipts.create'),
  ('viewer','receipts.view_all')
on conflict do nothing;

-- دوال مساعدة (security definer حتى لا تتكرر سياسات RLS على نفسها)
create or replace function public.my_role() returns public.staff_role
language sql stable security definer set search_path = public, extensions as $$
  select role from public.profiles where id = auth.uid() and active
$$;

create or replace function public.has_perm(p text) returns boolean
language sql stable security definer set search_path = public, extensions as $$
  select exists (
    select 1 from public.profiles pr
    join public.role_permissions rp on rp.role = pr.role
    where pr.id = auth.uid() and pr.active and rp.perm = p
  )
$$;

revoke all on function public.my_role() from public, anon;
revoke all on function public.has_perm(text) from public, anon;
grant execute on function public.my_role() to authenticated;
grant execute on function public.has_perm(text) to authenticated;

alter table public.profiles enable row level security;
alter table public.role_permissions enable row level security;

drop policy if exists profiles_self_or_manager on public.profiles;
create policy profiles_self_or_manager on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.has_perm('staff.manage'));
-- لا يوجد insert/update/delete من المتصفح: الإدارة تتم فقط عبر دالة admin-users على الخادم.

drop policy if exists role_permissions_read on public.role_permissions;
create policy role_permissions_read on public.role_permissions
  for select to authenticated using (true);

-- ---------------------------------------------------------------------
-- 2) حماية تسجيل الدخول (قفل بعد محاولات فاشلة)، تكتب عليها دالة login فقط
-- ---------------------------------------------------------------------
create table if not exists public.login_guard (
  key         text primary key,           -- 'phone:9665…' أو 'ip:…'
  failures    int not null default 0,
  locked_until timestamptz,
  updated_at  timestamptz not null default now()
);
alter table public.login_guard enable row level security;  -- بدون سياسات = لا وصول من المتصفح

-- ---------------------------------------------------------------------
-- 3) ترقيم المستندات (تسلسل سنوي لكل نوع، لا يتكرر ولا يُعدَّل)
-- ---------------------------------------------------------------------
create table if not exists public.doc_counters (
  doc_type text not null,
  year     int  not null,
  last_no  int  not null default 0,
  primary key (doc_type, year)
);
alter table public.doc_counters enable row level security;

create or replace function public.next_ref(p_type text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare y int := extract(year from (now() at time zone 'Asia/Riyadh'))::int; n int; prefix text;
begin
  insert into doc_counters(doc_type, year, last_no) values (p_type, y, 1)
  on conflict (doc_type, year) do update set last_no = doc_counters.last_no + 1
  returning last_no into n;
  prefix := case p_type when 'receipt' then 'RCV' when 'payment' then 'PAY'
                        when 'invoice' then 'INV' when 'contract' then 'CTR' else upper(left(p_type,3)) end;
  return format('HJF-%s-%s-%s', prefix, y, lpad(n::text, 4, '0'));
end $$;
revoke all on function public.next_ref(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 4) المستندات الصادرة (سند قبض الآن، والباقي لاحقاً)، غير قابلة للتعديل بعد الإصدار
-- ---------------------------------------------------------------------
create table if not exists public.documents (
  id          uuid primary key default gen_random_uuid(),
  ref_no      text unique,
  doc_type    text not null check (doc_type in ('receipt','payment','invoice','contract')),
  issue_date  date not null default (now() at time zone 'Asia/Riyadh')::date,
  party_name  text not null check (length(party_name) between 2 and 120),
  amount      numeric(14,2) check (amount is null or amount > 0),
  data        jsonb not null default '{}'::jsonb,       -- الحقول المتغيرة للقالب
  verify_code text not null default encode(gen_random_bytes(6), 'hex'),
  pdf_path    text,
  pdf_sha256  text,
  status      text not null default 'issued' check (status in ('issued','void')),
  void_reason text,
  voided_by   uuid references auth.users(id),
  voided_at   timestamptz,
  created_by  uuid not null default auth.uid() references auth.users(id),
  created_at  timestamptz not null default now()
);
create index if not exists documents_type_date on public.documents(doc_type, issue_date desc);
create index if not exists documents_created_by on public.documents(created_by);

create or replace function public.documents_before_insert() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  new.ref_no      := public.next_ref(new.doc_type);
  new.created_by  := auth.uid();
  new.created_at  := now();
  new.status      := 'issued';
  new.verify_code := encode(gen_random_bytes(6), 'hex');
  new.void_reason := null; new.voided_by := null; new.voided_at := null;
  return new;
end $$;
drop trigger if exists trg_documents_before_insert on public.documents;
create trigger trg_documents_before_insert before insert on public.documents
  for each row execute function public.documents_before_insert();

-- التعديل الوحيد المسموح: إرفاق ملف PDF مرة واحدة، أو الإلغاء مع سبب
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
drop trigger if exists trg_documents_guard_update on public.documents;
create trigger trg_documents_guard_update before update on public.documents
  for each row execute function public.documents_guard_update();

alter table public.documents enable row level security;

drop policy if exists documents_select on public.documents;
create policy documents_select on public.documents for select to authenticated
  using (public.has_perm('receipts.view_all') or (created_by = auth.uid() and public.my_role() is not null));

drop policy if exists documents_insert on public.documents;
create policy documents_insert on public.documents for insert to authenticated
  with check (public.has_perm('receipts.create'));

drop policy if exists documents_update on public.documents;
create policy documents_update on public.documents for update to authenticated
  using ((created_by = auth.uid() and pdf_path is null) or public.has_perm('receipts.void'))
  with check (true);
-- لا توجد سياسة حذف: لا أحد يحذف مستنداً صادراً.

-- ---------------------------------------------------------------------
-- 5) التحقق العام من المستند (صفحة verify عبر رمز QR)، يعيد بيانات محدودة فقط
-- ---------------------------------------------------------------------
create or replace function public.verify_document(p_ref text, p_code text)
returns table(ref_no text, doc_type text, issue_date date, party_hint text, amount numeric, status text)
language sql stable security definer set search_path = public, extensions as $$
  select d.ref_no, d.doc_type, d.issue_date,
         -- إظهار أول اسم فقط والباقي مخفي
         split_part(d.party_name, ' ', 1) || case when position(' ' in d.party_name) > 0 then ' ***' else '' end,
         d.amount, d.status
  from public.documents d
  where d.ref_no = p_ref and d.verify_code = lower(p_code)
  limit 1
$$;
revoke all on function public.verify_document(text,text) from public;
grant execute on function public.verify_document(text,text) to anon, authenticated;

-- ---------------------------------------------------------------------
-- 6) سجل التدقيق (من أصدر، من ألغى، من أضاف موظفاً)
-- ---------------------------------------------------------------------
create table if not exists public.audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor uuid,
  action text not null,
  target text,
  details jsonb
);
alter table public.audit_log enable row level security;
drop policy if exists audit_read on public.audit_log;
create policy audit_read on public.audit_log for select to authenticated using (public.has_perm('audit.view'));

create or replace function public.audit_documents() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if tg_op = 'INSERT' then
    insert into audit_log(actor, action, target, details)
    values (auth.uid(), 'document.issue', new.ref_no, jsonb_build_object('type', new.doc_type, 'amount', new.amount));
  elsif new.status = 'void' and old.status <> 'void' then
    insert into audit_log(actor, action, target, details)
    values (auth.uid(), 'document.void', new.ref_no, jsonb_build_object('reason', new.void_reason));
  end if;
  return new;
end $$;
drop trigger if exists trg_audit_documents on public.documents;
create trigger trg_audit_documents after insert or update on public.documents
  for each row execute function public.audit_documents();

-- ---------------------------------------------------------------------
-- 7) التخزين: ملفات PDF في حاوية خاصة، تُفتح بروابط موقّعة قصيرة العمر فقط
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 10485760, array['application/pdf'])
on conflict (id) do update set public = false;

drop policy if exists docs_upload on storage.objects;
create policy docs_upload on storage.objects for insert to authenticated
  with check (
    bucket_id = 'documents'
    and exists (select 1 from public.documents d
                where d.pdf_path is null and d.created_by = auth.uid()
                  and storage.objects.name = d.doc_type || '/' || extract(year from d.issue_date)::int || '/' || d.ref_no || '.pdf')
  );

drop policy if exists docs_read on storage.objects;
create policy docs_read on storage.objects for select to authenticated
  using (
    bucket_id = 'documents'
    and exists (select 1 from public.documents d
                where d.pdf_path = storage.objects.name
                  and (public.has_perm('receipts.view_all') or d.created_by = auth.uid()))
  );
-- لا تحديث ولا حذف لملفات المستندات.

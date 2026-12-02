-- =====================================================================
-- 014: حفظ ملف Excel الأصلي مع كل استيراد في دفتر المدير المالي، وحذف دفعة استيراد كاملة إلى المحذوفات
-- =====================================================================
-- صلاحيات الدفتر: المدير العام والمدير المالي صلاحية كاملة، والمدير اطلاع فقط (بدون تصدير)، وغيرهم لا يرونه
insert into public.role_permissions(role, perm) values ('owner','ledger.private'), ('admin','ledger.view') on conflict do nothing;
delete from public.role_permissions where perm = 'ledger.view' and role <> 'admin';

create table if not exists public.gl_imports (
  batch text primary key check (batch ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9]{3,12}$'),
  file_path text check (file_path is null or file_path ~ '^glimport/[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9]{3,12}\.(xlsx|csv)$'),
  file_name text check (file_name is null or length(file_name) <= 200),
  sheet text check (sheet is null or length(sheet) <= 100),
  mapping jsonb not null default '{}'::jsonb check (pg_column_size(mapping) < 20000),
  rows int not null default 0,
  debit numeric(14,2) not null default 0,
  credit numeric(14,2) not null default 0,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);
alter table public.gl_imports enable row level security;
drop policy if exists gli_read on public.gl_imports;
create policy gli_read on public.gl_imports for select to authenticated using (public.has_perm('ledger.private') or public.has_perm('ledger.view'));
drop policy if exists gli_ins on public.gl_imports;
create policy gli_ins on public.gl_imports for insert to authenticated with check (public.has_perm('ledger.private') and created_by = auth.uid());
revoke all on public.gl_imports from anon, authenticated;
grant select, insert on public.gl_imports to authenticated;

-- الملف الأصلي كما رُفع، في الحاوية الخاصة
drop policy if exists glimport_upload on storage.objects;
create policy glimport_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and public.has_perm('ledger.private')
              and storage.objects.name ~ '^glimport/[0-9]{4}-[0-9]{2}-[0-9]{2}-[a-z0-9]{3,12}\.(xlsx|csv)$');
drop policy if exists glimport_read on storage.objects;
create policy glimport_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and public.has_perm('ledger.private') and storage.objects.name like 'glimport/%');

-- حذف كل قيود استيراد واحد (كل قيد يُنقل إلى المحذوفات كالعادة)
create or replace function public.delete_gl_batch(p_batch text, p_code text, p_reason text) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare n int;
begin
  if not public.has_perm('ledger.private') then raise exception 'لا تملك الصلاحية'; end if;
  if coalesce(length(trim(p_code)), 0) < 2 or coalesce(length(trim(p_reason)), 0) < 3 then raise exception 'اختر سبب الحذف واكتب التفاصيل'; end if;
  perform set_config('hjf.reason_code', left(trim(p_code), 80), true);
  perform set_config('hjf.reason', left(trim(p_reason), 500), true);
  delete from gl_entries where batch = p_batch and src_ref is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'لا توجد قيود لهذا الاستيراد'; end if;
  insert into audit_log(actor, action, target, details) values (auth.uid(), 'trash.delete', 'دفتر المدير المالي', jsonb_build_object('rows', n));
  return n;
end $$;
revoke all on function public.delete_gl_batch(text, text, text) from public, anon;
grant execute on function public.delete_gl_batch(text, text, text) to authenticated;

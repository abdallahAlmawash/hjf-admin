-- =====================================================================
-- 013: المسودات المحفوظة لكل النماذج، والملف الشخصي للموظف (مرفقات الهوية والإقامة والرخص)
-- =====================================================================

-- ---------- المسودات ----------
create table if not exists public.drafts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('receipt','payment','contract')),
  tpl text check (tpl is null or tpl ~ '^[a-z0-9_-]{1,40}$'),
  title text not null default '' check (length(title) <= 200),
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) < 200000),
  issued_ref text check (issued_ref is null or length(issued_ref) <= 40),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists drafts_owner on public.drafts(created_by, updated_at desc);
alter table public.drafts enable row level security;
drop policy if exists drafts_read on public.drafts;
create policy drafts_read on public.drafts for select to authenticated
  using (created_by = auth.uid() or public.has_perm('receipts.view_all'));
drop policy if exists drafts_ins on public.drafts;
create policy drafts_ins on public.drafts for insert to authenticated
  with check (created_by = auth.uid() and case kind when 'receipt' then public.has_perm('receipts.create')
    when 'payment' then public.has_perm('payments.create') else public.has_perm('contracts.create') end);
drop policy if exists drafts_upd on public.drafts;
create policy drafts_upd on public.drafts for update to authenticated
  using (created_by = auth.uid()) with check (created_by = auth.uid());
revoke all on public.drafts from anon, authenticated;
grant select, insert on public.drafts to authenticated;
grant update (title, data, issued_ref, updated_at) on public.drafts to authenticated;

create or replace function public.drafts_stamp() returns trigger
language plpgsql set search_path = public, extensions as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and old.issued_ref is not null then raise exception 'المسودة صدر منها مستند ولا تُعدَّل'; end if;
  return new;
end $$;
drop trigger if exists drafts_stamp on public.drafts;
create trigger drafts_stamp before insert or update on public.drafts for each row execute function public.drafts_stamp();

-- ---------- الملف الشخصي للموظف ----------
insert into public.role_permissions(role, perm) values ('owner','staff.files'), ('admin','staff.files'), ('accountant','staff.files') on conflict do nothing;

create table if not exists public.staff_files (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.profiles(id) on delete cascade,
  category text not null check (category in ('هوية','إقامة','جواز سفر','رخصة فال','رخصة قيادة','عقد عمل','شهادة','تأمين طبي','أخرى')),
  label text not null check (length(label) between 2 and 120),
  doc_no text check (doc_no is null or length(doc_no) <= 40),
  expires_on date,
  path text not null,
  file_name text check (file_name is null or length(file_name) <= 160),
  mime text check (mime is null or mime in ('application/pdf','image/jpeg','image/png')),
  size_bytes int check (size_bytes is null or size_bytes <= 10485760),
  note text check (note is null or length(note) <= 300),
  uploaded_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists staff_files_staff on public.staff_files(staff_id);
alter table public.staff_files enable row level security;
drop policy if exists staff_files_read on public.staff_files;
create policy staff_files_read on public.staff_files for select to authenticated using (public.has_perm('staff.files'));
drop policy if exists staff_files_ins on public.staff_files;
create policy staff_files_ins on public.staff_files for insert to authenticated
  with check (public.has_perm('staff.files') and uploaded_by = auth.uid()
              and path ~ ('^staff/' || staff_id::text || '/[0-9a-f-]{36}\.(pdf|jpg|png)$'));
drop policy if exists staff_files_upd on public.staff_files;
create policy staff_files_upd on public.staff_files for update to authenticated using (public.has_perm('staff.files')) with check (public.has_perm('staff.files'));
revoke all on public.staff_files from anon, authenticated;
grant select, insert on public.staff_files to authenticated;
grant update (category, label, doc_no, expires_on, note) on public.staff_files to authenticated;

-- الملفات في نفس الحاوية الخاصة، تحت staff/<الموظف>/<معرّف>.<امتداد>
drop policy if exists staff_file_upload on storage.objects;
create policy staff_file_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and public.has_perm('staff.files')
              and storage.objects.name ~ '^staff/[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|jpg|png)$');
drop policy if exists staff_file_read on storage.objects;
create policy staff_file_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and public.has_perm('staff.files') and storage.objects.name like 'staff/%');

drop trigger if exists trg_to_trash on public.staff_files;
create trigger trg_to_trash before delete on public.staff_files for each row execute function public.to_trash();
drop trigger if exists trg_to_trash on public.drafts;
create trigger trg_to_trash before delete on public.drafts for each row execute function public.to_trash();

-- ---------- الحذف إلى سلة المحذوفات ----------
create or replace function public.to_trash() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare j jsonb := to_jsonb(old);
begin
  if tg_table_name = 'pm_leases' then
    j := j || jsonb_build_object('_installments', coalesce(nullif(current_setting('hjf.lease_inst', true), '')::jsonb, '[]'::jsonb));
  end if;
  insert into trash_bin(src_table, src_id, title, payload, reason_code, reason, private, deleted_by)
  values (tg_table_name, old.id,
          coalesce(nullif(j->>'title', ''), j->>'label', j->>'description', j->>'name', j->>'category', j->>'full_name', j->>'unit_label', ''),
          j, nullif(current_setting('hjf.reason_code', true), ''), nullif(current_setting('hjf.reason', true), ''),
          false, auth.uid());
  return old;
end $$;

create or replace function public.delete_item(p_table text, p_id uuid, p_code text, p_reason text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare need text; n int;
begin
  need := case p_table
    when 'org_reminders' then 'pm.manage'
    when 'pm_owner_expenses' then 'pm.manage'
    when 'pm_leases' then 'pm.manage'
    when 'fin_deals' then 'finance.manage'
    when 'fin_entries' then 'finance.manage'
    when 'gl_entries' then 'ledger.private'
    when 'staff_files' then 'staff.files'
    when 'drafts' then '-'
  end;
  if need is null then raise exception 'هذا النوع لا يُحذف'; end if;
  if p_table = 'drafts' then
    -- المسودة يحذفها صاحبها، أو المدير العام
    if not exists (select 1 from drafts where id = p_id and (created_by = auth.uid() or public.has_perm('docs.restore'))) then
      raise exception 'لا تملك الصلاحية'; end if;
  elsif not public.has_perm(need) then raise exception 'لا تملك الصلاحية'; end if;
  if coalesce(length(trim(p_code)), 0) < 2 or coalesce(length(trim(p_reason)), 0) < 3 then raise exception 'اختر سبب الحذف واكتب التفاصيل'; end if;
  if p_table = 'fin_deals' and exists (select 1 from fin_deals where id = p_id and paid_ref is not null) then
    raise exception 'الصفقة صُرفت عمولتها. ألغِ سند الصرف أولاً'; end if;
  if p_table = 'pm_leases' and exists (select 1 from pm_installments i join pm_inst_payments p on p.installment_id = i.id where i.lease_id = p_id) then
    raise exception 'على العقد دفعات محصّلة بسندات. ألغِ السندات أولاً أو أنهِ العقد بدلاً من حذفه'; end if;
  perform set_config('hjf.reason_code', left(trim(p_code), 80), true);
  perform set_config('hjf.reason', left(trim(p_reason), 500), true);
  if p_table = 'pm_leases' then
    perform set_config('hjf.lease_inst', coalesce((select jsonb_agg(to_jsonb(i)) from pm_installments i where i.lease_id = p_id), '[]'::jsonb)::text, true);
  end if;
  execute format('delete from public.%I where id = $1', p_table) using p_id;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'السجل غير موجود'; end if;
  insert into audit_log(actor, action, target, details)
  values (auth.uid(), 'trash.delete', case when p_table = 'gl_entries' then 'دفتر المدير المالي' else p_table end,
          case when p_table = 'gl_entries' then null else jsonb_build_object('code', p_code, 'reason', p_reason) end);
end $$;
revoke all on function public.delete_item(text, uuid, text, text) from public, anon;
grant execute on function public.delete_item(text, uuid, text, text) to authenticated;

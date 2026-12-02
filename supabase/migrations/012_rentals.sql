-- =====================================================================
-- 012: قسم الإيجار: بيانات أوفى لعقد الإيجار، وملف العقد، وقرار التجديد، وسجل المتابعة
-- =====================================================================
alter table public.pm_leases add column if not exists usage text check (usage is null or usage in ('سكني','تجاري'));
alter table public.pm_leases add column if not exists auto_renew boolean not null default true;
alter table public.pm_leases add column if not exists renew_decision text not null default 'pending' check (renew_decision in ('pending','renew','no_renew'));
alter table public.pm_leases add column if not exists renew_note text check (renew_note is null or length(renew_note) <= 500);
alter table public.pm_leases add column if not exists file_path text;
alter table public.pm_leases add column if not exists file_name text;
alter table public.pm_leases add column if not exists details jsonb not null default '{}'::jsonb;   -- ما يُقرأ من ملف العقد (وثيقة الملكية، رقم الوحدة، ...)
alter table public.pm_leases add column if not exists followups jsonb not null default '[]'::jsonb; -- سجل المتابعة والتحصيل
alter table public.pm_leases add column if not exists notes_updated_at timestamptz;
-- نهاية مهلة السداد كما في جدول الدفعات بعقد إيجار (عادةً ١٠ أيام بعد الاستحقاق)
alter table public.pm_installments add column if not exists grace_until date check (grace_until is null or grace_until >= due_date);

-- ملف عقد الإيجار: lease/<id>.pdf في نفس الحاوية الخاصة، يرفعه من يدير الأملاك ويقرؤه من يطّلع عليها
drop policy if exists lease_file_upload on storage.objects;
create policy lease_file_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and public.has_perm('pm.manage')
              and storage.objects.name ~ '^lease/[0-9a-f-]{36}(-[0-9]+)?\.pdf$');
drop policy if exists lease_file_read on storage.objects;
create policy lease_file_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and public.has_perm('pm.view') and storage.objects.name like 'lease/%');

-- مسار الملف يُقبل فقط إذا كان لعقد الإيجار نفسه
create or replace function public.pm_leases_file_guard() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if (tg_op = 'INSERT' or new.file_path is distinct from old.file_path) and new.file_path is not null
     and new.file_path !~ ('^lease/' || new.id::text || '(-[0-9]+)?\.pdf$') then
    raise exception 'مسار ملف العقد غير صحيح';
  end if;
  return new;
end $$;
drop trigger if exists pm_leases_file_guard on public.pm_leases;
create trigger pm_leases_file_guard before insert or update on public.pm_leases for each row execute function public.pm_leases_file_guard();

-- حذف عقد إيجار أُدخل بالخطأ (بدون دفعات مسددة) يمر عبر المحذوفات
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
  end;
  if need is null then raise exception 'هذا النوع لا يُحذف'; end if;
  if not public.has_perm(need) then raise exception 'لا تملك الصلاحية'; end if;
  if coalesce(length(trim(p_code)), 0) < 2 or coalesce(length(trim(p_reason)), 0) < 3 then raise exception 'اختر سبب الحذف واكتب التفاصيل'; end if;
  if p_table = 'fin_deals' and exists (select 1 from fin_deals where id = p_id and paid_ref is not null) then
    raise exception 'الصفقة صُرفت عمولتها. ألغِ سند الصرف أولاً'; end if;
  if p_table = 'pm_leases' and exists (select 1 from pm_installments i join pm_inst_payments p on p.installment_id = i.id where i.lease_id = p_id) then
    raise exception 'على العقد دفعات محصّلة بسندات. ألغِ السندات أولاً أو أنهِ العقد بدلاً من حذفه'; end if;
  perform set_config('hjf.reason_code', left(trim(p_code), 80), true);
  perform set_config('hjf.reason', left(trim(p_reason), 500), true);
  if p_table = 'pm_leases' then
    -- الدفعات تُحفظ داخل نسخة العقد في المحذوفات لتُسترجع معه
    perform set_config('hjf.lease_inst', coalesce((select jsonb_agg(to_jsonb(i)) from pm_installments i where i.lease_id = p_id), '[]'::jsonb)::text, true);
  end if;
  execute format('delete from public.%I where id = $1', p_table) using p_id;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'السجل غير موجود'; end if;
  insert into audit_log(actor, action, target, details)
  values (auth.uid(), 'trash.delete', case when p_table = 'gl_entries' then 'دفتر المدير المالي' else p_table end,
          case when p_table = 'gl_entries' then null else jsonb_build_object('code', p_code, 'reason', p_reason) end);
end $$;

create or replace function public.to_trash() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare j jsonb := to_jsonb(old);
begin
  if tg_table_name = 'pm_leases' then
    j := j || jsonb_build_object('_installments', coalesce(nullif(current_setting('hjf.lease_inst', true), '')::jsonb, '[]'::jsonb));
  end if;
  insert into trash_bin(src_table, src_id, title, payload, reason_code, reason, private, deleted_by)
  values (tg_table_name, old.id,
          coalesce(j->>'title', j->>'description', j->>'name', j->>'category', j->>'full_name', j->>'unit_label', ''),
          j, nullif(current_setting('hjf.reason_code', true), ''), nullif(current_setting('hjf.reason', true), ''),
          false, auth.uid());
  return old;
end $$;
drop trigger if exists trg_to_trash on public.pm_leases;
create trigger trg_to_trash before delete on public.pm_leases for each row execute function public.to_trash();

create or replace function public.restore_item(p_trash uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare t public.trash_bin; inst jsonb;
begin
  select * into t from trash_bin where id = p_trash and restored_at is null;
  if not found then raise exception 'غير موجود في المحذوفات'; end if;
  if (t.private and not public.has_perm('ledger.private')) or (not t.private and not public.has_perm('docs.restore')) then
    raise exception 'لا تملك الصلاحية'; end if;
  inst := t.payload->'_installments';
  execute format('insert into public.%I select * from jsonb_populate_record(null::public.%I, $1)', t.src_table, t.src_table) using (t.payload - '_installments');
  if t.src_table = 'pm_leases' and inst is not null then
    insert into pm_installments select * from jsonb_populate_recordset(null::pm_installments, inst);
  end if;
  update trash_bin set restored_at = now(), restored_by = auth.uid() where id = p_trash;
  insert into audit_log(actor, action, target) values (auth.uid(), 'trash.restore', case when t.private then 'دفتر المدير المالي' else t.src_table end);
end $$;

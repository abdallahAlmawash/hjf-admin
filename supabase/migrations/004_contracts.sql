-- =====================================================================
-- العقود والنماذج: ترقيم حسب القالب، أرشفة النسخة الموقّعة
-- =====================================================================
insert into public.role_permissions(role, perm) values
  ('owner','contracts.create'),('admin','contracts.create'),('accountant','contracts.create'),('agent','contracts.create')
on conflict do nothing;

alter table public.documents add column if not exists signed_path text;
alter table public.documents add column if not exists signed_name text;
alter table public.documents add column if not exists signed_at date;

update storage.buckets set allowed_mime_types = array['application/pdf','image/jpeg','image/png'] where id = 'documents';

-- رقم العقد حسب نوع القالب: HJF-DEV-2026-0001، HJF-BRK-…، HJF-PMA-…، HJF-HND-…، HJF-COP-…
create or replace function public.documents_before_insert() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare k text;
begin
  k := case when new.doc_type = 'contract' then
         case new.data->>'tpl' when 'development' then 'DEV' when 'brokerage' then 'BRK' when 'pm-contract' then 'PMA' when 'handover' then 'HND' when 'broker-coop' then 'COP' when 'nda' then 'NDA' when 'maintenance' then 'MNT' else 'CTR' end
       else new.doc_type end;
  new.ref_no      := public.next_ref(k);
  new.created_by  := auth.uid();
  new.created_at  := now();
  new.status      := 'issued';
  new.verify_code := encode(gen_random_bytes(6), 'hex');
  new.void_reason := null; new.voided_by := null; new.voided_at := null;
  new.signed_path := null; new.signed_name := null; new.signed_at := null;
  return new;
end $$;

create or replace function public.next_ref(p_type text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare y int := extract(year from (now() at time zone 'Asia/Riyadh'))::int; n int; prefix text;
begin
  insert into doc_counters(doc_type, year, last_no) values (p_type, y, 1)
  on conflict (doc_type, year) do update set last_no = doc_counters.last_no + 1
  returning last_no into n;
  prefix := case p_type when 'receipt' then 'RCV' when 'payment' then 'PAY' when 'invoice' then 'INV' else upper(p_type) end;
  return format('HJF-%s-%s-%s', prefix, y, lpad(n::text, 4, '0'));
end $$;
revoke all on function public.next_ref(text) from public, anon, authenticated;

drop policy if exists documents_insert on public.documents;
create policy documents_insert on public.documents for insert to authenticated
  with check (
    (doc_type = 'receipt'  and public.has_perm('receipts.create')) or
    (doc_type = 'payment'  and public.has_perm('payments.create')) or
    (doc_type = 'contract' and public.has_perm('contracts.create'))
  );

-- رفع النسخة الموقّعة مرة واحدة
drop policy if exists docs_upload_signed on storage.objects;
create policy docs_upload_signed on storage.objects for insert to authenticated
  with check (
    bucket_id = 'documents' and public.has_perm('contracts.create')
    and exists (select 1 from public.documents d
                where d.signed_path is null and d.status = 'issued'
                  and (d.created_by = auth.uid() or public.has_perm('receipts.view_all'))
                  and storage.objects.name like d.doc_type || '/' || extract(year from d.issue_date)::int || '/' || d.ref_no || '-signed.%')
  );
drop policy if exists docs_read_signed on storage.objects;
create policy docs_read_signed on storage.objects for select to authenticated
  using (
    bucket_id = 'documents'
    and exists (select 1 from public.documents d
                where d.signed_path = storage.objects.name
                  and (public.has_perm('receipts.view_all') or d.created_by = auth.uid()))
  );

create or replace function public.attach_signed(p_id uuid, p_path text, p_date date, p_name text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare d public.documents;
begin
  if not public.has_perm('contracts.create') then raise exception 'لا تملك الصلاحية'; end if;
  select * into d from public.documents where id = p_id;
  if not found or d.status <> 'issued' then raise exception 'المستند غير متاح'; end if;
  if d.signed_path is not null then raise exception 'النسخة الموقّعة مؤرشفة مسبقاً'; end if;
  if d.created_by <> auth.uid() and not public.has_perm('receipts.view_all') then raise exception 'لا تملك الصلاحية'; end if;
  if p_path not like d.doc_type || '/' || extract(year from d.issue_date)::int || '/' || d.ref_no || '-signed.%' then raise exception 'مسار غير صحيح'; end if;
  update public.documents set signed_path = p_path, signed_name = left(p_name, 120), signed_at = coalesce(p_date, current_date) where id = p_id;
  insert into public.audit_log(actor, action, target) values (auth.uid(), 'document.signed', d.ref_no);
end $$;
revoke all on function public.attach_signed(uuid, text, date, text) from public, anon;
grant execute on function public.attach_signed(uuid, text, date, text) to authenticated;

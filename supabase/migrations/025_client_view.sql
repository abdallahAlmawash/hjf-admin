-- =====================================================================
-- 025: حساب "عرض للمالك" (client)
--  * دور جديد بلا أي صلاحية من صلاحيات الموظفين، فكل السياسات الحالية لا تعطيه شيئاً
--  * يُربط الحساب بمالك واحد في client_scope، ويقرأ (قراءة فقط) بيانات هذا المالك:
--    عقاراته، عقود إيجاره ودفعاتها ومستأجريها، مصروفاته، كشوفاته وتقاريره،
--    والمستندات المربوطة بملفه (owner_ref) أو سندات دفعات عقاراته، وملفات الصك والكروكي
--  * لا كتابة ولا حذف في أي جدول، ولا يرى القوائم المحفوظة (suggestions) ولا التذكيرات ولا الحسابات
-- =====================================================================

alter type public.staff_role add value if not exists 'client';

create table if not exists public.client_scope (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  owner_id uuid not null references public.pm_owners(id),
  created_at timestamptz not null default now()
);
alter table public.client_scope enable row level security;
revoke all on public.client_scope from anon, authenticated;
grant select on public.client_scope to authenticated;
drop policy if exists client_scope_self on public.client_scope;
create policy client_scope_self on public.client_scope for select to authenticated using (user_id = auth.uid());

-- المالك المربوط بالحساب الحالي (فقط إذا كان دوره client وحسابه فعّال)
create or replace function public.my_client_owner() returns uuid
language sql stable security definer set search_path = public as $$
  select cs.owner_id from public.client_scope cs
  join public.profiles p on p.id = cs.user_id
  where cs.user_id = auth.uid() and p.active and p.role::text = 'client'
$$;
revoke all on function public.my_client_owner() from public, anon;
grant execute on function public.my_client_owner() to authenticated;

-- عقود الإيجار والدفعات التابعة للمالك المربوط
create or replace function public.client_leases() returns setof uuid
language sql stable security definer set search_path = public as $$
  select id from public.pm_leases where owner_id = public.my_client_owner()
$$;
create or replace function public.client_installments() returns setof uuid
language sql stable security definer set search_path = public as $$
  select i.id from public.pm_installments i join public.pm_leases l on l.id = i.lease_id
  where l.owner_id = public.my_client_owner()
$$;
create or replace function public.client_receipt_refs() returns setof text
language sql stable security definer set search_path = public as $$
  select p.receipt_ref from public.pm_inst_payments p
  join public.pm_installments i on i.id = p.installment_id
  join public.pm_leases l on l.id = i.lease_id
  where l.owner_id = public.my_client_owner()
$$;
revoke all on function public.client_leases() from public, anon;
revoke all on function public.client_installments() from public, anon;
revoke all on function public.client_receipt_refs() from public, anon;
grant execute on function public.client_leases() to authenticated;
grant execute on function public.client_installments() to authenticated;
grant execute on function public.client_receipt_refs() to authenticated;

-- ---------- قراءة فقط ----------
drop policy if exists pm_owners_client on public.pm_owners;
create policy pm_owners_client on public.pm_owners for select to authenticated
  using (id = public.my_client_owner());

drop policy if exists pm_properties_client on public.pm_properties;
create policy pm_properties_client on public.pm_properties for select to authenticated
  using (owner_id = public.my_client_owner());

drop policy if exists pm_owner_docs_client on public.pm_owner_docs;
create policy pm_owner_docs_client on public.pm_owner_docs for select to authenticated
  using (owner_id = public.my_client_owner());

drop policy if exists pm_owner_expenses_client on public.pm_owner_expenses;
create policy pm_owner_expenses_client on public.pm_owner_expenses for select to authenticated
  using (owner_id = public.my_client_owner());

drop policy if exists pm_leases_client on public.pm_leases;
create policy pm_leases_client on public.pm_leases for select to authenticated
  using (owner_id = public.my_client_owner());

drop policy if exists pm_tenants_client on public.pm_tenants;
create policy pm_tenants_client on public.pm_tenants for select to authenticated
  using (id in (select tenant_id from public.pm_leases where owner_id = public.my_client_owner()));

drop policy if exists pm_installments_client on public.pm_installments;
create policy pm_installments_client on public.pm_installments for select to authenticated
  using (lease_id in (select public.client_leases()));

drop policy if exists pm_inst_payments_client on public.pm_inst_payments;
create policy pm_inst_payments_client on public.pm_inst_payments for select to authenticated
  using (installment_id in (select public.client_installments()));

drop policy if exists pm_ejar_client on public.pm_ejar_payments;
create policy pm_ejar_client on public.pm_ejar_payments for select to authenticated
  using (installment_id in (select public.client_installments()));

-- المستندات: المربوطة بملف المالك، أو سندات القبض لدفعات عقاراته
drop policy if exists documents_client on public.documents;
create policy documents_client on public.documents for select to authenticated
  using (deleted_at is null and public.my_client_owner() is not null and (
    data->>'owner_ref' = public.my_client_owner()::text
    or ref_no in (select public.client_receipt_refs())));

-- الملفات: PDF المستندات أعلاه، وصك وكروكي عقاراته، وملف عقود إيجاره
drop policy if exists client_file_read on storage.objects;
create policy client_file_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and public.my_client_owner() is not null and (
    exists (select 1 from public.documents d
            where (d.pdf_path = storage.objects.name or d.signed_path = storage.objects.name)
              and d.deleted_at is null
              and (d.data->>'owner_ref' = public.my_client_owner()::text or d.ref_no in (select public.client_receipt_refs())))
    or exists (select 1 from public.pm_properties p where p.owner_id = public.my_client_owner()
               and storage.objects.name in (p.deed_path, p.sketch_path))
    or exists (select 1 from public.pm_leases l where l.owner_id = public.my_client_owner()
               and storage.objects.name = l.file_path)));

-- القوائم المحفوظة فيها أسماء وبيانات عملاء آخرين: لا يراها حساب العرض
drop policy if exists sg_read on public.suggestions;
create policy sg_read on public.suggestions for select to authenticated
  using (public.my_role() is not null and public.my_role()::text <> 'client');
drop policy if exists sg_ins on public.suggestions;
create policy sg_ins on public.suggestions for insert to authenticated
  with check (public.my_role() is not null and public.my_role()::text not in ('viewer','client') and created_by = auth.uid());
drop policy if exists sg_del on public.suggestions;
create policy sg_del on public.suggestions for delete to authenticated
  using (public.my_role() is not null and public.my_role()::text not in ('viewer','client'));

-- مستندات "حسابي": لا رفع لحساب العرض
drop policy if exists staff_files_ins_own on public.staff_files;
create policy staff_files_ins_own on public.staff_files for insert to authenticated
  with check (staff_id = auth.uid() and uploaded_by = auth.uid() and public.my_role()::text <> 'client'
              and path ~ ('^staff/' || auth.uid()::text || '/[0-9a-f-]{36}\.(pdf|jpg|png)$'));
drop policy if exists staff_file_upload_own on storage.objects;
create policy staff_file_upload_own on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and public.my_role()::text <> 'client'
              and storage.objects.name ~ ('^staff/' || auth.uid()::text || '/[0-9a-f-]{36}\.(pdf|jpg|png)$'));

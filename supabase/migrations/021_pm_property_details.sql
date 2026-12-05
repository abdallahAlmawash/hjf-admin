-- =====================================================================
-- 021: كل عقارات المالك في "العقارات المُدارة"
--  * نوع التعامل: إدارة وتأجير، أو تسويق (بيع / إيجار / استثمار) مع حالة التسويق والسعر
--  * بيانات الصك: رقمه وتاريخه، المساحة، رقم المخطط، رقم القطعة، الموقع، الأطوال والحدود
--  * ملف الصك (PDF) وصورة الكروكي في الحاوية الخاصة
--  * مصروفات التسويق على العقار: على حساب المالك (تُخصم من كشفه) أو على حساب هجف (للعلم فقط)
-- =====================================================================

alter table public.pm_properties add column if not exists mode text not null default 'manage';
alter table public.pm_properties drop constraint if exists pm_properties_mode_chk;
alter table public.pm_properties add constraint pm_properties_mode_chk check (mode in ('manage','marketing'));

alter table public.pm_properties add column if not exists offer_types text[] not null default '{}';
alter table public.pm_properties drop constraint if exists pm_properties_offer_chk;
alter table public.pm_properties add constraint pm_properties_offer_chk check (offer_types <@ array['sale','rent','invest']::text[]);

alter table public.pm_properties add column if not exists mkt_status text;
alter table public.pm_properties drop constraint if exists pm_properties_mkt_chk;
alter table public.pm_properties add constraint pm_properties_mkt_chk
  check (mkt_status is null or mkt_status in ('preparing','marketing','negotiating','reserved','sold','rented','invested','paused'));

alter table public.pm_properties add column if not exists asking_price numeric(16,2) check (asking_price is null or asking_price >= 0);
alter table public.pm_properties add column if not exists price_note text check (price_note is null or length(price_note) <= 120);
alter table public.pm_properties add column if not exists commission_pct numeric(5,2) check (commission_pct is null or commission_pct between 0 and 100);
alter table public.pm_properties add column if not exists mkt_since date;
alter table public.pm_properties add column if not exists mkt_notes text check (mkt_notes is null or length(mkt_notes) <= 2000);

alter table public.pm_properties add column if not exists deed_date text check (deed_date is null or length(deed_date) <= 30);
alter table public.pm_properties add column if not exists area numeric(14,2) check (area is null or area >= 0);
alter table public.pm_properties add column if not exists plan_no text check (plan_no is null or length(plan_no) <= 40);
alter table public.pm_properties add column if not exists parcel_no text check (parcel_no is null or length(parcel_no) <= 60);
alter table public.pm_properties add column if not exists location_url text check (location_url is null or (length(location_url) <= 500 and location_url ~ '^https://'));
-- [{dir:"شمالاً", len:"20", desc:"شارع عرض 15م"}, ...]
alter table public.pm_properties add column if not exists bounds jsonb not null default '[]'::jsonb;
alter table public.pm_properties drop constraint if exists pm_properties_bounds_chk;
alter table public.pm_properties add constraint pm_properties_bounds_chk check (jsonb_typeof(bounds) = 'array' and pg_column_size(bounds) < 8000);

alter table public.pm_properties add column if not exists deed_path text;
alter table public.pm_properties add column if not exists deed_name text check (deed_name is null or length(deed_name) <= 160);
alter table public.pm_properties add column if not exists sketch_path text;

-- مسارات الملفات: prop/<id>/deed-<n>.pdf و prop/<id>/sketch-<n>.(png|jpg)
create or replace function public.pm_prop_paths() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.deed_path is not null and new.deed_path !~ ('^prop/' || new.id::text || '/deed-[0-9]+\.pdf$') then
    raise exception 'مسار ملف الصك غير صحيح'; end if;
  if new.sketch_path is not null and new.sketch_path !~ ('^prop/' || new.id::text || '/sketch-[0-9]+\.(png|jpg)$') then
    raise exception 'مسار صورة الكروكي غير صحيح'; end if;
  return new;
end $$;
drop trigger if exists pm_prop_paths on public.pm_properties;
create trigger pm_prop_paths before insert or update on public.pm_properties for each row execute function public.pm_prop_paths();

drop policy if exists prop_file_upload on storage.objects;
create policy prop_file_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and public.has_perm('pm.manage')
              and storage.objects.name ~ '^prop/[0-9a-f-]{36}/(deed-[0-9]+\.pdf|sketch-[0-9]+\.(png|jpg))$');
drop policy if exists prop_file_read on storage.objects;
create policy prop_file_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and public.has_perm('pm.view') and storage.objects.name like 'prop/%');

-- مصروفات العقار: التصنيف، وعلى حساب من
alter table public.pm_owner_expenses add column if not exists category text check (category is null or length(category) <= 40);
alter table public.pm_owner_expenses add column if not exists on_owner boolean not null default true;

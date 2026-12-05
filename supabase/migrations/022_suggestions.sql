-- =====================================================================
-- 022: القوائم المحفوظة للحقول المكتوبة يدوياً (البيان، الجهة، البنود، المدينة...)
--  أي قيمة جديدة يكتبها أي مستخدم تُحفظ في قائمة ذلك الحقل وتظهر للجميع في المرة القادمة.
--  الجميع يقرأ، وغير «اطلاع فقط» يضيف ويحذف القيم الخاطئة.
-- =====================================================================
create table if not exists public.suggestions (
  field      text not null check (length(field) between 1 and 60),
  value      text not null check (length(value) between 2 and 600),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (field, value)
);
alter table public.suggestions enable row level security;
grant select, insert, delete on public.suggestions to authenticated;

drop policy if exists sg_read on public.suggestions;
create policy sg_read on public.suggestions for select to authenticated using (public.my_role() is not null);
drop policy if exists sg_ins on public.suggestions;
create policy sg_ins on public.suggestions for insert to authenticated
  with check (public.my_role() is not null and public.my_role() <> 'viewer' and created_by = auth.uid());
drop policy if exists sg_del on public.suggestions;
create policy sg_del on public.suggestions for delete to authenticated
  using (public.my_role() is not null and public.my_role() <> 'viewer');

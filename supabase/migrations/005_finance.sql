-- =====================================================================
-- المالية الداخلية: سجل الصفقات والعمولات (ليست فوترة إلكترونية)
-- =====================================================================
insert into public.role_permissions(role, perm) values
  ('owner','finance.view'),('admin','finance.view'),('accountant','finance.view'),
  ('owner','finance.manage'),('admin','finance.manage'),('accountant','finance.manage')
on conflict do nothing;

create table if not exists public.fin_deals (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 2 and 100),
  deal_type text not null default 'أخرى',
  deal_date date not null,
  client text,
  deal_value numeric(14,2) default 0,
  commission numeric(14,2) not null check (commission > 0),
  employee_id uuid references public.profiles(id),
  employee_pct numeric(5,2) not null default 0 check (employee_pct between 0 and 100),
  receipt_ref text,
  paid_ref text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
alter table public.fin_deals enable row level security;
drop policy if exists fin_deals_read on public.fin_deals;
create policy fin_deals_read on public.fin_deals for select to authenticated
  using (public.has_perm('finance.view') or employee_id = auth.uid());   -- الموظف يرى صفقاته فقط
drop policy if exists fin_deals_ins on public.fin_deals;
create policy fin_deals_ins on public.fin_deals for insert to authenticated with check (public.has_perm('finance.manage'));
drop policy if exists fin_deals_upd on public.fin_deals;
create policy fin_deals_upd on public.fin_deals for update to authenticated using (public.has_perm('finance.manage')) with check (public.has_perm('finance.manage'));

-- المحاسب يحتاج أسماء الموظفين لسجل العمولات
drop policy if exists profiles_finance_read on public.profiles;
create policy profiles_finance_read on public.profiles for select to authenticated using (public.has_perm('finance.view'));

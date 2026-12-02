-- =====================================================================
-- إدارة الأملاك: الملاك، المستأجرون، عقود الإيجار، جدول الدفعات
-- =====================================================================

insert into public.role_permissions(role, perm) values
  ('owner','pm.manage'),('admin','pm.manage'),('accountant','pm.manage'),
  ('agent','pm.view'),('viewer','pm.view'),
  ('owner','pm.view'),('admin','pm.view'),('accountant','pm.view')
on conflict do nothing;

create table if not exists public.pm_owners (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (length(full_name) between 2 and 120),
  national_id text, phone text, iban text,
  mgmt_fee_pct numeric(5,2) not null default 5 check (mgmt_fee_pct between 0 and 100),
  notes text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);

create table if not exists public.pm_tenants (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (length(full_name) between 2 and 120),
  national_id text, phone text, notes text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);

create table if not exists public.pm_leases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.pm_owners(id),
  tenant_id uuid not null references public.pm_tenants(id),
  unit_label text not null,                 -- العقار / الوحدة (نص حر حتى يُبنى قسم العقارات)
  ejar_no text,                             -- رقم العقد في منصة إيجار
  start_date date not null, end_date date not null check (end_date > start_date),
  annual_rent numeric(14,2) not null check (annual_rent > 0),
  cycle text not null check (cycle in ('monthly','quarterly','semiannual','annual')),
  deposit numeric(14,2) default 0,
  status text not null default 'active' check (status in ('active','ended','terminated')),
  notes text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);

create table if not exists public.pm_installments (
  id uuid primary key default gen_random_uuid(),
  lease_id uuid not null references public.pm_leases(id) on delete cascade,
  seq int not null,
  due_date date not null,
  amount numeric(14,2) not null check (amount > 0),
  paid_at date,
  receipt_ref text,                         -- رقم سند القبض المرتبط
  unique (lease_id, seq)
);
create index if not exists pm_inst_due on public.pm_installments(due_date) where paid_at is null;

-- مصروفات على عقار المالك (صيانة، كهرباء مشتركة ...) تخصم في كشف حساب المالك
create table if not exists public.pm_owner_expenses (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.pm_owners(id),
  lease_id uuid references public.pm_leases(id),
  spent_on date not null, description text not null, amount numeric(14,2) not null check (amount > 0),
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['pm_owners','pm_tenants','pm_leases','pm_installments','pm_owner_expenses'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t||'_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.has_perm(''pm.view''))', t||'_read', t);
    execute format('drop policy if exists %I on public.%I', t||'_write', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.has_perm(''pm.manage''))', t||'_write', t);
    execute format('drop policy if exists %I on public.%I', t||'_upd', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.has_perm(''pm.manage'')) with check (public.has_perm(''pm.manage''))', t||'_upd', t);
  end loop;
end $$;
-- لا حذف من المتصفح؛ العقد يُنهى بتغيير حالته.

-- تسجيل دفعة كمدفوعة بعد إصدار سند القبض (يسمح بها لمن يملك إصدار السندات)
create or replace function public.mark_installment_paid(p_id uuid, p_ref text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare d public.documents;
begin
  if not public.has_perm('receipts.create') then raise exception 'لا تملك الصلاحية'; end if;
  select * into d from public.documents where ref_no = p_ref and doc_type = 'receipt' and status = 'issued';
  if not found then raise exception 'السند غير موجود'; end if;
  if d.created_by <> auth.uid() and not public.has_perm('pm.manage') then raise exception 'لا تملك الصلاحية'; end if;
  update public.pm_installments set paid_at = d.issue_date, receipt_ref = d.ref_no where id = p_id and paid_at is null;
end $$;
revoke all on function public.mark_installment_paid(uuid, text) from public, anon;
grant execute on function public.mark_installment_paid(uuid, text) to authenticated;

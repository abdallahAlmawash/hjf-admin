-- =====================================================================
-- 018: إدارة الأملاك كقسم مستقل
--  * العقارات المُدارة: لكل مالك عدة عقارات، ولكل عقار نسبة أتعابه من عقد الإدارة
--  * لا أتعاب إدارة افتراضياً: المالك بدون عقد إدارة = 0٪ (تصفير الملاك الحاليين)
--  * سجل كشوفات الحساب والتقارير الدورية الصادرة، وتعديلها قبل تسليمها للمالك
-- =====================================================================

-- 1) لا أتعاب افتراضية على المالك. الأتعاب تأتي من العقار المُدار فقط.
alter table public.pm_owners alter column mgmt_fee_pct set default 0;
update public.pm_owners set mgmt_fee_pct = 0 where mgmt_fee_pct <> 0;

-- 2) العقارات المُدارة
create table if not exists public.pm_properties (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.pm_owners(id),
  name text not null check (length(trim(name)) between 2 and 120),
  kind text check (kind is null or length(kind) <= 40),
  city text check (city is null or length(city) <= 60),
  district text check (district is null or length(district) <= 80),
  address text check (address is null or length(address) <= 300),
  deed_no text check (deed_no is null or length(deed_no) <= 40),
  units int check (units is null or units between 0 and 10000),
  mgmt_fee_pct numeric(5,2) not null default 0 check (mgmt_fee_pct between 0 and 100),
  contract_ref text check (contract_ref is null or length(contract_ref) <= 40),
  contract_start date, contract_end date,
  status text not null default 'active' check (status in ('active','ended')),
  notes text check (notes is null or length(notes) <= 2000),
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  updated_by uuid, updated_at timestamptz,
  check (contract_end is null or contract_start is null or contract_end >= contract_start)
);
create index if not exists pm_properties_owner on public.pm_properties(owner_id);

alter table public.pm_leases add column if not exists property_id uuid references public.pm_properties(id) on delete set null;
alter table public.pm_owner_expenses add column if not exists property_id uuid references public.pm_properties(id) on delete set null;

-- 3) سجل كشوفات الحساب والتقارير الدورية
create table if not exists public.pm_owner_docs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.pm_owners(id),
  property_id uuid references public.pm_properties(id) on delete set null,
  kind text not null check (kind in ('statement','report')),
  period_from date not null, period_to date not null check (period_to >= period_from),
  title text check (title is null or length(title) <= 200),
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) < 200000),
  net numeric(14,2),
  status text not null default 'issued' check (status in ('issued','delivered')),
  delivered_at timestamptz, delivered_by uuid,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  updated_by uuid, updated_at timestamptz
);
create index if not exists pm_owner_docs_owner on public.pm_owner_docs(owner_id, created_at desc);

do $$ declare t text; begin
  foreach t in array array['pm_properties','pm_owner_docs'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t||'_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.has_perm(''pm.view''))', t||'_read', t);
    execute format('drop policy if exists %I on public.%I', t||'_write', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.has_perm(''pm.manage''))', t||'_write', t);
    execute format('drop policy if exists %I on public.%I', t||'_upd', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.has_perm(''pm.manage'')) with check (public.has_perm(''pm.manage''))', t||'_upd', t);
    execute format('drop trigger if exists trg_to_trash on public.%I', t);
    execute format('create trigger trg_to_trash before delete on public.%I for each row execute function public.to_trash()', t);
  end loop;
end $$;

-- ختم التعديل، والكشف المسلَّم للمالك لا يُعدَّل
create or replace function public.pm_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    new.created_by := old.created_by; new.created_at := old.created_at;
    new.updated_by := auth.uid(); new.updated_at := now();
    if tg_table_name = 'pm_owner_docs' then
      if old.status = 'delivered' and not (new.status = 'issued' and public.has_perm('docs.restore')) then
        raise exception 'سُلِّم هذا للمالك ولا يُعدَّل. أصدر جديداً بدلاً منه' using errcode = 'P0001';
      end if;
      if new.status = 'delivered' and old.status = 'issued' then new.delivered_at := now(); new.delivered_by := auth.uid(); end if;
      if new.status = 'issued' then new.delivered_at := null; new.delivered_by := null; end if;
      new.owner_id := old.owner_id; new.kind := old.kind;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists pm_properties_stamp on public.pm_properties;
create trigger pm_properties_stamp before update on public.pm_properties for each row execute function public.pm_stamp();
drop trigger if exists pm_owner_docs_stamp on public.pm_owner_docs;
create trigger pm_owner_docs_stamp before update on public.pm_owner_docs for each row execute function public.pm_stamp();

-- 4) الحذف إلى السلة: نفس دالة 013 مع العقارات والسجل
create or replace function public.delete_item(p_table text, p_id uuid, p_code text, p_reason text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare need text; n int;
begin
  need := case p_table
    when 'org_reminders' then 'pm.manage'
    when 'pm_owner_expenses' then 'pm.manage'
    when 'pm_leases' then 'pm.manage'
    when 'pm_properties' then 'pm.manage'
    when 'pm_owner_docs' then 'pm.manage'
    when 'fin_deals' then 'finance.manage'
    when 'fin_entries' then 'finance.manage'
    when 'gl_entries' then 'ledger.private'
    when 'staff_files' then 'staff.files'
    when 'drafts' then '-'
  end;
  if need is null then raise exception 'هذا النوع لا يُحذف'; end if;
  if p_table = 'drafts' then
    if not exists (select 1 from drafts where id = p_id and (created_by = auth.uid() or public.has_perm('docs.restore'))) then
      raise exception 'لا تملك الصلاحية'; end if;
  elsif not public.has_perm(need) then raise exception 'لا تملك الصلاحية'; end if;
  if coalesce(length(trim(p_code)), 0) < 2 or coalesce(length(trim(p_reason)), 0) < 3 then raise exception 'اختر سبب الحذف واكتب التفاصيل'; end if;
  if p_table = 'fin_deals' and exists (select 1 from fin_deals where id = p_id and paid_ref is not null) then
    raise exception 'الصفقة صُرفت عمولتها. ألغِ سند الصرف أولاً'; end if;
  if p_table = 'pm_leases' and exists (select 1 from pm_installments i join pm_inst_payments p on p.installment_id = i.id where i.lease_id = p_id) then
    raise exception 'على العقد دفعات محصّلة بسندات. ألغِ السندات أولاً أو أنهِ العقد بدلاً من حذفه'; end if;
  if p_table = 'pm_properties' and exists (select 1 from pm_leases where property_id = p_id) then
    raise exception 'على العقار عقود إيجار مربوطة. غيّر حالته إلى «انتهت الإدارة» بدلاً من حذفه' using errcode = 'P0001'; end if;
  if p_table = 'pm_owner_docs' and exists (select 1 from pm_owner_docs where id = p_id and status = 'delivered') and not public.has_perm('docs.restore') then
    raise exception 'سُلِّم هذا للمالك. المدير العام فقط يحذفه'; end if;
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

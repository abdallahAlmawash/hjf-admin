-- =====================================================================
-- 016: سداد عبر منصة إيجار على دفعات (كامل أو جزئي، والتاريخ اختياري)
-- لا سند ولا قيد ولا إيراد: المستأجر يدفع للمالك مباشرة
-- =====================================================================
create table if not exists public.pm_ejar_payments (
  id uuid primary key default gen_random_uuid(),
  installment_id uuid not null references public.pm_installments(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  paid_on date,
  created_by uuid not null default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists pm_ejar_payments_inst on public.pm_ejar_payments(installment_id);
alter table public.pm_ejar_payments enable row level security;
drop policy if exists pm_ejar_read on public.pm_ejar_payments;
create policy pm_ejar_read on public.pm_ejar_payments for select to authenticated using (public.has_perm('pm.view'));
revoke all on public.pm_ejar_payments from anon, authenticated;
grant select on public.pm_ejar_payments to authenticated;
drop trigger if exists trg_to_trash on public.pm_ejar_payments;
create trigger trg_to_trash before delete on public.pm_ejar_payments for each row execute function public.to_trash();

-- ما سُجّل سابقاً كمسدد بالكامل عبر إيجار ينتقل إلى السجل الجديد
insert into public.pm_ejar_payments(installment_id, amount, paid_on, created_by)
select i.id, i.amount - i.paid_amount, i.ejar_paid_on, coalesce(i.ejar_marked_by, '00000000-0000-0000-0000-000000000000'::uuid)
from public.pm_installments i
where i.ejar_paid_on is not null and i.amount - i.paid_amount > 0
  and not exists (select 1 from public.pm_ejar_payments e where e.installment_id = i.id);
update public.pm_installments set ejar_paid_on = null, ejar_marked_by = null where ejar_paid_on is not null;
drop trigger if exists pm_inst_ejar_guard on public.pm_inst_payments;
drop function if exists public.pm_inst_ejar_guard();
drop function if exists public.mark_installment_ejar(uuid, date, boolean);

create or replace function public.pm_inst_remaining(p_id uuid) returns numeric
language sql stable security definer set search_path = public, extensions as $$
  select i.amount - i.paid_amount - coalesce((select sum(e.amount) from pm_ejar_payments e where e.installment_id = i.id), 0)
  from pm_installments i where i.id = p_id
$$;

-- p_amount فارغ = سداد كامل المتبقي
create or replace function public.add_ejar_payment(p_id uuid, p_amount numeric, p_date date) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare i public.pm_installments; l public.pm_leases; rem numeric; amt numeric;
begin
  if not public.has_perm('pm.manage') then raise exception 'لا تملك الصلاحية'; end if;
  select * into i from public.pm_installments where id = p_id for update;
  if not found then raise exception 'الدفعة غير موجودة'; end if;
  select * into l from public.pm_leases where id = i.lease_id;
  rem := public.pm_inst_remaining(p_id);
  if rem <= 0.009 then raise exception 'الدفعة مسددة بالكامل'; end if;
  amt := coalesce(p_amount, rem);
  if amt <= 0 then raise exception 'اكتب المبلغ المسدد'; end if;
  if amt > rem + 0.009 then raise exception 'المبلغ (%) أكبر من المتبقي على الدفعة (%)', amt, rem; end if;
  if p_date is not null and p_date > (now() at time zone 'Asia/Riyadh')::date then raise exception 'تاريخ السداد في المستقبل'; end if;
  insert into public.pm_ejar_payments(installment_id, amount, paid_on) values (p_id, round(amt, 2), p_date);
  insert into audit_log(actor, action, target, details) values (auth.uid(), 'pm.ejar_paid', l.unit_label, jsonb_build_object('due', i.due_date, 'amount', amt, 'paid_on', p_date));
end $$;
revoke all on function public.add_ejar_payment(uuid, numeric, date) from public, anon;
grant execute on function public.add_ejar_payment(uuid, numeric, date) to authenticated;

-- التراجع عن سداد مسجل بالخطأ: يُنقل إلى سلة المحذوفات
create or replace function public.undo_ejar_payment(p_payment uuid) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if not public.has_perm('pm.manage') then raise exception 'لا تملك الصلاحية'; end if;
  perform set_config('hjf.reason_code', 'تراجع عن سداد عبر إيجار', true);
  perform set_config('hjf.reason', 'سُجّل بالخطأ', true);
  delete from public.pm_ejar_payments where id = p_payment;
  if not found then raise exception 'السداد غير موجود'; end if;
end $$;
revoke all on function public.undo_ejar_payment(uuid) from public, anon;
grant execute on function public.undo_ejar_payment(uuid) to authenticated;

-- سند القبض لا يتجاوز المتبقي بعد ما سُدّد عبر إيجار
create or replace function public.mark_installment_paid(p_id uuid, p_ref text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare d public.documents; i public.pm_installments; remaining numeric;
begin
  if not public.has_perm('receipts.create') then raise exception 'لا تملك الصلاحية'; end if;
  select * into d from public.documents where ref_no = p_ref and doc_type = 'receipt' and status = 'issued';
  if not found then raise exception 'السند غير موجود'; end if;
  if d.created_by <> auth.uid() and not public.has_perm('pm.manage') then raise exception 'لا تملك الصلاحية'; end if;
  select * into i from public.pm_installments where id = p_id for update;
  if not found then raise exception 'الدفعة غير موجودة'; end if;
  if exists (select 1 from public.pm_inst_payments where receipt_ref = d.ref_no) then raise exception 'هذا السند مربوط بدفعة أخرى'; end if;
  remaining := public.pm_inst_remaining(p_id);
  if remaining <= 0.009 then raise exception 'الدفعة مسددة بالكامل'; end if;
  if d.amount > remaining + 0.009 then raise exception 'مبلغ السند (%) أكبر من المتبقي على الدفعة (%)', d.amount, remaining; end if;
  insert into public.pm_inst_payments(installment_id, receipt_ref, amount, paid_on) values (p_id, d.ref_no, d.amount, d.issue_date);
  perform public.pm_inst_recalc(p_id);
end $$;

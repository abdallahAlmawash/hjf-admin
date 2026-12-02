-- =====================================================================
-- 015: دفعة سُدّدت عبر منصة إيجار (المستأجر يدفع للمالك مباشرة)
-- تُقفل الدفعة وتختفي من المتأخرات والتنبيهات، بدون سند ولا قيد ولا إيراد ولا أمانة للمالك
-- =====================================================================
alter table public.pm_installments add column if not exists ejar_paid_on date;
alter table public.pm_installments add column if not exists ejar_marked_by uuid;

create or replace function public.mark_installment_ejar(p_id uuid, p_date date, p_undo boolean default false) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare i public.pm_installments; l public.pm_leases;
begin
  if not public.has_perm('pm.manage') then raise exception 'لا تملك الصلاحية'; end if;
  select * into i from public.pm_installments where id = p_id for update;
  if not found then raise exception 'الدفعة غير موجودة'; end if;
  select * into l from public.pm_leases where id = i.lease_id;
  if p_undo then
    if i.ejar_paid_on is null then raise exception 'الدفعة غير مسجلة كمسددة عبر إيجار'; end if;
    update public.pm_installments set ejar_paid_on = null, ejar_marked_by = null where id = p_id;
    insert into audit_log(actor, action, target, details) values (auth.uid(), 'pm.ejar_undo', l.unit_label, jsonb_build_object('due', i.due_date));
    return;
  end if;
  if i.ejar_paid_on is not null then raise exception 'الدفعة مسجلة مسبقاً كمسددة عبر إيجار'; end if;
  if i.amount - i.paid_amount <= 0.009 then raise exception 'الدفعة مسددة بالكامل بسندات'; end if;
  if p_date is null or p_date > (now() at time zone 'Asia/Riyadh')::date then raise exception 'تاريخ السداد غير صحيح'; end if;
  update public.pm_installments set ejar_paid_on = p_date, ejar_marked_by = auth.uid() where id = p_id;
  insert into audit_log(actor, action, target, details) values (auth.uid(), 'pm.ejar_paid', l.unit_label, jsonb_build_object('due', i.due_date, 'paid_on', p_date));
end $$;
revoke all on function public.mark_installment_ejar(uuid, date, boolean) from public, anon;
grant execute on function public.mark_installment_ejar(uuid, date, boolean) to authenticated;

-- دفعة مقفلة عبر إيجار لا يُربط بها سند قبض
create or replace function public.pm_inst_ejar_guard() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  if exists (select 1 from public.pm_installments where id = new.installment_id and ejar_paid_on is not null) then
    raise exception 'هذه الدفعة مسجلة كمسددة عبر إيجار. تراجع عن ذلك أولاً إن كان التحصيل عن طريقنا';
  end if;
  return new;
end $$;
drop trigger if exists pm_inst_ejar_guard on public.pm_inst_payments;
create trigger pm_inst_ejar_guard before insert on public.pm_inst_payments for each row execute function public.pm_inst_ejar_guard();

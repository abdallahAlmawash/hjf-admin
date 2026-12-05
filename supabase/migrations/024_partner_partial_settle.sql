-- =====================================================================
-- 024: «تم التحويل» للشريك: كامل المستحق، أو ٥٠٪، أو جزء بمبلغ يُكتب، مع عمولة تحويل اختيارية
--  التحويل يغطي المبالغ من الأقدم للأحدث. المبلغ اللي يتغطى جزء منه ينقسم سطرين بنفس بياناته:
--  الجزء المحوَّل (تم التحويل) والباقي (مستحق له)، فمجموع المصروف ما يتغير.
--  كل جزء ينزل في الحركات سطر مدفوعات بنوعه، والعمولة سطر «عمولة تحويل» بعدها.
--  التراجع يرجع الجزء مستحقاً ويدمجه مع باقيه، ويلغي سطر العمولة لما يتراجع عن كل التحويل.
-- =====================================================================

alter table public.gl_partner_claims add column if not exists split_from uuid;
alter table public.gl_partner_claims add column if not exists settle_batch uuid;

-- p_amount فارغ = كامل المبالغ المختارة
create or replace function public.settle_partner_claims2(p_ids uuid[], p_amount numeric, p_date date, p_ref text, p_fee numeric)
returns int
language plpgsql security definer set search_path = public, extensions as $$
declare c record; g uuid; n int := 0; tot numeric; rem numeric; part numeric; b uuid := gen_random_uuid();
        r text := nullif(left(trim(coalesce(p_ref, '')), 60), ''); pname text; pid uuid; fee numeric := round(coalesce(p_fee, 0), 2);
begin
  if not public.has_perm('ledger.private') then raise exception 'لا تملك الصلاحية' using errcode = '42501'; end if;
  if p_date is null then raise exception 'اختر تاريخ التحويل' using errcode = 'P0001'; end if;
  if fee < 0 or fee > 1000 then raise exception 'عمولة التحويل غير صحيحة' using errcode = 'P0001'; end if;
  select coalesce(sum(amount), 0) into tot from gl_partner_claims where id = any(p_ids) and status = 'open';
  if tot <= 0 then raise exception 'لا توجد مبالغ مستحقة مفتوحة للتحويل' using errcode = 'P0001'; end if;
  rem := round(coalesce(p_amount, tot), 2);
  if rem <= 0 then raise exception 'اكتب المبلغ المحوَّل' using errcode = 'P0001'; end if;
  if rem > tot then raise exception 'المبلغ المحوَّل أكبر من المستحق المختار (%)', tot using errcode = 'P0001'; end if;
  perform set_config('hjf.pc_settle', '1', true);
  for c in select pc.*, p.name as partner_name from gl_partner_claims pc join gl_partners p on p.id = pc.partner_id
            where pc.id = any(p_ids) and pc.status = 'open' order by pc.paid_on, pc.created_at, pc.id for update of pc loop
    exit when rem <= 0;
    part := least(rem, c.amount);
    if part < c.amount then
      -- الباقي يبقى مستحقاً بنفس بيانات المبلغ الأصلي
      insert into gl_partner_claims(partner_id, paid_on, amount, category, description, ref, note, file_path, file_name, status,
                                    reviewed_by, reviewed_at, split_from, created_by, created_at)
      values (c.partner_id, c.paid_on, c.amount - part, c.category, c.description, c.ref, c.note, c.file_path, c.file_name, 'open',
              c.reviewed_by, c.reviewed_at, coalesce(c.split_from, c.id), c.created_by, c.created_at);
    end if;
    insert into gl_entries(entry_date, name, description, note, ref, debit, credit, category, src_ref, extra)
    values (p_date, c.partner_name,
            concat_ws(' · ', case when part < c.amount then 'تحويل جزء من مستحق الشريك ' else 'تحويل مستحق للشريك ' end || c.partner_name, nullif(c.description, '')),
            concat_ws(' · ', 'دفعه الشريك من حسابه بتاريخ ' || to_char(c.paid_on, 'YYYY-MM-DD'), nullif(c.ref, '')),
            r, 0, part, c.category,
            'PCL-' || c.id::text || '-' || to_char(clock_timestamp(), 'YYMMDDHH24MISSUS'),
            jsonb_build_object('partner_id', c.partner_id, 'partner_name', c.partner_name, 'claim_id', c.id, 'partner_paid_on', c.paid_on, 'settle_batch', b))
    returning id into g;
    update gl_partner_claims set amount = part, status = 'settled', settled_on = p_date, settle_ref = r,
           settle_gl_id = g, settled_by = auth.uid(), settle_batch = b,
           split_from = case when part < c.amount then coalesce(c.split_from, c.id) else c.split_from end
     where id = c.id;
    rem := rem - part; n := n + 1; pname := c.partner_name; pid := c.partner_id;
  end loop;
  perform set_config('hjf.pc_settle', '', true);
  if fee > 0 then
    insert into gl_entries(entry_date, name, description, note, ref, debit, credit, src_ref, extra)
    values (p_date, pname, 'عمولة تحويل', 'عمولة تحويل مستحق الشريك ' || pname, r, 0, fee, 'PCF-' || b::text,
            jsonb_build_object('partner_id', pid, 'partner_name', pname, 'settle_batch', b));
  end if;
  insert into audit_log(actor, action, target, details)
  values (auth.uid(), 'partner.settle', 'حسابات الشركاء', jsonb_build_object('count', n, 'date', p_date, 'amount', coalesce(p_amount, tot), 'fee', fee));
  return n;
end $$;
revoke all on function public.settle_partner_claims2(uuid[], numeric, date, text, numeric) from public, anon;
grant execute on function public.settle_partner_claims2(uuid[], numeric, date, text, numeric) to authenticated;

-- الدالة القديمة تبقى للتوافق: تحويل كامل بدون عمولة
create or replace function public.settle_partner_claims(p_ids uuid[], p_date date, p_ref text) returns int
language sql security definer set search_path = public as $$ select public.settle_partner_claims2(p_ids, null, p_date, p_ref, 0) $$;

create or replace function public.unsettle_partner_claim(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare c gl_partner_claims; s gl_partner_claims; why text;
begin
  if not public.has_perm('ledger.private') then raise exception 'لا تملك الصلاحية' using errcode = '42501'; end if;
  if coalesce(length(trim(p_reason)), 0) < 3 then raise exception 'اكتب سبب التراجع' using errcode = 'P0001'; end if;
  select * into c from gl_partner_claims where id = p_id for update;
  if c.id is null or c.status <> 'settled' then raise exception 'هذا المستحق غير مُسوّى' using errcode = 'P0001'; end if;
  why := left('تراجع عن تحويل مستحق الشريك: ' || trim(p_reason), 500);
  update gl_entries set voided = true, void_reason = why where id = c.settle_gl_id;
  perform set_config('hjf.pc_settle', '1', true);
  update gl_partner_claims set status = 'open', settled_on = null, settle_ref = null, settle_gl_id = null, settled_by = null, settle_batch = null where id = p_id;
  -- يرجع الجزء لباقيه المستحق فيصير سطراً واحداً كما كان
  if c.split_from is not null then
    select * into s from gl_partner_claims
     where status = 'open' and id <> c.id and coalesce(split_from, id) = c.split_from
     order by (id = c.split_from) desc, created_at limit 1 for update;
    if s.id is not null then
      update gl_partner_claims set amount = s.amount + c.amount where id = s.id;
      delete from gl_partner_claims where id = c.id;
    end if;
  end if;
  perform set_config('hjf.pc_settle', '', true);
  -- العمولة تُلغى لما يُتراجع عن كل مبالغ نفس التحويل
  if c.settle_batch is not null and not exists (select 1 from gl_partner_claims where settle_batch = c.settle_batch and status = 'settled') then
    update gl_entries set voided = true, void_reason = why where src_ref = 'PCF-' || c.settle_batch::text and not voided;
  end if;
  insert into audit_log(actor, action, target, details) values (auth.uid(), 'partner.unsettle', 'حسابات الشركاء', jsonb_build_object('reason', p_reason, 'amount', c.amount));
end $$;
revoke all on function public.unsettle_partner_claim(uuid, text) from public, anon;
grant execute on function public.unsettle_partner_claim(uuid, text) to authenticated;

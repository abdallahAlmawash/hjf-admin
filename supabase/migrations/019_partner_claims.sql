-- =====================================================================
-- 019: حسابات الشركاء داخل دفتر المدير المالي
--  مصروف دفعه شريك من حسابه الخاص عن الشركة يُسجَّل "مستحقاً للشريك" (دين على الشركة)
--  ولا ينقص رصيد بنك الشركة. لما يحوّل المدير المالي المبلغ للشريك يضغط "تم التحويل"،
--  فينزل في الدفتر سطر مدفوعات بنفس نوع المصروف ويخصم من رصيد الشركة.
--  المصروف يُحسب في الربح مرة واحدة فقط بتاريخ دفع الشريك، والتحويل حركة نقدية تسدد الدين.
--  الصلاحيات نفس الدفتر: ledger.private يضيف ويسوّي، و ledger.view اطلاع.
-- =====================================================================

create table if not exists public.gl_partners (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 120),
  staff_id uuid,
  active boolean not null default true,
  sort int not null default 0,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
alter table public.gl_partners enable row level security;
drop policy if exists glp_read on public.gl_partners;
create policy glp_read on public.gl_partners for select to authenticated using (public.has_perm('ledger.private') or public.has_perm('ledger.view'));
drop policy if exists glp_ins on public.gl_partners;
create policy glp_ins on public.gl_partners for insert to authenticated with check (public.has_perm('ledger.private'));
drop policy if exists glp_upd on public.gl_partners;
create policy glp_upd on public.gl_partners for update to authenticated using (public.has_perm('ledger.private')) with check (public.has_perm('ledger.private'));
revoke all on public.gl_partners from anon, authenticated;
grant select, insert, update on public.gl_partners to authenticated;
grant all on public.gl_partners to service_role;

create table if not exists public.gl_partner_claims (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references public.gl_partners(id),
  paid_on date not null,
  amount numeric(16,2) not null check (amount > 0),
  category text not null check (length(category) <= 60),
  description text check (description is null or length(description) <= 500),
  ref text check (ref is null or length(ref) <= 60),
  note text check (note is null or length(note) <= 1000),
  file_path text check (file_path is null or file_path ~ '^partner/[0-9a-f-]{36}\.(pdf|jpg|jpeg|png|webp|heic)$'),
  file_name text check (file_name is null or length(file_name) <= 200),
  status text not null default 'open' check (status in ('open','settled','void')),
  void_reason text check (void_reason is null or length(void_reason) <= 500),
  settled_on date,
  settle_ref text check (settle_ref is null or length(settle_ref) <= 60),
  settle_gl_id uuid,
  settled_by uuid,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  updated_by uuid, updated_at timestamptz
);
create index if not exists gl_partner_claims_partner on public.gl_partner_claims(partner_id, paid_on);
alter table public.gl_partner_claims enable row level security;
drop policy if exists glpc_read on public.gl_partner_claims;
create policy glpc_read on public.gl_partner_claims for select to authenticated using (public.has_perm('ledger.private') or public.has_perm('ledger.view'));
drop policy if exists glpc_ins on public.gl_partner_claims;
create policy glpc_ins on public.gl_partner_claims for insert to authenticated with check (public.has_perm('ledger.private') and status = 'open' and settle_gl_id is null);
drop policy if exists glpc_upd on public.gl_partner_claims;
create policy glpc_upd on public.gl_partner_claims for update to authenticated using (public.has_perm('ledger.private')) with check (public.has_perm('ledger.private'));
revoke all on public.gl_partner_claims from anon, authenticated;
grant select, insert, update on public.gl_partner_claims to authenticated;
grant all on public.gl_partner_claims to service_role;

-- التعديل المباشر مسموح فقط على المستحق المفتوح، وحقول التسوية لا تتغير إلا من دوال التسوية
create or replace function public.gl_partner_claims_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if current_setting('hjf.pc_settle', true) = '1' then
    new.updated_by := auth.uid(); new.updated_at := now(); return new;
  end if;
  if old.status <> 'open' then raise exception 'هذا المستحق مُسوّى أو ملغى ولا يُعدّل. تراجع عن التسوية أولاً' using errcode = 'P0001'; end if;
  if new.status = 'settled' or new.settle_gl_id is distinct from old.settle_gl_id or new.settled_on is distinct from old.settled_on then
    raise exception 'التسوية تتم من زر «تم التحويل» فقط' using errcode = 'P0001';
  end if;
  if new.status = 'void' and coalesce(length(trim(new.void_reason)), 0) < 3 then raise exception 'اكتب سبب الإلغاء' using errcode = 'P0001'; end if;
  new.created_by := old.created_by; new.created_at := old.created_at;
  new.updated_by := auth.uid(); new.updated_at := now();
  insert into audit_log(actor, action, target, details) values (auth.uid(), case when new.status = 'void' then 'partner.void' else 'partner.update' end, 'حسابات الشركاء', jsonb_build_object('amount', new.amount));
  return new;
end $$;
drop trigger if exists gl_partner_claims_guard on public.gl_partner_claims;
create trigger gl_partner_claims_guard before update on public.gl_partner_claims for each row execute function public.gl_partner_claims_guard();

-- تم التحويل: سطر مدفوعات في الدفتر لكل مستحق، بنفس نوعه، ويخصم من رصيد الشركة
create or replace function public.settle_partner_claims(p_ids uuid[], p_date date, p_ref text) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare c record; g uuid; n int := 0;
begin
  if not public.has_perm('ledger.private') then raise exception 'لا تملك الصلاحية' using errcode = '42501'; end if;
  if p_date is null then raise exception 'اختر تاريخ التحويل' using errcode = 'P0001'; end if;
  perform set_config('hjf.pc_settle', '1', true);
  for c in select pc.*, p.name as partner_name from gl_partner_claims pc join gl_partners p on p.id = pc.partner_id
            where pc.id = any(p_ids) and pc.status = 'open' order by pc.paid_on, pc.created_at for update of pc loop
    insert into gl_entries(entry_date, name, description, note, ref, debit, credit, category, src_ref, extra)
    values (p_date, c.partner_name, concat_ws(' · ', 'تحويل مستحق للشريك ' || c.partner_name, nullif(c.description, '')),
            concat_ws(' · ', 'دفعه الشريك من حسابه بتاريخ ' || to_char(c.paid_on, 'YYYY-MM-DD'), nullif(c.ref, '')),
            nullif(left(trim(coalesce(p_ref, '')), 60), ''), 0, c.amount, c.category,
            'PCL-' || c.id::text || '-' || to_char(clock_timestamp(), 'YYMMDDHH24MISSMS'),
            jsonb_build_object('partner_id', c.partner_id, 'partner_name', c.partner_name, 'claim_id', c.id, 'partner_paid_on', c.paid_on))
    returning id into g;
    update gl_partner_claims set status = 'settled', settled_on = p_date, settle_ref = nullif(left(trim(coalesce(p_ref, '')), 60), ''),
           settle_gl_id = g, settled_by = auth.uid() where id = c.id;
    n := n + 1;
  end loop;
  perform set_config('hjf.pc_settle', '', true);
  if n = 0 then raise exception 'لا توجد مبالغ مستحقة مفتوحة للتحويل' using errcode = 'P0001'; end if;
  insert into audit_log(actor, action, target, details) values (auth.uid(), 'partner.settle', 'حسابات الشركاء', jsonb_build_object('count', n, 'date', p_date));
  return n;
end $$;
revoke all on function public.settle_partner_claims(uuid[], date, text) from public, anon;
grant execute on function public.settle_partner_claims(uuid[], date, text) to authenticated;

-- تراجع عن التحويل (لو سُجّل بالخطأ): سطر الدفتر يصير "ملغى" والمستحق يرجع مفتوحاً
create or replace function public.unsettle_partner_claim(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare c gl_partner_claims;
begin
  if not public.has_perm('ledger.private') then raise exception 'لا تملك الصلاحية' using errcode = '42501'; end if;
  if coalesce(length(trim(p_reason)), 0) < 3 then raise exception 'اكتب سبب التراجع' using errcode = 'P0001'; end if;
  select * into c from gl_partner_claims where id = p_id for update;
  if c.id is null or c.status <> 'settled' then raise exception 'هذا المستحق غير مُسوّى' using errcode = 'P0001'; end if;
  update gl_entries set voided = true, void_reason = left('تراجع عن تحويل مستحق الشريك: ' || trim(p_reason), 500) where id = c.settle_gl_id;
  perform set_config('hjf.pc_settle', '1', true);
  update gl_partner_claims set status = 'open', settled_on = null, settle_ref = null, settle_gl_id = null, settled_by = null where id = p_id;
  perform set_config('hjf.pc_settle', '', true);
  insert into audit_log(actor, action, target, details) values (auth.uid(), 'partner.unsettle', 'حسابات الشركاء', jsonb_build_object('reason', p_reason));
end $$;
revoke all on function public.unsettle_partner_claim(uuid, text) from public, anon;
grant execute on function public.unsettle_partner_claim(uuid, text) to authenticated;

-- إيصال المصروف (صورة أو PDF) في الحاوية الخاصة
drop policy if exists partner_upload on storage.objects;
create policy partner_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and public.has_perm('ledger.private')
              and storage.objects.name ~ '^partner/[0-9a-f-]{36}\.(pdf|jpg|jpeg|png|webp|heic)$');
drop policy if exists partner_read on storage.objects;
create policy partner_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and (public.has_perm('ledger.private') or public.has_perm('ledger.view')) and storage.objects.name like 'partner/%');

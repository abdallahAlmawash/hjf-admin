-- =====================================================================
-- 020: مطالبات الشركاء: كل شريك يرفع بنفسه مبلغاً دفعه من حسابه (المبلغ، ملاحظة، مرفق)
--  تبقى "بانتظار المراجعة" ولا تدخل الأرصدة، حتى يعتمدها المدير المالي ويحدد نوعها.
--  بعد الاعتماد تصير مستحقاً للشريك، ثم "تم التحويل" كالمعتاد.
--  الشريك (حسابه مربوط بخانة staff_id) يرى مطالباته فقط، ولا يرى الدفتر.
-- =====================================================================

-- النوع يُحدد عند الاعتماد
alter table public.gl_partner_claims alter column category drop not null;
alter table public.gl_partner_claims drop constraint if exists gl_partner_claims_status_check;
alter table public.gl_partner_claims add constraint gl_partner_claims_status_check check (status in ('pending','open','settled','void'));
alter table public.gl_partner_claims drop constraint if exists gl_partner_claims_category_req;
alter table public.gl_partner_claims add constraint gl_partner_claims_category_req check (status in ('pending','void') or category is not null);
alter table public.gl_partner_claims add column if not exists reviewed_by uuid;
alter table public.gl_partner_claims add column if not exists reviewed_at timestamptz;
create unique index if not exists gl_partners_staff on public.gl_partners(staff_id) where staff_id is not null;

-- الشريك الحالي (من حساب الدخول)
create or replace function public.my_partner_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.gl_partners where staff_id = auth.uid() and active limit 1
$$;
revoke all on function public.my_partner_id() from public, anon;
grant execute on function public.my_partner_id() to authenticated;

drop policy if exists glp_read on public.gl_partners;
create policy glp_read on public.gl_partners for select to authenticated
  using (public.has_perm('ledger.private') or public.has_perm('ledger.view') or staff_id = auth.uid());

drop policy if exists glpc_read on public.gl_partner_claims;
create policy glpc_read on public.gl_partner_claims for select to authenticated
  using (public.has_perm('ledger.private') or public.has_perm('ledger.view') or partner_id = public.my_partner_id());
drop policy if exists glpc_ins on public.gl_partner_claims;
create policy glpc_ins on public.gl_partner_claims for insert to authenticated
  with check (settle_gl_id is null and (
    (public.has_perm('ledger.private') and status = 'open')
    or (status = 'pending' and partner_id = public.my_partner_id())));

-- الحماية: الاعتماد (pending → open) أو الرفض (void) للمدير المالي فقط
create or replace function public.gl_partner_claims_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if current_setting('hjf.pc_settle', true) = '1' then
    new.updated_by := auth.uid(); new.updated_at := now(); return new;
  end if;
  if old.status not in ('open','pending') then raise exception 'هذا المستحق مُسوّى أو ملغى ولا يُعدّل. تراجع عن التسوية أولاً' using errcode = 'P0001'; end if;
  if new.status = 'settled' or new.settle_gl_id is distinct from old.settle_gl_id or new.settled_on is distinct from old.settled_on then
    raise exception 'التسوية تتم من زر «تم التحويل» فقط' using errcode = 'P0001';
  end if;
  if old.status = 'open' and new.status = 'pending' then raise exception 'لا يرجع المستحق المعتمد إلى المراجعة' using errcode = 'P0001'; end if;
  if new.status = 'open' and new.category is null then raise exception 'اختر نوع المصروف قبل الاعتماد' using errcode = 'P0001'; end if;
  if new.status = 'void' and coalesce(length(trim(new.void_reason)), 0) < 3 then raise exception 'اكتب السبب' using errcode = 'P0001'; end if;
  if old.status = 'pending' and new.status <> 'pending' then new.reviewed_by := auth.uid(); new.reviewed_at := now(); end if;
  new.partner_id := old.partner_id;
  new.created_by := old.created_by; new.created_at := old.created_at;
  new.updated_by := auth.uid(); new.updated_at := now();
  insert into audit_log(actor, action, target, details) values (auth.uid(),
    case when old.status = 'pending' and new.status = 'open' then 'partner.approve' when new.status = 'void' then 'partner.void' else 'partner.update' end,
    'حسابات الشركاء', jsonb_build_object('amount', new.amount));
  return new;
end $$;

-- مرفق الشريك: يرفعه قبل إنشاء المطالبة باسم رقمها، ويقرأ مرفقات مطالباته فقط
drop policy if exists partner_upload on storage.objects;
create policy partner_upload on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and (public.has_perm('ledger.private') or public.my_partner_id() is not null)
              and storage.objects.name ~ '^partner/[0-9a-f-]{36}\.(pdf|jpg|jpeg|png|webp|heic)$');
drop policy if exists partner_read on storage.objects;
create policy partner_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and storage.objects.name like 'partner/%' and (
    public.has_perm('ledger.private') or public.has_perm('ledger.view')
    or exists (select 1 from public.gl_partner_claims c where c.file_path = storage.objects.name and c.partner_id = public.my_partner_id())));

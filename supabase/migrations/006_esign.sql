-- =====================================================================
-- التوقيع الإلكتروني: رابط يُرسل للطرف الثاني (واتساب) فيوقّع من جواله
-- الرابط يحمل رمزاً عشوائياً لا يُحفظ إلا مجزّأً (SHA-256)، وصلاحيته محدودة
-- الطرف الثاني لا يصل لقاعدة البيانات مباشرة، بل عبر الدالة esign فقط
-- =====================================================================
create table if not exists public.sign_requests (
  id              uuid primary key default gen_random_uuid(),
  document_id     uuid not null references public.documents(id) on delete cascade,
  token_hash      text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  party_name      text not null,
  party_phone     text,
  status          text not null default 'pending' check (status in ('pending','signed','cancelled')),
  expires_at      timestamptz not null,
  hjf_sig         text not null check (hjf_sig like 'data:image/png;base64,%' and length(hjf_sig) < 400000),
  hjf_signer      text not null,
  party_sig       text check (party_sig is null or (party_sig like 'data:image/png;base64,%' and length(party_sig) < 400000)),
  signer_name     text,
  signer_id_last4 text,
  ip              text,
  ua              text,
  signed_at       timestamptz,
  doc_sha256      text,
  created_by      uuid not null default auth.uid() references auth.users(id),
  created_at      timestamptz not null default now()
);
create index if not exists sign_requests_doc on public.sign_requests(document_id);
alter table public.sign_requests enable row level security;

drop policy if exists sign_requests_select on public.sign_requests;
create policy sign_requests_select on public.sign_requests for select to authenticated
  using (public.has_perm('contracts.create'));

drop policy if exists sign_requests_insert on public.sign_requests;
create policy sign_requests_insert on public.sign_requests for insert to authenticated
  with check (
    public.has_perm('contracts.create') and created_by = auth.uid() and status = 'pending'
    and party_sig is null and signed_at is null
    and expires_at <= now() + interval '30 days'
    and exists (select 1 from public.documents d where d.id = document_id and d.doc_type = 'contract'
                and d.status = 'issued' and d.signed_path is null
                and (d.created_by = auth.uid() or public.has_perm('receipts.view_all')))
  );

-- الموظف يستطيع الإلغاء فقط؛ التوقيع نفسه لا يكتبه إلا الخادم
drop policy if exists sign_requests_cancel on public.sign_requests;
create policy sign_requests_cancel on public.sign_requests for update to authenticated
  using (public.has_perm('contracts.create') and status = 'pending')
  with check (status = 'cancelled');
revoke update on public.sign_requests from authenticated;
grant update (status) on public.sign_requests to authenticated;

-- سجل النشاط
create or replace function public.sign_requests_audit() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare ref text;
begin
  select ref_no into ref from documents where id = new.document_id;
  if tg_op = 'INSERT' then
    insert into audit_log(actor, action, target, details) values (auth.uid(), 'esign.create', ref, jsonb_build_object('party', new.party_name));
  elsif new.status is distinct from old.status then
    insert into audit_log(actor, action, target, details) values (auth.uid(), 'esign.' || new.status, ref, jsonb_build_object('name', new.signer_name));
  end if;
  return new;
end $$;
drop trigger if exists sign_requests_audit on public.sign_requests;
create trigger sign_requests_audit after insert or update on public.sign_requests
  for each row execute function public.sign_requests_audit();

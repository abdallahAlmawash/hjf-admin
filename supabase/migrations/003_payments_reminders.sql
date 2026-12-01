-- =====================================================================
-- سندات الصرف + التذكيرات المهمة (الرخص والتصاريح)
-- =====================================================================
insert into public.role_permissions(role, perm) values
  ('owner','payments.create'),('admin','payments.create'),('accountant','payments.create')
on conflict do nothing;

-- الإصدار حسب نوع المستند
drop policy if exists documents_insert on public.documents;
create policy documents_insert on public.documents for insert to authenticated
  with check (
    (doc_type = 'receipt' and public.has_perm('receipts.create')) or
    (doc_type = 'payment' and public.has_perm('payments.create'))
  );

create table if not exists public.org_reminders (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(title) between 2 and 80),
  category text not null default 'other' check (category in ('fal','cr','ad','gov','other')),
  ref_no text,
  expires_on date,
  remind_days int not null default 60 check (remind_days between 1 and 365),
  notes text,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
alter table public.org_reminders enable row level security;
drop policy if exists org_reminders_read on public.org_reminders;
create policy org_reminders_read on public.org_reminders for select to authenticated using (public.has_perm('pm.view'));
drop policy if exists org_reminders_ins on public.org_reminders;
create policy org_reminders_ins on public.org_reminders for insert to authenticated with check (public.has_perm('pm.manage'));
drop policy if exists org_reminders_upd on public.org_reminders;
create policy org_reminders_upd on public.org_reminders for update to authenticated using (public.has_perm('pm.manage')) with check (public.has_perm('pm.manage'));

insert into public.org_reminders(title, category, ref_no) values
  ('السجل التجاري', 'cr', '7049524163'),
  ('رخصة فال للوساطة والتسويق', 'fal', '1200034998'),
  ('رخصة فال لإدارة الأملاك', 'fal', '2200005461');

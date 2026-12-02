-- =====================================================================
-- المحاسبة الداخلية: قيود يدوية، وملاحظات على السندات، وإعدادات الصدقة والضريبة
-- سندات القبض والصرف تدخل الدفتر تلقائياً من جدول documents ولا تتكرر هنا
-- =====================================================================
create table if not exists public.fin_entries (
  id uuid primary key default gen_random_uuid(),
  entry_date date not null,
  direction text not null check (direction in ('in','out')),
  amount numeric(14,2) not null check (amount > 0),
  category text not null check (length(category) between 2 and 60),
  account text, party text, description text,
  notes text check (notes is null or length(notes) <= 1000),
  ref_no text, has_vat boolean not null default false,
  void_reason text,
  created_by uuid not null default auth.uid(), created_at timestamptz not null default now()
);
create table if not exists public.fin_notes (
  id uuid primary key default gen_random_uuid(),
  ref_no text not null unique,
  note text check (note is null or length(note) <= 1000),
  vat boolean not null default false,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);
create table if not exists public.fin_settings (
  id uuid primary key default gen_random_uuid(),
  data jsonb not null default '{}'::jsonb,
  created_by uuid default auth.uid(), created_at timestamptz not null default now()
);

alter table public.fin_entries enable row level security;
alter table public.fin_notes enable row level security;
alter table public.fin_settings enable row level security;

do $$ declare t text; begin
  foreach t in array array['fin_entries','fin_notes','fin_settings'] loop
    execute format('drop policy if exists %1$s_read on public.%1$s', t);
    execute format('create policy %1$s_read on public.%1$s for select to authenticated using (public.has_perm(''finance.view''))', t);
    execute format('drop policy if exists %1$s_ins on public.%1$s', t);
    execute format('create policy %1$s_ins on public.%1$s for insert to authenticated with check (public.has_perm(''finance.manage''))', t);
    execute format('drop policy if exists %1$s_upd on public.%1$s', t);
    execute format('create policy %1$s_upd on public.%1$s for update to authenticated using (public.has_perm(''finance.manage'')) with check (public.has_perm(''finance.manage''))', t);
  end loop;
end $$;

-- القيد لا يُعدَّل مبلغه ولا تاريخه بعد حفظه: يُسمح فقط بالملاحظة أو العكس (بدون حذف)
revoke update on public.fin_entries from authenticated;
grant update (notes, void_reason) on public.fin_entries to authenticated;
create or replace function public.fin_entries_guard() returns trigger language plpgsql as $$
begin
  if old.void_reason is not null then raise exception 'القيد معكوس مسبقاً'; end if;
  return new;
end $$;
drop trigger if exists fin_entries_guard on public.fin_entries;
create trigger fin_entries_guard before update on public.fin_entries for each row execute function public.fin_entries_guard();

-- سجل النشاط
create or replace function public.fin_entries_audit() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
begin
  insert into audit_log(actor, action, target, details)
  values (auth.uid(), case when tg_op = 'INSERT' then 'fin.entry' when new.void_reason is not null and old.void_reason is null then 'fin.reverse' else 'fin.note' end,
          new.category, jsonb_build_object('amount', new.amount, 'dir', new.direction, 'reason', new.void_reason));
  return new;
end $$;
drop trigger if exists fin_entries_audit on public.fin_entries;
create trigger fin_entries_audit after insert or update on public.fin_entries for each row execute function public.fin_entries_audit();

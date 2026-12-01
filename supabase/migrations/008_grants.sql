-- صلاحيات الجداول للأدوار (المشاريع الجديدة في Supabase لا تمنحها تلقائياً)
-- RLS يبقى هو اللي يحدد مين يشوف ويعدل وش؛ هذي فقط تفتح الباب للأدوار.
grant usage on schema public to anon, authenticated, service_role;

grant all on all tables    in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- إعادة القيود على الأعمدة
revoke update on public.sign_requests from authenticated;
grant update (status) on public.sign_requests to authenticated;
revoke update on public.fin_entries from authenticated;
grant update (notes, void_reason) on public.fin_entries to authenticated;

-- الجداول اللي تنشأ مستقبلاً
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant usage, select on sequences to authenticated;

-- 017: إرفاق ملف Excel الأصلي لاستيراد محفوظ بدون ملف (مثل الاستيراد اللي تم من قاعدة البيانات مباشرة).
-- المدير المالي أو المدير العام يرفع الملف إلى glimport/<batch>.xlsx ثم تُربط به هذه الدالة.
create or replace function public.attach_gl_file(p_batch text, p_name text)
returns text language plpgsql security definer set search_path = public as $$
declare v_path text; v_ext text;
begin
  if not public.has_perm('ledger.private') then raise exception 'not allowed' using errcode = '42501'; end if;
  v_ext := case when lower(coalesce(p_name, '')) like '%.csv' then 'csv' else 'xlsx' end;
  v_path := 'glimport/' || p_batch || '.' || v_ext;
  if not exists (select 1 from public.gl_imports where batch = p_batch and file_path is null) then
    raise exception 'هذا الاستيراد غير موجود أو له ملف أصلي مسبقاً' using errcode = 'P0001';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'documents' and name = v_path) then
    raise exception 'الملف لم يُرفع بعد' using errcode = 'P0001';
  end if;
  update public.gl_imports set file_path = v_path, file_name = left(coalesce(nullif(trim(p_name), ''), file_name), 200) where batch = p_batch;
  insert into public.audit_log(action, target, details) values ('gl.attach_file', p_batch, jsonb_build_object('file', p_name));
  return v_path;
end $$;
revoke all on function public.attach_gl_file(text, text) from public, anon;
grant execute on function public.attach_gl_file(text, text) to authenticated;

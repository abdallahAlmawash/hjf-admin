-- 023: "حسابي": كل موظف يرفع مستنداته (هوية، إقامة، رخص...) ويعرضها بنفسه.
-- سياسات إضافية تسمح للموظف بملفاته هو فقط (staff_id = حسابه، والمسار staff/<حسابه>/...).
-- الحذف والتعديل يبقيان لمن عنده صلاحية ملفات الموظفين (staff.files) كما هما.

drop policy if exists staff_files_read_own on public.staff_files;
create policy staff_files_read_own on public.staff_files for select to authenticated
  using (staff_id = auth.uid());

drop policy if exists staff_files_ins_own on public.staff_files;
create policy staff_files_ins_own on public.staff_files for insert to authenticated
  with check (staff_id = auth.uid() and uploaded_by = auth.uid()
              and path ~ ('^staff/' || auth.uid()::text || '/[0-9a-f-]{36}\.(pdf|jpg|png)$'));

drop policy if exists staff_file_upload_own on storage.objects;
create policy staff_file_upload_own on storage.objects for insert to authenticated
  with check (bucket_id = 'documents'
              and storage.objects.name ~ ('^staff/' || auth.uid()::text || '/[0-9a-f-]{36}\.(pdf|jpg|png)$'));

drop policy if exists staff_file_read_own on storage.objects;
create policy staff_file_read_own on storage.objects for select to authenticated
  using (bucket_id = 'documents' and storage.objects.name like ('staff/' || auth.uid()::text || '/%'));

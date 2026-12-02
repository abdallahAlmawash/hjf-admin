-- إدارة الموظفين للمالك فقط، والمدير المالي (accountant) ومن له صلاحية المالية يرى أسماء الموظفين للعمولات
delete from public.role_permissions where role = 'admin' and perm = 'staff.manage';

drop policy if exists profiles_self_or_manager on public.profiles;
create policy profiles_self_or_manager on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.has_perm('staff.manage') or public.has_perm('finance.view'));

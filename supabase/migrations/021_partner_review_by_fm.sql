-- =====================================================================
-- 021: أي مبلغ دفعه شريك ويسجّله غير المدير المالي (مثل المدير العام من «حركة جديدة»)
--  يدخل «بانتظار المراجعة» حتى يعتمده المدير المالي، ويظهر له تنبيهاً في الرئيسية.
-- =====================================================================
drop policy if exists glpc_ins on public.gl_partner_claims;
create policy glpc_ins on public.gl_partner_claims for insert to authenticated
  with check (settle_gl_id is null and (
    (public.has_perm('ledger.private') and status in ('open','pending'))
    or (status = 'pending' and partner_id = public.my_partner_id())));

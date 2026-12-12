begin;
-- Keep elevated privileges confined to the binding transaction. The function
-- uses an empty search path, qualified tables, and verifies the Auth identity
-- before writing any membership. Browser roles retain no execute privilege.
alter function public.opsfinance_bind_uat_identity(text,uuid,text,text,uuid,uuid)
  security definer;
revoke all on function public.opsfinance_bind_uat_identity(text,uuid,text,text,uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.opsfinance_bind_uat_identity(text,uuid,text,text,uuid,uuid)
  to service_role;
commit;
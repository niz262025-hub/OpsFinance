begin;
create function public.opsfinance_provision_bound_customer(
  p_user_ref text, p_user_id uuid, p_email text, p_display_name text,
  p_organization_id uuid, p_company_name text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  existing public.myops_organization_business_links%rowtype;
  provisioned jsonb;
  workspace uuid;
begin
  if p_organization_id is null or p_user_ref is null or p_user_ref !~ '^[A-Za-z0-9_-]{43}$' or p_user_id is null then
    raise exception 'Invalid workspace provisioning request' using errcode='22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finance-myops:'||p_user_ref,0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finance-org:'||p_organization_id::text,0));
  select * into existing from public.myops_organization_business_links
    where organization_id=p_organization_id and user_ref=p_user_ref;
  if found then
    if existing.enabled and existing.supabase_user_id=p_user_id then
      return jsonb_build_object('supabase_user_id',p_user_id,'business_id',existing.business_id);
    end if;
    raise exception 'Workspace mapping denied' using errcode='42501';
  end if;
  if exists(select 1 from public.myops_organization_business_links where organization_id=p_organization_id or user_ref=p_user_ref or supabase_user_id=p_user_id)
    or exists(select 1 from public.myops_identity_links where user_ref=p_user_ref or supabase_user_id=p_user_id) then
    raise exception 'Existing workspace requires reconciliation' using errcode='42501';
  end if;
  provisioned := public.opsfinance_provision_myops_identity(p_user_ref,p_user_id,p_email,p_display_name,p_company_name);
  workspace := (provisioned->>'business_id')::uuid;
  if workspace is null or provisioned->>'supabase_user_id' is distinct from p_user_id::text then
    raise exception 'Workspace provisioning failed' using errcode='42501';
  end if;
  insert into public.myops_organization_business_links(organization_id,user_ref,supabase_user_id,business_id,enabled)
    values(p_organization_id,p_user_ref,p_user_id,workspace,true);
  return provisioned;
end $$;
revoke all on function public.opsfinance_provision_bound_customer(text,uuid,text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.opsfinance_provision_bound_customer(text,uuid,text,text,uuid,text) to service_role;
commit;

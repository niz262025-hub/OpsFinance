begin;

create function public.opsfinance_bind_uat_identity(
  p_user_ref text, p_user_id uuid, p_email text, p_display_name text,
  p_organization_id uuid, p_business_id uuid
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  linked public.myops_identity_links%rowtype;
begin
  if p_user_ref is null or p_user_ref !~ '^[A-Za-z0-9_-]{43}$'
    or p_user_id is null or p_organization_id is null or p_business_id is null
    or coalesce(length(trim(p_display_name)), 0) not between 1 and 100 then
    raise exception 'Invalid MYOPS provisioning input' using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finance-myops:' || p_user_ref, 0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('finance-org:' || p_organization_id::text, 0));
  perform 1 from public.businesses where id = p_business_id for update;
  if not found then raise exception 'Provisioning target unavailable' using errcode = '42501'; end if;

  if not exists (
    select 1 from auth.users where id = p_user_id and email = p_email
      and email_confirmed_at is not null
      and raw_app_meta_data->>'myops_user_ref' = p_user_ref
      and raw_app_meta_data->>'myops_bridge' = 'opsfinance-v1'
  ) then
    raise exception 'Verified MYOPS identity required' using errcode = '42501';
  end if;

  select * into linked from public.myops_identity_links where user_ref = p_user_ref for update;
  if found then
    if linked.enabled and linked.supabase_user_id = p_user_id and linked.business_id = p_business_id
      and exists (select 1 from public.myops_organization_business_links
        where organization_id = p_organization_id and user_ref = p_user_ref and supabase_user_id = p_user_id
          and business_id = p_business_id and enabled)
      and exists (select 1 from public.business_members where business_id = p_business_id and user_id = p_user_id)
    then
      return jsonb_build_object('supabase_user_id', p_user_id, 'business_id', p_business_id);
    end if;
    raise exception 'Existing MYOPS identity cannot be reassigned' using errcode = '42501';
  end if;

  if exists (select 1 from public.users where id = p_user_id and email is distinct from p_email)
    or exists (select 1 from public.business_members where user_id = p_user_id or business_id = p_business_id)
    or exists (select 1 from public.myops_identity_links where supabase_user_id = p_user_id or business_id = p_business_id)
    or exists (select 1 from public.myops_organization_business_links
      where organization_id = p_organization_id or business_id = p_business_id) then
    raise exception 'Provisioning target is already assigned' using errcode = '42501';
  end if;

  insert into public.users(id,email,name) values (p_user_id,p_email,trim(p_display_name))
  on conflict (id) do nothing;
  insert into public.business_members(business_id,user_id,role) values (p_business_id,p_user_id,'OWNER');
  insert into public.myops_identity_links(user_ref,supabase_user_id,business_id,enabled)
  values (p_user_ref,p_user_id,p_business_id,true);
  insert into public.myops_organization_business_links(organization_id,user_ref,supabase_user_id,business_id,enabled)
  values (p_organization_id,p_user_ref,p_user_id,p_business_id,true);
  return jsonb_build_object('supabase_user_id', p_user_id, 'business_id', p_business_id);
end;
$$;

revoke all on function public.opsfinance_bind_uat_identity(text,uuid,text,text,uuid,uuid) from public,anon,authenticated;
grant execute on function public.opsfinance_bind_uat_identity(text,uuid,text,text,uuid,uuid) to service_role;

commit;

import { financeOrganizationBound } from './myops-organization-mode';
import { installFinanceTrialClient } from './myops-trial-client';
import { provisionFinanceIdentity } from './myops-provisioning';
import { createClient } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { MYOPS_COOKIE, openSession, ssoConfig, type AppSession } from './myops-session';
import { checkMyopsEntitlement, redeemMyopsTicket } from './myops-transport';
import { myopsBrokerHeaders } from './myops-broker';
import { measureMyopsPhase } from './myops-performance';

function checkAccess(transport: ReturnType<typeof ssoConfig>['transport'], sessionId: string, activity: boolean, organizationId?: string) {
  return organizationId ? checkMyopsEntitlement(transport,sessionId,activity,fetch,organizationId) : checkMyopsEntitlement(transport,sessionId,activity);
}

function clients() {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_ANON_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const adminKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !adminKey) throw new Error('SSO identity bridge is not configured.');
  return { url, key, admin: createClient(url, adminKey, { auth: { persistSession: false, autoRefreshToken: false },global:{headers:myopsBrokerHeaders()} }) };
}
async function mappedIdentity(userRef: string, configured = clients(), onboardingProfile?: unknown, organizationId?: string) {
  const { url, key, admin } = configured;
  const bound = financeOrganizationBound();
  if (bound && !organizationId) throw new Error('Organization mapping required.');
  let query = admin.from(bound ? 'myops_organization_business_links' : 'myops_identity_links')
    .select('supabase_user_id,business_id').eq('user_ref', userRef).eq('enabled',true);
  if (bound) query = query.eq('organization_id', organizationId!);
  const { data: existing, error } = await query.maybeSingle();
  let mapping=existing;
  const uatOrganization = process.env.OPSFINANCE_UAT_PROVISION_ORGANIZATION_ID;
  const uatBusiness = process.env.OPSFINANCE_UAT_PROVISION_BUSINESS_ID;
  if (bound && process.env.VERCEL_ENV === 'preview' && !error && !mapping && onboardingProfile !== null
    && typeof onboardingProfile === 'object'
    && 'uat_workspace_provisioning' in onboardingProfile && onboardingProfile.uat_workspace_provisioning === true
    && url === 'https://tfwizcztyktdurmiynzs.supabase.co'
    && process.env.OPSFINANCE_MYOPS_PROVISIONING_READY === 'true'
    && organizationId && organizationId === uatOrganization
    && uatBusiness && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(uatBusiness)) {
    mapping = await provisionFinanceIdentity(admin,userRef,onboardingProfile,{
      organizationId, businessId:uatBusiness,
    });
  }
  if (bound && process.env.VERCEL_ENV === 'production' && !error && !mapping && organizationId
    && onboardingProfile && typeof onboardingProfile === 'object'
    && 'workspace_provisioning' in onboardingProfile && onboardingProfile.workspace_provisioning === true) {
    mapping = await provisionFinanceIdentity(admin,userRef,onboardingProfile,{organizationId});
  }
  if(!bound&&!error&&!mapping&&onboardingProfile!==undefined&&process.env.VERCEL_ENV==='preview'
    &&process.env.OPSFINANCE_MYOPS_PROVISIONING_READY==='true') {
    mapping=await provisionFinanceIdentity(admin,userRef,onboardingProfile);
  }
  if (error || !mapping) {
    if (process.env.VERCEL_ENV === 'preview') console.warn('myops_identity_lookup_unavailable',
      error?.message === 'Invalid API key' ? 'invalid_api_key' : error?.code === '42501' ? 'database_access_denied' : error ? 'upstream' : 'mapping_missing');
    throw new Error('No authorized identity mapping.');
  }
  return { url, key, admin, mapping };
}
export async function establishMyopsSession(ticket: string): Promise<AppSession> {
  let stage = 'broker_grant';
  try {
    const config = ssoConfig();
    const grant = await redeemMyopsTicket(config.transport, ticket);
    const organizationId = financeOrganizationBound() ? grant.organization_id?.toLowerCase() : undefined;
    // Check access before provisioning or minting any local identity/session.
    stage = 'initial_entitlement';
    await checkAccess(config.transport,grant.session_id,true,organizationId);
    stage = 'identity_and_workspace_provisioning';
    const { url, key, admin, mapping } = await mappedIdentity(grant.user_ref,clients(),grant.onboarding_profile,organizationId);
    stage = 'local_identity_lookup';
    const { data: identity, error: identityError } = await admin.auth.admin.getUserById(mapping.supabase_user_id);
    const user = identity.user;
    if (identityError || !user?.email || !user.email_confirmed_at) throw new Error('Mapped identity is unavailable.');
    // Admin generates a server-only one-time proof for the explicitly provisioned identity.
    // No email matching, browser OTP or service-role data client.
    stage = 'local_identity_proof';
    const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type:'magiclink', email:user.email });
    if (linkError || link.user?.id !== user.id || !link.properties?.hashed_token) throw new Error('Identity exchange failed.');
    const client = createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false},global:{headers:myopsBrokerHeaders()}});
    stage = 'local_identity_exchange';
    const { data, error } = await client.auth.verifyOtp({type:'magiclink',token_hash:link.properties.hashed_token});
    if (error || data.user?.id !== mapping.supabase_user_id || !data.session?.access_token || !data.session.expires_at) throw new Error('Identity exchange failed.');
    stage = 'local_workspace_membership';
    const { data: member, error: memberError } = await client.from('business_members').select('business_id')
      .eq('user_id',user.id).eq('business_id',mapping.business_id).maybeSingle();
    if (memberError || !member) throw new Error('Business access denied.');
    stage = 'final_entitlement';
    await checkAccess(config.transport,grant.session_id,true,organizationId);
    return {version:1, sessionId:grant.session_id,userRef:grant.user_ref,userId:user.id,businessId:mapping.business_id,
      accessToken:data.session.access_token,expiresAt:Math.min(data.session.expires_at*1000,Date.now()+grant.max_session_seconds*1000), ...(organizationId ? { organizationId } : {})};
  } catch (error) {
    if (process.env.VERCEL_ENV === 'preview') console.warn('opsfinance_session_stage_failed', stage);
    throw error;
  }
}
export async function verifiedMyopsClient(activity = false) {
  const config = ssoConfig();
  const session = openSession((await cookies()).get(MYOPS_COOKIE)?.value,config.secret);
  if (!session) throw new Error('MYOPS authentication required.');
  const configured = clients();
  const { url, key, admin } = configured;
  const client = createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false},global:{headers:{...myopsBrokerHeaders(),Authorization:`Bearer ${session.accessToken}`}}});
  // These are independent, read-only access checks. No business data client is
  // returned until all four checks pass; nothing is cached between requests.
  const [access, { mapping }, { data, error }, { data: member, error: memberError }] = await Promise.all([
    measureMyopsPhase('central_entitlement', () => checkAccess(config.transport,session.sessionId,activity,session.organizationId)),
    measureMyopsPhase('identity_mapping', () => mappedIdentity(session.userRef, configured,undefined,session.organizationId)),
    measureMyopsPhase('local_identity', () => client.auth.getUser(session.accessToken)),
    measureMyopsPhase('local_membership', () => client.from('business_members').select('business_id')
      .eq('user_id',session.userId).eq('business_id',session.businessId).maybeSingle()),
  ]);
  if (mapping.supabase_user_id !== session.userId || mapping.business_id !== session.businessId) throw new Error('Identity mapping revoked.');
  if (error || data.user?.id !== session.userId) throw new Error('Local identity is no longer valid.');
  if (memberError || !member) throw new Error('Business membership revoked.');
  // Existing server pages call auth.getUser() without passing a token.
  client.auth.getUser = async () => ({ data:{user:data.user},error:null });
  Object.defineProperty(client,'myopsBusinessId',{value:session.businessId});
  installFinanceTrialClient(client,admin,access,data.user.id,session.businessId);
  return { client,session,user:data.user,access };
}

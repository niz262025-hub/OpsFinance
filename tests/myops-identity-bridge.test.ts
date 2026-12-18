// @vitest-environment node
import {stubFinancePreview,databaseUrl,organizationId} from './finance-bound-fixture';
import {generateKeyPairSync} from 'node:crypto';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
const mocks=vi.hoisted(()=>({create:vi.fn(),redeem:vi.fn(),check:vi.fn(),cookies:vi.fn(),provision:vi.fn()}));
vi.mock('@supabase/supabase-js',()=>({createClient:mocks.create}));
vi.mock('next/headers',()=>({cookies:mocks.cookies}));
vi.mock('../lib/auth/myops-transport',()=>({redeemMyopsTicket:mocks.redeem,checkMyopsEntitlement:mocks.check}));
vi.mock('../lib/auth/myops-provisioning',()=>({provisionFinanceIdentity:mocks.provision}));
import {establishMyopsSession,verifiedMyopsClient} from '../lib/auth/myops-server';
import {sealSession,type AppSession} from '../lib/auth/myops-session';
const userId='c08f2182-2a66-4fc9-bbe6-02a21da4d750';
const businessId='c08f2182-2a66-4fc9-bbe6-02a21da4d751';
const sessionId='c08f2182-2a66-4fc9-bbe6-02a21da4d759';
const user={id:userId,email:'verified@test.invalid',email_confirmed_at:'2026-01-01T00:00:00Z'};
const query=(data:unknown)=>{const q={select:vi.fn(),eq:vi.fn(),maybeSingle:vi.fn().mockResolvedValue({data,error:null})};q.select.mockReturnValue(q);q.eq.mockReturnValue(q);return q;};
let mapping:ReturnType<typeof query>;let member:ReturnType<typeof query>;let admin:any;let client:any;
beforeEach(()=>{
 vi.clearAllMocks();
 for(const [key,value] of Object.entries({MYOPS_SSO_ENABLED:'true',NEXT_PUBLIC_MYOPS_SSO_ENABLED:'true',OPSFINANCE_ORIGIN:'https://finance.example',MYOPS_ORIGIN:'https://portal.example',MYOPS_APP_PRIVATE_KEY:generateKeyPairSync('ed25519').privateKey.export({type:'pkcs8',format:'pem'}).toString(),MYOPS_APP_SESSION_SECRET:'k'.repeat(48),VERCEL_ENV:'preview',SUPABASE_URL:'https://database.example',SUPABASE_ANON_KEY:'public-key',SUPABASE_SERVICE_ROLE_KEY:'admin-secret'}))vi.stubEnv(key,value);
 stubFinancePreview();
 mapping=query({supabase_user_id:userId,business_id:businessId});member=query({business_id:businessId});
 admin={from:vi.fn(()=>mapping),auth:{admin:{getUserById:vi.fn().mockResolvedValue({data:{user},error:null}),generateLink:vi.fn().mockResolvedValue({data:{user,properties:{hashed_token:'server-otp'}},error:null})}}};
 client={from:vi.fn(()=>member),auth:{verifyOtp:vi.fn().mockResolvedValue({data:{user,session:{access_token:'user-jwt',expires_at:Math.floor(Date.now()/1000)+3600}},error:null}),getUser:vi.fn().mockResolvedValue({data:{user},error:null})}};
 mocks.create.mockImplementation((_url,key)=>key==='admin-secret'?admin:client);
 mocks.redeem.mockResolvedValue({session_id:sessionId,user_ref:'u'.repeat(43),product:'opsfinance',organization_id:organizationId,max_session_seconds:43200});
 mocks.check.mockResolvedValue({mode:'paid'});
});
afterEach(()=>{vi.unstubAllEnvs();vi.useRealTimers();});
describe('MYOPS identity to RLS-user bridge',()=>{
 it('provisions a missing scoped staging mapping only after central approval and explicit readiness',async()=>{
  vi.stubEnv('OPSFINANCE_UAT_PROVISION_ORGANIZATION_ID',organizationId);
  vi.stubEnv('OPSFINANCE_UAT_PROVISION_BUSINESS_ID',businessId);
  vi.stubEnv('MYOPS_DATA_BROKER_KEY','b'.repeat(48));
  const profile={display_name:'Owner',company_name:'Company',uat_workspace_provisioning:true};
  mocks.redeem.mockResolvedValue({session_id:sessionId,user_ref:'u'.repeat(43),product:'opsfinance',organization_id:organizationId,max_session_seconds:43200,onboarding_profile:profile});
  mapping.maybeSingle.mockResolvedValue({data:null,error:null});
  mocks.provision.mockResolvedValue({supabase_user_id:userId,business_id:businessId});
  await expect(establishMyopsSession('t'.repeat(43))).rejects.toThrow('No authorized identity mapping.');
  expect(mocks.provision).not.toHaveBeenCalled();
  vi.stubEnv('OPSFINANCE_MYOPS_PROVISIONING_READY','true');
  mocks.check.mockRejectedValueOnce(new Error('MYOPS access denied.'));
  await expect(establishMyopsSession('t'.repeat(43))).rejects.toThrow('MYOPS access denied.');
  expect(mocks.provision).not.toHaveBeenCalled();
  const session=await establishMyopsSession('t'.repeat(43));
  expect(mocks.provision).toHaveBeenCalledWith(admin,'u'.repeat(43),profile,{organizationId,businessId});
  expect(session).toMatchObject({userId,businessId});
  expect(member.eq).toHaveBeenCalledWith('business_id',businessId);
 });
 it('starts only read-only access checks together but withholds the client until central approval',async()=>{
  const session:AppSession={organizationId,version:1,sessionId,userRef:'u'.repeat(43),userId,businessId,accessToken:'user-jwt',expiresAt:Date.now()+60000};
  mocks.cookies.mockResolvedValue({get:()=>({value:sealSession(session,'k'.repeat(48))})});
  let approve:()=>void=()=>{};
  mocks.check.mockImplementation(()=>new Promise(resolve=>{approve=()=>resolve({mode:'paid'});}));
  let complete=false;
  const pending=verifiedMyopsClient().then(value=>{complete=true;return value;});
  await vi.waitFor(()=>expect(member.maybeSingle).toHaveBeenCalledOnce());
  expect(mapping.maybeSingle).toHaveBeenCalledOnce();
  expect(client.auth.getUser).toHaveBeenCalledWith('user-jwt');
  expect(client.from.mock.calls.every(([table]:[string])=>table==='business_members')).toBe(true);
  expect(complete).toBe(false);
  approve();expect((await pending).user.id).toBe(userId);
 });
 it.each(['central','mapping','identity','membership'])('still denies access after %s revocation',async failure=>{
  const session:AppSession={organizationId,version:1,sessionId,userRef:'u'.repeat(43),userId,businessId,accessToken:'user-jwt',expiresAt:Date.now()+60000};
  mocks.cookies.mockResolvedValue({get:()=>({value:sealSession(session,'k'.repeat(48))})});
  if(failure==='central')mocks.check.mockRejectedValue(new Error('MYOPS access denied.'));
  if(failure==='mapping')mapping.maybeSingle.mockResolvedValue({data:{supabase_user_id:businessId,business_id:businessId},error:null});
  if(failure==='identity')client.auth.getUser.mockResolvedValue({data:{user:{id:businessId}},error:null});
  if(failure==='membership')member.maybeSingle.mockResolvedValue({data:null,error:null});
  const originalGetUser=client.auth.getUser;
  await expect(verifiedMyopsClient()).rejects.toThrow();
  expect(client.myopsBusinessId).toBeUndefined();
  expect(client.auth.getUser).toBe(originalGetUser);
 });
 it('completes independent network checks in one latency group rather than two',async()=>{
  vi.useFakeTimers();
  const session:AppSession={organizationId,version:1,sessionId,userRef:'u'.repeat(43),userId,businessId,accessToken:'user-jwt',expiresAt:Date.now()+60000};
  mocks.cookies.mockResolvedValue({get:()=>({value:sealSession(session,'k'.repeat(48))})});
  const later=<T,>(value:T,ms:number)=>new Promise<T>(resolve=>setTimeout(()=>resolve(value),ms));
  mocks.check.mockImplementation(()=>later({mode:'paid'},120));
  mapping.maybeSingle.mockImplementation(()=>later({data:{supabase_user_id:userId,business_id:businessId},error:null},180));
  client.auth.getUser.mockImplementation(()=>later({data:{user},error:null},140));
  member.maybeSingle.mockImplementation(()=>later({data:{business_id:businessId},error:null},100));
  let complete=false;
  const pending=verifiedMyopsClient().then(()=>{complete=true;});
  await vi.advanceTimersByTimeAsync(180);
  expect(complete).toBe(true);
  await pending;
 });
 it('checks central access before looking up or provisioning a local identity',async()=>{
  mocks.check.mockRejectedValue(new Error('MYOPS access denied.'));
  await expect(establishMyopsSession('t'.repeat(43))).rejects.toThrow('MYOPS access denied');
  expect(admin.from).not.toHaveBeenCalled();
  expect(admin.auth.admin.generateLink).not.toHaveBeenCalled();
 });
 it('only mints a session for the preprovisioned, confirmed identity and membership',async()=>{
  const session=await establishMyopsSession('t'.repeat(43));
  expect(mapping.eq).toHaveBeenCalledWith('user_ref','u'.repeat(43));expect(mapping.eq).toHaveBeenCalledWith('enabled',true);
  expect(admin.auth.admin.getUserById).toHaveBeenCalledWith(userId);
  expect(client.auth.verifyOtp).toHaveBeenCalledWith({type:'magiclink',token_hash:'server-otp'});
  expect(session).toMatchObject({userId,businessId,accessToken:'user-jwt'});
  expect(mocks.check).toHaveBeenCalledWith(expect.anything(),sessionId,true,fetch,organizationId);
 });
 it('refuses unmapped identities and never falls back to matching an email',async()=>{
  mapping.maybeSingle.mockResolvedValue({data:null,error:null});
  await expect(establishMyopsSession('t'.repeat(43))).rejects.toThrow('No authorized identity mapping.');
  expect(admin.auth.admin.generateLink).not.toHaveBeenCalled();expect(client.auth.verifyOtp).not.toHaveBeenCalled();
 });
 it('rejects exchanged-user mismatch and absent membership',async()=>{
  client.auth.verifyOtp.mockResolvedValueOnce({data:{user:{...user,id:businessId},session:{access_token:'wrong-jwt',expires_at:9999999999}},error:null});
  await expect(establishMyopsSession('t'.repeat(43))).rejects.toThrow('Identity exchange failed.');
  member.maybeSingle.mockResolvedValue({data:null,error:null});
  await expect(establishMyopsSession('t'.repeat(43))).rejects.toThrow('Business access denied.');
 });
 it('revalidates central entitlement, identity mapping and membership on data access',async()=>{
  const session:AppSession={organizationId,version:1,sessionId,userRef:'u'.repeat(43),userId,businessId,accessToken:'user-jwt',expiresAt:Date.now()+60000};
  mocks.cookies.mockResolvedValue({get:()=>({value:sealSession(session,'k'.repeat(48))})});
  expect((await verifiedMyopsClient()).user.id).toBe(userId);
  expect(mocks.check).toHaveBeenCalledWith(expect.anything(),sessionId,false,fetch,organizationId);
  await verifiedMyopsClient(true);
  expect(mocks.check).toHaveBeenLastCalledWith(expect.anything(),sessionId,true,fetch,organizationId);
  expect(mocks.create).toHaveBeenCalledWith(databaseUrl,'public-key',expect.objectContaining({global:{headers:{'x-myops-broker-key':'b'.repeat(48),Authorization:'Bearer user-jwt'}}}));
  mapping.maybeSingle.mockResolvedValue({data:{supabase_user_id:businessId,business_id:businessId},error:null});
  await expect(verifiedMyopsClient()).rejects.toThrow('Identity mapping revoked.');
 });
});

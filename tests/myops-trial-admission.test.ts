// @vitest-environment node
import {stubFinancePreview,organizationId} from './finance-bound-fixture';
import {generateKeyPairSync} from 'node:crypto';
import {expect,it,vi,afterEach,beforeEach} from 'vitest';
beforeEach(()=>stubFinancePreview());
afterEach(()=>vi.unstubAllEnvs());
import {checkMyopsEntitlement} from '../lib/auth/myops-transport';
const pair=generateKeyPairSync('ed25519');
const config={origin:'https://myops.example',appId:'opsfinance',keyVersion:'current' as const,privateKey:pair.privateKey.export({type:'pkcs8',format:'pem'}).toString()};
const session='11111111-1111-4111-8111-111111111111';
it('preserves verified paid access but refuses trials until atomic Finance limits are ready',async()=>{
 for(const mode of [undefined,'paid']) {
  const fetcher=async()=>new Response(JSON.stringify({entitled:true,session_active:true,organization_id:organizationId,access_mode:mode}));
  await expect(checkMyopsEntitlement(config,session,false,fetcher as typeof fetch,organizationId)).resolves.toEqual({mode:'paid'});
 }
 for(const extra of [{access_mode:'trial'},{trial:{id:session}},{access_mode:'unknown'},{session_active:false},{entitled:false}]) {
  const fetcher=async()=>new Response(JSON.stringify({entitled:true,session_active:true,organization_id:organizationId,...extra}));
  await expect(checkMyopsEntitlement(config,session,false,fetcher as typeof fetch,organizationId)).rejects.toThrow();
 }
});

it('accepts central MYOPS trial entitlement without a local Preview-only gate',async()=>{
 const data={entitled:true,session_active:true,organization_id:organizationId,access_mode:'trial',trial:{id:session,expires_at:'2099-01-01T00:00:00Z',policy_version:1}};
 const transport=async()=>new Response(JSON.stringify(data));
 vi.stubEnv('VERCEL_ENV','production');
 await expect(checkMyopsEntitlement(config,session,false,transport as typeof fetch,organizationId)).rejects.toThrow('Staging binding required.');
 vi.stubEnv('VERCEL_ENV','preview');
 await expect(checkMyopsEntitlement(config,session,false,transport as typeof fetch,organizationId)).resolves.toMatchObject({mode:'trial',trialId:session});
 await expect(checkMyopsEntitlement(config,session,false,transport as typeof fetch,'c08f2182-2a66-4fc9-bbe6-02a21da4d753')).rejects.toThrow('MYOPS organization denied.');
});

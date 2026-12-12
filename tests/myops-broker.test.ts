import {afterEach,expect,it,vi} from 'vitest';
import {myopsBrokerHeaders} from '../lib/auth/myops-broker';
afterEach(()=>vi.unstubAllEnvs());
it('uses only server configuration and rejects malformed broker credentials',()=>{
 vi.stubEnv('MYOPS_DATA_BROKER_KEY','');expect(myopsBrokerHeaders()).toEqual({});
 vi.stubEnv('MYOPS_DATA_BROKER_KEY','k'.repeat(48));expect(myopsBrokerHeaders()).toEqual({'x-myops-broker-key':'k'.repeat(48)});
 vi.stubEnv('MYOPS_DATA_BROKER_KEY','bad\nheader');expect(()=>myopsBrokerHeaders()).toThrow('Invalid server broker configuration.');
});

it('requires the dedicated key on the exact staging Preview branch and project', () => {
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'feature/central-org-workspace-binding');
  vi.stubEnv('SUPABASE_URL', 'https://tfwizcztyktdurmiynzs.supabase.co');
  vi.stubEnv('MYOPS_DATA_BROKER_KEY', 'd'.repeat(43));
  vi.stubEnv('MYOPS_OPSFINANCE_ORG_BINDING_STAGING_BROKER_KEY', '');
  expect(() => myopsBrokerHeaders()).toThrow('Invalid server broker configuration.');
  vi.stubEnv('MYOPS_OPSFINANCE_ORG_BINDING_STAGING_BROKER_KEY', ' ' + 's'.repeat(43) + '\n');
  expect(myopsBrokerHeaders()).toEqual({'x-myops-broker-key': 's'.repeat(43)});
  vi.stubEnv('SUPABASE_URL', 'https://other.supabase.co');
  expect(myopsBrokerHeaders()).toEqual({'x-myops-broker-key': 'd'.repeat(43)});
  vi.stubEnv('SUPABASE_URL', 'https://tfwizcztyktdurmiynzs.supabase.co');
  vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'staging/production-baseline');
  expect(myopsBrokerHeaders()).toEqual({'x-myops-broker-key': 'd'.repeat(43)});
  vi.stubEnv('VERCEL_GIT_COMMIT_REF', 'feature/central-org-workspace-binding');
  vi.stubEnv('VERCEL_ENV', 'production');
  expect(myopsBrokerHeaders()).toEqual({'x-myops-broker-key': 'd'.repeat(43)});
});

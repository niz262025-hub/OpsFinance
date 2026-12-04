// @vitest-environment node
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { provisionFinanceIdentity } from '../lib/auth/myops-provisioning';

const ref = 'a'.repeat(43);
const profile = { display_name: 'UAT User', company_name: 'UAT Company' };
const target = {
  organizationId: '10000000-0000-4000-8000-000000000001',
  businessId: '10000000-0000-4000-8000-000000000002',
};

test('concurrent bound provisioning reuses the app identity and targets only the existing workspace RPC', async () => {
  let user: any;
  const calls: any[] = [];
  const admin = {
    auth: { admin: {
      async getUserById() { return { data: { user } }; },
      async createUser(input: any) {
        if (user) return { error: new Error('duplicate') };
        user = { ...input, email_confirmed_at: 'confirmed' };
        return { data: { user } };
      },
    } },
    async rpc(name: string, data: any) {
      calls.push([name, data]);
      return { data: { supabase_user_id: user.id, business_id: target.businessId } };
    },
  };

  const [first, second] = await Promise.all([
    provisionFinanceIdentity(admin, ref, profile, target),
    provisionFinanceIdentity(admin, ref, profile, target),
  ]);
  assert.deepEqual(first, second);
  assert.equal(calls.length, 2);
  for (const [name, args] of calls) {
    assert.equal(name, 'opsfinance_bind_uat_identity');
    assert.equal(args.p_organization_id, target.organizationId);
    assert.equal(args.p_business_id, target.businessId);
    assert.equal(args.p_user_ref, ref);
  }
  await provisionFinanceIdentity(admin, ref, profile, { organizationId: target.organizationId });
  assert.equal(calls[2][0], 'opsfinance_provision_bound_customer');
  assert.equal(calls[2][1].p_organization_id, target.organizationId);
  assert.equal(calls[2][1].p_company_name, profile.company_name);
  assert.equal(calls[2][1].p_business_id, undefined);

  await assert.rejects(
    provisionFinanceIdentity(admin, ref, profile, { ...target, businessId: target.organizationId }),
    /provisioning failed/,
  );
});

import { expect, it } from 'vitest';
import { financeOrganizationBound } from '../lib/auth/myops-organization-mode';

it('supports explicit production organization binding without enabling other environments', () => {
  expect(financeOrganizationBound({ VERCEL_ENV: 'production', OPSFINANCE_ORGANIZATION_BOUND: 'true' })).toBe(true);
  expect(financeOrganizationBound({ VERCEL_ENV: 'production' })).toBe(false);
  expect(financeOrganizationBound({ VERCEL_ENV: 'development', OPSFINANCE_ORGANIZATION_BOUND: 'true' })).toBe(false);
});

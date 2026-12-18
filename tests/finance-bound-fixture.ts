import { vi } from 'vitest';
export const financeHost = 'opsfinance-abcdef123-mohd-syaiful-nizam1.vercel.app';
export const financeOrigin = 'https://' + financeHost;
export const centralOrigin = 'https://southerndotcom-website-git-uat-opsfi-fd6edd-mohd-syaiful-nizam1.vercel.app';
export const databaseUrl = 'https://tfwizcztyktdurmiynzs.supabase.co';
export const organizationId = 'c08f2182-2a66-4fc9-bbe6-02a21da4d752';
export function stubFinancePreview() {
  for (const [key,value] of Object.entries({
    VERCEL_ENV:'preview', VERCEL_GIT_COMMIT_REF:'staging/production-baseline',
    VERCEL_URL:financeHost, OPSFINANCE_ORGANIZATION_BOUND:'true',
    SUPABASE_URL:databaseUrl, NEXT_PUBLIC_SUPABASE_URL:databaseUrl,
    MYOPS_ORIGIN:centralOrigin, MYOPS_DATA_BROKER_KEY:'b'.repeat(48),
    MYOPS_SSO_ENABLED:'true', NEXT_PUBLIC_MYOPS_SSO_ENABLED:'true'
  })) vi.stubEnv(key,value);
}

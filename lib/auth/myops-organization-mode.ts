export function financeOrganizationBound(env: Partial<NodeJS.ProcessEnv> = process.env): boolean {
  const db = 'https://tfwizcztyktdurmiynzs.supabase.co';
  if (env.VERCEL_ENV !== 'preview' || env.VERCEL_GIT_COMMIT_REF !== 'staging/production-baseline'
    || env.OPSFINANCE_ORGANIZATION_BOUND !== 'true'
    || (env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL) !== db
    || (env.NEXT_PUBLIC_SUPABASE_URL && env.NEXT_PUBLIC_SUPABASE_URL !== db)
    || env.MYOPS_ORIGIN !== 'https://southerndotcom-website-git-uat-opsfi-fd6edd-mohd-syaiful-nizam1.vercel.app')
    throw new Error('Staging binding required.');
  return true;
}

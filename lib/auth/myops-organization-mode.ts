export function financeOrganizationBound(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.VERCEL_ENV === 'preview' || env.VERCEL_ENV === 'production')
    && env.OPSFINANCE_ORGANIZATION_BOUND === 'true';
}

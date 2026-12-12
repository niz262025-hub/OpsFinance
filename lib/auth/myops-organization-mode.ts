export function financeOrganizationBound(env: Partial<NodeJS.ProcessEnv> = process.env): boolean {
  return (env.VERCEL_ENV === 'preview' || env.VERCEL_ENV === 'production')
    && env.OPSFINANCE_ORGANIZATION_BOUND === 'true';
}

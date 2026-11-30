// Server-only: never import this module into a browser component.
export function myopsBrokerHeaders(): Record<string, string> {
  const env = process.env;
  const isolatedPreview = env.VERCEL_ENV === 'preview'
    && env.VERCEL_GIT_COMMIT_REF === 'feature/central-org-workspace-binding'
    && (env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL) === 'https://tfwizcztyktdurmiynzs.supabase.co';
  const configuredKey = isolatedPreview
    ? env.MYOPS_OPSFINANCE_ORG_BINDING_STAGING_BROKER_KEY
    : env.MYOPS_DATA_BROKER_KEY;
  if (!configuredKey && !isolatedPreview) return {};
  const key = env.VERCEL_ENV === 'preview' ? configuredKey?.trim() : configuredKey;
  if (!key || !/^[A-Za-z0-9_-]{32,256}$/.test(key)) throw new Error('Invalid server broker configuration.');
  return {'x-myops-broker-key': key};
}

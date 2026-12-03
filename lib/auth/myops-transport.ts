import { financeAccessFromEntitlement } from './myops-trial-policy';
import { createHash, createPrivateKey, randomBytes, sign } from 'node:crypto';

// Node server only. Never import this module into a client component or Edge middleware.
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number' && Number.isFinite(value)) return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (typeof value === 'object' && value && Object.getPrototypeOf(value) === Object.prototype) {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  throw new Error('Invalid MYOPS request body.');
}

export interface MyopsTransportConfig {
  origin: string;
  appId: string;
  privateKey: string;
  keyVersion: 'current' | 'next';
}

export function signMyopsRequest(config: MyopsTransportConfig, endpoint: 'redeem' | 'entitlement', body: unknown,
  timestamp = String(Date.now()), nonce = randomBytes(32).toString('base64url')) {
  if (typeof window !== 'undefined') throw new Error('MYOPS credentials are server-only.');
  const origin = new URL(config.origin);
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash
      || !/^[a-z][a-z0-9_-]{1,31}$/.test(config.appId) || !['current', 'next'].includes(config.keyVersion)
      || !/^\d{13}$/.test(timestamp) || !/^[A-Za-z0-9_-]{16,128}$/.test(nonce)) throw new Error('Invalid MYOPS configuration.');
  const key = createPrivateKey(config.privateKey);
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('MYOPS requires an Ed25519 key.');
  const path = `/api/app/${endpoint}`;
  const payload = canonicalJson(body);
  const digest = createHash('sha256').update(payload).digest('hex');
  const message = `POST\n${path}\n${config.appId}\n${config.keyVersion}\n${timestamp}\n${nonce}\n${digest}`;
  return { url: `${origin.origin}${path}`, body: payload, headers: {
    'Content-Type': 'application/json',
    'x-myops-app-id': config.appId,
    'x-myops-key-version': config.keyVersion,
    'x-myops-timestamp': timestamp,
    'x-myops-nonce': nonce,
    'x-myops-signature': sign(null, Buffer.from(message), key).toString('base64url'),
  } };
}

export function previewBootstrapDiagnostic(request: URL, response: Response) {
  const raw = response.headers.get('location');
  let destination: URL | null = null;
  try { if (raw) destination = new URL(raw, request); } catch {}
  const knownHost = destination && (destination.origin === request.origin || destination.hostname === 'vercel.com' || destination.hostname.endsWith('.vercel.com'));
  const knownPaths = ['/api/app/redeem', '/api/app/entitlement', '/login', '/sso-api'];
  const cookies = response.headers.getSetCookie();
  const attributes = ['secure', 'httponly', 'samesite', 'path', 'domain', 'max-age', 'expires'].filter(name =>
    cookies.some(cookie => cookie.split(';').slice(1).some(part => part.trim().split('=')[0].toLowerCase() === name)));
  const requestId = response.headers.get('x-vercel-id') || '';
  return {
    requestOrigin: request.origin, status: response.status,
    destinationOrigin: knownHost ? destination!.origin : destination ? '[other]' : null,
    destinationPath: destination && knownPaths.includes(destination.pathname) ? destination.pathname : destination ? '[other]' : null,
    setCookiePresent: cookies.length > 0, cookieAttributes: attributes,
    correlation: /^[a-z0-9:.-]{1,160}$/i.test(requestId) ? requestId : null,
    layer: response.headers.get('x-vercel-error') === 'DEPLOYMENT_PROTECTION' ? 'vercel_protection' : 'unknown',
  };
}
// Cache only Vercel transport authentication, never user/session entitlement.
// A warm instance shares one bootstrap for concurrent requests to the same portal.
const previewCookies = new WeakMap<typeof fetch, Map<string, { expires: number; cookie: Promise<string> }>>();

export async function requestMyops(config: MyopsTransportConfig, endpoint: 'redeem' | 'entitlement', body: unknown,
  transport: typeof fetch = fetch): Promise<unknown> {
  const request = signMyopsRequest(config, endpoint, body);
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  // Owner-approved, expiring preview access only. Never send the bearer to another
  // origin or production, and never follow redirects carrying it.
  const configuredPreview = process.env.VERCEL_ENV === 'preview' && config.origin === process.env.MYOPS_ORIGIN;
  const centralPreview = configuredPreview
    && (url.origin === 'https://southerndotcom-website-git-fix-stagi-3dae88-mohd-syaiful-nizam1.vercel.app'
      || (url.origin === 'https://southerndotcom-website-git-uat-opsfi-fd6edd-mohd-syaiful-nizam1.vercel.app'
        && process.env.VERCEL_GIT_COMMIT_REF === 'feature/central-org-workspace-binding'
        && (process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL) === 'https://tfwizcztyktdurmiynzs.supabase.co'));
  const automationSecret = centralPreview ? process.env.MYOPS_CENTRAL_PREVIEW_BYPASS_SECRET : undefined;
  const previewShare = process.env.MYOPS_STAGING_SHARE_TOKEN;
  if (automationSecret) {
    headers.set('x-vercel-protection-bypass', automationSecret);
  } else if (configuredPreview && previewShare) {
    if (!/^[A-Za-z0-9_-]{16,256}$/.test(previewShare)) throw new Error('Invalid staging access configuration.');
    let entries = previewCookies.get(transport);
    if (!entries) { entries = new Map(); previewCookies.set(transport, entries); }
    const cacheKey = `${url.origin}:${createHash('sha256').update(previewShare).digest('hex')}`;
    let entry = entries.get(cacheKey);
    if (!entry || entry.expires <= Date.now()) {
      // Keep the cache bounded when configuration changes on a warm instance.
      entries.clear();
      const cookiePromise = (async () => {
        const bootstrapUrl = new URL(url);
        bootstrapUrl.searchParams.set('_vercel_share', previewShare);
        // Vercel exchanges the approved share link for an HttpOnly protection cookie.
        // Do not follow its redirect or send the signed ticket during that exchange.
        const bootstrap = await transport(bootstrapUrl.href, {method:'GET',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(20000)});
        const location = bootstrap.headers.get('location');
        const destination = location ? new URL(location,bootstrapUrl) : null;
        const cookie = bootstrap.headers.getSetCookie().find(value=>value.startsWith('_vercel_jwt='))?.split(';')[0];
        if (![302,303,307,308].includes(bootstrap.status) || !destination || destination.href!==url.href
          || !cookie || !/^_vercel_jwt=[A-Za-z0-9._-]+$/.test(cookie)) {
          console.warn('myops_preview_bootstrap_rejected', bootstrap.status, destination?.href === url.href, Boolean(cookie));
          console.warn('myops_preview_bootstrap_diagnostic', previewBootstrapDiagnostic(url, bootstrap));
          throw new Error('MYOPS access could not be verified.');
        }
        return cookie;
      })();
      entry = { expires: Date.now() + 30000, cookie: cookiePromise };
      entries.set(cacheKey, entry);
      cookiePromise.catch(() => { if (entries!.get(cacheKey) === entry) entries!.delete(cacheKey); });
    }
    headers.set('Cookie', await entry.cookie);
  }
  let response: Response;
  try {
    response = await transport(url.href, { method: 'POST', headers, body: request.body,
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000) });
  } catch (error) {
    if (process.env.VERCEL_ENV === 'preview') console.warn('myops_preview_transport_failed',
      error instanceof Error && ['TimeoutError','AbortError','TypeError'].includes(error.name) ? error.name : 'network');
    throw new Error('MYOPS access could not be verified.');
  }
  // Do not propagate upstream errors, credentials, tickets or response bodies into logs/UI.
  if (!response.ok) {
    previewCookies.get(transport)?.clear();
    if (process.env.VERCEL_ENV === 'preview') console.warn('myops_preview_transport_failed','http',response.status);
    throw new Error('MYOPS access could not be verified.');
  }
  return response.json();
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export interface MyopsGrant {
  onboarding_profile?: unknown;
  session_id: string;
  user_ref: string;
  product: 'opsfinance';
  idle_seconds: number;
  max_session_seconds: number;
  organization_id?: string;
}

export async function redeemMyopsTicket(config: MyopsTransportConfig, ticket: string, transport: typeof fetch = fetch): Promise<MyopsGrant> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(ticket)) throw new Error('Invalid launch ticket.');
  const result = await requestMyops(config, 'redeem', { ticket }, transport) as Partial<MyopsGrant> | null;
  if (!result || result.product !== 'opsfinance' || !UUID.test(result.session_id ?? '')
      || !/^[A-Za-z0-9_-]{43}$/.test(result.user_ref ?? '')
      || !Number.isInteger(result.idle_seconds) || result.idle_seconds! <= 0 || result.idle_seconds! > 900
      || !Number.isInteger(result.max_session_seconds) || result.max_session_seconds! <= 0 || result.max_session_seconds! > 43200) {
    throw new Error('Invalid MYOPS grant.');
  }
  if (process.env.VERCEL_ENV === 'preview' && process.env.OPSFINANCE_ORGANIZATION_BOUND === 'true' && !UUID.test(result.organization_id ?? '')) throw new Error('Invalid MYOPS organization.');
  return result as MyopsGrant;
}

// Fresh, server-side check on each protected operation. A failed lookup never grants access.
export async function checkMyopsEntitlement(config: MyopsTransportConfig, sessionId: string, activity: boolean,
  transport: typeof fetch = fetch, organizationId?: string) {
  if (!UUID.test(sessionId)) throw new Error('Invalid application session.');
  const bound = process.env.VERCEL_ENV === 'preview' && process.env.OPSFINANCE_ORGANIZATION_BOUND === 'true';
  if (bound && (!organizationId || !UUID.test(organizationId))) throw new Error('Invalid MYOPS organization.');
  const result = await requestMyops(config, 'entitlement', {
    session_id: sessionId, product: 'opsfinance', activity, ...(bound ? { organization_id: organizationId } : {}),
  }, transport) as { entitled?: boolean; session_active?: boolean; organization_id?: string; access_mode?: unknown; trial?: unknown } | null;
  if (bound && result?.organization_id !== organizationId) throw new Error('MYOPS organization denied.');
  // MYOPS is the sole source of truth for entitlement, including 7-day trials.
  // The app must not hide a trial behind a local preview-only gate.
  return financeAccessFromEntitlement(result, true);
}

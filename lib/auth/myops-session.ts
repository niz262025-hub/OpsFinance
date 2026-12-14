import { financeOrganizationBound } from './myops-organization-mode';
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, randomBytes } from 'node:crypto';
import type { MyopsTransportConfig } from './myops-transport';
import { myopsBrokerHeaders } from './myops-broker';

export const MYOPS_COOKIE = '__Host-opsfinance-sso';
export interface AppSession {
  version: 1;
  sessionId: string;
  userRef: string;
  userId: string;
  businessId: string;
  accessToken: string;
  expiresAt: number;
  organizationId?: string;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function ssoEnabled() { return process.env.MYOPS_SSO_ENABLED === 'true'; }
export function ssoConfig(): { transport: MyopsTransportConfig; appOrigin: string; secret: string } {
  financeOrganizationBound();
  // Production cutover additionally needs a verified Data API broker gate so old local
  // Supabase credentials cannot circumvent central entitlement checks. Not enabled here.
  if (!ssoEnabled() || process.env.NEXT_PUBLIC_MYOPS_SSO_ENABLED !== 'true') throw new Error('SSO is not enabled for this deployment.');
  // Production stays fail-closed until the Data API broker gate is reviewed and explicitly enabled.
  if (process.env.VERCEL_ENV === 'production' && process.env.MYOPS_PRODUCTION_DATA_GATE_VERIFIED !== 'true') {
    throw new Error('Production SSO requires a verified Data API broker gate.');
  }
  if (process.env.VERCEL_ENV === 'production' && !myopsBrokerHeaders()['x-myops-broker-key']) {
    throw new Error('Production SSO requires a server Data API broker credential.');
  }
  const host = process.env.VERCEL_URL;
  if (!host || !/^opsfinance-[a-z0-9]{9}-mohd-syaiful-nizam1\.vercel\.app$/.test(host)) throw new Error('Invalid immutable Preview host.');
  const appOrigin = 'https://' + host;
  const origin = process.env.MYOPS_ORIGIN ?? '';
  for (const value of [appOrigin, origin]) {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.origin !== value) throw new Error('Invalid SSO origin.');
  }
  if (process.env.VERCEL_ENV === 'production' && origin !== 'https://www.myops.com.my') {
    throw new Error('Production SSO requires the live MYOPS Central origin.');
  }
  const secret = process.env.MYOPS_APP_SESSION_SECRET ?? '';
  if (secret.length < 32 || !process.env.MYOPS_APP_PRIVATE_KEY) throw new Error('SSO configuration is incomplete.');
  // Reject passwords or malformed material masquerading as an Ed25519 private key.
  try {
    const key = createPrivateKey(process.env.MYOPS_APP_PRIVATE_KEY);
    if (key.asymmetricKeyType !== 'ed25519') throw new Error('invalid key type');
  } catch { throw new Error('SSO Ed25519 private key is invalid.'); }
  return { appOrigin, secret, transport: { origin, appId: 'opsfinance', keyVersion: (process.env.VERCEL_ENV === 'preview' && process.env.MYOPS_APP_KEY_VERSION === 'next' ? 'next' : 'current') as 'current' | 'next', privateKey: process.env.MYOPS_APP_PRIVATE_KEY } };
}
export function sealSession(session: AppSession, secret: string): string {
  if (secret.length < 32) throw new Error('Invalid session key.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', createHash('sha256').update(secret).digest(), iv);
  cipher.setAAD(Buffer.from(MYOPS_COOKIE));
  const data = Buffer.concat([cipher.update(JSON.stringify(session)), cipher.final()]);
  const value = Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url');
  if (value.length > 3800) throw new Error('Application session exceeds cookie capacity.');
  return value;
}
export function openSession(value: string | undefined, secret: string, now = Date.now()): AppSession | null {
  try {
    if (secret.length < 32 || !value || value.length > 3800 || !/^[A-Za-z0-9_-]+$/.test(value)) return null;
    const bytes = Buffer.from(value, 'base64url');
    const cipher = createDecipheriv('aes-256-gcm', createHash('sha256').update(secret).digest(), bytes.subarray(0,12));
    cipher.setAAD(Buffer.from(MYOPS_COOKIE)); cipher.setAuthTag(bytes.subarray(12,28));
    const session = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString()) as AppSession;
    if (session.version !== 1 || !UUID.test(session.sessionId) || !UUID.test(session.userId) || !UUID.test(session.businessId)
      || !/^[A-Za-z0-9_-]{43}$/.test(session.userRef) || typeof session.accessToken !== 'string' || !session.accessToken
      || (session.organizationId !== undefined && !UUID.test(session.organizationId))
      || (financeOrganizationBound() && !session.organizationId)
      || !Number.isSafeInteger(session.expiresAt) || session.expiresAt <= now || session.expiresAt > now + 43200000) return null;
    return session;
  } catch { return null; }
}

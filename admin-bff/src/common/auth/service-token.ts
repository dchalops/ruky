import { createHmac } from 'crypto';

const TOKEN_TTL_SECONDS = 60;
const REFRESH_MARGIN_SECONDS = 10;

let cached: { token: string; exp: number } | null = null;

function base64url(input: string | Buffer): string {
  return Buffer.from(input).toString('base64url');
}

/**
 * Short-lived HS256 JWT identifying admin-bff itself (`role: SERVICE`), used
 * for backend calls that are not made on behalf of a logged-in admin
 * (dashboard KPIs, cached aggregates). Backends accept SERVICE only on
 * read-only staff endpoints. Signed with the platform JWT secret, the same
 * pattern dispatch-service uses for its service-to-service calls.
 */
export function getServiceToken(now = Math.floor(Date.now() / 1000)): string {
  if (cached && cached.exp - REFRESH_MARGIN_SECONDS > now) return cached.token;

  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret) throw new Error('JWT_ACCESS_SECRET is not configured');

  const exp = now + TOKEN_TTL_SECONDS;
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ sub: 'admin-bff', role: 'SERVICE', iat: now, exp }));
  const signature = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');

  cached = { token: `${header}.${payload}.${signature}`, exp };
  return cached.token;
}

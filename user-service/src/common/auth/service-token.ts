import { createHmac } from 'crypto';

const TOKEN_TTL_SECONDS = 60;
const REFRESH_MARGIN_SECONDS = 10;

const cache = new Map<string, { token: string; exp: number }>();

const base64url = (input: string | Buffer): string => Buffer.from(input).toString('base64url');

/**
 * Short-lived (60 s) HS256 JWT identifying user-service itself
 * (`{ sub: 'user-service', role: 'SERVICE' }`) for calls made without a user
 * context. Backends accept SERVICE only on read-only staff endpoints. Same
 * pattern as admin-bff `src/common/auth/service-token.ts`.
 */
export function getServiceToken(secret: string, now = Math.floor(Date.now() / 1000)): string {
  const cached = cache.get(secret);
  if (cached && cached.exp - REFRESH_MARGIN_SECONDS > now) return cached.token;

  const exp = now + TOKEN_TTL_SECONDS;
  const header = base64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ sub: 'user-service', role: 'SERVICE', iat: now, exp }));
  const signature = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');

  const token = `${header}.${payload}.${signature}`;
  cache.set(secret, { token, exp });
  return token;
}

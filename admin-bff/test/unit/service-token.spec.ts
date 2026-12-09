import { createHmac } from 'crypto';

describe('getServiceToken', () => {
  const SECRET = 'test-secret-key-that-is-at-least-32-chars';
  let getServiceToken: (now?: number) => string;

  beforeEach(() => {
    jest.resetModules();
    process.env.JWT_ACCESS_SECRET = SECRET;
    // Re-import to reset the module-level cache between tests
    ({ getServiceToken } = require('../../src/common/auth/service-token'));
  });

  const decode = (token: string) => {
    const [h, p, s] = token.split('.');
    return {
      header: JSON.parse(Buffer.from(h, 'base64url').toString()),
      payload: JSON.parse(Buffer.from(p, 'base64url').toString()),
      validSignature: createHmac('sha256', SECRET).update(`${h}.${p}`).digest('base64url') === s,
    };
  };

  it('issues a valid HS256 SERVICE token for admin-bff with a short TTL', () => {
    const now = 1_800_000_000;
    const { header, payload, validSignature } = decode(getServiceToken(now));

    expect(header).toEqual({ alg: 'HS256', typ: 'JWT' });
    expect(payload).toMatchObject({ sub: 'admin-bff', role: 'SERVICE', iat: now, exp: now + 60 });
    expect(validSignature).toBe(true);
  });

  it('reuses the cached token until close to expiry, then rotates it', () => {
    const now = 1_800_000_000;
    const first = getServiceToken(now);

    expect(getServiceToken(now + 30)).toBe(first);
    expect(getServiceToken(now + 55)).not.toBe(first);
  });

  it('fails loudly when the secret is missing', () => {
    delete process.env.JWT_ACCESS_SECRET;
    expect(() => getServiceToken()).toThrow('JWT_ACCESS_SECRET');
  });
});

import { resolveGatewayRoute } from '../../src/modules/gateway/gateway.rules';

describe('resolveGatewayRoute', () => {
  const resolve = (url: string) => {
    const r = resolveGatewayRoute(url);
    return r && { env: r.rule.serviceEnv, path: r.upstreamPath, public: !!r.rule.public };
  };

  it('rewrites admin auth to auth-service and marks it public', () => {
    expect(resolve('/api/v1/admin/auth/login')).toEqual({
      env: 'AUTH_SERVICE_URL',
      path: '/api/v1/auth/login',
      public: true,
    });
    expect(resolve('/api/v1/admin/me')).toMatchObject({ path: '/api/v1/auth/me', public: false });
  });

  it('keeps catalog admin paths and the query string', () => {
    expect(resolve('/api/v1/admin/routes?perPage=100&status=ACTIVE')).toMatchObject({
      env: 'CATALOG_SERVICE_URL',
      path: '/api/v1/admin/routes?perPage=100&status=ACTIVE',
    });
    expect(resolve('/api/v1/admin/vehicles/abc')).toMatchObject({ path: '/api/v1/admin/vehicles/abc' });
  });

  it('applies the same rewrites as the Vite dev proxy', () => {
    expect(resolve('/api/v1/admin/categories')).toMatchObject({ path: '/api/v1/admin/service-categories' });
    expect(resolve('/api/v1/admin/settings/parameters')).toMatchObject({ path: '/api/v1/admin/system-parameters' });
    expect(resolve('/api/v1/admin/settings/holidays/2026')).toMatchObject({ path: '/api/v1/admin/holidays/2026' });
    expect(resolve('/api/v1/admin/refunds/1')).toMatchObject({ env: 'PAYMENT_SERVICE_URL', path: '/api/v1/refunds/1' });
    expect(resolve('/api/v1/admin/blocks')).toMatchObject({ env: 'RATING_SERVICE_URL', path: '/admin/blocks' });
    expect(resolve('/api/v1/admin/notifications/x')).toMatchObject({ path: '/api/v1/notifications/x' });
  });

  it('matches prefixes only on segment boundaries', () => {
    expect(resolve('/api/v1/admin/routesX')).toBeNull();
    expect(resolve('/api/v1/admin/mention')).toBeNull();
    expect(resolve('/api/v1/admin/unknown')).toBeNull();
  });
});

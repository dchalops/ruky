/**
 * Pass-through rules for admin-web calls that admin-bff does not aggregate.
 *
 * admin-web sends every request to `/api/v1/admin/*`; in Docker/K8s Kong
 * routes that whole prefix to admin-bff, so these rules mirror the Vite dev
 * proxy (admin-web/vite.config.ts) — keep both in sync. Routes implemented by
 * admin-bff controllers (bookings, payments, drivers, clients, support,
 * dashboard, dispatch, users, reports/revenue…) are more specific and win
 * over the gateway's wildcard route.
 */
export interface GatewayRule {
  /** Incoming path prefix (matched on a segment boundary). */
  prefix: string;
  /** Env var holding the target service base URL. */
  serviceEnv: string;
  /** Replacement for `prefix` in the upstream path (defaults to the same prefix). */
  rewrite?: string;
  /** Allowed without a token (login / 2FA / refresh). */
  public?: boolean;
}

const CATALOG = 'CATALOG_SERVICE_URL';
const CATALOG_SAME_PATH = [
  'ads',
  'routes',
  'uploads',
  'vehicles',
  'schedules',
  'pricing-rules',
  'surge-zones',
  'service-categories',
  'operating-zones',
  'holidays',
  'system-parameters',
].map<GatewayRule>((p) => ({ prefix: `/api/v1/admin/${p}`, serviceEnv: CATALOG }));

// Order matters: more specific prefixes first.
export const GATEWAY_RULES: GatewayRule[] = [
  { prefix: '/api/v1/admin/auth', serviceEnv: 'AUTH_SERVICE_URL', rewrite: '/api/v1/auth', public: true },
  { prefix: '/api/v1/admin/me', serviceEnv: 'AUTH_SERVICE_URL', rewrite: '/api/v1/auth/me' },
  { prefix: '/api/v1/admin/categories', serviceEnv: CATALOG, rewrite: '/api/v1/admin/service-categories' },
  { prefix: '/api/v1/admin/settings/parameters', serviceEnv: CATALOG, rewrite: '/api/v1/admin/system-parameters' },
  { prefix: '/api/v1/admin/settings', serviceEnv: CATALOG, rewrite: '/api/v1/admin' },
  ...CATALOG_SAME_PATH,
  { prefix: '/api/v1/admin/refunds', serviceEnv: 'PAYMENT_SERVICE_URL', rewrite: '/api/v1/refunds' },
  // Drivers' schedule change requests (booking-service decides; the panel approves/rejects)
  { prefix: '/api/v1/admin/schedule-changes', serviceEnv: 'BOOKING_SERVICE_URL', rewrite: '/api/v1/schedule-changes' },
  // Loyalty promotions (payment-service, same path)
  { prefix: '/api/v1/admin/promotions', serviceEnv: 'PAYMENT_SERVICE_URL' },
  // Commission owed by drivers (cash rides) and their payments (payment-service, same path)
  { prefix: '/api/v1/admin/commissions', serviceEnv: 'PAYMENT_SERVICE_URL' },
  // Tips passengers left to drivers (payment-service, same path)
  { prefix: '/api/v1/admin/tips', serviceEnv: 'PAYMENT_SERVICE_URL' },
  // Referrals ("Referir a un amigo", payment-service, same path)
  { prefix: '/api/v1/admin/referrals', serviceEnv: 'PAYMENT_SERVICE_URL' },
  { prefix: '/api/v1/admin/payouts', serviceEnv: 'PAYMENT_SERVICE_URL', rewrite: '/api/v1/payouts' },
  { prefix: '/api/v1/admin/ratings', serviceEnv: 'RATING_SERVICE_URL', rewrite: '/api/v1/ratings' },
  { prefix: '/api/v1/admin/blocks', serviceEnv: 'RATING_SERVICE_URL', rewrite: '/admin/blocks' },
  { prefix: '/api/v1/admin/notifications', serviceEnv: 'NOTIFICATION_SERVICE_URL', rewrite: '/api/v1/notifications' },
  { prefix: '/api/v1/admin/locations', serviceEnv: 'LOCATION_SERVICE_URL' },
];

export interface ResolvedRoute {
  rule: GatewayRule;
  /** Upstream path + original query string. */
  upstreamPath: string;
}

/** Finds the rule for a request URL (path + optional query) and builds the upstream path. */
export function resolveGatewayRoute(url: string, rules: GatewayRule[] = GATEWAY_RULES): ResolvedRoute | null {
  const queryIndex = url.indexOf('?');
  const path = queryIndex === -1 ? url : url.slice(0, queryIndex);
  const query = queryIndex === -1 ? '' : url.slice(queryIndex);

  for (const rule of rules) {
    if (path === rule.prefix || path.startsWith(`${rule.prefix}/`)) {
      const rest = path.slice(rule.prefix.length);
      return { rule, upstreamPath: `${rule.rewrite ?? rule.prefix}${rest}${query}` };
    }
  }
  return null;
}

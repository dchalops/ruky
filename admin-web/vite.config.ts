import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

// Dev proxy targets: `npm run dev` on the host reaches the services on
// localhost; inside the docker-compose container (ADMIN_WEB_IN_DOCKER=1)
// they are reached by container name.
const inDocker = process.env.ADMIN_WEB_IN_DOCKER === '1';
const DOCKER_HOSTS: Record<number, string> = {
  3001: 'auth-service',
  3002: 'user-service',
  3003: 'catalog-service',
  3004: 'booking-service',
  3007: 'location-service',
  3009: 'payment-service',
  3010: 'rating-service',
  3011: 'notification-service',
  3012: 'admin-bff',
  8000: 'kong',
};
const svc = (port: number) =>
  `http://${inDocker ? DOCKER_HOSTS[port] : 'localhost'}:${port}`;

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      // Bank-transfer receipts (signed links from Pagos) → payment-service :3009
      '/api/v1/payments/transfer-receipts': {
        target: svc(3009),
        changeOrigin: true,
      },

      // Uploads (static files) → catalog-service :3003
      '/uploads': {
        target: svc(3003),
        changeOrigin: true,
      },

      // Auth → auth-service :3001
      '/api/v1/admin/auth': {
        target: svc(3001),
        changeOrigin: true,
        rewrite: (p) => p.replace('/api/v1/admin/auth', '/api/v1/auth'),
      },
      '/api/v1/admin/me': {
        target: svc(3001),
        changeOrigin: true,
        rewrite: (p) => p.replace('/api/v1/admin/me', '/api/v1/auth/me'),
      },
      '/api/v1/auth': {
        target: svc(3001),
        changeOrigin: true,
      },

      // Catalog → catalog-service :3003 (routes, stops, schedules, vehicles, pricing-rules, surge-zones, etc.)
      '/api/v1/admin/routes': {
        target: svc(3003),
        changeOrigin: true,
      },
      '/api/v1/admin/uploads': {
        target: svc(3003),
        changeOrigin: true,
      },
      '/api/v1/admin/ads': {
        target: svc(3003),
        changeOrigin: true,
      },
      '/api/v1/admin/vehicles': {
        target: svc(3003),
        changeOrigin: true,
      },
      '/api/v1/admin/schedules': {
        target: svc(3003),
        changeOrigin: true,
      },
      '/api/v1/admin/pricing-rules': {
        target: svc(3003),
        changeOrigin: true,
      },
      '/api/v1/admin/surge-zones': {
        target: svc(3003),
        changeOrigin: true,
      },
      '/api/v1/admin/categories': {
        target: svc(3003),
        changeOrigin: true,
        rewrite: (p) => p.replace('/api/v1/admin/categories', '/api/v1/admin/service-categories'),
      },
      '/api/v1/admin/service-categories': {
        target: svc(3003),
        changeOrigin: true,
      },
      '/api/v1/admin/operating-zones': {
        target: svc(3003),
        changeOrigin: true,
      },
      '/api/v1/admin/holidays': {
        target: svc(3003),
        changeOrigin: true,
      },
      '/api/v1/admin/settings/parameters': {
        target: svc(3003),
        changeOrigin: true,
        rewrite: (p) => p.replace('/api/v1/admin/settings/parameters', '/api/v1/admin/system-parameters'),
      },
      '/api/v1/admin/settings': {
        target: svc(3003),
        changeOrigin: true,
        rewrite: (p) => p.replace('/api/v1/admin/settings/', '/api/v1/admin/'),
      },
      '/api/v1/admin/system-parameters': {
        target: svc(3003),
        changeOrigin: true,
      },

      // Bookings → admin-bff :3012 (proxy a booking-service + nombres de ruta/cliente/paradas)
      '/api/v1/admin/bookings': {
        target: svc(3012),
        changeOrigin: true,
      },
      '/api/v1/bookings': {
        target: svc(3004),
        changeOrigin: true,
      },
      // Schedule change requests → booking-service :3004 (admin-bff gateway rule)
      '/api/v1/admin/schedule-changes': {
        target: svc(3004),
        changeOrigin: true,
        rewrite: (p) => p.replace('/api/v1/admin/schedule-changes', '/api/v1/schedule-changes'),
      },

      // Payments → admin-bff :3012 (stub listing + refund)
      '/api/v1/admin/payments': {
        target: svc(3012),
        changeOrigin: true,
      },
      // Promotions → payment-service :3009 (same path; admin-bff gateway rule)
      '/api/v1/admin/promotions': {
        target: svc(3009),
        changeOrigin: true,
      },
      // Tips → payment-service :3009 (same path; admin-bff gateway rule)
      '/api/v1/admin/tips': {
        target: svc(3009),
        changeOrigin: true,
      },
      // Referrals → payment-service :3009 (same path; admin-bff gateway rule)
      '/api/v1/admin/referrals': {
        target: svc(3009),
        changeOrigin: true,
      },
      '/api/v1/admin/refunds': {
        target: svc(3009),
        changeOrigin: true,
        rewrite: (p) => p.replace('/api/v1/admin/refunds', '/api/v1/refunds'),
      },
      '/api/v1/admin/payouts': {
        target: svc(3009),
        changeOrigin: true,
        rewrite: (p) => p.replace('/api/v1/admin/payouts', '/api/v1/payouts'),
      },

      // Ratings → rating-service :3010
      '/api/v1/admin/ratings': {
        target: svc(3010),
        changeOrigin: true,
        rewrite: (p) => p.replace('/api/v1/admin/ratings', '/api/v1/ratings'),
      },
      // Reports → admin-bff :3012 (stub)
      '/api/v1/admin/reports': {
        target: svc(3012),
        changeOrigin: true,
      },
      '/api/v1/admin/blocks': {
        target: svc(3010),
        changeOrigin: true,
        rewrite: (p) => p.replace('/api/v1/admin/', '/admin/'),
      },

      // Notifications → notification-service :3011
      '/api/v1/admin/notifications': {
        target: svc(3011),
        changeOrigin: true,
        rewrite: (p) => p.replace('/api/v1/admin/notifications', '/api/v1/notifications'),
      },

      // Location → location-service :3007
      '/api/v1/admin/locations': {
        target: svc(3007),
        changeOrigin: true,
      },

      // Driver document / avatar files (relative URLs from user-service) → Kong
      '/api/v1/users': {
        target: svc(8000),
        changeOrigin: true,
      },

      // Drivers / Clients → admin-bff :3012 (user-service profiles+KYC, auth-service status, booking totals)
      '/api/v1/admin/drivers': {
        target: svc(3012),
        changeOrigin: true,
      },
      '/api/v1/admin/clients': {
        target: svc(3012),
        changeOrigin: true,
      },

      // Comisiones por cobrar → payment-service :3009 (same path)
      '/api/v1/admin/commissions': {
        target: svc(3009),
        changeOrigin: true,
      },
      // Avisos (announcements) → admin-bff :3012 (resolves recipients, notification-service sends)
      '/api/v1/admin/announcements': {
        target: svc(3012),
        changeOrigin: true,
      },
      // Support → admin-bff :3012 (proxy to rating-service tickets)
      '/api/v1/admin/support': {
        target: svc(3012),
        changeOrigin: true,
      },
      // Private pricing → admin-bff :3012 (stub)
      '/api/v1/admin/private-pricing': {
        target: svc(3012),
        changeOrigin: true,
      },

      // Fallback: admin-bff :3012 (dashboard, dispatch, users, exports)
      '/api': {
        target: svc(3012),
        changeOrigin: true,
      },
    },
  },
});

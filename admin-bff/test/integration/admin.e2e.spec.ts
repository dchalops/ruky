import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { ConfigModule } from '@nestjs/config';
import { DashboardModule } from '../../src/modules/dashboard/dashboard.module';
import { AdminReportsModule } from '../../src/modules/reports/reports.module';
import { ExportsModule } from '../../src/modules/exports/exports.module';
import { RedisService } from '../../src/infrastructure/redis/redis.service';
import { CircuitBreakerService } from '../../src/infrastructure/circuit-breaker/circuit-breaker.service';
import { BookingServiceClient } from '../../src/clients/booking.client';
import { UserServiceClient } from '../../src/clients/user.client';
import { PaymentServiceClient } from '../../src/clients/payment.client';
import { RatingServiceClient } from '../../src/clients/rating.client';
import { LocationServiceClient } from '../../src/clients/location.client';
import { CatalogServiceClient } from '../../src/clients/catalog.client';
import { DispatchServiceClient } from '../../src/clients/dispatch.client';
import { JwtAuthGuard } from '../../src/common/guards/jwt-auth.guard';
import { AppValidationPipe } from '../../src/common/pipes/validation.pipe';
import { MetricsController } from '../../src/modules/dashboard/metrics.controller';

describe('Admin BFF E2E', () => {
  let app: NestFastifyApplication;

  const mockRedis = { get: jest.fn().mockResolvedValue(null), set: jest.fn(), del: jest.fn() };
  const mockCbService = new CircuitBreakerService();

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [
            () => ({
              JWT_ACCESS_SECRET: 'test-secret-key-that-is-at-least-32-chars',
              REDIS_URL: 'redis://localhost:6389',
              BOOKING_SERVICE_URL: 'http://localhost:3003',
              USER_SERVICE_URL: 'http://localhost:3001',
              PAYMENT_SERVICE_URL: 'http://localhost:3009',
              RATING_SERVICE_URL: 'http://localhost:3010',
              LOCATION_SERVICE_URL: 'http://localhost:3007',
              CATALOG_SERVICE_URL: 'http://localhost:3002',
              DISPATCH_SERVICE_URL: 'http://localhost:3008',
              USE_LOCAL_STORAGE: true,
              LOCAL_STORAGE_PATH: './test-exports',
            }),
          ],
        }),
        DashboardModule,
        AdminReportsModule,
        ExportsModule,
      ],
      controllers: [MetricsController],
      // MetricsController lives in the root module, so it needs its own provider
      providers: [{ provide: CircuitBreakerService, useValue: mockCbService }],
    })
      .overrideProvider(RedisService)
      .useValue(mockRedis)
      .overrideProvider(CircuitBreakerService)
      .useValue(mockCbService)
      .overrideProvider(BookingServiceClient)
      .useValue({
        getActiveBookingsCount: jest.fn().mockResolvedValue(10),
        getNewBookingsTodayCount: jest.fn().mockResolvedValue(25),
        getTripForDriver: jest.fn().mockResolvedValue(null),
      })
      .overrideProvider(UserServiceClient)
      .useValue({ getOnlineDriversCount: jest.fn().mockResolvedValue(5) })
      .overrideProvider(PaymentServiceClient)
      .useValue({
        getRevenueTodayUsd: jest.fn().mockResolvedValue(800),
        getRevenueReport: jest.fn().mockResolvedValue({
          total: 5000,
          currency: 'USD',
          period: '2026-05-01/2026-05-10',
        }),
      })
      .overrideProvider(RatingServiceClient)
      .useValue({ getOpenReportsCount: jest.fn().mockResolvedValue(2) })
      .overrideProvider(LocationServiceClient)
      .useValue({ getNearbyDrivers: jest.fn().mockResolvedValue([]) })
      .overrideProvider(DispatchServiceClient)
      .useValue({
        getActiveTripsCount: jest.fn().mockResolvedValue(1),
        getMetrics: jest.fn().mockResolvedValue(null),
      })
      .overrideProvider(CatalogServiceClient)
      .useValue({ getRoutes: jest.fn().mockResolvedValue([]) })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          const request = context.switchToHttp().getRequest();
          request.user = { userId: 'admin-id', role: 'ADMIN' };
          return true;
        },
      })
      .compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );
    app.useGlobalPipes(new AppValidationPipe());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('GET /api/v1/admin/dashboard/kpis', () => {
    it('should return all KPIs', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/dashboard/kpis',
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body).toHaveProperty('activeBookings');
      expect(body).toHaveProperty('onlineDrivers');
      expect(body).toHaveProperty('revenueToday');
      expect(body).toHaveProperty('newBookingsToday');
      expect(body).toHaveProperty('openReports');
      expect(body).toHaveProperty('degraded');
    });
  });

  describe('GET /api/v1/admin/dashboard/live-map', () => {
    it('should return drivers list', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/admin/dashboard/live-map',
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(Array.isArray(body)).toBe(true);
    });
  });

  describe('GET /admin/reports/revenue', () => {
    it('should return revenue data', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/admin/reports/revenue?from=2026-05-01&to=2026-05-10',
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body).toHaveProperty('total');
      expect(body).toHaveProperty('currency');
    });

    it('should reject missing date params', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/admin/reports/revenue',
      });

      expect(response.statusCode).toBe(400);
    });
  });

  describe('GET /metrics', () => {
    it('should return circuit breaker metrics', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/metrics',
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body).toHaveProperty('circuitBreakers');
      expect(body).toHaveProperty('timestamp');
    });
  });
});

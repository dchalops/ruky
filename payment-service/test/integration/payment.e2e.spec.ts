import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { ConfigModule } from '@nestjs/config';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { RedisService } from '../../src/infrastructure/redis/redis.service';
import { RabbitMQService } from '../../src/infrastructure/rabbitmq/rabbitmq.service';
import { PaymentsModule } from '../../src/modules/payments/payments.module';
import { RefundsModule } from '../../src/modules/refunds/refunds.module';
import { WebhooksModule } from '../../src/modules/webhooks/webhooks.module';
import { PayoutsModule } from '../../src/modules/payouts/payouts.module';
import { JwtAuthGuard } from '../../src/common/guards/jwt-auth.guard';
import { AppValidationPipe } from '../../src/common/pipes/validation.pipe';

describe('Payment E2E', () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [
            () => ({
              JWT_ACCESS_SECRET: 'test-secret-key-that-is-at-least-32-chars',
              REDIS_URL: 'redis://localhost:6387',
              DEFAULT_PLATFORM_PCT: 0.2,
              DEFAULT_DRIVER_PCT: 0.8,
            }),
          ],
        }),
        PaymentsModule,
        RefundsModule,
        WebhooksModule,
        PayoutsModule,
      ],
    })
      .overrideProvider(RabbitMQService)
      .useValue({ subscribe: jest.fn(), publish: jest.fn(), getChannel: jest.fn() })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          const request = context.switchToHttp().getRequest();
          request.user = { userId: 'test-user-id', role: 'ADMIN' };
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

  describe('POST /api/v1/payments/charge', () => {
    it('should create a charge', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/payments/charge',
        payload: {
          bookingId: '00000000-0000-0000-0000-000000000001',
          userId: '00000000-0000-0000-0000-000000000002',
          driverId: '00000000-0000-0000-0000-000000000003',
          amount: 15.5,
          currency: 'USD',
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body).toHaveProperty('id');
      expect(body).toHaveProperty('status');
    });

    it('should reject missing bookingId', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/payments/charge',
        payload: {
          userId: '00000000-0000-0000-0000-000000000002',
          amount: 15.5,
          currency: 'USD',
        },
      });

      expect(response.statusCode).toBe(400);
    });

    it('should reject negative amount', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/payments/charge',
        payload: {
          bookingId: '00000000-0000-0000-0000-000000000001',
          userId: '00000000-0000-0000-0000-000000000002',
          amount: -5,
          currency: 'USD',
        },
      });

      expect(response.statusCode).toBe(400);
    });
  });

  describe('POST /api/v1/refunds', () => {
    it('should reject invalid transactionId', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/refunds',
        payload: {
          transactionId: 'not-a-uuid',
          amount: 5.0,
        },
      });

      expect(response.statusCode).toBe(400);
    });
  });

  describe('POST /api/v1/webhooks/stripe', () => {
    it('should accept a webhook with valid payload', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/webhooks/stripe',
        headers: {
          'stripe-signature': 'test-signature',
          'content-type': 'application/json',
        },
        payload: JSON.stringify({
          type: 'payment_intent.succeeded',
          data: { object: { id: 'pi_test_e2e' } },
        }),
      });

      expect(response.statusCode).toBe(200);
    });
  });

  describe('GET /api/v1/payments/drivers/:driverId/balance', () => {
    it('should return driver balance', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/payments/drivers/00000000-0000-0000-0000-000000000003/balance',
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body).toHaveProperty('driverId');
      expect(body).toHaveProperty('available');
    });
  });
});

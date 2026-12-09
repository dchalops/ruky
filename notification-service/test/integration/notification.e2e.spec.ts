import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { RedisService } from '../../src/infrastructure/redis/redis.service';
import { RabbitMQService } from '../../src/infrastructure/rabbitmq/rabbitmq.service';
import { NotificationsModule } from '../../src/modules/notifications/notifications.module';
import { TemplatesModule } from '../../src/modules/templates/templates.module';
import { QueueModule } from '../../src/modules/queue/queue.module';
import { JwtAuthGuard } from '../../src/common/guards/jwt-auth.guard';
import { AppValidationPipe } from '../../src/common/pipes/validation.pipe';
import * as jwt from 'jsonwebtoken';

describe('Notification E2E', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaService;
  const JWT_SECRET = 'test-secret-key-that-is-at-least-32-chars';

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [
            () => ({
              JWT_ACCESS_SECRET: JWT_SECRET,
              REDIS_URL: 'redis://localhost:6386',
              ADMIN_PHONE_NUMBER: '+593999999999',
            }),
          ],
        }),
        BullModule.forRoot({
          connection: { host: 'localhost', port: 6386 },
        }),
        NotificationsModule,
        TemplatesModule,
        QueueModule,
      ],
    })
      .overrideProvider(RabbitMQService)
      .useValue({ subscribe: jest.fn(), getChannel: jest.fn() })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: any) => {
          const request = context.switchToHttp().getRequest();
          request.user = { userId: 'test-user-id', role: 'PASSENGER' };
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

    prisma = moduleFixture.get<PrismaService>(PrismaService);
  });

  afterAll(async () => {
    await app?.close();
  });

  describe('GET /api/v1/notifications', () => {
    it('should return empty notifications list', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/notifications',
      });

      expect(response.statusCode).toBe(200);
      const body = JSON.parse(response.body);
      expect(body).toHaveProperty('items');
      expect(body).toHaveProperty('total');
      expect(Array.isArray(body.items)).toBe(true);
    });

    it('should filter by unread only', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/notifications?unreadOnly=true',
      });

      expect(response.statusCode).toBe(200);
    });

    it('should filter by channel', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/notifications?channel=PUSH',
      });

      expect(response.statusCode).toBe(200);
    });

    it('should respect limit parameter', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/notifications?limit=5',
      });

      expect(response.statusCode).toBe(200);
    });

    it('should reject invalid limit', async () => {
      const response = await app.inject({
        method: 'GET',
        url: '/api/v1/notifications?limit=100',
      });

      expect(response.statusCode).toBe(400);
    });
  });

  describe('PATCH /api/v1/notifications/:id/read', () => {
    it('should mark notification as read', async () => {
      const response = await app.inject({
        method: 'PATCH',
        url: '/api/v1/notifications/00000000-0000-0000-0000-000000000001/read',
      });

      // 204 No Content on success
      expect(response.statusCode).toBe(204);
    });

    it('should reject invalid UUID', async () => {
      const response = await app.inject({
        method: 'PATCH',
        url: '/api/v1/notifications/invalid-uuid/read',
      });

      expect(response.statusCode).toBe(400);
    });
  });
});

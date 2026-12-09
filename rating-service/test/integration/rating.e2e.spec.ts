import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { ConfigModule } from '@nestjs/config';
import { RatingsModule } from '../../src/modules/ratings/ratings.module';
import { ReportsModule } from '../../src/modules/reports/reports.module';
import { BlocksModule } from '../../src/modules/blocks/blocks.module';
import { RabbitMQService } from '../../src/infrastructure/rabbitmq/rabbitmq.service';
import { BookingClient } from '../../src/clients/booking.client';
import { UserClient } from '../../src/clients/user.client';
import { NotificationClient } from '../../src/clients/notification.client';
import { JwtAuthGuard } from '../../src/common/guards/jwt-auth.guard';
import { AppValidationPipe } from '../../src/common/pipes/validation.pipe';

describe('Rating E2E', () => {
  let app: NestFastifyApplication;

  const mockBookingClient = {
    getBooking: jest.fn().mockResolvedValue({
      id: '00000000-0000-0000-0000-000000000001',
      status: 'COMPLETED',
      passengerId: 'test-user-id',
      driverId: '00000000-0000-0000-0000-000000000003',
    }),
    usersSharedBooking: jest.fn().mockResolvedValue(true),
  };

  const mockUserClient = {
    updateDriverRating: jest.fn().mockResolvedValue(undefined),
    updateClientRating: jest.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          load: [
            () => ({
              JWT_ACCESS_SECRET: 'test-secret-key-that-is-at-least-32-chars',
              REDIS_URL: 'redis://localhost:6388',
              USER_SERVICE_URL: 'http://localhost:3001',
              BOOKING_SERVICE_URL: 'http://localhost:3003',
              NOTIFICATION_SERVICE_URL: 'http://localhost:3011',
              VIOLENCE_KEYWORDS: 'amenaza,golpe,arma,violencia',
            }),
          ],
        }),
        RatingsModule,
        ReportsModule,
        BlocksModule,
      ],
    })
      .overrideProvider(RabbitMQService)
      .useValue({ subscribe: jest.fn(), publish: jest.fn(), getChannel: jest.fn() })
      .overrideProvider(BookingClient)
      .useValue(mockBookingClient)
      .overrideProvider(UserClient)
      .useValue(mockUserClient)
      .overrideProvider(NotificationClient)
      .useValue({ sendRatingReminder: jest.fn(), notifyAdminHighSeverityReport: jest.fn() })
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

  describe('POST /api/v1/ratings', () => {
    it('should create a rating', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/ratings',
        payload: {
          bookingId: '00000000-0000-0000-0000-000000000001',
          toUserId: '00000000-0000-0000-0000-000000000003',
          roleRated: 'DRIVER',
          score: 5,
          comment: 'Excellent!',
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body).toHaveProperty('id');
      expect(body.score).toBe(5);
    });

    it('should reject score out of range (422)', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/ratings',
        payload: {
          bookingId: '00000000-0000-0000-0000-000000000001',
          toUserId: '00000000-0000-0000-0000-000000000003',
          roleRated: 'DRIVER',
          score: 10,
        },
      });

      expect(response.statusCode).toBe(400);
    });

    it('should reject invalid roleRated', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/ratings',
        payload: {
          bookingId: '00000000-0000-0000-0000-000000000001',
          toUserId: '00000000-0000-0000-0000-000000000003',
          roleRated: 'INVALID',
          score: 5,
        },
      });

      expect(response.statusCode).toBe(400);
    });
  });

  describe('POST /api/v1/reports', () => {
    it('should create a report', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/reports',
        payload: {
          reportedUserId: '00000000-0000-0000-0000-000000000003',
          bookingId: '00000000-0000-0000-0000-000000000001',
          category: 'INAPPROPRIATE_BEHAVIOR',
          description: 'The driver was very rude during the trip and used bad language.',
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body).toHaveProperty('id');
      expect(body.status).toBe('OPEN');
    });
  });

  describe('POST /admin/blocks', () => {
    it('should create a user block', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/admin/blocks',
        payload: {
          blockerId: '00000000-0000-0000-0000-000000000002',
          blockedId: '00000000-0000-0000-0000-000000000003',
          reason: 'Repeated safety violations',
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.body);
      expect(body).toHaveProperty('id');
    });
  });
});

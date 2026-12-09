import { Test, TestingModule } from '@nestjs/testing';
import {
  FastifyAdapter,
  NestFastifyApplication,
} from '@nestjs/platform-fastify';
import { AppModule } from '../../src/app.module';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { RedisService } from '../../src/infrastructure/redis/redis.service';
import { SMS_SERVICE } from '../../src/infrastructure/sms/sms.interface';
import { MockSmsService } from '../../src/infrastructure/sms/mock-sms.service';
import { RabbitMQService } from '../../src/infrastructure/rabbitmq/rabbitmq.service';

describe('Auth E2E', () => {
  let app: NestFastifyApplication;
  let prisma: PrismaService;
  let redis: RedisService;
  let mockSms: MockSmsService;

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(SMS_SERVICE)
      .useClass(MockSmsService)
      .overrideProvider(RabbitMQService)
      .useValue({ publish: jest.fn(), onModuleInit: jest.fn(), onModuleDestroy: jest.fn() })
      .compile();

    app = module.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );

    await app.init();
    await app.getHttpAdapter().getInstance().ready();

    prisma = module.get(PrismaService);
    redis = module.get(RedisService);
    mockSms = module.get(SMS_SERVICE);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    // Clean test data
    await prisma.passwordResetToken.deleteMany();
    await prisma.twoFactorSecret.deleteMany();
    await prisma.loginAttempt.deleteMany();
    await prisma.otpCode.deleteMany();
    await prisma.refreshToken.deleteMany();
    await prisma.refreshTokenFamily.deleteMany();
    await prisma.user.deleteMany();
  });

  describe('POST /api/v1/auth/register/client', () => {
    it('should register a new client', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register/client',
        payload: {
          phone: '+593991234567',
          firstName: 'María',
          lastName: 'García',
        },
      });

      expect(response.statusCode).toBe(201);
      const body = JSON.parse(response.payload);
      expect(body.user_id).toBeDefined();
      expect(body.otp_expires_at).toBeDefined();
    });

    it('should reject duplicate phone', async () => {
      const payload = {
        phone: '+593991234567',
        firstName: 'María',
        lastName: 'García',
      };

      await app.inject({ method: 'POST', url: '/api/v1/auth/register/client', payload });
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register/client',
        payload,
      });

      expect(response.statusCode).toBe(409);
    });

    it('should validate phone format', async () => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register/client',
        payload: {
          phone: '1234567890',
          firstName: 'Test',
          lastName: 'User',
        },
      });

      expect(response.statusCode).toBe(400);
      const body = JSON.parse(response.payload);
      expect(body.type).toBe('VALIDATION_ERROR');
    });
  });

  describe('Full OTP flow', () => {
    it('should register → verify OTP → get tokens', async () => {
      // 1. Register
      const regRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register/client',
        payload: {
          phone: '+593991234567',
          firstName: 'Test',
          lastName: 'User',
        },
      });
      expect(regRes.statusCode).toBe(201);

      // 2. Extract OTP from mock SMS
      const lastSms = mockSms.getLastMessage();
      expect(lastSms).toBeDefined();
      const otpMatch = lastSms?.body.match(/\d{6}/);
      expect(otpMatch).toBeTruthy();
      const code = otpMatch![0];

      // 3. Verify OTP
      const verifyRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/otp/verify',
        payload: {
          phone: '+593991234567',
          code,
          purpose: 'REGISTRATION',
        },
      });

      expect(verifyRes.statusCode).toBe(200);
      const tokens = JSON.parse(verifyRes.payload);
      expect(tokens.access_token).toBeDefined();
      expect(tokens.refresh_token).toBeDefined();
      expect(tokens.expires_in).toBe(900);
      expect(tokens.user.status).toBe('ACTIVE');
    });
  });

  describe('Token refresh with reuse detection', () => {
    let accessToken: string;
    let refreshToken: string;

    beforeEach(async () => {
      // Register and verify to get tokens
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register/client',
        payload: {
          phone: '+593991234567',
          firstName: 'Test',
          lastName: 'User',
        },
      });

      const lastSms = mockSms.getLastMessage();
      const code = lastSms!.body.match(/\d{6}/)![0];

      const verifyRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/otp/verify',
        payload: { phone: '+593991234567', code, purpose: 'REGISTRATION' },
      });

      const body = JSON.parse(verifyRes.payload);
      accessToken = body.access_token;
      refreshToken = body.refresh_token;
    });

    it('should rotate refresh token successfully', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: { refreshToken },
      });

      expect(res.statusCode).toBe(200);
      const body = JSON.parse(res.payload);
      expect(body.access_token).toBeDefined();
      expect(body.refresh_token).not.toBe(refreshToken);
    });

    it('should detect refresh token reuse (replay old token)', async () => {
      // First rotation - succeeds
      const res1 = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: { refreshToken },
      });
      expect(res1.statusCode).toBe(200);

      // Second rotation with same (old) token - should fail
      const res2 = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/refresh',
        payload: { refreshToken },
      });
      expect(res2.statusCode).toBe(401);
      const body2 = JSON.parse(res2.payload);
      expect(body2.type).toBe('TOKEN_REUSE_DETECTED');
    });
  });

  describe('POST /api/v1/auth/logout', () => {
    it('should blacklist the access token', async () => {
      // Register + verify
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register/client',
        payload: {
          phone: '+593991234567',
          firstName: 'Test',
          lastName: 'User',
        },
      });
      const lastSms = mockSms.getLastMessage();
      const code = lastSms!.body.match(/\d{6}/)![0];

      const verifyRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/otp/verify',
        payload: { phone: '+593991234567', code, purpose: 'REGISTRATION' },
      });
      const tokens = JSON.parse(verifyRes.payload);

      // Logout
      const logoutRes = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/logout',
        headers: { authorization: `Bearer ${tokens.access_token}` },
      });
      expect(logoutRes.statusCode).toBe(204);

      // Try using blacklisted token
      const meRes = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
        headers: { authorization: `Bearer ${tokens.access_token}` },
      });
      expect(meRes.statusCode).toBe(401);
    });
  });

  describe('GET /api/v1/auth/me', () => {
    it('should return 401 without token', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/auth/me',
      });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('Rate limiting', () => {
    it('should rate limit OTP requests', async () => {
      await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register/client',
        payload: {
          phone: '+593991234567',
          firstName: 'Test',
          lastName: 'User',
        },
      });

      // Send multiple OTP requests
      for (let i = 0; i < 3; i++) {
        await app.inject({
          method: 'POST',
          url: '/api/v1/auth/otp/request',
          payload: { phone: '+593991234567', purpose: 'LOGIN' },
        });
      }

      // 4th request should be rate limited
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/otp/request',
        payload: { phone: '+593991234567', purpose: 'LOGIN' },
      });

      expect(res.statusCode).toBe(429);
    });
  });
});

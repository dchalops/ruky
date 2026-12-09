import { Test, TestingModule } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthService } from '../../src/modules/auth/auth.service';
import { OtpService } from '../../src/modules/otp/otp.service';
import { TokensService } from '../../src/modules/tokens/tokens.service';
import { TwoFactorService } from '../../src/modules/two-factor/two-factor.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { RedisService } from '../../src/infrastructure/redis/redis.service';
import { RabbitMQService } from '../../src/infrastructure/rabbitmq/rabbitmq.service';
import { OtpPurpose } from '@prisma/client';

describe('AuthService', () => {
  let service: AuthService;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: Record<string, any>;
  let otpService: jest.Mocked<OtpService>;
  let tokensService: jest.Mocked<TokensService>;
  let twoFactorService: jest.Mocked<TwoFactorService>;
  let redis: jest.Mocked<RedisService>;
  let rabbitmq: jest.Mocked<RabbitMQService>;

  const mockUser = {
    id: '11111111-1111-1111-1111-111111111111',
    phone: '+593991234567',
    email: null,
    passwordHash: null,
    firstName: 'Test',
    lastName: 'User',
    role: 'CLIENT',
    status: 'ACTIVE',
    avatarUrl: null,
    language: 'es',
    createdAt: new Date('2025-01-01'),
    updatedAt: new Date('2025-01-01'),
  };

  const mockTokens = {
    accessToken: 'access-token',
    refreshToken: 'refresh-token',
    expiresIn: 900,
  };

  beforeEach(async () => {
    prisma = {
      user: {
        findUnique: jest.fn(),
        findUniqueOrThrow: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      loginAttempt: {
        create: jest.fn(),
      },
      passwordResetToken: {
        create: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      $transaction: jest.fn(),
    };

    const configMap: Record<string, unknown> = {
      BCRYPT_ROUNDS: 12,
      LOGIN_RATE_LIMIT_MAX: 10,
      LOGIN_RATE_LIMIT_WINDOW_SECONDS: 300,
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prisma },
        {
          provide: OtpService,
          useValue: {
            generate: jest.fn(),
            verify: jest.fn(),
          },
        },
        {
          provide: TokensService,
          useValue: {
            emitTokenPair: jest.fn(),
            rotateRefreshToken: jest.fn(),
            blacklistAccessToken: jest.fn(),
            revokeAllForUser: jest.fn(),
          },
        },
        {
          provide: TwoFactorService,
          useValue: {
            enable: jest.fn(),
            verify: jest.fn(),
            isEnabled: jest.fn(),
          },
        },
        {
          provide: RedisService,
          useValue: {
            set: jest.fn(),
            get: jest.fn(),
            del: jest.fn(),
            incr: jest.fn(),
            expire: jest.fn(),
          },
        },
        {
          provide: RabbitMQService,
          useValue: {
            publish: jest.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string, defaultValue?: unknown) => configMap[key] ?? defaultValue),
            getOrThrow: jest.fn((key: string) => {
              const val = configMap[key];
              if (val === undefined) throw new Error(`Missing ${key}`);
              return val;
            }),
          },
        },
      ],
    }).compile();

    service = module.get(AuthService);
    otpService = module.get(OtpService);
    tokensService = module.get(TokensService);
    twoFactorService = module.get(TwoFactorService);
    redis = module.get(RedisService);
    rabbitmq = module.get(RabbitMQService);
  });

  describe('registerClient', () => {
    const dto = {
      phone: '+593991234567',
      firstName: 'María',
      lastName: 'García',
    };

    it('should register a new client and send OTP', async () => {
      prisma['user']['findUnique'].mockResolvedValue(null);
      prisma['user']['create'].mockResolvedValue({
        ...mockUser,
        ...dto,
        role: 'CLIENT',
        status: 'PENDING_VERIFICATION',
      });
      otpService.generate.mockResolvedValue({
        expiresAt: new Date('2025-01-01T00:05:00Z'),
        phoneMasked: '***4567',
      });
      rabbitmq.publish.mockResolvedValue(undefined);

      const result = await service.registerClient(dto);

      expect(result.userId).toBeDefined();
      expect(result.otpExpiresAt).toBeInstanceOf(Date);
      expect(prisma['user']['create']).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            phone: dto.phone,
            role: 'CLIENT',
          }),
        }),
      );
    });

    it('should throw PHONE_ALREADY_EXISTS if phone taken', async () => {
      prisma['user']['findUnique'].mockResolvedValue(mockUser);

      await expect(service.registerClient(dto)).rejects.toThrow(HttpException);

      try {
        await service.registerClient(dto);
      } catch (e) {
        const err = e as HttpException;
        expect(err.getStatus()).toBe(HttpStatus.CONFLICT);
      }
    });
  });

  describe('verifyOtp', () => {
    it('should verify OTP and return tokens for registration', async () => {
      prisma['user']['findUnique'].mockResolvedValue({
        ...mockUser,
        status: 'PENDING_VERIFICATION',
      });
      otpService.verify.mockResolvedValue(true);
      prisma['user']['update'].mockResolvedValue({
        ...mockUser,
        status: 'ACTIVE',
      });
      tokensService.emitTokenPair.mockResolvedValue(mockTokens);
      rabbitmq.publish.mockResolvedValue(undefined);

      const result = await service.verifyOtp(
        '+593991234567',
        '123456',
        OtpPurpose.REGISTRATION,
      );

      expect(result.accessToken).toBe('access-token');
      expect(result.user).toBeDefined();
      expect(prisma['user']['update']).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ status: 'ACTIVE' }),
        }),
      );
    });

    it('should throw PHONE_NOT_FOUND when phone not registered', async () => {
      prisma['user']['findUnique'].mockResolvedValue(null);

      await expect(
        service.verifyOtp('+593990000000', '123456', OtpPurpose.REGISTRATION),
      ).rejects.toThrow(HttpException);
    });
  });

  describe('phone-first OTP (purpose optional)', () => {
    beforeEach(() => {
      otpService.generate.mockResolvedValue({ expiresAt: new Date(), phoneMasked: '+593****4567' } as any);
      otpService.verify.mockResolvedValue(true);
      tokensService.emitTokenPair.mockResolvedValue(mockTokens);
      rabbitmq.publish.mockResolvedValue(undefined);
    });

    it('infers LOGIN for an active account when purpose is omitted', async () => {
      prisma['user']['findUnique'].mockResolvedValue(mockUser);
      await service.requestOtp('+593991234567');
      expect(otpService.generate).toHaveBeenCalledWith(mockUser.id, '+593991234567', OtpPurpose.LOGIN);
    });

    it('infers REGISTRATION for a pending account on request and verify', async () => {
      prisma['user']['findUnique'].mockResolvedValue({ ...mockUser, status: 'PENDING_VERIFICATION' });
      prisma['user']['update'].mockResolvedValue({ ...mockUser, status: 'ACTIVE' });

      await service.requestOtp('+593991234567');
      expect(otpService.generate).toHaveBeenCalledWith(mockUser.id, '+593991234567', OtpPurpose.REGISTRATION);

      await service.verifyOtp('+593991234567', '123456');
      expect(otpService.verify).toHaveBeenCalledWith(mockUser.id, '123456', OtpPurpose.REGISTRATION);
      expect(prisma['user']['update']).toHaveBeenCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ status: 'ACTIVE' }) }),
      );
    });

    it('returns PHONE_NOT_FOUND for an unknown phone unless REGISTRATION is explicit', async () => {
      prisma['user']['findUnique'].mockResolvedValue(null);
      await expect(service.requestOtp('+593990000000')).rejects.toThrow(HttpException);
      await expect(service.requestOtp('+593990000000', OtpPurpose.LOGIN)).rejects.toThrow(HttpException);
      expect(prisma['user']['create']).not.toHaveBeenCalled();
    });

    it('creates a pending CLIENT for an unknown phone on explicit REGISTRATION', async () => {
      prisma['user']['findUnique'].mockResolvedValue(null);
      prisma['user']['create'].mockResolvedValue({
        ...mockUser,
        id: 'new-user',
        phone: '+593990000000',
        role: 'CLIENT',
        status: 'PENDING_VERIFICATION',
      });

      await service.requestOtp('+593990000000', OtpPurpose.REGISTRATION);

      expect(prisma['user']['create']).toHaveBeenCalledWith({
        data: expect.objectContaining({ phone: '+593990000000', role: 'CLIENT', status: 'PENDING_VERIFICATION' }),
      });
      expect(rabbitmq.publish).toHaveBeenCalledWith('user.registered', expect.objectContaining({ userId: 'new-user' }));
      expect(otpService.generate).toHaveBeenCalledWith('new-user', '+593990000000', OtpPurpose.REGISTRATION);
    });

    it('rejects suspended accounts before sending an OTP', async () => {
      prisma['user']['findUnique'].mockResolvedValue({ ...mockUser, status: 'SUSPENDED' });
      await expect(service.requestOtp('+593991234567')).rejects.toThrow(HttpException);
      expect(otpService.generate).not.toHaveBeenCalled();
    });
  });

  describe('login', () => {
    it('should login with OTP+code for client', async () => {
      prisma['user']['findUnique'].mockResolvedValue(mockUser);
      redis.incr.mockResolvedValue(1);
      otpService.verify.mockResolvedValue(true);
      tokensService.emitTokenPair.mockResolvedValue(mockTokens);
      prisma['loginAttempt']['create'].mockResolvedValue({});
      rabbitmq.publish.mockResolvedValue(undefined);

      const result = await service.login(
        { phone: '+593991234567', code: '123456' },
        '127.0.0.1',
        'Mozilla/5.0',
      );

      expect(result).toHaveProperty('accessToken');
    });

    it('should login with password for admin', async () => {
      const bcrypt = require('bcrypt') as typeof import('bcrypt');
      const hash = await bcrypt.hash('SecurePass123!', 12);

      const adminUser = {
        ...mockUser,
        role: 'ADMIN',
        email: 'admin@ruky.com',
        passwordHash: hash,
      };

      prisma['user']['findUnique'].mockResolvedValue(adminUser);
      redis.incr.mockResolvedValue(1);
      twoFactorService.isEnabled.mockResolvedValue(false);
      tokensService.emitTokenPair.mockResolvedValue(mockTokens);
      prisma['loginAttempt']['create'].mockResolvedValue({});
      rabbitmq.publish.mockResolvedValue(undefined);

      const result = await service.login(
        { email: 'admin@ruky.com', password: 'SecurePass123!' },
        '127.0.0.1',
        'Mozilla/5.0',
      );

      expect(result).toHaveProperty('accessToken');
    });

    it('should return 2FA temp token when 2FA enabled', async () => {
      const bcrypt = require('bcrypt') as typeof import('bcrypt');
      const hash = await bcrypt.hash('SecurePass123!', 12);

      const adminUser = {
        ...mockUser,
        role: 'ADMIN',
        email: 'admin@ruky.com',
        passwordHash: hash,
      };

      prisma['user']['findUnique'].mockResolvedValue(adminUser);
      redis.incr.mockResolvedValue(1);
      twoFactorService.isEnabled.mockResolvedValue(true);
      redis.set.mockResolvedValue(undefined);
      prisma['loginAttempt']['create'].mockResolvedValue({});

      const result = await service.login(
        { email: 'admin@ruky.com', password: 'SecurePass123!' },
        '127.0.0.1',
        'Mozilla/5.0',
      );

      expect(result).toHaveProperty('twoFactorRequired', true);
      expect(result).toHaveProperty('tempToken');
    });

    it('should throw RATE_LIMITED after too many login attempts', async () => {
      redis.incr.mockResolvedValue(11);

      await expect(
        service.login(
          { phone: '+593991234567' },
          '127.0.0.1',
          'Mozilla/5.0',
        ),
      ).rejects.toThrow(HttpException);

      try {
        redis.incr.mockResolvedValue(11);
        await service.login(
          { phone: '+593991234567' },
          '127.0.0.1',
          'Mozilla/5.0',
        );
      } catch (e) {
        const err = e as HttpException;
        expect(err.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      }
    });
  });

  describe('refresh', () => {
    it('should delegate to tokensService.rotateRefreshToken', async () => {
      tokensService.rotateRefreshToken.mockResolvedValue({
        ...mockTokens,
        userId: mockUser.id,
        role: 'CLIENT',
      });
      prisma['user']['findUniqueOrThrow'].mockResolvedValue(mockUser);

      const result = await service.refresh('old-refresh-token');

      expect(result.accessToken).toBeDefined();
      expect(tokensService.rotateRefreshToken).toHaveBeenCalledWith(
        'old-refresh-token',
      );
    });
  });

  describe('logout', () => {
    it('should blacklist the access token jti', async () => {
      tokensService.blacklistAccessToken.mockResolvedValue(undefined);

      await service.logout('test-jti', Math.floor(Date.now() / 1000) + 600);

      expect(tokensService.blacklistAccessToken).toHaveBeenCalledWith(
        'test-jti',
        expect.any(Number),
      );
    });
  });

  describe('enable2FA', () => {
    it('should delegate to twoFactorService.enable', async () => {
      twoFactorService.enable.mockResolvedValue({
        secret: 'JBSWY3DPEHPK3PXP',
        qrCode: 'data:image/png;base64,...',
        backupCodes: ['AAAA-BBBB', 'CCCC-DDDD'],
      });

      const result = await service.enable2FA(mockUser.id);

      expect(result.secret).toBeDefined();
      expect(result.qrCode).toBeDefined();
      expect(result.backupCodes).toHaveLength(2);
    });
  });

  describe('verify2FA', () => {
    it('should verify temp token and TOTP, then emit tokens', async () => {
      redis.get.mockResolvedValue(JSON.stringify({ userId: mockUser.id }));
      twoFactorService.verify.mockResolvedValue(true);
      tokensService.emitTokenPair.mockResolvedValue(mockTokens);
      prisma['user']['findUniqueOrThrow'].mockResolvedValue(mockUser);
      redis.del.mockResolvedValue(undefined);
      rabbitmq.publish.mockResolvedValue(undefined);

      const result = await service.verify2FA('123456', 'temp-token-uuid');

      expect(result.accessToken).toBe('access-token');
      expect(redis.del).toHaveBeenCalledWith('2fa_temp:temp-token-uuid');
    });

    it('should throw TEMP_TOKEN_EXPIRED when token not in Redis', async () => {
      redis.get.mockResolvedValue(null);

      await expect(
        service.verify2FA('123456', 'invalid-token'),
      ).rejects.toThrow(HttpException);
    });
  });

  describe('getProfile', () => {
    it('should return user profile', async () => {
      prisma['user']['findUnique'].mockResolvedValue(mockUser);

      const result = await service.getProfile(mockUser.id);

      expect(result.id).toBe(mockUser.id);
      expect(result.phone).toBe(mockUser.phone);
    });

    it('should throw 404 USER_NOT_FOUND when the token user does not exist', async () => {
      prisma['user']['findUnique'].mockResolvedValue(null);

      const error = await service.getProfile(mockUser.id).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(HttpStatus.NOT_FOUND);
      expect((error as HttpException).getResponse()).toMatchObject({
        type: 'USER_NOT_FOUND',
        status: 404,
      });
    });
  });
});

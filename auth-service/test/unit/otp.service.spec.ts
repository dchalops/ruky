import { Test, TestingModule } from '@nestjs/testing';
import { HttpException, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OtpService } from '../../src/modules/otp/otp.service';
import { OtpRepository } from '../../src/modules/otp/otp.repository';
import { RedisService } from '../../src/infrastructure/redis/redis.service';
import { SMS_SERVICE, ISmsService } from '../../src/infrastructure/sms/sms.interface';
import { OtpPurpose } from '@prisma/client';

describe('OtpService', () => {
  let service: OtpService;
  let otpRepo: jest.Mocked<OtpRepository>;
  let redis: jest.Mocked<RedisService>;
  let sms: jest.Mocked<ISmsService>;
  let config: jest.Mocked<ConfigService>;

  const userId = '11111111-1111-1111-1111-111111111111';
  const phone = '+593991234567';

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OtpService,
        {
          provide: OtpRepository,
          useValue: {
            create: jest.fn(),
            findLatestValid: jest.fn(),
            incrementAttempts: jest.fn(),
            markVerified: jest.fn(),
            countRecentByUser: jest.fn(),
          },
        },
        {
          provide: RedisService,
          useValue: {
            get: jest.fn(),
            set: jest.fn(),
            incr: jest.fn(),
            expire: jest.fn(),
            ttl: jest.fn(),
            exists: jest.fn(),
          },
        },
        {
          provide: SMS_SERVICE,
          useValue: {
            sendSms: jest.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string, defaultValue?: unknown) => {
              const map: Record<string, unknown> = {
                OTP_SMS_ENABLED: true,
                OTP_TTL_SECONDS: 300,
                OTP_MAX_ATTEMPTS: 5,
                OTP_RATE_LIMIT_MAX: 3,
                OTP_RATE_LIMIT_WINDOW_SECONDS: 600,
              };
              return map[key] ?? defaultValue;
            }),
            getOrThrow: jest.fn((key: string) => {
              const map: Record<string, unknown> = {
                OTP_TTL_SECONDS: 300,
                OTP_MAX_ATTEMPTS: 5,
                OTP_RATE_LIMIT_MAX: 3,
                OTP_RATE_LIMIT_WINDOW_SECONDS: 600,
              };
              const val = map[key];
              if (val === undefined) throw new Error(`Missing ${key}`);
              return val;
            }),
          },
        },
      ],
    }).compile();

    service = module.get(OtpService);
    otpRepo = module.get(OtpRepository);
    redis = module.get(RedisService);
    sms = module.get(SMS_SERVICE);
    config = module.get(ConfigService);
  });

  describe('generate', () => {
    it('should generate a 6-digit OTP and send via SMS', async () => {
      redis.incr.mockResolvedValue(1);
      redis.ttl.mockResolvedValue(-1);
      otpRepo.create.mockResolvedValue(undefined as never);
      sms.sendSms.mockResolvedValue(undefined);

      const result = await service.generate(userId, phone, OtpPurpose.REGISTRATION);

      expect(result.expiresAt).toBeInstanceOf(Date);
      expect(result.phoneMasked).toMatch(/\*{3}\d{4}/);
      expect(sms.sendSms).toHaveBeenCalledWith(
        phone,
        expect.stringContaining('código'),
      );
      expect(otpRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId,
          purpose: OtpPurpose.REGISTRATION,
        }),
      );
    });

    it('should refuse with 410 OTP_DISABLED and send nothing when SMS is off', async () => {
      const disabled = new OtpService(
        otpRepo,
        sms,
        redis as never,
        {
          getOrThrow: jest.fn(() => 300),
          get: jest.fn((key: string, def?: unknown) => (key === 'OTP_SMS_ENABLED' ? 'false' : def)),
        } as never,
      );

      await expect(disabled.generate(userId, phone, OtpPurpose.LOGIN)).rejects.toMatchObject({
        status: HttpStatus.GONE,
      });
      expect(sms.sendSms).not.toHaveBeenCalled();
      expect(otpRepo.create).not.toHaveBeenCalled();
    });

    it('should throw TOO_MANY_REQUESTS when rate limit exceeded', async () => {
      redis.incr.mockResolvedValue(4);

      await expect(
        service.generate(userId, phone, OtpPurpose.LOGIN),
      ).rejects.toThrow(HttpException);

      try {
        await service.generate(userId, phone, OtpPurpose.LOGIN);
      } catch (e) {
        const err = e as HttpException;
        expect(err.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      }
    });

    it('should set Redis TTL on first request in window', async () => {
      redis.incr.mockResolvedValue(1);
      redis.ttl.mockResolvedValue(-1);
      otpRepo.create.mockResolvedValue(undefined as never);
      sms.sendSms.mockResolvedValue(undefined);

      await service.generate(userId, phone, OtpPurpose.REGISTRATION);

      expect(redis.expire).toHaveBeenCalledWith(
        expect.stringContaining('otp_rate:'),
        600,
      );
    });
  });

  describe('verify', () => {
    const mockOtp = {
      id: 'otp-id',
      userId,
      codeHash: '',
      purpose: OtpPurpose.REGISTRATION,
      attempts: 0,
      verified: false,
      expiresAt: new Date(Date.now() + 300_000),
      createdAt: new Date(),
    };

    beforeEach(() => {
      const { createHash } = require('crypto') as typeof import('crypto');
      mockOtp.codeHash = createHash('sha256').update('123456').digest('hex');
    });

    it('should verify a valid OTP code', async () => {
      otpRepo.findLatestValid.mockResolvedValue(mockOtp);
      otpRepo.markVerified.mockResolvedValue(undefined as never);

      const result = await service.verify(userId, '123456', OtpPurpose.REGISTRATION);

      expect(result).toBe(true);
      expect(otpRepo.markVerified).toHaveBeenCalledWith(mockOtp.id);
    });

    it('should throw OTP_EXPIRED when no valid OTP found', async () => {
      otpRepo.findLatestValid.mockResolvedValue(null);

      await expect(
        service.verify(userId, '123456', OtpPurpose.REGISTRATION),
      ).rejects.toThrow(HttpException);

      try {
        otpRepo.findLatestValid.mockResolvedValue(null);
        await service.verify(userId, '123456', OtpPurpose.REGISTRATION);
      } catch (e) {
        const err = e as HttpException;
        expect(err.getStatus()).toBe(HttpStatus.UNAUTHORIZED);
      }
    });

    it('should throw OTP_MAX_ATTEMPTS when too many attempts', async () => {
      otpRepo.findLatestValid.mockResolvedValue({
        ...mockOtp,
        attempts: 5,
      });

      await expect(
        service.verify(userId, '123456', OtpPurpose.REGISTRATION),
      ).rejects.toThrow(HttpException);

      try {
        otpRepo.findLatestValid.mockResolvedValue({
          ...mockOtp,
          attempts: 5,
        });
        await service.verify(userId, '123456', OtpPurpose.REGISTRATION);
      } catch (e) {
        const err = e as HttpException;
        expect(err.getStatus()).toBe(HttpStatus.UNAUTHORIZED);
      }
    });

    it('should increment attempts on wrong code', async () => {
      otpRepo.findLatestValid.mockResolvedValue(mockOtp);
      otpRepo.incrementAttempts.mockResolvedValue(undefined as never);

      await expect(
        service.verify(userId, '000000', OtpPurpose.REGISTRATION),
      ).rejects.toThrow(HttpException);

      expect(otpRepo.incrementAttempts).toHaveBeenCalledWith(mockOtp.id);
    });
  });
});

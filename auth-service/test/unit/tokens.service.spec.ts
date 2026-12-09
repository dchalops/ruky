import { Test, TestingModule } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { HttpException, HttpStatus } from '@nestjs/common';
import { TokensService } from '../../src/modules/tokens/tokens.service';
import { TokensRepository } from '../../src/modules/tokens/tokens.repository';
import { RedisService } from '../../src/infrastructure/redis/redis.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';


describe('TokensService', () => {
  let service: TokensService;
  let prisma: any;
  let tokensRepo: jest.Mocked<TokensRepository>;
  let jwtService: jest.Mocked<JwtService>;
  let redis: jest.Mocked<RedisService>;
  let config: jest.Mocked<ConfigService>;

  const userId = '11111111-1111-1111-1111-111111111111';
  const role = 'CLIENT';

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TokensService,
        {
          provide: TokensRepository,
          useValue: {
            createFamily: jest.fn(),
            createRefreshToken: jest.fn(),
            findRefreshTokenByHash: jest.fn(),
            markTokenUsed: jest.fn(),
            revokeFamily: jest.fn(),
            revokeFamilyTokens: jest.fn(),
            revokeAllFamiliesForUser: jest.fn(),
          },
        },
        {
          provide: JwtService,
          useValue: {
            sign: jest.fn().mockReturnValue('mock-access-token'),
          },
        },
        {
          provide: RedisService,
          useValue: {
            set: jest.fn(),
          },
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string, defaultValue?: unknown) => {
              const map: Record<string, unknown> = {
                JWT_ACCESS_EXPIRES_IN: 900,
                JWT_REFRESH_EXPIRES_IN: 2592000,
                JWT_REFRESH_SECRET: 'test-refresh-secret-32chars-long!',
              };
              return map[key] ?? defaultValue;
            }),
            getOrThrow: jest.fn((key: string) => {
              const map: Record<string, unknown> = {
                JWT_ACCESS_EXPIRES_IN: 900,
                JWT_REFRESH_EXPIRES_IN: 2592000,
                JWT_REFRESH_SECRET: 'test-refresh-secret-32chars-long!',
              };
              const v = map[key];
              if (v === undefined) throw new Error(`Missing ${key}`);
              return v;
            }),
          },
        },
        {
          provide: PrismaService,
          useValue: {
            user: {
              findUniqueOrThrow: jest.fn().mockResolvedValue({ role: 'CLIENT' }),
            },
          },
        },
      ],
    }).compile();

    service = module.get(TokensService);
    prisma = module.get(PrismaService);
    tokensRepo = module.get(TokensRepository);
    jwtService = module.get(JwtService);
    redis = module.get(RedisService);
    config = module.get(ConfigService);
  });

  describe('emitTokenPair', () => {
    it('should create a family and return access + refresh tokens', async () => {
      tokensRepo.createFamily.mockResolvedValue({
        id: 'family-id',
        userId,
        revoked: false,
        role: null,
        createdAt: new Date(),
      });
      tokensRepo.createRefreshToken.mockResolvedValue(undefined as never);

      const result = await service.emitTokenPair(userId, role);

      expect(result.accessToken).toBe('mock-access-token');
      expect(result.refreshToken).toBeDefined();
      expect(result.expiresIn).toBe(900);
      expect(jwtService.sign).toHaveBeenCalledWith(
        expect.objectContaining({
          sub: userId,
          role,
        }),
        expect.objectContaining({
          expiresIn: 900,
        }),
      );
      expect(tokensRepo.createFamily).toHaveBeenCalledWith(userId, role);
    });
  });

  describe('rotateRefreshToken', () => {
    const familyId = 'family-id';
    const tokenHash = 'abc123';

    const sessionToken = (role: string | null) => ({
      id: 'token-id',
      familyId,
      tokenHash,
      used: false,
      expiresAt: new Date(Date.now() + 86400_000),
      createdAt: new Date(),
      family: { id: familyId, userId, revoked: false, role, createdAt: new Date() },
    });

    it('keeps the session role: a driver signed in to the passenger app stays CLIENT', async () => {
      prisma.user.findUniqueOrThrow.mockResolvedValueOnce({ role: 'DRIVER' });
      tokensRepo.findRefreshTokenByHash.mockResolvedValue(sessionToken('CLIENT') as never);
      tokensRepo.markTokenUsed.mockResolvedValue(undefined as never);
      tokensRepo.createRefreshToken.mockResolvedValue(undefined as never);
      jwtService.sign.mockReturnValue('new-access-token');

      const result = await service.rotateRefreshToken('raw-token');

      expect(result.role).toBe('CLIENT');
      expect(jwtService.sign).toHaveBeenCalledWith(expect.objectContaining({ role: 'CLIENT' }), expect.anything());
    });

    it('ends a DRIVER session when the account is no longer a driver', async () => {
      prisma.user.findUniqueOrThrow.mockResolvedValueOnce({ role: 'CLIENT' });
      tokensRepo.findRefreshTokenByHash.mockResolvedValue(sessionToken('DRIVER') as never);
      tokensRepo.markTokenUsed.mockResolvedValue(undefined as never);
      tokensRepo.revokeFamily.mockResolvedValue(undefined as never);

      await expect(service.rotateRefreshToken('raw-token')).rejects.toThrow(HttpException);
      expect(tokensRepo.revokeFamily).toHaveBeenCalledWith(familyId);
    });

    it('stores the session role in the token family', async () => {
      tokensRepo.createFamily.mockResolvedValue({ id: familyId, userId, revoked: false, role: 'CLIENT', createdAt: new Date() });
      tokensRepo.createRefreshToken.mockResolvedValue(undefined as never);
      await service.emitTokenPair(userId, 'CLIENT');
      expect(tokensRepo.createFamily).toHaveBeenCalledWith(userId, 'CLIENT');
    });

    it('should rotate a valid refresh token', async () => {
      const mockToken = {
        id: 'token-id',
        familyId,
        tokenHash,
        used: false,
        expiresAt: new Date(Date.now() + 86400_000),
        createdAt: new Date(),
        family: {
          id: familyId,
          userId,
          revoked: false,
          role: null,
          createdAt: new Date(),
        },
      };

      tokensRepo.findRefreshTokenByHash.mockResolvedValue(mockToken);
      tokensRepo.markTokenUsed.mockResolvedValue(undefined as never);
      tokensRepo.createRefreshToken.mockResolvedValue(undefined as never);
      jwtService.sign.mockReturnValue('new-access-token');

      const result = await service.rotateRefreshToken('raw-token');

      expect(result.accessToken).toBe('new-access-token');
      expect(result.refreshToken).toBeDefined();
      expect(tokensRepo.markTokenUsed).toHaveBeenCalledWith('token-id');
    });

    it('should detect reuse when family is revoked', async () => {
      const mockToken = {
        id: 'token-id',
        familyId,
        tokenHash,
        used: false,
        expiresAt: new Date(Date.now() + 86400_000),
        createdAt: new Date(),
        family: {
          id: familyId,
          userId,
          revoked: true,
          role: null,
          createdAt: new Date(),
        },
      };

      tokensRepo.findRefreshTokenByHash.mockResolvedValue(mockToken);

      await expect(service.rotateRefreshToken('raw-token')).rejects.toThrow(
        HttpException,
      );

      try {
        await service.rotateRefreshToken('raw-token');
      } catch (e) {
        const err = e as HttpException;
        expect(err.getStatus()).toBe(HttpStatus.UNAUTHORIZED);
        const body = err.getResponse() as Record<string, unknown>;
        expect(body['type']).toBe('TOKEN_REUSE_DETECTED');
      }
    });

    it('should detect reuse when token already used', async () => {
      const mockToken = {
        id: 'token-id',
        familyId,
        tokenHash,
        used: true,
        expiresAt: new Date(Date.now() + 86400_000),
        createdAt: new Date(),
        family: {
          id: familyId,
          userId,
          revoked: false,
          role: null,
          createdAt: new Date(),
        },
      };

      tokensRepo.findRefreshTokenByHash.mockResolvedValue(mockToken);
      tokensRepo.revokeFamily.mockResolvedValue(undefined as never);
      tokensRepo.revokeFamilyTokens.mockResolvedValue(undefined as never);

      await expect(service.rotateRefreshToken('raw-token')).rejects.toThrow(
        HttpException,
      );

      expect(tokensRepo.revokeFamily).toHaveBeenCalledWith(familyId);
    });

    it('should throw when token is expired', async () => {
      const mockToken = {
        id: 'token-id',
        familyId,
        tokenHash,
        used: false,
        expiresAt: new Date(Date.now() - 1000),
        createdAt: new Date(),
        family: {
          id: familyId,
          userId,
          revoked: false,
          role: null,
          createdAt: new Date(),
        },
      };

      tokensRepo.findRefreshTokenByHash.mockResolvedValue(mockToken);

      await expect(service.rotateRefreshToken('raw-token')).rejects.toThrow(
        HttpException,
      );

      try {
        await service.rotateRefreshToken('raw-token');
      } catch (e) {
        const err = e as HttpException;
        expect(err.getStatus()).toBe(HttpStatus.UNAUTHORIZED);
      }
    });

    it('should throw when token not found', async () => {
      tokensRepo.findRefreshTokenByHash.mockResolvedValue(null);

      await expect(service.rotateRefreshToken('raw-token')).rejects.toThrow(
        HttpException,
      );
    });
  });

  describe('blacklistAccessToken', () => {
    it('should set Redis key with remaining TTL', async () => {
      redis.set.mockResolvedValue(undefined);

      const jti = 'test-jti';
      const exp = Math.floor(Date.now() / 1000) + 600;

      await service.blacklistAccessToken(jti, exp);

      expect(redis.set).toHaveBeenCalledWith(
        `bl:${jti}`,
        '1',
        expect.any(Number),
      );
    });
  });
});

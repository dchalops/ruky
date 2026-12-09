import { Injectable, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash } from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { TokensRepository } from './tokens.repository';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

@Injectable()
export class TokensService {
  private readonly logger = new Logger(TokensService.name);
  private readonly accessExpiresIn: number;
  private readonly refreshExpiresIn: number;
  private readonly _refreshSecret: string;

  constructor(
    private readonly jwtService: JwtService,
    private readonly tokensRepo: TokensRepository,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    this.accessExpiresIn = this.config.getOrThrow<number>('JWT_ACCESS_EXPIRES_IN');
    this.refreshExpiresIn = this.config.getOrThrow<number>('JWT_REFRESH_EXPIRES_IN');
    this._refreshSecret = this.config.getOrThrow<string>('JWT_REFRESH_SECRET');
  }

  async emitTokenPair(userId: string, role: string): Promise<TokenPair> {
    const jti = uuidv4();
    const accessToken = this.jwtService.sign(
      { sub: userId, role, jti },
      { expiresIn: this.accessExpiresIn },
    );

    // The session keeps this role on refresh (a driver can also use the passenger app).
    const family = await this.tokensRepo.createFamily(userId, role);
    const rawRefreshToken = uuidv4();
    const tokenHash = this.hashToken(rawRefreshToken);
    const expiresAt = new Date(Date.now() + this.refreshExpiresIn * 1000);

    await this.tokensRepo.createRefreshToken({
      familyId: family.id,
      tokenHash,
      expiresAt,
    });

    return {
      accessToken,
      refreshToken: rawRefreshToken,
      expiresIn: this.accessExpiresIn,
    };
  }

  async rotateRefreshToken(rawToken: string): Promise<TokenPair & { userId: string; role: string }> {
    const tokenHash = this.hashToken(rawToken);
    const storedToken = await this.tokensRepo.findRefreshTokenByHash(tokenHash);

    if (!storedToken) {
      throw new HttpException(
        {
          type: 'TOKEN_INVALID',
          title: 'Token inválido',
          status: 401,
          detail: 'El refresh token no es válido.',
          instance: '/api/v1/auth/refresh',
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (storedToken.family.revoked) {
      throw new HttpException(
        {
          type: 'TOKEN_REUSE_DETECTED',
          title: 'Sesión comprometida',
          status: 401,
          detail: 'Se detectó reuso de un token ya rotado. Todas las sesiones han sido revocadas.',
          instance: '/api/v1/auth/refresh',
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (storedToken.used) {
      this.logger.warn(
        `Refresh token reuse detected for family ${storedToken.familyId}. Revoking family.`,
      );
      await this.tokensRepo.revokeFamily(storedToken.familyId);
      await this.tokensRepo.revokeFamilyTokens(storedToken.familyId);

      throw new HttpException(
        {
          type: 'TOKEN_REUSE_DETECTED',
          title: 'Sesión comprometida',
          status: 401,
          detail: 'Se detectó reuso de un token ya rotado. Todas las sesiones han sido revocadas.',
          instance: '/api/v1/auth/refresh',
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (storedToken.expiresAt < new Date()) {
      throw new HttpException(
        {
          type: 'TOKEN_EXPIRED',
          title: 'Token expirado',
          status: 401,
          detail: 'El refresh token ha expirado. Inicia sesión nuevamente.',
          instance: '/api/v1/auth/refresh',
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    await this.tokensRepo.markTokenUsed(storedToken.id);

    const jti = uuidv4();
    const userId = storedToken.family.userId;

    const user = await this.getUserRole(userId);
    // Session role (passenger / driver app); legacy sessions use the account role.
    const role = storedToken.family.role ?? user.role;
    if (role === 'DRIVER' && user.role !== 'DRIVER') {
      // No longer a driver: the driver app must sign in again.
      await this.tokensRepo.revokeFamily(storedToken.familyId);
      throw new HttpException(
        {
          type: 'TOKEN_INVALID',
          title: 'Sesión no válida',
          status: 401,
          detail: 'Tu cuenta ya no está habilitada como conductor. Inicia sesión nuevamente.',
          instance: '/api/v1/auth/refresh',
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    const accessToken = this.jwtService.sign(
      { sub: userId, role, jti },
      { expiresIn: this.accessExpiresIn },
    );

    const newRawRefreshToken = uuidv4();
    const newTokenHash = this.hashToken(newRawRefreshToken);
    const expiresAt = new Date(Date.now() + this.refreshExpiresIn * 1000);

    await this.tokensRepo.createRefreshToken({
      familyId: storedToken.familyId,
      tokenHash: newTokenHash,
      expiresAt,
    });

    return {
      accessToken,
      refreshToken: newRawRefreshToken,
      expiresIn: this.accessExpiresIn,
      userId,
      role,
    };
  }

  async blacklistAccessToken(jti: string, expiresAt: number): Promise<void> {
    const ttl = expiresAt - Math.floor(Date.now() / 1000);
    if (ttl > 0) {
      await this.redis.set(`bl:${jti}`, '1', ttl);
    }
  }

  async revokeAllForUser(userId: string): Promise<void> {
    await this.tokensRepo.revokeAllFamiliesForUser(userId);
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private async getUserRole(
    userId: string,
  ): Promise<{ role: string }> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { role: true },
    });
    return { role: user.role };
  }
}

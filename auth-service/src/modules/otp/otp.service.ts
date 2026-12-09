import {
  Injectable,
  HttpException,
  HttpStatus,
  Logger,
  Inject,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OtpPurpose } from '@prisma/client';
import { createHash, randomInt } from 'crypto';
import { OtpRepository } from './otp.repository';
import { ISmsService, SMS_SERVICE } from '../../infrastructure/sms/sms.interface';
import { RedisService } from '../../infrastructure/redis/redis.service';

@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);
  private readonly ttlSeconds: number;
  private readonly maxAttempts: number;
  private readonly rateLimitMax: number;
  private readonly rateLimitWindowSeconds: number;
  private readonly smsEnabled: boolean;

  constructor(
    private readonly otpRepo: OtpRepository,
    @Inject(SMS_SERVICE)
    private readonly smsService: ISmsService,
    private readonly redis: RedisService,
    private readonly config: ConfigService,
  ) {
    this.ttlSeconds = this.config.getOrThrow<number>('OTP_TTL_SECONDS');
    this.maxAttempts = this.config.getOrThrow<number>('OTP_MAX_ATTEMPTS');
    this.rateLimitMax = this.config.getOrThrow<number>('OTP_RATE_LIMIT_MAX');
    this.rateLimitWindowSeconds = this.config.getOrThrow<number>(
      'OTP_RATE_LIMIT_WINDOW_SECONDS',
    );
    // Sign-in uses the face (POST /auth/face/*): SMS stays off unless enabled
    // explicitly, so nobody can spend SMS credit through the old endpoints.
    this.smsEnabled = String(this.config.get('OTP_SMS_ENABLED', 'false')) === 'true';
  }

  async generate(
    userId: string,
    phone: string,
    purpose: OtpPurpose,
  ): Promise<{ expiresAt: Date; phoneMasked: string }> {
    if (!this.smsEnabled) {
      throw new HttpException(
        {
          type: 'OTP_DISABLED',
          title: 'Código por SMS deshabilitado',
          status: 410,
          detail:
            'El inicio de sesión ahora es con reconocimiento facial. Actualiza la aplicación.',
          instance: '/api/v1/auth/otp/request',
        },
        HttpStatus.GONE,
      );
    }
    await this.checkRateLimit(userId, purpose);

    const code = randomInt(100000, 999999).toString();
    const codeHash = this.hashCode(code);
    const expiresAt = new Date(Date.now() + this.ttlSeconds * 1000);

    await this.otpRepo.create({ userId, codeHash, purpose, expiresAt });
    await this.smsService.sendSms(
      phone,
      `Tu código Ruky es: ${code}. Válido por ${this.ttlSeconds / 60} minutos.`,
    );

    this.logger.log(`OTP generated for user ${userId}, purpose=${purpose}`);
    const phoneMasked = '***' + phone.slice(-4);

    return { expiresAt, phoneMasked };
  }

  async verify(
    userId: string,
    code: string,
    purpose: OtpPurpose,
  ): Promise<boolean> {
    const otp = await this.otpRepo.findLatestValid(userId, purpose);

    if (!otp) {
      throw new HttpException(
        {
          type: 'OTP_EXPIRED',
          title: 'Código expirado',
          status: 401,
          detail: 'El código ha expirado. Solicita uno nuevo.',
          instance: '/api/v1/auth/otp/verify',
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (otp.attempts >= this.maxAttempts) {
      throw new HttpException(
        {
          type: 'OTP_MAX_ATTEMPTS',
          title: 'Máximo de intentos alcanzado',
          status: 401,
          detail: `Has superado el límite de ${this.maxAttempts} intentos. Solicita un nuevo código.`,
          instance: '/api/v1/auth/otp/verify',
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    await this.otpRepo.incrementAttempts(otp.id);

    const codeHash = this.hashCode(code);
    if (codeHash !== otp.codeHash) {
      const remaining = this.maxAttempts - otp.attempts - 1;
      throw new HttpException(
        {
          type: 'OTP_INVALID',
          title: 'Código incorrecto',
          status: 401,
          detail: `El código ingresado no es válido. Te quedan ${remaining} intentos.`,
          instance: '/api/v1/auth/otp/verify',
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    await this.otpRepo.markVerified(otp.id);
    return true;
  }

  private async checkRateLimit(
    userId: string,
    purpose: OtpPurpose,
  ): Promise<void> {
    const key = `otp_rate:${userId}:${purpose}`;
    const current = await this.redis.incr(key);

    if (current === 1) {
      await this.redis.expire(key, this.rateLimitWindowSeconds);
    }

    if (current > this.rateLimitMax) {
      const ttl = await this.redis.ttl(key);
      throw new HttpException(
        {
          type: 'OTP_RATE_LIMITED',
          title: 'Límite de envío excedido',
          status: 429,
          detail: `Has solicitado ${this.rateLimitMax} códigos en ${this.rateLimitWindowSeconds / 60} minutos. Intenta en ${ttl} segundos.`,
          instance: '/api/v1/auth/otp/request',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private hashCode(code: string): string {
    return createHash('sha256').update(code).digest('hex');
  }
}

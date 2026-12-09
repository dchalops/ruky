import { Injectable, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { authenticator } from 'otplib';
import * as QRCode from 'qrcode';
import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

export interface TwoFactorSetup {
  secret: string;
  qrCode: string;
  backupCodes: string[];
}

@Injectable()
export class TwoFactorService {
  private readonly logger = new Logger(TwoFactorService.name);
  private readonly encryptionKey: Buffer;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {
    const masterKey = this.config.getOrThrow<string>('JWT_ACCESS_SECRET');
    this.encryptionKey = Buffer.from(
      masterKey.padEnd(32, '0').slice(0, 32),
      'utf-8',
    );
    authenticator.options = { window: 1 };
  }

  async enable(userId: string): Promise<TwoFactorSetup> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true, firstName: true, role: true },
    });

    if (!['ADMIN', 'SUPER_ADMIN', 'SUPPORT'].includes(user.role)) {
      throw new HttpException(
        {
          type: 'FORBIDDEN',
          title: 'Acceso denegado',
          status: 403,
          detail: '2FA solo disponible para roles administrativos.',
          instance: '/api/v1/auth/2fa/enable',
        },
        HttpStatus.FORBIDDEN,
      );
    }

    const secret = authenticator.generateSecret();
    const otpauthUrl = authenticator.keyuri(
      user.email || user.firstName,
      'Ruky',
      secret,
    );
    const qrCode = await QRCode.toDataURL(otpauthUrl);

    const backupCodes = Array.from({ length: 5 }, () => {
      const part1 = randomBytes(2).toString('hex').toUpperCase();
      const part2 = randomBytes(2).toString('hex').toUpperCase();
      return `${part1}-${part2}`;
    });

    const { encrypted, iv, authTag } = this.encrypt(secret);

    await this.prisma.twoFactorSecret.upsert({
      where: { userId },
      create: {
        userId,
        encryptedSecret: encrypted,
        iv,
        authTag,
        enabled: false,
        backupCodes: backupCodes.map((c) =>
          this.hashBackupCode(c),
        ),
      },
      update: {
        encryptedSecret: encrypted,
        iv,
        authTag,
        enabled: false,
        backupCodes: backupCodes.map((c) =>
          this.hashBackupCode(c),
        ),
      },
    });

    return { secret, qrCode, backupCodes };
  }

  async verify(userId: string, totp: string): Promise<boolean> {
    const twoFactor = await this.prisma.twoFactorSecret.findUnique({
      where: { userId },
    });

    if (!twoFactor) {
      throw new HttpException(
        {
          type: 'TWO_FACTOR_NOT_CONFIGURED',
          title: '2FA no configurado',
          status: 400,
          detail: 'Debes habilitar 2FA primero con POST /2fa/enable.',
          instance: '/api/v1/auth/2fa/verify',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    const secret = this.decrypt(
      twoFactor.encryptedSecret,
      twoFactor.iv,
      twoFactor.authTag,
    );

    const isValid = authenticator.verify({ token: totp, secret });

    if (!isValid) {
      const codeHash = this.hashBackupCode(totp);
      const backupIndex = twoFactor.backupCodes.indexOf(codeHash);

      if (backupIndex >= 0) {
        const updatedCodes = [...twoFactor.backupCodes];
        updatedCodes.splice(backupIndex, 1);
        await this.prisma.twoFactorSecret.update({
          where: { userId },
          data: { backupCodes: updatedCodes },
        });
        this.logger.warn(`Backup code used for user ${userId}`);
        return true;
      }

      throw new HttpException(
        {
          type: 'TOTP_INVALID',
          title: 'Código 2FA inválido',
          status: 401,
          detail: 'El código ingresado no es correcto.',
          instance: '/api/v1/auth/2fa/verify',
        },
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (!twoFactor.enabled) {
      await this.prisma.twoFactorSecret.update({
        where: { userId },
        data: { enabled: true },
      });
    }

    return true;
  }

  async isEnabled(userId: string): Promise<boolean> {
    const twoFactor = await this.prisma.twoFactorSecret.findUnique({
      where: { userId },
      select: { enabled: true },
    });
    return twoFactor?.enabled ?? false;
  }

  private encrypt(text: string): {
    encrypted: string;
    iv: string;
    authTag: string;
  } {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, iv);
    let encrypted = cipher.update(text, 'utf-8', 'hex');
    encrypted += cipher.final('hex');
    const authTag = cipher.getAuthTag().toString('hex');
    return { encrypted, iv: iv.toString('hex'), authTag };
  }

  private decrypt(encrypted: string, ivHex: string, authTagHex: string): string {
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(authTagHex, 'hex');
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey, iv);
    decipher.setAuthTag(authTag);
    let decrypted = decipher.update(encrypted, 'hex', 'utf-8');
    decrypted += decipher.final('utf-8');
    return decrypted;
  }

  private hashBackupCode(code: string): string {
    const { createHash } = require('crypto') as typeof import('crypto');
    return createHash('sha256').update(code).digest('hex');
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { createHash } from 'crypto';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { AvatarService } from '../profiles/avatar.service';

/**
 * Anonymises accounts whose deletion grace period has expired
 * (docs/05-seguridad "Derecho al olvido"): name → "Usuario eliminado #hash",
 * phone/email/bio/push token cleared, avatar deleted, emergency contacts and
 * favourites deleted, payment tokens soft-deleted and blanked.
 * Driver KYC documents are retained (legal retention: 2 years after
 * deactivation) and are NOT deleted here.
 * Publishes `user.anonymized` so the other services can do their part.
 */
@Injectable()
export class AccountDeletionWorker {
  private readonly logger = new Logger(AccountDeletionWorker.name);
  private readonly graceDays: number;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rabbitmq: RabbitMQService,
    private readonly avatars: AvatarService,
    config: ConfigService,
  ) {
    this.graceDays = Number(config.get('ACCOUNT_DELETION_GRACE_DAYS') ?? 7);
  }

  static anonymousName(userId: string): string {
    return `eliminado #${createHash('sha256').update(userId).digest('hex').slice(0, 8)}`;
  }

  @Cron(CronExpression.EVERY_HOUR)
  async run(now: Date = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const cutoff = new Date(now.getTime() - this.graceDays * 86_400_000);
      const where = { deletionRequestedAt: { lte: cutoff }, anonymizedAt: null };
      const [clients, drivers] = await Promise.all([
        this.prisma.clientProfile.findMany({ where, select: { id: true, avatarUrl: true }, take: 100 }),
        this.prisma.driverProfile.findMany({ where, select: { id: true, avatarUrl: true }, take: 100 }),
      ]);
      for (const c of clients) await this.anonymize('CLIENT', c.id, c.avatarUrl);
      for (const d of drivers) await this.anonymize('DRIVER', d.id, d.avatarUrl);
      return clients.length + drivers.length;
    } catch (error) {
      this.logger.error('Account deletion run failed', error as Error);
      return 0;
    } finally {
      this.running = false;
    }
  }

  private async anonymize(role: 'CLIENT' | 'DRIVER', userId: string, avatarUrl: string | null) {
    const identity = {
      firstName: 'Usuario',
      lastName: AccountDeletionWorker.anonymousName(userId),
      phone: '',
      email: null,
      avatarUrl: null,
      bio: null,
      bloodType: null,
      birthday: null,
      notificationPushToken: null,
      pushPlatform: null,
      accountStatus: 'DELETED',
      anonymizedAt: new Date(),
    };
    await this.prisma.$transaction([
      role === 'CLIENT'
        ? this.prisma.clientProfile.update({ where: { id: userId }, data: identity })
        : this.prisma.driverProfile.update({
            where: { id: userId },
            data: { ...identity, status: 'OFFLINE', onlineSince: null },
          }),
      this.prisma.emergencyContact.deleteMany({ where: { userId } }),
      this.prisma.favoriteLocation.deleteMany({ where: { userId } }),
      this.prisma.paymentMethodToken.updateMany({
        where: { userId },
        data: { token: '', deletedAt: new Date(), isDefault: false },
      }),
    ]);
    await this.avatars.removeLocalAvatar(avatarUrl);
    await this.rabbitmq.publish('user.anonymized', { userId, role });
    this.logger.log(`Anonymized ${role} ${userId}`);
  }
}

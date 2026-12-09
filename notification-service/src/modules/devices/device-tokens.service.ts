import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

export type DeviceApp = 'PASSENGER' | 'DRIVER';

/**
 * FCM device-token registry. notification-service owns delivery, so it keeps
 * the token → user mapping; producers never send tokens in events.
 */
@Injectable()
export class DeviceTokensService {
  private readonly logger = new Logger(DeviceTokensService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** Registers (or re-assigns) a token. A token belongs to one user at a time. */
  async register(input: {
    userId: string;
    token: string;
    platform?: string;
    app?: DeviceApp;
  }): Promise<{ token: string; userId: string; platform: string; app: string }> {
    const row = await this.prisma.deviceToken.upsert({
      where: { token: input.token },
      create: {
        token: input.token,
        userId: input.userId,
        platform: input.platform ?? 'ANDROID',
        app: input.app ?? 'PASSENGER',
      },
      update: {
        userId: input.userId,
        ...(input.platform ? { platform: input.platform } : {}),
        ...(input.app ? { app: input.app } : {}),
      },
    });
    return { token: row.token, userId: row.userId, platform: row.platform, app: row.app };
  }

  /** Removes a token; when userId is given only that user's token is removed. */
  async unregister(token: string, userId?: string): Promise<number> {
    const res = await this.prisma.deviceToken.deleteMany({
      where: { token, ...(userId ? { userId } : {}) },
    });
    return res.count;
  }

  async unregisterAllForUser(userId: string): Promise<number> {
    const res = await this.prisma.deviceToken.deleteMany({ where: { userId } });
    return res.count;
  }

  async findTokens(userId: string): Promise<string[]> {
    const rows = await this.prisma.deviceToken.findMany({
      where: { userId },
      orderBy: { updatedAt: 'desc' },
      take: 10,
    });
    return rows.map((r) => r.token);
  }

  /** Called when FCM reports the token as unregistered/invalid. */
  async removeInvalid(token: string): Promise<void> {
    await this.prisma.deviceToken.deleteMany({ where: { token } });
    this.logger.warn(`Removed invalid FCM token ${token.slice(0, 10)}...`);
  }
}

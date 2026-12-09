import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { SubscriptionService } from './subscription.service';
import { ConfigService } from '@nestjs/config';
import { timingSafeEqual } from 'crypto';
import { Public } from '../../common/decorators/public.decorator';
import { badRequest, forbidden, notFound } from '../../common/errors';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

/**
 * Service-to-service endpoints (not routed by Kong), authenticated with the
 * shared `x-internal-api-key` (INTERNAL_API_KEY).
 */
@Controller('api/v1/internal/drivers')
export class DriversInternalController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  /** payment-service: SUBSCRIPTION drivers pay no commission. → {driverId, mode} */
  @Public()
  @Get(':id/billing-mode')
  async billingMode(
    @Param('id', new ParseUUIDPipe()) driverId: string,
    @Headers('x-internal-api-key') apiKey?: string,
  ) {
    this.assertKey(apiKey);
    const profile = await this.prisma.driverProfile.findUnique({
      where: { id: driverId },
      select: { billingMode: true },
    });
    return { driverId, mode: this.subscriptions.billingMode(profile ?? {}) };
  }

  /**
   * Promotion reward: `days` free subscription days. They add to any bonus
   * still running. → {driverId, bonusUntil}
   */
  @Public()
  @Post(':id/subscription-bonus')
  @HttpCode(HttpStatus.OK)
  async addBonus(
    @Param('id', new ParseUUIDPipe()) driverId: string,
    @Body() body: { days?: number },
    @Headers('x-internal-api-key') apiKey?: string,
  ) {
    this.assertKey(apiKey);
    const days = Number(body?.days);
    if (!Number.isInteger(days) || days < 1 || days > 90) {
      throw badRequest('INVALID_DAYS', 'days debe ser un entero entre 1 y 90');
    }
    const profile = await this.prisma.driverProfile.findUnique({ where: { id: driverId } });
    if (!profile) throw notFound('PROFILE_NOT_FOUND', 'Conductor no encontrado');
    const now = Date.now();
    const base = Math.max(now, profile.subscriptionBonusUntil?.getTime() ?? 0);
    const bonusUntil = new Date(base + days * 24 * 3600 * 1000);
    await this.prisma.driverProfile.update({
      where: { id: driverId },
      data: { subscriptionBonusUntil: bonusUntil },
    });
    return { driverId, bonusUntil };
  }

  private assertKey(given?: string): void {
    const expected = this.config.get<string>('INTERNAL_API_KEY') || '';
    const a = Buffer.from(given ?? '');
    const b = Buffer.from(expected);
    if (!expected || a.length !== b.length || !timingSafeEqual(a, b)) {
      throw forbidden('INVALID_INTERNAL_KEY', 'Clave interna inválida');
    }
  }
}

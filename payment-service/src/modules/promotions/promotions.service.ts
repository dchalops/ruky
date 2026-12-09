import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, Promotion } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { WalletService } from '../payments/wallet.service';
import { ReferralsService } from './referrals.service';

export const PROMOTION_TYPES = {
  PASSENGER_FREE_ROUTE: 'PASSENGER',
  PASSENGER_PRIVATE_RIDE_CREDIT: 'PASSENGER',
  DRIVER_SUBSCRIPTION_DAYS: 'DRIVER',
  DRIVER_COMMISSION_DISCOUNT: 'DRIVER',
} as const;
export type PromotionType = keyof typeof PROMOTION_TYPES;

export interface PromotionInput {
  name: string;
  description?: string | null;
  type: PromotionType;
  threshold: number;
  period: 'ALL_TIME' | 'MONTH';
  repeatable: boolean;
  rewardAmount?: number | null;
  rewardDays?: number | null;
  active: boolean;
  startsAt?: string | null;
  endsAt?: string | null;
}

const round2 = (n: number) => Math.round(n * 100) / 100;
const VOUCHER_SWEEP_MS = 30 * 60 * 1000;

/** "2026-11" in Quito (UTC-5), or "ALL" for all-time promotions. */
export function periodKey(period: string, at: Date): string {
  if (period !== 'MONTH') return 'ALL';
  const q = new Date(at.getTime() - 5 * 3600 * 1000);
  return `${q.getUTCFullYear()}-${String(q.getUTCMonth() + 1).padStart(2, '0')}`;
}

/**
 * Loyalty promotions (panel → Promociones): counts completed route bookings
 * (passengers) and completed route trips (drivers) and grants rewards once
 * per cycle: wallet credit, private-ride voucher, free subscription days
 * (user-service) or a temporary commission.
 */
@Injectable()
export class PromotionsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PromotionsService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly prisma: PrismaService,
    private readonly wallet: WalletService,
    private readonly config: ConfigService,
    private readonly referrals: ReferralsService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.timer = setInterval(() => {
      this.prisma.rideVoucher
        .updateMany({ where: { status: 'AVAILABLE', expiresAt: { lte: new Date() } }, data: { status: 'EXPIRED' } })
        .catch((e) => this.logger.warn(`voucher sweep failed: ${e}`));
    }, VOUCHER_SWEEP_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  // ── Progress ────────────────────────────────────────────────────────

  /** booking.completed (passenger, shared route). */
  async onRouteBookingCompleted(input: { passengerId: string; bookingId: string; fare: number; at?: Date }) {
    await this.track('PASSENGER', input.passengerId, `booking:${input.bookingId}`, input.at ?? new Date(), {
      fare: input.fare,
      refId: input.bookingId,
    });
    await this.referrals
      .onTripCompleted(input.passengerId, `booking:${input.bookingId}`)
      .catch((e) => this.logger.warn(`referral for booking ${input.bookingId}: ${e}`));
  }

  /** dispatch.completed (passenger, private ride): only referrals count it. */
  async onPrivateRideCompleted(input: { passengerId: string; requestId: string }) {
    await this.referrals
      .onTripCompleted(input.passengerId, `ride:${input.requestId}`)
      .catch((e) => this.logger.warn(`referral for ride ${input.requestId}: ${e}`));
  }

  /** trip.completed (driver, one per trip instance). */
  async onRouteTripCompleted(input: { driverId: string; tripInstanceId: string; at?: Date }) {
    await this.track('DRIVER', input.driverId, `trip:${input.tripInstanceId}`, input.at ?? new Date(), {
      refId: input.tripInstanceId,
    });
  }

  private async track(
    audience: 'PASSENGER' | 'DRIVER',
    subjectId: string,
    refId: string,
    at: Date,
    ctx: { fare?: number; refId: string },
  ): Promise<void> {
    const promos = await this.prisma.promotion.findMany({
      where: {
        audience,
        active: true,
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: at } }] },
          { OR: [{ endsAt: null }, { endsAt: { gte: at } }] },
        ],
      },
    });
    for (const promo of promos) {
      try {
        await this.trackOne(promo, subjectId, refId, at, ctx);
      } catch (error) {
        this.logger.warn(`promotion ${promo.id} for ${subjectId}: ${error instanceof Error ? error.message : error}`);
      }
    }
  }

  private async trackOne(
    promo: Promotion,
    subjectId: string,
    refId: string,
    at: Date,
    ctx: { fare?: number; refId: string },
  ): Promise<void> {
    const key = periodKey(promo.period, at);
    try {
      await this.prisma.promotionProgress.create({
        data: { promotionId: promo.id, subjectId, periodKey: key, refId },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return; // counted
      throw error;
    }
    const count = await this.prisma.promotionProgress.count({
      where: { promotionId: promo.id, subjectId, periodKey: key },
    });
    if (count < promo.threshold) return;
    if (!promo.repeatable && count > promo.threshold) return;
    if (promo.repeatable && count % promo.threshold !== 0) return;
    const cycle = Math.floor(count / promo.threshold);
    if (!promo.repeatable) {
      const any = await this.prisma.promotionReward.findFirst({ where: { promotionId: promo.id, subjectId } });
      if (any) return; // once per subject
    }
    await this.grant(promo, subjectId, key, cycle, ctx);
  }

  private async grant(
    promo: Promotion,
    subjectId: string,
    key: string,
    cycle: number,
    ctx: { fare?: number; refId: string },
  ): Promise<void> {
    const amount = promo.rewardAmount != null ? Number(promo.rewardAmount) : null;
    const days = promo.rewardDays ?? null;
    let description: string;
    switch (promo.type as PromotionType) {
      case 'PASSENGER_FREE_ROUTE': {
        const credit = round2(amount ?? ctx.fare ?? 0);
        if (!(credit > 0)) return;
        description = `${promo.name}: $${credit.toFixed(2)} de saldo para una ruta gratis`;
        break;
      }
      case 'PASSENGER_PRIVATE_RIDE_CREDIT':
        if (!(amount && amount > 0)) return;
        description = `${promo.name}: carrera privada gratis hasta $${amount.toFixed(2)}`;
        break;
      case 'DRIVER_SUBSCRIPTION_DAYS':
        if (!(days && days > 0)) return;
        description = `${promo.name}: ${days} días de suscripción gratis`;
        break;
      case 'DRIVER_COMMISSION_DISCOUNT':
        if (amount == null || !(days && days > 0)) return;
        description = `${promo.name}: comisión de ${(amount * 100).toFixed(0)} % por ${days} días`;
        break;
      default:
        return;
    }

    // Claim the reward first (unique per cycle): redeliveries grant nothing.
    try {
      await this.prisma.promotionReward.create({
        data: { promotionId: promo.id, subjectId, periodKey: key, cycle, description },
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return;
      throw error;
    }

    const expiresAt = new Date(Date.now() + (days ?? 30) * 24 * 3600 * 1000);
    switch (promo.type as PromotionType) {
      case 'PASSENGER_FREE_ROUTE':
        await this.wallet.credit({
          userId: subjectId,
          amount: round2(amount ?? ctx.fare ?? 0),
          type: 'PROMO_CREDIT',
          description,
          bookingId: ctx.refId,
          idempotencyKey: `promo:${promo.id}:${subjectId}:${key}:${cycle}`,
          validDays: days ?? undefined,
        });
        return; // wallet.credited already notifies
      case 'PASSENGER_PRIVATE_RIDE_CREDIT':
        await this.prisma.rideVoucher.create({
          data: { userId: subjectId, amount: amount!, expiresAt, promotionId: promo.id },
        });
        break;
      case 'DRIVER_SUBSCRIPTION_DAYS':
        await this.addSubscriptionDays(subjectId, days!);
        break;
      case 'DRIVER_COMMISSION_DISCOUNT':
        await this.prisma.driverCommissionOverride.create({
          data: {
            driverId: subjectId,
            platformPct: Math.min(1, Math.max(0, amount!)),
            validUntil: expiresAt,
            promotionId: promo.id,
          },
        });
        break;
    }
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'PROMOTION',
        aggregateId: subjectId,
        eventType: 'promo.reward_granted',
        payload: { userId: subjectId, promotionId: promo.id, audience: promo.audience, description },
      },
    });
    this.logger.log(`promotion ${promo.name} → ${subjectId}: ${description}`);
  }

  private async addSubscriptionDays(driverId: string, days: number): Promise<void> {
    const base = this.config.get<string>('USER_SERVICE_URL') || 'http://user-service:3002';
    const key = this.config.get<string>('INTERNAL_API_KEY') || '';
    const res = await fetch(`${base}/api/v1/internal/drivers/${driverId}/subscription-bonus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-internal-api-key': key },
      body: JSON.stringify({ days }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`user-service subscription-bonus returned ${res.status}`);
  }

  // ── Private-ride vouchers ───────────────────────────────────────────

  /**
   * dispatch-service, when a ride completes: applies the passenger's oldest
   * available voucher (idempotent per request). → {discount}
   */
  async redeemVoucher(input: { userId: string; requestId: string; fare: number }): Promise<{ discount: number }> {
    const used = await this.prisma.rideVoucher.findUnique({ where: { requestId: input.requestId } });
    if (used) return { discount: Number(used.usedAmount ?? 0) };
    return this.prisma.$transaction(async (db) => {
      const v = await db.rideVoucher.findFirst({
        where: { userId: input.userId, status: 'AVAILABLE', expiresAt: { gt: new Date() } },
        orderBy: { expiresAt: 'asc' },
      });
      if (!v || !(input.fare > 0)) return { discount: 0 };
      const discount = round2(Math.min(Number(v.amount), input.fare));
      const upd = await db.rideVoucher.updateMany({
        where: { id: v.id, status: 'AVAILABLE' },
        data: { status: 'USED', requestId: input.requestId, usedAmount: discount, usedAt: new Date() },
      });
      return { discount: upd.count ? discount : 0 };
    });
  }

  /** Discount already applied to a private ride (payment settlement). */
  async discountFor(requestId: string): Promise<number> {
    const v = await this.prisma.rideVoucher.findUnique({ where: { requestId } });
    return v ? Number(v.usedAmount ?? 0) : 0;
  }

  // ── Views ───────────────────────────────────────────────────────────

  /** GET /payments/promotions/me — active promotions with progress. */
  async mine(userId: string, role: string) {
    const audience = role === 'DRIVER' ? 'DRIVER' : 'PASSENGER';
    const now = new Date();
    const promos = await this.prisma.promotion.findMany({
      where: {
        audience,
        active: true,
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
        ],
      },
      orderBy: { createdAt: 'asc' },
    });
    const items = [];
    for (const p of promos) {
      const key = periodKey(p.period, now);
      const [count, rewards] = await Promise.all([
        this.prisma.promotionProgress.count({ where: { promotionId: p.id, subjectId: userId, periodKey: key } }),
        this.prisma.promotionReward.count({ where: { promotionId: p.id, subjectId: userId } }),
      ]);
      const done = !p.repeatable && rewards > 0;
      const inCycle = p.repeatable ? count % p.threshold : Math.min(count, p.threshold);
      items.push({
        id: p.id,
        name: p.name,
        description: p.description,
        type: p.type,
        threshold: p.threshold,
        period: p.period,
        progress: done ? p.threshold : inCycle,
        remaining: done ? 0 : p.threshold - inCycle,
        completed: done,
        rewardsGranted: rewards,
        rewardAmount: p.rewardAmount != null ? Number(p.rewardAmount) : null,
        rewardDays: p.rewardDays,
        endsAt: p.endsAt,
      });
    }
    const vouchers =
      audience === 'PASSENGER'
        ? await this.prisma.rideVoucher.findMany({
            where: { userId, status: 'AVAILABLE', expiresAt: { gt: now } },
            orderBy: { expiresAt: 'asc' },
          })
        : [];
    const commission =
      audience === 'DRIVER'
        ? await this.prisma.driverCommissionOverride.findFirst({
            where: { driverId: userId, validUntil: { gt: now } },
            orderBy: { validUntil: 'desc' },
          })
        : null;
    return {
      promotions: items,
      rideVouchers: vouchers.map((v) => ({ id: v.id, amount: Number(v.amount), expiresAt: v.expiresAt })),
      commission: commission
        ? { platformPct: Number(commission.platformPct), validUntil: commission.validUntil }
        : null,
    };
  }

  // ── Admin ───────────────────────────────────────────────────────────

  async adminList() {
    const promos = await this.prisma.promotion.findMany({ orderBy: { createdAt: 'desc' } });
    const counts = await this.prisma.promotionReward.groupBy({
      by: ['promotionId'],
      _count: { _all: true },
    });
    const byId = new Map(counts.map((c) => [c.promotionId, c._count._all]));
    return {
      data: promos.map((p) => ({
        ...p,
        rewardAmount: p.rewardAmount != null ? Number(p.rewardAmount) : null,
        rewardsGranted: byId.get(p.id) ?? 0,
      })),
    };
  }

  async adminCreate(input: PromotionInput) {
    return this.prisma.promotion.create({ data: this.toData(input) });
  }

  async adminUpdate(id: string, input: Partial<PromotionInput>) {
    const current = await this.prisma.promotion.findUnique({ where: { id } });
    if (!current) throw new NotFoundException('Promoción no encontrada');
    const merged: PromotionInput = {
      name: input.name ?? current.name,
      description: input.description !== undefined ? input.description : current.description,
      type: (input.type ?? current.type) as PromotionType,
      threshold: input.threshold ?? current.threshold,
      period: (input.period ?? current.period) as 'ALL_TIME' | 'MONTH',
      repeatable: input.repeatable ?? current.repeatable,
      rewardAmount:
        input.rewardAmount !== undefined ? input.rewardAmount : current.rewardAmount != null ? Number(current.rewardAmount) : null,
      rewardDays: input.rewardDays !== undefined ? input.rewardDays : current.rewardDays,
      active: input.active ?? current.active,
      startsAt: input.startsAt !== undefined ? input.startsAt : current.startsAt?.toISOString() ?? null,
      endsAt: input.endsAt !== undefined ? input.endsAt : current.endsAt?.toISOString() ?? null,
    };
    return this.prisma.promotion.update({ where: { id }, data: this.toData(merged) });
  }

  private toData(input: PromotionInput): Prisma.PromotionCreateInput {
    const audience = PROMOTION_TYPES[input.type];
    if (!audience) throw new BadRequestException({ type: 'INVALID_PROMOTION_TYPE', message: 'Tipo de promoción inválido' });
    if (!Number.isInteger(input.threshold) || input.threshold < 1 || input.threshold > 1000) {
      throw new BadRequestException({ type: 'INVALID_THRESHOLD', message: 'La meta debe ser un entero entre 1 y 1000' });
    }
    const amount = input.rewardAmount ?? null;
    const days = input.rewardDays ?? null;
    if (input.type === 'PASSENGER_PRIVATE_RIDE_CREDIT' && !(amount && amount > 0)) {
      throw new BadRequestException({ type: 'REWARD_REQUIRED', message: 'Indica el valor máximo de la carrera gratis' });
    }
    if (input.type === 'DRIVER_SUBSCRIPTION_DAYS' && !(days && days >= 1 && days <= 90)) {
      throw new BadRequestException({ type: 'REWARD_REQUIRED', message: 'Indica los días gratis (1 a 90)' });
    }
    if (input.type === 'DRIVER_COMMISSION_DISCOUNT' && !(amount != null && amount >= 0 && amount < 1 && days && days > 0)) {
      throw new BadRequestException({
        type: 'REWARD_REQUIRED',
        message: 'Indica la comisión (0 a 0,99) y los días que dura',
      });
    }
    return {
      name: input.name.trim().slice(0, 120),
      description: input.description?.trim().slice(0, 500) || null,
      audience,
      type: input.type,
      threshold: input.threshold,
      period: input.period === 'MONTH' ? 'MONTH' : 'ALL_TIME',
      repeatable: input.repeatable,
      rewardAmount: amount,
      rewardDays: days,
      active: input.active,
      startsAt: input.startsAt ? new Date(input.startsAt) : null,
      endsAt: input.endsAt ? new Date(input.endsAt) : null,
    };
  }
}

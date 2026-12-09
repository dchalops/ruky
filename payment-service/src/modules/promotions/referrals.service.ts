import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { randomInt } from 'crypto';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { SystemParamsService } from '../payments/system-params.service';
import { WalletService } from '../payments/wallet.service';

/** No 0/O, 1/I/L: easy to dictate. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;

export function newReferralCode(): string {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

export function normalizeReferralCode(raw: string): string {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * "Referir a un amigo": each passenger has a code; a new passenger enters a
 * friend's code before completing any trip, and when that first trip
 * (shared-route booking or private ride) completes both get wallet credit
 * (catalog parameters REFERRAL_REWARD_REFERRER / REFERRAL_REWARD_REFERRED).
 */
@Injectable()
export class ReferralsService {
  private readonly logger = new Logger(ReferralsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly wallet: WalletService,
    private readonly params: SystemParamsService,
    private readonly config: ConfigService,
  ) {}

  async rewards(): Promise<{ referrer: number; referred: number }> {
    const [referrer, referred] = await Promise.all([
      this.params.money('REFERRAL_REWARD_REFERRER', 1, 50),
      this.params.money('REFERRAL_REWARD_REFERRED', 1, 50),
    ]);
    return { referrer, referred };
  }

  /** The passenger's code, creating it the first time. */
  async codeFor(userId: string): Promise<string> {
    const existing = await this.prisma.referralCode.findUnique({ where: { userId } });
    if (existing) return existing.code;
    for (let attempt = 0; attempt < 8; attempt++) {
      try {
        const row = await this.prisma.referralCode.create({ data: { userId, code: newReferralCode() } });
        return row.code;
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
        // userId raced (another request created it) or code collision: retry
        const raced = await this.prisma.referralCode.findUnique({ where: { userId } });
        if (raced) return raced.code;
      }
    }
    throw new ServiceUnavailableException({ type: 'REFERRAL_CODE_UNAVAILABLE', message: 'Intenta de nuevo' });
  }

  /** GET /payments/referrals/me */
  async mine(userId: string) {
    const [code, rewards, invited, mineAsReferred] = await Promise.all([
      this.codeFor(userId),
      this.rewards(),
      this.prisma.referral.findMany({ where: { referrerId: userId }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.prisma.referral.findUnique({ where: { referredId: userId } }),
    ]);
    const rewarded = invited.filter((r) => r.status === 'REWARDED');
    return {
      code,
      rewards,
      currency: 'USD',
      invitedCount: invited.length,
      rewardedCount: rewarded.length,
      pendingCount: invited.length - rewarded.length,
      earned: round2(rewarded.reduce((sum, r) => sum + Number(r.referrerReward ?? 0), 0)),
      invited: invited.map((r) => ({
        status: r.status,
        createdAt: r.createdAt,
        rewardedAt: r.rewardedAt,
        reward: r.referrerReward != null ? Number(r.referrerReward) : null,
      })),
      /** The friend's code this passenger used, if any. */
      usedCode: mineAsReferred
        ? {
            code: mineAsReferred.code,
            status: mineAsReferred.status,
            reward: mineAsReferred.referredReward != null ? Number(mineAsReferred.referredReward) : null,
          }
        : null,
      canUseCode: !mineAsReferred,
    };
  }

  /** POST /payments/referrals/redeem {code}: a new passenger enters a friend's code. */
  async redeem(userId: string, rawCode: string, authorization?: string) {
    const code = normalizeReferralCode(rawCode);
    if (code.length < 4) {
      throw new BadRequestException({ type: 'REFERRAL_CODE_INVALID', message: 'Ingresa el código de tu amigo' });
    }
    const owner = await this.prisma.referralCode.findUnique({ where: { code } });
    if (!owner) {
      throw new NotFoundException({ type: 'REFERRAL_CODE_NOT_FOUND', message: 'Ese código no existe. Revísalo con tu amigo.' });
    }
    if (owner.userId === userId) {
      throw new BadRequestException({ type: 'REFERRAL_SELF', message: 'No puedes usar tu propio código' });
    }
    if (await this.prisma.referral.findUnique({ where: { referredId: userId } })) {
      throw new ConflictException({ type: 'REFERRAL_ALREADY_USED', message: 'Ya usaste el código de un amigo' });
    }
    const reverse = await this.prisma.referral.findFirst({ where: { referrerId: userId, referredId: owner.userId } });
    if (reverse) {
      throw new BadRequestException({ type: 'REFERRAL_SELF', message: 'Ese amigo ya usó tu código' });
    }
    if (await this.hasCompletedTrips(authorization)) {
      throw new ConflictException({
        type: 'REFERRAL_NOT_NEW_USER',
        message: 'El código de un amigo solo se puede usar antes de completar tu primer viaje',
      });
    }
    try {
      await this.prisma.referral.create({ data: { referrerId: owner.userId, referredId: userId, code } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException({ type: 'REFERRAL_ALREADY_USED', message: 'Ya usaste el código de un amigo' });
      }
      throw error;
    }
    const rewards = await this.rewards();
    return {
      ok: true,
      code,
      rewards,
      message:
        rewards.referred > 0
          ? `¡Listo! Al completar tu primer viaje recibes $${rewards.referred.toFixed(2)} de saldo a favor.`
          : '¡Listo! Tu amigo recibirá su premio cuando completes tu primer viaje.',
    };
  }

  /**
   * Completed shared-route bookings (booking-service) or private rides
   * (dispatch-service) of the caller, read with the caller's own token.
   * Unknown (a service down) → 503, never a free pass.
   */
  private async hasCompletedTrips(authorization?: string): Promise<boolean> {
    if (!authorization) throw new ServiceUnavailableException({ type: 'REFERRAL_CHECK_FAILED', message: 'Intenta de nuevo' });
    const booking = this.config.get<string>('BOOKING_SERVICE_URL') || 'http://booking-service:3004';
    const dispatch = this.config.get<string>('DISPATCH_SERVICE_URL') || 'http://dispatch-service:3008';
    const total = async (url: string): Promise<number> => {
      const res = await fetch(url, { headers: { Authorization: authorization }, signal: AbortSignal.timeout(5000) });
      if (!res.ok) throw new Error(`${url} → ${res.status}`);
      const body = (await res.json()) as { total?: number; items?: unknown[]; data?: unknown[] };
      return Number(body.total ?? body.items?.length ?? body.data?.length ?? 0);
    };
    try {
      const [bookings, rides] = await Promise.all([
        total(`${booking}/api/v1/bookings/me?status=COMPLETED&limit=1`),
        total(`${dispatch}/api/v1/dispatch/requests/me?status=COMPLETED&limit=1`),
      ]);
      return bookings + rides > 0;
    } catch (error) {
      this.logger.warn(`referral trip check failed: ${error instanceof Error ? error.message : error}`);
      throw new ServiceUnavailableException({
        type: 'REFERRAL_CHECK_FAILED',
        message: 'No pudimos validar tu cuenta. Intenta de nuevo en un momento.',
      });
    }
  }

  /**
   * A passenger completed a trip (booking.completed / dispatch.completed):
   * if it is a referred passenger's first one, reward both (once).
   */
  async onTripCompleted(passengerId: string, ref: string): Promise<void> {
    const referral = await this.prisma.referral.findUnique({ where: { referredId: passengerId } });
    if (!referral || referral.status !== 'PENDING') return;
    const rewards = await this.rewards();
    const claimed = await this.prisma.referral.updateMany({
      where: { id: referral.id, status: 'PENDING' },
      data: {
        status: 'REWARDED',
        rewardedAt: new Date(),
        rewardRef: ref.slice(0, 100),
        referrerReward: rewards.referrer,
        referredReward: rewards.referred,
      },
    });
    if (claimed.count !== 1) return; // redelivery / concurrent completion
    await this.wallet.credit({
      userId: referral.referredId,
      amount: rewards.referred,
      type: 'REFERRAL_CREDIT',
      description: 'Bienvenida a Ruky: completaste tu primer viaje con el código de un amigo',
      idempotencyKey: `referral:${referral.id}:referred`,
    });
    await this.wallet.credit({
      userId: referral.referrerId,
      amount: rewards.referrer,
      type: 'REFERRAL_CREDIT',
      description: 'Tu amigo completó su primer viaje con tu código',
      idempotencyKey: `referral:${referral.id}:referrer`,
    });
    this.logger.log(`referral ${referral.id} rewarded (${ref})`);
  }

  /** Panel → Promociones → Referidos. */
  async adminList() {
    const [rows, totals] = await Promise.all([
      this.prisma.referral.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }),
      this.prisma.referral.groupBy({
        by: ['status'],
        _count: { _all: true },
        _sum: { referrerReward: true, referredReward: true },
      }),
    ]);
    const rewarded = totals.find((t) => t.status === 'REWARDED');
    return {
      rewards: await this.rewards(),
      totals: {
        referrals: totals.reduce((n, t) => n + t._count._all, 0),
        rewarded: rewarded?._count._all ?? 0,
        pending: totals.find((t) => t.status === 'PENDING')?._count._all ?? 0,
        paid: round2(Number(rewarded?._sum.referrerReward ?? 0) + Number(rewarded?._sum.referredReward ?? 0)),
      },
      data: rows.map((r) => ({
        id: r.id,
        referrerId: r.referrerId,
        referredId: r.referredId,
        code: r.code,
        status: r.status,
        referrerReward: r.referrerReward != null ? Number(r.referrerReward) : null,
        referredReward: r.referredReward != null ? Number(r.referredReward) : null,
        createdAt: r.createdAt,
        rewardedAt: r.rewardedAt,
      })),
    };
  }
}

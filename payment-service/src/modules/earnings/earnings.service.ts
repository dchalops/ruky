import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { v5 as uuidv5 } from 'uuid';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

export type EarningType =
  | 'TRIP'
  | 'PRIVATE_RIDE'
  | 'NO_SHOW'
  | 'CANCELLATION_FEE'
  | 'TIP'
  | 'REFUND_REVERSAL'
  /**
   * Cash the driver collected from the passenger on the platform's behalf:
   * driver_amount = -gross, so (fare share) + (cash collected) leaves the
   * balance at -commission, i.e. the commission the driver owes the platform.
   * Not an earning: excluded from the earnings summary.
   */
  | 'CASH_COLLECTED'
  /** Commission the driver paid Ruky (+amount): lowers the debt, not an earning. */
  | 'COMMISSION_PAYMENT';

/** Ledger rows that are not earnings (excluded from "total ganado"). */
const NOT_EARNINGS: EarningType[] = ['CASH_COLLECTED', 'COMMISSION_PAYMENT'];

/** Namespace for deterministic ledger source ids (uuid v5). */
const LEDGER_NS = '6f1d3c3e-9a0b-4c7e-8d5a-2b1f0e9c7a11';

/** Earnings are bucketed by local day in Quito. */
export const BUSINESS_TZ = 'America/Guayaquil';

export interface EarningsSummary {
  driverId: string;
  currency: string;
  periodStart: string;
  periodEnd: string;
  totalEarnings: number;
  totalTrips: number;
  totalTips: number;
  dailyBreakdown: Array<{ date: string; earnings: number; trips: number; tips: number }>;
  /** Period breakdown: cash the driver kept and the platform commission. */
  totalCashCollected: number;
  totalCommission: number;
  balance: {
    available: number;
    pending: number;
    totalEarned: number;
    currency: string;
    /** Minimum amount of a payout request. */
    minPayout: number;
  };
  /** Commission the driver owes Ruky (cash rides), 0 when nothing is owed. */
  commissionDebt: number;
}

/**
 * Driver earnings ledger + balance bookkeeping.
 *
 * Every earning is recorded once (unique source_id) and credited to
 * driver_balances.pending; after EARNINGS_HOLD_HOURS it is "settled" (moved to
 * available), which is what payouts draw from.
 */
@Injectable()
export class EarningsService {
  private readonly logger = new Logger(EarningsService.name);

  /** user-service billing mode per driver (cached 1 min). */
  private readonly billingModes = new Map<string, { mode: string | null; at: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /**
   * SUBSCRIPTION | COMMISSION of a driver (user-service internal endpoint).
   * null when user-service does not answer: the commission is then charged
   * as before (never lose the platform share because of an outage).
   */
  async billingModeOf(driverId: string): Promise<string | null> {
    const cached = this.billingModes.get(driverId);
    if (cached && Date.now() - cached.at < 60_000) return cached.mode;
    let mode: string | null = null;
    try {
      const base = this.config.get<string>('USER_SERVICE_URL') || 'http://user-service:3002';
      const res = await fetch(`${base}/api/v1/internal/drivers/${driverId}/billing-mode`, {
        headers: { 'x-internal-api-key': this.config.get<string>('INTERNAL_API_KEY') || '' },
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) mode = ((await res.json()) as { mode?: string }).mode ?? null;
    } catch {
      mode = null;
    }
    if (mode) this.billingModes.set(driverId, { mode, at: Date.now() });
    return mode;
  }

  /** Records an earning and credits the driver's pending balance (idempotent). */
  async record(input: {
    driverId: string;
    sourceId: string;
    transactionId?: string | null;
    bookingId?: string | null;
    type: EarningType;
    grossAmount: number;
    driverAmount: number;
    /** Default: grossAmount - driverAmount. */
    platformAmount?: number;
    tipAmount?: number;
    currency: string;
  }): Promise<boolean> {
    const platformAmount = input.platformAmount ?? input.grossAmount - input.driverAmount;
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.driverEarning.create({
          data: {
            driverId: input.driverId,
            sourceId: input.sourceId,
            transactionId: input.transactionId ?? null,
            bookingId: input.bookingId ?? null,
            type: input.type,
            grossAmount: input.grossAmount,
            driverAmount: input.driverAmount,
            platformAmount,
            tipAmount: input.tipAmount ?? 0,
            currency: input.currency,
          },
        });
        await tx.driverBalance.upsert({
          where: { driverId: input.driverId },
          create: {
            driverId: input.driverId,
            available: 0,
            pending: input.driverAmount,
            totalEarned: NOT_EARNINGS.includes(input.type) ? 0 : input.driverAmount,
            currency: input.currency,
          },
          update: {
            pending: { increment: input.driverAmount },
            // Cash the driver kept is not an earning (it only lowers the
            // withdrawable balance): "total ganado" excludes it.
            ...(NOT_EARNINGS.includes(input.type)
              ? {}
              : { totalEarned: { increment: input.driverAmount } }),
          },
        });
      });
      return true;
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        this.logger.debug(`Earning ${input.sourceId} already recorded`);
        return false;
      }
      throw error;
    }
  }

  /**
   * Records the driver's share of a completed trip (shared-route booking or
   * private ride), split per docs/06-algoritmos/04-pricing.md:
   * platform_fee = round(fare × platform_pct, 2), driver = fare − platform_fee.
   * For cash trips the driver also holds the whole fare, so a CASH_COLLECTED
   * row (−fare) is added: the balance ends at −platform_fee (commission owed).
   * Idempotent per transaction.
   */
  async recordTripEarning(input: {
    driverId: string;
    transactionId: string;
    bookingId?: string | null;
    type: 'TRIP' | 'PRIVATE_RIDE';
    fare: number;
    currency: string;
    cash: boolean;
    /** Cash the driver actually received (default: the whole fare). */
    cashCollected?: number;
    routeId?: string;
    categoryId?: string;
  }): Promise<{ driverAmount: number; platformAmount: number }> {
    const driverPct = await this.driverPctFor(input.routeId, input.categoryId, input.driverId);
    const platformPct = round4(1 - driverPct);
    const platformAmount = round2(input.fare * platformPct);
    const driverAmount = round2(input.fare - platformAmount);

    await this.record({
      driverId: input.driverId,
      sourceId: input.transactionId,
      transactionId: input.transactionId,
      bookingId: input.bookingId,
      type: input.type,
      grossAmount: input.fare,
      driverAmount,
      platformAmount,
      currency: input.currency,
    });
    if (input.cash) {
      await this.record({
        driverId: input.driverId,
        sourceId: cashCollectedSourceId(input.transactionId),
        transactionId: input.transactionId,
        bookingId: input.bookingId,
        type: 'CASH_COLLECTED',
        grossAmount: input.cashCollected ?? input.fare,
        driverAmount: -(input.cashCollected ?? input.fare),
        platformAmount: 0,
        currency: input.currency,
      });
    }
    return { driverAmount, platformAmount };
  }

  /** Driver share for a route/category (most specific active fee config). */
  async driverPctFor(routeId?: string, categoryId?: string, driverId?: string): Promise<number> {
    // Monthly subscription OR commission, never both: a SUBSCRIPTION driver
    // keeps the whole fare (the monthly fee is the platform's income).
    if (driverId && (await this.billingModeOf(driverId)) === 'SUBSCRIPTION') return 1;
    // Promotion reward: temporary platform commission for this driver.
    if (driverId) {
      const override = await this.prisma.driverCommissionOverride?.findFirst({
        where: { driverId, validUntil: { gt: new Date() } },
        orderBy: { platformPct: 'asc' },
      });
      if (override) return 1 - Number(override.platformPct);
    }
    const feeConfig = await this.prisma.feeConfig.findFirst({
      where: {
        validTo: null,
        OR: [
          ...(routeId ? [{ routeId, categoryId: categoryId ?? null }, { routeId, categoryId: null }] : []),
          ...(categoryId ? [{ categoryId, routeId: null }] : []),
          { categoryId: null, routeId: null },
        ],
      },
      orderBy: [{ routeId: { sort: 'asc', nulls: 'last' } }, { categoryId: { sort: 'asc', nulls: 'last' } }],
    });
    return feeConfig
      ? Number(feeConfig.driverPct)
      : Number(this.config.get('DEFAULT_DRIVER_PCT') ?? 0.8);
  }

  /** Reverses (part of) an earning after a refund. */
  async recordReversal(input: {
    driverId: string;
    refundId: string;
    transactionId: string;
    bookingId?: string | null;
    refundAmount: number;
    currency: string;
  }): Promise<void> {
    // Reverse the same share the driver got for the original transaction.
    const original = await this.prisma.driverEarning.findFirst({
      where: { sourceId: input.transactionId },
    });
    const driverShare =
      original && Number(original.grossAmount) > 0
        ? Number(original.driverAmount) / Number(original.grossAmount)
        : await this.defaultDriverPct();
    const driverRefund = round4(input.refundAmount * driverShare);

    await this.record({
      driverId: input.driverId,
      sourceId: input.refundId,
      transactionId: input.transactionId,
      bookingId: input.bookingId,
      type: 'REFUND_REVERSAL',
      grossAmount: -input.refundAmount,
      driverAmount: -driverRefund,
      currency: input.currency,
    });
  }

  /** Moves earnings older than the hold period from pending to available. */
  async settle(driverId?: string): Promise<number> {
    const holdHours = Number(this.config.get('EARNINGS_HOLD_HOURS') ?? 24);
    const cutoff = new Date(Date.now() - holdHours * 3_600_000);
    const driverFilter = driverId
      ? Prisma.sql`AND driver_id = ${driverId}::uuid`
      : Prisma.empty;

    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ driver_id: string; amount: Decimal }>>`
        WITH settled AS (
          UPDATE driver_earnings
             SET settled_at = now()
           WHERE settled_at IS NULL
             AND earned_at <= ${cutoff}
             ${driverFilter}
          RETURNING driver_id, driver_amount
        )
        SELECT driver_id::text AS driver_id, SUM(driver_amount) AS amount
          FROM settled GROUP BY driver_id`;

      for (const r of rows) {
        await tx.driverBalance.update({
          where: { driverId: r.driver_id },
          data: {
            pending: { decrement: r.amount },
            available: { increment: r.amount },
          },
        });
      }
      return rows.length;
    });
  }

  async getBalance(driverId: string) {
    const b = await this.prisma.driverBalance.findUnique({ where: { driverId } });
    return {
      available: b ? Number(b.available) : 0,
      pending: b ? Number(b.pending) : 0,
      totalEarned: b ? Number(b.totalEarned) : 0,
      currency: b?.currency ?? 'USD',
    };
  }

  /**
   * Earnings between two local dates (inclusive), grouped per local day.
   * `from`/`to` are YYYY-MM-DD in America/Guayaquil.
   */
  async summary(driverId: string, from: string, to: string): Promise<EarningsSummary> {
    await this.settle(driverId);

    const rows = await this.prisma.$queryRaw<
      Array<{ day: string; earnings: Decimal; trips: bigint; tips: Decimal }>
    >`
      SELECT to_char(((earned_at AT TIME ZONE 'UTC') AT TIME ZONE ${BUSINESS_TZ})::date, 'YYYY-MM-DD') AS day,
             COALESCE(SUM(driver_amount) FILTER (WHERE type NOT IN ('CASH_COLLECTED', 'COMMISSION_PAYMENT')), 0) AS earnings,
             COUNT(*) FILTER (WHERE type IN ('TRIP', 'PRIVATE_RIDE')) AS trips,
             COALESCE(SUM(tip_amount), 0) AS tips
        FROM driver_earnings
       WHERE driver_id = ${driverId}::uuid
         AND ((earned_at AT TIME ZONE 'UTC') AT TIME ZONE ${BUSINESS_TZ})::date
             BETWEEN ${from}::date AND ${to}::date
       GROUP BY 1
       ORDER BY 1`;

    const byDay = new Map(rows.map((r) => [r.day, r]));
    const dailyBreakdown: EarningsSummary['dailyBreakdown'] = [];
    for (const day of eachDay(from, to)) {
      const r = byDay.get(day);
      dailyBreakdown.push({
        date: day,
        earnings: r ? round2(Number(r.earnings)) : 0,
        trips: r ? Number(r.trips) : 0,
        tips: r ? round2(Number(r.tips)) : 0,
      });
    }

    const balance = await this.getBalance(driverId);
    const [breakdown] = await this.prisma.$queryRaw<Array<{ cash: Decimal; commission: Decimal }>>`
      SELECT COALESCE(-SUM(driver_amount) FILTER (WHERE type = 'CASH_COLLECTED'), 0) AS cash,
             COALESCE(SUM(platform_amount) FILTER (WHERE type IN ('TRIP', 'PRIVATE_RIDE')), 0) AS commission
        FROM driver_earnings
       WHERE driver_id = ${driverId}::uuid
         AND ((earned_at AT TIME ZONE 'UTC') AT TIME ZONE ${BUSINESS_TZ})::date
             BETWEEN ${from}::date AND ${to}::date`;
    return {
      driverId,
      currency: balance.currency,
      periodStart: from,
      periodEnd: to,
      totalCashCollected: round2(Number(breakdown?.cash ?? 0)),
      totalCommission: round2(Number(breakdown?.commission ?? 0)),
      totalEarnings: round2(dailyBreakdown.reduce((s, d) => s + d.earnings, 0)),
      totalTrips: dailyBreakdown.reduce((s, d) => s + d.trips, 0),
      totalTips: round2(dailyBreakdown.reduce((s, d) => s + d.tips, 0)),
      dailyBreakdown,
      balance: {
        available: round2(balance.available),
        pending: round2(balance.pending),
        totalEarned: round2(balance.totalEarned),
        currency: balance.currency,
        minPayout: Number(this.config.get('MIN_PAYOUT_AMOUNT') ?? 5),
      },
      commissionDebt: round2(Math.max(0, -(balance.available + balance.pending))),
    };
  }

  async defaultDriverPct(): Promise<number> {
    const feeConfig = await this.prisma.feeConfig.findFirst({
      where: { categoryId: null, routeId: null, validTo: null },
    });
    return feeConfig
      ? Number(feeConfig.driverPct)
      : Number(this.config.get('DEFAULT_DRIVER_PCT') ?? 0.8);
  }
}

/** Ledger source id of the CASH_COLLECTED row of a cash transaction. */
export function cashCollectedSourceId(transactionId: string): string {
  return uuidv5(`cash_collected:${transactionId}`, LEDGER_NS);
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/** Inclusive list of YYYY-MM-DD dates (max 366). */
export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  const start = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  for (
    let d = start;
    d <= end && out.length < 366;
    d = new Date(d.getTime() + 86_400_000)
  ) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

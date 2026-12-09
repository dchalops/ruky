import { Controller, Get, Injectable, Logger, Module, Query } from '@nestjs/common';
import { v5 as uuidv5 } from 'uuid';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { EarningsModule } from './earnings.module';
import { EarningsService, round2 } from './earnings.service';

/** Namespace for tip ledger ids (uuid v5 of the rating id). */
const TIP_NS = '0b7f2c55-3d1e-4a8b-9c6f-5e4d3a2b1c0f';
const MAX_TIP = 100;

/**
 * Tips. The passenger chooses the tip when rating the trip (rating-service
 * `rating.created` with `tipAmount`); it is 100% for the driver and the
 * passenger hands it over directly (cash or transfer), like the fare of a
 * cash ride. Ruky records it so the driver and the panel see it: a TIP
 * ledger row with tip_amount = tip and driver/platform amount 0 (the
 * driver's balance and commission debt are not touched).
 */
@Injectable()
export class TipsService {
  private readonly logger = new Logger(TipsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly earnings: EarningsService,
  ) {}

  /** rating.created {ratingId, bookingId, fromUserId, toUserId, roleRated, tipAmount}. */
  async onRatingCreated(p: {
    ratingId?: string;
    bookingId?: string;
    fromUserId?: string;
    toUserId?: string;
    roleRated?: string;
    tipAmount?: unknown;
  }): Promise<void> {
    const amount = round2(Number(p.tipAmount ?? 0));
    if (!p.ratingId || !p.toUserId || p.roleRated !== 'DRIVER') return;
    if (!Number.isFinite(amount) || amount <= 0) return;
    if (amount > MAX_TIP) {
      this.logger.warn(`tip ${amount} of rating ${p.ratingId} over ${MAX_TIP} — ignored`);
      return;
    }
    const created = await this.earnings.record({
      driverId: p.toUserId,
      sourceId: uuidv5(`tip:${p.ratingId}`, TIP_NS),
      bookingId: p.bookingId ?? null,
      type: 'TIP',
      grossAmount: amount,
      driverAmount: 0,
      platformAmount: 0,
      tipAmount: amount,
      currency: 'USD',
    });
    if (!created) return; // redelivered event
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'DRIVER',
        aggregateId: p.toUserId,
        eventType: 'driver.tip_received',
        payload: { driverId: p.toUserId, bookingId: p.bookingId ?? null, amount, currency: 'USD' },
      },
    });
    this.logger.log(`tip $${amount} for driver ${p.toUserId} (rating ${p.ratingId})`);
  }

  /** Tips of a driver (newest first). */
  async forDriver(driverId: string, limit = 50) {
    const rows = await this.prisma.driverEarning.findMany({
      where: { driverId, type: 'TIP' },
      orderBy: { earnedAt: 'desc' },
      take: limit,
    });
    const agg = await this.prisma.driverEarning.aggregate({
      where: { driverId, type: 'TIP' },
      _sum: { tipAmount: true },
      _count: { _all: true },
    });
    return {
      total: round2(Number(agg._sum.tipAmount ?? 0)),
      count: agg._count._all,
      data: rows.map((r) => ({
        id: r.id,
        bookingId: r.bookingId,
        amount: round2(Number(r.tipAmount)),
        earnedAt: r.earnedAt.toISOString(),
      })),
    };
  }

  /** Panel: totals per driver and the latest tips, optionally between dates. */
  async adminList(opts: { driverId?: string; from?: string; to?: string }) {
    const where: Record<string, unknown> = { type: 'TIP' };
    if (opts.driverId) where.driverId = opts.driverId;
    const earnedAt: Record<string, Date> = {};
    const from = parseDay(opts.from);
    const to = parseDay(opts.to);
    if (from) earnedAt.gte = from;
    if (to) earnedAt.lt = new Date(to.getTime() + 24 * 3600 * 1000);
    if (from || to) where.earnedAt = earnedAt;

    const [byDriver, latest] = await Promise.all([
      this.prisma.driverEarning.groupBy({
        by: ['driverId'],
        where,
        _sum: { tipAmount: true },
        _count: { _all: true },
        _max: { earnedAt: true },
      }),
      this.prisma.driverEarning.findMany({ where, orderBy: { earnedAt: 'desc' }, take: 100 }),
    ]);
    const drivers = byDriver
      .map((d) => ({
        driverId: d.driverId,
        total: round2(Number(d._sum.tipAmount ?? 0)),
        count: d._count._all,
        lastAt: d._max.earnedAt?.toISOString() ?? null,
      }))
      .sort((a, b) => b.total - a.total);
    return {
      total: round2(drivers.reduce((s, d) => s + d.total, 0)),
      count: drivers.reduce((s, d) => s + d.count, 0),
      drivers,
      latest: latest.map((r) => ({
        id: r.id,
        driverId: r.driverId,
        bookingId: r.bookingId,
        amount: round2(Number(r.tipAmount)),
        earnedAt: r.earnedAt.toISOString(),
      })),
    };
  }
}

/** "2026-12-06" in Quito (UTC-5) → its UTC start. */
function parseDay(s?: string): Date | null {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T05:00:00.000Z`);
  return isNaN(d.getTime()) ? null : d;
}

/** Driver app: GET /api/v1/drivers/me/tips. */
@Controller('api/v1/drivers/me/tips')
@Roles('DRIVER')
export class DriverTipsController {
  constructor(private readonly tips: TipsService) {}

  @Get()
  list(@CurrentUser('userId') driverId: string) {
    return this.tips.forDriver(driverId);
  }
}

/** Panel → Propinas (admin-bff gateway, same path). */
@Controller('api/v1/admin/tips')
@Roles('ADMIN', 'SUPER_ADMIN')
export class TipsAdminController {
  constructor(private readonly tips: TipsService) {}

  @Get()
  list(@Query('driverId') driverId?: string, @Query('from') from?: string, @Query('to') to?: string) {
    const id = driverId && /^[0-9a-f-]{36}$/i.test(driverId) ? driverId : undefined;
    return this.tips.adminList({ driverId: id, from, to });
  }
}

@Module({
  imports: [EarningsModule],
  controllers: [DriverTipsController, TipsAdminController],
  providers: [TipsService, PrismaService],
  exports: [TipsService],
})
export class TipsModule {}

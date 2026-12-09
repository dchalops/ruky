import { Prisma } from '@prisma/client';
import { PromotionsService, periodKey } from '../../src/modules/promotions/promotions.service';

const P1 = '11111111-1111-4111-8111-111111111111';

function memPrisma(promos: any[]) {
  const progress: any[] = [];
  const rewards: any[] = [];
  const outbox: any[] = [];
  const overrides: any[] = [];
  const dup = () => new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' });
  return {
    progress, rewards, outbox, overrides,
    promotion: { findMany: jest.fn(async () => promos) },
    promotionProgress: {
      create: jest.fn(async ({ data }) => {
        if (progress.some((p) => p.promotionId === data.promotionId && p.subjectId === data.subjectId && p.refId === data.refId)) throw dup();
        progress.push(data);
      }),
      count: jest.fn(async ({ where }) =>
        progress.filter((p) => p.promotionId === where.promotionId && p.subjectId === where.subjectId && p.periodKey === where.periodKey).length),
    },
    promotionReward: {
      create: jest.fn(async ({ data }) => {
        if (rewards.some((r) => r.promotionId === data.promotionId && r.subjectId === data.subjectId && r.periodKey === data.periodKey && r.cycle === data.cycle)) throw dup();
        rewards.push(data);
      }),
      findFirst: jest.fn(async ({ where }) => rewards.find((r) => r.promotionId === where.promotionId && r.subjectId === where.subjectId) ?? null),
    },
    outboxEvent: { create: jest.fn(async ({ data }) => outbox.push(data)) },
    driverCommissionOverride: { create: jest.fn(async ({ data }) => overrides.push(data)) },
    rideVoucher: { create: jest.fn() },
  } as any;
}

const promo = (over: any) => ({
  id: 'p-1', name: 'Fieles', audience: 'PASSENGER', type: 'PASSENGER_FREE_ROUTE', threshold: 3,
  period: 'ALL_TIME', repeatable: true, rewardAmount: null, rewardDays: 30, active: true, ...over,
});

describe('PromotionsService', () => {
  it('every 3rd completed route → one wallet credit with that fare (idempotent per booking)', async () => {
    const prisma = memPrisma([promo({})]);
    const wallet = { credit: jest.fn() };
    const svc = new PromotionsService(prisma, wallet as any, { get: () => undefined } as any, { onTripCompleted: jest.fn(async () => undefined) } as any);
    for (const id of ['b1', 'b2', 'b2', 'b3', 'b4', 'b5', 'b6']) {
      await svc.onRouteBookingCompleted({ passengerId: P1, bookingId: id, fare: 1.5 });
    }
    expect(wallet.credit).toHaveBeenCalledTimes(2);
    expect(wallet.credit).toHaveBeenCalledWith(expect.objectContaining({ userId: P1, amount: 1.5, type: 'PROMO_CREDIT' }));
  });

  it('non-repeatable driver commission promo rewards once per month', async () => {
    const prisma = memPrisma([
      promo({ audience: 'DRIVER', type: 'DRIVER_COMMISSION_DISCOUNT', threshold: 2, repeatable: false, period: 'MONTH', rewardAmount: new Prisma.Decimal(0.1), rewardDays: 7 }),
    ]);
    const svc = new PromotionsService(prisma, { credit: jest.fn() } as any, { get: () => undefined } as any, { onTripCompleted: jest.fn(async () => undefined) } as any);
    for (const t of ['t1', 't2', 't3', 't4']) await svc.onRouteTripCompleted({ driverId: P1, tripInstanceId: t });
    expect(prisma.overrides).toHaveLength(1);
    expect(prisma.overrides[0]).toMatchObject({ driverId: P1, platformPct: 0.1 });
    expect(prisma.outbox[0]).toMatchObject({ eventType: 'promo.reward_granted' });
  });

  it('periodKey uses the Quito month', () => {
    expect(periodKey('MONTH', new Date('2026-12-01T03:00:00Z'))).toBe('2026-11');
    expect(periodKey('ALL_TIME', new Date())).toBe('ALL');
  });
});

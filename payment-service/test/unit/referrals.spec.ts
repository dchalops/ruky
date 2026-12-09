import { Prisma } from '@prisma/client';
import { normalizeReferralCode, ReferralsService } from '../../src/modules/promotions/referrals.service';

const ANA = '11111111-1111-4111-8111-111111111111';
const LUIS = '22222222-2222-4222-8222-222222222222';

function memPrisma() {
  const codes: any[] = [];
  const referrals: any[] = [];
  const dup = () => new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 't' });
  return {
    codes,
    referrals,
    referralCode: {
      findUnique: jest.fn(async ({ where }) => codes.find((c) => (where.userId ? c.userId === where.userId : c.code === where.code)) ?? null),
      create: jest.fn(async ({ data }) => {
        if (codes.some((c) => c.userId === data.userId || c.code === data.code)) throw dup();
        codes.push(data);
        return data;
      }),
    },
    referral: {
      findUnique: jest.fn(async ({ where }) => referrals.find((r) => r.referredId === where.referredId) ?? null),
      findFirst: jest.fn(async ({ where }) => referrals.find((r) => r.referrerId === where.referrerId && r.referredId === where.referredId) ?? null),
      findMany: jest.fn(async ({ where }) => referrals.filter((r) => r.referrerId === where.referrerId)),
      create: jest.fn(async ({ data }) => {
        if (referrals.some((r) => r.referredId === data.referredId)) throw dup();
        const row = { id: `r${referrals.length + 1}`, status: 'PENDING', createdAt: new Date(), ...data };
        referrals.push(row);
        return row;
      }),
      updateMany: jest.fn(async ({ where, data }) => {
        const r = referrals.find((x) => x.id === where.id && x.status === where.status);
        if (!r) return { count: 0 };
        Object.assign(r, data);
        return { count: 1 };
      }),
    },
  } as any;
}

function setup(completedTrips = 0) {
  const prisma = memPrisma();
  const wallet = { credit: jest.fn(async () => ({})) };
  const params = { money: jest.fn(async (key: string) => (key === 'REFERRAL_REWARD_REFERRER' ? 2 : 1)) };
  const svc = new ReferralsService(prisma, wallet as any, params as any, { get: () => undefined } as any);
  (global as any).fetch = jest.fn(async () => ({ ok: true, json: async () => ({ total: completedTrips }) }));
  return { prisma, wallet, svc };
}

describe('ReferralsService', () => {
  it('normalizes codes typed with spaces, dashes or lowercase', () => {
    expect(normalizeReferralCode(' ab-c d23 ')).toBe('ABCD23');
  });

  it('a friend redeems a code and both are credited once on the first completed trip', async () => {
    const { prisma, wallet, svc } = setup(0);
    const code = await svc.codeFor(ANA);
    expect(await svc.codeFor(ANA)).toBe(code); // stable
    const res = await svc.redeem(LUIS, code.toLowerCase(), 'Bearer t');
    expect(res.ok).toBe(true);
    await svc.onTripCompleted(LUIS, 'booking:b1');
    await svc.onTripCompleted(LUIS, 'booking:b1'); // redelivery
    await svc.onTripCompleted(LUIS, 'ride:r2'); // later trip
    expect(wallet.credit).toHaveBeenCalledTimes(2);
    expect(wallet.credit).toHaveBeenCalledWith(expect.objectContaining({ userId: LUIS, amount: 1, type: 'REFERRAL_CREDIT' }));
    expect(wallet.credit).toHaveBeenCalledWith(expect.objectContaining({ userId: ANA, amount: 2, type: 'REFERRAL_CREDIT' }));
    expect(prisma.referrals[0]).toMatchObject({ status: 'REWARDED', rewardRef: 'booking:b1' });
    const mine = await svc.mine(ANA);
    expect(mine).toMatchObject({ invitedCount: 1, rewardedCount: 1, earned: 2 });
  });

  it('rejects own code, a second code and passengers who already travelled', async () => {
    const { svc } = setup(0);
    const anaCode = await svc.codeFor(ANA);
    await expect(svc.redeem(ANA, anaCode, 'Bearer t')).rejects.toMatchObject({ response: { type: 'REFERRAL_SELF' } });
    await svc.redeem(LUIS, anaCode, 'Bearer t');
    await expect(svc.redeem(LUIS, anaCode, 'Bearer t')).rejects.toMatchObject({ response: { type: 'REFERRAL_ALREADY_USED' } });
    const luisCode = await svc.codeFor(LUIS);
    await expect(svc.redeem(ANA, luisCode, 'Bearer t')).rejects.toMatchObject({ response: { type: 'REFERRAL_SELF' } });
    await expect(svc.redeem(ANA, 'ZZZZZZ', 'Bearer t')).rejects.toMatchObject({ response: { type: 'REFERRAL_CODE_NOT_FOUND' } });

    const old = setup(3);
    const code = await old.svc.codeFor(ANA);
    await expect(old.svc.redeem(LUIS, code, 'Bearer t')).rejects.toMatchObject({ response: { type: 'REFERRAL_NOT_NEW_USER' } });
  });

  it('trips of passengers without a referral grant nothing', async () => {
    const { wallet, svc } = setup(0);
    await svc.onTripCompleted(LUIS, 'booking:b1');
    expect(wallet.credit).not.toHaveBeenCalled();
  });
});

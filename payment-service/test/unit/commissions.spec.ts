import { CommissionsService } from '../../src/modules/earnings/commissions.module';

const DRIVER = '11111111-1111-4111-8111-111111111111';

describe('CommissionsService', () => {
  const setup = (available: number, pending: number) => {
    const prisma = {
      commissionPayment: { create: jest.fn(async () => ({})), findMany: jest.fn(async () => []) },
      driverEarning: { findMany: jest.fn(async () => []) },
    };
    const earnings = {
      getBalance: jest.fn(async () => ({ available, pending, totalEarned: 0, currency: 'USD' })),
      record: jest.fn(async () => true),
    };
    return { prisma, earnings, svc: new CommissionsService(prisma as never, earnings as never) };
  };

  it('debt = what the driver owes after cash rides (negative balance)', async () => {
    expect(await setup(0, -3.456).svc.debtOf(DRIVER)).toBe(3.46);
    expect(await setup(2, -1).svc.debtOf(DRIVER)).toBe(0); // card rides cover it
  });

  it('a payment is stored and credited to the ledger (not an earning)', async () => {
    const { prisma, earnings, svc } = setup(0, -10);
    await svc.recordPayment(DRIVER, { amount: 10, method: 'TRANSFER', reference: ' 123 ' }, 'admin-1');
    expect(prisma.commissionPayment.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ driverId: DRIVER, amount: 10, method: 'TRANSFER', reference: '123', recordedBy: 'admin-1' }),
    });
    expect(earnings.record).toHaveBeenCalledWith(
      expect.objectContaining({ driverId: DRIVER, type: 'COMMISSION_PAYMENT', driverAmount: 10, platformAmount: 0 }),
    );
  });
});

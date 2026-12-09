import { TipsService } from '../../src/modules/earnings/tips.module';

describe('TipsService.onRatingCreated', () => {
  const setup = (created = true) => {
    const earnings = { record: jest.fn().mockResolvedValue(created) };
    const prisma = { outboxEvent: { create: jest.fn().mockResolvedValue({}) } };
    const svc = new TipsService(prisma as never, earnings as never);
    return { svc, earnings, prisma };
  };
  const base = {
    ratingId: 'r-1',
    bookingId: '11111111-1111-4111-8111-111111111111',
    toUserId: '22222222-2222-4222-8222-222222222222',
    roleRated: 'DRIVER',
  };

  it('records the tip for the driver without touching the balance and notifies', async () => {
    const { svc, earnings, prisma } = setup();
    await svc.onRatingCreated({ ...base, tipAmount: '2.5' });
    expect(earnings.record).toHaveBeenCalledWith(
      expect.objectContaining({
        driverId: base.toUserId,
        type: 'TIP',
        tipAmount: 2.5,
        driverAmount: 0,
        platformAmount: 0,
      }),
    );
    expect(prisma.outboxEvent.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ eventType: 'driver.tip_received' }) }),
    );
  });

  it('same rating → same ledger id (idempotent)', async () => {
    const { svc, earnings } = setup();
    await svc.onRatingCreated({ ...base, tipAmount: 1 });
    await svc.onRatingCreated({ ...base, tipAmount: 1 });
    const [a, b] = earnings.record.mock.calls.map((c) => c[0].sourceId);
    expect(a).toBe(b);
  });

  it('ignores no tip, passenger ratings and absurd amounts', async () => {
    const { svc, earnings } = setup();
    await svc.onRatingCreated({ ...base, tipAmount: 0 });
    await svc.onRatingCreated({ ...base, roleRated: 'PASSENGER', tipAmount: 2 });
    await svc.onRatingCreated({ ...base, tipAmount: 5000 });
    expect(earnings.record).not.toHaveBeenCalled();
  });

  it('a redelivered event does not notify twice', async () => {
    const { svc, prisma } = setup(false);
    await svc.onRatingCreated({ ...base, tipAmount: 3 });
    expect(prisma.outboxEvent.create).not.toHaveBeenCalled();
  });
});

import {
  addMonths,
  computeAccess,
  currentPeriod,
  DEFAULT_BLOCK_MESSAGES,
  nextUnpaidPeriod,
  periodLabel,
} from '../../src/modules/drivers/subscription.policy';

// 2026-12-01 03:00 UTC is still 2026-11-30 22:00 in Quito (UTC-5).
const NOV_30_NIGHT_QUITO = new Date('2026-12-01T03:00:00Z');
const NOV_18 = new Date('2026-11-18T15:00:00Z');

describe('subscription.policy', () => {
  it('uses the Quito calendar month', () => {
    expect(currentPeriod(NOV_30_NIGHT_QUITO)).toBe('2026-11');
    expect(currentPeriod(new Date('2026-12-01T05:00:00Z'))).toBe('2026-12');
  });

  it('adds months across years and labels them in Spanish', () => {
    expect(addMonths('2026-11', 1)).toBe('2026-12');
    expect(addMonths('2026-12', 1)).toBe('2027-01');
    expect(addMonths('2026-11', 14)).toBe('2028-01');
    expect(periodLabel('2026-11')).toBe('noviembre 2026');
  });

  it('a new payment covers the current month, or the month after the last paid one', () => {
    expect(nextUnpaidPeriod(null, NOV_18)).toBe('2026-11');
    expect(nextUnpaidPeriod('2026-08', NOV_18)).toBe('2026-11');
    expect(nextUnpaidPeriod('2026-11', NOV_18)).toBe('2026-12');
  });

  it('enables the app only with the current month paid and no block', () => {
    expect(computeAccess({ subscriptionPaidThrough: '2026-11' }, 25, NOV_18)).toEqual({ enabled: true, reason: null, message: null });
    const unpaid = computeAccess({ subscriptionPaidThrough: '2026-10' }, 25, NOV_18);
    expect(unpaid.enabled).toBe(false);
    expect(unpaid.reason).toBe('SUBSCRIPTION_UNPAID');
    expect(unpaid.message).toContain('$25.00 de noviembre 2026');
  });

  it('a block wins over a paid subscription and shows its message (or the default one)', () => {
    expect(
      computeAccess({ subscriptionPaidThrough: '2026-12', blockReason: 'PAYMENT_PENDING', blockMessage: 'Debes 2 meses.' }, 25, NOV_18),
    ).toEqual({ enabled: false, reason: 'PAYMENT_PENDING', message: 'Debes 2 meses.' });
    expect(computeAccess({ subscriptionPaidThrough: '2026-12', blockReason: 'ADMINISTRATIVE' }, 25, NOV_18).message).toBe(
      DEFAULT_BLOCK_MESSAGES.ADMINISTRATIVE,
    );
  });
});

import { computeAccess } from '../../src/modules/drivers/subscription.policy';

describe('computeAccess — promotion bonus days', () => {
  const now = new Date('2026-11-24T15:00:00Z');

  it('unpaid month but bonus days running → enabled', () => {
    const access = computeAccess(
      { subscriptionPaidThrough: '2026-10', subscriptionBonusUntil: new Date('2026-11-29T00:00:00Z') },
      25,
      now,
    );
    expect(access.enabled).toBe(true);
  });

  it('bonus expired and month unpaid → SUBSCRIPTION_UNPAID', () => {
    const access = computeAccess(
      { subscriptionPaidThrough: '2026-10', subscriptionBonusUntil: new Date('2026-11-20T00:00:00Z') },
      25,
      now,
    );
    expect(access).toMatchObject({ enabled: false, reason: 'SUBSCRIPTION_UNPAID' });
  });

  it('an administrative block wins over bonus days', () => {
    const access = computeAccess(
      { subscriptionBonusUntil: new Date('2026-12-30T00:00:00Z'), blockReason: 'ADMINISTRATIVE' },
      25,
      now,
    );
    expect(access).toMatchObject({ enabled: false, reason: 'ADMINISTRATIVE' });
  });
});

describe('computeAccess — billing mode (subscription OR commission, not both)', () => {
  const unpaid = { subscriptionPaidThrough: '2020-01', subscriptionBonusUntil: null, blockReason: null, blockMessage: null };

  it('a SUBSCRIPTION driver with the month unpaid is disabled', () => {
    expect(computeAccess(unpaid, 25, new Date('2026-12-02T12:00:00Z'), 'SUBSCRIPTION')).toMatchObject({
      enabled: false,
      reason: 'SUBSCRIPTION_UNPAID',
    });
  });

  it('a COMMISSION driver pays no monthly fee: enabled without payments', () => {
    expect(computeAccess(unpaid, 25, new Date('2026-12-02T12:00:00Z'), 'COMMISSION')).toEqual({
      enabled: true,
      reason: null,
      message: null,
    });
  });

  it('an administrative block applies in both modes', () => {
    const blocked = { ...unpaid, blockReason: 'ADMINISTRATIVE', blockMessage: 'Contrato pendiente' };
    expect(computeAccess(blocked, 25, new Date(), 'COMMISSION')).toMatchObject({ enabled: false, message: 'Contrato pendiente' });
  });
});

describe('SubscriptionService.accessWithDebt — commission debt limit', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { SubscriptionService } = require('../../src/modules/drivers/subscription.service');
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });
  const make = (debt: number | null, max = '20') => {
    global.fetch = jest.fn(async () =>
      debt === null ? { ok: false } : { ok: true, json: async () => ({ debt }) },
    ) as never;
    const config = { get: (k: string) => ({ DRIVER_MONTHLY_FEE: 25, PAYMENT_SERVICE_URL: 'http://pay', INTERNAL_API_KEY: 'k' })[k] };
    const catalog = { systemParameter: jest.fn(async (k: string) => (k === 'DRIVER_MAX_COMMISSION_DEBT' ? max : 'Banco X')) };
    return new SubscriptionService({} as never, config as never, catalog as never);
  };
  const driver = { id: 'd1', subscriptionPaidThrough: null, billingMode: 'COMMISSION' };

  it('blocks a COMMISSION driver over the limit, with the amount and how to pay', async () => {
    const a = await make(25.5).accessWithDebt(driver);
    expect(a).toMatchObject({ enabled: false, reason: 'COMMISSION_DEBT' });
    expect(a.message).toContain('$25.50');
    expect(a.message).toContain('Banco X');
  });

  it('allows a debt within the limit, and never blocks when payment-service is down', async () => {
    expect((await make(19.99).accessWithDebt(driver)).enabled).toBe(true);
    expect((await make(null).accessWithDebt(driver)).enabled).toBe(true);
  });

  it('SUBSCRIPTION drivers are not checked against commission debt', async () => {
    const svc = make(500);
    const a = await svc.accessWithDebt({ ...driver, billingMode: 'SUBSCRIPTION', subscriptionPaidThrough: '2099-12' });
    expect(a.enabled).toBe(true);
    expect(global.fetch).not.toHaveBeenCalled();
  });
});

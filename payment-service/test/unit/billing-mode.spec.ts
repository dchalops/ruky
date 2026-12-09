import { EarningsService } from '../../src/modules/earnings/earnings.service';

const DRIVER = '11111111-1111-4111-8111-111111111111';

describe('EarningsService.driverPctFor — subscription OR commission', () => {
  const prisma = {
    driverCommissionOverride: { findFirst: jest.fn(async () => null) },
    feeConfig: { findFirst: jest.fn(async () => ({ driverPct: '0.8' })) },
  };
  const config = { get: (k: string) => ({ USER_SERVICE_URL: 'http://user', INTERNAL_API_KEY: 'k' })[k] };
  const realFetch = global.fetch;

  afterEach(() => {
    global.fetch = realFetch;
  });

  const withMode = (mode: string | null, ok = true) => {
    global.fetch = jest.fn(async () => ({ ok, json: async () => ({ mode }) })) as never;
    return new EarningsService(prisma as never, config as never);
  };

  it('a SUBSCRIPTION driver keeps the whole fare (no commission)', async () => {
    expect(await withMode('SUBSCRIPTION').driverPctFor(undefined, undefined, DRIVER)).toBe(1);
  });

  it('a COMMISSION driver gets the configured share', async () => {
    expect(await withMode('COMMISSION').driverPctFor(undefined, undefined, DRIVER)).toBe(0.8);
  });

  it('user-service down: the commission is charged as before', async () => {
    expect(await withMode(null, false).driverPctFor(undefined, undefined, DRIVER)).toBe(0.8);
  });

  it('caches the mode per driver', async () => {
    const svc = withMode('SUBSCRIPTION');
    await svc.driverPctFor(undefined, undefined, DRIVER);
    await svc.driverPctFor(undefined, undefined, DRIVER);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });
});

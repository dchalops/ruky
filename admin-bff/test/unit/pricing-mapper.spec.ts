import {
  CatalogPricingRule,
  DEFAULT_OCCUPANCY,
  DEFAULT_PEAK,
  fromPrivatePricing,
  fromRoutePricing,
  toPrivatePricing,
  toRoutePricing,
} from '../../src/modules/pricing/pricing.mapper';

const rule = (over: Partial<CatalogPricingRule> = {}): CatalogPricingRule => ({
  id: 'r1',
  ruleKey: 'route_x',
  name: 'Tarifa',
  baseFare: '1.00',
  perKmRate: '0.3000',
  perMinuteRate: '0',
  minimumFare: '1.50',
  version: 2,
  status: 'ACTIVE',
  validFrom: '2026-11-18T00:00:00Z',
  validTo: null,
  categoryId: null,
  createdAt: '2026-11-18T00:00:00Z',
  mode: 'SHARED',
  routeId: 'route-1',
  perStopFee: '0.15',
  holidayMultiplier: '1.30',
  peakHours: [{ start: '06:30', end: '08:30', multiplier: 1.4 }],
  platformPct: null,
  ...over,
});

describe('pricing mapper', () => {
  it('maps a shared rule to admin-web PricingRule with numbers', () => {
    expect(toRoutePricing(rule())).toMatchObject({
      id: 'r1',
      routeId: 'route-1',
      version: 2,
      baseFare: 1,
      perKmFee: 0.3,
      peakHoursStart: '06:30',
      peakHoursEnd: '08:30',
      peakMultiplier: 1.4,
      holidayMultiplier: 1.3,
      status: 'ACTIVE',
      // no stored occupancy multipliers → the defaults pricing-service applies
      multiplier1Pax: DEFAULT_OCCUPANCY['1'],
      multiplier4Pax: DEFAULT_OCCUPANCY['4'],
    });
    expect(
      toRoutePricing(rule({ occupancyMultipliers: { '1': 1, '2': '0.85', '3': 0.75, '4': 0.65 } })),
    ).toMatchObject({ multiplier1Pax: 1, multiplier2Pax: 0.85, multiplier3Pax: 0.75, multiplier4Pax: 0.65 });
  });

  it('round-trips occupancy multipliers and keeps the hidden peak windows', () => {
    const current = rule({
      occupancyMultipliers: { '1': 1.9, '2': 1.4, '3': 1.1, '4': 1 },
      peakHours: [
        { start: '07:00', end: '09:00', multiplier: 1.25 },
        { start: '17:00', end: '19:00', multiplier: 1.3 },
      ],
    });
    const fields = fromRoutePricing(
      {
        baseFare: 1,
        perKmFee: 0.3,
        multiplier1Pax: 1,
        multiplier2Pax: 0.85,
        peakHoursStart: '06:30',
        peakHoursEnd: '08:30',
        peakMultiplier: 1.4,
      },
      current,
    );
    expect(fields.occupancyMultipliers).toEqual({ '1': 1, '2': 0.85, '3': 1.1, '4': 1 });
    expect(fields.peakHours).toEqual([
      { start: '06:30', end: '08:30', multiplier: 1.4 },
      { start: '17:00', end: '19:00', multiplier: 1.3 },
    ]);
    // NULL peak hours on the current rule = default windows: the evening one is kept
    expect(
      fromRoutePricing({ baseFare: 1, perKmFee: 0.3, peakHoursStart: '06:00', peakHoursEnd: '08:00' }, rule({ peakHours: null })).peakHours,
    ).toEqual([
      { start: '06:00', end: '08:00', multiplier: 1 },
      { start: '17:00', end: '19:00', multiplier: 1.25 },
    ]);
    // saved values come back in the form
    const back = toRoutePricing(rule({ ...(fields as object), perKmRate: '0.3' } as Partial<typeof current>));
    expect(back).toMatchObject({ multiplier1Pax: 1, multiplier2Pax: 0.85, multiplier3Pax: 1.1, peakHoursStart: '06:30', peakMultiplier: 1.4 });
  });

  it('shows default peak windows when the rule has none and HISTORICAL as ARCHIVED', () => {
    const mapped = toRoutePricing(rule({ peakHours: null, status: 'HISTORICAL' }));
    expect(mapped.peakHoursStart).toBe(DEFAULT_PEAK.start);
    expect(mapped.status).toBe('ARCHIVED');
    expect(toRoutePricing(rule({ peakHours: [] })).peakMultiplier).toBe(1);
  });

  it('maps the route form to catalog fields, peak only when both ends are set', () => {
    expect(fromRoutePricing({ baseFare: 1.2, perKmFee: 0.25, holidayMultiplier: 1.5 })).toEqual({
      baseFare: 1.2,
      perKmRate: 0.25,
      holidayMultiplier: 1.5,
    });
    expect(
      fromRoutePricing({ baseFare: 1, perKmFee: 0.2, peakHoursStart: '17:00', peakHoursEnd: '19:00', peakMultiplier: 1.2 }),
    ).toMatchObject({ peakHours: [{ start: '17:00', end: '19:00', multiplier: 1.2 }] });
  });

  it('maps private rules with category names and percent platform fee', () => {
    const names = new Map([['cat-1', 'Privado Estándar']]);
    const mapped = toPrivatePricing(
      rule({ mode: 'PRIVATE', categoryId: 'cat-1', perMinuteRate: '0.10', minimumFare: '2.50', platformPct: '0.1800' }),
      names,
      0.15,
    );
    expect(mapped).toMatchObject({
      categoryName: 'Privado Estándar',
      perMinRate: 0.1,
      minFare: 2.5,
      platformFeePercent: 18,
      // columns absent → neutral values
      categoryMultiplier: 1,
      nightSurchargePercent: 0,
      airportFee: 0,
    });
    expect(
      toPrivatePricing(
        rule({ mode: 'PRIVATE', categoryId: 'cat-1', categoryMultiplier: '1.50', nightSurchargePct: '0.2500', airportFee: '2.00' }),
        names,
        0.15,
      ),
    ).toMatchObject({ categoryMultiplier: 1.5, nightSurchargePercent: 25, airportFee: 2 });
    expect(toPrivatePricing(rule({ mode: 'PRIVATE' }), names, 0.15)).toMatchObject({
      categoryName: 'General (todas)',
      platformFeePercent: 15,
    });
  });

  it('converts the private form percent back to a fraction', () => {
    expect(
      fromPrivatePricing({ categoryId: 'c', baseFare: 1.5, perKmRate: 0.4, perMinRate: 0.1, minFare: 2.5, platformFeePercent: 17.5 }),
    ).toEqual({ baseFare: 1.5, perKmRate: 0.4, perMinuteRate: 0.1, minimumFare: 2.5, platformPct: 0.175 });
    expect(
      fromPrivatePricing({
        categoryId: 'c',
        baseFare: 1.5,
        perKmRate: 0.4,
        perMinRate: 0.1,
        minFare: 2.5,
        categoryMultiplier: 1.3,
        nightSurchargePercent: 25,
        airportFee: 2,
        platformFeePercent: 20,
      }),
    ).toEqual({
      baseFare: 1.5,
      perKmRate: 0.4,
      perMinuteRate: 0.1,
      minimumFare: 2.5,
      platformPct: 0.2,
      categoryMultiplier: 1.3,
      nightSurchargePct: 0.25,
      airportFee: 2,
    });
  });
});

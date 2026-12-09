import { Test, TestingModule } from '@nestjs/testing';
import { HttpException } from '@nestjs/common';
import { PricingMode, PricingRuleStatus, Prisma } from '@prisma/client';
import {
  InternalService,
  serviceDayBounds,
  surgeWindowAt,
  parseAirportZones,
  occupancyMultipliersOf,
  DEFAULT_AIRPORT_ZONES,
} from '../../src/modules/internal/internal.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { PostgisService } from '../../src/infrastructure/postgis/postgis.service';

const ROUTE_ID = '11111111-1111-4111-8111-111111111111';
const CATEGORY_ID = '22222222-2222-4222-8222-222222222222';

function rule(overrides: Record<string, unknown>) {
  return {
    id: 'rule',
    ruleKey: 'k',
    name: 'n',
    description: null,
    baseFare: new Prisma.Decimal('1.00'),
    perKmRate: new Prisma.Decimal('0.30'),
    perMinuteRate: new Prisma.Decimal('0'),
    minimumFare: new Prisma.Decimal('1.50'),
    currency: 'USD',
    version: 1,
    status: PricingRuleStatus.ACTIVE,
    validFrom: new Date('2026-01-01T00:00:00Z'),
    validTo: null,
    categoryId: null,
    createdAt: new Date(),
    mode: PricingMode.SHARED,
    routeId: null,
    perStopFee: new Prisma.Decimal('0.15'),
    holidayMultiplier: new Prisma.Decimal('1.30'),
    peakHours: null,
    platformPct: null,
    occupancyMultipliers: null,
    categoryMultiplier: new Prisma.Decimal('1.00'),
    nightSurchargePct: new Prisma.Decimal('0'),
    airportFee: new Prisma.Decimal('0'),
    ...overrides,
  };
}

describe('InternalService', () => {
  let service: InternalService;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: Record<string, any>;

  beforeEach(async () => {
    prisma = {
      route: { findUnique: jest.fn() },
      pricingRule: { findMany: jest.fn() },
      systemParameter: { findUnique: jest.fn() },
      schedule: { findFirst: jest.fn() },
      vehicle: { findMany: jest.fn() },
      serviceCategory: { findUnique: jest.fn() },
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        InternalService,
        { provide: PrismaService, useValue: prisma },
        { provide: PostgisService, useValue: { query: jest.fn() } },
      ],
    }).compile();
    service = module.get(InternalService);
  });

  describe('getSharedPricingRule', () => {
    beforeEach(() => {
      prisma['route'].findUnique.mockResolvedValue({ id: ROUTE_ID, status: 'ACTIVE', categoryId: CATEGORY_ID });
      prisma['systemParameter'].findUnique.mockResolvedValue({ key: 'platform_fee_percentage', value: '15' });
    });

    it('prefers route > category > global and maps the contract', async () => {
      prisma['pricingRule'].findMany.mockResolvedValue([
        rule({ id: 'global' }),
        rule({ id: 'category', categoryId: CATEGORY_ID }),
        rule({ id: 'route', routeId: ROUTE_ID, baseFare: new Prisma.Decimal('2.00'), platformPct: new Prisma.Decimal('0.2') }),
      ]);

      const r = await service.getSharedPricingRule(ROUTE_ID, '2026-11-18');

      expect(r).toMatchObject({
        id: 'route',
        scope: 'ROUTE',
        routeId: ROUTE_ID,
        baseFare: '2',
        perKm: '0.3',
        perStop: '0.15',
        minFare: '1.5',
        holidayMultiplier: '1.3',
        platformPct: '0.2',
        validTo: null,
      });
      // validity window and scope are both enforced
      const where = prisma['pricingRule'].findMany.mock.calls[0][0].where;
      expect(where.AND).toHaveLength(2);
      expect(where.AND[0].OR).toEqual([{ validTo: null }, { validTo: { gte: new Date('2026-11-18T05:00:00.000Z') } }]);
      expect(where.AND[1].OR).toHaveLength(3);
      // NULL peak hours → default windows, multipliers as strings
      expect(r.peakHours).toEqual([
        { start: '07:00', end: '09:00', multiplier: '1.25' },
        { start: '17:00', end: '19:00', multiplier: '1.25' },
      ]);
      // NULL occupancy multipliers → defaults
      expect(r.occupancyMultipliers).toEqual({ '1': '2', '2': '1.5', '3': '1.2', '4': '1' });
    });

    it('exposes the rule occupancy multipliers set from admin', async () => {
      prisma['pricingRule'].findMany.mockResolvedValue([
        rule({ id: 'route', routeId: ROUTE_ID, occupancyMultipliers: { '1': 1, '2': 0.85, '3': 0.75, '4': 0.65 } }),
      ]);
      const r = await service.getSharedPricingRule(ROUTE_ID, '2026-11-18');
      expect(r.occupancyMultipliers).toEqual({ '1': '1', '2': '0.85', '3': '0.75', '4': '0.65' });
    });

    it('falls back to platform_fee_percentage and keeps explicit empty peak hours', async () => {
      prisma['pricingRule'].findMany.mockResolvedValue([rule({ id: 'global', peakHours: [] })]);

      const r = await service.getSharedPricingRule(ROUTE_ID, '2026-11-18');

      expect(r.scope).toBe('GLOBAL');
      expect(r.platformPct).toBe('0.15');
      expect(r.peakHours).toEqual([]);
    });

    it('404 when no rule applies', async () => {
      prisma['pricingRule'].findMany.mockResolvedValue([]);
      await expect(service.getSharedPricingRule(ROUTE_ID, '2026-11-18')).rejects.toBeInstanceOf(HttpException);
    });

    it('404 for a non-active route', async () => {
      prisma['route'].findUnique.mockResolvedValue({ id: ROUTE_ID, status: 'DRAFT', categoryId: null });
      await expect(service.getSharedPricingRule(ROUTE_ID, '2026-11-18')).rejects.toMatchObject({ status: 404 });
      expect(prisma['pricingRule'].findMany).not.toHaveBeenCalled();
    });
  });

  describe('findAvailableVehicle', () => {
    const q = { routeId: ROUTE_ID, scheduleId: '33333333-3333-4333-8333-333333333333', date: '2026-11-18' };

    beforeEach(() => {
      prisma['route'].findUnique.mockResolvedValue({ id: ROUTE_ID, status: 'ACTIVE', categoryId: CATEGORY_ID });
      prisma['schedule'].findFirst.mockResolvedValue({ id: q.scheduleId, departureTime: '08:00', capacity: 4 });
    });

    it('prefers a vehicle of the route category; seats come from the unit, not the schedule', async () => {
      prisma['vehicle'].findMany.mockResolvedValue([
        { id: 'v-generic', driverId: 'd1', capacity: 6, categoryId: null, plate: 'A' },
        { id: 'v-cat', driverId: 'd2', capacity: 6, categoryId: CATEGORY_ID, plate: 'B' },
      ]);

      const r = await service.findAvailableVehicle({ ...q, excludeDriverIds: ['d9'] });

      expect(r).toMatchObject({ vehicleId: 'v-cat', driverId: 'd2', capacity: 6, vehicleCapacity: 6 });
      expect(r.departureAt).toBe('2026-11-18T13:00:00.000Z');
      const where = prisma['vehicle'].findMany.mock.calls[0][0].where;
      expect(where.AND).toEqual(expect.arrayContaining([{ driverId: { notIn: ['d9'] } }]));
    });

    it('404 when the schedule does not operate that day', async () => {
      prisma['schedule'].findFirst.mockResolvedValue(null);
      await expect(service.findAvailableVehicle(q)).rejects.toMatchObject({ status: 404 });
    });

    it('404 when no vehicle is eligible', async () => {
      prisma['vehicle'].findMany.mockResolvedValue([]);
      await expect(service.findAvailableVehicle(q)).rejects.toMatchObject({ status: 404 });
    });
  });
});

describe('InternalService.getPrivatePricingRule', () => {
  it('404 for an unknown category, category rule preferred over global', async () => {
    const prisma: Record<string, any> = {
      serviceCategory: { findUnique: jest.fn().mockResolvedValue(null) },
      pricingRule: { findMany: jest.fn() },
      systemParameter: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const svc = new InternalService(prisma as never, {} as never);
    await expect(svc.getPrivatePricingRule(CATEGORY_ID, '2026-11-18')).rejects.toMatchObject({ status: 404 });

    prisma.serviceCategory.findUnique.mockResolvedValue({ id: CATEGORY_ID, active: true });
    prisma.pricingRule.findMany.mockResolvedValue([
      rule({ id: 'global', mode: 'PRIVATE', perMinuteRate: new Prisma.Decimal('0.1') }),
      rule({ id: 'cat', mode: 'PRIVATE', categoryId: CATEGORY_ID, perMinuteRate: new Prisma.Decimal('0.12') }),
    ]);
    const r = await svc.getPrivatePricingRule(CATEGORY_ID, '2026-11-18');
    expect(r).toMatchObject({
      id: 'cat',
      perMin: '0.12',
      surgeCap: '3.00',
      platformPct: null,
      categoryMultiplier: '1',
      nightSurchargePct: '0',
      airportFee: '0',
      airportZones: DEFAULT_AIRPORT_ZONES,
    });
  });

  it('exposes category multiplier, night surcharge, airport fee and AIRPORT_ZONES', async () => {
    const airports = [{ name: 'Aeropuerto X', lat: -0.1, lng: -78.3, radiusKm: 3 }];
    const prisma: Record<string, any> = {
      serviceCategory: { findUnique: jest.fn().mockResolvedValue({ id: CATEGORY_ID, active: true }) },
      pricingRule: {
        findMany: jest.fn().mockResolvedValue([
          rule({
            id: 'cat',
            mode: 'PRIVATE',
            categoryId: CATEGORY_ID,
            categoryMultiplier: new Prisma.Decimal('1.5'),
            nightSurchargePct: new Prisma.Decimal('0.25'),
            airportFee: new Prisma.Decimal('2.00'),
          }),
        ]),
      },
      systemParameter: {
        findUnique: jest.fn(({ where }: { where: { key: string } }) =>
          Promise.resolve(where.key === 'AIRPORT_ZONES' ? { key: 'AIRPORT_ZONES', value: JSON.stringify(airports) } : null),
        ),
      },
    };
    const svc = new InternalService(prisma as never, {} as never);
    const r = await svc.getPrivatePricingRule(CATEGORY_ID, '2026-11-18');
    expect(r).toMatchObject({
      categoryMultiplier: '1.5',
      nightSurchargePct: '0.25',
      airportFee: '2',
      airportZones: airports,
    });
  });
});

describe('parseAirportZones', () => {
  it('defaults when unset or unparseable, skips invalid entries', () => {
    expect(parseAirportZones(null)).toEqual(DEFAULT_AIRPORT_ZONES);
    expect(parseAirportZones('no-json')).toEqual(DEFAULT_AIRPORT_ZONES);
    expect(parseAirportZones('[]')).toEqual([]);
    expect(
      parseAirportZones('[{"name":"A","lat":-0.1,"lng":-78.3,"radiusKm":2},{"name":"B","lat":"x","lng":1,"radiusKm":1}]'),
    ).toEqual([{ name: 'A', lat: -0.1, lng: -78.3, radiusKm: 2 }]);
  });
});

describe('occupancyMultipliersOf', () => {
  it('merges stored values over the defaults', () => {
    expect(occupancyMultipliersOf({ '1': 1.8, '4': 0.9 })).toEqual({ '1': '1.8', '2': '1.5', '3': '1.2', '4': '0.9' });
    expect(occupancyMultipliersOf([])).toEqual({ '1': '2', '2': '1.5', '3': '1.2', '4': '1' });
  });
});

describe('serviceDayBounds', () => {
  it('maps a Quito calendar day to UTC instants', () => {
    const { start, end } = serviceDayBounds('2026-11-18');
    expect(start.toISOString()).toBe('2026-11-18T05:00:00.000Z');
    expect(end.toISOString()).toBe('2026-11-19T05:00:00.000Z');
  });
});

describe('surgeWindowAt', () => {
  // 2026-11-18 is a Wednesday
  it('same-day window', () => {
    const at = new Date('2026-11-18T13:30:00Z'); // 08:30 Quito
    const w = surgeWindowAt(at, '07:00', '09:00', ['WEDNESDAY']);
    expect(w.active).toBe(true);
    expect(w.expiresAt!.toISOString()).toBe('2026-11-18T14:00:00.000Z');
    expect(surgeWindowAt(at, '07:00', '09:00', ['MONDAY']).active).toBe(false);
    expect(surgeWindowAt(at, '09:00', '10:00', ['WEDNESDAY']).active).toBe(false);
  });

  it('overnight window started the previous day', () => {
    const at = new Date('2026-11-18T06:00:00Z'); // 01:00 Quito Wednesday
    const w = surgeWindowAt(at, '22:00', '02:00', ['TUESDAY']);
    expect(w.active).toBe(true);
    expect(w.expiresAt!.toISOString()).toBe('2026-11-18T07:00:00.000Z');
  });

  it('overnight window starting today', () => {
    const at = new Date('2026-11-19T04:00:00Z'); // 23:00 Quito Wednesday
    const w = surgeWindowAt(at, '22:00', '02:00', ['WEDNESDAY']);
    expect(w.active).toBe(true);
    expect(w.expiresAt!.toISOString()).toBe('2026-11-19T07:00:00.000Z');
  });
});

import { Test, TestingModule } from '@nestjs/testing';
import { PricingRulesService } from '../../src/modules/pricing-rules/pricing-rules.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { RabbitMQService } from '../../src/infrastructure/rabbitmq/rabbitmq.service';
import { PricingRuleStatus } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';

describe('PricingRulesService', () => {
  let service: PricingRulesService;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: Record<string, any>;
  let rabbitmq: jest.Mocked<RabbitMQService>;

  const mockRule = {
    id: 'rule-1',
    ruleKey: 'express_standard',
    name: 'Express Estándar',
    description: null,
    baseFare: new Decimal('1.50'),
    perKmRate: new Decimal('0.35'),
    perMinuteRate: new Decimal('0.10'),
    minimumFare: new Decimal('2.00'),
    currency: 'USD',
    version: 1,
    status: PricingRuleStatus.ACTIVE,
    validFrom: new Date(),
    validTo: null,
    categoryId: null,
    createdAt: new Date(),
  };

  beforeEach(async () => {
    prisma = {
      pricingRule: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        count: jest.fn(),
        aggregate: jest.fn(),
      },
      $transaction: jest.fn((arr: unknown[]) => Promise.all(arr)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PricingRulesService,
        { provide: PrismaService, useValue: prisma },
        { provide: RabbitMQService, useValue: { publish: jest.fn() } },
      ],
    }).compile();

    service = module.get(PricingRulesService);
    rabbitmq = module.get(RabbitMQService);
  });

  describe('create', () => {
    it('should create first version of a pricing rule', async () => {
      prisma['pricingRule']['updateMany'].mockResolvedValue({ count: 0 });
      prisma['pricingRule']['aggregate'].mockResolvedValue({ _max: { version: null } });
      prisma['pricingRule']['create'].mockResolvedValue({ ...mockRule, version: 1 });

      const result = await service.create({
        ruleKey: 'express_standard',
        name: 'Express Estándar',
        baseFare: 1.50,
        perKmRate: 0.35,
        perMinuteRate: 0.10,
        minimumFare: 2.00,
      });

      expect(result.version).toBe(1);
      expect(rabbitmq.publish).toHaveBeenCalledWith(
        'pricing-rule.updated',
        expect.objectContaining({ ruleKey: 'express_standard' }),
      );
    });
  });

  describe('update (versioning)', () => {
    it('should create new version and mark old as HISTORICAL', async () => {
      prisma['pricingRule']['findUnique'].mockResolvedValue(mockRule);
      prisma['pricingRule']['update'].mockResolvedValue({
        ...mockRule,
        status: PricingRuleStatus.HISTORICAL,
      });
      prisma['pricingRule']['aggregate'].mockResolvedValue({ _max: { version: 1 } });
      prisma['pricingRule']['create'].mockResolvedValue({
        ...mockRule,
        id: 'rule-2',
        version: 2,
        baseFare: new Decimal('2.00'),
      });

      const result = await service.update('rule-1', { baseFare: 2.00 });

      expect(result.version).toBe(2);
      expect(prisma['pricingRule']['update']).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'rule-1' },
          data: expect.objectContaining({ status: PricingRuleStatus.HISTORICAL }),
        }),
      );
    });

    it('persists the admin-form fields on create and carries them to new versions', async () => {
      prisma['pricingRule']['updateMany'].mockResolvedValue({ count: 0 });
      prisma['pricingRule']['aggregate'].mockResolvedValue({ _max: { version: null } });
      prisma['pricingRule']['create'].mockImplementation(({ data }: { data: object }) => Promise.resolve({ ...mockRule, ...data }));

      await service.create({
        ruleKey: 'private_x',
        name: 'Privado X',
        baseFare: 1.5,
        perKmRate: 0.4,
        perMinuteRate: 0.1,
        minimumFare: 2.5,
        categoryMultiplier: 1.3,
        nightSurchargePct: 0.25,
        airportFee: 2,
        occupancyMultipliers: { '1': 1, '2': 0.85, '3': 0.75, '4': 0.65 },
      });
      expect(prisma['pricingRule']['create'].mock.calls[0][0].data).toMatchObject({
        categoryMultiplier: 1.3,
        nightSurchargePct: 0.25,
        airportFee: 2,
        occupancyMultipliers: { '1': 1, '2': 0.85, '3': 0.75, '4': 0.65 },
      });

      // PATCH with only some fields keeps the stored values in the new version
      const stored = {
        ...mockRule,
        mode: 'PRIVATE',
        routeId: null,
        perStopFee: new Decimal('0'),
        holidayMultiplier: new Decimal('1.3'),
        peakHours: null,
        platformPct: null,
        occupancyMultipliers: { '1': 1, '2': 0.85, '3': 0.75, '4': 0.65 },
        categoryMultiplier: new Decimal('1.3'),
        nightSurchargePct: new Decimal('0.25'),
        airportFee: new Decimal('2'),
      };
      prisma['pricingRule']['findUnique'].mockResolvedValue(stored);
      prisma['pricingRule']['update'].mockResolvedValue({ ...stored, status: PricingRuleStatus.HISTORICAL });
      prisma['pricingRule']['aggregate'].mockResolvedValue({ _max: { version: 1 } });
      await service.update('rule-1', { baseFare: 2, airportFee: 3 });
      expect(prisma['pricingRule']['create'].mock.calls[1][0].data).toMatchObject({
        baseFare: 2,
        categoryMultiplier: stored.categoryMultiplier,
        nightSurchargePct: stored.nightSurchargePct,
        airportFee: 3,
        occupancyMultipliers: stored.occupancyMultipliers,
      });
    });

    it('should produce 3 versions after 3 updates', async () => {
      // Version 1
      prisma['pricingRule']['updateMany'].mockResolvedValue({ count: 0 });
      prisma['pricingRule']['aggregate'].mockResolvedValue({ _max: { version: null } });
      prisma['pricingRule']['create'].mockResolvedValue({ ...mockRule, version: 1 });
      await service.create({ ruleKey: 'test', name: 'Test', baseFare: 1, perKmRate: 0.1, perMinuteRate: 0.05, minimumFare: 1 });

      // Version 2
      prisma['pricingRule']['findUnique'].mockResolvedValue({ ...mockRule, version: 1 });
      prisma['pricingRule']['update'].mockResolvedValue({ ...mockRule, status: PricingRuleStatus.HISTORICAL });
      prisma['pricingRule']['aggregate'].mockResolvedValue({ _max: { version: 1 } });
      prisma['pricingRule']['create'].mockResolvedValue({ ...mockRule, id: 'r2', version: 2 });
      await service.update('rule-1', { baseFare: 2 });

      // Version 3
      prisma['pricingRule']['findUnique'].mockResolvedValue({ ...mockRule, id: 'r2', version: 2 });
      prisma['pricingRule']['update'].mockResolvedValue({ ...mockRule, id: 'r2', status: PricingRuleStatus.HISTORICAL });
      prisma['pricingRule']['aggregate'].mockResolvedValue({ _max: { version: 2 } });
      prisma['pricingRule']['create'].mockResolvedValue({ ...mockRule, id: 'r3', version: 3 });
      const v3 = await service.update('r2', { baseFare: 3 });

      expect(v3.version).toBe(3);
      expect(rabbitmq.publish).toHaveBeenCalledTimes(3);
    });
  });
});

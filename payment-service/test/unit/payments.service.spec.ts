import { Test, TestingModule } from '@nestjs/testing';
import { PaymentsService } from '../../src/modules/payments/payments.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { PAYMENT_GATEWAY } from '../../src/infrastructure/gateways/payment-gateway.interface';
import { MockPaymentGateway } from '../../src/infrastructure/gateways/mock.gateway';
import { ChargeDto } from '../../src/modules/payments/dto/payment.dto';
import { Decimal } from '@prisma/client/runtime/library';
import { EarningsService } from '../../src/modules/earnings/earnings.service';

describe('PaymentsService', () => {
  let service: PaymentsService;
  let prisma: Record<string, Record<string, jest.Mock>>;
  let gateway: MockPaymentGateway;
  let earnings: { record: jest.Mock; defaultDriverPct: jest.Mock };

  beforeEach(async () => {
    prisma = {
      transaction: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({ id: 'tx-1', status: 'PROCESSING' }),
        update: jest.fn().mockImplementation(({ data }) => ({
          id: 'tx-1',
          ...data,
        })),
        findMany: jest.fn().mockResolvedValue([]),
      },
      feeConfig: {
        findFirst: jest.fn().mockResolvedValue({
          platformPct: new Decimal(0.2),
          driverPct: new Decimal(0.8),
        }),
      },
      driverBalance: {
        upsert: jest.fn().mockResolvedValue({}),
        findUnique: jest.fn().mockResolvedValue(null),
      },
      outboxEvent: {
        create: jest.fn().mockResolvedValue({}),
        createMany: jest.fn().mockResolvedValue({ count: 2 }),
      },
      paymentCustomer: {
        findUnique: jest.fn().mockResolvedValue(null),
      },
    };

    gateway = new MockPaymentGateway();
    earnings = {
      record: jest.fn().mockResolvedValue(true),
      defaultDriverPct: jest.fn().mockResolvedValue(0.8),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PaymentsService,
        { provide: PrismaService, useValue: prisma },
        { provide: PAYMENT_GATEWAY, useValue: gateway },
        { provide: EarningsService, useValue: earnings },
      ],
    }).compile();

    service = module.get<PaymentsService>(PaymentsService);
  });

  afterEach(() => {
    gateway.clear();
  });

  describe('charge', () => {
    const chargeDto: ChargeDto = {
      bookingId: 'booking-1',
      userId: 'user-1',
      driverId: 'driver-1',
      amount: 10.0,
      currency: 'USD',
    };

    it('should create a charge transaction', async () => {
      await service.charge(chargeDto);

      expect(prisma.transaction.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          bookingId: 'booking-1',
          userId: 'user-1',
          type: 'CHARGE',
          amount: 10.0,
          gateway: 'STRIPE',
          status: 'PROCESSING',
        }),
      });
      expect(gateway.charges).toHaveLength(1);
    });

    it('should record the driver earning (80%) on successful charge', async () => {
      await service.charge(chargeDto);

      expect(earnings.record).toHaveBeenCalledWith(
        expect.objectContaining({
          driverId: 'driver-1',
          sourceId: 'tx-1',
          type: 'TRIP',
          grossAmount: 10.0,
          driverAmount: 8.0, // 10 * 0.80
        }),
      );
    });

    it('should use the producer driver share for no-show fees', async () => {
      await service.charge(chargeDto, { earningType: 'NO_SHOW', driverAmount: 6.5 });

      expect(earnings.record).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'NO_SHOW', driverAmount: 6.5 }),
      );
    });

    it('should charge the saved default card when none is given', async () => {
      prisma.paymentCustomer.findUnique.mockResolvedValue({
        userId: 'user-1',
        gatewayCustomerId: 'cus_1',
        defaultPaymentMethodId: 'pm_1',
      });
      const spy = jest.spyOn(gateway, 'charge');

      await service.charge(chargeDto);

      expect(spy).toHaveBeenCalledWith(
        expect.objectContaining({ customerId: 'cus_1', paymentMethodId: 'pm_1' }),
      );
    });

    it('should create outbox event on success', async () => {
      await service.charge(chargeDto);

      const { data } = prisma.outboxEvent.createMany.mock.calls[0][0];
      expect(data.map((e: { eventType: string }) => e.eventType)).toEqual([
        'payment.completed',
        'payment.succeeded',
      ]);
      expect(data[0]).toMatchObject({
        aggregateType: 'TRANSACTION',
        payload: expect.objectContaining({ transactionId: 'tx-1', bookingId: 'booking-1' }),
      });
    });

    it('should skip charge if idempotency key already exists', async () => {
      prisma.transaction.findUnique.mockResolvedValue({
        id: 'tx-existing',
        status: 'SUCCEEDED',
      });

      const result = await service.charge({
        ...chargeDto,
        idempotencyKey: 'charge:test',
      });

      expect(result.id).toBe('tx-existing');
      expect(gateway.charges).toHaveLength(0);
    });

    it('should create failure outbox event on gateway failure', async () => {
      jest.spyOn(gateway, 'charge').mockResolvedValue({
        gatewayRef: '',
        status: 'FAILED',
        metadata: { error: 'Card declined' },
      });

      await service.charge(chargeDto);

      expect(prisma.outboxEvent.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          eventType: 'payment.failed',
        }),
      });
    });

    it('should not update driver balance without driverId', async () => {
      await service.charge({ ...chargeDto, driverId: undefined });

      expect(earnings.record).not.toHaveBeenCalled();
    });
  });

  describe('getDriverBalance', () => {
    it('should return zero balance for unknown driver', async () => {
      const balance = await service.getDriverBalance('unknown-driver');

      expect(balance.available).toEqual(new Decimal(0));
      expect(balance.pending).toEqual(new Decimal(0));
    });

    it('should return existing balance', async () => {
      prisma.driverBalance.findUnique.mockResolvedValue({
        driverId: 'driver-1',
        available: new Decimal(100),
        pending: new Decimal(50),
        totalEarned: new Decimal(500),
        currency: 'USD',
      });

      const balance = await service.getDriverBalance('driver-1');

      expect(balance.available).toEqual(new Decimal(100));
    });
  });
});

import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException, BadRequestException } from '@nestjs/common';
import { RefundsService } from '../../src/modules/refunds/refunds.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { PAYMENT_GATEWAY } from '../../src/infrastructure/gateways/payment-gateway.interface';
import { MockPaymentGateway } from '../../src/infrastructure/gateways/mock.gateway';
import { Decimal } from '@prisma/client/runtime/library';
import { EarningsService } from '../../src/modules/earnings/earnings.service';

describe('RefundsService', () => {
  let service: RefundsService;
  let prisma: Record<string, Record<string, jest.Mock>>;
  let gateway: MockPaymentGateway;
  const earnings = { recordReversal: jest.fn().mockResolvedValue(undefined) };

  const mockTransaction = {
    id: 'tx-1',
    bookingId: 'booking-1',
    userId: 'user-1',
    driverId: 'driver-1',
    amount: new Decimal(10),
    currency: 'USD',
    gatewayRef: 'pi_stripe_123',
    status: 'SUCCEEDED',
    refunds: [],
  };

  beforeEach(async () => {
    prisma = {
      transaction: {
        findUnique: jest.fn().mockResolvedValue(mockTransaction),
        update: jest.fn().mockResolvedValue({}),
      },
      refund: {
        findUnique: jest.fn().mockResolvedValue(null),
        create: jest.fn().mockResolvedValue({
          id: 'refund-1',
          transactionId: 'tx-1',
          amount: new Decimal(5),
          status: 'PENDING',
        }),
        update: jest.fn().mockImplementation(({ data }) => ({
          id: 'refund-1',
          ...data,
        })),
      },
      driverBalance: {
        update: jest.fn().mockResolvedValue({}),
      },
      feeConfig: {
        findFirst: jest.fn().mockResolvedValue({
          driverPct: new Decimal(0.8),
        }),
      },
      outboxEvent: {
        create: jest.fn().mockResolvedValue({}),
      },
    };

    gateway = new MockPaymentGateway();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RefundsService,
        { provide: PrismaService, useValue: prisma },
        { provide: PAYMENT_GATEWAY, useValue: gateway },
        { provide: EarningsService, useValue: earnings },
      ],
    }).compile();

    service = module.get<RefundsService>(RefundsService);
  });

  describe('createRefund', () => {
    it('should create a refund for valid transaction', async () => {
      await service.createRefund({
        transactionId: 'tx-1',
        amount: 5.0,
        reason: 'Cancellation',
      });

      expect(prisma.refund.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          transactionId: 'tx-1',
          amount: 5.0,
          reason: 'Cancellation',
        }),
      });
      expect(gateway.refunds).toHaveLength(1);
    });

    it('should throw NotFoundException for missing transaction', async () => {
      prisma.transaction.findUnique.mockResolvedValue(null);

      await expect(
        service.createRefund({
          transactionId: 'missing',
          amount: 5.0,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('should throw BadRequestException for non-succeeded transaction', async () => {
      prisma.transaction.findUnique.mockResolvedValue({
        ...mockTransaction,
        status: 'FAILED',
      });

      await expect(
        service.createRefund({
          transactionId: 'tx-1',
          amount: 5.0,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should throw if refund exceeds remaining amount', async () => {
      prisma.transaction.findUnique.mockResolvedValue({
        ...mockTransaction,
        refunds: [
          {
            id: 'r-1',
            amount: new Decimal(8),
            status: 'SUCCEEDED',
          },
        ],
      });

      await expect(
        service.createRefund({
          transactionId: 'tx-1',
          amount: 5.0,
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('should reverse the driver earning on successful refund', async () => {
      await service.createRefund({
        transactionId: 'tx-1',
        amount: 5.0,
      });

      expect(earnings.recordReversal).toHaveBeenCalledWith(
        expect.objectContaining({
          driverId: 'driver-1',
          transactionId: 'tx-1',
          refundAmount: 5.0,
        }),
      );
    });

    it('should skip if idempotency key already exists', async () => {
      prisma.refund.findUnique.mockResolvedValue({
        id: 'existing',
        status: 'SUCCEEDED',
      });

      const result = await service.createRefund({
        transactionId: 'tx-1',
        amount: 5.0,
        idempotencyKey: 'refund:test',
      });

      expect(result.id).toBe('existing');
      expect(gateway.refunds).toHaveLength(0);
    });
  });
});

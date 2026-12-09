import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { WebhooksService } from '../../src/modules/webhooks/webhooks.service';
import { PrismaService } from '../../src/infrastructure/prisma/prisma.service';
import { PAYMENT_GATEWAY } from '../../src/infrastructure/gateways/payment-gateway.interface';
import { MockPaymentGateway } from '../../src/infrastructure/gateways/mock.gateway';

describe('WebhooksService', () => {
  let service: WebhooksService;
  let prisma: Record<string, Record<string, jest.Mock>>;
  let gateway: MockPaymentGateway;

  beforeEach(async () => {
    prisma = {
      webhookLog: {
        create: jest.fn().mockResolvedValue({ id: 'log-1' }),
        findFirst: jest.fn().mockResolvedValue(null),
        update: jest.fn().mockResolvedValue({}),
      },
      transaction: {
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };

    gateway = new MockPaymentGateway();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WebhooksService,
        { provide: PrismaService, useValue: prisma },
        { provide: PAYMENT_GATEWAY, useValue: gateway },
      ],
    }).compile();

    service = module.get<WebhooksService>(WebhooksService);
  });

  describe('handleStripeWebhook', () => {
    it('should log and process payment_intent.succeeded', async () => {
      const payload = JSON.stringify({
        type: 'payment_intent.succeeded',
        data: { object: { id: 'pi_test_123' } },
      });

      await service.handleStripeWebhook(payload, 'sig-123');

      expect(prisma.webhookLog.create).toHaveBeenCalled();
      expect(prisma.transaction.updateMany).toHaveBeenCalledWith({
        where: { gatewayRef: 'pi_test_123', status: 'PROCESSING' },
        data: { status: 'SUCCEEDED' },
      });
      expect(prisma.webhookLog.update).toHaveBeenCalledWith({
        where: { id: 'log-1' },
        data: { processed: true, processedAt: expect.any(Date) },
      });
    });

    it('should handle payment_intent.payment_failed', async () => {
      const payload = JSON.stringify({
        type: 'payment_intent.payment_failed',
        data: {
          object: {
            id: 'pi_test_456',
            last_payment_error: {
              code: 'card_declined',
              message: 'Your card was declined',
            },
          },
        },
      });

      await service.handleStripeWebhook(payload, 'sig-456');

      expect(prisma.transaction.updateMany).toHaveBeenCalledWith({
        where: { gatewayRef: 'pi_test_456', status: 'PROCESSING' },
        data: {
          status: 'FAILED',
          metadata: {
            failureCode: 'card_declined',
            failureMessage: 'Your card was declined',
          },
        },
      });
    });

    it('should handle invalid signature', async () => {
      jest.spyOn(gateway, 'verifyWebhookSignature').mockImplementation(() => {
        throw new Error('Invalid signature');
      });

      await expect(
        service.handleStripeWebhook('invalid', 'bad-sig'),
      ).rejects.toThrow(BadRequestException);
    });

    it('should skip already processed webhooks', async () => {
      prisma.webhookLog.findFirst.mockResolvedValue({
        id: 'old-log',
        processed: true,
      });

      const payload = JSON.stringify({
        id: 'evt_789',
        type: 'payment_intent.succeeded',
        data: { object: { id: 'pi_test_789' } },
      });

      await service.handleStripeWebhook(payload, 'sig-789');

      // Dedup is per gateway event id (not per event type)
      expect(prisma.webhookLog.findFirst).toHaveBeenCalledWith({
        where: expect.objectContaining({
          payload: { path: ['id'], equals: 'evt_789' },
        }),
      });
      // Should log but not process
      expect(prisma.transaction.updateMany).not.toHaveBeenCalled();
    });
  });
});

import {
  Injectable,
  Logger,
  Inject,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import {
  IPaymentGateway,
  PAYMENT_GATEWAY,
} from '../../infrastructure/gateways/payment-gateway.interface';

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: IPaymentGateway,
  ) {}

  async handleStripeWebhook(
    payload: string | Buffer,
    signature: string,
  ): Promise<void> {
    let event: any;

    try {
      event = this.gateway.verifyWebhookSignature(payload, signature);
    } catch (error) {
      this.logger.error('Webhook signature verification failed', error);
      throw new BadRequestException('Invalid webhook signature');
    }

    // Log webhook
    const log = await this.prisma.webhookLog.create({
      data: {
        gateway: 'STRIPE',
        eventType: event.type ?? event.event_type ?? 'unknown',
        payload: event,
        signature,
      },
    });

    // Idempotency: the same gateway event (by id) processed before. (Matching
    // on event type alone skipped every event after the first of each type.)
    const existing = event.id
      ? await this.prisma.webhookLog.findFirst({
          where: {
            gateway: 'STRIPE',
            processed: true,
            payload: { path: ['id'], equals: event.id },
          },
        })
      : null;

    if (existing && existing.id !== log.id) {
      this.logger.debug(`Webhook already processed: ${event.id}`);
      return;
    }

    try {
      await this.processEvent(event);

      await this.prisma.webhookLog.update({
        where: { id: log.id },
        data: { processed: true, processedAt: new Date() },
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : 'Unknown error';

      await this.prisma.webhookLog.update({
        where: { id: log.id },
        data: { error: errorMessage },
      });

      throw error;
    }
  }

  private async processEvent(event: any): Promise<void> {
    const type = event.type ?? event.event_type;

    switch (type) {
      case 'payment_intent.succeeded':
        await this.handlePaymentIntentSucceeded(event);
        break;

      case 'payment_intent.payment_failed':
        await this.handlePaymentIntentFailed(event);
        break;

      case 'charge.refunded':
        await this.handleChargeRefunded(event);
        break;

      case 'transfer.paid':
        await this.handleTransferPaid(event);
        break;

      default:
        this.logger.debug(`Unhandled webhook event type: ${type}`);
    }
  }

  private async handlePaymentIntentSucceeded(event: any): Promise<void> {
    const paymentIntent = event.data?.object ?? event;
    const gatewayRef = paymentIntent.id;

    if (!gatewayRef) return;

    await this.prisma.transaction.updateMany({
      where: { gatewayRef, status: 'PROCESSING' },
      data: { status: 'SUCCEEDED' },
    });

    this.logger.log(`Payment intent succeeded: ${gatewayRef}`);
  }

  private async handlePaymentIntentFailed(event: any): Promise<void> {
    const paymentIntent = event.data?.object ?? event;
    const gatewayRef = paymentIntent.id;

    if (!gatewayRef) return;

    await this.prisma.transaction.updateMany({
      where: { gatewayRef, status: 'PROCESSING' },
      data: {
        status: 'FAILED',
        metadata: {
          failureCode: paymentIntent.last_payment_error?.code,
          failureMessage: paymentIntent.last_payment_error?.message,
        },
      },
    });

    this.logger.log(`Payment intent failed: ${gatewayRef}`);
  }

  private async handleChargeRefunded(event: any): Promise<void> {
    const charge = event.data?.object ?? event;
    this.logger.log(`Charge refunded webhook: ${charge.id}`);
  }

  private async handleTransferPaid(event: any): Promise<void> {
    const transfer = event.data?.object ?? event;
    this.logger.log(`Transfer paid webhook: ${transfer.id}`);
  }
}

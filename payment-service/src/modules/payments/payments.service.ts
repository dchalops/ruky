import {
  Injectable,
  Logger,
  Inject,
  ConflictException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import {
  IPaymentGateway,
  PAYMENT_GATEWAY,
} from '../../infrastructure/gateways/payment-gateway.interface';
import { ChargeDto } from './dto/payment.dto';
import { PreAuthorizeDto, CaptureDto } from './dto/pre-authorize.dto';
import { Decimal } from '@prisma/client/runtime/library';
import { EarningsService, EarningType } from '../earnings/earnings.service';

/** Internal options for charges created by event consumers. */
export interface ChargeOptions {
  /** Ledger type for the driver earning (default TRIP). */
  earningType?: EarningType;
  /** Driver share decided by the producer (e.g. booking.no_show driverEarning). */
  driverAmount?: number;
  /** Extra transaction metadata (e.g. dispatchRequestId for private rides). */
  metadata?: Record<string, string>;
  /** Extra keys for the payment.succeeded / payment.failed payloads. */
  eventPayload?: Record<string, string | number | null>;
}

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: IPaymentGateway,
    private readonly earnings: EarningsService,
  ) {}

  async charge(dto: ChargeDto, opts: ChargeOptions = {}) {
    // Idempotency check
    if (dto.idempotencyKey) {
      const existing = await this.prisma.transaction.findUnique({
        where: { idempotencyKey: dto.idempotencyKey },
      });
      if (existing) {
        this.logger.debug(`Idempotent charge skip: ${dto.idempotencyKey}`);
        return existing;
      }
    }

    // Create PENDING transaction
    let transaction;
    try {
      transaction = await this.prisma.transaction.create({
        data: {
          bookingId: dto.bookingId,
          userId: dto.userId,
          driverId: dto.driverId,
          type: 'CHARGE',
          amount: dto.amount,
          currency: dto.currency,
          gateway: 'STRIPE',
          status: 'PROCESSING',
          idempotencyKey: dto.idempotencyKey,
          ...(opts.metadata ? { metadata: opts.metadata } : {}),
        },
      });
    } catch (error) {
      // Concurrent delivery of the same charge: the other one owns it.
      if (
        dto.idempotencyKey &&
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        const existing = await this.prisma.transaction.findUnique({
          where: { idempotencyKey: dto.idempotencyKey },
        });
        if (existing) return existing;
      }
      throw error;
    }

    // Use the passenger's saved Stripe customer / default card when the
    // caller does not specify one.
    let customerId = dto.customerId;
    let paymentMethodId = dto.paymentMethodId;
    if (!customerId) {
      const saved = await this.prisma.paymentCustomer.findUnique({
        where: { userId: dto.userId },
      });
      if (saved) {
        customerId = saved.gatewayCustomerId;
        paymentMethodId = paymentMethodId ?? saved.defaultPaymentMethodId ?? undefined;
      }
    }

    // Call gateway
    const result = await this.gateway.charge({
      amount: dto.amount,
      currency: dto.currency,
      customerId,
      paymentMethodId,
      description: `Ruky ride ${dto.bookingId ?? opts.metadata?.dispatchRequestId ?? ''}`.trim(),
      idempotencyKey: dto.idempotencyKey,
      metadata: {
        ...(opts.metadata ?? {}),
        bookingId: dto.bookingId ?? '',
        transactionId: transaction.id,
      },
    });

    // Update transaction
    const updated = await this.prisma.transaction.update({
      where: { id: transaction.id },
      data: {
        gatewayRef: result.gatewayRef || null,
        status: result.status,
        metadata: {
          ...(opts.metadata ?? {}),
          ...(result.metadata ?? {}),
        } as Prisma.InputJsonValue,
      },
    });

    if (result.status === 'SUCCEEDED') {
      // Calculate fee split and update driver balance
      await this.applyFeeSplit(transaction.id, dto, opts);

      const payload = {
        transactionId: transaction.id,
        bookingId: dto.bookingId ?? null,
        dispatchRequestId: opts.metadata?.dispatchRequestId ?? null,
        userId: dto.userId,
        driverId: dto.driverId ?? null,
        amount: dto.amount,
        currency: dto.currency,
        ...(opts.eventPayload ?? {}),
      };
      // payment.completed (historical name) + payment.succeeded (the routing
      // key booking-service's payment saga listens to).
      await this.prisma.outboxEvent.createMany({
        data: ['payment.completed', 'payment.succeeded'].map((eventType) => ({
          aggregateType: 'TRANSACTION',
          aggregateId: transaction.id,
          eventType,
          payload,
        })),
      });
    } else {
      // Create outbox event for failure
      await this.prisma.outboxEvent.create({
        data: {
          aggregateType: 'TRANSACTION',
          aggregateId: transaction.id,
          eventType: 'payment.failed',
          payload: {
            transactionId: transaction.id,
            bookingId: dto.bookingId ?? null,
            dispatchRequestId: opts.metadata?.dispatchRequestId ?? null,
            userId: dto.userId,
            amount: dto.amount,
            currency: dto.currency,
            reason:
              typeof result.metadata?.error === 'string'
                ? result.metadata.error
                : 'payment_failed',
            error: (result.metadata ?? {}) as Prisma.InputJsonValue,
            ...(opts.eventPayload ?? {}),
          },
        },
      });
    }

    return updated;
  }

  async getTransaction(id: string) {
    const tx = await this.prisma.transaction.findUnique({
      where: { id },
      include: { refunds: true },
    });
    if (!tx) throw new NotFoundException('Transaction not found');
    return tx;
  }

  async getTransactionsByBooking(bookingId: string) {
    return this.prisma.transaction.findMany({
      where: { bookingId },
      include: { refunds: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getDriverBalance(driverId: string) {
    const balance = await this.prisma.driverBalance.findUnique({
      where: { driverId },
    });
    if (!balance) {
      return {
        driverId,
        available: new Decimal(0),
        pending: new Decimal(0),
        totalEarned: new Decimal(0),
        currency: 'USD',
      };
    }
    return balance;
  }

  // ── Phase 2: Pre-authorization + Capture for Private Ride ────────

  async preAuthorize(dto: PreAuthorizeDto) {
    // 1. Idempotency check
    const existing = await this.prisma.transaction.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
    });
    if (existing) {
      this.logger.debug(`Idempotent pre-authorize skip: ${dto.idempotencyKey}`);
      return existing;
    }

    // 2. Create transaction with status AUTHORIZED
    const transaction = await this.prisma.transaction.create({
      data: {
        userId: dto.userId,
        type: 'PRE_AUTHORIZATION',
        amount: dto.amount,
        currency: dto.currency,
        gateway: 'STRIPE',
        status: 'AUTHORIZED',
        idempotencyKey: dto.idempotencyKey,
        metadata: {
          dispatchRequestId: dto.dispatchRequestId ?? null,
          description: dto.description ?? null,
        },
      },
    });

    // 3. Call Stripe PaymentIntent.create with capture_method: 'manual'
    const result = await this.gateway.charge({
      amount: dto.amount,
      currency: dto.currency,
      description: dto.description ?? `Ruky private ride pre-auth`,
      idempotencyKey: dto.idempotencyKey,
      metadata: {
        transactionId: transaction.id,
        dispatchRequestId: dto.dispatchRequestId ?? '',
        captureMethod: 'manual',
      },
    });

    // 4. Store payment_intent_id (gatewayRef)
    const updated = await this.prisma.transaction.update({
      where: { id: transaction.id },
      data: {
        gatewayRef: result.gatewayRef || null,
        status: result.status === 'SUCCEEDED' ? 'AUTHORIZED' : 'FAILED',
        metadata: {
          dispatchRequestId: dto.dispatchRequestId ?? null,
          gatewayMetadata: (result.metadata ?? {}) as Prisma.InputJsonValue,
        },
      },
    });

    // 5. Publish payment.authorized event via outbox
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'TRANSACTION',
        aggregateId: transaction.id,
        eventType: 'payment.authorized',
        payload: {
          transactionId: transaction.id,
          userId: dto.userId,
          amount: dto.amount,
          currency: dto.currency,
          dispatchRequestId: dto.dispatchRequestId ?? null,
        },
      },
    });

    return updated;
  }

  async capture(transactionId: string, dto: CaptureDto) {
    // 1. Get transaction, verify status == AUTHORIZED
    const transaction = await this.prisma.transaction.findUnique({
      where: { id: transactionId },
    });
    if (!transaction) throw new NotFoundException('Transaction not found');
    if (transaction.status !== 'AUTHORIZED') {
      throw new BadRequestException(
        `Cannot capture transaction with status ${transaction.status}. Expected AUTHORIZED.`,
      );
    }

    // 2. Call Stripe PaymentIntent.capture with amount_to_capture
    const result = await this.gateway.charge({
      amount: dto.amount,
      currency: transaction.currency,
      description: `Capture for transaction ${transactionId}`,
      idempotencyKey: `capture:${transactionId}`,
      metadata: {
        transactionId,
        gatewayRef: transaction.gatewayRef ?? '',
        action: 'capture',
      },
    });

    // 3. Update transaction status to SUCCEEDED
    const updated = await this.prisma.transaction.update({
      where: { id: transactionId },
      data: {
        amount: dto.amount,
        status: result.status === 'SUCCEEDED' ? 'SUCCEEDED' : 'FAILED',
        metadata: {
          ...(typeof transaction.metadata === 'object' && transaction.metadata !== null
            ? transaction.metadata
            : {}),
          capturedAmount: dto.amount,
          capturedAt: new Date().toISOString(),
        },
      },
    });

    if (result.status === 'SUCCEEDED') {
      // 4. Calculate driver split (fee config, default 80%)
      const metadata =
        typeof transaction.metadata === 'object' && transaction.metadata !== null
          ? (transaction.metadata as Record<string, unknown>)
          : {};
      const driverId =
        transaction.driverId ?? (metadata.driverId as string | undefined);

      if (driverId) {
        const driverPct = await this.earnings.defaultDriverPct();
        const driverAmount = dto.amount * driverPct;
        await this.earnings.record({
          driverId,
          sourceId: transactionId,
          transactionId,
          type: 'PRIVATE_RIDE',
          grossAmount: dto.amount,
          driverAmount,
          currency: transaction.currency,
        });

        this.logger.log(
          `Capture fee split: driver ${driverId} gets $${driverAmount.toFixed(4)} (${(driverPct * 100).toFixed(1)}%)`,
        );
      }

      // 5. Publish payment.captured event via outbox
      await this.prisma.outboxEvent.create({
        data: {
          aggregateType: 'TRANSACTION',
          aggregateId: transactionId,
          eventType: 'payment.captured',
          payload: {
            transactionId,
            userId: transaction.userId,
            amount: dto.amount,
            currency: transaction.currency,
            dispatchRequestId: (metadata.dispatchRequestId as string | undefined) ?? null,
          },
        },
      });
    }

    return updated;
  }

  async voidAuthorization(transactionId: string) {
    // 1. Get transaction, verify status == AUTHORIZED
    const transaction = await this.prisma.transaction.findUnique({
      where: { id: transactionId },
    });
    if (!transaction) throw new NotFoundException('Transaction not found');
    if (transaction.status !== 'AUTHORIZED') {
      throw new BadRequestException(
        `Cannot void transaction with status ${transaction.status}. Expected AUTHORIZED.`,
      );
    }

    // 2. Call Stripe PaymentIntent.cancel
    await this.gateway.refund({
      gatewayRef: transaction.gatewayRef ?? '',
      amount: Number(transaction.amount),
      reason: 'Void pre-authorization',
      idempotencyKey: `void:${transactionId}`,
    });

    // 3. Update transaction status to VOIDED
    const updated = await this.prisma.transaction.update({
      where: { id: transactionId },
      data: {
        status: 'VOIDED',
        metadata: {
          ...(typeof transaction.metadata === 'object' && transaction.metadata !== null
            ? transaction.metadata
            : {}),
          voidedAt: new Date().toISOString(),
        },
      },
    });

    // 4. Publish payment.voided event via outbox
    const metadata =
      typeof transaction.metadata === 'object' && transaction.metadata !== null
        ? (transaction.metadata as Record<string, unknown>)
        : {};
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'TRANSACTION',
        aggregateId: transactionId,
        eventType: 'payment.voided',
        payload: {
          transactionId,
          userId: transaction.userId,
          amount: Number(transaction.amount),
          currency: transaction.currency,
          dispatchRequestId: (metadata.dispatchRequestId as string | undefined) ?? null,
        },
      },
    });

    return updated;
  }

  private async applyFeeSplit(
    transactionId: string,
    dto: ChargeDto,
    opts: ChargeOptions = {},
  ): Promise<void> {
    if (!dto.driverId) return;

    let driverAmount = opts.driverAmount;
    let driverPct: number | undefined;
    if (driverAmount === undefined) {
      // Get fee config for this category/route
      const feeConfig = await this.prisma.feeConfig.findFirst({
        where: {
          OR: [
            { categoryId: dto.categoryId, routeId: dto.routeId, validTo: null },
            { categoryId: dto.categoryId, routeId: null, validTo: null },
            { categoryId: null, routeId: null, validTo: null },
          ],
        },
        orderBy: [{ categoryId: 'desc' }, { routeId: 'desc' }],
      });
      driverPct = feeConfig ? Number(feeConfig.driverPct) : 0.8;
      driverAmount = dto.amount * driverPct;
    }

    await this.earnings.record({
      driverId: dto.driverId,
      sourceId: transactionId,
      transactionId,
      bookingId: dto.bookingId,
      type: opts.earningType ?? 'TRIP',
      grossAmount: dto.amount,
      driverAmount,
      currency: dto.currency,
    });

    this.logger.log(
      `Fee split: driver ${dto.driverId} gets $${driverAmount.toFixed(4)}` +
        (driverPct !== undefined ? ` (${(driverPct * 100).toFixed(1)}%)` : ''),
    );
  }
}

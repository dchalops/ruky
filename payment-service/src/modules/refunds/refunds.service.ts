import {
  Injectable,
  Logger,
  Inject,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import {
  IPaymentGateway,
  PAYMENT_GATEWAY,
} from '../../infrastructure/gateways/payment-gateway.interface';
import { CreateRefundDto } from './dto/refund.dto';
import { Decimal } from '@prisma/client/runtime/library';
import { EarningsService } from '../earnings/earnings.service';

@Injectable()
export class RefundsService {
  private readonly logger = new Logger(RefundsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: IPaymentGateway,
    private readonly earnings: EarningsService,
  ) {}

  async createRefund(dto: CreateRefundDto) {
    // Idempotency check
    if (dto.idempotencyKey) {
      const existing = await this.prisma.refund.findUnique({
        where: { idempotencyKey: dto.idempotencyKey },
      });
      if (existing) {
        this.logger.debug(`Idempotent refund skip: ${dto.idempotencyKey}`);
        return existing;
      }
    }

    // Get original transaction
    const transaction = await this.prisma.transaction.findUnique({
      where: { id: dto.transactionId },
      include: { refunds: true },
    });

    if (!transaction) {
      throw new NotFoundException('Transaction not found');
    }

    if (transaction.status !== 'SUCCEEDED') {
      throw new BadRequestException(
        'Can only refund succeeded transactions',
      );
    }

    if (!transaction.gatewayRef) {
      throw new BadRequestException('Transaction has no gateway reference');
    }

    // Check refund amount doesn't exceed original
    const totalRefunded = transaction.refunds.reduce(
      (sum, r) =>
        r.status === 'SUCCEEDED' ? sum.add(r.amount) : sum,
      new Decimal(0),
    );

    const remaining = new Decimal(transaction.amount).sub(totalRefunded);
    if (new Decimal(dto.amount).greaterThan(remaining)) {
      throw new BadRequestException(
        `Refund amount ($${dto.amount}) exceeds remaining ($${remaining.toFixed(4)})`,
      );
    }

    // Create refund record
    const refund = await this.prisma.refund.create({
      data: {
        transactionId: dto.transactionId,
        amount: dto.amount,
        reason: dto.reason,
        status: 'PENDING',
        idempotencyKey: dto.idempotencyKey,
      },
    });

    // Call gateway refund
    const result = await this.gateway.refund({
      gatewayRef: transaction.gatewayRef,
      amount: dto.amount,
      reason: dto.reason,
      idempotencyKey: dto.idempotencyKey,
    });

    // Update refund status (the gateway error is kept as the reason suffix)
    const updated = await this.prisma.refund.update({
      where: { id: refund.id },
      data: {
        gatewayRefundRef: result.gatewayRefundRef || null,
        status: result.status,
        ...(result.status === 'FAILED' && result.error
          ? { reason: `${dto.reason ?? ''} [gateway: ${result.error}]`.trim().slice(0, 1000) }
          : {}),
      },
    });

    if (result.status === 'SUCCEEDED') {
      // Reverse the driver's share if applicable (ledger + balance)
      if (transaction.driverId) {
        await this.earnings.recordReversal({
          driverId: transaction.driverId,
          refundId: refund.id,
          transactionId: transaction.id,
          bookingId: transaction.bookingId,
          refundAmount: dto.amount,
          currency: transaction.currency,
        });
      }

      // Mark original transaction as REVERSED if fully refunded
      const newTotalRefunded = totalRefunded.add(new Decimal(dto.amount));
      if (newTotalRefunded.equals(new Decimal(transaction.amount))) {
        await this.prisma.transaction.update({
          where: { id: transaction.id },
          data: { status: 'REVERSED' },
        });
      }

      // Outbox event
      await this.prisma.outboxEvent.create({
        data: {
          aggregateType: 'REFUND',
          aggregateId: refund.id,
          eventType: 'refund.completed',
          payload: {
            refundId: refund.id,
            transactionId: transaction.id,
            bookingId: transaction.bookingId,
            userId: transaction.userId,
            amount: dto.amount,
            currency: transaction.currency,
          },
        },
      });
    }

    return updated;
  }

  async getRefund(id: string) {
    const refund = await this.prisma.refund.findUnique({ where: { id } });
    if (!refund) throw new NotFoundException('Refund not found');
    return refund;
  }
}

import { HttpException, Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma, Transaction } from '@prisma/client';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { PaymentsService } from '../payments/payments.service';
import { PaymentMethodsService } from '../payments/payment-methods.service';
import { RefundsService } from '../refunds/refunds.service';
import { EarningsService, round2 } from '../earnings/earnings.service';
import { TransferReceiptsService } from '../payments/transfer-receipts.service';
import { InsufficientBalanceError, WalletService } from '../payments/wallet.service';
import { SystemParamsService } from '../payments/system-params.service';
import { PromotionsService } from '../promotions/promotions.service';
import {
  TRANSFER_PAYMENT_METHOD_ID,
  TX_PENDING_VERIFICATION,
  WALLET_PAYMENT_METHOD_ID,
  CASH_PAYMENT_METHOD_ID,
  TX_CANCELLED,
  TX_PENDING_COLLECTION,
  UUID_RE,
  bookingPaymentKey,
} from '../payments/payment-method.constants';

export type Payload = Record<string, unknown>;

const NIL_UUID = '00000000-0000-0000-0000-000000000000';

export function str(p: Payload, key: string): string | undefined {
  const v = p[key];
  if (typeof v === 'string' && v.trim()) return v.trim();
  if (typeof v === 'number') return String(v);
  return undefined;
}

export function uuid(p: Payload, key: string): string | undefined {
  const v = str(p, key);
  return v && UUID_RE.test(v) && v !== NIL_UUID ? v : undefined;
}

/** Thrown to make RabbitMQService requeue the message once. */
export class RetryLaterError extends Error {}

/**
 * Shared-route booking payment saga (docs/06-algoritmos/05-concurrencia.md §8D),
 * payment-service side. One transaction per booking, idempotency key
 * `booking:{bookingId}`:
 *
 *  booking.created   → CARD: charge lockedFare off-session → payment.succeeded | payment.failed
 *                      CASH: transaction PENDING_COLLECTION → payment.succeeded (no gateway call)
 *                      unknown method / bad amount → payment.failed
 *  booking.cancelled → CARD paid: refund refundAmount; CASH: transaction CANCELLED;
 *                      not charged yet: CANCELLED placeholder that blocks a late charge
 *  booking.no_show   → CARD: refund fare − fee, NO_SHOW earning; CASH: CANCELLED (fee uncollectable)
 *  booking.completed → CARD: TRIP earning; CASH: SUCCEEDED (collected) + TRIP earning
 *                      + CASH_COLLECTED (driver owes the platform commission)
 *
 * The payment.* payloads carry the keys booking-service reads
 * (bookingId, transactionId) plus userId/amount/reason for notification-service.
 */
@Injectable()
export class BookingSagaService {
  private readonly logger = new Logger(BookingSagaService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: PaymentsService,
    private readonly methods: PaymentMethodsService,
    private readonly refunds: RefundsService,
    private readonly earnings: EarningsService,
    private readonly receipts: TransferReceiptsService,
    private readonly wallet: WalletService,
    private readonly params: SystemParamsService,
    @Optional() private readonly promotions?: PromotionsService,
  ) {}

  // ── booking.created ───────────────────────────────────────────────────

  /**
   * booking.created {bookingId, userId, tripInstanceId, routeId, driverId,
   * seats, lockedFare, currency, paymentMethodId, ...}
   */
  async onBookingCreated(p: Payload): Promise<void> {
    const bookingId = uuid(p, 'bookingId');
    const userId = uuid(p, 'userId');
    if (!bookingId || !userId) {
      this.logger.warn('booking.created without bookingId/userId — skipped');
      return;
    }
    const key = bookingPaymentKey(bookingId);

    const existing = await this.prisma.transaction.findUnique({ where: { idempotencyKey: key } });
    if (existing) {
      // Redelivery, or the booking was cancelled before we saw it.
      await this.ensureOutcomeEvent(existing);
      return;
    }

    const amount = round2(Number(str(p, 'lockedFare') ?? NaN));
    const currency = str(p, 'currency') ?? 'USD';
    const requestedMethod = str(p, 'paymentMethodId');
    const context = compact({
      source: 'booking_created',
      tripInstanceId: uuid(p, 'tripInstanceId'),
      routeId: uuid(p, 'routeId'),
      driverId: uuid(p, 'driverId'),
    });

    if (!(amount > 0)) {
      await this.fail({ bookingId, userId, amount: 0, currency, key, reason: 'INVALID_AMOUNT', context });
      return;
    }

    const method = await this.methods.resolve(userId, requestedMethod);
    if (!method) {
      await this.fail({
        bookingId, userId, amount, currency, key,
        reason: 'PAYMENT_METHOD_NOT_FOUND',
        context: { ...context, paymentMethodId: requestedMethod ?? '' },
      });
      return;
    }

    if (method.kind === 'CASH') {
      await this.createCashPayment({ bookingId, userId, amount, currency, key, context });
      return;
    }

    if (method.kind === 'WALLET') {
      await this.createWalletPayment({ bookingId, userId, amount, currency, key, context });
      return;
    }

    if (method.kind === 'TRANSFER') {
      const reference = (str(p, 'transferReference') ?? '').trim().slice(0, 60);
      const receiptId = str(p, 'transferReceiptId');
      const hasReceipt = this.receipts.exists(userId, receiptId);
      if (!reference && !hasReceipt) {
        await this.fail({
          bookingId, userId, amount, currency, key,
          reason: 'TRANSFER_PROOF_MISSING',
          context,
        });
        return;
      }
      await this.createTransferPayment({
        bookingId, userId, amount, currency, key,
        context: compact({
          ...context,
          transferReference: reference || undefined,
          transferReceiptId: hasReceipt ? receiptId : undefined,
        }),
      });
      return;
    }

    // CARD: charged now (docs §8D step 2); the driver's share is recorded on
    // booking.completed, so no driverId on the transaction yet (a refund
    // before completion must not reverse an earning that does not exist).
    const tx = await this.payments.charge(
      {
        bookingId,
        userId,
        amount,
        currency,
        customerId: method.gatewayCustomerId,
        paymentMethodId: method.gatewayPaymentMethodId,
        idempotencyKey: key,
        routeId: context.routeId,
      },
      {
        metadata: { ...context, paymentMethod: 'CARD', paymentMethodId: method.id },
        eventPayload: { paymentMethod: 'CARD', paymentMethodId: method.id },
      },
    );
    this.logger.log(`booking ${bookingId}: card payment ${tx.id} ${tx.status}`);
  }

  private async createCashPayment(input: {
    bookingId: string;
    userId: string;
    amount: number;
    currency: string;
    key: string;
    context: Record<string, string>;
  }): Promise<void> {
    try {
      const tx = await this.prisma.$transaction(async (db) => {
        const created = await db.transaction.create({
          data: {
            bookingId: input.bookingId,
            userId: input.userId,
            type: 'CHARGE',
            amount: input.amount,
            currency: input.currency,
            gateway: 'CASH',
            status: TX_PENDING_COLLECTION,
            idempotencyKey: input.key,
            metadata: {
              ...input.context,
              paymentMethod: 'CASH',
              paymentMethodId: CASH_PAYMENT_METHOD_ID,
            },
          },
        });
        await db.outboxEvent.create({
          data: {
            aggregateType: 'TRANSACTION',
            aggregateId: created.id,
            eventType: 'payment.succeeded',
            payload: outcomePayload(created),
          },
        });
        return created;
      });
      this.logger.log(`booking ${input.bookingId}: cash payment ${tx.id} (collected by the driver)`);
    } catch (error) {
      if (isUniqueViolation(error)) return; // concurrent redelivery won
      throw error;
    }
  }

  /**
   * Bank transfer: the booking is confirmed now (payment.succeeded) and the
   * transaction waits in PENDING_VERIFICATION until staff approve it
   * (SUCCEEDED) or reject it (REJECTED → booking-service cancels the booking).
   */
  private async createTransferPayment(input: {
    bookingId: string;
    userId: string;
    amount: number;
    currency: string;
    key: string;
    context: Record<string, string>;
  }): Promise<void> {
    try {
      const tx = await this.prisma.$transaction(async (db) => {
        const created = await db.transaction.create({
          data: {
            bookingId: input.bookingId,
            userId: input.userId,
            type: 'CHARGE',
            amount: input.amount,
            currency: input.currency,
            gateway: 'TRANSFER',
            status: TX_PENDING_VERIFICATION,
            idempotencyKey: input.key,
            metadata: {
              ...input.context,
              paymentMethod: 'TRANSFER',
              paymentMethodId: TRANSFER_PAYMENT_METHOD_ID,
            },
          },
        });
        await db.outboxEvent.create({
          data: {
            aggregateType: 'TRANSACTION',
            aggregateId: created.id,
            eventType: 'payment.succeeded',
            payload: outcomePayload(created),
          },
        });
        return created;
      });
      this.logger.log(`booking ${input.bookingId}: transfer payment ${tx.id} awaiting verification`);
    } catch (error) {
      if (isUniqueViolation(error)) return;
      throw error;
    }
  }

  /** Paid with the passenger's wallet balance (must cover the whole fare). */
  private async createWalletPayment(input: {
    bookingId: string;
    userId: string;
    amount: number;
    currency: string;
    key: string;
    context: Record<string, string>;
  }): Promise<void> {
    try {
      const tx = await this.prisma.$transaction(async (db) => {
        const created = await db.transaction.create({
          data: {
            bookingId: input.bookingId,
            userId: input.userId,
            type: 'CHARGE',
            amount: input.amount,
            currency: input.currency,
            gateway: 'WALLET',
            status: 'SUCCEEDED',
            idempotencyKey: input.key,
            metadata: {
              ...input.context,
              paymentMethod: 'WALLET',
              paymentMethodId: WALLET_PAYMENT_METHOD_ID,
            },
          },
        });
        await this.wallet.debit(db, {
          userId: input.userId,
          amount: input.amount,
          bookingId: input.bookingId,
          transactionId: created.id,
          description: 'Pago de reserva con saldo',
          idempotencyKey: `wallet:booking_payment:${input.bookingId}`,
        });
        await db.outboxEvent.create({
          data: {
            aggregateType: 'TRANSACTION',
            aggregateId: created.id,
            eventType: 'payment.succeeded',
            payload: outcomePayload(created),
          },
        });
        return created;
      });
      this.logger.log(`booking ${input.bookingId}: paid ${input.amount} with wallet (${tx.id})`);
    } catch (error) {
      if (isUniqueViolation(error)) return;
      if (error instanceof InsufficientBalanceError) {
        await this.fail({ ...input, reason: 'INSUFFICIENT_BALANCE' });
        return;
      }
      throw error;
    }
  }

  /**
   * Wallet rule for a cancelled booking. Passenger cancellation: the paid
   * fare becomes credit when cancelled at least CANCEL_CREDIT_MIN_HOURS
   * before departure, otherwise it is lost. System cancellation: full credit.
   * Returns the credit due (0 = forfeited).
   */
  private async creditDue(p: Payload, amount: number): Promise<{ due: number; client: boolean; minHours: number }> {
    const client = str(p, 'cancelledByRole') === 'CLIENT';
    const minHours = await this.params.cancelCreditMinHours();
    if (!client) return { due: amount, client, minHours };
    const departureAt = Date.parse(str(p, 'departureAt') ?? '');
    const eligible = Number.isFinite(departureAt)
      ? departureAt - Date.now() >= minHours * 3600 * 1000
      : Number(str(p, 'refundAmount') ?? 0) > 0; // events from before the rule
    return { due: eligible ? amount : 0, client, minHours };
  }

  /** Applies creditDue: wallet credit, or a "forfeited" notice. */
  private async settleToWallet(
    p: Payload,
    tx: Transaction,
    bookingId: string,
  ): Promise<void> {
    const { due, client, minHours } = await this.creditDue(p, Number(tx.amount));
    if (due > 0) {
      await this.wallet.credit({
        userId: tx.userId,
        amount: due,
        type: client ? 'CANCELLATION_CREDIT' : 'SYSTEM_CANCELLATION_CREDIT',
        description: client
          ? 'Saldo por cancelar tu reserva con anticipación'
          : 'Saldo por reserva cancelada por Ruky',
        bookingId,
        transactionId: tx.id,
        idempotencyKey: `wallet:booking_cancel:${bookingId}`,
      });
      this.logger.log(`booking ${bookingId}: ${due} credited to the wallet`);
    } else {
      await this.wallet.notifyForfeited(this.prisma, {
        userId: tx.userId,
        bookingId,
        amount: Number(tx.amount),
        minHours,
      });
      this.logger.log(`booking ${bookingId}: late cancellation, fare forfeited`);
    }
  }

  /** FAILED transaction + payment.failed, atomically (no gateway call was made). */
  private async fail(input: {
    bookingId: string;
    userId: string;
    amount: number;
    currency: string;
    key: string;
    reason: string;
    context: Record<string, string>;
  }): Promise<void> {
    this.logger.warn(`booking ${input.bookingId}: payment failed (${input.reason})`);
    try {
      await this.prisma.$transaction(async (db) => {
        const tx = await db.transaction.create({
          data: {
            bookingId: input.bookingId,
            userId: input.userId,
            type: 'CHARGE',
            amount: input.amount,
            currency: input.currency,
            gateway: 'NONE',
            status: 'FAILED',
            idempotencyKey: input.key,
            metadata: { ...input.context, error: input.reason },
          },
        });
        await db.outboxEvent.create({
          data: {
            aggregateType: 'TRANSACTION',
            aggregateId: tx.id,
            eventType: 'payment.failed',
            payload: { ...outcomePayload(tx), reason: input.reason },
          },
        });
      });
    } catch (error) {
      if (isUniqueViolation(error)) return;
      throw error;
    }
  }

  /**
   * At-least-once safety net: the card path writes the outcome event after
   * the gateway call, so a crash in between would leave the booking waiting.
   * On redelivery, (re)create the missing outcome event.
   */
  private async ensureOutcomeEvent(tx: Transaction): Promise<void> {
    const eventType =
      tx.status === 'SUCCEEDED' ||
      tx.status === TX_PENDING_COLLECTION ||
      tx.status === TX_PENDING_VERIFICATION
        ? 'payment.succeeded'
        : tx.status === 'FAILED'
          ? 'payment.failed'
          : null;
    if (!eventType) {
      this.logger.debug(`booking.created redelivered: transaction ${tx.id} is ${tx.status}`);
      return;
    }
    const published = await this.prisma.outboxEvent.findFirst({
      where: { aggregateId: tx.id, eventType },
    });
    if (published) return;
    const meta = asRecord(tx.metadata);
    await this.prisma.outboxEvent.create({
      data: {
        aggregateType: 'TRANSACTION',
        aggregateId: tx.id,
        eventType,
        payload: {
          ...outcomePayload(tx),
          ...(eventType === 'payment.failed'
            ? { reason: typeof meta.error === 'string' ? meta.error : 'payment_failed' }
            : {}),
        },
      },
    });
    this.logger.warn(`Re-emitted missing ${eventType} for transaction ${tx.id}`);
  }

  // ── booking.cancelled / booking.emergency_cancelled ───────────────────

  /**
   * booking.cancelled {bookingId, userId, transactionId ('' if unpaid),
   * refundAmount, feeCharged, policy, reason} and
   * booking.emergency_cancelled {bookingId, userId, refundAmount, reason}.
   */
  async onBookingCancelled(p: Payload): Promise<void> {
    const bookingId = uuid(p, 'bookingId');
    if (!bookingId) return;
    const refundAmount = Number(str(p, 'refundAmount') ?? 0);
    const policy = str(p, 'policy') ?? str(p, 'reason') ?? 'cancelled';

    const tx = await this.findBookingTx(bookingId, uuid(p, 'transactionId'));
    if (!tx) {
      // Cancelled before booking.created was processed: leave a CANCELLED
      // placeholder under the booking key so a late booking.created is a no-op.
      const userId = uuid(p, 'userId');
      if (!userId) return;
      try {
        await this.prisma.transaction.create({
          data: {
            bookingId,
            userId,
            type: 'CHARGE',
            amount: 0,
            currency: 'USD',
            gateway: 'NONE',
            status: TX_CANCELLED,
            idempotencyKey: bookingPaymentKey(bookingId),
            metadata: { source: 'booking_cancelled_before_payment', policy },
          },
        });
        this.logger.log(`booking ${bookingId} cancelled before payment: charge blocked`);
      } catch (error) {
        // booking.created was processed concurrently → handle the real payment.
        if (isUniqueViolation(error)) throw new RetryLaterError(`booking ${bookingId}: payment in flight`);
        throw error;
      }
      return;
    }

    if (tx.status === 'PROCESSING') {
      throw new RetryLaterError(`booking ${bookingId}: card charge still processing`);
    }

    if (tx.gateway === 'CASH') {
      if (tx.status === TX_PENDING_COLLECTION) {
        await this.prisma.transaction.update({
          where: { id: tx.id },
          data: {
            status: TX_CANCELLED,
            metadata: {
              ...asRecord(tx.metadata),
              cancelledAt: new Date().toISOString(),
              policy,
              // Late-cancellation fee of a cash booking: not collectable today.
              feeNotCollected: str(p, 'feeCharged') ?? '0',
            } as Prisma.InputJsonValue,
          },
        });
        this.logger.log(`booking ${bookingId}: cash payment ${tx.id} cancelled (nothing to refund)`);
      }
      return;
    }

    if (tx.gateway === 'TRANSFER' && tx.status === TX_PENDING_VERIFICATION) {
      // Not verified yet: remember the credit due; staff verifying the
      // transfer later issues it (rejecting it issues nothing).
      if (asRecord(tx.metadata).cancelledAt) return;
      const { due, minHours } = await this.creditDue(p, Number(tx.amount));
      await this.prisma.transaction.update({
        where: { id: tx.id },
        data: {
          metadata: {
            ...asRecord(tx.metadata),
            cancelledAt: new Date().toISOString(),
            policy,
            creditDue: due,
          } as Prisma.InputJsonValue,
        },
      });
      if (due <= 0) {
        await this.wallet.notifyForfeited(this.prisma, { userId: tx.userId, bookingId, amount: Number(tx.amount), minHours });
      }
      this.logger.log(`booking ${bookingId}: cancelled with unverified transfer (credit due ${due})`);
      return;
    }

    // Money the platform holds (verified transfer, wallet) → wallet rule.
    if ((tx.gateway === 'TRANSFER' || tx.gateway === 'WALLET') && tx.status === 'SUCCEEDED') {
      await this.settleToWallet(p, tx, bookingId);
      return;
    }
    if (tx.gateway === 'TRANSFER' || tx.gateway === 'WALLET') return;

    // Card paid by the passenger who cancels → same wallet rule (no gateway
    // refund). System cancellations keep the card refund below.
    if (tx.status === 'SUCCEEDED' && str(p, 'cancelledByRole') === 'CLIENT') {
      await this.settleToWallet(p, tx, bookingId);
      return;
    }

    if (tx.status !== 'SUCCEEDED' || !(refundAmount > 0)) {
      this.logger.debug(`booking ${bookingId}: transaction ${tx.id} ${tx.status}, refund ${refundAmount} — nothing to do`);
      return;
    }

    await this.refundSafely(bookingId, {
      transactionId: tx.id,
      amount: Math.min(round2(refundAmount), Number(tx.amount)),
      reason: `Cancelación de reserva (${policy})`,
      idempotencyKey: `refund:booking_cancelled:${bookingId}`,
    });
  }

  // ── booking.no_show ───────────────────────────────────────────────────

  /**
   * booking.no_show {bookingId, userId, driverId, noShowFee, driverEarning,
   * platformEarning}. Returns false when the booking has no saga payment
   * (legacy booking: the caller charges the fee instead).
   */
  async onBookingNoShow(p: Payload): Promise<boolean> {
    const bookingId = uuid(p, 'bookingId');
    if (!bookingId) return true;
    const tx = await this.findBookingTx(bookingId);
    if (!tx) return false;

    const fee = round2(Number(str(p, 'noShowFee') ?? 0));
    const driverId = uuid(p, 'driverId');

    if (tx.status === 'PROCESSING') throw new RetryLaterError(`booking ${bookingId}: charge in flight`);

    if (tx.gateway === 'CASH') {
      if (tx.status === TX_PENDING_COLLECTION) {
        await this.prisma.transaction.update({
          where: { id: tx.id },
          data: {
            status: TX_CANCELLED,
            metadata: {
              ...asRecord(tx.metadata),
              noShow: true,
              noShowFeeNotCollected: fee,
            } as Prisma.InputJsonValue,
          },
        });
      }
      return true;
    }
    if (tx.gateway === 'TRANSFER' || tx.gateway === 'WALLET') return true; // fare kept
    if (tx.status !== 'SUCCEEDED') return true;

    const refundAmount = round2(Number(tx.amount) - fee);
    if (refundAmount > 0) {
      await this.refundSafely(bookingId, {
        transactionId: tx.id,
        amount: refundAmount,
        reason: 'No-show: reembolso de la tarifa menos la penalidad',
        idempotencyKey: `refund:booking_no_show:${bookingId}`,
      });
    }

    if (driverId && fee > 0) {
      const driverEarning = Number(str(p, 'driverEarning'));
      await this.prisma.transaction.update({ where: { id: tx.id }, data: { driverId } });
      await this.earnings.record({
        driverId,
        sourceId: tx.id,
        transactionId: tx.id,
        bookingId,
        type: 'NO_SHOW',
        grossAmount: fee,
        driverAmount: Number.isFinite(driverEarning)
          ? driverEarning
          : round2(fee * (await this.earnings.driverPctFor())),
        currency: tx.currency,
      });
    }
    return true;
  }

  // ── booking.completed ─────────────────────────────────────────────────

  /**
   * booking.completed {bookingId, userId, driverId, tripInstanceId, routeId,
   * lockedFare, finalFare, currency, transactionId, completedAt}
   */
  async onBookingCompleted(p: Payload): Promise<void> {
    const bookingId = uuid(p, 'bookingId');
    const driverId = uuid(p, 'driverId');
    if (!bookingId || !driverId) {
      this.logger.warn('booking.completed without bookingId/driverId — skipped');
      return;
    }
    const tx = await this.findBookingTx(bookingId, uuid(p, 'transactionId'));
    if (!tx) {
      this.logger.warn(`booking.completed ${bookingId}: no payment transaction — no earning recorded`);
      return;
    }

    const cash = tx.gateway === 'CASH';
    if (cash && tx.status === TX_PENDING_COLLECTION) {
      await this.prisma.transaction.update({
        where: { id: tx.id },
        data: {
          status: 'SUCCEEDED',
          driverId,
          metadata: {
            ...asRecord(tx.metadata),
            collectedBy: driverId,
            collectedAt: str(p, 'completedAt') ?? new Date().toISOString(),
          } as Prisma.InputJsonValue,
        },
      });
    } else if (
      tx.status === 'SUCCEEDED' ||
      (tx.gateway === 'TRANSFER' && tx.status === TX_PENDING_VERIFICATION)
    ) {
      if (!tx.driverId) {
        await this.prisma.transaction.update({ where: { id: tx.id }, data: { driverId } });
      }
    } else {
      this.logger.warn(`booking.completed ${bookingId}: transaction ${tx.id} is ${tx.status} — no earning`);
      return;
    }

    const split = await this.earnings.recordTripEarning({
      driverId,
      transactionId: tx.id,
      bookingId,
      type: 'TRIP',
      fare: Number(tx.amount),
      currency: tx.currency,
      cash,
      routeId: uuid(p, 'routeId') ?? stringOr(asRecord(tx.metadata).routeId),
    });
    // Loyalty promotions: one completed route booking for the passenger.
    await this.promotions
      ?.onRouteBookingCompleted({ passengerId: tx.userId, bookingId, fare: Number(tx.amount) })
      .catch((e) => this.logger.warn(`promotions for booking ${bookingId}: ${e}`));
    this.logger.log(
      `booking ${bookingId} completed (${cash ? 'CASH' : tx.gateway === 'TRANSFER' ? 'TRANSFER' : 'CARD'}): driver ${driverId} ` +
        `earns ${split.driverAmount}, platform ${split.platformAmount}` +
        (cash ? ' (owed by the driver)' : ''),
    );
  }

  // ── helpers ───────────────────────────────────────────────────────────

  /** The booking's saga transaction: by id when known, else by booking key. */
  async findBookingTx(bookingId: string, transactionId?: string): Promise<Transaction | null> {
    if (transactionId) {
      const byId = await this.prisma.transaction.findUnique({ where: { id: transactionId } });
      if (byId && (!byId.bookingId || byId.bookingId === bookingId)) return byId;
    }
    return this.prisma.transaction.findUnique({
      where: { idempotencyKey: bookingPaymentKey(bookingId) },
    });
  }

  private async refundSafely(
    bookingId: string,
    dto: { transactionId: string; amount: number; reason: string; idempotencyKey: string },
  ): Promise<void> {
    try {
      const refund = await this.refunds.createRefund(dto);
      this.logger.log(`booking ${bookingId}: refund ${refund.id} of ${dto.amount} ${refund.status}`);
    } catch (error) {
      // Business rejections (already refunded, no gateway ref, ...) are final:
      // log instead of requeueing.
      if (error instanceof HttpException) {
        this.logger.warn(`booking ${bookingId}: refund not possible — ${error.message}`);
        return;
      }
      throw error;
    }
  }
}

/** Keys booking-service (bookingId, transactionId) and notification-service read. */
function outcomePayload(tx: Transaction): Record<string, string | number | null> {
  const meta = asRecord(tx.metadata);
  const cash = tx.gateway === 'CASH';
  const transfer = tx.gateway === 'TRANSFER';
  const wallet = tx.gateway === 'WALLET';
  return {
    transactionId: tx.id,
    bookingId: tx.bookingId,
    userId: tx.userId,
    amount: Number(tx.amount),
    currency: tx.currency,
    paymentMethod: cash ? 'CASH' : transfer ? 'TRANSFER' : wallet ? 'WALLET' : 'CARD',
    paymentMethodId: cash
      ? CASH_PAYMENT_METHOD_ID
      : transfer
        ? TRANSFER_PAYMENT_METHOD_ID
        : wallet
          ? WALLET_PAYMENT_METHOD_ID
          : stringOr(meta.paymentMethodId) ?? null,
    status: tx.status,
  };
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function stringOr(v: unknown): string | undefined {
  return typeof v === 'string' && v ? v : undefined;
}

function compact(o: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Record<string, string>;
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

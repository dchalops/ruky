import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { PaymentsService } from '../payments/payments.service';
import { RefundsService } from '../refunds/refunds.service';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';
import { PaymentMethodsService } from '../payments/payment-methods.service';
import { EarningsService } from '../earnings/earnings.service';
import {
  GATEWAY_PM_RE,
  isCashMethod,
  isTransferMethod,
  isWalletMethod,
} from '../payments/payment-method.constants';
import { BookingSagaService, Payload, str, uuid } from './booking-saga.service';
import { PromotionsService } from '../promotions/promotions.service';
import { TipsService } from '../earnings/tips.module';

/**
 * booking-service publishes an outbox envelope
 * `{event_id, event_type, aggregate_type, aggregate_id, payload: {...camelCase}, timestamp, metadata}`.
 */
export function unwrap(raw: unknown): Payload {
  if (typeof raw !== 'object' || raw === null) return {};
  const r = raw as Payload;
  if (
    typeof r.payload === 'object' &&
    r.payload !== null &&
    ('event_type' in r || 'event_id' in r)
  ) {
    return r.payload as Payload;
  }
  return r;
}

@Injectable()
export class ConsumersService implements OnModuleInit {
  private readonly logger = new Logger(ConsumersService.name);

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly paymentsService: PaymentsService,
    private readonly refundsService: RefundsService,
    private readonly prisma: PrismaService,
    @Optional() private readonly saga?: BookingSagaService,
    @Optional() private readonly methods?: PaymentMethodsService,
    @Optional() private readonly earnings?: EarningsService,
    @Optional() private readonly promotions?: PromotionsService,
    @Optional() private readonly tips?: TipsService,
  ) {}

  /** rating.created → TIP ledger row when the passenger left a tip. */
  async onRatingCreated(p: Payload): Promise<void> {
    if (!this.tips) return;
    await this.tips.onRatingCreated({
      ratingId: str(p, 'ratingId'),
      bookingId: uuid(p, 'bookingId'),
      fromUserId: uuid(p, 'fromUserId'),
      toUserId: uuid(p, 'toUserId'),
      roleRated: str(p, 'roleRated'),
      tipAmount: (p as Record<string, unknown>).tipAmount,
    });
  }

  async onModuleInit(): Promise<void> {
    await this.subscribeAll();
  }

  private async subscribeAll(): Promise<void> {
    const bindings: Array<[string, string, string, (p: Payload) => Promise<void>]> = [
      // Shared-route booking payment saga (BookingSagaService)
      ['booking.events', 'booking.created', 'payment.booking.created', (p) => this.requireSaga().onBookingCreated(p)],
      ['booking.events', 'booking.completed', 'payment.booking.completed', (p) => this.requireSaga().onBookingCompleted(p)],
      ['booking.events', 'booking.cancelled', 'payment.booking.cancelled', (p) => this.onBookingCancelled(p)],
      ['booking.events', 'booking.emergency_cancelled', 'payment.booking.emergency_cancelled', (p) => this.onBookingCancelled(p)],
      ['booking.events', 'booking.no_show', 'payment.booking.no_show', (p) => this.onBookingNoShow(p)],
      ['booking.events', 'trip.completed', 'payment.trip.completed', (p) => this.onTripCompleted(p)],
      // Private rides
      ['dispatch.events', 'dispatch.completed', 'payment.dispatch.completed', (p) => this.onDispatchCompleted(p)],
      ['dispatch.events', 'dispatch.cancelled', 'payment.dispatch.cancelled', (p) => this.onDispatchCancelled(p)],
      // Tips chosen when rating the driver (recorded for the driver and the panel)
      ['rating.events', 'rating.created', 'payment.rating.created', (p) => this.onRatingCreated(p)],
    ];

    for (const [exchange, routingKey, queue, handler] of bindings) {
      await this.rabbitmq.subscribe(exchange, routingKey, queue, async (msg) => {
        const payload = unwrap(JSON.parse(msg.content.toString()));
        this.logger.debug(`Received ${exchange}/${routingKey}: ${JSON.stringify(payload)}`);
        await handler(payload);
      });
    }

    this.logger.log(`Subscribed to ${bindings.length} event bindings`);
  }

  /**
   * trip.completed is per trip instance {tripInstanceId, driverId, completedAt,
   * passengersCount}: settlement and earnings are per booking (booking.completed).
   */
  async onTripCompleted(p: Payload): Promise<void> {
    this.logger.debug(
      `trip.completed ${str(p, 'tripInstanceId') ?? '?'}: settled per booking via booking.completed`,
    );
    // Loyalty promotions: one completed route trip for the driver.
    const driverId = uuid(p, 'driverId');
    const tripInstanceId = uuid(p, 'tripInstanceId');
    if (driverId && tripInstanceId && this.promotions) {
      await this.promotions.onRouteTripCompleted({ driverId, tripInstanceId });
    }
  }

  /**
   * booking.cancelled / booking.emergency_cancelled → refund the policy amount
   * of the booking payment (or cancel the cash one). See BookingSagaService.
   */
  async onBookingCancelled(p: Payload): Promise<void> {
    await this.requireSaga().onBookingCancelled(p);
  }

  /**
   * booking.no_show {bookingId, userId, driverId, noShowFee, driverEarning, ...}.
   * Saga bookings are already paid: the fare minus the fee is refunded. Legacy
   * bookings without a saga payment are charged the fee.
   */
  async onBookingNoShow(p: Payload): Promise<void> {
    if (this.saga && (await this.saga.onBookingNoShow(p))) return;

    const bookingId = uuid(p, 'bookingId');
    const userId = uuid(p, 'userId');
    const fee = Number(str(p, 'noShowFee') ?? 0);
    if (!bookingId || !userId || !(fee > 0)) {
      this.logger.warn('booking.no_show without bookingId/userId/noShowFee — skipped');
      return;
    }
    const driverEarning = Number(str(p, 'driverEarning'));

    await this.paymentsService.charge(
      {
        bookingId,
        userId,
        driverId: uuid(p, 'driverId'),
        amount: fee,
        currency: 'USD',
        idempotencyKey: `charge:no_show:${bookingId}`,
      },
      {
        earningType: 'NO_SHOW',
        driverAmount: Number.isFinite(driverEarning) ? driverEarning : undefined,
      },
    );
  }

  // ── dispatch-service (private rides; snake_case payloads) ─────────────

  /**
   * dispatch.completed {request_id, passenger_id, driver_id, fare (= final),
   * final_fare, currency, payment_method_id|null, ...} → charge the passenger.
   */
  async onDispatchCompleted(p: Payload): Promise<void> {
    const requestId = uuid(p, 'request_id');
    const passengerId = uuid(p, 'passenger_id');
    const fare = Number(str(p, 'final_fare') ?? str(p, 'fare') ?? 0);
    if (!requestId || !passengerId || !(fare > 0)) {
      this.logger.warn('dispatch.completed without request_id/passenger_id/fare — skipped');
      return;
    }
    // Promotion voucher applied by dispatch-service at completion: the driver
    // collects the rest in cash and the platform pays the discount.
    const discount = (await this.promotions?.discountFor(requestId)) ?? 0;
    if (discount > 0) {
      await this.recordCashRide({
        requestId,
        passengerId,
        driverId: uuid(p, 'driver_id'),
        amount: fare,
        currency: str(p, 'currency') ?? 'USD',
        discount,
      });
      await this.promotions?.onPrivateRideCompleted({ passengerId, requestId });
      return;
    }
    await this.chargeCard({
      kind: 'dispatch_completed',
      requestId,
      passengerId,
      driverId: uuid(p, 'driver_id'),
      amount: fare,
      currency: str(p, 'currency') ?? 'USD',
      paymentMethodId: str(p, 'payment_method_id'),
      earningType: 'PRIVATE_RIDE',
    });
    await this.promotions?.onPrivateRideCompleted({ passengerId, requestId });
  }

  /**
   * dispatch.cancelled {request_id, passenger_id, driver_id|null, cancelled_by,
   * cancellation_fee, currency, no_show, ...} → charge the fee when > 0.
   */
  async onDispatchCancelled(p: Payload): Promise<void> {
    const requestId = uuid(p, 'request_id');
    const passengerId = uuid(p, 'passenger_id');
    const fee = Number(str(p, 'cancellation_fee') ?? 0);
    if (!requestId || !passengerId || !(fee > 0)) return;
    await this.chargeCard({
      kind: 'dispatch_cancelled',
      requestId,
      passengerId,
      driverId: uuid(p, 'driver_id'),
      amount: fee,
      currency: str(p, 'currency') ?? 'USD',
      paymentMethodId: str(p, 'payment_method_id'),
      earningType: 'CANCELLATION_FEE',
    });
  }

  /**
   * Charges a private-ride amount to the event's payment method (internal
   * UUID or gateway pm_ id) or the passenger's default saved card. CASH (the
   * well-known id, or no card at all) is collected by the driver: a completed
   * cash ride records a CASH transaction plus the driver's earning and the
   * commission owed; a cash cancellation fee is not collectable. Gateway
   * failures (e.g. dummy Stripe key) are recorded as a FAILED transaction +
   * payment.failed; the idempotency key makes redeliveries a no-op.
   */
  private async chargeCard(input: {
    kind: 'dispatch_completed' | 'dispatch_cancelled';
    requestId: string;
    passengerId: string;
    driverId?: string;
    amount: number;
    currency: string;
    paymentMethodId?: string;
    earningType: 'PRIVATE_RIDE' | 'CANCELLATION_FEE';
  }): Promise<void> {
    const requested = input.paymentMethodId;
    const saved = await this.prisma.paymentCustomer.findUnique({
      where: { userId: input.passengerId },
    });

    let paymentMethodId: string | undefined;
    let customerId = saved?.gatewayCustomerId;
    if (requested && (isCashMethod(requested) || isTransferMethod(requested) || isWalletMethod(requested))) {
      // Explicit cash. Transfer is for route bookings only: a private ride
      // that names it is paid to the driver like cash.
      paymentMethodId = undefined;
    } else if (requested && GATEWAY_PM_RE.test(requested)) {
      paymentMethodId = requested;
    } else {
      const resolved =
        requested && this.methods ? await this.methods.resolve(input.passengerId, requested) : null;
      if (resolved?.kind === 'CARD') {
        paymentMethodId = resolved.gatewayPaymentMethodId;
        customerId = resolved.gatewayCustomerId;
      } else {
        // Unknown / no id → the passenger's default card, if any.
        paymentMethodId = saved?.defaultPaymentMethodId ?? undefined;
      }
    }

    if (!paymentMethodId) {
      if (input.kind === 'dispatch_completed') {
        await this.recordCashRide(input);
      } else {
        this.logger.log(
          `${input.kind} ${input.requestId}: cash passenger — fee ${input.amount} not collectable`,
        );
      }
      return;
    }

    const tx = await this.paymentsService.charge(
      {
        userId: input.passengerId,
        driverId: input.driverId,
        amount: Math.round(input.amount * 100) / 100,
        currency: input.currency,
        customerId,
        paymentMethodId,
        idempotencyKey: `charge:${input.kind}:${input.requestId}`,
      },
      {
        earningType: input.earningType,
        metadata: { dispatchRequestId: input.requestId, source: input.kind },
      },
    );
    this.logger.log(`${input.kind} ${input.requestId}: transaction ${tx.id} ${tx.status}`);
  }

  /** Completed cash private ride: CASH transaction + earning + commission owed. */
  private async recordCashRide(input: {
    requestId: string;
    passengerId: string;
    driverId?: string;
    amount: number;
    currency: string;
    /** Promotion voucher paid by the platform. */
    discount?: number;
  }): Promise<void> {
    const idempotencyKey = `charge:dispatch_completed:${input.requestId}`;
    const fare = Math.round(input.amount * 100) / 100;
    const discount = Math.min(fare, Math.round((input.discount ?? 0) * 100) / 100);
    const collected = Math.round((fare - discount) * 100) / 100;
    let tx = await this.prisma.transaction.findUnique({ where: { idempotencyKey } });
    if (!tx) {
      try {
        tx = await this.prisma.transaction.create({
          data: {
            userId: input.passengerId,
            driverId: input.driverId,
            type: 'CHARGE',
            amount: collected,
            currency: input.currency,
            gateway: 'CASH',
            status: 'SUCCEEDED',
            idempotencyKey,
            metadata: {
              dispatchRequestId: input.requestId,
              source: 'dispatch_completed',
              paymentMethod: 'CASH',
              ...(discount > 0 ? { promoDiscount: discount, fare } : {}),
            },
          },
        });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) {
          throw error;
        }
        tx = await this.prisma.transaction.findUnique({ where: { idempotencyKey } });
        if (!tx) throw error;
      }
    }
    if (input.driverId && this.earnings) {
      const split = await this.earnings.recordTripEarning({
        driverId: input.driverId,
        transactionId: tx.id,
        type: 'PRIVATE_RIDE',
        fare,
        currency: input.currency,
        cash: true,
        cashCollected: collected,
      });
      this.logger.log(
        `dispatch_completed ${input.requestId}: cash ride ${tx.id}, driver owes commission ${split.platformAmount}`,
      );
    } else {
      this.logger.log(`dispatch_completed ${input.requestId}: cash ride ${tx.id} (no driver)`);
    }
  }

  private requireSaga(): BookingSagaService {
    if (!this.saga) throw new Error('BookingSagaService not available');
    return this.saga;
  }
}

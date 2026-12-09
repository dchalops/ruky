import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RabbitMQService } from '../../infrastructure/rabbitmq/rabbitmq.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  EventEnvelope,
  isUuid,
  money,
  parseEnvelope,
  pick,
} from './event-envelope';
import {
  BookingRecipientRow,
  RecipientDirectoryService,
} from './recipient-directory.service';

type Handler = (event: EventEnvelope) => Promise<void>;

export interface EventBinding {
  exchange: string;
  routingKey: string;
  queue: string;
  handler: Handler;
}

/**
 * Consumes domain events and turns them into notifications.
 *
 * Exchanges / routing keys below are exactly what each producer's outbox
 * worker publishes (exchange = RABBITMQ_EXCHANGE of the producer, routing key
 * = outbox event_type). Payload keys are read with the producer's casing; see
 * event-envelope.ts.
 */
@Injectable()
export class ConsumersService implements OnModuleInit {
  private readonly logger = new Logger(ConsumersService.name);
  private readonly bindings: EventBinding[];

  constructor(
    private readonly rabbitmq: RabbitMQService,
    private readonly notificationsService: NotificationsService,
    private readonly recipients: RecipientDirectoryService,
    private readonly config: ConfigService,
  ) {
    this.bindings = this.buildBindings();
  }

  async onModuleInit(): Promise<void> {
    await this.subscribeAll();
  }

  getBindings(): ReadonlyArray<EventBinding> {
    return this.bindings;
  }

  /** Parses a raw message body and routes it to the binding's handler. */
  async handleEvent(
    exchange: string,
    routingKey: string,
    raw: unknown,
  ): Promise<void> {
    const binding = this.bindings.find(
      (b) => b.exchange === exchange && b.routingKey === routingKey,
    );
    if (!binding) {
      this.logger.warn(`No handler for ${exchange}/${routingKey}`);
      return;
    }
    await binding.handler(parseEnvelope(raw));
  }

  private buildBindings(): EventBinding[] {
    // Queue names are kept stable across deploys (durable queues); the two
    // dispatch overrides preserve the names used by earlier releases.
    const b = (
      exchange: string,
      routingKey: string,
      handler: Handler,
      queue = `notification.${routingKey}`,
    ): EventBinding => ({ exchange, routingKey, queue, handler });

    return [
      // ── booking-service (exchange booking.events, camelCase payloads) ──
      b('booking.events', 'booking.created', (e) => this.onBookingCreated(e)),
      b('booking.events', 'booking.confirmed', (e) =>
        this.onBookingStatus(e, 'CONFIRMED'),
      ),
      b('booking.events', 'booking.boarded', (e) =>
        this.onBookingStatus(e, 'BOARDED'),
      ),
      b('booking.events', 'booking.payment_failed', (e) =>
        this.onBookingStatus(e, 'CANCELLED_SYSTEM'),
      ),
      b('booking.events', 'booking.cancelled', (e) => this.onBookingCancelled(e)),
      b('booking.events', 'booking.emergency_cancelled', (e) =>
        this.onBookingEmergencyCancelled(e),
      ),
      b('booking.events', 'booking.no_show', (e) => this.onBookingNoShow(e)),
      // Shared routes by driver application
      b('booking.events', 'booking.unit_assigned', (e) => this.onBookingUnitAssigned(e)),
      b('booking.events', 'trip.cancelled', (e) => this.onTripCancelled(e)),
      b('booking.events', 'trip.unit_needed', (e) => this.onTripUnitNeeded(e)),
      b('booking.events', 'trip.min_decision_requested', (e) => this.onTripMinDecisionRequested(e)),
      b('booking.events', 'booking.trip_confirmed', (e) => this.onBookingTripConfirmed(e)),
      b('booking.events', 'trip.departure_wait', (e) => this.onTripDepartureWait(e)),
      // Driver's schedule change, decided by the administration in the panel
      b('booking.events', 'booking.schedule_changed', (e) => this.onBookingScheduleChanged(e)),
      b('booking.events', 'trip.schedule_change_decided', (e) => this.onTripScheduleChangeDecided(e)),
      b('booking.events', 'booking.unit_pending_notice', (e) => this.onBookingUnitPendingNotice(e)),
      b('booking.events', 'booking.sos_triggered', (e) => this.onSosTriggered(e)),
      b('booking.events', 'trip.started', (e) => this.onTripStarted(e)),
      b('booking.events', 'trip.completed', (e) => this.onTripCompleted(e)),
      // Not published by any producer yet (see report); kept so it works once added.
      b('booking.events', 'trip.driver_arrived', (e) =>
        this.onTripDriverArrived(e),
      ),
      // Caso 5E — driver lost GPS
      b('booking.events', 'trip.driver_reassigned', (e) =>
        this.onTripDriverReassigned(e),
      ),
      b('booking.events', 'trip.emergency_no_driver', (e) =>
        this.onTripEmergencyNoDriver(e),
      ),

      // ── matching-service (exchange matching.events, camelCase) ──
      b('matching.events', 'match.assigned', (e) => this.onMatchAssigned(e)),
      b('matching.events', 'match.reassigned', (e) => this.onMatchReassigned(e)),

      // ── payment-service (exchange payment.events, camelCase) ──
      b('payment.events', 'payment.failed', (e) => this.onPaymentFailed(e)),
      b('payment.events', 'wallet.credited', (e) => this.onWalletEvent(e, 'wallet.credited')),
      b('payment.events', 'wallet.credit_forfeited', (e) =>
        this.onWalletEvent(e, 'wallet.credit_forfeited'),
      ),
      b('payment.events', 'wallet.expired', (e) => this.onWalletEvent(e, 'wallet.expired')),
      b('payment.events', 'promo.reward_granted', (e) =>
        this.onWalletEvent(e, 'promo.reward_granted'),
      ),
      b('payment.events', 'driver.tip_received', (e) => this.onDriverTipReceived(e)),

      // ── dispatch-service (exchange dispatch.events, snake_case) ──
      b('dispatch.events', 'dispatch.request_created', (e) =>
        this.onDispatchRequestCreated(e),
      ),
      b('dispatch.events', 'dispatch.new_offer', (e) => this.onDispatchOffer(e)),
      b('dispatch.events', 'dispatch.scheduled_reserved', (e) =>
        this.onDispatchScheduledReservation(e, 'dispatch.scheduled_reserved'),
      ),
      b('dispatch.events', 'dispatch.scheduled_released', (e) =>
        this.onDispatchScheduledReservation(e, 'dispatch.scheduled_released'),
      ),
      b(
        'dispatch.events',
        'dispatch.driver_assigned',
        (e) => this.onDispatchAssigned(e),
        'notification.dispatch.assigned',
      ),
      b('dispatch.events', 'dispatch.cancelled', (e) =>
        this.onDispatchCancelled(e),
      ),
      b('dispatch.events', 'dispatch.trip_started', (e) =>
        this.onDispatchTripStarted(e),
      ),
      b('dispatch.events', 'dispatch.driver_cancelled', (e) =>
        this.onDispatchDriverCancelled(e),
      ),
      b(
        'dispatch.events',
        'dispatch.driver_arrived',
        (e) => this.onDispatchDriverArrived(e),
        'notification.dispatch.arrived',
      ),
      b('dispatch.events', 'dispatch.completed', (e) =>
        this.onDispatchCompleted(e),
      ),

      // ── location-service (exchange location.events, camelCase) ──
      b('location.events', 'location.driver_went_offline', (e) =>
        this.onDriverWentOffline(e),
      ),
    ];
  }

  private async subscribeAll(): Promise<void> {
    for (const binding of this.bindings) {
      await this.rabbitmq.subscribe(
        binding.exchange,
        binding.routingKey,
        binding.queue,
        async (msg) => {
          const raw: unknown = JSON.parse(msg.content.toString());
          this.logger.debug(
            `Received ${binding.exchange}/${binding.routingKey}: ${msg.content.toString()}`,
          );
          await binding.handler(parseEnvelope(raw));
        },
      );
    }

    this.logger.log(`Subscribed to ${this.bindings.length} event bindings`);
  }

  // ════════════════════════════════════════════════════════════════════
  // booking-service
  // ════════════════════════════════════════════════════════════════════

  /** booking.created {bookingId, tripInstanceId, driverId, userId, lockedFare, currency, ...} */
  private async onBookingCreated({ payload: p }: EventEnvelope): Promise<void> {
    const bookingId = pick(p, 'bookingId');
    const userId = pick(p, 'userId');
    if (!isUuid(bookingId) || !isUuid(userId)) {
      this.logger.warn('booking.created without bookingId/userId — skipped');
      return;
    }
    await this.recipients.upsertBooking({
      bookingId,
      userId,
      tripInstanceId: uuidOrUndefined(pick(p, 'tripInstanceId')),
      driverId: uuidOrUndefined(pick(p, 'driverId')),
      status: 'PENDING_PAYMENT',
      fare: pick(p, 'lockedFare'),
      currency: pick(p, 'currency'),
    });
  }

  /** booking.confirmed / booking.boarded / booking.payment_failed {bookingId, userId, ...} */
  private async onBookingStatus(
    { payload: p }: EventEnvelope,
    status: string,
  ): Promise<void> {
    const bookingId = pick(p, 'bookingId');
    const userId = pick(p, 'userId');
    if (!isUuid(bookingId)) return;
    if (isUuid(userId)) {
      await this.recipients.upsertBooking({
        bookingId,
        userId,
        tripInstanceId: uuidOrUndefined(pick(p, 'tripInstanceId')),
        driverId: uuidOrUndefined(pick(p, 'driverId')),
        status,
      });
    } else {
      await this.recipients.updateBooking(bookingId, { status });
    }
  }

  /**
   * booking.cancelled {bookingId, userId, tripInstanceId, driverId, transactionId,
   * refundAmount, feeCharged, policy, reason, cancelledBy}
   */
  private async onBookingCancelled(event: EventEnvelope): Promise<void> {
    const p = event.payload;
    const bookingId = pick(p, 'bookingId');
    const userId = pick(p, 'userId');
    await this.onBookingStatus(event, 'CANCELLED');
    if (!isUuid(userId)) {
      this.logger.warn(`booking.cancelled ${bookingId} without userId — skipped`);
      return;
    }

    // Shared-route trip that did not run: explain why (min passengers / no
    // unit / the driver never started it).
    const reason = pick(p, 'reason');
    const tripTemplates: Record<string, string> = {
      MIN_PASSENGERS_NOT_MET: 'trip.cancelled_min_passengers',
      NO_UNIT_AVAILABLE: 'trip.cancelled_no_unit',
      TRIP_NOT_STARTED: 'trip.cancelled_not_started',
    };
    if (reason === 'PAYMENT_REJECTED') {
      // Bank transfer rejected by staff: the seat was released.
      await this.notificationsService.send({
        userId,
        templateKey: 'booking.cancelled_payment_rejected',
        variables: { detail: pick(p, 'reasonDetail') ?? '' },
        data: { booking_id: bookingId ?? '', route: bookingId ? `/trips/${bookingId}` : '/trips' },
        idempotencyKey: `booking.cancelled:${bookingId}`,
      });
      return;
    }
    if (reason && tripTemplates[reason]) {
      await this.notificationsService.send({
        userId,
        templateKey: tripTemplates[reason],
        variables: {
          route: pick(p, 'routeName') ?? '',
          departure_date: pick(p, 'departureDate') ?? '',
          departure_time: pick(p, 'departureTime') ?? '',
          min_passengers: pick(p, 'minPassengers') ?? '',
          refund_amount: money(pick(p, 'refundAmount')) ?? '0.00',
        },
        data: { booking_id: bookingId ?? '', route: '/trips' },
        idempotencyKey: `booking.cancelled:${bookingId}`,
      });
      return;
    }

    await this.notificationsService.send({
      userId,
      templateKey: 'booking.cancelled',
      variables: {
        reason: pick(p, 'reason') ?? '',
        refund_amount: money(pick(p, 'refundAmount')) ?? '0.00',
        fee_charged: money(pick(p, 'feeCharged')) ?? '0.00',
        policy: pick(p, 'policy') ?? '',
        currency: pick(p, 'currency') ?? 'USD',
      },
      data: {
        booking_id: bookingId ?? '',
        route: bookingId ? `/trips/${bookingId}` : '',
      },
      idempotencyKey: `booking.cancelled:${bookingId}`,
    });
  }

  /**
   * booking.unit_assigned {bookingId, userId, tripInstanceId, seatNumbers,
   * driverName, vehiclePlate, vehicleModel, vehicleColor, routeName,
   * departureDate, departureTime} — a driver took the schedule.
   */
  private async onBookingUnitAssigned({ payload: p }: EventEnvelope): Promise<void> {
    const bookingId = pick(p, 'bookingId');
    const userId = pick(p, 'userId');
    if (!isUuid(userId)) return;
    const seats = Array.isArray(p['seatNumbers'])
      ? (p['seatNumbers'] as unknown[]).join(', ')
      : '';
    await this.notificationsService.send({
      userId,
      templateKey: 'booking.unit_assigned',
      variables: {
        route: pick(p, 'routeName') ?? '',
        departure_date: pick(p, 'departureDate') ?? '',
        departure_time: pick(p, 'departureTime') ?? '',
        vehicle: pick(p, 'vehicleModel') ?? 'Tu unidad',
        color: (pick(p, 'vehicleColor') ?? '').toLowerCase(),
        plate: pick(p, 'vehiclePlate') ?? '',
        driver: pick(p, 'driverName') ?? 'tu conductor',
        seats,
      },
      data: {
        booking_id: bookingId ?? '',
        route: bookingId ? `/trips/${bookingId}` : '',
      },
      idempotencyKey: `booking.unit_assigned:${bookingId}:${pick(p, 'tripInstanceId') ?? ''}`,
    });
  }

  /**
   * trip.cancelled {tripInstanceId, driverId, routeName, departureDate,
   * departureTime, reason, minPassengers, passengers, alternatives[]} → driver.
   */
  private async onTripCancelled({ payload: p }: EventEnvelope): Promise<void> {
    const driverId = pick(p, 'driverId');
    if (!isUuid(driverId)) return;
    if (pick(p, 'reason') === 'TRIP_NOT_STARTED') {
      await this.notificationsService.send({
        userId: driverId,
        templateKey: 'trip.not_started_driver',
        variables: {
          route: pick(p, 'routeName') ?? '',
          departure_date: pick(p, 'departureDate') ?? '',
          departure_time: pick(p, 'departureTime') ?? '',
          passengers: pick(p, 'passengers') ?? '0',
        },
        data: { trip_id: pick(p, 'tripInstanceId') ?? '', route: '/route-offers' },
        idempotencyKey: `trip.cancelled:${pick(p, 'tripInstanceId') ?? ''}`,
      });
      return;
    }
    const alternatives = Array.isArray(p['alternatives'])
      ? (p['alternatives'] as unknown[]).map(String).filter(Boolean).join('; ')
      : '';
    await this.notificationsService.send({
      userId: driverId,
      templateKey: 'trip.cancelled_driver',
      variables: {
        route: pick(p, 'routeName') ?? '',
        departure_time: pick(p, 'departureTime') ?? '',
        min_passengers: pick(p, 'minPassengers') ?? '',
        passengers: pick(p, 'passengers') ?? '0',
        alternatives,
      },
      data: { trip_id: pick(p, 'tripInstanceId') ?? '', route: '/route-offers' },
      idempotencyKey: `trip.cancelled:${pick(p, 'tripInstanceId') ?? ''}`,
    });
  }

  /**
   * trip.unit_needed {tripInstanceId, routeName, departureDate, departureTime,
   * waitingPassengers, minPassengers, applicationDeadline, driverIds[]} →
   * every eligible driver.
   */
  private async onTripUnitNeeded({ payload: p }: EventEnvelope): Promise<void> {
    const driverIds = Array.isArray(p['driverIds'])
      ? (p['driverIds'] as unknown[]).map(String).filter((id) => isUuid(id))
      : [];
    if (driverIds.length === 0) return;
    const deadlineRaw = pick(p, 'applicationDeadline');
    const deadline = deadlineRaw
      ? new Date(deadlineRaw).toLocaleTimeString('es-EC', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: 'America/Guayaquil',
        })
      : '';
    const waiting = pick(p, 'waitingPassengers') ?? '';
    for (const driverId of driverIds) {
      await this.notificationsService.send({
        userId: driverId,
        templateKey: 'trip.unit_needed',
        variables: {
          waiting,
          route: pick(p, 'routeName') ?? '',
          departure_date: pick(p, 'departureDate') ?? '',
          departure_time: pick(p, 'departureTime') ?? '',
          min_passengers: pick(p, 'minPassengers') ?? '',
          deadline,
        },
        data: {
          trip_id: pick(p, 'tripInstanceId') ?? '',
          route: '/route-offers',
        },
        idempotencyKey: `trip.unit_needed:${pick(p, 'tripInstanceId') ?? ''}:${waiting}:${driverId}`,
      });
    }
  }

  /**
   * trip.min_decision_requested {tripInstanceId, driverId, routeName,
   * departureTime, passengers, minPassengers, decisionDeadline} → driver.
   */
  private async onTripMinDecisionRequested({ payload: p }: EventEnvelope): Promise<void> {
    const driverId = pick(p, 'driverId');
    if (!isUuid(driverId)) return;
    const deadlineRaw = pick(p, 'decisionDeadline');
    const deadline = deadlineRaw
      ? new Date(deadlineRaw).toLocaleTimeString('es-EC', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: 'America/Guayaquil',
        })
      : '';
    await this.notificationsService.send({
      userId: driverId,
      templateKey: 'trip.min_decision_driver',
      variables: {
        route: pick(p, 'routeName') ?? '',
        departure_time: pick(p, 'departureTime') ?? '',
        passengers: pick(p, 'passengers') ?? '',
        min_passengers: pick(p, 'minPassengers') ?? '',
        deadline,
      },
      data: { trip_id: pick(p, 'tripInstanceId') ?? '', route: '/route-offers' },
      idempotencyKey: `trip.min_decision:${pick(p, 'tripInstanceId') ?? ''}`,
    });
  }

  /** booking.unit_pending_notice {bookingId, userId, routeName, departureTime} → passenger (15 min before). */
  private async onBookingUnitPendingNotice({ payload: p }: EventEnvelope): Promise<void> {
    const bookingId = pick(p, 'bookingId');
    const userId = pick(p, 'userId');
    if (!isUuid(userId)) return;
    await this.notificationsService.send({
      userId,
      templateKey: 'booking.unit_pending_notice',
      variables: {
        route: pick(p, 'routeName') ?? '',
        departure_time: pick(p, 'departureTime') ?? '',
      },
      data: { booking_id: bookingId ?? '', route: bookingId ? `/trips/${bookingId}` : '' },
      idempotencyKey: `booking.unit_pending_notice:${bookingId}`,
    });
  }

  /** booking.trip_confirmed {bookingId, userId, routeName, departureDate, departureTime} → passenger. */
  private async onBookingTripConfirmed({ payload: p }: EventEnvelope): Promise<void> {
    const bookingId = pick(p, 'bookingId');
    const userId = pick(p, 'userId');
    if (!isUuid(userId)) return;
    await this.notificationsService.send({
      userId,
      templateKey: 'booking.trip_confirmed',
      variables: {
        route: pick(p, 'routeName') ?? '',
        departure_date: pick(p, 'departureDate') ?? '',
        departure_time: pick(p, 'departureTime') ?? '',
      },
      data: { booking_id: bookingId ?? '', route: bookingId ? `/trips/${bookingId}` : '' },
      idempotencyKey: `booking.trip_confirmed:${bookingId}`,
    });
  }

  /**
   * trip.departure_wait {bookingId, userId, routeName, departureTime, waitMinutes}
   * — at the route's departure time: the driver waits only N minutes
   * (catalog ROUTE_WAIT_MINUTES). CRITICAL: ignores notification preferences.
   */
  private async onTripDepartureWait({ payload: p }: EventEnvelope): Promise<void> {
    const bookingId = pick(p, 'bookingId');
    const userId = pick(p, 'userId');
    if (!isUuid(userId)) return;
    await this.notificationsService.send({
      userId,
      templateKey: 'trip.departure_wait',
      variables: {
        route: pick(p, 'routeName') ?? '',
        departure_time: pick(p, 'departureTime') ?? '',
        wait_minutes: pick(p, 'waitMinutes') ?? '5',
      },
      data: { booking_id: bookingId ?? '', route: bookingId ? `/tracking/${bookingId}` : '' },
      idempotencyKey: `trip.departure_wait:${bookingId ?? userId}`,
    });
  }

  /**
   * booking.schedule_changed {bookingId, userId, tripInstanceId, routeName,
   * oldDate, oldTime, newDate, newTime} — the administration moved the unit
   * (and this booking) to another schedule. CRITICAL: ignores preferences.
   */
  private async onBookingScheduleChanged({ payload: p }: EventEnvelope): Promise<void> {
    const bookingId = pick(p, 'bookingId');
    const userId = pick(p, 'userId');
    if (!isUuid(userId)) return;
    await this.notificationsService.send({
      userId,
      templateKey: 'booking.schedule_changed',
      variables: {
        route: pick(p, 'routeName') ?? '',
        old_date: pick(p, 'oldDate') ?? '',
        old_time: pick(p, 'oldTime') ?? '',
        new_date: pick(p, 'newDate') ?? '',
        new_time: pick(p, 'newTime') ?? '',
      },
      data: { booking_id: bookingId ?? '', route: bookingId ? `/trips/${bookingId}` : '' },
      idempotencyKey: `booking.schedule_changed:${bookingId}:${pick(p, 'newDate') ?? ''}:${pick(p, 'newTime') ?? ''}`,
    });
  }

  /**
   * trip.schedule_change_decided {driverId, tripInstanceId, approved, routeName,
   * newDate, newTime, note} → driver.
   */
  private async onTripScheduleChangeDecided({ payload: p }: EventEnvelope): Promise<void> {
    const driverId = pick(p, 'driverId');
    if (!isUuid(driverId)) return;
    const approved = String((p as Record<string, unknown>).approved) === 'true';
    await this.notificationsService.send({
      userId: driverId,
      templateKey: approved ? 'trip.schedule_change_approved' : 'trip.schedule_change_rejected',
      variables: {
        route: pick(p, 'routeName') ?? '',
        new_date: pick(p, 'newDate') ?? '',
        new_time: pick(p, 'newTime') ?? '',
        note: pick(p, 'note') ?? '',
      },
      data: { trip_id: pick(p, 'tripInstanceId') ?? '', route: '/schedule-changes' },
      idempotencyKey: `trip.schedule_change_decided:${pick(p, 'tripInstanceId') ?? ''}:${pick(p, 'newDate') ?? ''}:${pick(p, 'newTime') ?? ''}:${approved}`,
    });
  }

  /** driver.tip_received {driverId, bookingId, amount, currency} → driver. */
  private async onDriverTipReceived({ payload: p }: EventEnvelope): Promise<void> {
    const driverId = pick(p, 'driverId');
    if (!isUuid(driverId)) return;
    const amount = Number(pick(p, 'amount') ?? 0);
    if (!(amount > 0)) return;
    await this.notificationsService.send({
      userId: driverId,
      templateKey: 'driver.tip_received',
      variables: { amount: amount.toFixed(2) },
      data: { booking_id: pick(p, 'bookingId') ?? '', route: '/earnings' },
      idempotencyKey: `driver.tip_received:${driverId}:${pick(p, 'bookingId') ?? ''}`,
    });
  }

  /** booking.emergency_cancelled {bookingId, userId, refundAmount, reason} (driver went offline) */
  private async onBookingEmergencyCancelled(
    event: EventEnvelope,
  ): Promise<void> {
    const p = event.payload;
    const bookingId = pick(p, 'bookingId');
    const userId = pick(p, 'userId');
    await this.onBookingStatus(event, 'CANCELLED_SYSTEM');
    if (!isUuid(userId)) return;

    await this.notificationsService.send({
      userId,
      templateKey: 'booking.cancelled',
      variables: {
        reason: pick(p, 'reason') ?? 'Incidencia con el conductor',
        refund_amount: money(pick(p, 'refundAmount')) ?? '0.00',
        currency: 'USD',
      },
      data: {
        booking_id: bookingId ?? '',
        route: bookingId ? `/trips/${bookingId}` : '',
      },
      idempotencyKey: `booking.cancelled:${bookingId}`,
    });
  }

  /**
   * booking.no_show {bookingId, userId, driverId, tripInstanceId, noShowFee,
   * driverEarning, platformEarning, waitMinutes}
   */
  private async onBookingNoShow(event: EventEnvelope): Promise<void> {
    const p = event.payload;
    const bookingId = pick(p, 'bookingId');
    const userId = pick(p, 'userId');
    await this.onBookingStatus(event, 'NO_SHOW');
    if (!isUuid(userId)) {
      this.logger.warn(`booking.no_show ${bookingId} without userId — skipped`);
      return;
    }

    await this.notificationsService.send({
      userId,
      templateKey: 'booking.no_show',
      variables: {
        fee: money(pick(p, 'noShowFee')) ?? '0.00',
        currency: 'USD',
        wait_minutes: pick(p, 'waitMinutes') ?? '',
      },
      data: {
        booking_id: bookingId ?? '',
        route: bookingId ? `/trips/${bookingId}` : '',
      },
      idempotencyKey: `booking.no_show:${bookingId}`,
    });
  }

  /** trip.started {tripInstanceId, driverId, startedAt} — fan out to the trip's passengers. */
  private async onTripStarted({ payload: p }: EventEnvelope): Promise<void> {
    const tripId = pick(p, 'tripInstanceId');
    if (!isUuid(tripId)) return;
    await this.recipients.setTripState(
      tripId,
      'IN_PROGRESS',
      uuidOrUndefined(pick(p, 'driverId')),
    );

    const passengers = await this.resolveTripPassengers(tripId, p);
    for (const r of passengers) {
      await this.notificationsService.send({
        userId: r.userId,
        templateKey: 'trip.started',
        variables: { eta_destination: pick(p, 'etaDestinationMinutes') ?? '' },
        data: {
          trip_id: tripId,
          booking_id: r.bookingId ?? '',
          route: r.bookingId ? `/tracking/${r.bookingId}` : '',
        },
        idempotencyKey: `trip.started:${tripId}:${r.userId}`,
      });
    }
  }

  /** trip.completed {tripInstanceId, driverId, completedAt, passengersCount} — fan out. */
  private async onTripCompleted({ payload: p }: EventEnvelope): Promise<void> {
    const tripId = pick(p, 'tripInstanceId');
    if (!isUuid(tripId)) return;
    await this.recipients.setTripState(
      tripId,
      'COMPLETED',
      uuidOrUndefined(pick(p, 'driverId')),
    );

    const passengers = await this.resolveTripPassengers(tripId, p);
    for (const r of passengers) {
      await this.notificationsService.send({
        userId: r.userId,
        templateKey: 'trip.completed',
        variables: {
          fare: money(r.fare ?? undefined) ?? '',
          currency: r.currency ?? 'USD',
          trip_id: tripId,
        },
        data: {
          trip_id: tripId,
          booking_id: r.bookingId ?? '',
          route: r.bookingId ? `/trips/${r.bookingId}` : '',
        },
        idempotencyKey: `trip.completed:${tripId}:${r.userId}`,
      });
      if (r.bookingId) {
        await this.recipients.updateBooking(r.bookingId, { status: 'COMPLETED' });
      }
    }
  }

  /**
   * trip.driver_arrived — booking-service emits ONE event per passenger with a
   * flat snake_case payload {passenger_id, booking_id, trip_id, stop_id,
   * driver_id, wait_minutes, arrived_at}. A trip-level variant without
   * passenger_id (tripInstanceId only) is fanned out via the projection.
   * Idempotency is per booking so every passenger on the trip is notified.
   */
  private async onTripDriverArrived({ payload: p }: EventEnvelope): Promise<void> {
    const tripId = uuidOrUndefined(pick(p, 'trip_id', 'tripInstanceId', 'trip_instance_id'));
    const passengerId = uuidOrUndefined(pick(p, 'passenger_id', 'userId'));
    const bookingId = uuidOrUndefined(pick(p, 'booking_id', 'bookingId'));

    const recipients: Array<{ userId: string; bookingId: string | null }> = passengerId
      ? [
          {
            userId: passengerId,
            bookingId:
              bookingId ??
              null,
          },
        ]
      : tripId
        ? await this.resolveTripPassengers(tripId, p)
        : [];

    for (const r of recipients) {
      const key = r.bookingId ?? `${tripId ?? 'trip'}:${r.userId}`;
      await this.notificationsService.send({
        userId: r.userId,
        templateKey: 'trip.driver_arrived',
        variables: { wait_minutes: pick(p, 'wait_minutes') ?? '' },
        data: {
          trip_id: tripId ?? '',
          booking_id: r.bookingId ?? '',
          stop_id: pick(p, 'stop_id') ?? '',
          route: r.bookingId ? `/tracking/${r.bookingId}` : '',
        },
        idempotencyKey: `trip.driver_arrived:${key}`,
      });
    }
  }

  /**
   * trip.driver_reassigned {tripInstanceId, routeId, scheduleId, departureDate,
   * departureTime, tripStatus, oldDriverId, oldVehicleId, newDriverId,
   * newVehicleId, reason: "GPS_TIMEOUT", passengerIds: [...], bookingIds: [...]}
   * (passengerIds[i] owns bookingIds[i]).
   */
  private async onTripDriverReassigned({ payload: p, eventId }: EventEnvelope): Promise<void> {
    const tripId = uuidOrUndefined(pick(p, 'tripInstanceId'));
    const newDriverId = uuidOrUndefined(pick(p, 'newDriverId'));
    const oldDriverId = uuidOrUndefined(pick(p, 'oldDriverId'));
    if (!tripId) return;

    const pairs = pairPassengersWithBookings(p);
    const inProgress = pick(p, 'tripStatus') === 'IN_PROGRESS';
    if (newDriverId) {
      await this.recipients.reassignTripDriver({
        tripInstanceId: tripId,
        newDriverId,
        inProgress,
        bookings: pairs.filter((x): x is { userId: string; bookingId: string } => !!x.bookingId),
      });
    }

    const recipients = pairs.length > 0 ? pairs : await this.resolveTripPassengers(tripId, p);
    const departureDate = pick(p, 'departureDate') ?? '';
    const departureTime = (pick(p, 'departureTime') ?? '').slice(0, 5);
    const reassignmentId = newDriverId ?? eventId ?? 'unknown';

    for (const r of recipients) {
      await this.notificationsService.send({
        userId: r.userId,
        templateKey: 'trip.driver_reassigned',
        variables: { departure_date: departureDate, departure_time: departureTime },
        data: {
          trip_id: tripId,
          booking_id: r.bookingId ?? '',
          route: r.bookingId ? `/tracking/${r.bookingId}` : '',
        },
        idempotencyKey: `trip.driver_reassigned:${r.bookingId ?? `${tripId}:${r.userId}`}:${reassignmentId}`,
      });
    }

    if (newDriverId) {
      await this.notificationsService.send({
        userId: newDriverId,
        templateKey: 'trip.driver_reassigned_new_driver',
        variables: {
          departure_date: departureDate,
          departure_time: departureTime,
          passenger_count: String(recipients.length),
          in_progress: inProgress ? 'true' : '',
        },
        data: { trip_id: tripId },
        idempotencyKey: `trip.driver_reassigned:new:${tripId}:${newDriverId}`,
      });
    }

    if (oldDriverId && oldDriverId !== newDriverId) {
      await this.notificationsService.send({
        userId: oldDriverId,
        templateKey: 'trip.driver_reassigned_old_driver',
        variables: { departure_date: departureDate, departure_time: departureTime },
        data: { trip_id: tripId },
        idempotencyKey: `trip.driver_reassigned:old:${tripId}:${oldDriverId}`,
      });
    }
  }

  /**
   * trip.emergency_no_driver {tripInstanceId, routeId, driverId, vehicleId,
   * tripStatus: "IN_PROGRESS", lastKnownLocation: {lat, lng}, lastSeenAt,
   * secondsWithoutGps, passengerIds: [...], bookingIds: [...], reason}
   * → CRITICAL ops alert (SMS + optional e-mail, like SOS) + calm passenger notice.
   */
  private async onTripEmergencyNoDriver({ payload: p }: EventEnvelope): Promise<void> {
    const tripId = uuidOrUndefined(pick(p, 'tripInstanceId'));
    if (!tripId) return;
    const driverId = uuidOrUndefined(pick(p, 'driverId'));
    const lastSeenAt = pick(p, 'lastSeenAt') ?? 'unknown';

    const loc = p.lastKnownLocation;
    const locRec =
      typeof loc === 'object' && loc !== null ? (loc as Record<string, unknown>) : {};
    const lat = pick(locRec, 'lat');
    const lng = pick(locRec, 'lng');
    const hasLocation = Boolean(lat && lng);

    const pairs = pairPassengersWithBookings(p);
    const passengers = pairs.length > 0 ? pairs : await this.resolveTripPassengers(tripId, p);

    // Ops alert — needs a UUID owner for the notification row: the driver,
    // else the first passenger.
    const ownerId = driverId ?? passengers[0]?.userId;
    if (ownerId) {
      const opsEmail = this.config.get<string>('OPS_ALERT_EMAIL') || undefined;
      this.logger.warn(`EMERGENCY: trip ${tripId} without driver GPS since ${lastSeenAt}`);
      await this.notificationsService.send({
        userId: ownerId,
        templateKey: 'trip.emergency_no_driver',
        variables: {
          trip_id: tripId,
          driver_id: driverId ?? '-',
          seconds: pick(p, 'secondsWithoutGps') ?? '?',
          last_seen_at: lastSeenAt,
          passenger_count: String(passengers.length),
          location: hasLocation ? `${lat},${lng}` : 'sin ubicación',
          map_url: hasLocation ? `https://maps.google.com/?q=${lat},${lng}` : '',
          reason: pick(p, 'reason') ?? '',
        },
        channels: opsEmail ? ['SMS', 'EMAIL'] : ['SMS'],
        phone: this.config.get<string>('ADMIN_PHONE_NUMBER'),
        email: opsEmail,
        data: { trip_id: tripId, driver_id: driverId ?? '' },
        idempotencyKey: `trip.emergency_no_driver:${tripId}:${lastSeenAt}`,
      });
    } else {
      this.logger.error(`EMERGENCY on trip ${tripId} without driver/passenger ids — cannot persist alert`);
    }

    for (const r of passengers) {
      await this.notificationsService.send({
        userId: r.userId,
        templateKey: 'trip.emergency_passenger_notice',
        variables: {},
        data: {
          trip_id: tripId,
          booking_id: r.bookingId ?? '',
          route: r.bookingId ? `/tracking/${r.bookingId}` : '',
        },
        idempotencyKey: `trip.emergency_passenger:${r.bookingId ?? r.userId}:${tripId}:${lastSeenAt}`,
      });
    }
  }

  /**
   * Passengers of a trip instance: the payload's `passengerIds` / `passengers`
   * when the producer provides them, else the local booking projection.
   */
  private async resolveTripPassengers(
    tripId: string,
    p: Record<string, unknown>,
  ): Promise<Array<Pick<BookingRecipientRow, 'userId' | 'fare' | 'currency'> & { bookingId: string | null }>> {
    const fromPayload = extractPassengers(p);
    if (fromPayload.length > 0) {
      // Enrich with projection data (bookingId/fare) when available.
      const known = await this.recipients.findActiveBookingsByTrip(tripId);
      return fromPayload.map((x) => {
        const match = known.find(
          (k) => k.bookingId === x.bookingId || k.userId === x.userId,
        );
        return {
          userId: x.userId,
          bookingId: x.bookingId ?? match?.bookingId ?? null,
          fare: x.fare ?? match?.fare ?? null,
          currency: match?.currency ?? null,
        };
      });
    }

    const rows = await this.recipients.findActiveBookingsByTrip(tripId);
    if (rows.length === 0) {
      this.recipients.logMissing('trip', tripId);
    }
    return rows;
  }

  /**
   * SOS from a passenger/driver: alert operations by SMS (ADMIN_PHONE_NUMBER)
   * and e-mail (OPS_ALERT_EMAIL, optional). booking-service payload is
   * snake_case: {sos_id, booking_id, passenger_id, triggered_by, actor_id, lat, lng, message, ...}.
   */
  private async onSosTriggered({ payload: p }: EventEnvelope): Promise<void> {
    const lat = pick(p, 'lat');
    const lng = pick(p, 'lng');
    const bookingId = pick(p, 'booking_id') ?? '';
    const sosId = pick(p, 'sos_id') ?? '';
    const triggeredBy = pick(p, 'triggered_by');
    const hasLocation = Boolean(lat && lng);
    const variables = {
      booking_id: bookingId,
      triggered_by: triggeredBy === 'DRIVER' ? 'conductor' : 'pasajero',
      location: hasLocation ? `${lat},${lng}` : 'sin ubicación',
      map_url: hasLocation ? `https://maps.google.com/?q=${lat},${lng}` : '',
      message: pick(p, 'message') ?? '-',
    };

    const opsEmail = this.config.get<string>('OPS_ALERT_EMAIL') || undefined;
    this.logger.warn(`SOS ${sosId} on booking ${bookingId} by ${triggeredBy}`);

    const userId = pick(p, 'actor_id') ?? pick(p, 'passenger_id');
    if (!isUuid(userId)) {
      this.logger.error(`SOS ${sosId} without actor/passenger id — cannot persist alert`);
      return;
    }

    await this.notificationsService.send({
      userId,
      templateKey: 'booking.sos_triggered',
      variables,
      channels: opsEmail ? ['SMS', 'EMAIL'] : ['SMS'],
      phone: this.config.get<string>('ADMIN_PHONE_NUMBER'),
      email: opsEmail,
      data: { booking_id: bookingId, sos_id: sosId },
      idempotencyKey: `sos:${sosId}`,
    });
  }

  // ════════════════════════════════════════════════════════════════════
  // matching-service
  // ════════════════════════════════════════════════════════════════════

  /**
   * match.assigned {assignmentId, bookingId, tripInstanceId, vehicleId, driverId, seats, isNewTrip}
   * No passenger id / plate / driver name in the payload: passenger comes from
   * the booking projection.
   */
  private async onMatchAssigned({ payload: p }: EventEnvelope): Promise<void> {
    const bookingId = pick(p, 'bookingId');
    if (!isUuid(bookingId)) return;
    const tripId = uuidOrUndefined(pick(p, 'tripInstanceId'));
    const driverId = uuidOrUndefined(pick(p, 'driverId'));
    await this.recipients.updateBooking(bookingId, {
      tripInstanceId: tripId,
      driverId,
    });

    const userId =
      uuidOrUndefined(pick(p, 'userId', 'passengerId')) ??
      (await this.recipients.findBooking(bookingId))?.userId;
    if (!userId) {
      this.recipients.logMissing('booking', bookingId);
      return;
    }

    await this.notificationsService.send({
      userId,
      templateKey: 'match.assigned',
      variables: {
        vehicle_plate: pick(p, 'vehiclePlate') ?? '',
        driver_name: pick(p, 'driverName') ?? '',
        eta: pick(p, 'etaMinutes') ?? '',
      },
      data: {
        booking_id: bookingId,
        trip_id: tripId ?? '',
        driver_id: driverId ?? '',
        route: `/tracking/${bookingId}`,
      },
      idempotencyKey: `match.assigned:${pick(p, 'assignmentId') ?? bookingId}`,
    });
  }

  /** match.reassigned {assignmentId, bookingId, fromTripId, toTripId, adminId, reason} */
  private async onMatchReassigned({ payload: p }: EventEnvelope): Promise<void> {
    const bookingId = pick(p, 'bookingId');
    const toTripId = uuidOrUndefined(pick(p, 'toTripId'));
    if (!isUuid(bookingId) || !toTripId) return;
    await this.recipients.updateBooking(bookingId, { tripInstanceId: toTripId });
  }

  // ════════════════════════════════════════════════════════════════════
  // payment-service
  // ════════════════════════════════════════════════════════════════════

  /** payment.failed {transactionId, bookingId, userId, amount, currency, error} */
  private async onPaymentFailed({ payload: p }: EventEnvelope): Promise<void> {
    const userId = pick(p, 'userId');
    const bookingId = pick(p, 'bookingId') ?? '';
    const transactionId = pick(p, 'transactionId');
    if (!isUuid(userId)) {
      this.logger.warn(`payment.failed ${transactionId} without userId — skipped`);
      return;
    }

    await this.notificationsService.send({
      userId,
      templateKey: 'payment.failed',
      variables: { booking_id: bookingId },
      data: {
        booking_id: bookingId,
        transaction_id: transactionId ?? '',
        route: '/payment-methods',
      },
      idempotencyKey: `payment.failed:${transactionId ?? bookingId}`,
    });
  }

  /**
   * Passenger wallet ("saldo a favor"): wallet.credited {userId, entryId,
   * amount, expiresAt, description}, wallet.credit_forfeited {userId,
   * bookingId, amount, minHours}, wallet.expired {userId, entryId, amount}.
   */
  private async onWalletEvent(event: EventEnvelope, templateKey: string): Promise<void> {
    const p = event.payload;
    const userId = pick(p, 'userId');
    if (!isUuid(userId)) return;
    const expiresAt = pick(p, 'expiresAt');
    const expires = expiresAt
      ? new Date(expiresAt).toLocaleDateString('es-EC', {
          timeZone: 'America/Guayaquil',
          day: 'numeric',
          month: 'long',
        })
      : '';
    await this.notificationsService.send({
      userId,
      templateKey,
      variables: {
        amount: money(pick(p, 'amount')) ?? '0.00',
        expires_date: expires,
        description: pick(p, 'description') ?? '',
        min_hours: pick(p, 'minHours') ?? '',
      },
      data: { route: '/wallet', booking_id: pick(p, 'bookingId') ?? '' },
      idempotencyKey: `${templateKey}:${pick(p, 'entryId') ?? pick(p, 'bookingId') ?? event.eventId}`,
    });
  }

  // ════════════════════════════════════════════════════════════════════
  // dispatch-service (private rides) — snake_case payloads
  // ════════════════════════════════════════════════════════════════════

  /** dispatch.request_created {request_id, passenger_id, quote_id, origin_*, dest_*, origin_address, dest_address, fare, currency} */
  private async onDispatchRequestCreated({ payload: p }: EventEnvelope): Promise<void> {
    const requestId = pick(p, 'request_id');
    const passengerId = pick(p, 'passenger_id');
    if (!isUuid(requestId) || !isUuid(passengerId)) return;
    await this.recipients.upsertDispatch({
      requestId,
      passengerId,
      status: 'SEARCHING',
      fare: pick(p, 'fare'),
    });
  }

  /**
   * dispatch.new_offer {offer_id, request_id, driver_id, passenger_id, score,
   * pickup_eta_seconds, pickup_lat/lng, dest_lat/lng, pickup_address, dest_address,
   * estimated_fare, currency, distance_km, timeout_seconds, expires_at}
   */
  /**
   * dispatch.scheduled_reserved | dispatch.scheduled_released
   * {request_id, passenger_id, driver_id, scheduled_at, pickup_address?} → passenger.
   */
  private async onDispatchScheduledReservation(
    { eventId, payload: p }: EventEnvelope,
    templateKey: 'dispatch.scheduled_reserved' | 'dispatch.scheduled_released',
  ): Promise<void> {
    const passengerId = pick(p, 'passenger_id');
    if (!isUuid(passengerId)) return;
    const requestId = pick(p, 'request_id') ?? '';
    const raw = pick(p, 'scheduled_at');
    const pickupTime = raw
      ? new Date(raw).toLocaleString('es-EC', {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: 'America/Guayaquil',
        })
      : '';
    await this.notificationsService.send({
      userId: passengerId,
      templateKey,
      variables: {
        pickup_time: pickupTime,
        pickup_address: pick(p, 'pickup_address') ?? '',
      },
      data: { request_id: requestId, route: `/private-ride/tracking/${requestId}` },
      idempotencyKey: `${templateKey}:${requestId}:${eventId ?? pick(p, 'driver_id') ?? ''}`,
    });
  }

  private async onDispatchOffer({ payload: p }: EventEnvelope): Promise<void> {
    const driverId = pick(p, 'driver_id');
    const requestId = pick(p, 'request_id') ?? '';
    const offerId = pick(p, 'offer_id');
    if (!isUuid(driverId)) return;

    const timeout =
      pick(p, 'timeout_seconds') ?? secondsUntil(pick(p, 'expires_at')) ?? '30';
    const etaSeconds = Number(pick(p, 'pickup_eta_seconds'));
    const dispatch = isUuid(requestId)
      ? await this.recipients.findDispatch(requestId)
      : null;

    await this.notificationsService.send({
      userId: driverId,
      templateKey: 'dispatch.offer',
      variables: {
        timeout,
        pickup_address: pick(p, 'pickup_address') ?? '',
        estimated_fare:
          money(pick(p, 'estimated_fare') ?? dispatch?.fare ?? undefined) ?? '',
        pickup_eta_minutes: Number.isFinite(etaSeconds)
          ? String(Math.max(1, Math.round(etaSeconds / 60)))
          : '',
      },
      data: {
        request_id: requestId,
        offer_id: offerId ?? '',
        expires_at: pick(p, 'expires_at') ?? '',
      },
      idempotencyKey: `dispatch.offer:${offerId ?? `${requestId}:${driverId}`}`,
    });
  }

  /** dispatch.driver_assigned {request_id, driver_id, offer_id} */
  private async onDispatchAssigned({ payload: p }: EventEnvelope): Promise<void> {
    const requestId = pick(p, 'request_id');
    const driverId = uuidOrUndefined(pick(p, 'driver_id'));
    if (!isUuid(requestId)) return;

    await this.recipients.upsertDispatch({
      requestId,
      passengerId: uuidOrUndefined(pick(p, 'passenger_id')),
      driverId,
      status: 'ASSIGNED',
    });
    const passengerId = await this.dispatchPassenger(requestId, p);
    if (!passengerId) return;

    await this.notificationsService.send({
      userId: passengerId,
      templateKey: 'dispatch.driver_assigned',
      variables: {
        driver_name: pick(p, 'driver_name') ?? '',
        vehicle_plate: pick(p, 'vehicle_plate') ?? '',
        eta: pick(p, 'eta_minutes') ?? '',
      },
      data: {
        request_id: requestId,
        driver_id: driverId ?? '',
        route: `/private-ride/tracking/${requestId}`,
      },
      idempotencyKey: `dispatch.assigned:${requestId}`,
    });
  }

  /** dispatch.driver_arrived {request_id, driver_id, passenger_id, wait_minutes, wait_seconds, arrived_at}. */
  private async onDispatchDriverArrived({ payload: p }: EventEnvelope): Promise<void> {
    const requestId = pick(p, 'request_id');
    if (!isUuid(requestId)) return;
    await this.recipients.upsertDispatch({
      requestId,
      passengerId: uuidOrUndefined(pick(p, 'passenger_id')),
      driverId: uuidOrUndefined(pick(p, 'driver_id')),
      status: 'DRIVER_ARRIVED',
    });
    const passengerId = await this.dispatchPassenger(requestId, p);
    if (!passengerId) return;

    await this.notificationsService.send({
      userId: passengerId,
      templateKey: 'dispatch.driver_arrived',
      // Minutes the driver waits (catalog PRIVATE_RIDE_WAIT_MINUTES, set by dispatch).
      variables: { wait_minutes: pick(p, 'wait_minutes') ?? '' },
      data: {
        request_id: requestId,
        driver_id: pick(p, 'driver_id') ?? '',
        route: `/private-ride/tracking/${requestId}`,
      },
      idempotencyKey: `dispatch.arrived:${requestId}`,
    });
  }

  /** dispatch.completed (expected {request_id, passenger_id?, driver_id?, fare, currency}) — not produced yet. */
  private async onDispatchCompleted({ payload: p }: EventEnvelope): Promise<void> {
    const requestId = pick(p, 'request_id');
    if (!isUuid(requestId)) return;
    await this.recipients.upsertDispatch({
      requestId,
      passengerId: uuidOrUndefined(pick(p, 'passenger_id')),
      driverId: uuidOrUndefined(pick(p, 'driver_id')),
      status: 'COMPLETED',
    });
    const known = await this.recipients.findDispatch(requestId);
    const passengerId = uuidOrUndefined(pick(p, 'passenger_id')) ?? known?.passengerId;
    const driverId = uuidOrUndefined(pick(p, 'driver_id')) ?? known?.driverId ?? undefined;
    const variables = {
      fare: money(pick(p, 'final_fare', 'fare') ?? known?.fare ?? undefined) ?? '',
      currency: pick(p, 'currency') ?? 'USD',
      request_id: requestId,
    };

    if (passengerId) {
      await this.notificationsService.send({
        userId: passengerId,
        templateKey: 'dispatch.completed',
        variables,
        data: { request_id: requestId },
        idempotencyKey: `dispatch.completed:passenger:${requestId}`,
      });
    } else {
      this.recipients.logMissing('dispatch request', requestId);
    }

    if (driverId) {
      await this.notificationsService.send({
        userId: driverId,
        templateKey: 'dispatch.completed',
        variables,
        data: { request_id: requestId },
        idempotencyKey: `dispatch.completed:driver:${requestId}`,
      });
    }
  }

  /**
   * dispatch.cancelled {request_id, passenger_id, driver_id|null, reason,
   * cancelled_by: CLIENT|DRIVER|SYSTEM, previous_status, cancellation_fee,
   * currency, no_show, cancelled_at}. Older events may only carry
   * {request_id, reason} (system cancel).
   * Passenger (CLIENT) cancel → notify the assigned driver (if any).
   * Driver / system cancel   → notify the passenger.
   */
  private async onDispatchCancelled({ payload: p }: EventEnvelope): Promise<void> {
    const requestId = pick(p, 'request_id');
    if (!isUuid(requestId)) return;
    const cancelledBy = pick(p, 'cancelled_by') ?? 'SYSTEM';
    const known = await this.recipients.findDispatch(requestId);
    await this.recipients.upsertDispatch({
      requestId,
      passengerId: uuidOrUndefined(pick(p, 'passenger_id')),
      status: 'CANCELLED',
    });

    const passengerId =
      uuidOrUndefined(pick(p, 'passenger_id')) ?? known?.passengerId;
    const driverId = uuidOrUndefined(pick(p, 'driver_id')) ?? known?.driverId ?? undefined;
    const byPassenger = cancelledBy === 'CLIENT' || cancelledBy === 'PASSENGER';
    const affectedUserId = byPassenger ? driverId : passengerId;

    if (!affectedUserId) {
      if (!byPassenger) this.recipients.logMissing('dispatch request', requestId);
      return; // passenger cancelled before any driver was assigned
    }

    await this.notificationsService.send({
      userId: affectedUserId,
      templateKey: 'dispatch.cancelled',
      variables: {
        reason: humanReason(pick(p, 'reason')),
        cancelled_by: byPassenger
          ? 'el pasajero'
          : cancelledBy === 'DRIVER'
            ? 'el conductor'
            : 'el sistema',
        no_show: pick(p, 'no_show') === 'true' ? 'true' : '',
        cancellation_fee: money(pick(p, 'cancellation_fee')) ?? '0.00',
        currency: pick(p, 'currency') ?? 'USD',
      },
      data: {
        request_id: requestId,
        ...(byPassenger ? {} : { route: '/private-ride' }),
      },
      idempotencyKey: `dispatch.cancelled:${requestId}:${affectedUserId}`,
    });
  }

  /** dispatch.trip_started {request_id, passenger_id, driver_id, started_at, dest_address, dest_lat, dest_lng} */
  private async onDispatchTripStarted({ payload: p }: EventEnvelope): Promise<void> {
    const requestId = pick(p, 'request_id');
    if (!isUuid(requestId)) return;
    await this.recipients.upsertDispatch({
      requestId,
      passengerId: uuidOrUndefined(pick(p, 'passenger_id')),
      driverId: uuidOrUndefined(pick(p, 'driver_id')),
      status: 'ON_TRIP',
    });
    const passengerId = await this.dispatchPassenger(requestId, p);
    if (!passengerId) return;

    await this.notificationsService.send({
      userId: passengerId,
      templateKey: 'dispatch.trip_started',
      variables: { dest_address: pick(p, 'dest_address') ?? '' },
      data: {
        request_id: requestId,
        route: `/private-ride/tracking/${requestId}`,
      },
      idempotencyKey: `dispatch.trip_started:${requestId}`,
    });
  }

  /**
   * dispatch.driver_cancelled {request_id, passenger_id, driver_id, reason,
   * cancelled_by: "DRIVER", previous_status, reassigning, cancelled_at}
   * The driver dropped the ride; dispatch looks for another driver.
   */
  private async onDispatchDriverCancelled({ payload: p, eventId }: EventEnvelope): Promise<void> {
    const requestId = pick(p, 'request_id');
    if (!isUuid(requestId)) return;
    const driverId = pick(p, 'driver_id') ?? 'driver';
    await this.recipients.upsertDispatch({
      requestId,
      passengerId: uuidOrUndefined(pick(p, 'passenger_id')),
      status: 'SEARCHING',
    });
    const passengerId = await this.dispatchPassenger(requestId, p);
    if (!passengerId) return;

    await this.notificationsService.send({
      userId: passengerId,
      templateKey: 'dispatch.driver_cancelled',
      variables: {
        reassigning: pick(p, 'reassigning') === 'false' ? '' : 'true',
        reason: pick(p, 'reason') ?? '',
      },
      data: {
        request_id: requestId,
        route: `/private-ride/tracking/${requestId}`,
      },
      // A request may be dropped by several drivers in a row.
      idempotencyKey: `dispatch.driver_cancelled:${requestId}:${eventId ?? driverId}`,
    });
  }

  private async dispatchPassenger(
    requestId: string,
    p: Record<string, unknown>,
  ): Promise<string | undefined> {
    const fromPayload = uuidOrUndefined(pick(p, 'passenger_id'));
    if (fromPayload) return fromPayload;
    const known = await this.recipients.findDispatch(requestId);
    if (!known) this.recipients.logMissing('dispatch request', requestId);
    return known?.passengerId;
  }

  // ════════════════════════════════════════════════════════════════════
  // location-service
  // ════════════════════════════════════════════════════════════════════

  /**
   * location.driver_went_offline {driverId, timestamp}
   * Fired for EVERY online driver whose GPS TTL expires; ops are alerted only
   * when the driver has an active trip (shared trip or private ride).
   */
  private async onDriverWentOffline({ payload: p, timestamp }: EventEnvelope): Promise<void> {
    const driverId = pick(p, 'driverId', 'driver_id');
    if (!isUuid(driverId)) return;

    const tripId =
      uuidOrUndefined(pick(p, 'tripInstanceId', 'trip_id')) ??
      (await this.recipients.findActiveTripForDriver(driverId)) ??
      (await this.recipients.hasActiveDispatchForDriver(driverId)) ??
      undefined;
    if (!tripId) {
      this.logger.debug(`Driver ${driverId} went offline with no active trip — no alert`);
      return;
    }

    const at = pick(p, 'timestamp') ?? timestamp ?? '';
    await this.notificationsService.send({
      userId: driverId,
      templateKey: 'location.driver_went_offline',
      variables: { driver_id: driverId, trip_id: tripId },
      phone: this.config.get<string>('ADMIN_PHONE_NUMBER'),
      data: { driver_id: driverId, trip_id: tripId },
      idempotencyKey: `driver_offline:${driverId}:${tripId}:${at.slice(0, 16)}`,
    });
  }
}

// ── helpers ──────────────────────────────────────────────────────────────

/** passengerIds[i] ↔ bookingIds[i] (booking-service Caso 5E events). */
function pairPassengersWithBookings(
  p: Record<string, unknown>,
): Array<{ userId: string; bookingId: string | null }> {
  const passengers = Array.isArray(p.passengerIds) ? p.passengerIds : [];
  const bookings = Array.isArray(p.bookingIds) ? p.bookingIds : [];
  const out: Array<{ userId: string; bookingId: string | null }> = [];
  const seen = new Set<string>();
  passengers.forEach((id, i) => {
    if (typeof id !== 'string' || !isUuid(id)) return;
    const b = bookings[i];
    const bookingId = typeof b === 'string' && isUuid(b) ? b : null;
    const key = bookingId ?? id;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ userId: id, bookingId });
  });
  return out;
}

function uuidOrUndefined(value: string | undefined): string | undefined {
  return isUuid(value) ? value : undefined;
}

/** Seconds from now until an RFC3339 timestamp (min 1), or undefined. */
function secondsUntil(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const ms = Date.parse(iso) - Date.now();
  if (!Number.isFinite(ms)) return undefined;
  return String(Math.max(1, Math.round(ms / 1000)));
}

function humanReason(reason: string | undefined): string {
  if (reason === 'NO_DRIVERS_AVAILABLE')
    return 'ningún conductor la aceptó a tiempo. No se te cobró nada; puedes pedirla de nuevo o programarla';
  return reason ?? '';
}

/**
 * Accepts `passengerIds: string[]` or `passengers: [{userId|passengerId, bookingId?, fare?}]`.
 */
function extractPassengers(
  p: Record<string, unknown>,
): Array<{ userId: string; bookingId?: string; fare?: string }> {
  const out: Array<{ userId: string; bookingId?: string; fare?: string }> = [];
  const ids = p.passengerIds ?? p.passenger_ids;
  if (Array.isArray(ids)) {
    for (const id of ids) {
      if (typeof id === 'string' && isUuid(id)) out.push({ userId: id });
    }
  }
  const list = p.passengers;
  if (Array.isArray(list)) {
    for (const item of list) {
      if (typeof item !== 'object' || item === null) continue;
      const rec = item as Record<string, unknown>;
      const userId = pick(rec, 'userId', 'passengerId', 'user_id', 'passenger_id');
      if (!isUuid(userId)) continue;
      out.push({
        userId,
        bookingId: uuidOrUndefined(pick(rec, 'bookingId', 'booking_id')),
        fare: pick(rec, 'fare', 'lockedFare'),
      });
    }
  }
  return out;
}

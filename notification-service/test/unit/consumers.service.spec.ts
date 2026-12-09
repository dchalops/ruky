import { ConsumersService } from '../../src/modules/consumers/consumers.service';
import {
  isUuid,
  parseEnvelope,
} from '../../src/modules/consumers/event-envelope';
import {
  BookingRecipientRow,
  DispatchRecipientRow,
} from '../../src/modules/consumers/recipient-directory.service';

const PASSENGER = '11111111-1111-4111-8111-111111111111';
const PASSENGER_2 = '22222222-2222-4222-8222-222222222222';
const DRIVER = '33333333-3333-4333-8333-333333333333';
const BOOKING = '44444444-4444-4444-8444-444444444444';
const BOOKING_2 = '55555555-5555-4555-8555-555555555555';
const TRIP = '66666666-6666-4666-8666-666666666666';
const REQUEST = '77777777-7777-4777-8777-777777777777';
const TX = '88888888-8888-4888-8888-888888888888';
const OFFER = '99999999-9999-4999-8999-999999999999';

/** Envelope exactly as the Go outbox workers publish it. */
function envelope(
  eventType: string,
  payload: Record<string, unknown>,
  source = 'booking-service',
) {
  return {
    event_id: 42,
    event_type: eventType,
    aggregate_type: 'booking',
    aggregate_id: BOOKING,
    payload,
    timestamp: '2026-11-17T10:00:00Z',
    metadata: { source_service: source },
  };
}

/** In-memory stand-in for the projection repository. */
class FakeDirectory {
  bookings = new Map<string, BookingRecipientRow>();
  trips = new Map<string, { driverId?: string; status: string }>();
  dispatches = new Map<string, DispatchRecipientRow>();

  async upsertBooking(i: {
    bookingId: string;
    userId: string;
    tripInstanceId?: string;
    driverId?: string;
    status: string;
    fare?: string;
    currency?: string;
  }) {
    const prev = this.bookings.get(i.bookingId);
    this.bookings.set(i.bookingId, {
      bookingId: i.bookingId,
      userId: i.userId,
      tripInstanceId: i.tripInstanceId ?? prev?.tripInstanceId ?? null,
      driverId: i.driverId ?? prev?.driverId ?? null,
      status: i.status,
      fare: i.fare ?? prev?.fare ?? null,
      currency: i.currency ?? prev?.currency ?? null,
    });
  }
  async updateBooking(id: string, d: { status?: string; tripInstanceId?: string; driverId?: string }) {
    const prev = this.bookings.get(id);
    if (!prev) return;
    this.bookings.set(id, {
      ...prev,
      ...(d.status ? { status: d.status } : {}),
      ...(d.tripInstanceId ? { tripInstanceId: d.tripInstanceId } : {}),
      ...(d.driverId ? { driverId: d.driverId } : {}),
    });
  }
  async findBooking(id: string) {
    return this.bookings.get(id) ?? null;
  }
  async findActiveBookingsByTrip(tripId: string) {
    return [...this.bookings.values()].filter(
      (b) => b.tripInstanceId === tripId && !b.status.startsWith('CANCELLED') && b.status !== 'NO_SHOW',
    );
  }
  async setTripState(tripId: string, status: string, driverId?: string) {
    this.trips.set(tripId, { status, driverId });
  }
  async findActiveTripForDriver(driverId: string) {
    for (const [id, t] of this.trips) {
      if (t.driverId === driverId && t.status === 'IN_PROGRESS') return id;
    }
    return null;
  }
  async upsertDispatch(i: { requestId: string; passengerId?: string; driverId?: string; status: string; fare?: string }) {
    const prev = this.dispatches.get(i.requestId);
    if (!prev && !i.passengerId) return;
    this.dispatches.set(i.requestId, {
      requestId: i.requestId,
      passengerId: i.passengerId ?? prev!.passengerId,
      driverId: i.driverId ?? prev?.driverId ?? null,
      status: i.status,
      fare: i.fare ?? prev?.fare ?? null,
    });
  }
  async findDispatch(id: string) {
    return this.dispatches.get(id) ?? null;
  }
  reassigned: Array<{ tripInstanceId: string; newDriverId: string; inProgress: boolean; bookings: unknown[] }> = [];
  async reassignTripDriver(i: { tripInstanceId: string; newDriverId: string; inProgress: boolean; bookings: Array<{ bookingId: string; userId: string }> }) {
    this.reassigned.push(i);
    for (const b of i.bookings) {
      if (!this.bookings.has(b.bookingId)) {
        await this.upsertBooking({ bookingId: b.bookingId, userId: b.userId, tripInstanceId: i.tripInstanceId, status: 'ASSIGNED' });
      }
    }
    for (const [id, b] of this.bookings) {
      if (b.tripInstanceId === i.tripInstanceId) this.bookings.set(id, { ...b, driverId: i.newDriverId });
    }
    if (i.inProgress) this.trips.set(i.tripInstanceId, { status: 'IN_PROGRESS', driverId: i.newDriverId });
  }
  async hasActiveDispatchForDriver(driverId: string) {
    for (const d of this.dispatches.values()) {
      if (d.driverId === driverId && ['ASSIGNED', 'DRIVER_ARRIVED', 'ON_TRIP'].includes(d.status)) {
        return d.requestId;
      }
    }
    return null;
  }
  logMissing() {}
}

describe('event-envelope', () => {
  it('unwraps the outbox envelope', () => {
    const e = parseEnvelope(envelope('booking.cancelled', { bookingId: BOOKING }));
    expect(e.eventType).toBe('booking.cancelled');
    expect(e.sourceService).toBe('booking-service');
    expect(e.payload).toEqual({ bookingId: BOOKING });
  });

  it('treats a bare object as the payload (legacy producers)', () => {
    expect(parseEnvelope({ userId: PASSENGER }).payload).toEqual({ userId: PASSENGER });
  });

  it('does not mistake a business field named payload for an envelope', () => {
    const raw = { payload: { a: 1 }, userId: PASSENGER };
    expect(parseEnvelope(raw).payload).toBe(raw);
  });

  it('rejects nil / malformed uuids', () => {
    expect(isUuid('00000000-0000-0000-0000-000000000000')).toBe(false);
    expect(isUuid('nope')).toBe(false);
    expect(isUuid(PASSENGER)).toBe(true);
  });
});

describe('ConsumersService', () => {
  let service: ConsumersService;
  let send: jest.Mock;
  let dir: FakeDirectory;
  const config = {
    get: jest.fn((key: string): string | undefined =>
      key === 'ADMIN_PHONE_NUMBER' ? '+593999999999' : key === 'OPS_ALERT_EMAIL' ? '' : undefined,
    ),
  };

  beforeEach(() => {
    send = jest.fn().mockResolvedValue(undefined);
    dir = new FakeDirectory();
    service = new ConsumersService(
      { subscribe: jest.fn() } as any,
      { send } as any,
      dir as any,
      config as any,
    );
  });

  const sentTo = () => send.mock.calls.map((c) => c[0]);

  it('binds the exchanges / routing keys the producers really publish', () => {
    const keys = service.getBindings().map((b) => `${b.exchange}/${b.routingKey}`);
    expect(keys).toEqual(
      expect.arrayContaining([
        'booking.events/booking.created',
        'booking.events/booking.cancelled',
        'booking.events/booking.no_show',
        'booking.events/booking.sos_triggered',
        'booking.events/trip.started',
        'booking.events/trip.completed',
        'matching.events/match.assigned',
        'payment.events/payment.failed',
        'dispatch.events/dispatch.request_created',
        'dispatch.events/dispatch.new_offer',
        'dispatch.events/dispatch.driver_assigned',
        'dispatch.events/dispatch.cancelled',
        'dispatch.events/dispatch.trip_started',
        'dispatch.events/dispatch.driver_cancelled',
        'dispatch.events/dispatch.driver_arrived',
        'dispatch.events/dispatch.completed',
        'location.events/location.driver_went_offline',
      ]),
    );
    expect(keys).not.toContain('dispatch.events/dispatch.offer');
    const queues = service.getBindings().map((b) => b.queue);
    expect(new Set(queues).size).toBe(queues.length);
  });

  it('booking.cancelled → passenger (userId) with refund data', async () => {
    await service.handleEvent(
      'booking.events',
      'booking.cancelled',
      envelope('booking.cancelled', {
        bookingId: BOOKING,
        userId: PASSENGER,
        tripInstanceId: TRIP,
        driverId: DRIVER,
        transactionId: TX,
        refundAmount: '3.5',
        feeCharged: '0',
        policy: 'FULL_REFUND',
        reason: 'Cambio de planes',
        cancelledBy: PASSENGER,
      }),
    );
    expect(sentTo()).toEqual([
      expect.objectContaining({
        userId: PASSENGER,
        templateKey: 'booking.cancelled',
        variables: expect.objectContaining({ refund_amount: '3.50', reason: 'Cambio de planes' }),
        data: expect.objectContaining({ booking_id: BOOKING, route: `/trips/${BOOKING}` }),
        idempotencyKey: `booking.cancelled:${BOOKING}`,
      }),
    ]);
  });

  it('booking.no_show → passenger with noShowFee', async () => {
    await service.handleEvent(
      'booking.events',
      'booking.no_show',
      envelope('booking.no_show', {
        bookingId: BOOKING,
        userId: PASSENGER,
        driverId: DRIVER,
        tripInstanceId: TRIP,
        noShowFee: '1.2',
        waitMinutes: 5,
      }),
    );
    expect(sentTo()[0]).toMatchObject({
      userId: PASSENGER,
      templateKey: 'booking.no_show',
      variables: { fee: '1.20', wait_minutes: '5' },
    });
  });

  it('booking.emergency_cancelled → passenger, booking.cancelled template', async () => {
    await service.handleEvent(
      'booking.events',
      'booking.emergency_cancelled',
      envelope('booking.emergency_cancelled', {
        bookingId: BOOKING,
        userId: PASSENGER,
        refundAmount: '2',
        reason: 'driver_offline',
      }),
    );
    expect(sentTo()[0]).toMatchObject({ userId: PASSENGER, templateKey: 'booking.cancelled' });
  });

  it('trip.started fans out to the passengers known from booking.created', async () => {
    for (const [booking, user, fare] of [
      [BOOKING, PASSENGER, '1.50'],
      [BOOKING_2, PASSENGER_2, '2.00'],
    ]) {
      await service.handleEvent(
        'booking.events',
        'booking.created',
        envelope('booking.created', {
          bookingId: booking,
          tripInstanceId: TRIP,
          driverId: DRIVER,
          userId: user,
          seats: 1,
          lockedFare: fare,
          currency: 'USD',
        }),
      );
    }
    expect(send).not.toHaveBeenCalled();

    await service.handleEvent(
      'booking.events',
      'trip.started',
      envelope('trip.started', { tripInstanceId: TRIP, driverId: DRIVER, startedAt: '2026-11-17T10:00:00Z' }),
    );
    expect(sentTo().map((s) => s.userId).sort()).toEqual([PASSENGER, PASSENGER_2].sort());
    expect(sentTo()[0]).toMatchObject({
      templateKey: 'trip.started',
      idempotencyKey: expect.stringContaining(`trip.started:${TRIP}:`),
    });
    expect(dir.trips.get(TRIP)).toEqual({ status: 'IN_PROGRESS', driverId: DRIVER });
  });

  it('trip.completed uses each passenger fare and skips cancelled bookings', async () => {
    await dir.upsertBooking({ bookingId: BOOKING, userId: PASSENGER, tripInstanceId: TRIP, status: 'BOARDED', fare: '1.5', currency: 'USD' });
    await dir.upsertBooking({ bookingId: BOOKING_2, userId: PASSENGER_2, tripInstanceId: TRIP, status: 'CANCELLED' });

    await service.handleEvent(
      'booking.events',
      'trip.completed',
      envelope('trip.completed', { tripInstanceId: TRIP, driverId: DRIVER, completedAt: 'x', passengersCount: 1 }),
    );
    expect(sentTo()).toHaveLength(1);
    expect(sentTo()[0]).toMatchObject({
      userId: PASSENGER,
      templateKey: 'trip.completed',
      variables: { fare: '1.50', currency: 'USD', trip_id: TRIP },
      data: { booking_id: BOOKING, route: `/trips/${BOOKING}` },
    });
  });

  it('trip events prefer passengerIds from the payload when present', async () => {
    await service.handleEvent(
      'booking.events',
      'trip.started',
      envelope('trip.started', { tripInstanceId: TRIP, driverId: DRIVER, passengerIds: [PASSENGER_2] }),
    );
    expect(sentTo().map((s) => s.userId)).toEqual([PASSENGER_2]);
  });

  it('trip.driver_arrived (one event per passenger) uses booking_id for idempotency', async () => {
    for (const [user, booking] of [[PASSENGER, BOOKING], [PASSENGER_2, BOOKING_2]]) {
      await service.handleEvent(
        'booking.events',
        'trip.driver_arrived',
        envelope('trip.driver_arrived', {
          passenger_id: user, booking_id: booking, trip_id: TRIP, stop_id: OFFER,
          driver_id: DRIVER, wait_minutes: '3', arrived_at: '2026-11-17T10:00:00Z',
        }),
      );
    }
    expect(sentTo().map((s) => [s.userId, s.idempotencyKey])).toEqual([
      [PASSENGER, `trip.driver_arrived:${BOOKING}`],
      [PASSENGER_2, `trip.driver_arrived:${BOOKING_2}`],
    ]);
    expect(sentTo()[0]).toMatchObject({
      variables: { wait_minutes: '3' },
      data: { route: `/tracking/${BOOKING}`, trip_id: TRIP },
    });
  });

  describe('Caso 5E (driver lost GPS)', () => {
    const NEW_DRIVER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

    it('trip.driver_reassigned notifies passengers (per booking), new and old driver, and updates projections', async () => {
      await service.handleEvent(
        'booking.events',
        'trip.driver_reassigned',
        envelope('trip.driver_reassigned', {
          tripInstanceId: TRIP, routeId: OFFER, scheduleId: OFFER, departureDate: '2026-11-18',
          departureTime: '07:30:00', tripStatus: 'IN_PROGRESS', oldDriverId: DRIVER, oldVehicleId: OFFER,
          newDriverId: NEW_DRIVER, newVehicleId: OFFER, reason: 'GPS_TIMEOUT',
          passengerIds: [PASSENGER, PASSENGER_2], bookingIds: [BOOKING, BOOKING_2],
        }),
      );
      const calls = sentTo();
      expect(calls.map((c) => [c.userId, c.templateKey])).toEqual([
        [PASSENGER, 'trip.driver_reassigned'],
        [PASSENGER_2, 'trip.driver_reassigned'],
        [NEW_DRIVER, 'trip.driver_reassigned_new_driver'],
        [DRIVER, 'trip.driver_reassigned_old_driver'],
      ]);
      expect(calls[0]).toMatchObject({
        variables: { departure_time: '07:30' },
        data: { booking_id: BOOKING, route: `/tracking/${BOOKING}` },
        idempotencyKey: `trip.driver_reassigned:${BOOKING}:${NEW_DRIVER}`,
      });
      expect(calls[1].idempotencyKey).toBe(`trip.driver_reassigned:${BOOKING_2}:${NEW_DRIVER}`);
      expect(calls[2].variables).toMatchObject({ passenger_count: '2', in_progress: 'true' });
      expect(dir.trips.get(TRIP)).toEqual({ status: 'IN_PROGRESS', driverId: NEW_DRIVER });
      expect(dir.bookings.get(BOOKING)?.driverId).toBe(NEW_DRIVER);

      // later trip events reach the new driver's trip: offline alert for the new driver
      send.mockClear();
      await service.handleEvent(
        'location.events',
        'location.driver_went_offline',
        envelope('location.driver_went_offline', { driverId: NEW_DRIVER, timestamp: 't' }, 'location-service'),
      );
      expect(sentTo()[0]).toMatchObject({ userId: NEW_DRIVER, variables: { trip_id: TRIP } });
    });

    it('trip.emergency_no_driver sends a CRITICAL ops alert with map link and calm passenger notices', async () => {
      await service.handleEvent(
        'booking.events',
        'trip.emergency_no_driver',
        envelope('trip.emergency_no_driver', {
          tripInstanceId: TRIP, routeId: OFFER, driverId: DRIVER, vehicleId: OFFER, tripStatus: 'IN_PROGRESS',
          lastKnownLocation: { lat: -0.1807, lng: -78.4678 }, lastSeenAt: '2026-11-18T12:00:00Z',
          secondsWithoutGps: 300, passengerIds: [PASSENGER, PASSENGER_2], bookingIds: [BOOKING, BOOKING_2],
          reason: 'GPS_TIMEOUT_NO_REPLACEMENT',
        }),
      );
      const calls = sentTo();
      expect(calls[0]).toMatchObject({
        userId: DRIVER,
        templateKey: 'trip.emergency_no_driver',
        channels: ['SMS'],
        phone: '+593999999999',
        variables: expect.objectContaining({
          seconds: '300',
          passenger_count: '2',
          location: '-0.1807,-78.4678',
          map_url: 'https://maps.google.com/?q=-0.1807,-78.4678',
        }),
        idempotencyKey: `trip.emergency_no_driver:${TRIP}:2026-11-18T12:00:00Z`,
      });
      expect(calls.slice(1).map((c) => [c.userId, c.templateKey, c.data.booking_id])).toEqual([
        [PASSENGER, 'trip.emergency_passenger_notice', BOOKING],
        [PASSENGER_2, 'trip.emergency_passenger_notice', BOOKING_2],
      ]);
    });

    it('trip.emergency_no_driver adds the ops e-mail when OPS_ALERT_EMAIL is set', async () => {
      config.get.mockImplementation((k: string) =>
        k === 'ADMIN_PHONE_NUMBER' ? '+593999999999' : k === 'OPS_ALERT_EMAIL' ? 'ops@ruky.ec' : undefined,
      );
      await service.handleEvent(
        'booking.events',
        'trip.emergency_no_driver',
        envelope('trip.emergency_no_driver', {
          tripInstanceId: TRIP, driverId: DRIVER, lastKnownLocation: null, lastSeenAt: 'x',
          passengerIds: [], bookingIds: [],
        }),
      );
      expect(sentTo()[0]).toMatchObject({
        channels: ['SMS', 'EMAIL'],
        email: 'ops@ruky.ec',
        variables: expect.objectContaining({ location: 'sin ubicación', map_url: '' }),
      });
      config.get.mockImplementation((k: string) =>
        k === 'ADMIN_PHONE_NUMBER' ? '+593999999999' : k === 'OPS_ALERT_EMAIL' ? '' : undefined,
      );
    });
  });

  it('match.assigned resolves the passenger from the booking projection', async () => {
    await dir.upsertBooking({ bookingId: BOOKING, userId: PASSENGER, status: 'PAID' });
    await service.handleEvent(
      'matching.events',
      'match.assigned',
      envelope(
        'match.assigned',
        { assignmentId: OFFER, bookingId: BOOKING, tripInstanceId: TRIP, vehicleId: '', driverId: DRIVER, seats: 1, isNewTrip: false },
        'matching-service',
      ),
    );
    expect(sentTo()[0]).toMatchObject({
      userId: PASSENGER,
      templateKey: 'match.assigned',
      data: { booking_id: BOOKING, trip_id: TRIP, route: `/tracking/${BOOKING}` },
    });
    expect(dir.bookings.get(BOOKING)?.tripInstanceId).toBe(TRIP);
  });

  it('match.assigned for an unknown booking sends nothing', async () => {
    await service.handleEvent(
      'matching.events',
      'match.assigned',
      envelope('match.assigned', { bookingId: BOOKING, tripInstanceId: TRIP }, 'matching-service'),
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('payment.failed → userId (envelope and legacy bare payload)', async () => {
    const payload = { transactionId: TX, bookingId: BOOKING, userId: PASSENGER, amount: 2.5, error: {} };
    await service.handleEvent('payment.events', 'payment.failed', envelope('payment.failed', payload, 'payment-service'));
    await service.handleEvent('payment.events', 'payment.failed', payload);
    expect(sentTo()).toHaveLength(2);
    for (const s of sentTo()) {
      expect(s).toMatchObject({
        userId: PASSENGER,
        templateKey: 'payment.failed',
        idempotencyKey: `payment.failed:${TX}`,
        data: expect.objectContaining({ route: '/payment-methods' }),
      });
    }
  });

  it('dispatch.new_offer → driver_id with fare from request_created', async () => {
    await service.handleEvent(
      'dispatch.events',
      'dispatch.request_created',
      envelope('dispatch.request_created', { request_id: REQUEST, passenger_id: PASSENGER, fare: '7.5' }, 'dispatch-service'),
    );
    await service.handleEvent(
      'dispatch.events',
      'dispatch.new_offer',
      envelope(
        'dispatch.new_offer',
        {
          offer_id: OFFER,
          request_id: REQUEST,
          driver_id: DRIVER,
          score: 0.9,
          pickup_eta_seconds: 240,
          expires_at: new Date(Date.now() + 20_000).toISOString(),
        },
        'dispatch-service',
      ),
    );
    expect(sentTo()[0]).toMatchObject({
      userId: DRIVER,
      templateKey: 'dispatch.offer',
      variables: expect.objectContaining({ estimated_fare: '7.50', pickup_eta_minutes: '4' }),
      data: expect.objectContaining({ request_id: REQUEST, offer_id: OFFER }),
      idempotencyKey: `dispatch.offer:${OFFER}`,
    });
    expect(Number(sentTo()[0].variables.timeout)).toBeGreaterThan(15);
  });

  it('dispatch.new_offer uses the producer fields (timeout_seconds, pickup_address, estimated_fare)', async () => {
    await service.handleEvent(
      'dispatch.events',
      'dispatch.new_offer',
      envelope(
        'dispatch.new_offer',
        {
          offer_id: OFFER, request_id: REQUEST, driver_id: DRIVER, passenger_id: PASSENGER,
          score: 0.8, pickup_eta_seconds: 90, pickup_address: 'Av. Amazonas', estimated_fare: '7.40',
          currency: 'USD', distance_km: 3.1, timeout_seconds: 25, expires_at: null,
        },
        'dispatch-service',
      ),
    );
    expect(sentTo()[0]).toMatchObject({
      userId: DRIVER,
      variables: expect.objectContaining({ timeout: '25', pickup_address: 'Av. Amazonas', estimated_fare: '7.40' }),
    });
  });

  it('dispatch.trip_started → passenger', async () => {
    await service.handleEvent(
      'dispatch.events',
      'dispatch.trip_started',
      envelope('dispatch.trip_started', { request_id: REQUEST, passenger_id: PASSENGER, driver_id: DRIVER, dest_address: 'El Ejido' }, 'dispatch-service'),
    );
    expect(sentTo()[0]).toMatchObject({
      userId: PASSENGER,
      templateKey: 'dispatch.trip_started',
      variables: { dest_address: 'El Ejido' },
    });
    expect(dir.dispatches.get(REQUEST)?.status).toBe('ON_TRIP');
  });

  it('dispatch.driver_cancelled → passenger, one notification per event', async () => {
    const evt = envelope(
      'dispatch.driver_cancelled',
      { request_id: REQUEST, passenger_id: PASSENGER, driver_id: DRIVER, reason: 'x', cancelled_by: 'DRIVER', reassigning: true },
      'dispatch-service',
    );
    await service.handleEvent('dispatch.events', 'dispatch.driver_cancelled', evt);
    expect(sentTo()[0]).toMatchObject({
      userId: PASSENGER,
      templateKey: 'dispatch.driver_cancelled',
      variables: { reassigning: 'true', reason: 'x' },
      idempotencyKey: `dispatch.driver_cancelled:${REQUEST}:42`,
    });
  });

  it('dispatch.cancelled by the driver → passenger', async () => {
    await service.handleEvent(
      'dispatch.events',
      'dispatch.cancelled',
      envelope(
        'dispatch.cancelled',
        { request_id: REQUEST, passenger_id: PASSENGER, driver_id: DRIVER, cancelled_by: 'DRIVER', cancellation_fee: '0.00', no_show: false },
        'dispatch-service',
      ),
    );
    expect(sentTo()[0]).toMatchObject({
      userId: PASSENGER,
      variables: expect.objectContaining({ cancelled_by: 'el conductor', no_show: '' }),
    });
  });

  it('dispatch.driver_assigned → passenger from the request projection', async () => {
    await dir.upsertDispatch({ requestId: REQUEST, passengerId: PASSENGER, status: 'SEARCHING' });
    await service.handleEvent(
      'dispatch.events',
      'dispatch.driver_assigned',
      envelope('dispatch.driver_assigned', { request_id: REQUEST, driver_id: DRIVER, offer_id: OFFER }, 'dispatch-service'),
    );
    expect(sentTo()[0]).toMatchObject({
      userId: PASSENGER,
      templateKey: 'dispatch.driver_assigned',
      data: { request_id: REQUEST, driver_id: DRIVER, route: `/private-ride/tracking/${REQUEST}` },
    });
    expect(dir.dispatches.get(REQUEST)?.driverId).toBe(DRIVER);
  });

  it('dispatch.cancelled by the passenger → assigned driver', async () => {
    await dir.upsertDispatch({ requestId: REQUEST, passengerId: PASSENGER, driverId: DRIVER, status: 'ASSIGNED' });
    await service.handleEvent(
      'dispatch.events',
      'dispatch.cancelled',
      envelope(
        'dispatch.cancelled',
        { request_id: REQUEST, passenger_id: PASSENGER, reason: 'x', cancelled_by: 'CLIENT', cancellation_fee: '1' },
        'dispatch-service',
      ),
    );
    expect(sentTo()[0]).toMatchObject({ userId: DRIVER, templateKey: 'dispatch.cancelled' });
  });

  it('dispatch.cancelled by the system → passenger', async () => {
    await dir.upsertDispatch({ requestId: REQUEST, passengerId: PASSENGER, status: 'SEARCHING' });
    await service.handleEvent(
      'dispatch.events',
      'dispatch.cancelled',
      envelope('dispatch.cancelled', { request_id: REQUEST, reason: 'NO_DRIVERS_AVAILABLE' }, 'dispatch-service'),
    );
    expect(sentTo()[0]).toMatchObject({
      userId: PASSENGER,
      variables: expect.objectContaining({ reason: expect.stringContaining('ningún conductor la aceptó a tiempo') }),
    });
  });

  it('trip.departure_wait → the passenger learns how long the driver waits', async () => {
    await service.handleEvent(
      'booking.events',
      'trip.departure_wait',
      envelope(
        'trip.departure_wait',
        { bookingId: BOOKING, userId: PASSENGER, routeName: 'MM-01', departureTime: '07:30', waitMinutes: 7 },
        'booking-service',
      ),
    );
    expect(sentTo()[0]).toMatchObject({
      userId: PASSENGER,
      templateKey: 'trip.departure_wait',
      variables: { route: 'MM-01', departure_time: '07:30', wait_minutes: '7' },
    });
  });

  it('dispatch.driver_arrived tells the passenger the wait minutes', async () => {
    await service.handleEvent(
      'dispatch.events',
      'dispatch.driver_arrived',
      envelope(
        'dispatch.driver_arrived',
        { request_id: REQUEST, passenger_id: PASSENGER, driver_id: DRIVER, wait_minutes: 5 },
        'dispatch-service',
      ),
    );
    expect(sentTo()[0]).toMatchObject({
      userId: PASSENGER,
      templateKey: 'dispatch.driver_arrived',
      variables: { wait_minutes: '5' },
    });
  });

  it('dispatch.cancelled by the passenger before assignment notifies nobody', async () => {
    await service.handleEvent(
      'dispatch.events',
      'dispatch.cancelled',
      envelope('dispatch.cancelled', { request_id: REQUEST, passenger_id: PASSENGER, cancelled_by: 'CLIENT' }, 'dispatch-service'),
    );
    expect(send).not.toHaveBeenCalled();
  });

  it('dispatch.completed (not produced yet) notifies passenger and driver', async () => {
    await dir.upsertDispatch({ requestId: REQUEST, passengerId: PASSENGER, driverId: DRIVER, status: 'ON_TRIP', fare: '9' });
    await service.handleEvent(
      'dispatch.events',
      'dispatch.completed',
      envelope('dispatch.completed', { request_id: REQUEST }, 'dispatch-service'),
    );
    expect(sentTo().map((s) => s.userId)).toEqual([PASSENGER, DRIVER]);
    expect(sentTo()[0].variables.fare).toBe('9.00');
  });

  it('location.driver_went_offline alerts ops only with an active trip', async () => {
    const offline = envelope('location.driver_went_offline', { driverId: DRIVER, timestamp: '2026-11-17T10:05:00Z' }, 'location-service');

    await service.handleEvent('location.events', 'location.driver_went_offline', offline);
    expect(send).not.toHaveBeenCalled();

    await dir.setTripState(TRIP, 'IN_PROGRESS', DRIVER);
    await service.handleEvent('location.events', 'location.driver_went_offline', offline);
    expect(sentTo()[0]).toMatchObject({
      userId: DRIVER,
      templateKey: 'location.driver_went_offline',
      variables: { driver_id: DRIVER, trip_id: TRIP },
      phone: '+593999999999',
    });
  });

  it('booking.sos_triggered still unwraps the snake_case envelope', async () => {
    await service.handleEvent(
      'booking.events',
      'booking.sos_triggered',
      envelope('booking.sos_triggered', {
        sos_id: OFFER,
        booking_id: BOOKING,
        passenger_id: PASSENGER,
        triggered_by: 'PASSENGER',
        actor_id: PASSENGER,
        lat: '-0.18',
        lng: '-78.48',
        message: 'ayuda',
      }),
    );
    expect(sentTo()[0]).toMatchObject({
      userId: PASSENGER,
      templateKey: 'booking.sos_triggered',
      channels: ['SMS'],
      variables: expect.objectContaining({ location: '-0.18,-78.48', triggered_by: 'pasajero' }),
      idempotencyKey: `sos:${OFFER}`,
    });
  });

  it('ignores events without a usable recipient id', async () => {
    await service.handleEvent(
      'booking.events',
      'booking.cancelled',
      envelope('booking.cancelled', { bookingId: BOOKING, userId: '00000000-0000-0000-0000-000000000000' }),
    );
    await service.handleEvent('payment.events', 'payment.failed', envelope('payment.failed', { transactionId: TX }));
    expect(send).not.toHaveBeenCalled();
  });
});

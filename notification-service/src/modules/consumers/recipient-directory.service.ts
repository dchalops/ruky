import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/prisma/prisma.service';

/** Booking statuses that still expect trip notifications. */
const ACTIVE_BOOKING_STATUSES = [
  'PENDING_PAYMENT',
  'CREATED',
  'CONFIRMED',
  'PAID',
  'ASSIGNED',
  'BOARDED',
];

export interface BookingRecipientRow {
  bookingId: string;
  userId: string;
  tripInstanceId: string | null;
  driverId: string | null;
  status: string;
  fare: string | null;
  currency: string | null;
}

export interface DispatchRecipientRow {
  requestId: string;
  passengerId: string;
  driverId: string | null;
  status: string;
  fare: string | null;
}

/**
 * Local read-model built from producer events (event-carried state transfer).
 *
 * Trip-level events (trip.started / trip.completed) and assignment events
 * (match.assigned, dispatch.driver_assigned) do not carry the passenger id, so
 * notification-service remembers who owns each booking / private-ride request
 * from the events that DO carry it (booking.created, dispatch.request_created).
 */
@Injectable()
export class RecipientDirectoryService {
  private readonly logger = new Logger(RecipientDirectoryService.name);

  constructor(private readonly prisma: PrismaService) {}

  // ── Bookings ─────────────────────────────────────────────────────────

  async upsertBooking(input: {
    bookingId: string;
    userId: string;
    tripInstanceId?: string;
    driverId?: string;
    status: string;
    fare?: string;
    currency?: string;
  }): Promise<void> {
    await this.prisma.bookingRecipient.upsert({
      where: { bookingId: input.bookingId },
      create: {
        bookingId: input.bookingId,
        userId: input.userId,
        tripInstanceId: input.tripInstanceId ?? null,
        driverId: input.driverId ?? null,
        status: input.status,
        fare: input.fare ?? null,
        currency: input.currency ?? null,
      },
      update: {
        userId: input.userId,
        status: input.status,
        ...(input.tripInstanceId ? { tripInstanceId: input.tripInstanceId } : {}),
        ...(input.driverId ? { driverId: input.driverId } : {}),
        ...(input.fare ? { fare: input.fare } : {}),
        ...(input.currency ? { currency: input.currency } : {}),
      },
    });
  }

  /** Updates fields of a known booking; unknown bookings are ignored. */
  async updateBooking(
    bookingId: string,
    data: { status?: string; tripInstanceId?: string; driverId?: string },
  ): Promise<void> {
    const clean = Object.fromEntries(
      Object.entries(data).filter(([, v]) => v !== undefined),
    );
    if (Object.keys(clean).length === 0) return;
    await this.prisma.bookingRecipient.updateMany({
      where: { bookingId },
      data: clean,
    });
  }

  async findBooking(bookingId: string): Promise<BookingRecipientRow | null> {
    return this.prisma.bookingRecipient.findUnique({ where: { bookingId } });
  }

  /** Passengers with a live booking on the trip instance. */
  async findActiveBookingsByTrip(
    tripInstanceId: string,
  ): Promise<BookingRecipientRow[]> {
    return this.prisma.bookingRecipient.findMany({
      where: { tripInstanceId, status: { in: ACTIVE_BOOKING_STATUSES } },
    });
  }

  // ── Trips ────────────────────────────────────────────────────────────

  async setTripState(
    tripInstanceId: string,
    status: 'IN_PROGRESS' | 'COMPLETED',
    driverId?: string,
  ): Promise<void> {
    await this.prisma.tripState.upsert({
      where: { tripInstanceId },
      create: { tripInstanceId, status, driverId: driverId ?? null },
      update: { status, ...(driverId ? { driverId } : {}) },
    });
  }

  async findActiveTripForDriver(driverId: string): Promise<string | null> {
    const trip = await this.prisma.tripState.findFirst({
      where: { driverId, status: 'IN_PROGRESS' },
      orderBy: { updatedAt: 'desc' },
    });
    return trip?.tripInstanceId ?? null;
  }

  // ── Dispatch (private rides) ─────────────────────────────────────────

  async upsertDispatch(input: {
    requestId: string;
    passengerId?: string;
    driverId?: string;
    status: string;
    fare?: string;
  }): Promise<void> {
    if (!input.passengerId) {
      // Can't create a row without the passenger; only update an existing one.
      await this.prisma.dispatchRecipient.updateMany({
        where: { requestId: input.requestId },
        data: {
          status: input.status,
          ...(input.driverId ? { driverId: input.driverId } : {}),
        },
      });
      return;
    }
    await this.prisma.dispatchRecipient.upsert({
      where: { requestId: input.requestId },
      create: {
        requestId: input.requestId,
        passengerId: input.passengerId,
        driverId: input.driverId ?? null,
        status: input.status,
        fare: input.fare ?? null,
      },
      update: {
        passengerId: input.passengerId,
        status: input.status,
        ...(input.driverId ? { driverId: input.driverId } : {}),
        ...(input.fare ? { fare: input.fare } : {}),
      },
    });
  }

  async findDispatch(requestId: string): Promise<DispatchRecipientRow | null> {
    return this.prisma.dispatchRecipient.findUnique({ where: { requestId } });
  }

  async hasActiveDispatchForDriver(driverId: string): Promise<string | null> {
    const req = await this.prisma.dispatchRecipient.findFirst({
      where: {
        driverId,
        status: { in: ['ASSIGNED', 'DRIVER_ARRIVED', 'ON_TRIP'] },
      },
      orderBy: { updatedAt: 'desc' },
    });
    return req?.requestId ?? null;
  }

  /**
   * Caso 5E reassignment: later trip events must reach the new driver.
   * Unknown bookings of the trip are registered from the event's pairs.
   */
  async reassignTripDriver(input: {
    tripInstanceId: string;
    newDriverId: string;
    inProgress: boolean;
    bookings: Array<{ bookingId: string; userId: string }>;
  }): Promise<void> {
    if (input.bookings.length > 0) {
      await this.prisma.bookingRecipient.createMany({
        data: input.bookings.map((b) => ({
          bookingId: b.bookingId,
          userId: b.userId,
          tripInstanceId: input.tripInstanceId,
          driverId: input.newDriverId,
          status: input.inProgress ? 'BOARDED' : 'ASSIGNED',
        })),
        skipDuplicates: true,
      });
    }
    await this.prisma.bookingRecipient.updateMany({
      where: { tripInstanceId: input.tripInstanceId },
      data: { driverId: input.newDriverId },
    });
    if (input.inProgress) {
      await this.setTripState(input.tripInstanceId, 'IN_PROGRESS', input.newDriverId);
    } else {
      await this.prisma.tripState.updateMany({
        where: { tripInstanceId: input.tripInstanceId },
        data: { driverId: input.newDriverId },
      });
    }
  }

  logMissing(what: string, id: string | undefined): void {
    this.logger.warn(
      `No recipient known for ${what} ${id ?? '(missing id)'} — event produced before the projection existed or producer omitted the id`,
    );
  }
}

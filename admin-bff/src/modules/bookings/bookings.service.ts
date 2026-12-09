import { Injectable, Logger } from '@nestjs/common';
import { BookingServiceClient, BookingView } from '../../clients/booking.client';
import { CatalogServiceClient } from '../../clients/catalog.client';
import { AuthAdminClient } from '../../clients/auth-admin.client';

/** booking-service status (state machine) → simplified admin-web status. */
const STATUS_TO_ADMIN: Record<string, string> = {
  PENDING_PAYMENT: 'CONFIRMED',
  PAID: 'CONFIRMED',
  ASSIGNED: 'CONFIRMED',
  DRIVER_ON_WAY: 'CONFIRMED',
  DRIVER_ARRIVED: 'CONFIRMED',
  ON_BOARD: 'BOARDED',
  COMPLETED: 'COMPLETED',
  CANCELLED_CLIENT: 'CANCELLED',
  CANCELLED_SYSTEM: 'CANCELLED',
  REFUNDED: 'CANCELLED',
  NO_SHOW: 'NO_SHOW',
};

/** admin-web status filter → booking-service statuses (comma separated). */
function toServiceStatuses(adminStatus?: string): string | undefined {
  if (!adminStatus) return undefined;
  const statuses = Object.entries(STATUS_TO_ADMIN)
    .filter(([, admin]) => admin === adminStatus)
    .map(([svc]) => svc);
  // Unknown value: pass through so raw booking-service statuses also work.
  return statuses.length ? statuses.join(',') : adminStatus;
}

export interface ListBookingsQuery {
  page?: number;
  limit?: number;
  search?: string;
  status?: string;
  dateFrom?: string;
  dateTo?: string;
  sortDir?: string;
  userId?: string;
  driverId?: string;
  vehicleId?: string;
}

interface UserSummary {
  firstName?: string;
  lastName?: string;
  phone?: string;
}

@Injectable()
export class BookingsService {
  private readonly logger = new Logger(BookingsService.name);

  constructor(
    private readonly bookingClient: BookingServiceClient,
    private readonly catalogClient: CatalogServiceClient,
    private readonly userClient: AuthAdminClient,
  ) {}

  async list(query: ListBookingsQuery, token: string) {
    const limit = query.limit ?? 20;
    const res = await this.bookingClient.listBookings(
      {
        page: query.page,
        limit,
        search: query.search,
        status: toServiceStatuses(query.status),
        dateFrom: query.dateFrom,
        dateTo: query.dateTo,
        sortDir: query.sortDir,
        userId: query.userId,
        driverId: query.driverId,
        vehicleId: query.vehicleId,
      },
      token,
    );
    const page = res ?? { data: [], total: 0, page: query.page ?? 1, limit, totalPages: 0 };
    return { ...page, data: await this.enrich(page.data ?? [], token) };
  }

  async getById(id: string, token: string) {
    const booking = await this.bookingClient.getBooking(id, token);
    if (!booking) return null;
    const [enriched] = await this.enrich([booking], token);
    return enriched;
  }

  /** Adds route/stop/client names. Best effort: falls back to IDs on failure. */
  private async enrich(items: BookingView[], token: string) {
    const routeIds = [...new Set(items.map((b) => b.routeId))];
    const userIds = [...new Set(items.map((b) => b.userId))];

    const [routes, stopsByRoute, users] = await Promise.all([
      this.mapSettled(routeIds, (id) => this.catalogClient.getRoute(id)),
      this.mapSettled(routeIds, (id) => this.catalogClient.getRouteStops(id)),
      this.mapSettled(userIds, (id) => this.userClient.getUser(id, token) as Promise<UserSummary | null>),
    ]);

    return items.map((b) => {
      const stops = stopsByRoute.get(b.routeId) ?? [];
      const stopName = (id: string) => stops.find((s) => s.id === id)?.name ?? id;
      const user = users.get(b.userId);
      const clientName = user
        ? [user.firstName, user.lastName].filter(Boolean).join(' ') || user.phone || b.userId
        : b.userId;

      return {
        id: b.id,
        routeId: b.routeId,
        routeName: routes.get(b.routeId)?.name ?? b.routeId,
        tripInstanceId: b.tripInstanceId,
        userId: b.userId,
        clientName,
        clientPhone: user?.phone ?? '',
        boardingStopName: stopName(b.pickupStopId),
        alightingStopName: stopName(b.dropoffStopId),
        passengers: b.seats,
        totalAmount: Number(b.finalFare ?? b.lockedFare ?? 0),
        currency: b.currency,
        status: STATUS_TO_ADMIN[b.status] ?? b.status,
        rawStatus: b.status,
        paymentId: b.paymentId ?? null,
        paymentMethod: b.paymentId ? 'CARD' : 'PENDING',
        departureDate: b.departureDate,
        departureTime: b.departureTime,
        createdAt: b.createdAt,
      };
    });
  }

  private async mapSettled<T>(ids: string[], fn: (id: string) => Promise<T | null>) {
    const out = new Map<string, T>();
    const results = await Promise.allSettled(ids.map((id) => fn(id)));
    results.forEach((r, i) => {
      if (r.status === 'fulfilled' && r.value) out.set(ids[i], r.value);
      else if (r.status === 'rejected') this.logger.warn(`enrich failed for ${ids[i]}: ${r.reason}`);
    });
    return out;
  }
}

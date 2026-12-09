import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ServiceClient } from './service-client';
import { RedisService } from '../infrastructure/redis/redis.service';
import { CircuitBreakerService } from '../infrastructure/circuit-breaker/circuit-breaker.service';

export interface BookingView {
  id: string;
  tripInstanceId: string;
  userId: string;
  seats: number;
  pickupStopId: string;
  dropoffStopId: string;
  status: string;
  lockedFare: string;
  finalFare?: string;
  currency: string;
  paymentId?: string;
  createdAt: string;
  routeId: string;
  departureDate: string;
  departureTime: string;
}

export interface BookingListResponse {
  data: BookingView[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

@Injectable()
export class BookingServiceClient extends ServiceClient {
  constructor(
    config: ConfigService,
    redis: RedisService,
    cbService: CircuitBreakerService,
  ) {
    super(
      'booking',
      config.getOrThrow<string>('BOOKING_SERVICE_URL'),
      redis,
      cbService,
    );
  }

  async getActiveBookingsCount(): Promise<number> {
    const data = await this.fetchWithBreaker<{ count: number }>(
      '/api/v1/bookings/count?status=ACTIVE',
      'kpi:active_bookings',
      30,
    );
    return data?.count ?? 0;
  }

  async getNewBookingsTodayCount(): Promise<number> {
    // booking-service reads a bare date as midnight in Quito (UTC-5), so send Quito's calendar date.
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Guayaquil' }).format(new Date());
    const data = await this.fetchWithBreaker<{ count: number }>(
      `/api/v1/bookings/count?createdAfter=${today}`,
      'kpi:new_bookings_today',
      30,
    );
    return data?.count ?? 0;
  }

  async listBookings(params: Record<string, string | number | undefined>, token: string) {
    const query = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') query.set(k, String(v));
    }
    const qs = query.toString();
    return this.fetchWithAuth<BookingListResponse>(`/api/v1/bookings${qs ? `?${qs}` : ''}`, token);
  }

  async getBooking(id: string, token: string) {
    return this.fetchWithAuth<BookingView>(`/api/v1/bookings/${encodeURIComponent(id)}`, token);
  }

  async getTripForDriver(driverId: string): Promise<string | null> {
    const data = await this.fetchWithBreaker<{ tripInstanceId: string }>(
      `/api/v1/trips/active?driverId=${driverId}`,
      `trip:driver:${driverId}`,
      10,
    );
    return data?.tripInstanceId ?? null;
  }
}

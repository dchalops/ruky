import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface BookingInfo {
  id: string;
  status: string;
  passengerId: string;
  driverId: string | null;
}

@Injectable()
export class BookingClient {
  private readonly logger = new Logger(BookingClient.name);
  private readonly baseUrl: string;
  private readonly dispatchUrl?: string;

  constructor(private readonly config: ConfigService) {
    this.baseUrl = this.config.getOrThrow<string>('BOOKING_SERVICE_URL');
    this.dispatchUrl = this.config.get<string>('DISPATCH_SERVICE_URL');
  }

  /**
   * Fetches a booking from booking-service. booking-service requires a JWT and
   * only returns bookings the caller owns or drives (or any for staff), so the
   * caller's `Authorization` header must be forwarded.
   */
  async getBooking(
    bookingId: string,
    authorization?: string,
  ): Promise<BookingInfo | null> {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (authorization) headers['Authorization'] = authorization;

      const response = await fetch(
        `${this.baseUrl}/api/v1/bookings/${bookingId}`,
        { headers, signal: AbortSignal.timeout(2000) },
      );

      if (!response.ok) {
        // Not a shared-route booking: it may be a private ride (dispatch).
        return this.getPrivateRide(bookingId, headers);
      }
      const data = await response.json();
      return {
        id: data.id,
        status: data.status,
        // booking-service exposes the passenger as `userId`
        passengerId: data.userId ?? data.passengerId ?? data.passenger_id,
        driverId: data.driverId ?? data.driver_id ?? null,
      };
    } catch (error) {
      this.logger.error(`Failed to fetch booking ${bookingId}`, error);
      return null;
    }
  }

  /**
   * Private ride from dispatch-service (`GET /api/v1/dispatch/request/:id`,
   * caller's JWT: only its passenger, its driver or staff can see it), with
   * the same shape as a booking so it can be rated / reported.
   */
  private async getPrivateRide(
    requestId: string,
    headers: Record<string, string>,
  ): Promise<BookingInfo | null> {
    if (!this.dispatchUrl) return null;
    try {
      const response = await fetch(
        `${this.dispatchUrl}/api/v1/dispatch/request/${requestId}`,
        { headers, signal: AbortSignal.timeout(2000) },
      );
      if (!response.ok) return null;
      const data = await response.json();
      return {
        id: data.request_id ?? data.id,
        status: data.status,
        passengerId: data.passenger_id,
        driverId: data.driver_id ?? null,
      };
    } catch (error) {
      this.logger.error(`Failed to fetch private ride ${requestId}`, error);
      return null;
    }
  }

  async usersSharedBooking(
    userId1: string,
    userId2: string,
  ): Promise<boolean> {
    try {
      const response = await fetch(
        `${this.baseUrl}/api/v1/bookings?participantIds=${userId1},${userId2}&limit=1`,
        {
          headers: { 'Content-Type': 'application/json' },
          signal: AbortSignal.timeout(2000),
        },
      );

      if (!response.ok) return false;
      const data = await response.json();
      return Array.isArray(data) ? data.length > 0 : (data.total ?? 0) > 0;
    } catch (error) {
      this.logger.error('Failed to verify shared booking', error);
      return false;
    }
  }
}

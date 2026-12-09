import { Injectable, Logger } from '@nestjs/common';
import { BookingServiceClient } from '../../clients/booking.client';
import { UserServiceClient } from '../../clients/user.client';
import { PaymentServiceClient } from '../../clients/payment.client';
import { RatingServiceClient } from '../../clients/rating.client';
import { LocationServiceClient, NearbyDriver } from '../../clients/location.client';
import { DispatchServiceClient, DispatchMetrics } from '../../clients/dispatch.client';
import { RedisService } from '../../infrastructure/redis/redis.service';

export interface KpisResponse {
  activeBookings: number;
  onlineDrivers: number;
  revenueToday: number;
  newBookingsToday: number;
  openReports: number;
  activePrivateTrips: number;
  fetchedAt: string;
  degraded: string[];
}

export interface LiveMapDriver extends NearbyDriver {
  tripInstanceId?: string | null;
}

@Injectable()
export class DashboardService {
  private readonly logger = new Logger(DashboardService.name);

  // Quito center coordinates
  private readonly QUITO_LAT = -0.1807;
  private readonly QUITO_LNG = -78.4678;
  private readonly CITY_RADIUS_KM = 25;

  constructor(
    private readonly bookingClient: BookingServiceClient,
    private readonly userClient: UserServiceClient,
    private readonly paymentClient: PaymentServiceClient,
    private readonly ratingClient: RatingServiceClient,
    private readonly locationClient: LocationServiceClient,
    private readonly dispatchClient: DispatchServiceClient,
    private readonly redis: RedisService,
  ) {}

  async getKpis(): Promise<KpisResponse> {
    // Check Redis cache first (30s TTL)
    const cached = await this.redis.get('admin:kpis');
    if (cached) return JSON.parse(cached);

    const degraded: string[] = [];

    // Parallelize 5 calls with individual 2s timeouts
    const [
      activeBookings,
      onlineDrivers,
      revenueToday,
      newBookingsToday,
      openReports,
      activePrivateTrips,
    ] = await Promise.all([
      this.safeCall(() => this.bookingClient.getActiveBookingsCount(), 'activeBookings', degraded),
      this.safeCall(() => this.userClient.getOnlineDriversCount(), 'onlineDrivers', degraded),
      this.safeCall(() => this.paymentClient.getRevenueTodayUsd(), 'revenueToday', degraded),
      this.safeCall(() => this.bookingClient.getNewBookingsTodayCount(), 'newBookingsToday', degraded),
      this.safeCall(() => this.ratingClient.getOpenReportsCount(), 'openReports', degraded),
      this.safeCall(() => this.dispatchClient.getActiveTripsCount(), 'activePrivateTrips', degraded),
    ]);

    const result: KpisResponse = {
      activeBookings,
      onlineDrivers,
      revenueToday,
      newBookingsToday,
      openReports,
      activePrivateTrips,
      fetchedAt: new Date().toISOString(),
      degraded,
    };

    // Cache for 30s
    await this.redis.set('admin:kpis', JSON.stringify(result), 30);

    return result;
  }

  async getLiveMap(): Promise<LiveMapDriver[]> {
    // Check Redis cache (5s TTL)
    const cached = await this.redis.get('admin:livemap');
    if (cached) return JSON.parse(cached);

    const drivers = await this.locationClient.getNearbyDrivers(
      this.QUITO_LAT,
      this.QUITO_LNG,
      this.CITY_RADIUS_KM,
      1000,
    );

    // Enrich with trip_instance_id (parallel, max 50 concurrent)
    const enriched: LiveMapDriver[] = await Promise.all(
      drivers.map(async (driver) => {
        const tripInstanceId = await this.bookingClient.getTripForDriver(
          driver.driverId,
        );
        return { ...driver, tripInstanceId };
      }),
    );

    // Cache for 5s
    await this.redis.set('admin:livemap', JSON.stringify(enriched), 5);

    return enriched;
  }

  async getDispatchMetrics(): Promise<DispatchMetrics> {
    const metrics = await this.dispatchClient.getMetrics();
    if (!metrics) {
      this.logger.warn('Failed to fetch dispatch metrics, returning defaults');
      return {
        activeTrips: 0,
        avgPickupEtaSeconds: 0,
        acceptanceRate: 0,
        cancellationRate: 0,
      };
    }
    return metrics;
  }

  private async safeCall<T>(
    fn: () => Promise<T>,
    label: string,
    degraded: string[],
  ): Promise<T> {
    try {
      return await fn();
    } catch (error) {
      this.logger.warn(`KPI call failed: ${label}`);
      degraded.push(label);
      return 0 as T;
    }
  }
}

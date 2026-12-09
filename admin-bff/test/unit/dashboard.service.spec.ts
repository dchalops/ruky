import { Test, TestingModule } from '@nestjs/testing';
import { DashboardService } from '../../src/modules/dashboard/dashboard.service';
import { BookingServiceClient } from '../../src/clients/booking.client';
import { UserServiceClient } from '../../src/clients/user.client';
import { PaymentServiceClient } from '../../src/clients/payment.client';
import { RatingServiceClient } from '../../src/clients/rating.client';
import { LocationServiceClient } from '../../src/clients/location.client';
import { DispatchServiceClient } from '../../src/clients/dispatch.client';
import { RedisService } from '../../src/infrastructure/redis/redis.service';

describe('DashboardService', () => {
  let service: DashboardService;
  let bookingClient: { getActiveBookingsCount: jest.Mock; getNewBookingsTodayCount: jest.Mock; getTripForDriver: jest.Mock };
  let userClient: { getOnlineDriversCount: jest.Mock };
  let paymentClient: { getRevenueTodayUsd: jest.Mock };
  let ratingClient: { getOpenReportsCount: jest.Mock };
  let locationClient: { getNearbyDrivers: jest.Mock };
  let dispatchClient: { getActiveTripsCount: jest.Mock; getMetrics: jest.Mock };
  let redis: { get: jest.Mock; set: jest.Mock };

  beforeEach(async () => {
    bookingClient = {
      getActiveBookingsCount: jest.fn().mockResolvedValue(15),
      getNewBookingsTodayCount: jest.fn().mockResolvedValue(42),
      getTripForDriver: jest.fn().mockResolvedValue('trip-1'),
    };

    userClient = { getOnlineDriversCount: jest.fn().mockResolvedValue(8) };
    paymentClient = { getRevenueTodayUsd: jest.fn().mockResolvedValue(1250.5) };
    ratingClient = { getOpenReportsCount: jest.fn().mockResolvedValue(3) };
    locationClient = {
      getNearbyDrivers: jest.fn().mockResolvedValue([
        { driverId: 'd1', lat: -0.18, lng: -78.46, heading: 90, speed: 30, distanceKm: 1.2 },
        { driverId: 'd2', lat: -0.19, lng: -78.47, heading: 180, speed: 0, distanceKm: 2.5 },
      ]),
    };
    dispatchClient = {
      getActiveTripsCount: jest.fn().mockResolvedValue(2),
      getMetrics: jest.fn().mockResolvedValue(null),
    };
    redis = { get: jest.fn().mockResolvedValue(null), set: jest.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DashboardService,
        { provide: BookingServiceClient, useValue: bookingClient },
        { provide: UserServiceClient, useValue: userClient },
        { provide: PaymentServiceClient, useValue: paymentClient },
        { provide: RatingServiceClient, useValue: ratingClient },
        { provide: LocationServiceClient, useValue: locationClient },
        { provide: DispatchServiceClient, useValue: dispatchClient },
        { provide: RedisService, useValue: redis },
      ],
    }).compile();

    service = module.get<DashboardService>(DashboardService);
  });

  describe('getKpis', () => {
    it('should aggregate all 5 KPIs in parallel', async () => {
      const result = await service.getKpis();

      expect(result.activeBookings).toBe(15);
      expect(result.onlineDrivers).toBe(8);
      expect(result.revenueToday).toBe(1250.5);
      expect(result.newBookingsToday).toBe(42);
      expect(result.openReports).toBe(3);
      expect(result.degraded).toEqual([]);
      expect(redis.set).toHaveBeenCalled();
    });

    it('should return partial result when 1 service is down', async () => {
      paymentClient.getRevenueTodayUsd.mockRejectedValue(
        new Error('Connection refused'),
      );

      const result = await service.getKpis();

      expect(result.activeBookings).toBe(15);
      expect(result.onlineDrivers).toBe(8);
      expect(result.revenueToday).toBe(0); // fallback
      expect(result.degraded).toContain('revenueToday');
    });

    it('should return cached result if available', async () => {
      const cached = {
        activeBookings: 10,
        onlineDrivers: 5,
        revenueToday: 500,
        newBookingsToday: 20,
        openReports: 1,
        fetchedAt: new Date().toISOString(),
        degraded: [],
      };
      redis.get.mockResolvedValue(JSON.stringify(cached));

      const result = await service.getKpis();

      expect(result.activeBookings).toBe(10);
      // Should not call any downstream services
      expect(bookingClient.getActiveBookingsCount).not.toHaveBeenCalled();
    });

    it('should handle all services down gracefully', async () => {
      bookingClient.getActiveBookingsCount.mockRejectedValue(new Error('down'));
      bookingClient.getNewBookingsTodayCount.mockRejectedValue(new Error('down'));
      userClient.getOnlineDriversCount.mockRejectedValue(new Error('down'));
      paymentClient.getRevenueTodayUsd.mockRejectedValue(new Error('down'));
      ratingClient.getOpenReportsCount.mockRejectedValue(new Error('down'));

      const result = await service.getKpis();

      expect(result.activeBookings).toBe(0);
      expect(result.onlineDrivers).toBe(0);
      expect(result.revenueToday).toBe(0);
      expect(result.degraded).toHaveLength(5);
    });
  });

  describe('getLiveMap', () => {
    it('should return enriched drivers', async () => {
      const drivers = await service.getLiveMap();

      expect(drivers).toHaveLength(2);
      expect(drivers[0].tripInstanceId).toBe('trip-1');
      expect(locationClient.getNearbyDrivers).toHaveBeenCalledWith(
        expect.any(Number),
        expect.any(Number),
        25,
        1000,
      );
    });
  });
});

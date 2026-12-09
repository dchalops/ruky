import { Module } from '@nestjs/common';
import { BookingsController, ClientBookingsController } from './bookings.controller';
import { BookingsService } from './bookings.service';
import { BookingServiceClient } from '../../clients/booking.client';
import { CatalogServiceClient } from '../../clients/catalog.client';
import { AuthAdminClient } from '../../clients/auth-admin.client';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { CircuitBreakerService } from '../../infrastructure/circuit-breaker/circuit-breaker.service';

@Module({
  controllers: [BookingsController, ClientBookingsController],
  providers: [
    BookingsService,
    BookingServiceClient,
    CatalogServiceClient,
    AuthAdminClient,
    RedisService,
    CircuitBreakerService,
  ],
  exports: [BookingsService],
})
export class BookingsModule {}

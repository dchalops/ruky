import { Module } from '@nestjs/common';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { CircuitBreakerService } from '../../infrastructure/circuit-breaker/circuit-breaker.service';
import { BookingServiceClient } from '../../clients/booking.client';
import { UserServiceClient } from '../../clients/user.client';
import { PaymentServiceClient } from '../../clients/payment.client';
import { RatingServiceClient } from '../../clients/rating.client';
import { LocationServiceClient } from '../../clients/location.client';
import { DispatchServiceClient } from '../../clients/dispatch.client';
import { DashboardService } from './dashboard.service';
import { DashboardController } from './dashboard.controller';

@Module({
  controllers: [DashboardController],
  providers: [
    RedisService,
    CircuitBreakerService,
    BookingServiceClient,
    UserServiceClient,
    PaymentServiceClient,
    RatingServiceClient,
    LocationServiceClient,
    DispatchServiceClient,
    DashboardService,
  ],
})
export class DashboardModule {}

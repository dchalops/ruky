import { Module } from '@nestjs/common';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { CircuitBreakerService } from '../../infrastructure/circuit-breaker/circuit-breaker.service';
import { PaymentServiceClient } from '../../clients/payment.client';
import { CatalogServiceClient } from '../../clients/catalog.client';
import { AdminReportsService } from './reports.service';
import { AdminReportsController } from './reports.controller';

@Module({
  controllers: [AdminReportsController],
  providers: [
    RedisService,
    CircuitBreakerService,
    PaymentServiceClient,
    CatalogServiceClient,
    AdminReportsService,
  ],
  exports: [AdminReportsService],
})
export class AdminReportsModule {}

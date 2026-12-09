import { Module } from '@nestjs/common';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { CircuitBreakerService } from '../../infrastructure/circuit-breaker/circuit-breaker.service';
import { DispatchServiceClient } from '../../clients/dispatch.client';
import { DispatchService } from './dispatch.service';
import { DispatchController } from './dispatch.controller';

@Module({
  controllers: [DispatchController],
  providers: [
    RedisService,
    CircuitBreakerService,
    DispatchServiceClient,
    DispatchService,
  ],
  exports: [DispatchService],
})
export class DispatchModule {}

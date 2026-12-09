import { Module } from '@nestjs/common';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';
import { AuthAdminClient } from '../../clients/auth-admin.client';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { CircuitBreakerService } from '../../infrastructure/circuit-breaker/circuit-breaker.service';

@Module({
  controllers: [UsersController],
  providers: [
    UsersService,
    AuthAdminClient,
    RedisService,
    CircuitBreakerService,
  ],
})
export class UsersModule {}

import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ServiceClient } from './service-client';
import { RedisService } from '../infrastructure/redis/redis.service';
import { CircuitBreakerService } from '../infrastructure/circuit-breaker/circuit-breaker.service';

@Injectable()
export class UserServiceClient extends ServiceClient {
  constructor(
    config: ConfigService,
    redis: RedisService,
    cbService: CircuitBreakerService,
  ) {
    super(
      'user',
      config.getOrThrow<string>('USER_SERVICE_URL'),
      redis,
      cbService,
    );
  }

  async getOnlineDriversCount(): Promise<number> {
    const data = await this.fetchWithBreaker<{ count: number }>(
      '/api/v1/drivers/count?status=ONLINE',
      'kpi:online_drivers',
      30,
    );
    return data?.count ?? 0;
  }
}

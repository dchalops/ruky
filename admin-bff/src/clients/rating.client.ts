import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ServiceClient } from './service-client';
import { RedisService } from '../infrastructure/redis/redis.service';
import { CircuitBreakerService } from '../infrastructure/circuit-breaker/circuit-breaker.service';

@Injectable()
export class RatingServiceClient extends ServiceClient {
  constructor(
    config: ConfigService,
    redis: RedisService,
    cbService: CircuitBreakerService,
  ) {
    super(
      'rating',
      config.getOrThrow<string>('RATING_SERVICE_URL'),
      redis,
      cbService,
    );
  }

  async getOpenReportsCount(): Promise<number> {
    const data = await this.fetchWithBreaker<{ count: number }>(
      '/admin/reports/count?status=OPEN',
      'kpi:open_reports',
      30,
    );
    return data?.count ?? 0;
  }
}

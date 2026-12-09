import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ServiceClient } from './service-client';
import { RedisService } from '../infrastructure/redis/redis.service';
import { CircuitBreakerService } from '../infrastructure/circuit-breaker/circuit-breaker.service';

export interface RevenueData {
  total: number;
  currency: string;
  period: string;
  breakdown?: Array<{ label: string; amount: number }>;
}

@Injectable()
export class PaymentServiceClient extends ServiceClient {
  constructor(
    config: ConfigService,
    redis: RedisService,
    cbService: CircuitBreakerService,
  ) {
    super(
      'payment',
      config.getOrThrow<string>('PAYMENT_SERVICE_URL'),
      redis,
      cbService,
    );
  }

  async getRevenueTodayUsd(): Promise<number> {
    const today = new Date().toISOString().split('T')[0];
    const data = await this.fetchWithBreaker<{ total: number }>(
      `/api/v1/payments/revenue?from=${today}&to=${today}`,
      'kpi:revenue_today',
      30,
    );
    return data?.total ?? 0;
  }

  async getRevenueReport(
    from: string,
    to: string,
    groupBy?: string,
  ): Promise<RevenueData | null> {
    const params = new URLSearchParams({ from, to });
    if (groupBy) params.set('groupBy', groupBy);
    return this.fetchWithBreaker<RevenueData>(
      `/api/v1/payments/revenue?${params.toString()}`,
      `revenue:${from}:${to}:${groupBy ?? 'none'}`,
      60,
    );
  }
}

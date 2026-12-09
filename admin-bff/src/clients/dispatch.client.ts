import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ServiceClient } from './service-client';
import { RedisService } from '../infrastructure/redis/redis.service';
import { CircuitBreakerService } from '../infrastructure/circuit-breaker/circuit-breaker.service';

export interface DispatchMetrics {
  activeTrips: number;
  avgPickupEtaSeconds: number;
  acceptanceRate: number;
  cancellationRate: number;
}

export interface DispatchRequestSummary {
  id: string;
  passengerId: string;
  driverId?: string;
  status: string;
  originAddress: string;
  destAddress: string;
  fare: string;
  createdAt: string;
}

export interface PaginatedDispatchRequests {
  items: DispatchRequestSummary[];
  total: number;
  page: number;
  limit: number;
}

@Injectable()
export class DispatchServiceClient extends ServiceClient {
  constructor(
    config: ConfigService,
    redis: RedisService,
    cbService: CircuitBreakerService,
  ) {
    super(
      'dispatch',
      config.getOrThrow<string>('DISPATCH_SERVICE_URL'),
      redis,
      cbService,
    );
  }

  async getMetrics(): Promise<DispatchMetrics | null> {
    return this.fetchWithBreaker<DispatchMetrics>(
      '/api/v1/dispatch/admin/metrics',
      'dispatch:admin:metrics',
      15,
    );
  }

  async getRequests(params: {
    page?: number;
    limit?: number;
    status?: string;
  }): Promise<PaginatedDispatchRequests | null> {
    const query = new URLSearchParams();
    if (params.page) query.set('page', String(params.page));
    if (params.limit) query.set('limit', String(params.limit));
    if (params.status) query.set('status', params.status);
    const qs = query.toString();
    const path = `/api/v1/dispatch/admin/requests${qs ? `?${qs}` : ''}`;
    return this.fetchWithBreaker<PaginatedDispatchRequests>(path);
  }

  async getRequestById(id: string): Promise<DispatchRequestSummary | null> {
    // camelCase admin detail (staff/SERVICE); /dispatch/request/:id is the passenger/driver view
    return this.fetchWithBreaker<DispatchRequestSummary>(
      `/api/v1/dispatch/admin/requests/${encodeURIComponent(id)}`,
      `dispatch:request:${id}`,
      10,
    );
  }

  async getActiveTripsCount(): Promise<number> {
    const metrics = await this.getMetrics();
    return metrics?.activeTrips ?? 0;
  }
}

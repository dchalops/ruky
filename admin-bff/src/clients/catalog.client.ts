import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ServiceClient } from './service-client';
import { RedisService } from '../infrastructure/redis/redis.service';
import { CircuitBreakerService } from '../infrastructure/circuit-breaker/circuit-breaker.service';

export interface RouteInfo {
  id: string;
  name: string;
  origin: string;
  destination: string;
}

@Injectable()
export class CatalogServiceClient extends ServiceClient {
  constructor(
    config: ConfigService,
    redis: RedisService,
    cbService: CircuitBreakerService,
  ) {
    super(
      'catalog',
      config.getOrThrow<string>('CATALOG_SERVICE_URL'),
      redis,
      cbService,
    );
  }

  async getRoutes(): Promise<RouteInfo[]> {
    const data = await this.fetchWithBreaker<RouteInfo[]>(
      '/api/v1/routes',
      'catalog:routes',
      300,
    );
    return data ?? [];
  }

  async getRoute(id: string): Promise<{ id: string; name: string } | null> {
    return this.fetchWithBreaker<{ id: string; name: string }>(
      `/api/v1/routes/${encodeURIComponent(id)}`,
      `catalog:route:${id}`,
      300,
    );
  }

  async getRouteStops(routeId: string): Promise<{ id: string; name: string }[]> {
    const data = await this.fetchWithBreaker<{ id: string; name: string }[]>(
      `/api/v1/routes/${encodeURIComponent(routeId)}/stops`,
      `catalog:route:${routeId}:stops`,
      300,
    );
    return Array.isArray(data) ? data : [];
  }
}

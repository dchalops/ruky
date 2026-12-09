import { Logger } from '@nestjs/common';
import CircuitBreaker from 'opossum';
import { CircuitBreakerService } from '../infrastructure/circuit-breaker/circuit-breaker.service';
import { RedisService } from '../infrastructure/redis/redis.service';
import { getServiceToken } from '../common/auth/service-token';

export class ServiceClient {
  protected readonly logger: Logger;
  private readonly breaker: CircuitBreaker;

  constructor(
    private readonly serviceName: string,
    protected readonly baseUrl: string,
    protected readonly redis: RedisService,
    cbService: CircuitBreakerService,
  ) {
    this.logger = new Logger(`${serviceName}Client`);
    this.breaker = cbService.create(
      (url: string) => this.doFetch(url),
      { name: serviceName, timeout: 2000 },
    );
  }

  protected async fetchWithBreaker<T>(
    path: string,
    cacheKey?: string,
    cacheTtl?: number,
  ): Promise<T | null> {
    // Check cache first
    if (cacheKey) {
      const cached = await this.redis.get(cacheKey);
      if (cached) return JSON.parse(cached);
    }

    try {
      const data = await this.breaker.fire(`${this.baseUrl}${path}`) as T;

      // Cache result
      if (cacheKey && cacheTtl && data !== null) {
        await this.redis.set(cacheKey, JSON.stringify(data), cacheTtl);
      }

      return data;
    } catch (error) {
      this.logger.warn(
        `${this.serviceName} call failed: ${path} — using cached/fallback`,
      );

      // Try to return stale cache
      if (cacheKey) {
        const stale = await this.redis.get(cacheKey);
        if (stale) return JSON.parse(stale);
      }

      return null;
    }
  }

  protected async fetchWithAuth<T>(
    path: string,
    authToken: string,
    cacheKey?: string,
    cacheTtl?: number,
  ): Promise<T | null> {
    if (cacheKey) {
      const cached = await this.redis.get(cacheKey);
      if (cached) return JSON.parse(cached);
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${authToken}`,
      },
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`${this.serviceName} returned ${response.status}: ${body}`);
    }

    const data = (await response.json()) as T;

    if (cacheKey && cacheTtl && data !== null) {
      await this.redis.set(cacheKey, JSON.stringify(data), cacheTtl);
    }

    return data;
  }

  protected async fetchMutation<T>(
    method: 'POST' | 'PATCH' | 'DELETE',
    path: string,
    body?: Record<string, unknown>,
    authToken?: string,
  ): Promise<T> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (authToken) {
      headers.Authorization = `Bearer ${authToken}`;
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) {
      const errorBody = await response.text().catch(() => '');
      throw new Error(`${this.serviceName} ${method} ${path} returned ${response.status}: ${errorBody}`);
    }

    return response.json() as Promise<T>;
  }

  private async doFetch(url: string): Promise<unknown> {
    const response = await fetch(url, {
      headers: {
        'Content-Type': 'application/json',
        // No end-user context here (cached KPIs/aggregates): identify as admin-bff.
        Authorization: `Bearer ${getServiceToken()}`,
      },
      signal: AbortSignal.timeout(2000),
    });

    if (!response.ok) {
      throw new Error(`${this.serviceName} returned ${response.status}`);
    }

    return response.json();
  }
}

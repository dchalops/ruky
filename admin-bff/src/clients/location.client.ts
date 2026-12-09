import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ServiceClient } from './service-client';
import { RedisService } from '../infrastructure/redis/redis.service';
import { CircuitBreakerService } from '../infrastructure/circuit-breaker/circuit-breaker.service';

export interface NearbyDriver {
  driverId: string;
  lat: number;
  lng: number;
  heading: number;
  speed: number;
  categoryId?: string;
  vehiclePlate?: string;
  distanceKm: number;
}

@Injectable()
export class LocationServiceClient extends ServiceClient {
  constructor(
    config: ConfigService,
    redis: RedisService,
    cbService: CircuitBreakerService,
  ) {
    super(
      'location',
      config.getOrThrow<string>('LOCATION_SERVICE_URL'),
      redis,
      cbService,
    );
  }

  async getNearbyDrivers(
    lat: number,
    lng: number,
    radiusKm: number,
    limit: number,
  ): Promise<NearbyDriver[]> {
    const data = await this.fetchWithBreaker<NearbyDriver[]>(
      `/api/v1/locations/drivers/nearby?lat=${lat}&lng=${lng}&radiusKm=${radiusKm}&limit=${limit}`,
      `livemap:${lat.toFixed(2)}:${lng.toFixed(2)}:${radiusKm}`,
      5,
    );
    return data ?? [];
  }
}

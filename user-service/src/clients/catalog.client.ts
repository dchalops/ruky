import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getServiceToken } from '../common/auth/service-token';

/** Driver vehicle as returned by catalog-service /api/v1/vehicles/{me,by-driver/:id}. */
export interface CatalogVehicle {
  id: string;
  vehicleId: string;
  driverId: string | null;
  plate: string;
  brand: string;
  model: string;
  year: number;
  color: string;
  capacity: number;
  categoryId: string | null;
  status: string;
  photoUrl: string | null;
  soatExpiresAt: string | null;
  rtmExpiresAt: string | null;
}

export interface CatalogCategory {
  id: string;
  name: string;
}

/**
 * Vehicles are owned by catalog-service (vehicles.driver_id). It returns the
 * driver's ACTIVE vehicle (otherwise the latest not retired) or 404:
 *  - GET /api/v1/vehicles/me                   → driver's own JWT (role DRIVER)
 *  - GET /api/v1/vehicles/by-driver/:driverId  → staff / SERVICE token
 * 404 means "no vehicle" (null); any other failure throws.
 */
@Injectable()
export class CatalogClient {
  private readonly logger = new Logger(CatalogClient.name);
  private readonly baseUrl: string;
  private readonly jwtSecret: string;
  private categoriesCache?: { value: CatalogCategory[]; expiresAt: number };

  constructor(config: ConfigService) {
    this.baseUrl = (config.get<string>('CATALOG_SERVICE_URL') || 'http://catalog-service:3003').replace(/\/$/, '');
    this.jwtSecret = config.getOrThrow<string>('JWT_ACCESS_SECRET');
  }

  /** Vehicle of the authenticated driver, using the driver's own token. */
  getMyVehicle(driverToken: string): Promise<CatalogVehicle | null> {
    return this.fetchVehicle('/api/v1/vehicles/me', driverToken);
  }

  /** Vehicle of any driver, using user-service's SERVICE token. */
  getVehicleByDriver(driverId: string): Promise<CatalogVehicle | null> {
    return this.fetchVehicle(
      `/api/v1/vehicles/by-driver/${encodeURIComponent(driverId)}`,
      getServiceToken(this.jwtSecret),
    );
  }

  private async fetchVehicle(path: string, token: string): Promise<CatalogVehicle | null> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(3000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`catalog-service ${path.split('/').slice(0, 5).join('/')} returned ${res.status}`);
    return (await res.json()) as CatalogVehicle;
  }

  /** Value of a catalog system parameter (internal endpoint), or null. */
  async systemParameter(key: string): Promise<string | null> {
    try {
      const res = await fetch(`${this.baseUrl}/api/v1/internal/system-parameters/${encodeURIComponent(key)}`, {
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) return null;
      const body = (await res.json()) as { value?: string };
      return body.value?.trim() ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Pico y placa of the driver's vehicle at an instant / interval (catalog
   * internal endpoint). null when catalog does not answer: never block a
   * driver because of an outage.
   */
  async picoPlaca(
    driverId: string,
    from?: Date,
    to?: Date,
  ): Promise<{ restricted: boolean; message: string | null } | null> {
    const q = new URLSearchParams({ driverId });
    if (from) q.set('from', from.toISOString());
    if (to) q.set('to', to.toISOString());
    try {
      const res = await fetch(`${this.baseUrl}/api/v1/internal/pico-placa/check?${q}`, {
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      return (await res.json()) as { restricted: boolean; message: string | null };
    } catch (error) {
      this.logger.warn(`Pico y placa check failed for ${driverId}: ${(error as Error).message}`);
      return null;
    }
  }

  /** Category name from the public category list (cached 5 min). */
  async getCategoryName(categoryId: string | null): Promise<string | null> {
    if (!categoryId) return null;
    try {
      const now = Date.now();
      if (!this.categoriesCache || this.categoriesCache.expiresAt < now) {
        const res = await fetch(`${this.baseUrl}/api/v1/service-categories`, {
          signal: AbortSignal.timeout(3000),
        });
        if (!res.ok) throw new Error(`status ${res.status}`);
        const list = (await res.json()) as CatalogCategory[];
        this.categoriesCache = { value: list, expiresAt: now + 5 * 60_000 };
      }
      return this.categoriesCache.value.find((c) => c.id === categoryId)?.name ?? null;
    } catch (error) {
      this.logger.warn(`Could not load service categories: ${(error as Error).message}`);
      return null;
    }
  }
}

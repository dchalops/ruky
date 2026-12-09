import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const CACHE_MS = 60_000;

/**
 * Catalog system parameters edited in the panel (Configuración → Parámetros),
 * read from catalog's internal API with a 1-minute cache; on failure the last
 * known value (or the fallback) is used.
 */
@Injectable()
export class SystemParamsService {
  private readonly logger = new Logger(SystemParamsService.name);
  private readonly cache = new Map<string, { value: string | null; at: number }>();

  constructor(private readonly config: ConfigService) {}

  async get(key: string): Promise<string | null> {
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
    const base = this.config.get<string>('CATALOG_SERVICE_URL') || 'http://catalog-service:3003';
    try {
      const res = await fetch(`${base}/api/v1/internal/system-parameters/${key}`, {
        signal: AbortSignal.timeout(3000),
      });
      const value = res.ok ? ((await res.json()) as { value?: string }).value?.trim() || null : null;
      this.cache.set(key, { value, at: Date.now() });
      return value;
    } catch (error) {
      this.logger.warn(`Could not read ${key}: ${error instanceof Error ? error.message : error}`);
      return hit?.value ?? null;
    }
  }

  async int(key: string, fallback: number, min: number, max: number): Promise<number> {
    const n = Number(await this.get(key));
    return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
  }

  /** Money parameter (USD, ≥ 0, ≤ max); fallback when missing or invalid. */
  async money(key: string, fallback: number, max = 1000): Promise<number> {
    const raw = await this.get(key);
    const n = raw == null ? NaN : Number(raw.replace(',', '.'));
    return Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n * 100) / 100 : fallback;
  }

  /** Hours before departure a passenger must cancel to keep the fare as credit. */
  cancelCreditMinHours(): Promise<number> {
    return this.int('CANCEL_CREDIT_MIN_HOURS', 3, 0, 168);
  }

  /** Days a wallet credit stays usable. */
  creditValidDays(): Promise<number> {
    return this.int('WALLET_CREDIT_VALID_DAYS', 30, 1, 365);
  }
}

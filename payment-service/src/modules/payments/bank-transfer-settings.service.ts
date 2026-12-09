import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

const PARAM_KEY = 'BANK_TRANSFER_ACCOUNT';
const CACHE_MS = 60_000;

/**
 * Bank account the passenger transfers to, edited by staff in the panel
 * (Configuración → Parámetros, catalog system parameter BANK_TRANSFER_ACCOUNT).
 * Read from catalog's internal API with a 1-minute cache; on failure the last
 * known value is served.
 */
@Injectable()
export class BankTransferSettingsService {
  private readonly logger = new Logger(BankTransferSettingsService.name);
  private cached: { value: string | null; at: number } | null = null;

  constructor(private readonly config: ConfigService) {}

  async accountDetails(): Promise<string | null> {
    if (this.cached && Date.now() - this.cached.at < CACHE_MS) return this.cached.value;
    const base = this.config.get<string>('CATALOG_SERVICE_URL') || 'http://catalog-service:3003';
    try {
      const res = await fetch(`${base}/api/v1/internal/system-parameters/${PARAM_KEY}`, {
        signal: AbortSignal.timeout(3000),
      });
      const value = res.ok ? ((await res.json()) as { value?: string }).value?.trim() || null : null;
      this.cached = { value, at: Date.now() };
      return value;
    } catch (error) {
      this.logger.warn(`Could not read ${PARAM_KEY}: ${error instanceof Error ? error.message : error}`);
      return this.cached?.value ?? null;
    }
  }
}

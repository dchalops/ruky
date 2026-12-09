import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Display-name lookup against auth-service (`USER_SERVICE_URL` → auth-service
 * `/api/v1/auth/me`). Rating averages are NOT pushed from here: user-service
 * recomputes them from the `rating.events / rating.created` event.
 */
@Injectable()
export class UserClient {
  private readonly logger = new Logger(UserClient.name);
  private readonly baseUrl: string;

  constructor(private readonly config: ConfigService) {
    this.baseUrl = this.config.getOrThrow<string>('USER_SERVICE_URL');
  }

  /**
   * Resolves the caller's display name via auth-service `GET /api/v1/auth/me`
   * using the caller's own bearer token. Best effort: returns null on failure.
   */
  async getDisplayName(authorization?: string): Promise<string | null> {
    if (!authorization) return null;
    try {
      const response = await fetch(`${this.baseUrl}/api/v1/auth/me`, {
        headers: {
          'Content-Type': 'application/json',
          Authorization: authorization,
        },
        signal: AbortSignal.timeout(2000),
      });
      if (!response.ok) return null;
      const data = (await response.json()) as Record<string, unknown>;
      const first = (data['first_name'] ?? data['firstName'] ?? '') as string;
      const last = (data['last_name'] ?? data['lastName'] ?? '') as string;
      const fullName = `${first} ${last}`.trim();
      if (fullName) return fullName.slice(0, 150);
      const fallback = (data['email'] ?? data['phone'] ?? null) as string | null;
      return fallback ? fallback.slice(0, 150) : null;
    } catch (error) {
      this.logger.warn(`Failed to resolve display name: ${String(error)}`);
      return null;
    }
  }
}

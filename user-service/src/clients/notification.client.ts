import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * notification-service owns the FCM device-token registry. user-service keeps
 * the latest token on the profile (spec field notification_push_token) and
 * forwards it to `POST /internal/device-tokens` (x-internal-api-key when
 * INTERNAL_API_KEY is configured). Best effort: never fails the caller.
 */
@Injectable()
export class NotificationClient {
  private readonly logger = new Logger(NotificationClient.name);
  private readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(config: ConfigService) {
    this.baseUrl = (config.get<string>('NOTIFICATION_SERVICE_URL') || 'http://notification-service:3011').replace(/\/$/, '');
    this.apiKey = config.get<string>('INTERNAL_API_KEY') || '';
  }

  async registerDeviceToken(input: {
    userId: string;
    token: string;
    platform?: string;
    app: 'PASSENGER' | 'DRIVER';
  }): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/internal/device-tokens`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.apiKey ? { 'x-internal-api-key': this.apiKey } : {}),
        },
        body: JSON.stringify({
          userId: input.userId,
          token: input.token,
          app: input.app,
          ...(input.platform ? { platform: input.platform } : {}),
        }),
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) {
        this.logger.warn(`notification-service device-token sync returned ${res.status}`);
        return false;
      }
      return true;
    } catch (error) {
      this.logger.warn(`notification-service unreachable: ${(error as Error).message}`);
      return false;
    }
  }
}

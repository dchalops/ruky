import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Identity as returned by auth-service GET /api/v1/auth/me (snake_case). */
export interface AuthIdentity {
  id: string;
  phone: string;
  email: string | null;
  firstName: string;
  lastName: string;
  role: string;
  status: string;
  avatarUrl: string | null;
}

/**
 * auth-service owns identity (phone, name, email, account status).
 * user-service keeps a local copy, fetched with the caller's own bearer token
 * so no extra service credentials are needed.
 */
@Injectable()
export class AuthClient {
  private readonly logger = new Logger(AuthClient.name);
  private readonly baseUrl: string;

  constructor(config: ConfigService) {
    this.baseUrl = (config.get<string>('AUTH_SERVICE_URL') || 'http://auth-service:3001').replace(/\/$/, '');
  }

  async getMe(accessToken: string): Promise<AuthIdentity | null> {
    if (!accessToken) return null;
    try {
      const res = await fetch(`${this.baseUrl}/api/v1/auth/me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) {
        this.logger.warn(`auth-service /auth/me returned ${res.status}`);
        return null;
      }
      const body = (await res.json()) as Record<string, any>;
      return {
        id: body.id,
        phone: body.phone ?? '',
        email: body.email ?? null,
        firstName: body.first_name ?? body.firstName ?? '',
        lastName: body.last_name ?? body.lastName ?? '',
        role: body.role,
        status: body.status,
        avatarUrl: body.avatar_url ?? body.avatarUrl ?? null,
      };
    } catch (error) {
      this.logger.warn(`auth-service unreachable: ${(error as Error).message}`);
      return null;
    }
  }
}

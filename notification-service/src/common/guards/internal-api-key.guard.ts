import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/**
 * Protects service-to-service routes under /internal (not routed by Kong).
 * When INTERNAL_API_KEY is configured the caller must send it in
 * `x-internal-api-key`; when empty (local dev) the routes rely on network
 * isolation only.
 */
@Injectable()
export class InternalApiKeyGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const expected = this.config.get<string>('INTERNAL_API_KEY');
    if (!expected) return true;
    const req = context.switchToHttp().getRequest<{ headers: Record<string, string | undefined> }>();
    if (req.headers['x-internal-api-key'] !== expected) {
      throw new UnauthorizedException({
        type: 'UNAUTHORIZED',
        title: 'No autorizado',
        status: 401,
        detail: 'Missing or invalid x-internal-api-key',
      });
    }
    return true;
  }
}

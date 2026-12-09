import {
  Injectable,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { AuthUser } from '../decorators/current-user.decorator';
import { RedisService } from '../../infrastructure/redis/redis.service';

/**
 * Validates the access token and, like auth-service's guard, rejects
 * blacklisted tokens (`bl:{jti}`) and suspended accounts (`suspended:{userId}`)
 * so a suspension takes effect immediately on this service too.
 */
@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(
    private readonly reflector: Reflector,
    private readonly redis: RedisService,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const ok = (await super.canActivate(context)) as boolean;
    if (!ok) return false;

    const request = context.switchToHttp().getRequest<{ user: AuthUser; url: string }>();
    const user = request.user;

    if (user.jti && (await this.redis.exists(`bl:${user.jti}`))) {
      throw new UnauthorizedException({
        type: 'TOKEN_BLACKLISTED',
        title: 'Token revocado',
        status: 401,
        detail: 'Este token ha sido revocado. Inicia sesión nuevamente.',
        instance: request.url,
      });
    }

    if (await this.redis.exists(`suspended:${user.userId}`)) {
      throw new UnauthorizedException({
        type: 'ACCOUNT_SUSPENDED',
        title: 'Cuenta suspendida',
        status: 401,
        detail: 'Tu cuenta ha sido suspendida. Contacta soporte.',
        instance: request.url,
      });
    }

    return true;
  }

  handleRequest<TUser>(err: Error | null, user: TUser | false): TUser {
    if (err || !user) {
      throw new UnauthorizedException({
        type: 'UNAUTHORIZED',
        title: 'No autenticado',
        status: 401,
        detail: 'Token de acceso ausente, inválido o expirado',
      });
    }
    return user;
  }
}

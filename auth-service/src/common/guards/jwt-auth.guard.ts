import {
  Injectable,
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { RedisService } from '../../infrastructure/redis/redis.service';
import { JwtPayload } from '../decorators/current-user.decorator';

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

    if (isPublic) {
      return true;
    }

    const canActivate = await super.canActivate(context);
    if (!canActivate) {
      return false;
    }

    const request = context.switchToHttp().getRequest<{ user: JwtPayload; url: string }>();
    const payload = request.user;

    const isBlacklisted = await this.redis.exists(`bl:${payload.jti}`);
    if (isBlacklisted) {
      throw new UnauthorizedException({
        type: 'TOKEN_BLACKLISTED',
        title: 'Token revocado',
        status: 401,
        detail: 'Este token ha sido revocado. Inicia sesión nuevamente.',
        instance: request.url || '/api/v1/auth',
      });
    }

    const isSuspended = await this.redis.exists(`suspended:${payload.sub}`);
    if (isSuspended) {
      throw new UnauthorizedException({
        type: 'ACCOUNT_SUSPENDED',
        title: 'Cuenta suspendida',
        status: 401,
        detail: 'Tu cuenta ha sido suspendida. Contacta soporte.',
        instance: request.url || '/api/v1/auth',
      });
    }

    return true;
  }

  handleRequest<TUser = JwtPayload>(
    err: Error | null,
    user: TUser | false,
  ): TUser {
    if (err || !user) {
      throw new UnauthorizedException({
        type: 'UNAUTHORIZED',
        title: 'No autenticado',
        status: 401,
        detail: 'Token de acceso ausente, inválido o expirado',
        instance: '/api/v1/auth',
      });
    }
    return user;
  }
}

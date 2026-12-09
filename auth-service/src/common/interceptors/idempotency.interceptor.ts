import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { Observable, of } from 'rxjs';
import { tap } from 'rxjs/operators';
import { createHash } from 'crypto';
import { FastifyRequest } from 'fastify';
import { RedisService } from '../../infrastructure/redis/redis.service';

const IDEMPOTENCY_TTL = 86400; // 24 hours

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly redis: RedisService) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();

    if (request.method !== 'POST') {
      return next.handle();
    }

    const idempotencyKey = request.headers['idempotency-key'] as string | undefined;
    if (!idempotencyKey) {
      return next.handle();
    }

    const bodyHash = createHash('sha256')
      .update(JSON.stringify(request.body))
      .digest('hex');

    const redisKey = `idem:${idempotencyKey}`;
    const existing = await this.redis.get(redisKey);

    if (existing) {
      const cached = JSON.parse(existing) as {
        hash: string;
        status: string;
        response: unknown;
      };

      if (cached.hash !== bodyHash) {
        throw new HttpException(
          {
            type: 'IDEMPOTENCY_KEY_CONFLICT',
            title: 'Conflicto de Idempotency-Key',
            status: 422,
            detail:
              'Esta Idempotency-Key ya fue usada con un body diferente.',
            instance: request.url,
          },
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      if (cached.status === 'processing') {
        throw new HttpException(
          {
            type: 'IDEMPOTENCY_KEY_IN_PROGRESS',
            title: 'Solicitud en proceso',
            status: 409,
            detail:
              'Una solicitud con esta Idempotency-Key está siendo procesada.',
            instance: request.url,
          },
          HttpStatus.CONFLICT,
        );
      }

      return of(cached.response);
    }

    await this.redis.set(
      redisKey,
      JSON.stringify({ hash: bodyHash, status: 'processing', response: null }),
      IDEMPOTENCY_TTL,
    );

    return next.handle().pipe(
      tap({
        next: (response: unknown) => {
          void this.redis.set(
            redisKey,
            JSON.stringify({ hash: bodyHash, status: 'completed', response }),
            IDEMPOTENCY_TTL,
          );
        },
        error: () => {
          void this.redis.del(redisKey);
        },
      }),
    );
  }
}

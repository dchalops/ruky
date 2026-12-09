import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  Logger,
} from '@nestjs/common';
import { Observable, of } from 'rxjs';
import { tap } from 'rxjs/operators';
import { createHash } from 'crypto';
import { FastifyRequest } from 'fastify';
import { RedisService } from '../../infrastructure/redis/redis.service';

@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotencyInterceptor.name);
  private static readonly TTL_SECONDS = 3600;

  constructor(private readonly redis: RedisService) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();

    if (request.method === 'GET') return next.handle();

    const idempotencyKey = request.headers['idempotency-key'] as string;
    if (!idempotencyKey) return next.handle();

    const hash = createHash('sha256')
      .update(`${request.method}:${request.url}:${idempotencyKey}`)
      .digest('hex');
    const cacheKey = `idempotency:payment:${hash}`;

    const cached = await this.redis.get(cacheKey);
    if (cached) {
      this.logger.debug(`Idempotent hit: ${idempotencyKey}`);
      return of(JSON.parse(cached));
    }

    return next.handle().pipe(
      tap(async (response) => {
        await this.redis.set(
          cacheKey,
          JSON.stringify(response),
          IdempotencyInterceptor.TTL_SECONDS,
        );
      }),
    );
  }
}

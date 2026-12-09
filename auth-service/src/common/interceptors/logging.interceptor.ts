import {
  Injectable,
  NestInterceptor,
  ExecutionContext,
  CallHandler,
  Logger,
} from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { FastifyRequest } from 'fastify';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<FastifyRequest & { traceId: string }>();
    const traceId = (request.headers['x-trace-id'] as string) || uuidv4();
    request.traceId = traceId;

    const { method, url, ip } = request;
    const userAgent = request.headers['user-agent'] || '';
    const startTime = Date.now();

    return next.handle().pipe(
      tap({
        next: () => {
          const duration = Date.now() - startTime;
          this.logger.log(
            JSON.stringify({
              trace_id: traceId,
              method,
              url,
              ip,
              user_agent: userAgent,
              duration_ms: duration,
              status: context.switchToHttp().getResponse<{ statusCode: number }>().statusCode,
            }),
          );
        },
        error: (error: Error) => {
          const duration = Date.now() - startTime;
          this.logger.error(
            JSON.stringify({
              trace_id: traceId,
              method,
              url,
              ip,
              duration_ms: duration,
              error: error.message,
            }),
          );
        },
      }),
    );
  }
}

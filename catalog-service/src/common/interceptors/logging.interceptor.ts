import { Injectable, NestInterceptor, ExecutionContext, CallHandler, Logger } from '@nestjs/common';
import { Observable, tap } from 'rxjs';
import { FastifyRequest, FastifyReply } from 'fastify';
import { v4 as uuidv4 } from 'uuid';

@Injectable()
export class LoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HTTP');

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const traceId = (request.headers['x-trace-id'] as string) || uuidv4();
    const start = Date.now();

    return next.handle().pipe(
      tap(() => {
        const reply = context.switchToHttp().getResponse<FastifyReply>();
        this.logger.log(
          JSON.stringify({
            trace_id: traceId,
            method: request.method,
            url: request.url,
            status: reply.statusCode,
            duration_ms: Date.now() - start,
          }),
        );
      }),
    );
  }
}

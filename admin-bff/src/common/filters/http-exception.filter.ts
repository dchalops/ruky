import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { FastifyReply, FastifyRequest } from 'fastify';

function isProblem(body: unknown): body is Record<string, unknown> {
  return (
    typeof body === 'object' &&
    body !== null &&
    typeof (body as Record<string, unknown>).type === 'string' &&
    typeof (body as Record<string, unknown>).status === 'number' &&
    'detail' in body
  );
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const reply = ctx.getResponse<FastifyReply>();
    const request = ctx.getRequest<FastifyRequest>();

    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;

    const message =
      exception instanceof HttpException
        ? exception.getResponse()
        : 'Internal server error';

    // Upstream services already answer RFC7807 problems: pass them through
    // unchanged (only adding `instance`) so admin-web sees the real type/detail.
    if (isProblem(message)) {
      reply.status(status).send({ instance: request.url, ...message, status });
      if (status >= 500) {
        this.logger.error(`${request.method} ${request.url} ${status}`, JSON.stringify(message));
      }
      return;
    }

    const detail =
      typeof message === 'object' && message !== null
        ? (message as Record<string, unknown>).message || message
        : message;

    reply.status(status).send({
      type: 'about:blank',
      title: HttpStatus[status] || 'Error',
      status,
      detail,
      instance: request.url,
    });

    if (status >= 500) {
      this.logger.error(`${request.method} ${request.url} ${status}`, exception);
    }
  }
}

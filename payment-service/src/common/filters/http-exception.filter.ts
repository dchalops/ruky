import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { FastifyReply, FastifyRequest } from 'fastify';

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

    const detail =
      typeof message === 'object' && message !== null
        ? (message as Record<string, unknown>).message || message
        : message;

    // Exceptions may carry a stable machine-readable `type` (e.g.
    // PAYMENT_GATEWAY_UNAVAILABLE) and a gateway `code`.
    const extra =
      typeof message === 'object' && message !== null
        ? (message as Record<string, unknown>)
        : {};
    const body: Record<string, unknown> = {
      type: typeof extra.type === 'string' ? extra.type : 'about:blank',
      title: HttpStatus[status] || 'Error',
      status,
      detail,
      instance: request.url,
      ...(typeof extra.code === 'string' ? { code: extra.code } : {}),
    };

    if (status >= 500) {
      this.logger.error(`${request.method} ${request.url} ${status}`, exception);
    }

    reply.status(status).send(body);
  }
}

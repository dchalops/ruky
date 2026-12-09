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

    const body = {
      type: 'about:blank',
      title: HttpStatus[status] || 'Error',
      status,
      detail,
      instance: request.url,
    };

    if (status >= 500) {
      this.logger.error(`${request.method} ${request.url} ${status}`, exception);
    }

    reply.status(status).send(body);
  }
}

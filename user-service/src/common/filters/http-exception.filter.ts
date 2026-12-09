import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { FastifyReply, FastifyRequest } from 'fastify';

/**
 * Renders every error as RFC 7807 problem details. Bodies that already are
 * problem objects (have a `type`, e.g. ProblemException) are passed through;
 * Nest built-in exceptions are mapped ({ message } → detail).
 */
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
    const response =
      exception instanceof HttpException ? exception.getResponse() : null;
    const instance = request.url.split('?')[0];

    let body: Record<string, unknown>;
    if (response && typeof response === 'object' && 'type' in response) {
      body = { ...(response as Record<string, unknown>), status, instance };
    } else {
      const detail =
        response && typeof response === 'object'
          ? (response as Record<string, unknown>).message ?? response
          : response ?? 'Internal server error';
      body = {
        type: status === HttpStatus.BAD_REQUEST ? 'VALIDATION_ERROR' : HttpStatus[status] || 'ERROR',
        title: HttpStatus[status] || 'Error',
        status,
        detail,
        instance,
      };
    }

    if (status >= 500) {
      this.logger.error(`${request.method} ${instance} ${status}`, exception as Error);
    }

    reply.status(status).header('Content-Type', 'application/problem+json').send(body);
  }
}

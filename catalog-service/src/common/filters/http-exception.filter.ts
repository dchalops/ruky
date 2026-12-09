import { ExceptionFilter, Catch, ArgumentsHost, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { FastifyReply, FastifyRequest } from 'fastify';

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const reply = ctx.getResponse<FastifyReply>();
    const request = ctx.getRequest<FastifyRequest>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let body: Record<string, unknown> = {
      type: 'INTERNAL_ERROR',
      title: 'Error interno',
      status: 500,
      detail: 'Ha ocurrido un error inesperado.',
      instance: request.url,
    };

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const response = exception.getResponse();

      if (typeof response === 'object' && response !== null) {
        const resp = response as Record<string, unknown>;
        body = {
          type: resp['type'] || 'ERROR',
          title: resp['title'] || resp['error'] || 'Error',
          status,
          detail: resp['detail'] || resp['message'] || '',
          instance: request.url,
          ...(resp['errors'] ? { errors: resp['errors'] } : {}),
        };
      }
    } else {
      this.logger.error('Unhandled exception', exception instanceof Error ? exception.stack : exception);
    }

    reply.status(status).header('content-type', 'application/problem+json').send(body);
  }
}

import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { FastifyReply, FastifyRequest } from 'fastify';

interface Rfc7807Error {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance: string;
  errors?: Array<{ field: string; message: string }>;
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<FastifyReply>();
    const request = ctx.getRequest<FastifyRequest>();

    let status: number;
    let body: Rfc7807Error;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exResponse = exception.getResponse();

      if (typeof exResponse === 'object' && exResponse !== null && 'type' in exResponse) {
        body = exResponse as Rfc7807Error;
        body.instance = body.instance || request.url;
      } else if (typeof exResponse === 'object' && exResponse !== null && 'message' in exResponse) {
        const raw = exResponse as { message: string | string[]; error?: string };
        const messages = Array.isArray(raw.message) ? raw.message : [raw.message];
        body = {
          type: 'VALIDATION_ERROR',
          title: raw.error || 'Datos de entrada inválidos',
          status,
          detail: messages.join('; '),
          instance: request.url,
          errors: messages.map((m) => ({ field: '', message: m })),
        };
      } else {
        body = {
          type: 'HTTP_ERROR',
          title: String(exResponse),
          status,
          detail: String(exResponse),
          instance: request.url,
        };
      }
    } else {
      status = HttpStatus.INTERNAL_SERVER_ERROR;
      body = {
        type: 'INTERNAL_ERROR',
        title: 'Error interno del servidor',
        status,
        detail: 'Ha ocurrido un error inesperado. Contacta soporte si persiste.',
        instance: request.url,
      };
      this.logger.error(
        `Unhandled exception: ${exception instanceof Error ? exception.message : String(exception)}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    void response
      .status(status)
      .header('content-type', 'application/problem+json')
      .send(body);
  }
}

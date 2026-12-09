import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * RFC 7807 problem-details exception, same body shape as the rest of the
 * platform ({ type, title, status, detail, instance }).
 */
export class ProblemException extends HttpException {
  constructor(
    status: HttpStatus,
    type: string,
    title: string,
    detail: string,
    instance?: string,
  ) {
    super({ type, title, status, detail, instance }, status);
  }
}

export const notFound = (type: string, detail: string): ProblemException =>
  new ProblemException(HttpStatus.NOT_FOUND, type, 'No encontrado', detail);

export const badRequest = (type: string, detail: string): ProblemException =>
  new ProblemException(HttpStatus.BAD_REQUEST, type, 'Solicitud inválida', detail);

export const conflict = (type: string, detail: string): ProblemException =>
  new ProblemException(HttpStatus.CONFLICT, type, 'Conflicto', detail);

export const forbidden = (type: string, detail: string): ProblemException =>
  new ProblemException(HttpStatus.FORBIDDEN, type, 'Prohibido', detail);

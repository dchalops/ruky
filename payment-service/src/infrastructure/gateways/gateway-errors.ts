import {
  BadGatewayException,
  BadRequestException,
  HttpException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  PaymentGatewayRequestError,
  PaymentGatewayUnavailableError,
} from './payment-gateway.interface';

/** Maps gateway errors to RFC 7807-style HTTP errors with a stable `type`. */
export function toHttpError(error: unknown): unknown {
  if (error instanceof HttpException) return error;
  if (error instanceof PaymentGatewayUnavailableError) {
    return new ServiceUnavailableException({
      type: 'PAYMENT_GATEWAY_UNAVAILABLE',
      message: error.message,
    });
  }
  if (error instanceof PaymentGatewayRequestError) {
    return error.code === 'resource_missing'
      ? new BadRequestException({ type: 'PAYMENT_METHOD_NOT_FOUND', message: error.message })
      : new BadGatewayException({
          type: 'PAYMENT_GATEWAY_ERROR',
          message: error.message,
          code: error.code,
        });
  }
  return error;
}

/** Runs fn and rethrows gateway errors as HTTP exceptions. */
export async function withGatewayErrors<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw toHttpError(error);
  }
}

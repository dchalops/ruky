import { ValidationPipe, HttpException, HttpStatus } from '@nestjs/common';
import { ValidationError } from 'class-validator';

export class AppValidationPipe extends ValidationPipe {
  constructor() {
    super({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
      exceptionFactory: (errors: ValidationError[]) => {
        const fieldErrors = errors.map((e) => ({
          field: e.property,
          message: Object.values(e.constraints || {}).join(', '),
        }));

        return new HttpException(
          {
            type: 'VALIDATION_ERROR',
            title: 'Error de validación',
            status: 422,
            detail: 'Los datos proporcionados no son válidos.',
            errors: fieldErrors,
          },
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      },
    });
  }
}

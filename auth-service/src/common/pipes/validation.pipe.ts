import {
  PipeTransform,
  Injectable,
  BadRequestException,
} from '@nestjs/common';
import { ValidationError, validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';

@Injectable()
export class AppValidationPipe implements PipeTransform {
  async transform(value: unknown, { metatype }: { metatype?: new () => object }): Promise<unknown> {
    if (!metatype || !this.toValidate(metatype)) {
      return value;
    }

    const object = plainToInstance(metatype, value);
    const errors = await validate(object as object, {
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
    });

    if (errors.length > 0) {
      const formatted = this.formatErrors(errors);
      throw new BadRequestException({
        type: 'VALIDATION_ERROR',
        title: 'Datos de entrada inválidos',
        status: 400,
        detail: 'Uno o más campos no cumplen las validaciones requeridas',
        instance: '',
        errors: formatted,
      });
    }

    return object;
  }

  private toValidate(metatype: new () => object): boolean {
    const types: Array<new () => object> = [String, Boolean, Number, Array, Object];
    return !types.includes(metatype);
  }

  private formatErrors(
    errors: ValidationError[],
    parentField = '',
  ): Array<{ field: string; message: string }> {
    const result: Array<{ field: string; message: string }> = [];

    for (const error of errors) {
      const field = parentField
        ? `${parentField}.${error.property}`
        : error.property;

      if (error.constraints) {
        const messages = Object.values(error.constraints);
        for (const message of messages) {
          result.push({ field, message });
        }
      }

      if (error.children && error.children.length > 0) {
        result.push(...this.formatErrors(error.children, field));
      }
    }

    return result;
  }
}

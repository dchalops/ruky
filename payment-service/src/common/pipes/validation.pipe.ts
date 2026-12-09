import {
  PipeTransform,
  Injectable,
  BadRequestException,
} from '@nestjs/common';
import { ValidationError, validate } from 'class-validator';
import { plainToInstance } from 'class-transformer';

@Injectable()
export class AppValidationPipe implements PipeTransform {
  async transform(value: unknown, { metatype }: { metatype?: any }) {
    if (!metatype || !this.toValidate(metatype)) return value;

    // A POST without body (e.g. admin refund) arrives as undefined.
    const object = plainToInstance(metatype, value ?? {});
    const errors: ValidationError[] = await validate(object as object, {
      whitelist: true,
      forbidNonWhitelisted: true,
    });

    if (errors.length > 0) {
      const messages = errors.flatMap((err) =>
        Object.values(err.constraints ?? {}),
      );
      throw new BadRequestException(messages);
    }

    return object;
  }

  private toValidate(metatype: any): boolean {
    const types = [String, Boolean, Number, Array, Object];
    return !types.includes(metatype);
  }
}

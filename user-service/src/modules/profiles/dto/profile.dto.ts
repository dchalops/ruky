import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  registerDecorator,
  ValidationOptions,
} from 'class-validator';

export const BLOOD_TYPES = ['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'] as const;

const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** "MM-DD" with a real day of that month (29 de febrero allowed). */
export function isValidBirthday(value: string): boolean {
  const m = /^(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const month = Number(m[1]);
  const day = Number(m[2]);
  return month >= 1 && month <= 12 && day >= 1 && day <= DAYS_IN_MONTH[month - 1];
}

function IsBirthday(options?: ValidationOptions) {
  return (object: object, propertyName: string) =>
    registerDecorator({
      name: 'isBirthday',
      target: object.constructor,
      propertyName,
      options: {
        message: 'Fecha de cumpleaños no válida: usa MM-DD (mes y día, sin año)',
        ...options,
      },
      validator: {
        validate: (v: unknown) => v === '' || (typeof v === 'string' && isValidBirthday(v)),
      },
    });
}

export class UpdateClientProfileDto {
  @ApiPropertyOptional({ example: 'María' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  firstName?: string;

  @ApiPropertyOptional({ example: 'Pérez' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  lastName?: string;

  @ApiPropertyOptional({ example: 'maria@example.com' })
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string;

  @ApiPropertyOptional({ example: 'Viajera frecuente por Quito' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  bio?: string;

  /** '' clears it. Shown to Ruky's staff in an emergency (SOS). */
  @ApiPropertyOptional({ enum: [...BLOOD_TYPES, ''], example: 'O+' })
  @IsOptional()
  @IsIn([...BLOOD_TYPES, ''], { message: 'Tipo de sangre no válido (O+, O-, A+, A-, B+, B-, AB+, AB-)' })
  bloodType?: string;

  /** Day and month of birth, without the year: "MM-DD" ('' clears it). */
  @ApiPropertyOptional({ example: '03-25', description: 'MM-DD (sin año)' })
  @IsOptional()
  @IsBirthday()
  birthday?: string;
}

export class UpdateDriverProfileDto extends UpdateClientProfileDto {
  @ApiPropertyOptional({ example: 'EC-1710-009876' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  licenseNumber?: string;

  @ApiPropertyOptional({ example: '2028-06-15', description: 'YYYY-MM-DD' })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'licenseExpiry debe tener formato YYYY-MM-DD' })
  licenseExpiry?: string;
}

export class FcmTokenDto {
  @ApiProperty({ example: 'fcm_token_abc123xyz' })
  @IsString()
  @MinLength(10)
  @MaxLength(300)
  token!: string;

  @ApiPropertyOptional({ enum: ['ANDROID', 'IOS', 'WEB'] })
  @IsOptional()
  @IsIn(['ANDROID', 'IOS', 'WEB'])
  platform?: string;
}

export class UpdateRatingDto {
  @ApiProperty({ example: 4.9 })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(1)
  @Max(5)
  rating!: number;

  @ApiPropertyOptional({ example: 43 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  totalTrips?: number;
}

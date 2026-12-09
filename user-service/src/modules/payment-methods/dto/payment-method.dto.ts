import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaymentGateway } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreatePaymentMethodDto {
  @ApiProperty({ enum: PaymentGateway, example: 'STRIPE' })
  @IsEnum(PaymentGateway)
  gateway!: PaymentGateway;

  @ApiProperty({ example: 'pm_1Px2...', description: 'Opaque token issued by the gateway' })
  @IsString()
  @MinLength(4)
  @MaxLength(500)
  token!: string;

  @ApiPropertyOptional({ example: '4242' })
  @IsOptional()
  @Matches(/^\d{4}$/, { message: 'last4 debe tener 4 dígitos' })
  last4?: string;

  @ApiPropertyOptional({ example: 'visa' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  brand?: string;

  @ApiPropertyOptional({ example: 12 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  expiryMonth?: number;

  @ApiPropertyOptional({ example: 2028 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  expiryYear?: number;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;
}

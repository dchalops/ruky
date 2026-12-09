import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, ValidateIf, IsNumber, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';
import { BILLING_MODES, BillingMode, BLOCK_REASONS, BlockReason, PAYMENT_METHODS, PaymentMethod } from '../subscription.policy';

export class RecordSubscriptionPaymentDto {
  @ApiProperty({ example: 1, minimum: 1, maximum: 12, description: 'Meses que cubre el pago (desde el primer mes impago)' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  months!: number;

  @ApiPropertyOptional({ example: 25, description: 'Monto por mes (USD); por defecto la tarifa mensual' })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  amountPerMonth?: number;

  @ApiProperty({ enum: PAYMENT_METHODS })
  @IsIn(PAYMENT_METHODS as unknown as string[])
  method!: PaymentMethod;

  @ApiPropertyOptional({ example: 'Pago en oficina' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}

export class BlockDriverDto {
  @ApiProperty({ enum: BLOCK_REASONS, description: 'PAYMENT_PENDING = falta de pago; ADMINISTRATIVE = inconveniente administrativo' })
  @IsIn(BLOCK_REASONS as unknown as string[])
  reason!: BlockReason;

  @ApiPropertyOptional({ description: 'Mensaje que verá el conductor en la app (por defecto, uno según el motivo)' })
  @IsOptional()
  @IsString()
  @MinLength(5)
  @MaxLength(500)
  message?: string;
}

export class SetBillingModeDto {
  @ApiPropertyOptional({
    enum: [...BILLING_MODES, null],
    description: 'SUBSCRIPTION (mensualidad, sin comisión) | COMMISSION (por viaje, sin mensualidad) | null = modalidad global',
  })
  @ValidateIf((o) => o.mode !== null)
  @IsIn(BILLING_MODES as unknown as string[])
  mode!: BillingMode | null;
}

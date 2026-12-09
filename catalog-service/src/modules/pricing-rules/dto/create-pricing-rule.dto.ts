import {
  IsString,
  IsNumber,
  IsOptional,
  IsUUID,
  IsEnum,
  IsArray,
  ValidateNested,
  IsObject,
  Matches,
  MaxLength,
  Min,
  Max,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PricingMode } from '@prisma/client';

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

export class PeakWindowDto {
  @ApiProperty({ example: '07:00' })
  @Matches(HH_MM, { message: 'start debe tener formato HH:mm' })
  start!: string;

  @ApiProperty({ example: '09:00' })
  @Matches(HH_MM, { message: 'end debe tener formato HH:mm' })
  end!: string;

  @ApiProperty({ example: 1.25 })
  @IsNumber()
  @Min(1)
  @Max(5)
  multiplier!: number;
}

/** Occupancy multipliers of the shared formula, by expected passengers ("4" = 4 or more). */
export class OccupancyMultipliersDto {
  @ApiProperty({ example: 2.0 })
  @IsNumber()
  @Min(0.01)
  @Max(10)
  '1'!: number;

  @ApiProperty({ example: 1.5 })
  @IsNumber()
  @Min(0.01)
  @Max(10)
  '2'!: number;

  @ApiProperty({ example: 1.2 })
  @IsNumber()
  @Min(0.01)
  @Max(10)
  '3'!: number;

  @ApiProperty({ example: 1.0 })
  @IsNumber()
  @Min(0.01)
  @Max(10)
  '4'!: number;
}

/**
 * Optional scope + shared-route parameters, common to create and update.
 * Shared rules resolve route → category → global (see InternalService).
 */
class PricingRuleExtrasDto {
  @ApiPropertyOptional({ enum: PricingMode, default: PricingMode.SHARED })
  @IsOptional()
  @IsEnum(PricingMode)
  mode?: PricingMode;

  @ApiPropertyOptional({ description: 'Regla específica de una ruta (solo modo SHARED)' })
  @IsOptional()
  @IsUUID()
  routeId?: string;

  @ApiPropertyOptional({ example: 0.15, description: 'Cargo por parada recorrida (USD)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  perStopFee?: number;

  @ApiPropertyOptional({ example: 1.3 })
  @IsOptional()
  @IsNumber()
  @Min(1)
  @Max(5)
  holidayMultiplier?: number;

  @ApiPropertyOptional({
    type: [PeakWindowDto],
    description: 'Ventanas de hora pico. Omitir = ventanas por defecto; [] = sin hora pico',
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => PeakWindowDto)
  peakHours?: PeakWindowDto[];

  @ApiPropertyOptional({ example: 0.15, description: 'Comisión de plataforma (fracción 0-1)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  platformPct?: number;

  @ApiPropertyOptional({
    type: OccupancyMultipliersDto,
    description: 'Multiplicadores por ocupación (solo fórmula compartida; las rutas con precio por asiento no los usan)',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => OccupancyMultipliersDto)
  occupancyMultipliers?: OccupancyMultipliersDto;

  @ApiPropertyOptional({ example: 1.0, description: 'Multiplicador de categoría (viajes privados)' })
  @IsOptional()
  @IsNumber()
  @Min(0.01)
  @Max(10)
  categoryMultiplier?: number;

  @ApiPropertyOptional({ example: 0.25, description: 'Recargo nocturno 22:00–06:00 (fracción 0-1 de la tarifa)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  nightSurchargePct?: number;

  @ApiPropertyOptional({ example: 2.0, description: 'Recargo aeropuerto (USD, viajes privados)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  airportFee?: number;
}

export class CreatePricingRuleDto extends PricingRuleExtrasDto {
  @ApiProperty({ example: 'express_standard' })
  @IsString()
  @MaxLength(80)
  ruleKey!: string;

  @ApiProperty({ example: 'Tarifa Express Estándar' })
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiProperty({ example: 1.50 })
  @IsNumber()
  @Min(0)
  baseFare!: number;

  @ApiProperty({ example: 0.35 })
  @IsNumber()
  @Min(0)
  perKmRate!: number;

  @ApiProperty({ example: 0.10 })
  @IsNumber()
  @Min(0)
  perMinuteRate!: number;

  @ApiProperty({ example: 2.00 })
  @IsNumber()
  @Min(0)
  minimumFare!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;
}

export class UpdatePricingRuleDto extends PricingRuleExtrasDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  baseFare?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  perKmRate?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  perMinuteRate?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  minimumFare?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;
}

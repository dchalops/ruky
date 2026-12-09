import { Type } from 'class-transformer';
import { IsNumber, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';

const HH_MM = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * admin-web route pricing form. Per-passenger multipliers are the occupancy
 * multipliers of the shared formula (routes without their own price per seat).
 */
export class RoutePricingDto {
  @Type(() => Number) @IsNumber() @Min(0)
  baseFare!: number;

  @Type(() => Number) @IsNumber() @Min(0)
  perKmFee!: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0.01) @Max(10)
  multiplier1Pax?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0.01) @Max(10)
  multiplier2Pax?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0.01) @Max(10)
  multiplier3Pax?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0.01) @Max(10)
  multiplier4Pax?: number;

  @IsOptional() @Matches(HH_MM)
  peakHoursStart?: string;

  @IsOptional() @Matches(HH_MM)
  peakHoursEnd?: string;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(3)
  peakMultiplier?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(3)
  holidayMultiplier?: number;
}

/** admin-web private pricing form (percentages 0-100). */
export class PrivatePricingDto {
  @IsUUID()
  categoryId!: string;

  @Type(() => Number) @IsNumber() @Min(0)
  baseFare!: number;

  @Type(() => Number) @IsNumber() @Min(0)
  perKmRate!: number;

  @Type(() => Number) @IsNumber() @Min(0)
  perMinRate!: number;

  @Type(() => Number) @IsNumber() @Min(0)
  minFare!: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0.01) @Max(10)
  categoryMultiplier?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100)
  nightSurchargePercent?: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0)
  airportFee?: number;

  @Type(() => Number) @IsNumber() @Min(0) @Max(100)
  platformFeePercent!: number;
}

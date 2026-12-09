import {
  IsUUID,
  IsOptional,
  IsNumber,
  Min,
  IsArray,
  Matches,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreatePayoutBatchDto {
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  driverIds?: string[];

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(1)
  minimumBalance?: number = 5;
}

export class PayoutBatchResponse {
  id!: string;
  status!: string;
  totalAmount!: string;
  totalDrivers!: number;
  createdAt!: Date;
  processedAt?: Date | null;
}

export class RequestPayoutDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount!: number;
}

export class EarningsQueryDto {
  /** YYYY-MM-DD (America/Guayaquil). Default: 7 days before `to`. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  /** YYYY-MM-DD (America/Guayaquil). Default: today. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;
}

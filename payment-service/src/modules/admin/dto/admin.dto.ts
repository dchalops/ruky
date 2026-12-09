import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const DATE_OR_ISO = /^\d{4}-\d{2}-\d{2}([T ][0-9:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;

export class ListAdminPaymentsQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 20;

  /** Admin status (PENDING | COMPLETED | REFUNDED | FAILED). */
  @IsOptional()
  @IsIn(['PENDING', 'REVIEW', 'COMPLETED', 'REFUNDED', 'FAILED'])
  status?: string;

  /** YYYY-MM-DD (inclusive, America/Guayaquil) or ISO timestamp. */
  @IsOptional()
  @Matches(DATE_OR_ISO)
  from?: string;

  @IsOptional()
  @Matches(DATE_OR_ISO)
  to?: string;

  /** Exact payment / booking / user id, or part of the gateway reference. */
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @IsUUID()
  userId?: string;

  @IsOptional()
  @IsUUID()
  driverId?: string;

  @IsOptional()
  @IsUUID()
  bookingId?: string;

  @IsOptional()
  @IsIn(['CHARGE', 'PRE_AUTHORIZATION'])
  type?: string;

  @IsOptional()
  @IsIn(['createdAt', 'amount', 'status'])
  sortField?: string;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortDir?: 'asc' | 'desc';
}

export class AdminRefundDto {
  /** Default: the whole remaining (not yet refunded) amount. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class RejectTransferDto {
  /** Shown to the passenger in the cancellation notice. */
  @IsString()
  @MaxLength(300)
  reason!: string;
}

export class PaymentIdParam {
  @IsUUID()
  paymentId!: string;
}

export class RevenueQuery {
  /** YYYY-MM-DD (America/Guayaquil). Default: 30 days before `to`. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  from?: string;

  /** YYYY-MM-DD (America/Guayaquil). Default: today. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  to?: string;

  @IsOptional()
  @IsIn(['day', 'week', 'month'])
  groupBy?: 'day' | 'week' | 'month' = 'day';
}
